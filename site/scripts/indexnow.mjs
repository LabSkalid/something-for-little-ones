/**
 * Tell Bing (and other IndexNow engines) about every URL in the live sitemap.
 * The key file must already be deployed:
 * https://somethingforlittleones.com/2d3d5dab51e26df282ca5dbf5afdc4f5.txt
 *
 *   npm run indexnow
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const host = 'somethingforlittleones.com';
const origin = `https://${host}`;
const keyFile = '2d3d5dab51e26df282ca5dbf5afdc4f5.txt';
const key = fs
  .readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', keyFile), 'utf8')
  .trim();
const keyLocation = `${origin}/${keyFile}`;

const keyResponse = await fetch(keyLocation);
if (!keyResponse.ok) {
  throw new Error(
    `Ключ ещё не на сайте (${keyResponse.status} ${keyLocation}). Сначала задеплойте сайт, потом снова npm run indexnow.`,
  );
}
const liveKey = (await keyResponse.text()).trim();
if (liveKey !== key) {
  throw new Error(`На сайте другой ключ, чем в public/${keyFile}.`);
}

const sitemapResponse = await fetch(`${origin}/sitemap.xml`);
if (!sitemapResponse.ok) throw new Error(`Нет sitemap.xml: ${sitemapResponse.status}`);
const xml = await sitemapResponse.text();
const urlList = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
if (!urlList.length) throw new Error('В sitemap.xml нет адресов.');

const chunkSize = 10_000;
for (let i = 0; i < urlList.length; i += chunkSize) {
  const chunk = urlList.slice(i, i + chunkSize);
  const response = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host, key, keyLocation, urlList: chunk }),
  });
  const body = await response.text();
  if (!response.ok && response.status !== 202) {
    throw new Error(`IndexNow ответил ${response.status}: ${body.slice(0, 300)}`);
  }
  console.log(`IndexNow ${response.status}: ${chunk.length} адресов.`);
}
