import fs from 'node:fs/promises';
import path from 'node:path';
import { isSafetyRejection } from './book-plan.ts';
import {
  cardArtDir,
  cardPixels,
  loadCardBrief,
  type CardIdea,
} from './card-brief.ts';
import { fitCard } from './card-lineart.ts';
import { loadEnv } from './env.ts';
import { imageSubject } from './tale-prompt.ts';
import { coloringPrompt, generateColoringPage } from './openrouter.ts';

const blocked = [
  /disney/i,
  /mickey/i,
  /minnie/i,
  /elsa/i,
  /frozen/i,
  /pok[eé]mon/i,
  /pikachu/i,
  /mario/i,
  /barbie/i,
  /hello kitty/i,
  /paw patrol/i,
  /bluey/i,
  /cocomelon/i,
  /spider-?man/i,
  /batman/i,
  /marvel/i,
  /sonic/i,
  /peppa/i,
];

function assertOriginal(text: string) {
  const hit = blocked.find((pattern) => pattern.test(text));
  if (hit) {
    throw new Error(`Идея похожа на чужого персонажа (${hit}). Нужен свой сюжет, без фильмов и игрушечных брендов.`);
  }
}

const cardLayout =
  'Portrait Valentine card layout. One cute subject large in the upper two-thirds. Scatter two or three simple heart shapes in the scene (near the character, not covering the face). The lowest quarter stays mostly open white with at most one tiny heart—reserved for lettering later. Several separate closed regions to color. Thick closed outlines. No frame border around the card.';

export async function produceCards(briefPath: string, dryRun: boolean, onlySlugs?: string[]) {
  loadEnv();
  const brief = await loadCardBrief(briefPath);
  for (const idea of brief.ideas) assertOriginal(`${idea.caption} ${idea.prompt}`);
  const { width, height } = cardPixels(brief);
  const artDir = cardArtDir(brief.slug);
  const filter = onlySlugs?.length ? new Set(onlySlugs) : null;
  const pending: CardIdea[] = [];
  for (const idea of brief.ideas) {
    if (filter && !filter.has(idea.slug)) continue;
    const file = path.join(artDir, `${idea.slug}.png`);
    try {
      await fs.access(file);
      console.log(`уже нарисовано: ${idea.slug}`);
    } catch {
      pending.push(idea);
    }
  }
  if (!pending.length) {
    console.log('Все карточки в задании уже в папке art/.');
    return;
  }
  console.log(`Ждут генерации (${width}×${height}px): ${pending.map((idea) => idea.slug).join(', ')}`);
  if (dryRun) return;
  if (!process.env.OPENROUTER_API_KEY) {
    throw new Error('Нет OPENROUTER_API_KEY. Добавьте ключ в factory/.env.');
  }
  await fs.mkdir(artDir, { recursive: true });
  for (const idea of pending) {
    console.log(`рисую ${idea.slug}...`);
    const subject = imageSubject(idea.caption, idea.prompt, false, idea.age);
    const style = `${brief.style} ${cardLayout}`;
    let raw: Buffer;
    try {
      raw = await generateColoringPage(
        coloringPrompt(style, subject, idea.difficulty, idea.age, cardLayout),
      );
    } catch (error) {
      if (!isSafetyRejection(error)) throw error;
      console.log(`Фильтр отклонил «${idea.slug}». Повторяю мягче.`);
      const softer = imageSubject(idea.caption, idea.prompt, true, idea.age);
      raw = await generateColoringPage(
        coloringPrompt(style, softer, idea.difficulty, idea.age, cardLayout),
      );
    }
    const card = await fitCard(raw, width, height);
    await fs.writeFile(path.join(artDir, `${idea.slug}.png`), card);
    console.log(`art/${idea.slug}.png`);
  }
  console.log(`Готово. Новых карточек: ${pending.length}. Дальше: npm run cards -- text ${brief.slug}`);
}