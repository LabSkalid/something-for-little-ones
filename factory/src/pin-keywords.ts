import fs from 'node:fs/promises';
import path from 'node:path';
import { factoryRoot, sheetContentRoot } from './paths.ts';

const blockedPhrases = [
  'bluey',
  'bobby goods',
  'bobbie goods',
  'coco wyo',
  'charlie brown',
  'snoopy',
  'disney',
  'sanrio',
  'hello kitty',
  'kuromi',
  'pompompurin',
  'garfield',
  'labubu',
  'minion',
  'spongebob',
  'sponge bob',
  'mario',
  'spider man',
  'spiderman',
  'sonic',
  'toy story',
  'pokemon',
  'stitch',
  'winnie the pooh',
  'unicorn',
];

const generic = new Set([
  'valentine',
  'valentines',
  'day',
  'coloring',
  'colouring',
  'page',
  'pages',
  'printable',
  'printables',
  'free',
  'for',
  'kids',
  'kid',
  'child',
  'children',
  'cute',
  'happy',
  'st',
  'saint',
  'the',
  'a',
  'an',
  'and',
  'of',
  'with',
  'to',
  'little',
  'ones',
  'activities',
  'ideas',
]);

const synonyms: Record<string, string[]> = {
  dog: ['dog', 'puppy', 'puppies'],
  puppy: ['puppy', 'dog'],
  bear: ['bear', 'bears', 'teddy'],
  teddy: ['teddy', 'bear'],
  cow: ['cow', 'cows'],
  cupid: ['cupid'],
  flower: ['flower', 'flowers', 'bouquet'],
  flowers: ['flower', 'flowers', 'bouquet'],
  bouquet: ['bouquet', 'flower', 'flowers'],
  candy: ['candy', 'candies', 'cupcake', 'cupcakes', 'lollipop', 'donut', 'cookie', 'popcorn', 'sweet', 'sweets'],
  cupcake: ['cupcake', 'cupcakes', 'candy'],
  heart: ['heart', 'hearts'],
  hearts: ['heart', 'hearts'],
  truck: ['truck', 'trucks'],
  mom: ['mom', 'mother'],
  mother: ['mom', 'mother'],
  dad: ['dad', 'father'],
  father: ['dad', 'father'],
  grandma: ['grandma', 'grandmother', 'granny'],
  grandmother: ['grandma', 'grandmother'],
  kitten: ['kitten', 'kitty', 'cat'],
  kitty: ['kitten', 'kitty', 'cat'],
  cat: ['kitten', 'kitty', 'cat'],
  card: ['card', 'cards'],
  cards: ['card', 'cards'],
};

export type PinSheetRef = { slug: string; title: string; age: string };

export function parseKeywordText(raw: string) {
  const seen = new Set<string>();
  const keywords: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const keyword = line.trim().toLowerCase();
    if (!keyword || seen.has(keyword)) continue;
    seen.add(keyword);
    keywords.push(keyword);
  }
  return keywords;
}

export async function loadKeywordFile(filePath: string) {
  const resolved = path.isAbsolute(filePath) ? filePath : path.join(factoryRoot, filePath);
  const raw = await fs.readFile(resolved, 'utf8');
  return parseKeywordText(raw);
}

function tokens(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean);
}

function isBlocked(keyword: string) {
  const text = ` ${keyword} `;
  return blockedPhrases.some((phrase) => text.includes(` ${phrase} `) || keyword.includes(phrase));
}

function ageOk(token: string, ages: string[]) {
  if (!ages.length) return false;
  if (token === 'adult' || token === 'adults' || token === 'hard') return false;
  if (token === 'toddler' || token === 'toddlers') return ages.every((age) => age.startsWith('2'));
  if (token === 'preschool') return ages.every((age) => age === '2-3' || age === '3-4');
  if (token === 'kindergarten') return ages.every((age) => age === '4-5' || age === '5-6');
  if (token === 'easy' || token === 'simple' || token === 'bold') {
    return ages.every((age) => age === '2-3' || age === '3-4' || age === '4-5');
  }
  return false;
}

function isAgeToken(token: string) {
  return ['toddler', 'toddlers', 'preschool', 'kindergarten', 'easy', 'simple', 'bold', 'hard', 'adult', 'adults'].includes(
    token,
  );
}

function haystackHas(token: string, haystack: Set<string>) {
  const forms = new Set([token, token.endsWith('s') ? token.slice(0, -1) : `${token}s`, ...(synonyms[token] ?? [])]);
  for (const form of forms) {
    if (haystack.has(form)) return true;
  }
  return false;
}

/** Keep keywords whose subject words appear in the sheet title or slug. Age words must fit every sheet. */
export function matchKeywords(pool: string[], sheets: PinSheetRef[], limit = 8) {
  const haystack = new Set<string>();
  for (const sheet of sheets) {
    for (const token of tokens(`${sheet.slug} ${sheet.title}`)) haystack.add(token);
  }
  const ages = [...new Set(sheets.map((sheet) => sheet.age).filter(Boolean))];
  const subjectHits: string[] = [];
  const broadHits: string[] = [];
  for (const keyword of pool) {
    if (isBlocked(keyword)) continue;
    const words = tokens(keyword).filter((token) => !generic.has(token));
    const ageWords = words.filter(isAgeToken);
    const subjects = words.filter((token) => !isAgeToken(token));
    if (ageWords.some((token) => !ageOk(token, ages))) continue;
    if (subjects.some((token) => !haystackHas(token, haystack))) continue;
    if (subjects.length) subjectHits.push(keyword);
    else broadHits.push(keyword);
  }
  return [...subjectHits, ...broadHits].slice(0, limit);
}

async function readGroupSlugs(themeId: string, filename: string) {
  for (const file of ['collection-used.json', 'overlay-bundle-used.json', 'quad-used.json', 'quad-outline-used.json']) {
    try {
      const raw = JSON.parse(await fs.readFile(path.join(factoryRoot, 'scripts', file), 'utf8')) as Record<
        string,
        { filename: string; slugs: string[] }[]
      >;
      const hit = (raw[themeId] ?? []).find((entry) => entry.filename === filename);
      if (hit) return hit.slugs;
    } catch {
      // A style that has never been built has no used-file yet.
    }
  }
  return null;
}

function unquote(value: string) {
  const trimmed = value.trim();
  if (trimmed.startsWith('"')) return JSON.parse(trimmed) as string;
  return trimmed;
}

async function readSheetRef(themeId: string, slug: string): Promise<PinSheetRef> {
  const raw = await fs.readFile(path.join(sheetContentRoot, themeId, `${slug}.md`), 'utf8');
  const field = (name: string) => {
    const match = raw.match(new RegExp(`^${name}:\\s*(.+)$`, 'm'));
    return match ? unquote(match[1]) : '';
  };
  return { slug, title: field('title') || slug, age: field('age') };
}

export async function sheetsForPin(themeId: string, filename: string): Promise<PinSheetRef[]> {
  const base = filename.replace(/\.png$/i, '');
  const group = await readGroupSlugs(themeId, filename);
  if (group) {
    const sheets = [];
    for (const slug of group) sheets.push(await readSheetRef(themeId, slug));
    return sheets;
  }
  const slug = base.startsWith(`${themeId}-`) ? base.slice(themeId.length + 1).replace(/-badge(?:-[a-z0-9-]+)?$/i, '') : '';
  if (!slug || /-collection-\d+$/i.test(base) || /-bundle-\d+$/i.test(base) || /-quad(?:-outline)?-\d+$/i.test(base)) return [];
  return [await readSheetRef(themeId, slug)];
}
