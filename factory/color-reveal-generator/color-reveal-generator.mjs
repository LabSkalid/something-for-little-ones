import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

// Dependencies are resolved from the existing factory, not from the folder
// where this standalone generator was unpacked.
const FACTORY_ROOT = process.env.FACTORY_ROOT || process.cwd();
const requireFromFactory = createRequire(path.join(FACTORY_ROOT, 'package.json'));
const sharp = requireFromFactory('sharp');

const ROOT = FACTORY_ROOT;
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const W = 1000, H = 1500, FPS = 24, SECONDS = 9;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function rng(seed = 91731) {
  let x = seed >>> 0;
  return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; };
}

async function loadPage(file) {
  const { data, info } = await sharp(file).rotate().flatten({ background: '#ffffff' })
    .resize(W, H, { fit: 'contain', background: '#ffffff' })
    .removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

function makeRevealTimes(width, height, revealFrames) {
  // One continuous, gently distorted reveal front.
  // Low-frequency value noise bends the front without creating separate islands.
  const gridW = 7, gridH = 10;
  const random = rng(20261222);
  const grid = Array.from({ length: gridH + 1 }, () =>
    Array.from({ length: gridW + 1 }, () => random())
  );
  const smooth = t => t * t * (3 - 2 * t);
  const noiseAt = (x, y) => {
    const gx = x / width * gridW;
    const gy = y / height * gridH;
    const ix = Math.min(gridW - 1, Math.floor(gx));
    const iy = Math.min(gridH - 1, Math.floor(gy));
    const fx = smooth(gx - ix), fy = smooth(gy - iy);
    const a = grid[iy][ix] * (1 - fx) + grid[iy][ix + 1] * fx;
    const b = grid[iy + 1][ix] * (1 - fx) + grid[iy + 1][ix + 1] * fx;
    return a * (1 - fy) + b * fy;
  };

  const when = new Uint16Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // A broad diagonal sweep is the main motion; noise only gently bends its edge.
      const sweep = 0.58 * (x / (width - 1)) + 0.42 * (y / (height - 1));
      const organic = (noiseAt(x, y) - 0.5) * 0.22;
      const progress = clamp(sweep + organic, 0, 1);
      when[y * width + x] = Math.min(revealFrames - 1,
        Math.floor(progress * (revealFrames - 1)));
    }
  }
  return when;
}

async function ensureEncoder() {
  const source = path.join(ROOT, 'tools', 'h264writer.cs');
  const exe = path.join(ROOT, '.cache', 'h264writer.exe');
  await fs.access(source).catch(() => { throw new Error(`Не найден локальный кодировщик: ${source}`); });
  await fs.mkdir(path.dirname(exe), { recursive: true });
  const [ss, es] = await Promise.all([fs.stat(source), fs.stat(exe).catch(()=>null)]);
  if (es && es.mtimeMs >= ss.mtimeMs) return exe;
  await fs.access(CSC).catch(()=>{ throw new Error('Не найден встроенный компилятор Windows csc.exe.'); });
  await new Promise((resolve,reject)=>{
    const p=spawn(CSC,['/nologo','/optimize+',`/out:${exe}`,source],{windowsHide:true}); let log='';
    p.stdout.on('data',d=>log+=d); p.stderr.on('data',d=>log+=d); p.on('error',reject);
    p.on('close',code=>code===0?resolve():reject(new Error(log||`csc завершился с кодом ${code}`)));
  });
  return exe;
}

async function main() {
  // Paths are passed through environment variables to avoid Windows/PowerShell
  // splitting paths that contain spaces or non-ASCII characters.
  const [linePath, colorPath, outputPath] = process.argv.slice(2).length
    ? process.argv.slice(2)
    : [process.env.LINE_PATH, process.env.COLOR_PATH, process.env.OUTPUT_PATH];
  if (!linePath || !colorPath || !outputPath) throw new Error('Не переданы пути к двум изображениям и выходному MP4.');
  await Promise.all([fs.access(linePath), fs.access(colorPath)]);
  const [line, color] = await Promise.all([loadPage(linePath), loadPage(colorPath)]);
  const lineRgb = line.data, colorRgb = color.data;
  const framesTotal = FPS * SECONDS;
  const intro = Math.round(FPS * 0.8), hold = Math.round(FPS * 1.0);
  const revealFrames = framesTotal - intro - hold;
  const revealAt = makeRevealTimes(W,H,revealFrames);
  const buckets = Array.from({length: revealFrames}, () => []);
  for (let p=0; p<revealAt.length; p++) buckets[Math.min(revealFrames-1, revealAt[p])].push(p);
  // Each point on the continuous reveal front transitions gradually.
  const fadeFrames = 24;
  const encoder = await ensureEncoder();
  await fs.mkdir(path.dirname(outputPath), {recursive:true});
  const child = spawn(encoder,[outputPath,String(W),String(H),String(FPS)],{windowsHide:true,stdio:['pipe','ignore','pipe']});
  let err=''; child.stderr.on('data',d=>err+=d.toString());
  const closed = new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',c=>c===0?resolve():reject(new Error(err||`Кодировщик завершился с кодом ${c}`)));});
  const write = frame => new Promise((resolve,reject)=>child.stdin.write(frame,e=>e?reject(e):resolve()));
  const blank = Buffer.alloc(W*H*4,255);
  // BGRA buffer: белый фон + исходные чёрные линии; цвет раскрывается поверх по маске.
  const start = Buffer.from(blank);
  for (let p=0;p<W*H;p++) {
    const o=p*4, c=p*3;
    start[o]=lineRgb[c+2]; start[o+1]=lineRgb[c+1]; start[o+2]=lineRgb[c]; start[o+3]=255;
  }
  const finalFrame = Buffer.alloc(W*H*4,255);
  for (let p=0;p<W*H;p++) { const o=p*4,c=p*3; finalFrame[o]=colorRgb[c+2]; finalFrame[o+1]=colorRgb[c+1]; finalFrame[o+2]=colorRgb[c]; finalFrame[o+3]=255; }
  try {
    for(let f=0;f<intro;f++) await write(start);
    const frame=Buffer.from(start);
    for(let f=0;f<revealFrames;f++) {
      // A long smoothstep transition softens the single advancing reveal front.
      const first = Math.max(0, f - fadeFrames + 1);
      for (let startFrame = first; startFrame <= f; startFrame++) {
        const t = Math.min(1, (f - startFrame + 1) / fadeFrames);
        const alpha = t * t * (3 - 2 * t);
        for (const p of buckets[startFrame]) {
          const o = p * 4, c = p * 3;
          frame[o] = Math.round(lineRgb[c + 2] + (colorRgb[c + 2] - lineRgb[c + 2]) * alpha);
          frame[o + 1] = Math.round(lineRgb[c + 1] + (colorRgb[c + 1] - lineRgb[c + 1]) * alpha);
          frame[o + 2] = Math.round(lineRgb[c] + (colorRgb[c] - lineRgb[c]) * alpha);
        }
      }
      await write(frame);
    }
    for(let f=0;f<hold;f++) await write(finalFrame);
    child.stdin.end();
  } catch(e) { child.kill(); throw e; }
  await closed;
  console.log(`Готово: ${outputPath}`);
}

main().catch(e=>{ console.error(`ОШИБКА: ${e.message}`); process.exitCode=1; });
