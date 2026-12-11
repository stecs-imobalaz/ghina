import { and, desc, eq } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { zakatCalculations, type ZakatCalculationRow } from '../db/schema.js';
import type { ZakatCalculation } from '../zakat/engine.js';

/** One line in the user's calculation history. */
export function toSummary(row: ZakatCalculationRow) {
  return {
    id: row.id,
    asOf: row.asOf,
    status: row.status,
    totalDue: { amount: row.totalDueMinor, currency: row.baseCurrency },
    ruleSetVersion: row.ruleSetVersion,
    pendingRules: row.snapshot.pendingRules,
    createdAt: row.createdAt.toISOString(),
  };
}

export function createZakatCalculationRepository(db: Database) {
  return {
    async save(calc: ZakatCalculation): Promise<ZakatCalculationRow> {
      const [row] = await db
        .insert(zakatCalculations)
        .values({
          id: calc.id,
          userId: calc.userId,
          asOf: calc.asOf,
          status: calc.status,
          baseCurrency: calc.baseCurrency,
          totalDueMinor: calc.totalDueInMoney.amount,
          ruleSetVersion: calc.ruleSetVersion,
          snapshot: calc,
          createdAt: new Date(calc.createdAt),
        })
        .returning();
      return row;
    },

    /** The user's calculations, newest first. */
    list(userId: string): Promise<ZakatCalculationRow[]> {
      return db
        .select()
        .from(zakatCalculations)
        .where(eq(zakatCalculations.userId, userId))
        .orderBy(desc(zakatCalculations.createdAt));
    },

    async get(userId: string, id: string): Promise<ZakatCalculationRow | undefined> {
      return db.query.zakatCalculations.findFirst({
        where: and(eq(zakatCalculations.userId, userId), eq(zakatCalculations.id, id)),
      });
    },
  };
}
