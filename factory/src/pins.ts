import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';
import { factoryRoot, siteRoot } from './paths.ts';

const sansCandidates = [
  'C:/Windows/Fonts/segoeui.ttf',
  'C:/Windows/Fonts/segoeuib.ttf',
  'C:/Windows/Fonts/calibri.ttf',
  'C:/Windows/Fonts/calibrib.ttf',
  'C:/Windows/Fonts/arial.ttf',
  'C:/Windows/Fonts/arialbd.ttf',
];

const wordmarkPalettes: Record<string, string[]> = {
  original: ['#1d7ad6', '#2e9a45', '#c9a227'],
  blue: ['#145da0', '#2389da', '#69b7e8'],
  green: ['#145a32', '#2e9a45', '#8abf55'],
  gold: ['#8a5a00', '#c9a227', '#e6c65c'],
  red: ['#a32638', '#d94f4f', '#ef8b5e'],
  'single-blue': ['#1d7ad6'],
  'single-green': ['#2e9a45'],
  black: ['#1a1a1a'],
};
const fredokaWoff = path.join(siteRoot, 'node_modules', '@fontsource', 'fredoka', 'files', 'fredoka-latin-600-normal.woff');
const roundedFallbacks = [
  { file: 'C:/Windows/Fonts/comic.ttf', family: 'Comic Sans MS' },
  { file: 'C:/Windows/Fonts/calibri.ttf', family: 'Calibri' },
  { file: 'C:/Windows/Fonts/segoeui.ttf', family: 'Segoe UI' },
];

let fredokaFile: string | null = null;

function woffToSfnt(woff: Buffer) {
  if (woff.toString('ascii', 0, 4) !== 'wOFF') throw new Error('Fredoka file is not WOFF');
  const flavor = woff.readUInt32BE(4);
  const numTables = woff.readUInt16BE(12);
  const tables: { tag: string; checksum: number; data: Buffer }[] = [];
  for (let index = 0; index < numTables; index += 1) {
    const dir = 44 + index * 20;
    const tag = woff.toString('ascii', dir, dir + 4);
    const offset = woff.readUInt32BE(dir + 4);
    const compLength = woff.readUInt32BE(dir + 8);
    const origLength = woff.readUInt32BE(dir + 12);
    const checksum = woff.readUInt32BE(dir + 16);
    const compressed = woff.subarray(offset, offset + compLength);
    const data = compLength === origLength ? Buffer.from(compressed) : zlib.inflateSync(compressed);
    if (data.length !== origLength) throw new Error(`Bad Fredoka table ${tag}`);
    tables.push({ tag, checksum, data });
  }
  tables.sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  const searchRange = 2 ** Math.floor(Math.log2(numTables)) * 16;
  const entrySelector = Math.floor(Math.log2(numTables));
  const rangeShift = numTables * 16 - searchRange;
  let cursor = 12 + numTables * 16;
  const placed = tables.map((table) => {
    const record = { ...table, offset: cursor };
    cursor += table.data.length + ((4 - (table.data.length % 4)) % 4);
    return record;
  });
  const out = Buffer.alloc(cursor);
  out.writeUInt32BE(flavor, 0);
  out.writeUInt16BE(numTables, 4);
  out.writeUInt16BE(searchRange, 6);
  out.writeUInt16BE(entrySelector, 8);
  out.writeUInt16BE(rangeShift, 10);
  placed.forEach((table, index) => {
    const start = 12 + index * 16;
    out.write(table.tag, start, 'ascii');
    out.writeUInt32BE(table.checksum, start + 4);
    out.writeUInt32BE(table.offset, start + 8);
    out.writeUInt32BE(table.data.length, start + 12);
    table.data.copy(out, table.offset);
  });
  return out;
}

function wordmarkFontFile() {
  if (fredokaFile && fs.existsSync(fredokaFile)) return { file: fredokaFile, family: 'Fredoka' };
  if (fs.existsSync(fredokaWoff)) {
    const ttf = woffToSfnt(fs.readFileSync(fredokaWoff));
    const dest = path.join(os.tmpdir(), 'sfl-fredoka-latin-600.ttf');
    fs.writeFileSync(dest, ttf);
    fredokaFile = dest;
    return { file: dest, family: 'Fredoka' };
  }
  return roundedFallbacks.find((item) => fs.existsSync(item.file)) ?? null;
}

function wordmarkSvg(brand: string, baseline: number, size: number, family: string, palette = 'original') {
  let colorIndex = 0;
  const colors = wordmarkPalettes[palette] ?? wordmarkPalettes.original;
  const letters = [...brand].map((char) => {
    if (char === ' ') return '<tspan> </tspan>';
    const color = colors[colorIndex % colors.length];
    colorIndex += 1;
    return `<tspan fill="${color}">${xml(char)}</tspan>`;
  });
  return `<text x="500" y="${baseline}" text-anchor="middle" font-family="${xml(family)}" font-size="${size}" font-weight="600" letter-spacing="0.3">${letters.join('')}</text>`;
}

const PIN_W = 1000;
const PIN_H = 1500;

function xml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function wrap(value: string, max: number, maxLines = 2) {
  const words = value.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length > max && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, maxLines);
}

function fitLineSize(text: string, maxWidth: number, start: number, min: number) {
  for (let size = start; size >= min; size -= 2) {
    if (text.length * size * 0.62 <= maxWidth) return size;
  }
  return min;
}

function collectionNameLine(title: string) {
  return title
    .trim()
    .replace(/\s+coloring\s+pages\s*$/i, '')
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

async function heroImage(image: Buffer) {
  const flat = await sharp(image).flatten({ background: '#ffffff' }).png().toBuffer();
  try {
    return await sharp(flat).trim({ background: '#ffffff', threshold: 18 }).png().toBuffer();
  } catch {
    return flat;
  }
}

export async function renderPin(options: {
  title: string;
  titleColor?: string;
  accent: string;
  brand: string;
  image: Buffer;
}) {
  const hero = await heroImage(options.image);
  const meta = await sharp(hero).metadata();
  const iw = meta.width || 1;
  const ih = meta.height || 1;

  const titleLines = options.title.trim() ? wrap(options.title, 26) : [];
  const hasTitle = titleLines.length > 0;
  // Use the available pin width instead of keeping headings artificially narrow.
  // Longer lines scale down only as much as needed; short headings can be larger.
  const longestTitleLine = Math.max(0, ...titleLines.map((line) => line.length));
  const titleSize = longestTitleLine
    ? Math.min(78, Math.floor((PIN_W - 64) / (longestTitleLine * 0.62)))
    : 78;
  const titleLineH = titleSize + 14;
  const brandSize = 64;
  const labelSize = 52;

  const marginX = 32;
  const maxArtW = PIN_W - marginX * 2;
  const brandH = 76;
  // When the category heading is hidden, the brand sits directly above the art.
  // Give that transition extra room so the wordmark does not feel attached to the drawing.
  const gapBrand = hasTitle ? 18 : 48;
  const gapTitle = 22;
  const gapLabel = 32;
  const labelH = 64;
  const titleH = titleLines.length * titleLineH;
  const textChrome = brandH + gapBrand + (hasTitle ? titleH + gapTitle : 0) + gapLabel + labelH;
  const maxArtH = PIN_H - 72 - textChrome;
  const scale = Math.min(maxArtW / iw, maxArtH / ih);
  const artW = Math.round(iw * scale);
  const artH = Math.round(ih * scale);
  const stackH = textChrome + artH;
  const top = Math.max(36, Math.round((PIN_H - stackH) / 2));

  let y = top;
  const brandBaseline = y + brandSize;
  y += brandH + gapBrand;
  const titleBaselines = titleLines.map((_, index) => y + titleSize + index * titleLineH);
  y += titleH + (hasTitle ? gapTitle : 0);
  const artX = Math.round((PIN_W - artW) / 2);
  const artY = y;
  y += artH + gapLabel;
  const labelBaseline = y + labelSize;

  const wordmark = wordmarkFontFile();
  const href = `data:image/png;base64,${hero.toString('base64')}`;
  const display = wordmark?.family ?? 'Fredoka';
  const titleColor =
    options.titleColor && /^#[0-9a-fA-F]{6}$/.test(options.titleColor)
      ? options.titleColor
      : /^#[0-9a-fA-F]{6}$/.test(options.accent)
        ? options.accent
        : '#1A1A1A';
  const title = titleBaselines
    .map(
      (baseline, index) =>
        `<text x="500" y="${baseline}" text-anchor="middle" font-family="${xml(display)}" font-size="${titleSize}" font-weight="600" fill="${xml(titleColor)}">${xml(titleLines[index])}</text>`,
    )
    .join('');

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${PIN_W}" height="${PIN_H}" viewBox="0 0 ${PIN_W} ${PIN_H}">
  <rect width="${PIN_W}" height="${PIN_H}" fill="#FFFFFF"/>
  ${wordmarkSvg(options.brand, brandBaseline, brandSize, display)}
  ${title}
  <image href="${href}" x="${artX}" y="${artY}" width="${artW}" height="${artH}" preserveAspectRatio="xMidYMid meet"/>
  <text x="500" y="${labelBaseline}" text-anchor="middle" font-family="${xml(display)}" font-size="${labelSize}" font-weight="600" fill="${xml(options.accent)}" letter-spacing="1.2">FREE PRINTABLE</text>
</svg>`;

  return rasterize(svg);
}

function inkOn(hex: string) {
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 168 ? '#1A1A1A' : '#FFFFFF';
}

/** Collection pin: 3×3 grid, colored title bar, wordmark on the bottom row. */
export async function renderCollectionPin(options: {
  title: string;
  accent: string;
  brand: string;
  images: Buffer[];
}) {
  if (options.images.length < 9) throw new Error('A collection pin needs 9 drawings');
  const COLS = 3;
  const bandH = 248;
  const gap = 6;
  const padX = 10;
  const padY = 10;
  const cellW = Math.floor((PIN_W - padX * 2 - gap * (COLS - 1)) / COLS);
  const cellH = Math.floor((PIN_H - padY * 2 - gap * 3 - bandH) / 3);
  const gridW = cellW * COLS + gap * (COLS - 1);
  const originX = Math.round((PIN_W - gridW) / 2);
  const bandY = padY + cellH * 2 + gap * 2;
  const cells: { x: number; y: number; w: number; h: number }[] = [];
  for (let row = 0; row < 3; row += 1) {
    const y = row < 2 ? padY + row * (cellH + gap) : bandY + bandH + gap;
    for (let col = 0; col < COLS; col += 1) {
      cells.push({ x: originX + col * (cellW + gap), y, w: cellW, h: cellH });
    }
  }

  const tiles = await Promise.all(
    options.images.slice(0, 9).map(async (image, index) => {
      const hero = await heroImage(image);
      const cell = cells[index];
      const png = await sharp(hero)
        .resize(cell.w, cell.h, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 1 } })
        .png()
        .toBuffer();
      return { input: png, left: cell.x, top: cell.y };
    }),
  );

  const ink = inkOn(options.accent);
  const wordmark = wordmarkFontFile();
  const family = wordmark?.family ?? 'Fredoka';
  const nameLine = collectionNameLine(options.title) || 'COLORING';
  const pagesLine = 'COLORING PAGES';
  const pillLines = ['Free PDF', 'Printables'];
  const pillW = 390;
  const pillH = 168;
  const pillX = PIN_W - 18 - pillW;
  const pillY = bandY + Math.round((bandH - pillH) / 2);
  const titleLeft = 24;
  const titleMaxW = pillX - 20 - titleLeft;
  const nameSize = fitLineSize(nameLine, titleMaxW, 74, 28);
  const pagesSize = fitLineSize(pagesLine, titleMaxW, 66, 28);
  const titleGap = 4;
  const titleBlockH = nameSize + titleGap + pagesSize;
  const titleTop = bandY + Math.round((bandH - titleBlockH) / 2) + nameSize - 4;
  const title = [
    `<text x="${titleLeft}" y="${titleTop}" font-family="${xml(family)}" font-size="${nameSize}" font-weight="600" fill="${ink}">${xml(nameLine)}</text>`,
    `<text x="${titleLeft}" y="${titleTop + titleGap + pagesSize}" font-family="${xml(family)}" font-size="${pagesSize}" font-weight="600" fill="${ink}">${xml(pagesLine)}</text>`,
  ].join('');
  const pillFill = ink === '#FFFFFF' ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.12)';
  const pillSize = 52;
  const pillLineH = 60;
  const pillTextTop = pillY + Math.round((pillH - pillLineH * 2) / 2) + pillSize - 4;
  const pillText = pillLines
    .map(
      (line, index) =>
        `<text x="${pillX + pillW / 2}" y="${pillTextTop + index * pillLineH}" text-anchor="middle" font-family="${xml(family)}" font-size="${pillSize}" font-weight="600" fill="${ink}">${xml(line)}</text>`,
    )
    .join('');
  const frames = cells
    .map(
      (cell) =>
        `<rect x="${cell.x + 1.5}" y="${cell.y + 1.5}" width="${cell.w - 3}" height="${cell.h - 3}" fill="none" stroke="#222222" stroke-width="3"/>`,
    )
    .join('');
  const brandSize = 68;
  const frameSvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${PIN_W}" height="${PIN_H}" viewBox="0 0 ${PIN_W} ${PIN_H}">
  ${frames}
</svg>`;
  const chromeSvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${PIN_W}" height="${PIN_H}" viewBox="0 0 ${PIN_W} ${PIN_H}">
  <rect x="0" y="${bandY + 5}" width="${PIN_W}" height="${bandH}" fill="rgba(0,0,0,0.16)"/>
  <rect x="0" y="${bandY}" width="${PIN_W}" height="${bandH}" fill="${xml(options.accent)}"/>
  ${title}
  <rect x="${pillX}" y="${pillY}" width="${pillW}" height="${pillH}" rx="14" ry="14" fill="${pillFill}"/>
  ${pillText}
  <text x="500" y="${PIN_H - 22}" text-anchor="middle" font-family="${xml(family)}" font-size="${brandSize}" font-weight="600" fill="#ffffff" stroke="#ffffff" stroke-width="14" stroke-linejoin="round">${xml(options.brand)}</text>
  ${wordmarkSvg(options.brand, PIN_H - 22, brandSize, family)}
</svg>`;

  const pencils = await pinPencilsOverlay();
  return sharp({
    create: { width: PIN_W, height: PIN_H, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } },
  })
    .composite([
      ...tiles,
      { input: await rasterize(frameSvg) },
      { input: await rasterize(chromeSvg) },
      ...(pencils ? [{ input: pencils, left: 0, top: 0 }] : []),
    ])
    .png()
    .toBuffer();
}

/** Full-pin overlay. Uses the PNG alpha as-is. */
async function pinPencilsOverlay() {
  const file = path.join(factoryRoot, 'assets', 'pin-pencils.png');
  if (!fs.existsSync(file)) return null;
  return sharp(file).resize(PIN_W, PIN_H, { fit: 'fill' }).png().toBuffer();
}

function rasterize(svg: string) {
  const wordmark = wordmarkFontFile();
  const fontFiles = [...sansCandidates, wordmark?.file].filter((file): file is string => Boolean(file && fs.existsSync(file)));
  const resvg = new Resvg(svg, {
    font: {
      fontFiles,
      loadSystemFonts: true,
      defaultFontFamily: wordmark?.family ?? 'Segoe UI',
    },
    fitTo: { mode: 'width', value: PIN_W },
  });
  return Buffer.from(resvg.render().asPng());
}

export const BUNDLE_OVERLAY_COLORS = ['blue', 'red', 'green', 'yellow'] as const;
export type BundleOverlayColor = (typeof BUNDLE_OVERLAY_COLORS)[number];

export function bundleOverlayPath(color: BundleOverlayColor) {
  const file = path.join(factoryRoot, 'assets', `bundle-overlay-${color}.png`);
  if (!fs.existsSync(file)) throw new Error(`Missing bundle overlay: ${file}`);
  return file;
}

/** Room for wordmark on bundle-overlay PNG (scaled to 1000×1500). */
const BUNDLE_OVERLAY_FOOTER_RESERVE = 148;
const BUNDLE_OVERLAY_CELL_PAD_X = 8;
const BUNDLE_OVERLAY_CELL_PAD_TOP = 8;
const BUNDLE_OVERLAY_CELL_PAD_MID = 10;

/** 2×2 grid + full-pin overlay PNG (682×1024 scaled to 1000×1500). Dividers live on the overlay file, not SVG frames. */
export async function renderOverlayBundlePin(options: { images: Buffer[]; overlay: BundleOverlayColor }) {
  if (options.images.length < 4) throw new Error('Overlay bundle needs 4 drawings');
  const cellW = Math.floor(PIN_W / 2);
  const cellH = Math.floor(PIN_H / 2);
  const cells = [
    { x: 0, y: 0 },
    { x: cellW, y: 0 },
    { x: 0, y: cellH },
    { x: cellW, y: cellH },
  ];

  const tiles = await Promise.all(
    options.images.slice(0, 4).map(async (image, index) => {
      const hero = await heroImage(image);
      const cell = cells[index]!;
      const isBottomRow = index >= 2;
      const padBottom = isBottomRow ? BUNDLE_OVERLAY_FOOTER_RESERVE : BUNDLE_OVERLAY_CELL_PAD_MID;
      const artW = cellW - BUNDLE_OVERLAY_CELL_PAD_X * 2;
      const artH = cellH - BUNDLE_OVERLAY_CELL_PAD_TOP - padBottom;
      const png = await sharp(hero)
        .resize(artW, artH, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 1 } })
        .png()
        .toBuffer();
      const meta = await sharp(png).metadata();
      const iw = meta.width ?? artW;
      const ih = meta.height ?? artH;
      const left = cell.x + BUNDLE_OVERLAY_CELL_PAD_X + Math.round((artW - iw) / 2);
      // Bottom-row art sits low in the cell so heads stay below the center oval.
      const top = isBottomRow
        ? cell.y + BUNDLE_OVERLAY_CELL_PAD_TOP + artH - ih
        : cell.y + BUNDLE_OVERLAY_CELL_PAD_TOP + Math.round((artH - ih) / 2);
      return { input: png, left, top };
    }),
  );

  const overlay = await sharp(bundleOverlayPath(options.overlay))
    .resize(PIN_W, PIN_H, { fit: 'fill' })
    .png()
    .toBuffer();

  return sharp({
    create: { width: PIN_W, height: PIN_H, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } },
  })
    .composite([...tiles, { input: overlay, left: 0, top: 0 }])
    .png()
    .toBuffer();
}

const badgeOverlayFile = path.join(factoryRoot, 'assets', 'pin-badge.png');

export type BadgeOverlay = { id: string; file: string; label: string };

function badgeLabel(id: string) {
  if (id === 'default') return 'Основная плашка';
  return id.replace(/-/g, ' ');
}

/** Badge PNGs: assets/pin-badge.png, assets/pin-badge-*.png, and assets/badges/*.png. */
export function listBadgeOverlays(): BadgeOverlay[] {
  const found: BadgeOverlay[] = [];
  const assets = path.join(factoryRoot, 'assets');
  if (fs.existsSync(badgeOverlayFile)) {
    found.push({ id: 'default', file: badgeOverlayFile, label: badgeLabel('default') });
  }
  if (fs.existsSync(assets)) {
    for (const name of fs.readdirSync(assets)) {
      const match = name.match(/^pin-badge-([a-z0-9-]+)\.png$/i);
      if (!match) continue;
      const id = match[1]!.toLowerCase();
      found.push({ id, file: path.join(assets, name), label: badgeLabel(id) });
    }
  }
  const extraDir = path.join(assets, 'badges');
  if (fs.existsSync(extraDir)) {
    for (const name of fs.readdirSync(extraDir)) {
      if (!/\.png$/i.test(name)) continue;
      const id = name.replace(/\.png$/i, '').toLowerCase().replace(/[^a-z0-9-]+/g, '-');
      if (!id || found.some((item) => item.id === id)) continue;
      found.push({ id, file: path.join(extraDir, name), label: badgeLabel(id) });
    }
  }
  return found;
}

export function badgeOverlayPath(id = 'default') {
  const hit = listBadgeOverlays().find((item) => item.id === id);
  if (!hit) throw new Error(`Нет плашки «${id}». Положите PNG в factory/assets как pin-badge.png или pin-badge-${id}.png.`);
  return hit.file;
}

export function badgePinSuffix(id = 'default') {
  return id === 'default' ? '-badge' : `-badge-${id}`;
}

/** 2×2 pin. Optional thin rounded outline around each drawing only. */
export async function renderQuadPin(options: {
  images: Buffer[];
  outlineColor?: string | null;
  brand: string;
  title: string;
  accent?: string;
}) {
  if (options.images.length < 4) throw new Error('A 4-up pin needs 4 drawings');
  const outline = options.outlineColor && /^#[0-9a-fA-F]{6}$/.test(options.outlineColor) ? options.outlineColor : null;
  const labelColor =
    outline || (options.accent && /^#[0-9a-fA-F]{6}$/.test(options.accent) ? options.accent : '#b33b3b');
  const wordmark = wordmarkFontFile();
  const family = wordmark?.family ?? 'Fredoka';
  const title = options.title.trim() || 'Coloring Pages';
  const titleSize = fitLineSize(title, 900, 62, 38);
  const pages = await Promise.all(
    options.images.slice(0, 4).map(async (image) => {
      const flat = await sharp(image).flatten({ background: '#ffffff' }).png().toBuffer();
      const meta = await sharp(flat).metadata();
      return { buf: flat, w: meta.width || 1, h: meta.height || 1 };
    }),
  );
  const aspect = pages.reduce((sum, page) => sum + page.w / page.h, 0) / pages.length;
  const gridTop = 204;
  const gridBottom = 1360;
  const gapX = 20;
  const gapY = 18;
  const maxGridW = 940;
  let cellH = Math.floor((gridBottom - gridTop - gapY) / 2);
  let cellW = Math.round(cellH * aspect);
  if (cellW * 2 + gapX > maxGridW) {
    cellW = Math.floor((maxGridW - gapX) / 2);
    cellH = Math.round(cellW / aspect);
  }
  const gridW = cellW * 2 + gapX;
  const gridH = cellH * 2 + gapY;
  const originX = Math.round((PIN_W - gridW) / 2);
  const originY = gridTop + Math.round((gridBottom - gridTop - gridH) / 2);
  const cells = [
    { x: originX, y: originY },
    { x: originX + cellW + gapX, y: originY },
    { x: originX, y: originY + cellH + gapY },
    { x: originX + cellW + gapX, y: originY + cellH + gapY },
  ];
  const inset = outline ? 12 : 6;
  const tiles = await Promise.all(
    pages.map(async (page, index) => {
      const png = await sharp(page.buf)
        .resize(cellW - inset * 2, cellH - inset * 2, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 1 } })
        .png()
        .toBuffer();
      const meta = await sharp(png).metadata();
      const iw = meta.width ?? cellW;
      const ih = meta.height ?? cellH;
      const box = cells[index]!;
      return {
        input: png,
        left: box.x + Math.round((cellW - iw) / 2),
        top: box.y + Math.round((cellH - ih) / 2),
      };
    }),
  );
  const frames = outline
    ? cells
        .map(
          (box) =>
            `<rect x="${box.x + 2}" y="${box.y + 2}" width="${cellW - 4}" height="${cellH - 4}" rx="18" ry="18" fill="none" stroke="${outline}" stroke-width="4"/>`,
        )
        .join('')
    : '';
  const chromeSvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${PIN_W}" height="${PIN_H}" viewBox="0 0 ${PIN_W} ${PIN_H}">
  ${wordmarkSvg(options.brand, 82, 64, family)}
  <text x="500" y="164" text-anchor="middle" font-family="${xml(family)}" font-size="${titleSize}" font-weight="700" fill="#1A1A1A">${xml(title)}</text>
  ${frames}
  <text x="500" y="1462" text-anchor="middle" font-family="${xml(family)}" font-size="50" font-weight="700" fill="${labelColor}" letter-spacing="1.4">FREE PRINTABLES</text>
</svg>`;
  return sharp({
    create: { width: PIN_W, height: PIN_H, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } },
  })
    .composite([...tiles, { input: await rasterize(chromeSvg), left: 0, top: 0 }])
    .png()
    .toBuffer();
}

/** Single pin: drawing only, then the badge PNG (top tag + wordmark). No factory text. */
export async function renderBadgePin(image: Buffer, overlayFile = badgeOverlayFile) {
  if (!fs.existsSync(overlayFile)) throw new Error(`Missing badge overlay: ${overlayFile}`);
  const hero = await heroImage(image);
  const padX = 48;
  const padTop = 270;
  const padBottom = 200;
  const artW = PIN_W - padX * 2;
  const artH = PIN_H - padTop - padBottom;
  const fitted = await sharp(hero)
    .resize(artW, artH, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 1 } })
    .png()
    .toBuffer();
  const meta = await sharp(fitted).metadata();
  const iw = meta.width ?? artW;
  const ih = meta.height ?? artH;
  const left = padX + Math.round((artW - iw) / 2);
  const top = padTop + Math.round((artH - ih) / 2);
  const overlay = await sharp(overlayFile).resize(PIN_W, PIN_H, { fit: 'fill' }).png().toBuffer();
  return sharp({
    create: { width: PIN_W, height: PIN_H, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } },
  })
    .composite([
      { input: fitted, left, top },
      { input: overlay, left: 0, top: 0 },
    ])
    .png()
    .toBuffer();
}

export function pinFileName(themeId: string, pinId: string) {
  return `${themeId}-${pinId}.png`;
}

export function safePinPath(root: string, themeId: string, pinId: string) {
  return path.join(root, pinFileName(themeId, pinId));
}
