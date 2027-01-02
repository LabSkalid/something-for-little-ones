/**
 * Prints GitHub Actions cron lines for season-boundary deploys.
 * Usage (from site/): node scripts/print-season-deploy-crons.mjs
 */
import { seasonBoundaryMonthDays, seasonDeployCronUtcLines } from '../src/lib/seasons.ts';

const boundaries = seasonBoundaryMonthDays();
const crons = seasonDeployCronUtcLines(6, 0);

console.log('# Season boundary dates (calendar):');
for (const { month, day } of boundaries) {
  console.log(`#   ${month}/${day}`);
}
console.log('# Paste under on.schedule in .github/workflows/site-scheduled-deploy.yml:');
for (const line of crons) {
  console.log(`    - cron: '${line}'`);
}