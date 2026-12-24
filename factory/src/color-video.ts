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

// ---------- настройки раскраски «только по чёрно-белой» ----------
export type ColorStyle = 'fill' | 'pencil';
const LINE_ONLY_STYLE: ColorStyle = 'pencil'; // 'pencil' = карандаш, 'fill' = сплошная заливка
const PALETTE = ['#f29aa3', '#f7d07a', '#9fd4b4', '#f6b894', '#9cc5ee', '#cfa8e3', '#f4b3cf', '#c4e29a'];
const MIN_REGION_SHARE = 0.0002; // области меньше этой доли кадра не красятся (глаза, дырки букв)
const BACKGROUND_SHARE = 0.25; // область больше этой доли страницы считается фоном и остаётся белой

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
  color: string; // пусто = цветной пары нет, красим по палитре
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
  style?: ColorStyle; // для картинок без цветной пары
  inspect?: (frame: number, total: number, bgra: Buffer, width: number, height: number) => void | Promise<void>;
};

type Region = {
  area: number;
  sumX: number;
  sumY: number;
  start: number;
  count: number;
  gap?: boolean;
  skip?: boolean;
};

type RGB = [number, number, number];
type LinePlan = { style: ColorStyle; seed: number };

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
      // цветных пар нет: каждая картинка красится сама по палитре
      for (const [name, group] of groups) {
        const file = group.line ?? (group.color ? undefined : group.plain[0]);
        if (file) pairs.push({ name, line: file, color: '' });
      }
      if (!pairs.length) {
        throw new Error('Не вижу картинок для раскраски. Положите чёрно-белые PNG/JPG в папку контуров.');
      }
      return {
        pairs: pairs.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
        notes: ['Цветных пар нет: красим по чёрно-белой картинке, цвета из палитры.'],
      };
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
  const notes: string[] = [];
  for (const file of lineFiles) {
    if (matchedLine.has(file)) continue;
    pairs.push({ name: stemOf(file) || path.basename(file, path.extname(file)), line: file, color: '' });
    notes.push(`контур без цвета, красим по палитре: ${path.basename(file)}`);
  }
  for (const file of colorFiles) {
    if (!matchedColor.has(file)) notes.push(`цвет без контура: ${path.basename(file)}`);
  }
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

function placePage(canvas: Buffer, canvasW: number, canvasH: number, page: Buffer, pageW: number, pageH: number, offsetY = 0) {
  const left = Math.floor((canvasW - pageW) / 2);
  const top = Math.floor((canvasH - pageH) / 2) + Math.round(offsetY);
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

// Автоматическое совмещение цветного образца с контуром.
// Ищем именно тёмные нейтральные пиксели (чёрные линии), чтобы цветная
// заливка и фактура бумаги не влияли на оценку границ рисунка.
type InkBounds = { left: number; top: number; right: number; bottom: number };

function findInkBounds(rgb: Buffer, width: number, height: number): InkBounds | null {
  const columns = new Uint32Array(width);
  const rows = new Uint32Array(height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const r = rgb[i]!, g = rgb[i + 1]!, b = rgb[i + 2]!;
      const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (luminance < 125 && chroma < 85) {
        columns[x]++;
        rows[y]++;
      }
    }
  }
  // Не учитываем одиночные точки и случайный шум по краям страницы.
  const xs: number[] = [], ys: number[] = [];
  for (let x = 0; x < width; x++) if (columns[x]! >= 2) xs.push(x);
  for (let y = 0; y < height; y++) if (rows[y]! >= 2) ys.push(y);
  if (xs.length < 2 || ys.length < 2) return null;
  return { left: xs[0]!, top: ys[0]!, right: xs[xs.length - 1]! + 1, bottom: ys[ys.length - 1]! + 1 };
}

async function alignColorToLine(line: Buffer, color: Buffer, width: number, height: number) {
  const lineBounds = findInkBounds(line, width, height);
  const colorBounds = findInkBounds(color, width, height);
  if (!lineBounds || !colorBounds) {
    console.log('  Совмещение: не удалось надёжно определить контуры; оставлено исходное положение.');
    return color;
  }

  const lineW = lineBounds.right - lineBounds.left;
  const lineH = lineBounds.bottom - lineBounds.top;
  const colorW = colorBounds.right - colorBounds.left;
  const colorH = colorBounds.bottom - colorBounds.top;
  const scaleX = lineW / colorW;
  const scaleY = lineH / colorH;
  // Единый масштаб сохраняет пропорции рисунка; положение центров задаёт сдвиг.
  const scale = Math.sqrt(scaleX * scaleY);
  if (!Number.isFinite(scale) || scale < 0.70 || scale > 1.43) {
    console.log(`  Совмещение: различие размеров контуров слишком велико (${scale.toFixed(3)}); оставлено исходное положение.`);
    return color;
  }

  if (Math.abs(scaleX - scaleY) / scale > 0.10) {
    console.log(`  Совмещение: контуры различаются не только масштабом (X ${scaleX.toFixed(3)}, Y ${scaleY.toFixed(3)}); применён компромиссный равномерный масштаб.`);
  }

  const resizedW = Math.max(1, Math.round(width * scale));
  const resizedH = Math.max(1, Math.round(height * scale));
  const resized = await sharp(color, { raw: { width, height, channels: 3 } })
    .resize(resizedW, resizedH, { fit: 'fill', kernel: 'lanczos3' })
    .raw().toBuffer();
  const output = Buffer.alloc(width * height * 3, 255);
  const lineCenterX = (lineBounds.left + lineBounds.right) / 2;
  const lineCenterY = (lineBounds.top + lineBounds.bottom) / 2;
  const colorCenterX = (colorBounds.left + colorBounds.right) / 2;
  const colorCenterY = (colorBounds.top + colorBounds.bottom) / 2;
  const offsetX = Math.round(lineCenterX - colorCenterX * scale);
  const offsetY = Math.round(lineCenterY - colorCenterY * scale);

  for (let sy = 0; sy < resizedH; sy++) {
    const dy = offsetY + sy;
    if (dy < 0 || dy >= height) continue;
    const sx0 = Math.max(0, -offsetX);
    const sx1 = Math.min(resizedW, width - offsetX);
    if (sx1 <= sx0) continue;
    const sourceStart = (sy * resizedW + sx0) * 3;
    const destStart = (dy * width + offsetX + sx0) * 3;
    resized.copy(output, destStart, sourceStart, sourceStart + (sx1 - sx0) * 3);
  }
  const shiftX = offsetX - Math.round((width - resizedW) / 2);
  const shiftY = offsetY - Math.round((height - resizedH) / 2);
  console.log(`  Автосовмещение: масштаб ${(scale * 100).toFixed(1)}%, сдвиг ${shiftX}px / ${shiftY}px.`);
  return output;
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

// ---------- раскраска только по чёрно-белой картинке ----------

function mulberry32(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x: number, y: number) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function hashString(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

// Выбирает, какие области красить и какими цветами. Фон, крупные поля и мелочь получают skip.
function assignPalette(
  labels: Int32Array,
  regions: Region[],
  pixels: Int32Array,
  width: number,
  height: number,
  walls: Uint8Array,
  seed: number,
): (RGB | null)[] {
  const n = width * height;
  const colors: (RGB | null)[] = regions.map(() => null);
  let paintable = 0;
  for (const region of regions) if (!region.gap) paintable += region.area;
  paintable = Math.max(1, paintable);

  const candidates: number[] = [];
  regions.forEach((region, idx) => {
    if (region.gap) {
      region.skip = true;
      return;
    }
    let border = false;
    for (let k = 0; k < region.count; k++) {
      const p = pixels[region.start + k]!;
      const x = p % width;
      const y = (p / width) | 0;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
        border = true;
        break;
      }
    }
    const tiny = region.area < n * MIN_REGION_SHARE;
    const huge = region.area > paintable * BACKGROUND_SHARE;
    if (border || tiny || huge) {
      region.skip = true;
      return;
    }
    candidates.push(idx);
  });

  // соседи: смотрим от границы области наружу через линию
  const neighbors = new Map<number, Set<number>>();
  const dirs: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (const idx of candidates) {
    const region = regions[idx]!;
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
    const stride = Math.max(1, Math.ceil(pts.length / 250));
    const set = new Set<number>();
    for (let k = 0; k < pts.length; k += stride) {
      const px = pts[k]! % width;
      const py = (pts[k]! / width) | 0;
      for (const [dx, dy] of dirs) {
        let x = px;
        let y = py;
        for (let step = 1; step <= 18; step++) {
          x += dx;
          y += dy;
          if (x < 0 || y < 0 || x >= width || y >= height) break;
          const lab = labels[y * width + x]!;
          if (lab === 0) continue;
          if (lab === idx + 1) break;
          if (regions[lab - 1]!.gap) continue;
          set.add(lab - 1);
          break;
        }
      }
    }
    neighbors.set(idx, set);
  }

  const rnd = mulberry32(seed);
  const palette = PALETTE.map((hex) => hexToRgb(hex));
  const usage = new Array<number>(palette.length).fill(0);
  const chosen = new Map<number, number>();
  const bySize = [...candidates].sort((a, b) => regions[b]!.area - regions[a]!.area);
  for (const idx of bySize) {
    const banned = new Set<number>();
    for (const nb of neighbors.get(idx) ?? []) {
      const c = chosen.get(nb);
      if (c !== undefined) banned.add(c);
    }
    let options = palette.map((_, i) => i).filter((i) => !banned.has(i));
    if (!options.length) options = palette.map((_, i) => i);
    let best = options[0]!;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const i of options) {
      const s = usage[i]! + rnd() * 0.9;
      if (s < bestScore) {
        bestScore = s;
        best = i;
      }
    }
    chosen.set(idx, best);
    usage[best]!++;
    colors[idx] = palette[best]!;
  }
  return colors;
}

function paletteFills(pixels: Int32Array, regions: Region[], colors: (RGB | null)[], fills: Buffer) {
  regions.forEach((region, idx) => {
    const col = colors[idx];
    if (!col || region.gap) return;
    for (let k = 0; k < region.count; k++) {
      const o = pixels[region.start + k]! * 3;
      fills[o] = col[0];
      fills[o + 1] = col[1];
      fills[o + 2] = col[2];
    }
  });
}

// один карандашный штрих: u - поперёк штриха, v - вдоль
function strokeAlpha(u: number, v: number, sp: number, layer: number) {
  const t = u / sp;
  const k = Math.floor(t);
  const f = t - k - 0.5;
  const h1 = hash2(k, layer * 131);
  const h2 = hash2(k, layer * 131 + 7);
  const center = (h1 - 0.5) * 0.35 + 0.08 * Math.sin(v * 0.045 + k * 1.3);
  const half = 0.3 + 0.14 * h2;
  const d = Math.abs(f - center);
  if (d >= half) return 0;
  const edge = Math.min(1, (half - d) / 0.12);
  const pressure = 0.7 + 0.3 * Math.sin(v * 0.03 + k * 1.9 + layer);
  return edge * pressure;
}

// Закрашивает области штриховкой. Возвращает порядок появления пикселей (0..1) внутри области:
// штрихи рисуются по очереди, зигзагом.
function pencilFills(
  width: number,
  height: number,
  pixels: Int32Array,
  regions: Region[],
  colors: (RGB | null)[],
  fills: Buffer,
  seed: number,
) {
  const order = new Float32Array(width * height);
  const sp = Math.max(5, Math.round(width / 150));
  regions.forEach((region, idx) => {
    const col = colors[idx];
    if (!col || region.gap) return;
    const rnd = mulberry32(seed + idx * 7919);
    const a1 = Math.PI / 4 + (rnd() - 0.5) * 0.5;
    const a2 = a1 + 0.6 + rnd() * 0.3;
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    const c2 = Math.cos(a2);
    const s2 = Math.sin(a2);

    let umin = Number.POSITIVE_INFINITY;
    let umax = Number.NEGATIVE_INFINITY;
    let vmin = Number.POSITIVE_INFINITY;
    let vmax = Number.NEGATIVE_INFINITY;
    for (let k = 0; k < region.count; k++) {
      const p = pixels[region.start + k]!;
      const x = p % width;
      const y = (p / width) | 0;
      const u = x * c1 + y * s1;
      const v = -x * s1 + y * c1;
      if (u < umin) umin = u;
      if (u > umax) umax = u;
      if (v < vmin) vmin = v;
      if (v > vmax) vmax = v;
    }
    const strokes = Math.max(1, Math.ceil((umax - umin) / sp) + 1);
    const vr = Math.max(1, vmax - vmin);
    const cr = col[0] * 0.93;
    const cg = col[1] * 0.93;
    const cb = col[2] * 0.93;

    for (let k = 0; k < region.count; k++) {
      const p = pixels[region.start + k]!;
      const x = p % width;
      const y = (p / width) | 0;
      const u = x * c1 + y * s1;
      const v = -x * s1 + y * c1;
      const u2 = x * c2 + y * s2;
      const v2 = -x * s2 + y * c2;

      const grain = hash2(x * 3 + 1, y * 7 + 2);
      const grainMul = (0.55 + 0.6 * grain) * (grain < 0.12 ? 0.4 : 1);
      const l1 = strokeAlpha(u - umin, v, sp, idx * 2 + 1) * 0.9 * grainMul;
      const l2 = strokeAlpha(u2, v2, sp, idx * 2 + 2) * 0.5 * grainMul;
      let alpha = 1 - (1 - l1) * (1 - l2);
      alpha = Math.min(1, alpha + 0.1 * (0.5 + grain));

      const o = p * 3;
      fills[o] = 255 * (1 - alpha) + cr * alpha;
      fills[o + 1] = 255 * (1 - alpha) + cg * alpha;
      fills[o + 2] = 255 * (1 - alpha) + cb * alpha;

      const k1 = Math.min(strokes - 1, Math.max(0, Math.floor((u - umin) / sp)));
      const vn = (v - vmin) / vr;
      const within = k1 & 1 ? 1 - vn : vn;
      order[p] = Math.min(0.999, (k1 + within) / strokes);
    }
  });
  return order;
}

function buildBuckets(
  line: Buffer,
  width: number,
  height: number,
  frames: number,
  order: ColorVideoOrder,
  guide: Buffer | null,
  plan: LinePlan | null,
) {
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

  const colors = plan ? assignPalette(labels, regions, pixels, width, height, walls, plan.seed) : null;
  const usable = plan ? regions.filter((region) => !region.gap) : regions;

  const paintable = filled || 1;
  const bigCutoff = paintable * 0.38;
  const small: Region[] = [];
  const big: Region[] = [];
  for (const region of usable) (region.area > bigCutoff ? big : small).push(region);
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
  let pencilOrder: Float32Array | null = null;
  if (plan && colors) {
    if (plan.style === 'pencil') pencilOrder = pencilFills(width, height, pixels, regions, colors, fills, plan.seed);
    else paletteFills(pixels, regions, colors, fills);
  } else {
    flatColors(alignGuide(line, guide!, width, height), width, height, pixels, regions, fills, walls);
  }
  if (!sequence.length) return { buckets, regions: 0, fills };
  const frameOf = plan ? new Int32Array(n).fill(-1) : null;
  const weights = sequence.map((region) => (region.skip ? 0 : region.area));
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0) || 1;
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
    if (region.skip) {
      cursor += span;
      return;
    }
    const frameStart = Math.min(frames - 1, cursor);
    const slots = Math.max(1, span);
    const pencil = pencilOrder !== null && !region.gap;
    let maxDist = 0;
    if (!pencil) {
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
    }
    for (let k = 0; k < region.count; k++) {
      const pixel = pixels[region.start + k]!;
      const along = pencil
        ? pencilOrder![pixel]!
        : maxDist === 0 ? 0 : dist[pixel]! / (maxDist + 1);
      const frame = Math.min(frames - 1, frameStart + Math.min(slots - 1, Math.floor(along * slots)));
      buckets[frame]!.push(pixel);
      if (frameOf) frameOf[pixel] = frame;
    }
    prevX = region.sumX / region.area;
    prevY = region.sumY / region.area;
    cursor += span;
    stamp++;
  });

  // сплошная заливка: щели у линий получают цвет и время соседней области
  if (plan && frameOf && plan.style === 'fill') {
    const queue = new Int32Array(n);
    let head = 0;
    let tail = 0;
    for (let p = 0; p < n; p++) if (frameOf[p]! >= 0) queue[tail++] = p;
    const isGap = (p: number) => {
      const lab = labels[p]!;
      return lab > 0 && regions[lab - 1]!.gap === true;
    };
    const visit = (q: number, p: number) => {
      if (frameOf[q]! >= 0 || !isGap(q)) return;
      frameOf[q] = frameOf[p]!;
      fills[q * 3] = fills[p * 3]!;
      fills[q * 3 + 1] = fills[p * 3 + 1]!;
      fills[q * 3 + 2] = fills[p * 3 + 2]!;
      buckets[frameOf[q]!]!.push(q);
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
  }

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


// ---------- непрерывное проявление готового цветного образца ----------
export type RevealVideoOptions = Omit<ColorVideoOptions, 'order' | 'style' | 'finale'>;

function revealRng(seed = 91731) {
  let x = seed >>> 0;
  return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; };
}

function makeRevealTimes(width: number, height: number, revealFrames: number, seed: number) {
  // Точная механика одобренного генератора: единый диагональный фронт,
  // слегка искривлённый низкочастотным шумом. Без отдельных пятен и мазков.
  const gridW = 7, gridH = 10;
  const random = revealRng(seed);
  const grid = Array.from({ length: gridH + 1 }, () =>
    Array.from({ length: gridW + 1 }, () => random())
  );
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const noiseAt = (x: number, y: number) => {
    const gx = x / width * gridW;
    const gy = y / height * gridH;
    const ix = Math.min(gridW - 1, Math.floor(gx));
    const iy = Math.min(gridH - 1, Math.floor(gy));
    const fx = smooth(gx - ix), fy = smooth(gy - iy);
    const a = grid[iy]![ix]! * (1 - fx) + grid[iy]![ix + 1]! * fx;
    const b = grid[iy + 1]![ix]! * (1 - fx) + grid[iy + 1]![ix + 1]! * fx;
    return a * (1 - fy) + b * fy;
  };

  const when = new Uint16Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Широкий диагональный проход — основное движение;
      // шум только мягко изгибает его границу.
      const sweep = 0.58 * (x / (width - 1)) + 0.42 * (y / (height - 1));
      const organic = (noiseAt(x, y) - 0.5) * 0.22;
      const progress = Math.max(0, Math.min(1, sweep + organic));
      when[y * width + x] = Math.min(revealFrames - 1,
        Math.floor(progress * (revealFrames - 1)));
    }
  }
  return when;
}

export async function renderRevealVideos(options: RevealVideoOptions) {
  const { pairs, notes } = await findColorPairs(options.lineDir, options.colorDir);
  const paired = pairs.filter((pair) => pair.color);
  if (!paired.length) throw new Error('Для режима постепенного проявления нужны пары: чёрно-белый контур и цветной образец.');
  const outDir = path.resolve(options.outDir || path.join(factoryRoot, 'out', 'color-videos'));
  // Общая длительность — не меньше 10 секунд; последние 2 секунды отведены финальной анимации.
  const seconds = Math.min(30, Math.max(10, options.seconds ?? 10));
  const finaleSeconds = 2;
  const revealSeconds = seconds - finaleSeconds;
  const fps = 24;
  const layout = frames[options.size ?? 'pin'];
  const audioPath = options.audioPath?.trim() ?? '';
  const backgroundPath = options.backgroundPath?.trim() ?? '';
  const bgRgb = hexToRgb(options.backgroundColor?.trim() || DEFAULT_BACKGROUND);
  if (audioPath) await fs.access(audioPath).catch(() => { throw new Error(`Не найден файл музыки: ${audioPath}`); });
  if (backgroundPath) await fs.access(backgroundPath).catch(() => { throw new Error(`Не найден фон: ${backgroundPath}`); });
  const total = seconds * fps;
  const intro = Math.round(fps * 0.8);
  const finaleFrames = finaleSeconds * fps;
  const revealFrames = Math.max(fps, total - intro - finaleFrames);
  const encoder = await ensureEncoder();
  const made: string[] = [];
  const used = new Set<string>();
  console.log(`Постепенное проявление: ${paired.length} пар. ${layout.width}×${layout.height}, ${seconds} с (проявление ${revealSeconds} с + финальная анимация 2 с), 24 FPS. ${audioPath ? 'Музыка включена.' : 'Без музыки.'}`);
  for (const note of notes) console.log(note);
  for (let index = 0; index < paired.length; index++) {
    const pair = paired[index]!;
    let name = pair.name || `page-${index+1}`;
    while (used.has(name)) name = `${name}-2`;
    used.add(name);
    const output = path.join(outDir, `${name}.mp4`);
    console.log(`${index+1}/${paired.length} ${path.basename(output)} — постепенное проявление`);
    const meta = await sharp(pair.line).metadata();
    const sourceW = meta.width ?? 1000, sourceH = meta.height ?? 1500;
    const { w, h } = frameFit(sourceW, sourceH, layout.width, layout.height, false);
    const line = await loadRgb(pair.line, w, h);
    const rawColor = await loadRgb(pair.color, w, h);
    const color = await alignColorToLine(line, rawColor, w, h);
    const revealAt = makeRevealTimes(w, h, revealFrames, 20261222 + index * 7919);
    const buckets = Array.from({ length: revealFrames }, () => [] as number[]);
    for (let pixel=0; pixel<revealAt.length; pixel++) buckets[Math.min(revealFrames-1, revealAt[pixel]!) ]!.push(pixel);
    const start = Buffer.alloc(w*h*4, 255);
    const finalFrame = Buffer.alloc(w*h*4, 255);
    for (let pixel=0; pixel<w*h; pixel++) {
      const o=pixel*4, c=pixel*3;
      start[o]=line[c+2]!; start[o+1]=line[c+1]!; start[o+2]=line[c]!;
      finalFrame[o]=color[c+2]!; finalFrame[o+1]=color[c+1]!; finalFrame[o+2]=color[c]!;
    }
    const canvas = backgroundPath ? await loadBackground(backgroundPath, layout.width, layout.height) : solidCanvas(layout.width, layout.height, bgRgb);
    const baseCanvas = Buffer.from(canvas);
    await withEncoder(encoder, output, layout.width, layout.height, fps, audioPath, seconds, async (write) => {
      const push = async (page: Buffer, offsetY = 0) => { canvas.set(baseCanvas); placePage(canvas, layout.width, layout.height, page, w, h, offsetY); await write(canvas); };
      for (let f=0; f<intro; f++) await push(start);
      const frame = Buffer.from(start);
      const fadeFrames = 24;
      for (let f=0; f<revealFrames; f++) {
        // Каждое новое пятно плавно проявляется через smoothstep, без резкого включения пикселей.
        const first = Math.max(0, f - fadeFrames + 1);
        for (let startFrame = first; startFrame <= f; startFrame++) {
          const t = Math.min(1, (f - startFrame + 1) / fadeFrames);
          const alpha = t * t * (3 - 2 * t);
          for (const pixel of buckets[startFrame]!) {
            const o = pixel * 4, c = pixel * 3;
            frame[o] = Math.round(line[c + 2]! + (color[c + 2]! - line[c + 2]!) * alpha);
            frame[o + 1] = Math.round(line[c + 1]! + (color[c + 1]! - line[c + 1]!) * alpha);
            frame[o + 2] = Math.round(line[c]! + (color[c]! - line[c]!) * alpha);
          }
        }
        await push(frame);
      }
      // Финальная картинка делает два мягких подпрыгивания и спокойно возвращается на место.
      for (let f = 0; f < finaleFrames; f++) {
        const t = (f + 1) / finaleFrames;
        const hop = Math.abs(Math.sin(2 * Math.PI * t));
        const damping = Math.exp(-2.0 * t);
        const offsetY = -Math.round(24 * hop * damping);
        await push(finalFrame, offsetY);
      }
    });
    made.push(output);
  }
  console.log(`Ролики постепенного проявления: ${outDir}`);
  return { outDir, files: made };
}

export async function renderColorVideos(options: ColorVideoOptions) {
  const { pairs, notes } = await findColorPairs(options.lineDir, options.colorDir);
  const outDir = path.resolve(options.outDir || path.join(factoryRoot, 'out', 'color-videos'));
  const seconds = Math.min(30, Math.max(2, options.seconds ?? 10));
  const fps = Math.min(30, Math.max(8, options.fps ?? 24));
  const order = options.order ?? 'diagonal';
  const finale: FinaleMode = options.finale === 'lift' ? 'lift' : 'drop';
  const style: ColorStyle = options.style === 'fill' || options.style === 'pencil' ? options.style : LINE_ONLY_STYLE;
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
  const hold = Math.max(fps, Math.round(total * 0.1)); // готовая картинка в конце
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
    const lineOnly = !pair.color;
    console.log(`${index + 1}/${pairs.length} ${path.basename(output)}${lineOnly ? ` (по чёрно-белой, ${style === 'pencil' ? 'карандаш' : 'заливка'})` : ''}`);

    const meta = await sharp(pair.line).metadata();
    const sourceW = meta.width ?? 1000;
    const sourceH = meta.height ?? 1000;
    const { w, h } = frameFit(sourceW, sourceH, layout.width, layout.height, false); // страница целиком, с полями
    const line = await loadRgb(pair.line, w, h);
    let original: Buffer | null = null;
    let built: ReturnType<typeof buildBuckets>;
    if (lineOnly) {
      built = buildBuckets(line, w, h, revealFrames, order, null, { style, seed: hashString(name) });
    } else {
      const color = await loadRgb(pair.color, w, h);
      original = await loadOriginalBgra(pair.color, w, h);
      built = buildBuckets(
        line, w, h, revealFrames, order, color, null,
      );
    }
    const { buckets, regions, fills } = built;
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
      const finalPage = original ?? painted; // без цветной пары финал - нарисованная версия
      for (let frame = 1; frame <= fade; frame++) {
        await drawFinale(
          canvas, base, layout.width, layout.height, painted, finalPage, mixed, w, h,
          finaleState(frame / fade, finale),
        );
        await emit();
      }

      // 4. готовая страница лежит на столе
      await drawFinale(
        canvas, base, layout.width, layout.height, painted, finalPage, mixed, w, h,
        finaleState(1, finale),
      );
      for (let frame = 0; frame < hold; frame++) await emit();
    });
    made.push(output);
  }
  console.log(`Ролики: ${outDir}`);
  return { outDir, files: made };
}