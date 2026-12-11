/** A calendar date with no time zone, formatted YYYY-MM-DD. */
export type IsoDate = string;

const DAY_MS = 86_400_000;
const MEAN_HIJRI_YEAR_DAYS = 354.367;

export function parseIsoDate(value: IsoDate): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const date = match ? new Date(Date.UTC(+match[1], +match[2] - 1, +match[3])) : null;
  if (!date || date.toISOString().slice(0, 10) !== value) {
    throw new Error(`Invalid date: ${value}`);
  }
  return date;
}

export function toIsoDate(date: Date): IsoDate {
  return date.toISOString().slice(0, 10);
}

export function addDays(value: IsoDate, days: number): IsoDate {
  return toIsoDate(new Date(parseIsoDate(value).getTime() + days * DAY_MS));
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  return Math.round((parseIsoDate(to).getTime() - parseIsoDate(from).getTime()) / DAY_MS);
}

export interface HijriDate {
  year: number;
  month: number;
  day: number;
}

export const HIJRI_MONTHS = [
  'Muharram',
  'Safar',
  "Rabi' al-Awwal",
  "Rabi' al-Thani",
  'Jumada al-Ula',
  'Jumada al-Akhirah',
  'Rajab',
  "Sha'ban",
  'Ramadan',
  'Shawwal',
  "Dhu al-Qa'dah",
  'Dhu al-Hijjah',
] as const;

const hijriFormat = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', {
  timeZone: 'UTC',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
});

/** Converts a Gregorian date to the Umm al-Qura Hijri calendar. */
export function toHijri(value: IsoDate): HijriDate {
  const parts = hijriFormat.formatToParts(parseIsoDate(value));
  const get = (type: string) => parseInt(parts.find((p) => p.type === type)?.value ?? '', 10);
  return { year: get('year'), month: get('month'), day: get('day') };
}

export function formatHijri(h: HijriDate): string {
  return `${h.day} ${HIJRI_MONTHS[h.month - 1]} ${h.year} AH`;
}

/**
 * The Gregorian date that falls on the same Hijri day `years` lunar years later.
 * When that day does not exist (the 30th of a 29-day month) the month's last day is used.
 */
export function addHijriYears(value: IsoDate, years = 1): IsoDate {
  const start = toHijri(value);
  const target = { year: start.year + years, month: start.month, day: start.day };
  const guess = addDays(value, Math.round(years * MEAN_HIJRI_YEAR_DAYS));
  let lastEarlierDayInMonth: IsoDate | null = null;
  for (let offset = -5; offset <= 5; offset++) {
    const candidate = addDays(guess, offset);
    const h = toHijri(candidate);
    if (h.year !== target.year || h.month !== target.month) continue;
    if (h.day === target.day) return candidate;
    if (h.day < target.day) lastEarlierDayInMonth = candidate;
  }
  if (lastEarlierDayInMonth) return lastEarlierDayInMonth;
  throw new Error(`Could not add ${years} Hijri year(s) to ${value}`);
}
