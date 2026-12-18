import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { factoryRoot } from './paths.ts';

const imageExt = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const lineSuffix = /-(line|lineart|outline|sketch|bw|ink)$/i;
const colorSuffix = /-(color|colour|colored|coloured|flat|painted)$/i;
const csc = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';

export type ColorVideoOrder = 'diagonal' | 'down' | 'size';

export type ColorPair = {
  name: string;
  line: string;
  color: string;
};

export type ColorVideoOptions = {
  lineDir: string;
  colorDir?: string;
  outDir?: string;
  seconds?: number;
  fps?: number;
  order?: ColorVideoOrder;
  longEdge?: number;
  inspect?: (frame: number, total: number, bgra: Buffer, width: number, height: number) => void;
};

type Region = {
  area: number;
  sumX: number;
  sumY: number;
  start: number;
  count: number;
};

function stemOf(file: string) {
  return path.basename(file, path.extname(file))
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(lineSuffix, '')
    .replace(colorSuffix, '')
    .replace(/-+$/g, '');
}

function roleOf(file: string): 'line' | 'color' | 'plain' {
  const base = path.basename(file, path.extname(file)).toLowerCase().replace(/[\s_]+/g, '-');
  if (lineSuffix.test(base)) return 'line';
  if (colorSuffix.test(base)) return 'color';
  return 'plain';
}

async function listImages(dir: string) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && imageExt.has(path.extname(entry.name).toLowerCase()))
    .map((entry) => path.join(dir, entry.name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

async function findChildDir(dir: string, names: string[]) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  const found = entries.find((entry) => entry.isDirectory() && wanted.has(entry.name.toLowerCase()));
  return found ? path.join(dir, found.name) : '';
}

async function resolveFolders(lineDir: string, colorDir?: string) {
  const line = path.resolve(lineDir);
  const color = colorDir ? path.resolve(colorDir) : '';
  if (color && path.resolve(line) !== color) return { line, color, pairedByName: true };
  const lineSub = await findChildDir(line, ['line', 'lines', 'lineart', 'sketch', 'bw', 'чб', 'контур']);
  const colorSub = await findChildDir(line, ['color', 'colors', 'coloured', 'colored', 'цвет', 'цвета']);
  if (lineSub && colorSub) return { line: lineSub, color: colorSub, pairedByName: true };
  return { line, color: line, pairedByName: false };
}

export async function findColorPairs(lineDir: string, colorDir?: string): Promise<{ pairs: ColorPair[]; notes: string[] }> {
  const folders = await resolveFolders(lineDir, colorDir);
  const lineFiles = await listImages(folders.line);
  if (!lineFiles.length) throw new Error(`В папке контуров нет PNG, JPG или WebP: ${folders.line}`);

  if (!folders.pairedByName) {
    const groups = new Map<string, { line?: string; color?: string; plain: string[] }>();
    for (const file of lineFiles) {
      const key = stemOf(file) || path.basename(file);
      const group = groups.get(key) ?? { plain: [] };
      const role = roleOf(file);
      if (role === 'line' && !group.line) group.line = file;
      else if (role === 'color' && !group.color) group.color = file;
      else group.plain.push(file);
      groups.set(key, group);
    }
    const pairs: ColorPair[] = [];
    for (const [name, group] of groups) {
      const line = group.line ?? (group.color ? group.plain[0] : undefined);
      const color = group.color ?? (group.line ? group.plain[0] : undefined);
      if (line && color && line !== color) pairs.push({ name, line, color });
    }
    if (!pairs.length) {
      throw new Error(
        'Не вижу пар. Нужны две папки (контур и цвет) или файлы рядом: name-line.png и name-color.png. Подойдут и подпапки line и color.',
      );
    }
    const used = new Set(pairs.flatMap((pair) => [pair.line, pair.color]));
    const notes = lineFiles.filter((file) => !used.has(file)).map((file) => `без пары: ${path.basename(file)}`);
    return {
      pairs: pairs.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
      notes,
    };
  }

  const colorFiles = await listImages(folders.color);
  if (!colorFiles.length) throw new Error(`В папке цветных нет PNG, JPG или WebP: ${folders.color}`);
  const colorByStem = new Map<string, string>();
  for (const file of colorFiles) colorByStem.set(stemOf(file), file);
  const pairs: ColorPair[] = [];
  for (const file of lineFiles) {
    const name = stemOf(file);
    const color = colorByStem.get(name);
    if (color) pairs.push({ name: name || path.basename(file, path.extname(file)), line: file, color });
  }
  if (!pairs.length) {
    throw new Error('Имена файлов в двух папках не совпали. Контур и цвет должны называться одинаково, без учёта -line и -color.');
  }
  const matchedColor = new Set(pairs.map((pair) => pair.color));
  const matchedLine = new Set(pairs.map((pair) => pair.line));
  const notes = [
    ...lineFiles.filter((file) => !matchedLine.has(file)).map((file) => `контур без цвета: ${path.basename(file)}`),
    ...colorFiles.filter((file) => !matchedColor.has(file)).map((file) => `цвет без контура: ${path.basename(file)}`),
  ];
  return { pairs, notes };
}

function isInk(r: number, g: number, b: number) {
  const max = r > g ? (r > b ? r : b) : (g > b ? g : b);
  const min = r < g ? (r < b ? r : b) : (g < b ? g : b);
  const y = (r + g + b) / 3;
  return y < 145 || (max - min < 22 && y < 185);
}

function evenSize(width: number, height: number, longEdge: number) {
  const scale = longEdge / Math.max(width, height);
  let w = Math.max(2, Math.round(width * scale));
  let h = Math.max(2, Math.round(height * scale));
  if (w % 2) w += 1;
  if (h % 2) h += 1;
  return { w, h };
}

async function loadRgb(file: string, width: number, height: number) {
  const { data, info } = await sharp(file)
    .flatten({ background: '#ffffff' })
    .resize(width, height, { fit: 'contain', background: '#ffffff' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.channels !== 3 || info.width !== width || info.height !== height) {
    throw new Error(`Не удалось выровнять картинку: ${file}`);
  }
  return data;
}

function buildBuckets(line: Buffer, width: number, height: number, frames: number, order: ColorVideoOrder) {
  const n = width * height;
  const ink = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    if (isInk(line[o]!, line[o + 1]!, line[o + 2]!)) ink[i] = 1;
  }

  const labels = new Int32Array(n);
  const pixels = new Int32Array(n);
  const regions: Region[] = [];
  const qx = new Int32Array(n);
  const qy = new Int32Array(n);
  let filled = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const startIndex = y * width + x;
      if (ink[startIndex] || labels[startIndex]) continue;
      const region: Region = { area: 0, sumX: 0, sumY: 0, start: filled, count: 0 };
      let head = 0;
      let tail = 0;
      qx[tail] = x;
      qy[tail] = y;
      tail++;
      labels[startIndex] = regions.length + 1;
      while (head < tail) {
        const cx = qx[head]!;
        const cy = qy[head]!;
        head++;
        const ci = cy * width + cx;
        pixels[filled++] = ci;
        region.area++;
        region.sumX += cx;
        region.sumY += cy;
        if (cx > 0 && !ink[ci - 1] && !labels[ci - 1]) {
          labels[ci - 1] = regions.length + 1;
          qx[tail] = cx - 1;
          qy[tail] = cy;
          tail++;
        }
        if (cx + 1 < width && !ink[ci + 1] && !labels[ci + 1]) {
          labels[ci + 1] = regions.length + 1;
          qx[tail] = cx + 1;
          qy[tail] = cy;
          tail++;
        }
        if (cy > 0 && !ink[ci - width] && !labels[ci - width]) {
          labels[ci - width] = regions.length + 1;
          qx[tail] = cx;
          qy[tail] = cy - 1;
          tail++;
        }
        if (cy + 1 < height && !ink[ci + width] && !labels[ci + width]) {
          labels[ci + width] = regions.length + 1;
          qx[tail] = cx;
          qy[tail] = cy + 1;
          tail++;
        }
      }
      region.count = region.area;
      regions.push(region);
    }
  }

  const paintable = filled || 1;
  const bigCutoff = paintable * 0.38;
  const small: Region[] = [];
  const big: Region[] = [];
  for (const region of regions) (region.area > bigCutoff ? big : small).push(region);
  const center = (region: Region) => {
    const cx = region.sumX / region.area / width;
    const cy = region.sumY / region.area / height;
    return { cx, cy };
  };
  if (order === 'down') small.sort((a, b) => a.sumY / a.area - b.sumY / b.area || a.sumX / a.area - b.sumX / b.area);
  else if (order === 'size') small.sort((a, b) => a.area - b.area);
  else small.sort((a, b) => center(a).cx + center(a).cy - (center(b).cx + center(b).cy));
  big.sort((a, b) => a.area - b.area);
  const sequence = [...small, ...big];

  const buckets: number[][] = Array.from({ length: frames }, () => []);
  if (!sequence.length) return { buckets, regions: 0 };
  const weights = sequence.map((region) => Math.max(8, Math.sqrt(region.area)));
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  let cursor = 0;
  let prevX = 0;
  let prevY = 0;
  const seen = new Uint32Array(n);
  const dist = new Uint16Array(n);
  const qx2 = new Int32Array(n);
  let stamp = 1;

  sequence.forEach((region, index) => {
    const share = Math.max(1, Math.round((weights[index]! / weightSum) * frames));
    const room = frames - cursor;
    const span = index === sequence.length - 1 ? Math.max(1, room) : Math.min(share, Math.max(1, room));
    let seed = pixels[region.start]!;
    let best = Number.POSITIVE_INFINITY;
    for (let k = 0; k < region.count; k++) {
      const pixel = pixels[region.start + k]!;
      const x = pixel % width;
      const y = (pixel / width) | 0;
      const d = (x - prevX) * (x - prevX) + (y - prevY) * (y - prevY);
      if (d < best) {
        best = d;
        seed = pixel;
      }
    }
    let head = 0;
    let tail = 0;
    qx2[tail++] = seed;
    seen[seed] = stamp;
    dist[seed] = 0;
    let maxDist = 0;
    while (head < tail) {
      const pixel = qx2[head++]!;
      const d0 = dist[pixel]!;
      if (d0 > maxDist) maxDist = d0;
      const x = pixel % width;
      const y = (pixel / width) | 0;
      const next = [pixel - 1, pixel + 1, pixel - width, pixel + width];
      const ok = [x > 0, x + 1 < width, y > 0, y + 1 < height];
      for (let side = 0; side < 4; side++) {
        if (!ok[side]) continue;
        const ni = next[side]!;
        if (labels[ni] !== labels[seed] || seen[ni] === stamp) continue;
        seen[ni] = stamp;
        dist[ni] = d0 + 1;
        qx2[tail++] = ni;
      }
    }
    for (let k = 0; k < region.count; k++) {
      const pixel = pixels[region.start + k]!;
      const along = maxDist === 0 ? 0 : dist[pixel]! / (maxDist + 1);
      const frame = Math.min(frames - 1, cursor + Math.min(span - 1, Math.floor(along * span)));
      buckets[frame]!.push(pixel);
    }
    prevX = region.sumX / region.area;
    prevY = region.sumY / region.area;
    cursor += span;
    stamp++;
  });

  return { buckets, regions: regions.length };
}

async function ensureEncoder() {
  const source = path.join(factoryRoot, 'tools', 'h264writer.cs');
  const exe = path.join(factoryRoot, '.cache', 'h264writer.exe');
  await fs.mkdir(path.dirname(exe), { recursive: true });
  const [sourceStat, exeStat] = await Promise.all([
    fs.stat(source),
    fs.stat(exe).catch(() => null),
  ]);
  if (exeStat && exeStat.mtimeMs >= sourceStat.mtimeMs) return exe;
  await fs.access(csc).catch(() => {
    throw new Error('Не найден компилятор Windows (csc.exe). Ролик без него не собрать, скачивать FFmpeg я не стал.');
  });
  await new Promise<void>((resolve, reject) => {
    const child = spawn(csc, ['/nologo', '/optimize+', `/out:${exe}`, source], { windowsHide: true });
    let log = '';
    child.stdout.on('data', (chunk) => { log += chunk.toString(); });
    child.stderr.on('data', (chunk) => { log += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Не собрался кодировщик Windows.\n${log}`));
    });
  });
  return exe;
}

async function withEncoder(
  exe: string,
  output: string,
  width: number,
  height: number,
  fps: number,
  writeFrames: (write: (frame: Buffer) => Promise<void>) => Promise<void>,
) {
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.rm(output, { force: true });
  const child = spawn(exe, [output, String(width), String(height), String(fps)], {
    windowsHide: true,
    stdio: ['pipe', 'ignore', 'pipe'],
  });
  let err = '';
  child.stderr.on('data', (chunk) => { err += chunk.toString(); });
  const closed = new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(err.trim() || `Кодировщик завершился с кодом ${code}`));
    });
  });
  const write = (frame: Buffer) => new Promise<void>((resolve, reject) => {
    child.stdin.write(frame, (error) => (error ? reject(error) : resolve()));
  });
  try {
    await writeFrames(write);
    child.stdin.end();
  } catch (error) {
    child.kill();
    closed.catch(() => undefined);
    throw error;
  }
  await closed;
}

export async function renderColorVideos(options: ColorVideoOptions) {
  const { pairs, notes } = await findColorPairs(options.lineDir, options.colorDir);
  const outDir = path.resolve(options.outDir || path.join(factoryRoot, 'out', 'color-videos'));
  const seconds = Math.min(30, Math.max(2, options.seconds ?? 10));
  const fps = Math.min(30, Math.max(8, options.fps ?? 24));
  const order = options.order ?? 'diagonal';
  const longEdge = options.longEdge ?? 1080;
  const total = seconds * fps;
  const hold = Math.max(fps, Math.round(total * 0.1));
  const revealFrames = total - hold;
  const encoder = await ensureEncoder();
  const made: string[] = [];
  const used = new Set<string>();

  console.log(`Пар: ${pairs.length}. Ролик ${seconds} с, ${fps} кадров/с. Цвет идёт по областям, контур остаётся сверху.`);
  for (const note of notes) console.log(note);
  for (let index = 0; index < pairs.length; index++) {
    const pair = pairs[index]!;
    let name = pair.name || `page-${index + 1}`;
    while (used.has(name)) name = `${name}-2`;
    used.add(name);
    const output = path.join(outDir, `${name}.mp4`);
    console.log(`${index + 1}/${pairs.length} ${path.basename(output)}`);

    const meta = await sharp(pair.line).metadata();
    const sourceW = meta.width ?? 1000;
    const sourceH = meta.height ?? 1000;
    const { w, h } = evenSize(sourceW, sourceH, longEdge);
    const line = await loadRgb(pair.line, w, h);
    const color = await loadRgb(pair.color, w, h);
    const { buckets, regions } = buildBuckets(line, w, h, revealFrames, order);
    console.log(`  ${w}×${h}, областей ${regions}`);

    const bgra = Buffer.alloc(w * h * 4, 255);
    for (let i = 0; i < w * h; i++) {
      if (!isInk(line[i * 3]!, line[i * 3 + 1]!, line[i * 3 + 2]!)) continue;
      const o = i * 4;
      bgra[o] = line[i * 3 + 2]!;
      bgra[o + 1] = line[i * 3 + 1]!;
      bgra[o + 2] = line[i * 3]!;
    }
    await withEncoder(encoder, output, w, h, fps, async (write) => {
      const push = async (frameIndex: number) => {
        options.inspect?.(frameIndex, total, bgra, w, h);
        await write(bgra);
      };
      for (let frame = 0; frame < revealFrames; frame++) {
        const bucket = buckets[frame]!;
        for (const pixel of bucket) {
          const o = pixel * 4;
          const c = pixel * 3;
          bgra[o] = color[c + 2]!;
          bgra[o + 1] = color[c + 1]!;
          bgra[o + 2] = color[c]!;
        }
        await push(frame);
      }
      for (let frame = 0; frame < hold; frame++) await push(revealFrames + frame);
    });
    made.push(output);
  }
  console.log(`Ролики: ${outDir}`);
  return { outDir, files: made };
}
