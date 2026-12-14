import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';
import {
  cardArtDir,
  cardFinishedDir,
  cardPixels,
  loadCardBriefBySlug,
  type CardBrief,
  type CardIdea,
} from './card-brief.ts';
import { factoryRoot } from './paths.ts';

function xml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function chewyFontFile(): string {
  const bundled = path.join(factoryRoot, 'assets', 'fonts', 'Chewy-Regular.ttf');
  const windows = 'C:/Windows/Fonts/Chewy-Regular.ttf';
  if (fs.existsSync(bundled)) return bundled;
  if (fs.existsSync(windows)) return windows;
  throw new Error(
    `Шрифт Chewy не найден. Положите Chewy-Regular.ttf в factory/assets/fonts/ или установите в Windows.`,
  );
}

function strokeText(
  x: number,
  y: number,
  text: string,
  fontSize: number,
  anchor: 'start' | 'middle' | 'end' = 'middle',
) {
  const stroke = Math.max(3, Math.round(fontSize * 0.14));
  return `<text x="${x}" y="${y}" text-anchor="${anchor}" font-family="Chewy" font-size="${fontSize}" paint-order="stroke fill" stroke="#000000" stroke-width="${stroke}" stroke-linejoin="round" fill="#ffffff">${xml(text)}</text>`;
}

function wrapCaption(text: string, maxChars: number) {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length <= maxChars) {
      line = next;
    } else {
      if (line) lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 3);
}

function overlaySvg(brief: CardBrief, idea: CardIdea) {
  const { width, height } = cardPixels(brief);
  const captionLines = wrapCaption(idea.caption, 22);
  const captionSize = captionLines.length > 1 ? Math.round(width * 0.065) : Math.round(width * 0.075);
  const lineGap = Math.round(captionSize * 1.15);
  const captionBlockH = captionLines.length * lineGap;
  const toFromSize = Math.round(width * 0.045);
  const marginX = Math.round(width * 0.08);
  const toFromTop = height - Math.round(height * 0.11);
  const captionBaseY =
    toFromTop - Math.round(height * 0.04) - captionBlockH + Math.round(captionSize * 0.85);

  const captions = captionLines
    .map((line, index) => strokeText(width / 2, captionBaseY + index * lineGap, line, captionSize))
    .join('\n');

  const toY = toFromTop;
  const fromY = toY + Math.round(toFromSize * 1.45);
  const toFrom = [
    strokeText(marginX, toY, 'To: ________', toFromSize, 'start'),
    strokeText(marginX, fromY, 'From: ________', toFromSize, 'start'),
  ].join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  ${captions}
  ${toFrom}
</svg>`;
}

async function rasterizeOverlay(svg: string, width: number) {
  const font = chewyFontFile();
  const resvg = new Resvg(svg, {
    font: {
      fontFiles: [font],
      loadSystemFonts: false,
      defaultFontFamily: 'Chewy',
    },
    fitTo: { mode: 'width', value: width },
    background: 'transparent',
  });
  return Buffer.from(resvg.render().asPng());
}

export async function overlayCardText(productSlug: string, onlySlugs?: string[]) {
  const brief = await loadCardBriefBySlug(productSlug);
  const artDir = cardArtDir(brief.slug);
  const outDir = cardFinishedDir(brief.slug);
  await fsPromises.mkdir(outDir, { recursive: true });
  const filter = onlySlugs ? new Set(onlySlugs) : null;
  let count = 0;
  for (const idea of brief.ideas) {
    if (filter && !filter.has(idea.slug)) continue;
    const artPath = path.join(artDir, `${idea.slug}.png`);
    try {
      await fsPromises.access(artPath);
    } catch {
      console.warn(`пропуск — нет art/${idea.slug}.png`);
      continue;
    }
    const art = await fsPromises.readFile(artPath);
    const { width, height } = cardPixels(brief);
    const overlay = await rasterizeOverlay(overlaySvg(brief, idea), width);
    const finished = await sharp(art)
      .resize(width, height, { fit: 'fill' })
      .composite([{ input: overlay, left: 0, top: 0 }])
      .png({ compressionLevel: 9 })
      .toBuffer();
    await fsPromises.writeFile(path.join(outDir, `${idea.slug}.png`), finished);
    console.log(`finished/${idea.slug}.png`);
    count += 1;
  }
  if (!count) throw new Error('Не собрано ни одной карточки с текстом.');
  console.log(`Готово: ${count} карточек. Дальше: npm run cards -- layout ${brief.slug} --per-page=4`);
}