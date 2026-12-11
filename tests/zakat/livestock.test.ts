import { describe, expect, it } from 'vitest';
import { livestockDue } from '../../src/zakat/index.js';

const summary = (animal: Parameters<typeof livestockDue>[0], n: number) =>
  livestockDue(animal, n)
    .map((d) => `${d.count} ${d.term}`)
    .join(' + ');

describe('livestockDue', () => {
  it.each([
    [4, ''],
    [5, '1 shah'],
    [24, '4 shah'],
    [25, '1 bint makhad'],
    [36, '1 bint labun'],
    [46, '1 hiqqa'],
    [61, "1 jadh'a"],
    [76, '2 bint labun'],
    [91, '2 hiqqa'],
    [121, '3 bint labun'],
    [130, '1 hiqqa + 2 bint labun'],
    [150, '3 hiqqa'],
    [160, '4 bint labun'],
    [180, '2 hiqqa + 2 bint labun'],
  ])('camels: %i → %s', (n, expected) => expect(summary('camel', n)).toBe(expected));

  it.each([
    [29, ''],
    [30, "1 tabi'"],
    [40, '1 musinna'],
    [60, "2 tabi'"],
    [70, "1 musinna + 1 tabi'"],
    [80, '2 musinna'],
    [90, "3 tabi'"],
    [100, "1 musinna + 2 tabi'"],
  ])('cattle: %i → %s', (n, expected) => expect(summary('cattle', n)).toBe(expected));

  it.each([
    [39, 0],
    [40, 1],
    [120, 1],
    [121, 2],
    [201, 3],
    [399, 3],
    [400, 4],
    [550, 5],
  ])('sheep and goats: %i → %i', (n, expected) =>
    expect(livestockDue('sheep_goat', n).reduce((s, d) => s + d.count, 0)).toBe(expected),
  );
});
