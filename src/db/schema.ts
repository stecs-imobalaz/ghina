import { sql } from 'drizzle-orm';
import type { ConversationState, ConversationStatus } from '../chat/engine.js';
import type { Component } from '../chat/components.js';
import type { ZakatCalculation, ZakatStatus } from '../zakat/engine.js';
import {
  bigint,
  bigserial,
  boolean,
  char,
  date,
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** The customer's id in stecs-backend. Every Ghina user is a Stecs customer. */
  stecsCustomerId: text('stecs_customer_id').notNull().unique(),
  email: text('email'),
  name: text('name'),
  countryOfResidence: char('country_of_residence', { length: 2 }),
  /** A country the user typed that isn't in our list ("Type it and I'll add it"). */
  countryOfResidenceOther: text('country_of_residence_other'),
  displayCurrency: char('display_currency', { length: 3 }).notNull().default('NGN'),
  /** When the user's shared wealth first reached Nisab: the start of their Zakat year (Hawl). */
  hawlStartDate: date('hawl_start_date', { mode: 'string' }),
  additionalCurrencies: char('additional_currencies', { length: 3 })
    .array()
    .notNull()
    .default(sql`'{}'::char(3)[]`),
  ...timestamps,
});

export const assetCategory = pgEnum('asset_category', [
  'monetary',
  'gold_silver',
  'pension',
  'crypto',
  'appreciation_investment',
  'real_estate_investment',
  'trade_goods',
  'business_assets',
  'receivable',
  'animal_farming',
  'received_asset',
  'personal_use',
  'livestock',
  'agricultural',
  'windfall',
]);

/**
 * One row per asset. Fields shared by every category are columns; the fields that
 * differ by category live in `details`, validated against that category's schema
 * before every write.
 */
export const assets = pgTable(
  'assets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    category: assetCategory('category').notNull(),
    label: text('label').notNull(),
    details: jsonb('details').notNull().$type<Record<string, unknown>>(),
    /** Turned off when the user says an asset should not count towards Zakat. */
    includeInZakat: boolean('include_in_zakat').notNull().default(true),
    notes: text('notes'),
    ...timestamps,
  },
  (t) => [index('assets_user_id_idx').on(t.userId)],
);

export const liabilityType = pgEnum('liability_type', [
  'personal_loan',
  'mortgage',
  'vehicle_financing',
  'cooperative_debt',
  'credit_facility',
  'family_debt',
  'outstanding_bill',
  'supplier',
  'other',
]);

export const liabilities = pgTable(
  'liabilities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: liabilityType('type').notNull(),
    label: text('label').notNull(),
    /** Integer minor units (kobo, cents). */
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    dueDate: date('due_date', { mode: 'string' }),
    notes: text('notes'),
    ...timestamps,
  },
  (t) => [index('liabilities_user_id_idx').on(t.userId)],
);

/**
 * Gold, silver and FX prices that calculations use. A new row per update; calculations use the
 * latest row for the user's currency and copy it into their snapshot.
 */
export const marketPrices = pgTable(
  'market_prices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    baseCurrency: char('base_currency', { length: 3 }).notNull(),
    /** Price of one gram of pure gold, in minor units of the base currency. */
    goldPricePerGramMinor: bigint('gold_price_per_gram_minor', { mode: 'number' }).notNull(),
    silverPricePerGramMinor: bigint('silver_price_per_gram_minor', { mode: 'number' }).notNull(),
    /** Units of the base currency that one unit of each other currency buys. */
    fxRates: jsonb('fx_rates').$type<Record<string, number>>().notNull(),
    /** When the prices were taken. */
    asOf: timestamp('as_of', { withTimezone: true }).notNull(),
    source: text('source').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('market_prices_currency_as_of_idx').on(t.baseCurrency, t.asOf)],
);

/** Saved Zakat calculations. Each holds the engine's full, frozen result and is never changed. */
export const zakatCalculations = pgTable(
  'zakat_calculations',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    asOf: date('as_of', { mode: 'string' }).notNull(),
    status: text('status').$type<ZakatStatus>().notNull(),
    baseCurrency: char('base_currency', { length: 3 }).notNull(),
    totalDueMinor: bigint('total_due_minor', { mode: 'number' }).notNull(),
    ruleSetVersion: text('rule_set_version').notNull(),
    snapshot: jsonb('snapshot').$type<ZakatCalculation>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('zakat_calculations_user_created_idx').on(t.userId, t.createdAt)],
);

/** Ghina access tokens, issued in exchange for a Stecs token. Only a hash of each token is kept. */
export const authSessions = pgTable(
  'auth_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('auth_sessions_user_id_idx').on(t.userId)],
);

/**
 * One run of a chat flow (onboarding, adding an asset, the Zakat assessment…). The answers it
 * gathers are saved to the real tables as the flow goes; `state` only holds where the user is
 * and what they've answered so far, so they can stop and pick up later.
 */
export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    flow: text('flow').notNull(),
    status: text('status').$type<ConversationStatus>().notNull(),
    state: jsonb('state').$type<ConversationState>().notNull(),
    /** Bumped on every turn, so two turns sent at once can't both apply. */
    version: bigint('version', { mode: 'number' }).notNull().default(0),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index('conversations_user_flow_idx').on(t.userId, t.flow, t.updatedAt)],
);

/** Everything shown in a conversation, in order: the user's inputs and Ghina's components. */
export const conversationMessages = pgTable(
  'conversation_messages',
  {
    seq: bigserial('seq', { mode: 'number' }).primaryKey(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    role: text('role').$type<'user' | 'assistant'>().notNull(),
    stepId: text('step_id'),
    component: jsonb('component').$type<Component>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('conversation_messages_conversation_idx').on(t.conversationId, t.seq)],
);

export type UserRow = typeof users.$inferSelect;
export type AssetRow = typeof assets.$inferSelect;
export type LiabilityRow = typeof liabilities.$inferSelect;
export type MarketPricesRow = typeof marketPrices.$inferSelect;
export type ZakatCalculationRow = typeof zakatCalculations.$inferSelect;
export type ConversationRow = typeof conversations.$inferSelect;
export type ConversationMessageRow = typeof conversationMessages.$inferSelect;
