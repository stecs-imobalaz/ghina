import { describe, expect, it } from 'vitest';
import { isNone, matchList, matchOption, normalize, splitList } from '../../src/chat/parse.js';
import {
  COUNTRIES,
  COUNTRY_ALIASES,
  CURRENCY_ALIASES,
  CURRENCY_CODES,
  currencyLabel,
  findCountry,
} from '../../src/chat/reference.js';

const countries = COUNTRIES.map((c) => ({ label: c.name, value: c.code }));
const currencies = CURRENCY_CODES.map((c) => ({ label: currencyLabel(c), value: c }));
const yesNo = [
  { label: 'Yes', value: 'yes' },
  { label: 'No', value: 'no' },
];

describe('normalize', () => {
  it('drops case, accents and punctuation but keeps currency symbols', () => {
    expect(normalize('  Côte d’Ivoire!! ')).toBe('cote divoire');
    expect(normalize('₦500k')).toBe('₦500k');
  });
});

describe('matchOption', () => {
  it('matches labels, codes and aliases exactly', () => {
    expect(matchOption('united kingdom', countries)).toEqual({ kind: 'one', value: 'GB' });
    expect(matchOption('NG', countries)).toEqual({ kind: 'one', value: 'NG' });
    expect(matchOption('UK', countries, COUNTRY_ALIASES)).toEqual({ kind: 'one', value: 'GB' });
    expect(matchOption('naira', currencies, CURRENCY_ALIASES)).toEqual({
      kind: 'one',
      value: 'NGN',
    });
  });

  it('returns every candidate when a partial name fits several, like the "Uni" search', () => {
    const m = matchOption('Uni', countries);
    expect(m.kind).toBe('many');
    expect(m.kind === 'many' && m.values).toEqual(expect.arrayContaining(['AE', 'GB', 'US']));
  });

  it('finds a country inside a sentence', () => {
    expect(matchOption('I live in the United Kingdom', countries, COUNTRY_ALIASES)).toEqual({
      kind: 'one',
      value: 'GB',
    });
    expect(matchOption('we are in Nigeria o', countries, COUNTRY_ALIASES)).toEqual({
      kind: 'one',
      value: 'NG',
    });
  });

  it('reads yes and no in their common forms', () => {
    expect(matchOption('Yeah', yesNo)).toEqual({ kind: 'one', value: 'yes' });
    expect(matchOption('nope', yesNo)).toEqual({ kind: 'one', value: 'no' });
  });

  it('gives up on text it cannot place, rather than guessing', () => {
    expect(matchOption('Narnia', countries, COUNTRY_ALIASES)).toEqual({ kind: 'none' });
    expect(matchOption('', countries)).toEqual({ kind: 'none' });
  });
});

describe('lists', () => {
  it('splits on commas, "and", slashes and ampersands', () => {
    expect(splitList('USD, GBP and euro / SAR & AED')).toEqual([
      'USD',
      'GBP',
      'euro',
      'SAR',
      'AED',
    ]);
  });

  it('matches every item or nothing', () => {
    expect(matchList('dollars and pounds', currencies, CURRENCY_ALIASES)).toEqual(['USD', 'GBP']);
    expect(matchList('USD and bananas', currencies, CURRENCY_ALIASES)).toBeUndefined();
  });

  it('recognises "none"', () => {
    expect(isNone('None of these')).toBe(true);
    expect(isNone('USD')).toBe(false);
  });
});

describe('reference data', () => {
  it('has a name and a known currency for every country', () => {
    expect(COUNTRIES.length).toBeGreaterThan(240);
    const known = new Set(Intl.supportedValuesOf('currency'));
    for (const c of COUNTRIES) {
      expect(c.name, c.code).not.toBe(c.code);
      expect(known.has(c.currency), `${c.code} → ${c.currency}`).toBe(true);
    }
    expect(findCountry('GB')?.currency).toBe('GBP');
    expect(currencyLabel('NGN')).toBe('Nigerian Naira (₦)');
  });

  it('only aliases countries that exist', () => {
    for (const code of Object.values(COUNTRY_ALIASES))
      expect(findCountry(code), code).toBeDefined();
  });
});
