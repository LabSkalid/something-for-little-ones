/** Calendar windows for the homepage “This season” strip. Add theme ids when sets exist. */

export type MonthDay = { month: number; day: number };

export type SeasonWindow = {
  id: string;
  /** Short heading, e.g. "This fall" */
  label: string;
  blurb: string;
  /** Theme collection ids to feature, in display order */
  themeIds: string[];
  /** Guide ids (`src/content/guides/`) to surface on the homepage, in display order */
  guideIds: string[];
  /** Inclusive start (1-based month) */
  start: MonthDay;
  /** Inclusive end; may wrap past New Year when end is before start in calendar order */
  end: MonthDay;
};

/** How many theme cards the homepage spotlight aims to show. */
export const seasonSpotlightThemeTarget = 3;

/** When a season has fewer themes, this evergreen set leads the spotlight strip. */
export const seasonSpotlightEvergreenLead = 'animal-coloring-pages';

/** Evergreen guide shown first when the current season has fewer than three guides. */
export const seasonGuideEvergreenLead = 'coloring-pages-by-age';

/**
 * Non-overlapping windows. First match wins.
 * Empty themeIds = window reserved for later (Valentine, Easter, summer, etc.).
 */
export const seasonWindows: SeasonWindow[] = [
  {
    id: 'spring',
    label: 'This spring',
    blurb: 'Spring weather, Easter, and chunky garden tools. Pick a set, then an age.',
    themeIds: [
      'spring-coloring-pages',
      'easter-coloring-pages',
      'garden-coloring-pages',
      'st-patricks-day-coloring-pages',
    ],
    guideIds: [],
    start: { month: 3, day: 1 },
    end: { month: 5, day: 15 },
  },
  {
    id: 'summer',
    label: 'This summer',
    blurb: 'Ocean and warm-weather scenes for long afternoons. A summer set can join this strip later.',
    themeIds: ['ocean-scene-coloring-pages'],
    guideIds: [],
    start: { month: 6, day: 1 },
    end: { month: 8, day: 20 },
  },
  {
    id: 'fall',
    label: 'This fall',
    blurb: 'Leaves, friendly Halloween, and Thanksgiving. Pick a set, then an age.',
    themeIds: [
      'fall-coloring-pages',
      'halloween-coloring-pages',
      'thanksgiving-coloring-pages',
    ],
    guideIds: ['thanksgiving-activities-for-kids'],
    start: { month: 9, day: 1 },
    end: { month: 11, day: 23 },
  },
  {
    id: 'winter',
    label: 'This winter',
    blurb: 'Snow and cozy pages first, then Christmas. Pick a set, then an age.',
    themeIds: [
      'winter-coloring-pages',
      'christmas-coloring-pages',
      'christian-christmas-coloring-pages',
    ],
    guideIds: [
      'christmas-countdown-with-coloring-pages',
      'christmas-coloring-activities-for-kids-at-home',
      'christian-christmas-coloring-pages-for-home-and-sunday-school',
      'winter-break-and-snow-day-activities-with-coloring-pages',
    ],
    start: { month: 11, day: 24 },
    end: { month: 12, day: 31 },
  },
  {
    id: 'late-winter',
    label: "Lunar New Year and Valentine's",
    blurb: 'Lunar New Year pages first, then Valentine pages and a few more snowy pictures. Pick a set, then an age.',
    themeIds: [
      'winter-coloring-pages',
      'lunar-new-year-coloring-pages',
      'valentines-day-coloring-pages',
    ],
    guideIds: [
      'lunar-new-year-activities-for-kids-with-coloring-pages',
      'valentines-day-coloring-activities-for-kids',
      'winter-break-and-snow-day-activities-with-coloring-pages',
    ],
    start: { month: 1, day: 1 },
    end: { month: 2, day: 16 },
  },
];

function toDayOfYear(month: number, day: number) {
  // Enough for ordering within a non-leap calendar year (Feb 29 treated as Feb 28 for windows).
  const lengths = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let n = day;
  for (let m = 1; m < month; m++) n += lengths[m];
  return n;
}

function inWindow(date: Date, start: MonthDay, end: MonthDay) {
  const t = toDayOfYear(date.getMonth() + 1, date.getDate());
  const a = toDayOfYear(start.month, start.day);
  const b = toDayOfYear(end.month, end.day);
  if (a <= b) return t >= a && t <= b;
  // Wraps year (e.g. Dec 1 – Jan 31)
  return t >= a || t <= b;
}

/** Active season for a date. Uses build/runtime local calendar date. */
export function getCurrentSeason(date: Date = new Date()): SeasonWindow | null {
  for (const window of seasonWindows) {
    if (window.themeIds.length === 0) continue;
    if (inWindow(date, window.start, window.end)) return window;
  }
  return null;
}

const monthLengths = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function dayAfter(end: MonthDay): MonthDay {
  let day = end.day + 1;
  let month = end.month;
  if (day > monthLengths[month]!) {
    if (month === 12) return { month: 1, day: 1 };
    return { month: month + 1, day: 1 };
  }
  return { month, day };
}

function monthDayKey({ month, day }: MonthDay) {
  return `${month}-${day}`;
}

/** Calendar days when the active season id changes (starts and day-after window ends). */
export function seasonBoundaryMonthDays(): MonthDay[] {
  const seen = new Set<string>();
  const out: MonthDay[] = [];
  const push = (md: MonthDay) => {
    const key = monthDayKey(md);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(md);
  };
  for (const window of seasonWindows) {
    if (window.themeIds.length === 0) continue;
    push(window.start);
    push(dayAfter(window.end));
  }
  return out.sort((a, b) => toDayOfYear(a.month, a.day) - toDayOfYear(b.month, b.day));
}

function seasonId(date: Date): string | null {
  return getCurrentSeason(date)?.id ?? null;
}

/** True when today's season differs from yesterday (homepage spotlight should rebuild). */
export function isSeasonBoundaryDate(date: Date = new Date()): boolean {
  const yesterday = new Date(date);
  yesterday.setDate(yesterday.getDate() - 1);
  return seasonId(date) !== seasonId(yesterday);
}

/** GitHub Actions `schedule` lines (06:00 UTC) for each boundary. Regenerate after editing windows. */
export function seasonDeployCronUtcLines(hourUtc = 6, minute = 0): string[] {
  return seasonBoundaryMonthDays().map(
    ({ month, day }) => `${minute} ${hourUtc} ${day} ${month} *`,
  );
}

/** Theme ids for the top spotlight: seasonal first; one evergreen lead when the window is short. */
export function seasonSpotlightThemeIds(season: SeasonWindow): string[] {
  const seasonal = [...season.themeIds];
  if (seasonal.length >= seasonSpotlightThemeTarget) return seasonal;
  const lead = seasonSpotlightEvergreenLead;
  const ids = seasonal.includes(lead) ? seasonal : [lead, ...seasonal];
  return ids.slice(0, seasonSpotlightThemeTarget);
}

/** Sort seasonal theme entries: in-window ids first (spotlight order), then the rest by `order`. */
export function compareSeasonalThemeOrder(
  aId: string,
  aOrder: number,
  bId: string,
  bOrder: number,
  season: SeasonWindow | null,
): number {
  const spotlight = season ? seasonSpotlightThemeIds(season) : [];
  const ai = spotlight.indexOf(aId);
  const bi = spotlight.indexOf(bId);
  const aIn = ai >= 0 ? ai : spotlight.length + aOrder;
  const bIn = bi >= 0 ? bi : spotlight.length + bOrder;
  if (aIn !== bIn) return aIn - bIn;
  return aOrder - bOrder;
}

const homepageGuideTarget = 3;

/** Guides for the homepage block: seasonal first; evergreen lead when the list is short. */
export function pickHomepageGuideIds(season: SeasonWindow | null): string[] {
  const seasonal = season?.guideIds ?? [];
  if (seasonal.length >= homepageGuideTarget) return seasonal.slice(0, homepageGuideTarget);
  const lead = seasonGuideEvergreenLead;
  const ids = seasonal.includes(lead) ? seasonal : [lead, ...seasonal];
  return ids.slice(0, homepageGuideTarget);
}
