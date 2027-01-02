# Something for Little Ones — site

Astro site for free printable coloring pages.

## Commands

From `site/`:

| Command | Action |
| --- | --- |
| `npm install` | Install dependencies |
| `npm run dev` | Local server at `localhost:4321` |
| `npm run build` | Production build to `./dist/` |
| `npm run preview` | Preview the production build |

## Seasonal homepage strip — `src/lib/seasons.ts`

The homepage shows a **This season** block (theme cards under the intro) based on today’s calendar date at **build/deploy** time. Edit only this file to change windows or featured themes.

### What to put in a window

Each entry in `seasonWindows` needs:

| Field | Meaning |
| --- | --- |
| `id` | Short key (`fall`, `winter`, `valentine`, …) |
| `label` | Section heading (`This fall`, `This winter`) |
| `blurb` | One short line under the heading |
| `themeIds` | Theme folder ids from `src/content/themes/` (e.g. `halloween-coloring-pages`) |
| `start` / `end` | Inclusive `{ month, day }` (1-based month). May wrap the year (Dec → Jan) |

Guides on the homepage: add `seasons:` in each guide’s frontmatter (`spring`, `summer`, `fall`, `winter`, `late-winter`). Up to three matches per active calendar window, sorted by `order`.

Windows are checked **in array order**; the first match with a **non-empty** `themeIds` list wins. If `themeIds` is `[]`, that season is reserved but **hidden** until you add real theme ids.

### Current calendar

| Window | Dates | Themes |
| --- | --- | --- |
| Spring | Mar 1 – May 15 | Spring, Easter, Garden, St. Patrick’s |
| Summer | Jun 1 – Aug 20 | Ocean (evergreen until a summer set exists) |
| Fall | Sep 1 – Nov 23 | Fall, Halloween, Thanksgiving |
| Winter | Nov 24 – Dec 31 | Winter, Christmas, Christian Christmas |
| Late winter | Jan 1 – Feb 16 | Winter, Lunar New Year, Valentine’s |

### When a new holiday set is ready

1. Create the theme under `src/content/themes/` (and sheets as usual).
2. Open `src/lib/seasons.ts`.
3. Find the right window (or add one) and put the theme id in `themeIds` in the order you want cards to appear.
4. Adjust `label` / `blurb` / dates if needed.
5. Deploy — the strip updates on the next build (static site: date is fixed at build time).

### Automatic deploy on season changes

The homepage season is fixed at **build time**, so it only needs a new deploy when the calendar window changes — not every day. GitHub Actions workflow [`.github/workflows/site-scheduled-deploy.yml`](../.github/workflows/site-scheduled-deploy.yml) runs **eight times per year** at **06:00 UTC** on the boundary dates derived from `seasonWindows` (plus manual “Run workflow” anytime).

After you change `start` / `end` in `seasons.ts`, regenerate the cron lines:

```bash
cd site && npm run season-deploy-crons
```

Paste the printed `cron:` entries into the workflow file.

**Cost:** On a **public** GitHub repo, Actions minutes are free. A few builds per year is negligible. Cloudflare Pages free tier allows far more than eight production deploys annually. A daily rebuild was never required for cost on a public repo either — it was just unnecessary work.

**One-time setup**

1. Cloudflare dashboard → **My Profile** → **API Tokens** → create a token with **Cloudflare Pages — Edit** for the account that hosts the site.
2. GitHub repo → **Settings** → **Secrets and variables** → **Actions** → add:
   - `CLOUDFLARE_API_TOKEN`
   - `CLOUDFLARE_ACCOUNT_ID` (from the Workers & Pages overview URL or `wrangler whoami`)
3. Optional variable `CLOUDFLARE_PAGES_PROJECT` if the Pages project name is not `something-for-little-ones`.
4. Optional: if Cloudflare Pages build env sets analytics vars (e.g. `PUBLIC_GA_ID`, `PUBLIC_CF_BEACON`), add the same names under GitHub Actions secrets so scheduled builds match production. AdSense vars are only needed when ads are enabled.
5. Push the workflow file to `main`. Confirm under **Actions** that “Site seasonal deploy” succeeds.

If the site is already deployed only via Cloudflare’s Git integration and you prefer not to use an API token, you can instead trigger that integration with an empty commit on a schedule — the workflow above is the supported path for a direct `pages deploy`.

Example — turning on Valentine’s once the set exists:

```ts
{
  id: 'valentine',
  label: 'Valentine’s Day',
  blurb: 'Sweet printable pages for February.',
  themeIds: ['valentine-coloring-pages'],
  start: { month: 2, day: 1 },
  end: { month: 2, day: 16 },
},
```

The full holiday catalog stays lower on the homepage (`#holidays`); this file only controls the **spotlight** near the top.
