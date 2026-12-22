import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { factoryRoot } from './paths.ts';

const imageExt = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const lineSuffix = /-(line|lineart|outline|sketch|bw|ink)$/i;
const colorSuffix = /-(color|colour|colored|coloured|flat|painted)$/i;
const csc = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';

const DEFAULT_BACKGROUND = '#f6d7dc'; // нежно-розовый

export type ColorVideoOrder = 'diagonal' | 'down' | 'size';
export type ColorVideoSize = 'pin' | 'story';
export type FinaleMode = 'drop' | 'lift';

const FINALE_SECONDS = 1.3; // длительность эффекта в конце
const FINALE_PEAK = 0.07; // на сколько страница увеличивается (0.07 = +7%)
const FINALE_LIFT = 26; // на сколько пикселей поднимается
const FINALE_BLUR = 7; // сила размытия в верхней точке

const frames: Record<ColorVideoSize, { width: number; height: number }> = {
  pin: { width: 1000, height: 1500 },
  story: { width: 1080, height: 1920 },
};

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
  size?: ColorVideoSize;
  audioPath?: string;
  backgroundPath?: string;
  backgroundColor?: string; // например '#f6d7dc'
  finale?: FinaleMode; // 'drop' падает на стол, 'lift' приподнимается и опускается
  inspect?: (frame: number, total: number, bgra: Buffer, width: number, height: number) => void | Promise<void>;
};

type Region = {
  area: number;
  sumX: number;
  sumY: number;
  start: number;
  count: number;
  gap?: boolean;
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

function frameFit(sourceW: number, sourceH: number, frameW: number, frameH: number, cover: boolean) {
  const scale = cover
    ? Math.max(frameW / sourceW, frameH / sourceH)
    : Math.min(frameW / sourceW, frameH / sourceH) * 0.9;
  let w = Math.max(2, Math.round(sourceW * scale));
  let h = Math.max(2, Math.round(sourceH * scale));
  if (w % 2) w += 1;
  if (h % 2) h += 1;
  return { w, h };
}

function placePage(canvas: Buffer, canvasW: number, canvasH: number, page: Buffer, pageW: number, pageH: number) {
  const left = Math.floor((canvasW - pageW) / 2);
  const top = Math.floor((canvasH - pageH) / 2);
  for (let y = 0; y < pageH; y++) {
    const destY = top + y;
    if (destY < 0 || destY >= canvasH) continue;
    let srcX = 0;
    let destX = left;
    let span = pageW;
    if (destX < 0) {
      srcX = -destX;
      span -= srcX;
      destX = 0;
    }
    if (destX + span > canvasW) span = canvasW - destX;
    if (span <= 0) continue;
    page.copy(canvas, (destY * canvasW + destX) * 4, (y * pageW + srcX) * 4, (y * pageW + srcX + span) * 4);
  }
}

async function loadBackground(file: string, width: number, height: number) {
  const rgba = await sharp(file)
    .rotate()
    .resize(width, height, { fit: 'cover', position: 'centre' })
    .ensureAlpha()
    .raw()
    .toBuffer();
  const bgra = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    bgra[i * 4] = rgba[i * 4 + 2]!;
    bgra[i * 4 + 1] = rgba[i * 4 + 1]!;
    bgra[i * 4 + 2] = rgba[i * 4]!;
    bgra[i * 4 + 3] = 255;
  }
  return bgra;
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

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [246, 215, 220];
  const v = parseInt(m[1]!, 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function solidCanvas(width: number, height: number, rgb: [number, number, number]) {
  const buf = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    buf[i * 4] = rgb[2];
    buf[i * 4 + 1] = rgb[1];
    buf[i * 4 + 2] = rgb[0];
    buf[i * 4 + 3] = 255;
  }
  return buf;
}

// оригинал цветной картинки, растянутый ровно под размер ч/б страницы
async function loadOriginalBgra(file: string, width: number, height: number) {
  const rgb = await sharp(file)
    .flatten({ background: '#ffffff' })
    .resize(width, height, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer();
  const bgra = Buffer.alloc(width * height * 4, 255);
  for (let i = 0; i < width * height; i++) {
    bgra[i * 4] = rgb[i * 3 + 2]!;
    bgra[i * 4 + 1] = rgb[i * 3 + 1]!;
    bgra[i * 4 + 2] = rgb[i * 3]!;
  }
  return bgra;
}

function blank(r: number, g: number, b: number) {
  const max = r > g ? (r > b ? r : b) : (g > b ? g : b);
  const min = r < g ? (r < b ? r : b) : (g < b ? g : b);
  return (r + g + b) / 3 > 242 && max - min < 14;
}

function contentBox(rgb: Buffer, width: number, height: number) {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  const step = Math.max(1, Math.floor(Math.max(width, height) / 400));
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const o = (y * width + x) * 3;
      const r = rgb[o]!;
      const g = rgb[o + 1]!;
      const b = rgb[o + 2]!;
      if (blank(r, g, b) || (r + g + b) / 3 < 18) continue;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < x0 || y1 < y0) return { x: 0, y: 0, w: width, h: height };
  const padX = Math.max(step, Math.round((x1 - x0) * 0.02));
  const padY = Math.max(step, Math.round((y1 - y0) * 0.02));
  const x = Math.max(0, x0 - padX);
  const y = Math.max(0, y0 - padY);
  return {
    x,
    y,
    w: Math.min(width - x, x1 - x0 + 1 + padX * 2),
    h: Math.min(height - y, y1 - y0 + 1 + padY * 2),
  };
}

function alignGuide(line: Buffer, color: Buffer, width: number, height: number) {
  const src = contentBox(color, width, height);
  const dst = contentBox(line, width, height);
  const guide = Buffer.alloc(width * height * 3, 255);
  for (let y = 0; y < dst.h; y++) {
    const sy = Math.min(height - 1, src.y + Math.floor(((y + 0.5) * src.h) / dst.h));
    const dy = dst.y + y;
    if (dy < 0 || dy >= height) continue;
    for (let x = 0; x < dst.w; x++) {
      const sx = Math.min(width - 1, src.x + Math.floor(((x + 0.5) * src.w) / dst.w));
      const dx = dst.x + x;
      if (dx < 0 || dx >= width) continue;
      const from = (sy * width + sx) * 3;
      const to = (dy * width + dx) * 3;
      guide[to] = color[from]!;
      guide[to + 1] = color[from + 1]!;
      guide[to + 2] = color[from + 2]!;
    }
  }
  return guide;
}

function dilateInk(ink: Uint8Array, width: number, height: number) {
  const out = new Uint8Array(ink.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (ink[i]) {
        out[i] = 1;
        continue;
      }
      let hit = 0;
      for (let dy = -1; dy <= 1 && !hit; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          if (ink[ny * width + nx]) {
            hit = 1;
            break;
          }
        }
      }
      out[i] = hit;
    }
  }
  return out;
}

function erodeInk(ink: Uint8Array, width: number, height: number) {
  const out = new Uint8Array(ink.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!ink[i]) continue;
      let solid = 1;
      for (let dy = -1; dy <= 1 && solid; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          if (!ink[ny * width + nx]) {
            solid = 0;
            break;
          }
        }
      }
      out[i] = solid;
    }
  }
  return out;
}

function closeInk(ink: Uint8Array, width: number, height: number) {
  const grown = dilateInk(dilateInk(ink, width, height), width, height);
  return erodeInk(erodeInk(grown, width, height), width, height);
}

function cleanGuide(guide: Buffer, width: number, height: number) {
  const n = width * height;
  const dark = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    const r = guide[o]!;
    const g = guide[o + 1]!;
    const b = guide[o + 2]!;
    const y = (r * 299 + g * 587 + b * 114) / 1000;
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    if (y < 125 || (y < 165 && sat < 40)) dark[i] = 1;
  }
  let mask: Uint8Array = dark;
  for (let i = 0; i < 3; i++) mask = dilateInk(mask, width, height);

  const out = Buffer.from(guide);
  const queue = new Int32Array(n);
  const done = new Uint8Array(n);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < n; i++) {
    if (!mask[i]) {
      done[i] = 1;
      queue[tail++] = i;
    }
  }
  const visit = (q: number, p: number) => {
    if (done[q]) return;
    done[q] = 1;
    out[q * 3] = out[p * 3]!;
    out[q * 3 + 1] = out[p * 3 + 1]!;
    out[q * 3 + 2] = out[p * 3 + 2]!;
    queue[tail++] = q;
  };
  while (head < tail) {
    const p = queue[head++]!;
    const x = p % width;
    if (x > 0) visit(p - 1, p);
    if (x + 1 < width) visit(p + 1, p);
    if (p >= width) visit(p - width, p);
    if (p + width < n) visit(p + width, p);
  }
  return { clean: out, dark };
}

function inkDistance(dark: Uint8Array, width: number, height: number) {
  const d = new Uint16Array(width * height);
  const BIG = 60000;
  for (let i = 0; i < d.length; i++) d[i] = dark[i] ? 0 : BIG;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      let v = d[i]!;
      if (x > 0) v = Math.min(v, d[i - 1]! + 1);
      if (y > 0) v = Math.min(v, d[i - width]! + 1);
      d[i] = v;
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const i = y * width + x;
      let v = d[i]!;
      if (x + 1 < width) v = Math.min(v, d[i + 1]! + 1);
      if (y + 1 < height) v = Math.min(v, d[i + width]! + 1);
      d[i] = v;
    }
  }
  return d;
}

function safeColor(r: number, g: number, b: number): [number, number, number] {
  // тёмным заливать нельзя никогда
  return (r * 299 + g * 587 + b * 114) / 1000 < 120 ? [255, 255, 255] : [r, g, b];
}

function flatColors(
  guide: Buffer,
  width: number,
  height: number,
  pixels: Int32Array,
  regions: Region[],
  fills: Buffer,
  walls: Uint8Array,
) {
  const n = width * height;
  const { clean, dark } = cleanGuide(guide, width, height);
  const dist = inkDistance(dark, width, height);
  const CAP = 12;

  // 1. Точки границы каждой области (для поиска смещения)
  const bounds: Int32Array[] = regions.map(() => new Int32Array(0));
  regions.forEach((region, idx) => {
    if (region.gap) return;
    const pts: number[] = [];
    for (let k = 0; k < region.count; k++) {
      const p = pixels[region.start + k]!;
      const x = p % width;
      const y = (p / width) | 0;
      if (
        (x > 0 && walls[p - 1]) || (x + 1 < width && walls[p + 1]) ||
        (y > 0 && walls[p - width]) || (y + 1 < height && walls[p + width])
      ) pts.push(p);
    }
    const stride = Math.max(1, Math.ceil(pts.length / 500));
    const pick: number[] = [];
    for (let k = 0; k < pts.length; k += stride) pick.push(pts[k]!);
    bounds[idx] = Int32Array.from(pick);
  });

  const score = (pts: Int32Array, dx: number, dy: number) => {
    let s = 0;
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k]!;
      const x = (p % width) + dx;
      const y = ((p / width) | 0) + dy;
      s += x < 0 || y < 0 || x >= width || y >= height ? CAP : Math.min(CAP, dist[y * width + x]!);
    }
    return s / Math.max(1, pts.length);
  };

  const match = (pts: Int32Array, px: number, py: number, radius: number, step: number, lambda: number) => {
    let bx = px;
    let by = py;
    let bs = Number.POSITIVE_INFINITY;
    const tryShift = (dx: number, dy: number) => {
      const s = score(pts, dx, dy) + lambda * ((dx - px) * (dx - px) + (dy - py) * (dy - py));
      if (s < bs) {
        bs = s;
        bx = dx;
        by = dy;
      }
    };
    for (let dy = py - radius; dy <= py + radius; dy += step) {
      for (let dx = px - radius; dx <= px + radius; dx += step) tryShift(dx, dy);
    }
    const cx = bx;
    const cy = by;
    for (let dy = cy - step; dy <= cy + step; dy++) {
      for (let dx = cx - step; dx <= cx + step; dx++) tryShift(dx, dy);
    }
    return [bx, by] as const;
  };

  // 2. Смещения: крупные области ищут сами, мелкие берут за основу соседние крупные
  const dxs = new Int32Array(regions.length);
  const dys = new Int32Array(regions.length);
  const solid: number[] = [];
  regions.forEach((region, idx) => {
    if (region.gap || bounds[idx]!.length < 40) return;
    const [dx, dy] = match(bounds[idx]!, 0, 0, 24, 3, 0.004);
    dxs[idx] = dx;
    dys[idx] = dy;
    solid.push(idx);
  });
  regions.forEach((region, idx) => {
    if (region.gap || bounds[idx]!.length >= 40) return;
    const cx = region.sumX / Math.max(1, region.area);
    const cy = region.sumY / Math.max(1, region.area);
    let near = -1;
    let nd = Number.POSITIVE_INFINITY;
    for (const s of solid) {
      const r = regions[s]!;
      const d = (r.sumX / r.area - cx) ** 2 + (r.sumY / r.area - cy) ** 2;
      if (d < nd) {
        nd = d;
        near = s;
      }
    }
    const px = near >= 0 ? dxs[near]! : 0;
    const py = near >= 0 ? dys[near]! : 0;
    if (bounds[idx]!.length >= 3) {
      const [dx, dy] = match(bounds[idx]!, px, py, 6, 2, 0.03);
      dxs[idx] = dx;
      dys[idx] = dy;
    } else {
      dxs[idx] = px;
      dys[idx] = py;
    }
  });

  // 3. Цвет области: главный цвет без тёмного, со своим смещением
  const sampleAt = (p: number, dx: number, dy: number) => {
    const x = Math.min(width - 1, Math.max(0, (p % width) + dx));
    const y = Math.min(height - 1, Math.max(0, ((p / width) | 0) + dy));
    return (y * width + x) * 3;
  };
  regions.forEach((region, idx) => {
    if (region.gap) return;
    const dx = dxs[idx]!;
    const dy = dys[idx]!;
    const bins = new Map<number, { r: number; g: number; b: number; n: number }>();
    for (let k = 0; k < region.count; k++) {
      const o = sampleAt(pixels[region.start + k]!, dx, dy);
      const r = clean[o]!;
      const g = clean[o + 1]!;
      const b = clean[o + 2]!;
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const bin = bins.get(key) ?? { r: 0, g: 0, b: 0, n: 0 };
      bin.r += r;
      bin.g += g;
      bin.b += b;
      bin.n++;
      bins.set(key, bin);
    }
    let best: { r: number; g: number; b: number; n: number } | undefined;
    for (const bin of bins.values()) if (!best || bin.n > best.n) best = bin;
    let flat: [number, number, number] | null = null;
    if (best) {
      const mr = best.r / best.n;
      const mg = best.g / best.n;
      const mb = best.b / best.n;
      let near = 0;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let k = 0; k < region.count; k++) {
        const o = sampleAt(pixels[region.start + k]!, dx, dy);
        const r = clean[o]!;
        const g = clean[o + 1]!;
        const b = clean[o + 2]!;
        if (Math.max(Math.abs(r - mr), Math.abs(g - mg), Math.abs(b - mb)) <= 40) {
          near++;
          sr += r;
          sg += g;
          sb += b;
        }
      }
      if (near / region.count >= 0.5) {
        flat = safeColor(Math.round(sr / near), Math.round(sg / near), Math.round(sb / near));
      }
    }
    for (let k = 0; k < region.count; k++) {
      const p = pixels[region.start + k]!;
      const o = p * 3;
      if (flat) {
        fills[o] = flat[0];
        fills[o + 1] = flat[1];
        fills[o + 2] = flat[2];
      } else {
        const s = sampleAt(p, dx, dy);
        const c = safeColor(clean[s]!, clean[s + 1]!, clean[s + 2]!);
        fills[o] = c[0];
        fills[o + 1] = c[1];
        fills[o + 2] = c[2];
      }
    }
  });

  // 4. Щели у линий: цвет ближайшей области
  const assigned = new Uint8Array(n);
  const gapMark = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  for (const region of regions) {
    for (let k = 0; k < region.count; k++) {
      const p = pixels[region.start + k]!;
      if (region.gap) gapMark[p] = 1;
      else {
        assigned[p] = 1;
        queue[tail++] = p;
      }
    }
  }
  const spread = (q: number, p: number) => {
    if (!gapMark[q] || assigned[q]) return;
    assigned[q] = 1;
    fills[q * 3] = fills[p * 3]!;
    fills[q * 3 + 1] = fills[p * 3 + 1]!;
    fills[q * 3 + 2] = fills[p * 3 + 2]!;
    queue[tail++] = q;
  };
  while (head < tail) {
    const p = queue[head++]!;
    const x = p % width;
    if (x > 0) spread(p - 1, p);
    if (x + 1 < width) spread(p + 1, p);
    if (p >= width) spread(p - width, p);
    if (p + width < n) spread(p + width, p);
  }
  // замкнутые щели (например, внутри букв), где соседей-областей нет
  for (let p = 0; p < n; p++) {
    if (!gapMark[p] || assigned[p]) continue;
    const c = safeColor(clean[p * 3]!, clean[p * 3 + 1]!, clean[p * 3 + 2]!);
    fills[p * 3] = c[0];
    fills[p * 3 + 1] = c[1];
    fills[p * 3 + 2] = c[2];
  }
}

function buildBuckets(line: Buffer, width: number, height: number, frames: number, order: ColorVideoOrder, guide: Buffer) {
  const n = width * height;
  const ink = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    if (isInk(line[o]!, line[o + 1]!, line[o + 2]!)) ink[i] = 1;
  }
  const walls = closeInk(ink, width, height);

  const labels = new Int32Array(n);
  const pixels = new Int32Array(n);
  const regions: Region[] = [];
  const qx = new Int32Array(n);
  const qy = new Int32Array(n);
  let filled = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const startIndex = y * width + x;
      if (walls[startIndex] || labels[startIndex]) continue;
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
        if (cx > 0 && !walls[ci - 1] && !labels[ci - 1]) {
          labels[ci - 1] = regions.length + 1;
          qx[tail] = cx - 1;
          qy[tail] = cy;
          tail++;
        }
        if (cx + 1 < width && !walls[ci + 1] && !labels[ci + 1]) {
          labels[ci + 1] = regions.length + 1;
          qx[tail] = cx + 1;
          qy[tail] = cy;
          tail++;
        }
        if (cy > 0 && !walls[ci - width] && !labels[ci - width]) {
          labels[ci - width] = regions.length + 1;
          qx[tail] = cx;
          qy[tail] = cy - 1;
          tail++;
        }
        if (cy + 1 < height && !walls[ci + width] && !labels[ci + width]) {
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

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const startIndex = y * width + x;
      if (!walls[startIndex] || ink[startIndex] || labels[startIndex]) continue;
      const region: Region = { area: 0, sumX: 0, sumY: 0, start: filled, count: 0, gap: true };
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
        const next = [ci - 1, ci + 1, ci - width, ci + width];
        const ok = [cx > 0, cx + 1 < width, cy > 0, cy + 1 < height];
        for (let side = 0; side < 4; side++) {
          if (!ok[side]) continue;
          const ni = next[side]!;
          if (!walls[ni] || ink[ni] || labels[ni]) continue;
          labels[ni] = regions.length + 1;
          qx[tail] = ni % width;
          qy[tail] = (ni / width) | 0;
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
  const fills = Buffer.alloc(n * 3, 255);
  flatColors(alignGuide(line, guide, width, height), width, height, pixels, regions, fills, walls);
  if (!sequence.length) return { buckets, regions: 0, fills };
  const weights = sequence.map((region) => region.area);
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  let cursor = 0;
  let prevX = 0;
  let prevY = 0;
  const seen = new Uint32Array(n);
  const dist = new Uint16Array(n);
  const qx2 = new Int32Array(n);
  let stamp = 1;

  sequence.forEach((region, index) => {
    const room = frames - cursor;
    const span = index === sequence.length - 1
      ? Math.max(0, room)
      : Math.min(Math.round((weights[index]! / weightSum) * frames), Math.max(0, room));
    const frameStart = Math.min(frames - 1, cursor);
    const slots = Math.max(1, span);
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
      const frame = Math.min(frames - 1, frameStart + Math.min(slots - 1, Math.floor(along * slots)));
      buckets[frame]!.push(pixel);
    }
    prevX = region.sumX / region.area;
    prevY = region.sumY / region.area;
    cursor += span;
    stamp++;
  });

  return { buckets, regions: regions.length, fills };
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
  audioPath: string,
  seconds: number,
  writeFrames: (write: (frame: Buffer) => Promise<void>) => Promise<void>,
) {
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.rm(output, { force: true });
  const args = [output, String(width), String(height), String(fps)];
  if (audioPath) args.push(audioPath, String(seconds));
  const child = spawn(exe, args, {
    windowsHide: true,
    stdio: ['pipe', 'ignore', 'pipe'],
  });
  let err = '';
  child.stderr.on('data', (chunk) => { err += chunk.toString(); });
  let rejectWrite: (error: Error) => void = () => undefined;
  child.stdin.on('error', (error) => {
    rejectWrite(new Error(err.trim() || (error instanceof Error ? error.message : String(error))));
  });
  const closed = new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(err.trim() || `Кодировщик завершился с кодом ${code}`));
    });
  });
  const write = (frame: Buffer) => new Promise<void>((resolve, reject) => {
    rejectWrite = reject;
    child.stdin.write(frame, (error) => {
      if (error) reject(new Error(err.trim() || error.message));
      else resolve();
    });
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

// ---------- финальный эффект: страница приподнимается / падает на стол ----------

type FinaleState = { scale: number; lift: number; blur: number; mix: number; shadow: number };

function smooth(x: number) {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
}

// t от 0 до 1: scale - масштаб, lift - подъём в px, blur - размытие,
// mix - доля оригинала (0 нарисованное, 1 оригинал), shadow - высота над столом (0 лежит)
function finaleState(t: number, mode: FinaleMode): FinaleState {
  const up = 0.38;
  if (t < up) {
    const p = t / up;
    const e = 1 - (1 - p) ** 3;
    return {
      scale: 1 + FINALE_PEAK * e,
      lift: FINALE_LIFT * e,
      blur: FINALE_BLUR * p,
      mix: smooth((p - 0.35) / 0.65), // подмена идёт, когда кадр уже размыт
      shadow: e,
    };
  }
  if (mode === 'lift') {
    if (t < 0.55) {
      return { scale: 1 + FINALE_PEAK, lift: FINALE_LIFT, blur: FINALE_BLUR, mix: 1, shadow: 1 };
    }
    const e = smooth((t - 0.55) / 0.45);
    return {
      scale: 1 + FINALE_PEAK * (1 - e),
      lift: FINALE_LIFT * (1 - e),
      blur: FINALE_BLUR * (1 - e),
      mix: 1,
      shadow: 1 - e,
    };
  }
  if (t < 0.8) {
    const p = (t - up) / (0.8 - up);
    const f = p * p; // падение ускоряется
    return {
      scale: 1 + FINALE_PEAK * (1 - f),
      lift: FINALE_LIFT * (1 - f),
      blur: FINALE_BLUR * (1 - p) ** 1.5,
      mix: 1,
      shadow: 1 - f,
    };
  }
  const q = (t - 0.8) / 0.2; // лёгкий отскок после посадки
  return { scale: 1 + 0.012 * Math.sin(Math.PI * q), lift: 0, blur: 0, mix: 1, shadow: 0 };
}

function blit(canvas: Buffer, cw: number, ch: number, img: Buffer, iw: number, ih: number, left: number, top: number) {
  const sx0 = left < 0 ? -left : 0;
  const dx0 = left + sx0;
  const span = Math.min(iw - sx0, cw - dx0);
  if (span <= 0) return;
  for (let y = 0; y < ih; y++) {
    const dy = top + y;
    if (dy < 0 || dy >= ch) continue;
    img.copy(canvas, (dy * cw + dx0) * 4, (y * iw + sx0) * 4, (y * iw + sx0 + span) * 4);
  }
}

function drawShadow(
  canvas: Buffer,
  cw: number,
  ch: number,
  left: number,
  top: number,
  w: number,
  h: number,
  spread: number,
  alpha: number,
) {
  const layers = 10;
  const k = 1 - alpha / layers;
  for (let i = 0; i < layers; i++) {
    const e = Math.round(spread * (1 - (2 * i) / (layers - 1)));
    const x0 = Math.max(0, left - e);
    const x1 = Math.min(cw, left + w + e);
    const y0 = Math.max(0, top - e);
    const y1 = Math.min(ch, top + h + e);
    if (x1 <= x0 || y1 <= y0) continue;
    for (let y = y0; y < y1; y++) {
      for (let o = (y * cw + x0) * 4, end = (y * cw + x1) * 4; o < end; o += 4) {
        canvas[o] = canvas[o]! * k;
        canvas[o + 1] = canvas[o + 1]! * k;
        canvas[o + 2] = canvas[o + 2]! * k;
      }
    }
  }
}

async function drawFinale(
  canvas: Buffer,
  base: Buffer,
  cw: number,
  ch: number,
  painted: Buffer,
  original: Buffer,
  mixed: Buffer,
  w: number,
  h: number,
  st: FinaleState,
) {
  canvas.set(base);
  const sw = Math.max(2, Math.round(w * st.scale));
  const sh = Math.max(2, Math.round(h * st.scale));
  // тень остаётся на столе: чем выше страница, тем шире и бледнее
  drawShadow(
    canvas,
    cw,
    ch,
    Math.floor((cw - w) / 2),
    Math.floor((ch - h) / 2) + Math.round(6 + 18 * st.shadow),
    w,
    h,
    4 + 22 * st.shadow,
    0.3 - 0.1 * st.shadow,
  );

  let page: Buffer = painted;
  if (st.mix >= 1) page = original;
  else if (st.mix > 0) {
    for (let i = 0; i < mixed.length; i++) mixed[i] = painted[i]! + (original[i]! - painted[i]!) * st.mix;
    page = mixed;
  }

  let out: Buffer = page;
  let ow = w;
  let oh = h;
  if (sw !== w || sh !== h || st.blur >= 0.3) {
    let img = sharp(page, { raw: { width: w, height: h, channels: 4 } });
    if (sw !== w || sh !== h) img = img.resize(sw, sh, { fit: 'fill' });
    if (st.blur >= 0.3) img = img.blur(st.blur);
    out = await img.raw().toBuffer();
    ow = sw;
    oh = sh;
  }
  blit(canvas, cw, ch, out, ow, oh, Math.floor((cw - ow) / 2), Math.floor((ch - oh) / 2 - st.lift));
}

export async function renderColorVideos(options: ColorVideoOptions) {
  const { pairs, notes } = await findColorPairs(options.lineDir, options.colorDir);
  const outDir = path.resolve(options.outDir || path.join(factoryRoot, 'out', 'color-videos'));
  const seconds = Math.min(30, Math.max(2, options.seconds ?? 10));
  const fps = Math.min(30, Math.max(8, options.fps ?? 24));
  const order = options.order ?? 'diagonal';
  const finale: FinaleMode = options.finale === 'lift' ? 'lift' : 'drop';
  const layout = frames[options.size ?? 'pin'];
  const audioPath = options.audioPath?.trim() ?? '';
  const backgroundPath = options.backgroundPath?.trim() ?? '';
  const bgRgb = hexToRgb(options.backgroundColor?.trim() || DEFAULT_BACKGROUND);
  if (audioPath) {
    await fs.access(audioPath).catch(() => {
      throw new Error(`Не найден файл музыки: ${audioPath}`);
    });
  }
  if (backgroundPath) {
    await fs.access(backgroundPath).catch(() => {
      throw new Error(`Не найден фон: ${backgroundPath}`);
    });
  }
  const total = seconds * fps;
  const intro = Math.round(fps * 0.8); // чёрно-белая страница в начале
  const fade = Math.round(fps * FINALE_SECONDS); // эффект появления готовой картинки
  const hold = Math.max(fps, Math.round(total * 0.1)); // оригинал в конце
  const revealFrames = Math.max(fps, total - intro - fade - hold);
  const encoder = await ensureEncoder();
  const made: string[] = [];
  const used = new Set<string>();

  console.log(
    `Пар: ${pairs.length}. Кадр ${layout.width}×${layout.height}, ${seconds} с. Страница целиком на фоне, финал: ${finale === 'drop' ? 'падает на стол' : 'приподнимается'}. ${audioPath ? 'Музыка затихает в конце.' : 'Без музыки.'}`,
  );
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
    const { w, h } = frameFit(sourceW, sourceH, layout.width, layout.height, false); // страница целиком, с полями
    const line = await loadRgb(pair.line, w, h);
    const color = await loadRgb(pair.color, w, h);
    const original = await loadOriginalBgra(pair.color, w, h);
    const { buckets, regions, fills } = buildBuckets(line, w, h, revealFrames, order, color);
    console.log(`  страница ${w}×${h} внутри ${layout.width}×${layout.height}, областей ${regions}`);

    const bgra = Buffer.alloc(w * h * 4, 255);
    const paint = Buffer.alloc(w * h * 4, 255); // заливка без линий
    const mixed = Buffer.alloc(w * h * 4, 255); // кадр перехода
    const contour: number[] = [];
    for (let i = 0; i < w * h; i++) {
      if ((line[i * 3]! + line[i * 3 + 1]! + line[i * 3 + 2]!) / 3 < 250) contour.push(i);
    }
    const stampContour = () => {
      for (const i of contour) {
        const o = i * 4;
        const c = i * 3;
        bgra[o] = (paint[o]! * line[c + 2]!) / 255;
        bgra[o + 1] = (paint[o + 1]! * line[c + 1]!) / 255;
        bgra[o + 2] = (paint[o + 2]! * line[c]!) / 255;
      }
    };
    const canvas = backgroundPath
      ? await loadBackground(backgroundPath, layout.width, layout.height)
      : solidCanvas(layout.width, layout.height, bgRgb);
    const base = Buffer.from(canvas); // чистый фон для кадров эффекта
    await withEncoder(encoder, output, layout.width, layout.height, fps, audioPath, seconds, async (write) => {
      let frameNo = 0;
      const emit = async () => {
        await options.inspect?.(frameNo, total, canvas, layout.width, layout.height);
        frameNo++;
        await write(canvas);
      };
      const push = async (page: Buffer) => {
        placePage(canvas, layout.width, layout.height, page, w, h);
        await emit();
      };

      // 1. чёрно-белая страница
      stampContour();
      for (let frame = 0; frame < intro; frame++) await push(bgra);

      // 2. раскрашивание
      for (let frame = 0; frame < revealFrames; frame++) {
        for (const pixel of buckets[frame]!) {
          const o = pixel * 4;
          const c = pixel * 3;
          paint[o] = bgra[o] = fills[c + 2]!;
          paint[o + 1] = bgra[o + 1] = fills[c + 1]!;
          paint[o + 2] = bgra[o + 2] = fills[c]!;
        }
        stampContour();
        await push(bgra);
      }

      // 3. готовая картинка приподнимается / падает на стол
      const painted = Buffer.from(bgra);
      for (let frame = 1; frame <= fade; frame++) {
        await drawFinale(
          canvas, base, layout.width, layout.height, painted, original, mixed, w, h,
          finaleState(frame / fade, finale),
        );
        await emit();
      }

      // 4. оригинал лежит на столе
      await drawFinale(
        canvas, base, layout.width, layout.height, painted, original, mixed, w, h,
        finaleState(1, finale),
      );
      for (let frame = 0; frame < hold; frame++) await emit();
    });
    made.push(output);
  }
  console.log(`Ролики: ${outDir}`);
  return { outDir, files: made };
}