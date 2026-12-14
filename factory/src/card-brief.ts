import fs from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { factoryRoot } from './paths.ts';

const ideaSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  caption: z.string().min(2),
  prompt: z.string().min(8),
  difficulty: z.enum(['toddler', 'easy', 'medium', 'detailed']).default('medium'),
  age: z.string().default('5-6'),
});

export const cardBriefSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string(),
  dpi: z.number().int().min(150).max(600).default(300),
  cardInches: z.object({
    width: z.number().positive().default(3.5),
    height: z.number().positive().default(5),
  }),
  style: z.string(),
  ideas: z.array(ideaSchema).length(24),
});

export type CardBrief = z.infer<typeof cardBriefSchema>;
export type CardIdea = z.infer<typeof ideaSchema>;

export function cardPixels(brief: CardBrief) {
  return {
    width: Math.round(brief.cardInches.width * brief.dpi),
    height: Math.round(brief.cardInches.height * brief.dpi),
  };
}

export function cardProductRoot(slug: string) {
  return path.join(factoryRoot, 'out', 'cards', slug);
}

export function cardArtDir(slug: string) {
  return path.join(cardProductRoot(slug), 'art');
}

export function cardFinishedDir(slug: string) {
  return path.join(cardProductRoot(slug), 'finished');
}

export function cardSheetsDir(slug: string) {
  return path.join(cardProductRoot(slug), 'sheets');
}

export async function loadCardBrief(briefPath: string): Promise<CardBrief> {
  const resolved = path.isAbsolute(briefPath) ? briefPath : path.join(factoryRoot, briefPath);
  const raw = await fs.readFile(resolved, 'utf8');
  return cardBriefSchema.parse(parse(raw));
}

export async function loadCardBriefBySlug(productSlug: string): Promise<CardBrief> {
  const direct = path.join(factoryRoot, 'briefs', `${productSlug}.yaml`);
  try {
    await fs.access(direct);
    return loadCardBrief(direct);
  } catch {
    const alt = path.join(factoryRoot, 'briefs', `cards-${productSlug}.yaml`);
    return loadCardBrief(alt);
  }
}