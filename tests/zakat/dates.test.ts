import { describe, expect, it } from 'vitest';
import { addHijriYears, formatHijri, toHijri } from '../../src/zakat/index.js';

describe('Hijri dates', () => {
  it('converts with the Umm al-Qura calendar', () => {
    expect(formatHijri(toHijri('2025-12-11'))).toBe('20 Jumada al-Akhirah 1447 AH');
  });

  it('adds one lunar year (354 or 355 days)', () => {
    expect(addHijriYears('2025-12-11')).toBe('2026-11-30');
    expect(addHijriYears('2026-11-30')).toBe('2027-11-19');
  });

  it('goes back a lunar year', () => {
    expect(addHijriYears('2026-11-30', -1)).toBe('2025-12-11');
  });
});
