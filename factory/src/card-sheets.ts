import fs from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { cardFinishedDir, cardSheetsDir, loadCardBriefBySlug } from './card-brief.ts';

const LETTER_PX = { width: 2550, height: 3300 };

type Grid = { cols: number; rows: number };

const grids: Record<4 | 6, Grid> = {
  4: { cols: 2, rows: 2 },
  6: { cols: 2, rows: 3 },
};

function sheetGeometry(perPage: 4 | 6, cardW: number, cardH: number) {
  const { cols, rows } = grids[perPage];
  const marginX = Math.floor((LETTER_PX.width - cols * cardW) / 2);
  const marginY = Math.floor((LETTER_PX.height - rows * cardH) / 2);
  const slots: { left: number; top: number }[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      slots.push({
        left: marginX + col * cardW,
        top: marginY + row * cardH,
      });
    }
  }
  return slots;
}

export async function layoutCardSheets(productSlug: string, perPage: 4 | 6) {
  if (perPage !== 4 && perPage !== 6) throw new Error('--per-page must be 4 or 6');
  const brief = await loadCardBriefBySlug(productSlug);
  const finishedDir = cardFinishedDir(brief.slug);
  const outDir = cardSheetsDir(brief.slug);
  await fs.mkdir(outDir, { recursive: true });

  const cards: Buffer[] = [];
  for (const idea of brief.ideas) {
    const file = path.join(finishedDir, `${idea.slug}.png`);
    await fs.access(file);
    cards.push(await fs.readFile(file));
  }
  if (cards.length !== 24) {
    throw new Error(`Ожидалось 24 finished PNG, получено ${cards.length}.`);
  }

  const meta = await sharp(cards[0]).metadata();
  const cardW = meta.width ?? 0;
  const cardH = meta.height ?? 0;
  if (!cardW || !cardH) throw new Error('Не удалось прочитать размер карточки.');
  const slots = sheetGeometry(perPage, cardW, cardH);
  const sheetCount = cards.length / perPage;
  if (!Number.isInteger(sheetCount)) {
    throw new Error('24 карточки не делятся на целые листы с выбранной сеткой.');
  }

  const sheetPngs: Buffer[] = [];
  for (let sheet = 0; sheet < sheetCount; sheet += 1) {
    const composites: sharp.OverlayOptions[] = [];
    for (let i = 0; i < perPage; i += 1) {
      const card = cards[sheet * perPage + i];
      const slot = slots[i];
      const resized = await sharp(card).resize(cardW, cardH, { fit: 'fill' }).png().toBuffer();
      composites.push({ input: resized, left: slot.left, top: slot.top });
    }
    const sheetPng = await sharp({
      create: {
        width: LETTER_PX.width,
        height: LETTER_PX.height,
        channels: 3,
        background: '#ffffff',
      },
    })
      .composite(composites)
      .png({ compressionLevel: 9 })
      .toBuffer();
    const name = `${perPage}up-sheet-${String(sheet + 1).padStart(2, '0')}.png`;
    await fs.writeFile(path.join(outDir, name), sheetPng);
    sheetPngs.push(sheetPng);
    console.log(name);
  }

  const pdf = await PDFDocument.create();
  pdf.setTitle(`${brief.title} — ${perPage} per page`);
  for (const png of sheetPngs) {
    const page = pdf.addPage([612, 792]);
    const image = await pdf.embedPng(png);
    page.drawImage(image, { x: 0, y: 0, width: 612, height: 792 });
  }
  const pdfName = `${perPage}up-letter.pdf`;
  await fs.writeFile(path.join(outDir, pdfName), await pdf.save());
  console.log(pdfName);
  console.log(
    `Готово: ${sheetCount} листов (${perPage} карточек на лист) в ${outDir}. На Letter ${cardW}×${cardH}px ≈ ${brief.cardInches.width}"×${brief.cardInches.height}".`,
  );
}