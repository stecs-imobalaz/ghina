import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, lte } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { authSessions } from '../db/schema.js';

/** Prefix that makes Ghina tokens easy to tell apart from Stecs tokens, e.g. in logs. */
export const TOKEN_PREFIX = 'ghina_';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export type SessionRepository = ReturnType<typeof createSessionRepository>;

export function createSessionRepository(db: Database) {
  return {
    /** Issues a new token for the user. The token itself is returned once and never stored. */
    async issue(userId: string, ttlMs: number, now = new Date()) {
      const token = TOKEN_PREFIX + randomBytes(32).toString('base64url');
      const expiresAt = new Date(now.getTime() + ttlMs);
      // Tidy up this user's expired sessions while we are here.
      await db
        .delete(authSessions)
        .where(and(eq(authSessions.userId, userId), lte(authSessions.expiresAt, now)));
      await db.insert(authSessions).values({ userId, tokenHash: hash(token), expiresAt });
      return { token, expiresAt };
    },

    /** The user a token belongs to, if the token exists and has not expired. */
    async userIdFor(token: string, now = new Date()): Promise<string | undefined> {
      const [row] = await db
        .select({ userId: authSessions.userId })
        .from(authSessions)
        .where(and(eq(authSessions.tokenHash, hash(token)), gt(authSessions.expiresAt, now)));
      return row?.userId;
    },

    async revoke(token: string): Promise<void> {
      await db.delete(authSessions).where(eq(authSessions.tokenHash, hash(token)));
    },
  };
}
