/**
 * Re-send factory/out/pinterest/make-queue.json to Google Sheets (step 4 only).
 * Use after a webhook deploy fix or a failed send — skips compress/upload/queue build.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { rememberShippedPins } from '../src/build-assets.ts';
import { loadEnv } from '../src/env.ts';
import { factoryRoot } from '../src/paths.ts';

type QueueRow = Record<string, string>;

async function sendRowsToSheet(rows: QueueRow[]): Promise<{ added: number; skipped: number }> {
  const url = (process.env.SHEET_WEBHOOK_URL ?? '').trim();
  const token = (process.env.SHEET_WEBHOOK_TOKEN ?? '').trim();
  if (!url) throw new Error('Не подключён SHEET_WEBHOOK_URL в .env.');
  let added = 0;
  let skipped = 0;
  for (let i = 0; i < rows.length; i += 100) {
    const batch = rows.slice(i, i + 100);
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ token, sheet: 'make-queue', rows: batch }),
      redirect: 'follow',
    });
    const responseText = await response.text();
    let data: { ok?: boolean; added?: number; skipped?: number; error?: string };
    try {
      data = JSON.parse(responseText);
    } catch {
      throw new Error(`Таблица ответила не так, как ожидалось: ${responseText.slice(0, 200)}`);
    }
    if (!data.ok) throw new Error(`Таблица отказала: ${data.error ?? 'неизвестная ошибка'}`);
    added += Number(data.added ?? 0);
    skipped += Number(data.skipped ?? 0);
    await rememberShippedPins(batch.map((row) => row.filename));
  }
  console.log(`Таблица make-queue: добавлено новых строк — ${added}, уже были — ${skipped}.`);
  return { added, skipped };
}

async function main() {
  loadEnv();
  const queuePath = path.join(factoryRoot, 'out', 'pinterest', 'make-queue.json');
  const rows = JSON.parse(await fs.readFile(queuePath, 'utf8')) as QueueRow[];
  if (!rows.length) {
    console.log('Очередь пуста — нечего отправлять.');
    return;
  }
  console.log(`Отправляю сохранённую очередь: ${rows.length} строк…`);
  await sendRowsToSheet(rows);
}

main().catch((err) => {
  console.error(String(err?.message ?? err));
  process.exit(1);
});