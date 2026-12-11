import { eq } from 'drizzle-orm';
import type { z } from 'zod';
import type { Database } from '../db/client.js';
import { users, type UserRow } from '../db/schema.js';
import type { StecsCustomer } from '../stecs/client.js';
import type { userProfileSchema } from '../validation/assets.js';

type Profile = z.infer<typeof userProfileSchema>;

export type UserRepository = ReturnType<typeof createUserRepository>;

export function createUserRepository(db: Database) {
  return {
    /** Creates the Ghina user for a Stecs customer, or refreshes their email and name. */
    async upsertFromStecs(customer: StecsCustomer): Promise<UserRow> {
      const [row] = await db
        .insert(users)
        .values({ stecsCustomerId: customer.id, email: customer.email, name: customer.name })
        .onConflictDoUpdate({
          target: users.stecsCustomerId,
          set: { email: customer.email, name: customer.name, updatedAt: new Date() },
        })
        .returning();
      return row;
    },

    async get(id: string): Promise<UserRow | undefined> {
      return db.query.users.findFirst({ where: eq(users.id, id) });
    },

    async update(id: string, profile: Profile): Promise<UserRow | undefined> {
      if (Object.keys(profile).length === 0) return this.get(id);
      const [row] = await db.update(users).set(profile).where(eq(users.id, id)).returning();
      return row;
    },
  };
}
