import { z } from 'zod';
import type { AnswerResolver, Transcriber } from '../ai/types.js';
import type { Database } from '../db/client.js';
import type { ConversationMessageRow, ConversationRow, UserRow } from '../db/schema.js';
import { HttpError, notFound } from '../http-error.js';
import { createConversationRepository } from '../repositories/conversations.js';
import { createUserRepository } from '../repositories/users.js';
import {
  playTurn,
  progressOf,
  startFlow,
  type ConversationStatus,
  type TurnInput,
} from './engine.js';
import type { Flow, FlowContext } from './flow.js';
import { FLOWS } from './flows/index.js';

/**
 * The chat's operations, independent of how they arrive (today: the WebSocket in socket.ts).
 * Every method is scoped to one user and throws HttpError for problems the user can fix.
 */

export const turnInputSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('answer'), stepId: z.string().min(1), value: z.unknown() }),
  z.object({
    type: z.literal('text'),
    text: z.string().trim().min(1).max(2000),
    stepId: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal('voice'),
    /** The recording, base64-encoded. */
    audio: z.string().min(1).max(4_000_000),
    mimeType: z.string().regex(/^audio\/[\w.+-]+(;.*)?$/, 'Expected an audio/* type'),
    stepId: z.string().min(1).optional(),
  }),
  z.object({ type: z.literal('edit'), stepId: z.string().min(1) }),
  z.object({ type: z.literal('goto'), partId: z.string().min(1) }),
  z.object({ type: z.literal('pause') }),
  z.object({ type: z.literal('resume') }),
]);

export const conversationFilterSchema = z.object({
  flow: z.string().min(1).optional(),
  status: z.enum(['active', 'paused', 'completed']).optional(),
});

export const messageView = (m: ConversationMessageRow) => ({
  seq: m.seq,
  role: m.role,
  stepId: m.stepId,
  component: m.component,
  createdAt: m.createdAt,
});

export type MessageView = ReturnType<typeof messageView>;
/** A turn as the client sends it: an engine turn, or a voice note we transcribe first. */
export type ChatTurnInput = z.infer<typeof turnInputSchema>;

export interface ChatServiceOptions {
  /** Reads replies our own parser can't. */
  ai?: AnswerResolver;
  /** Turns voice notes into text. Without it, voice notes are refused with 503. */
  transcriber?: Transcriber;
  /** Largest voice note accepted, in bytes (after base64 decoding). */
  voiceMaxBytes?: number;
}
export type ConversationView = ReturnType<ChatService['view']>;
export type ChatService = ReturnType<typeof createChatService>;

export function createChatService(db: Database, options: ChatServiceOptions = {}) {
  const { ai, transcriber, voiceMaxBytes = 2 * 1024 * 1024 } = options;
  const conversations = createConversationRepository(db);
  const users = createUserRepository(db);
  const services = { users, ai };

  /** The voice note as text. The audio itself is not kept. */
  async function transcribe(audio: string, mimeType: string): Promise<string> {
    if (!transcriber)
      throw new HttpError(503, 'Voice notes aren’t available yet. Please type your answer.');
    const bytes = Buffer.from(audio, 'base64');
    if (bytes.length === 0) throw new HttpError(400, 'The voice note is empty');
    if (bytes.length > voiceMaxBytes) {
      throw new HttpError(
        413,
        'That voice note is too long. Please keep it short, or type your answer.',
      );
    }
    let text: string;
    try {
      text = (await transcriber.transcribe(bytes, mimeType)).trim();
    } catch (err) {
      console.error('Transcription failed:', err instanceof Error ? err.message : err);
      throw new HttpError(
        502,
        'I couldn’t process that voice note. Please try again, or type your answer.',
      );
    }
    if (!text) {
      throw new HttpError(
        422,
        'I couldn’t hear anything in that voice note. Please try again, or type your answer.',
      );
    }
    return text.slice(0, 2000);
  }
  const uuid = z.uuid();

  function flowOf(id: string): Flow {
    const flow = FLOWS.get(id);
    if (!flow) throw new HttpError(404, `There is no flow called ${id}`);
    return flow;
  }

  async function currentUser(userId: string): Promise<UserRow> {
    const user = await users.get(userId);
    if (!user) throw notFound('User');
    return user;
  }

  async function load(userId: string, id: string): Promise<ConversationRow> {
    if (!uuid.safeParse(id).success) throw notFound('Conversation');
    const row = await conversations.get(userId, id);
    if (!row) throw notFound('Conversation');
    return row;
  }

  const contextFor = (user: UserRow, row: Pick<ConversationRow, 'state'>): FlowContext => ({
    user,
    answers: row.state.answers,
    scratch: row.state.scratch,
    services,
  });

  const service = {
    view(row: ConversationRow, user: UserRow) {
      const flow = flowOf(row.flow);
      const step = row.state.stepId ? flow.steps.find((s) => s.id === row.state.stepId) : undefined;
      return {
        id: row.id,
        flow: row.flow,
        status: row.status,
        /** The step waiting for an answer and the free-text placeholder; null once finished. */
        awaiting: step
          ? { stepId: step.id, placeholder: step.placeholder ?? 'Type your answer…' }
          : null,
        progress: progressOf(flow, row.state, contextFor(user, row)),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        completedAt: row.completedAt,
      };
    },

    /** Starts a flow and returns its first messages. */
    async start(userId: string, flowId: string) {
      const flow = flowOf(flowId);
      const ctx: FlowContext = {
        user: await currentUser(userId),
        answers: {},
        scratch: {},
        services,
      };
      const result = await startFlow(flow, ctx);
      const saved = await conversations.create(
        userId,
        flow.id,
        result.status,
        result.state,
        result.messages,
      );
      return {
        conversation: service.view(saved.conversation, ctx.user),
        messages: saved.messages.map(messageView),
      };
    },

    /** A conversation with its whole transcript. */
    async open(userId: string, conversationId: string) {
      const row = await load(userId, conversationId);
      const user = await currentUser(userId);
      const messages = await conversations.messages(row.id);
      return { conversation: service.view(row, user), messages: messages.map(messageView) };
    },

    /** The user's conversations, most recently active first. */
    async list(userId: string, filter: { flow?: string; status?: ConversationStatus } = {}) {
      const rows = await conversations.list(userId, filter);
      const user = await currentUser(userId);
      return rows.filter((r) => FLOWS.has(r.flow)).map((r) => service.view(r, user));
    },

    /** Plays one turn and saves it. Returns only the new messages. */
    async turn(userId: string, conversationId: string, sent: ChatTurnInput) {
      const row = await load(userId, conversationId);
      const input: TurnInput =
        sent.type === 'voice'
          ? {
              type: 'text',
              text: await transcribe(sent.audio, sent.mimeType),
              voice: true,
              ...(sent.stepId ? { stepId: sent.stepId } : {}),
            }
          : sent;
      const flow = flowOf(row.flow);
      const ctx = contextFor(await currentUser(userId), row);
      const result = await playTurn(flow, row.state, row.status, input, ctx);
      const saved = await conversations.saveTurn(row, result.status, result.state, result.messages);
      if (!saved) {
        throw new HttpError(
          409,
          'Another answer was saved at the same time. Open the conversation again.',
        );
      }
      return {
        conversation: service.view(saved.conversation, ctx.user),
        messages: saved.messages.map(messageView),
        ...(result.handoff
          ? { handoff: { ...result.handoff, available: FLOWS.has(result.handoff.flow) } }
          : {}),
      };
    },
  };
  return service;
}
