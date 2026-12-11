import type { LivestockAnimal } from './assets.js';

export interface AnimalDue {
  count: number;
  /** Arabic term used by the Shariah Advisor. */
  term: string;
  description: string;
}

const SHEEP: AnimalDue = {
  count: 1,
  term: 'shah',
  description: 'sheep or goat in its second year',
};
const BINT_MAKHAD: AnimalDue = {
  count: 1,
  term: 'bint makhad',
  description: 'female camel in its second year',
};
const BINT_LABUN: AnimalDue = {
  count: 1,
  term: 'bint labun',
  description: 'female camel in its third year',
};
const HIQQA: AnimalDue = {
  count: 1,
  term: 'hiqqa',
  description: 'female camel in its fourth year',
};
const JADHA_CAMEL: AnimalDue = {
  count: 1,
  term: "jadh'a",
  description: 'female camel in its fifth year',
};
const TABI: AnimalDue = {
  count: 1,
  term: "tabi'",
  description: 'calf in its third year, male or female',
};
const MUSINNA: AnimalDue = {
  count: 1,
  term: 'musinna',
  description: 'cow in its fourth year, female',
};
const SHEEP_GOAT: AnimalDue = {
  count: 1,
  term: "jadh'a or thaniyya",
  description: 'sheep or goat in its fourth or fifth year',
};

const times = (due: AnimalDue, count: number): AnimalDue => ({ ...due, count });

/** The smallest herd that owes anything, per animal. */
export const LIVESTOCK_NISAB: Record<LivestockAnimal, number> = {
  camel: 5,
  cattle: 30,
  sheep_goat: 40,
};

/**
 * Splits a herd (rounded down to tens) into units of `large` and `small` head,
 * e.g. camels above 120: one hiqqa per 50 and one bint labun per 40.
 * Prefers the split with more of the larger unit when several fit exactly.
 */
function splitByUnits(count: number, large: number, small: number): [number, number] {
  const n = Math.floor(count / 10) * 10;
  for (let a = Math.floor(n / large); a >= 0; a--) {
    const rest = n - a * large;
    if (rest % small === 0) return [a, rest / small];
  }
  return [0, Math.floor(n / small)];
}

/** What a herd of `count` owes. An empty list means nothing is due. */
export function livestockDue(animal: LivestockAnimal, count: number): AnimalDue[] {
  if (!Number.isInteger(count) || count < 0) throw new Error(`Invalid herd count: ${count}`);

  if (animal === 'camel') {
    if (count < 5) return [];
    if (count < 25) return [times(SHEEP, Math.floor(count / 5))];
    if (count <= 35) return [BINT_MAKHAD];
    if (count <= 45) return [BINT_LABUN];
    if (count <= 60) return [HIQQA];
    if (count <= 75) return [JADHA_CAMEL];
    if (count <= 90) return [times(BINT_LABUN, 2)];
    if (count <= 120) return [times(HIQQA, 2)];
    const [hiqqas, bintLabuns] = splitByUnits(count, 50, 40);
    return [times(HIQQA, hiqqas), times(BINT_LABUN, bintLabuns)].filter((d) => d.count > 0);
  }

  if (animal === 'cattle') {
    if (count < 30) return [];
    if (count < 40) return [TABI];
    if (count < 60) return [MUSINNA];
    const [musinnas, tabis] = splitByUnits(count, 40, 30);
    return [times(MUSINNA, musinnas), times(TABI, tabis)].filter((d) => d.count > 0);
  }

  if (count < 40) return [];
  if (count <= 120) return [SHEEP_GOAT];
  if (count <= 200) return [times(SHEEP_GOAT, 2)];
  if (count < 400) return [times(SHEEP_GOAT, 3)];
  return [times(SHEEP_GOAT, Math.floor(count / 100))];
}

/** Animals that may not be given as Zakat, shown next to an in-kind result. */
export const NOT_ACCEPTED_AS_PAYMENT = [
  'Newborn animals (counted in the herd, but not given as Zakat)',
  'Young billy goats',
  'Thin or old females',
  'Pregnant females',
  'A ram kept for breeding',
  'An animal fattened for slaughter',
  'A nursing female',
  'The best animal in the herd, unless the owner chooses to give it',
  'The worst animal in the herd',
] as const;
