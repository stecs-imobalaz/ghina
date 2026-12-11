import { describe, expect, it } from 'vitest';
import {
  RULESET_V1,
  calculateZakat,
  money,
  toMajor,
  type ZakatInput,
} from '../../src/zakat/index.js';
import { aishaInput } from './fixture.js';

const naira = (m: { amount: number }) => toMajor({ ...m, currency: 'NGN' });

describe('calculateZakat: the worked example in the designs', () => {
  const calc = calculateZakat(aishaInput(), {
    id: 'ZK-2026-01',
    now: new Date('2026-12-09T15:52:00Z'),
  });

  it('owes ₦1,393,180 on a net pool of ₦55,727,200', () => {
    expect(calc.status).toBe('due');
    expect(naira(calc.pool.gross)).toBe(55_727_200);
    expect(naira(calc.pool.net)).toBe(55_727_200);
    expect(naira(calc.pool.due)).toBe(1_393_180);
  });

  it('splits the pool the way the result screen does', () => {
    const groups = Object.fromEntries(
      calc.pool.groups.map((g) => [g.group, [naira(g.total), naira(g.zakat)]]),
    );
    expect(groups).toEqual({
      money: [24_160_000, 604_000],
      investments: [10_557_200, 263_930],
      business: [20_260_000, 506_500],
      receivables: [750_000, 18_750],
    });
  });

  it('applies the silver Nisab of ₦1,071,000', () => {
    expect(calc.nisab.applied).toBe('silver');
    expect(naira(calc.nisab.threshold)).toBe(1_071_000);
    expect(naira(calc.nisab.gold)).toBe(10_200_000);
  });

  it('runs the Hawl from 20 Jumada al-Akhirah 1447 to 1448', () => {
    expect(calc.hawl).toMatchObject({
      start: '2025-12-11',
      end: '2026-11-30',
      startHijri: '20 Jumada al-Akhirah 1447 AH',
      endHijri: '20 Jumada al-Akhirah 1448 AH',
      complete: true,
    });
  });

  it('excludes the home, the locked pension and assets on their own clock, with reasons', () => {
    const excluded = calc.pool.lines.filter((l) => !l.included);
    expect(excluded.map((l) => [l.assetId, l.reason])).toEqual([
      ['pension', expect.stringContaining('Locked')],
      ['pension', expect.stringContaining('ends on 2027-08-')],
      ['inheritance', expect.stringContaining('ends on 2027-04-')],
      ['flat', 'A home you live in is not Zakatable'],
    ]);
  });

  it('values 120 g of 22k gold as 110 g pure, and keeps the original USD amounts', () => {
    const gold = calc.pool.lines.find((l) => l.assetId === 'gold');
    expect(naira(gold!.value)).toBe(13_200_000);
    const uk = calc.pool.lines.find((l) => l.assetId === 'uk-savings');
    expect(naira(uk!.value)).toBe(7_980_000);
    expect(uk!.original).toEqual(money(5_000, 'USD'));
  });

  it('records ₦5.8m of debts but deducts nothing while the rule is pending', () => {
    expect(calc.pool.liabilities.reduce((s, l) => s + naira(l.amount), 0)).toBe(5_800_000);
    expect(naira(calc.pool.deducted)).toBe(0);
    expect(calc.pendingRules).toContain('debtDeduction');
  });

  it('calculates livestock, crops and mining on their own, in kind', () => {
    expect(calc.livestock[0]).toMatchObject({ ownedCount: 45, status: 'due' });
    expect(calc.livestock[0].due).toEqual([expect.objectContaining({ count: 1 })]);
    expect(calc.harvests[0]).toMatchObject({ dueKg: 120, rate: 0.1, status: 'due' });
    expect(naira(calc.harvests[0].dueValue!)).toBe(156_000);
    expect(calc.windfalls[0]).toMatchObject({ dueGrams: 2.5, status: 'due' });
    expect(naira(calc.windfalls[0].dueValue)).toBe(300_000);
  });

  it('lists every pending rule it relied on', () => {
    expect(calc.pendingRules).toEqual([
      'cryptoTraded',
      'debtDeduction',
      'realEstateIncome',
      'tradeGoods',
    ]);
  });

  it('is an immutable, reproducible snapshot', () => {
    expect(Object.isFrozen(calc)).toBe(true);
    expect(Object.isFrozen(calc.pool.lines[0])).toBe(true);
    expect(calc.ruleSetVersion).toBe(RULESET_V1.version);
    const again = calculateZakat(
      { ...calc.inputs, userId: calc.userId, asOf: calc.asOf, rules: RULESET_V1 } as ZakatInput,
      { id: calc.id, now: new Date(calc.createdAt) },
    );
    expect(again).toEqual(calc);
  });
});

describe('calculateZakat: status and rule changes', () => {
  it('is not eligible below Nisab', () => {
    const input = aishaInput();
    input.assets = [input.assets[0]].map(
      (a) => ({ ...a, amount: money(500_000, 'NGN') }) as typeof a,
    );
    const calc = calculateZakat(input);
    expect(calc.status).toBe('not_eligible');
    expect(calc.pool.due.amount).toBe(0);
  });

  it('shows Hawl in progress before the year is up, with an estimate but nothing due', () => {
    const calc = calculateZakat({ ...aishaInput(), hawlStartDate: '2026-11-30' });
    expect(calc.status).toBe('hawl_in_progress');
    expect(calc.hawl).toMatchObject({ end: '2027-11-19', daysRemaining: 345 });
    expect(calc.pool.due.amount).toBe(0);
    expect(calc.pool.estimated.amount).toBeGreaterThan(0);
  });

  it('deducts debts once a RuleSet confirms it, without code changes', () => {
    const rules = {
      ...RULESET_V1,
      version: 'test',
      debtDeduction: { value: 'all', status: 'confirmed' } as const,
    };
    const calc = calculateZakat({ ...aishaInput(), rules });
    expect(naira(calc.pool.net)).toBe(55_727_200 - 5_800_000);
    expect(calc.pendingRules).not.toContain('debtDeduction');
  });

  it('counts unsold long-term crypto as excluded and sales as included', () => {
    const input = aishaInput();
    input.assets = [
      {
        id: 'btc',
        label: 'Bitcoin',
        category: 'crypto',
        coinTypes: ['bitcoin'],
        holdingStyle: 'long_term',
        marketValue: money(9_000_000, 'NGN'),
      },
    ];
    expect(calculateZakat(input).pool.lines[0]).toMatchObject({ included: false });
    input.assets = [
      {
        ...input.assets[0],
        sales: [{ proceeds: money(2_000_000, 'NGN'), date: '2026-10-01' }],
      } as (typeof input.assets)[0],
    ];
    expect(calculateZakat(input).pool.lines[0]).toMatchObject({
      included: true,
      ruleStatus: 'pending_board',
    });
  });

  it('uses the average rate for evenly mixed watering and marks it pending', () => {
    const input = aishaInput();
    input.assets = [
      {
        id: 'maize',
        label: 'Maize',
        category: 'agricultural',
        crop: 'maize',
        watering: 'mixed',
        quantity: 20,
        unit: 'bag_50kg',
        harvestedOn: '2026-11-01',
      },
    ];
    const calc = calculateZakat(input);
    expect(calc.harvests[0]).toMatchObject({
      quantityKg: 1000,
      rate: 0.075,
      dueKg: 75,
      ruleStatus: 'pending_board',
    });
  });

  it('takes 20% of found treasure regardless of amount', () => {
    const input = aishaInput();
    input.assets = [
      {
        id: 'find',
        label: 'Found gold',
        category: 'windfall',
        obtainedBy: 'found',
        value: money(50_000, 'NGN'),
        obtainedOn: '2026-12-01',
      },
    ];
    const calc = calculateZakat(input);
    expect(naira(calc.windfalls[0].dueValue)).toBe(10_000);
    expect(naira(calc.totalDueInMoney)).toBe(10_000);
  });
});
