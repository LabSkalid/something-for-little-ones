import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const factoryRoot = path.join(here, '..');
const pinRoot = process.env.PIN_ROOT || 'D:/KIDS/site/public/pins';

function loadEnv() {
  const file = path.join(factoryRoot, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const i = trimmed.indexOf('=');
    if (i === -1) continue;
    const key = trimmed.slice(0, i).trim();
    const value = trimmed.slice(i + 1).trim().replace(/^["']|["']$/g, '');
    if (!process.env[key]) process.env[key] = value;
  }
}

loadEnv();
const prefix = String(process.argv[2] || '').trim();
const mode = process.argv.find((a) => a.startsWith('--')) || '';
if (!prefix) {
  console.error(
    'Usage: node scripts/upload-pin-jpgs.mjs <filename-prefix> [--singles-only | --badge-only]',
  );
  process.exit(1);
}

const remote = process.env.R2_REMOTE || 'r2';
const bucket = process.env.R2_BUCKET || 'sfl-files';
const singlesOnly = mode === '--singles-only';
const badgeOnly = mode === '--badge-only';
const files = fs
  .readdirSync(pinRoot)
  .filter((name) => {
    if (!name.startsWith(prefix) || !/\.jpe?g$/i.test(name)) return false;
    if (badgeOnly) return /-badge\.jpe?g$/i.test(name);
    if (singlesOnly) {
      return (
        !/-badge\.jpe?g$/i.test(name) &&
        !/-collection-\d+\.jpe?g$/i.test(name) &&
        !/-bundle-\d+\.jpe?g$/i.test(name) &&
        !/-quad(?:-outline)?-\d+\.jpe?g$/i.test(name)
      );
    }
    return true;
  })
  .sort();

console.log(`Uploading ${files.length} JPG to ${remote}:${bucket}/pins/ …`);
for (const name of files) {
  const src = path.join(pinRoot, name);
  const dest = `${remote}:${bucket}/pins/${name}`;
  execFileSync('rclone', ['copyto', src, dest], { stdio: 'inherit' });
}
console.log('Done.');