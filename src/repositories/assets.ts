import { and, asc, eq } from 'drizzle-orm';
import type { z } from 'zod';
import type { Database } from '../db/client.js';
import { assets, type AssetRow } from '../db/schema.js';
import type { createAssetSchema } from '../validation/assets.js';
import type { ZakatAsset } from '../zakat/assets.js';

export type CreateAsset = z.infer<typeof createAssetSchema>;

/** An asset as the API returns it: its category's fields side by side with the stored metadata. */
export type AssetView = ReturnType<typeof toView>;

export function toView(row: AssetRow) {
  return {
    ...row.details,
    id: row.id,
    userId: row.userId,
    category: row.category,
    label: row.label,
    includeInZakat: row.includeInZakat,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The asset in the shape the Zakat engine takes. */
export function toZakatAsset(row: AssetRow): ZakatAsset {
  return { ...row.details, id: row.id, label: row.label, category: row.category } as ZakatAsset;
}

/** Splits validated input into the shared columns and the category's own details. */
function toColumns(input: CreateAsset) {
  const { category, label, includeInZakat, notes, ...details } = input;
  return { category, label, details, includeInZakat, notes };
}

export function createAssetRepository(db: Database) {
  return {
    async list(userId: string): Promise<AssetRow[]> {
      return db
        .select()
        .from(assets)
        .where(eq(assets.userId, userId))
        .orderBy(asc(assets.createdAt), asc(assets.id));
    },

    async get(userId: string, id: string): Promise<AssetRow | undefined> {
      return db.query.assets.findFirst({
        where: and(eq(assets.userId, userId), eq(assets.id, id)),
      });
    },

    async create(userId: string, input: CreateAsset): Promise<AssetRow> {
      const [row] = await db
        .insert(assets)
        .values({ userId, ...toColumns(input) })
        .returning();
      return row;
    },

    async replace(userId: string, id: string, input: CreateAsset): Promise<AssetRow | undefined> {
      const { category: _category, ...columns } = toColumns(input);
      const [row] = await db
        .update(assets)
        .set(columns)
        .where(and(eq(assets.userId, userId), eq(assets.id, id)))
        .returning();
      return row;
    },

    async delete(userId: string, id: string): Promise<boolean> {
      const rows = await db
        .delete(assets)
        .where(and(eq(assets.userId, userId), eq(assets.id, id)))
        .returning({ id: assets.id });
      return rows.length > 0;
    },

    /** The user's assets that count towards Zakat, ready for calculateZakat. */
    async zakatAssets(userId: string): Promise<ZakatAsset[]> {
      const rows = await db
        .select()
        .from(assets)
        .where(and(eq(assets.userId, userId), eq(assets.includeInZakat, true)))
        .orderBy(asc(assets.createdAt), asc(assets.id));
      return rows.map(toZakatAsset);
    },
  };
}
