import fs from 'node:fs';
import path from 'node:path';
import { factoryRoot } from './paths.ts';

export function loadEnv() {
  const file = path.join(factoryRoot, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const splitAt = trimmed.indexOf('=');
    if (splitAt === -1) continue;
    const key = trimmed.slice(0, splitAt).trim();
    const value = trimmed.slice(splitAt + 1).trim().replace(/^["']|["']$/g, '');
    if (!process.env[key]) process.env[key] = value;
  }
}

/** Write one key in factory/.env and keep the rest of the file. */
export function saveEnvValue(key: string, value: string) {
  const file = path.join(factoryRoot, '.env');
  const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/) : [];
  let found = false;
  const next = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return line;
    const splitAt = trimmed.indexOf('=');
    if (splitAt === -1) return line;
    if (trimmed.slice(0, splitAt).trim() !== key) return line;
    found = true;
    return `${key}=${value}`;
  });
  if (!found) next.push(`${key}=${value}`);
  const body = next.join('\n').replace(/\n*$/, '\n');
  fs.writeFileSync(file, body, 'utf8');
  process.env[key] = value;
}
