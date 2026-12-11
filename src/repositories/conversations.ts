import { and, asc, desc, eq, type SQL } from 'drizzle-orm';
import type { ConversationState, ConversationStatus, OutMessage } from '../chat/engine.js';
import type { Database } from '../db/client.js';
import {
  conversationMessages,
  conversations,
  type ConversationMessageRow,
  type ConversationRow,
} from '../db/schema.js';

export type ConversationRepository = ReturnType<typeof createConversationRepository>;

export function createConversationRepository(db: Database) {
  return {
    async create(
      userId: string,
      flow: string,
      status: ConversationStatus,
      state: ConversationState,
      messages: OutMessage[],
    ): Promise<{ conversation: ConversationRow; messages: ConversationMessageRow[] }> {
      return db.transaction(async (tx) => {
        const [conversation] = await tx
          .insert(conversations)
          .values({ userId, flow, status, state })
          .returning();
        const rows = messages.length
          ? await tx
              .insert(conversationMessages)
              .values(messages.map((m) => ({ ...m, conversationId: conversation.id })))
              .returning()
          : [];
        return { conversation, messages: rows };
      });
    },

    async get(userId: string, id: string): Promise<ConversationRow | undefined> {
      return db.query.conversations.findFirst({
        where: and(eq(conversations.id, id), eq(conversations.userId, userId)),
      });
    },

    /** The user's conversations, most recently active first. */
    async list(
      userId: string,
      filter: { flow?: string; status?: ConversationStatus } = {},
    ): Promise<ConversationRow[]> {
      const where: SQL[] = [eq(conversations.userId, userId)];
      if (filter.flow) where.push(eq(conversations.flow, filter.flow));
      if (filter.status) where.push(eq(conversations.status, filter.status));
      return db
        .select()
        .from(conversations)
        .where(and(...where))
        .orderBy(desc(conversations.updatedAt))
        .limit(50);
    },

    /**
     * Saves a turn's result and its messages. Returns undefined if another turn was saved since
     * `version` was read, in which case nothing is written.
     */
    async saveTurn(
      current: ConversationRow,
      status: ConversationStatus,
      state: ConversationState,
      messages: OutMessage[],
    ): Promise<{ conversation: ConversationRow; messages: ConversationMessageRow[] } | undefined> {
      return db.transaction(async (tx) => {
        const [conversation] = await tx
          .update(conversations)
          .set({
            status,
            state,
            version: current.version + 1,
            updatedAt: new Date(),
            completedAt: status === 'completed' ? new Date() : null,
          })
          .where(and(eq(conversations.id, current.id), eq(conversations.version, current.version)))
          .returning();
        if (!conversation) return undefined;
        const rows = messages.length
          ? await tx
              .insert(conversationMessages)
              .values(messages.map((m) => ({ ...m, conversationId: current.id })))
              .returning()
          : [];
        return { conversation, messages: rows };
      });
    },

    async messages(conversationId: string): Promise<ConversationMessageRow[]> {
      return db
        .select()
        .from(conversationMessages)
        .where(eq(conversationMessages.conversationId, conversationId))
        .orderBy(asc(conversationMessages.seq));
    },
  };
}
