import { and, asc, eq } from 'drizzle-orm';
import type { z } from 'zod';
import type { Database } from '../db/client.js';
import { liabilities, type LiabilityRow } from '../db/schema.js';
import type { liabilityInputSchema } from '../validation/assets.js';
import type { Liability } from '../zakat/assets.js';

export type LiabilityInput = z.infer<typeof liabilityInputSchema>;

export function toLiabilityView(row: LiabilityRow) {
  return {
    id: row.id,
    userId: row.userId,
    type: row.type,
    label: row.label,
    amount: { amount: row.amountMinor, currency: row.currency },
    dueDate: row.dueDate,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toEngineLiability(row: LiabilityRow): Liability {
  return {
    id: row.id,
    label: row.label,
    type: row.type,
    amount: { amount: row.amountMinor, currency: row.currency },
    ...(row.dueDate ? { dueDate: row.dueDate } : {}),
  };
}

function toColumns({ amount, ...rest }: LiabilityInput) {
  return { ...rest, amountMinor: amount.amount, currency: amount.currency };
}

export function createLiabilityRepository(db: Database) {
  const scope = (userId: string, id: string) =>
    and(eq(liabilities.userId, userId), eq(liabilities.id, id));
  return {
    list(userId: string) {
      return db
        .select()
        .from(liabilities)
        .where(eq(liabilities.userId, userId))
        .orderBy(asc(liabilities.createdAt), asc(liabilities.id));
    },
    get(userId: string, id: string) {
      return db.query.liabilities.findFirst({ where: scope(userId, id) });
    },
    async create(userId: string, input: LiabilityInput) {
      const [row] = await db
        .insert(liabilities)
        .values({ userId, ...toColumns(input) })
        .returning();
      return row;
    },
    async replace(userId: string, id: string, input: LiabilityInput) {
      const [row] = await db
        .update(liabilities)
        .set(toColumns(input))
        .where(scope(userId, id))
        .returning();
      return row as LiabilityRow | undefined;
    },
    async delete(userId: string, id: string) {
      const rows = await db
        .delete(liabilities)
        .where(scope(userId, id))
        .returning({ id: liabilities.id });
      return rows.length > 0;
    },
  };
}
