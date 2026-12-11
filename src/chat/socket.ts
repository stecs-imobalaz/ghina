import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { z, ZodError } from 'zod';
import type { Database } from '../db/client.js';
import { HttpError } from '../http-error.js';
import { createSessionRepository } from '../repositories/sessions.js';
import type { AnswerResolver, Transcriber } from '../ai/types.js';
import {
  conversationFilterSchema,
  createChatService,
  turnInputSchema,
  type ChatService,
} from './service.js';

/**
 * The chat over a WebSocket at /me/chat. One socket carries every conversation of the signed-in
 * user. The client sends requests with a `requestId`; each gets exactly one reply with the same
 * `requestId` (a result or an `error`). Turns are also pushed, without a `requestId`, to the
 * user's other open sockets that have the conversation open, so a second device stays in step.
 *
 * Protocol reference: docs/API.md, "Chat (WebSocket)".
 */

export const CHAT_PATH = '/me/chat';

/** Close codes: 4001 = sign in again (no, bad or expired token). */
export const CLOSE_UNAUTHORIZED = 4001;

const requestId = z.string().min(1).max(100);

export const clientMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('auth'), token: z.string().min(1).max(500) }),
  z.object({ type: z.literal('start'), requestId, flow: z.string().min(1).max(100) }),
  z.object({ type: z.literal('open'), requestId, conversationId: z.string().min(1).max(100) }),
  z.object({ type: z.literal('list'), requestId, ...conversationFilterSchema.shape }),
  z.object({
    type: z.literal('turn'),
    requestId,
    conversationId: z.string().min(1).max(100),
    input: turnInputSchema,
  }),
  z.object({ type: z.literal('ping'), requestId: requestId.optional() }),
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;

export interface ChatSocketOptions {
  /** How long a socket opened without an Authorization header may wait for `auth`. */
  authTimeoutMs?: number;
  /** Largest message accepted, in bytes. */
  maxPayloadBytes?: number;
  /** How often to ping clients and drop those that don't answer. */
  heartbeatMs?: number;
  /** At most this many messages per client in `rateWindowMs`. */
  rateLimit?: number;
  rateWindowMs?: number;
  /** Reads replies our own parser can't. */
  ai?: AnswerResolver;
  /** Turns voice notes into text. */
  transcriber?: Transcriber;
  /** Largest voice note accepted, in bytes. */
  voiceMaxBytes?: number;
}

interface Client {
  socket: WebSocket;
  token?: string;
  userId?: string;
  /** Conversations this client started or opened; it receives other devices' turns for them. */
  open: Set<string>;
  /** Messages are handled one at a time, in order. */
  queue: Promise<void>;
  alive: boolean;
  recent: number[];
}

const bearer = (req: IncomingMessage) =>
  /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1];

function rejectUpgrade(socket: Duplex, status: number, reason: string) {
  socket.write(
    `HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Type: text/plain\r\n\r\n${reason}`,
  );
  socket.destroy();
}

/** Turns an error into the `error` message the client gets. */
function errorMessage(err: unknown, id?: string) {
  if (err instanceof ZodError) {
    return {
      type: 'error',
      requestId: id,
      status: 400,
      error: 'Validation failed',
      issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    };
  }
  if (err instanceof HttpError) {
    return {
      type: 'error',
      requestId: id,
      status: err.status,
      error: err.message,
      ...(err.details ? { details: err.details } : {}),
    };
  }
  console.error(err);
  return { type: 'error', requestId: id, status: 500, error: 'Internal server error' };
}

export function attachChatSocket(server: Server, db: Database, options: ChatSocketOptions = {}) {
  const {
    authTimeoutMs = 10_000,
    // Room for a base64 voice note (4/3 of its size) plus the message around it.
    maxPayloadBytes = 3 * 1024 * 1024,
    heartbeatMs = 30_000,
    rateLimit = 30,
    rateWindowMs = 10_000,
  } = options;
  const sessions = createSessionRepository(db);
  const chat: ChatService = createChatService(db, {
    ai: options.ai,
    transcriber: options.transcriber,
    voiceMaxBytes: options.voiceMaxBytes,
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: maxPayloadBytes });
  const clients = new Map<WebSocket, Client>();
  const clientsByUser = new Map<string, Set<Client>>();

  const send = (client: Client, message: object) => {
    if (client.socket.readyState === WebSocket.OPEN) client.socket.send(JSON.stringify(message));
  };

  function signIn(client: Client, token: string, userId: string) {
    client.token = token;
    client.userId = userId;
    let set = clientsByUser.get(userId);
    if (!set) clientsByUser.set(userId, (set = new Set()));
    set.add(client);
    send(client, { type: 'ready', userId });
  }

  function forget(client: Client) {
    if (!client.userId) return;
    const set = clientsByUser.get(client.userId);
    set?.delete(client);
    if (set?.size === 0) clientsByUser.delete(client.userId);
  }

  /** Sends a turn to the user's other sockets that have this conversation open. */
  function shareTurn(from: Client, conversationId: string, result: object) {
    for (const other of clientsByUser.get(from.userId!) ?? []) {
      if (other !== from && other.open.has(conversationId))
        send(other, { type: 'turn', ...result });
    }
  }

  function overLimit(client: Client): boolean {
    const now = Date.now();
    client.recent = client.recent.filter((t) => now - t < rateWindowMs);
    client.recent.push(now);
    return client.recent.length > rateLimit;
  }

  async function handle(client: Client, raw: RawData) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.toString());
    } catch {
      send(client, { type: 'error', status: 400, error: 'Send JSON messages' });
      return;
    }
    const id =
      typeof (parsed as { requestId?: unknown })?.requestId === 'string'
        ? (parsed as { requestId: string }).requestId
        : undefined;
    try {
      if (overLimit(client)) throw new HttpError(429, 'Too many messages. Slow down a little.');
      const message = clientMessageSchema.parse(parsed);

      if (message.type === 'auth') {
        if (client.userId) throw new HttpError(400, 'Already signed in');
        const userId = await sessions.userIdFor(message.token);
        if (!userId) {
          send(client, {
            type: 'error',
            status: 401,
            error: 'Your Ghina token is invalid or has expired',
          });
          client.socket.close(CLOSE_UNAUTHORIZED, 'Invalid token');
          return;
        }
        signIn(client, message.token, userId);
        return;
      }
      if (!client.userId) {
        send(client, errorMessage(new HttpError(401, 'Send { "type": "auth" } first'), id));
        client.socket.close(CLOSE_UNAUTHORIZED, 'Not signed in');
        return;
      }
      // Tokens expire and can be revoked by /auth/logout, so check on every request.
      if (!(await sessions.userIdFor(client.token!))) {
        send(client, errorMessage(new HttpError(401, 'Your Ghina token has expired'), id));
        client.socket.close(CLOSE_UNAUTHORIZED, 'Token expired');
        return;
      }
      const userId = client.userId;

      switch (message.type) {
        case 'ping':
          send(client, { type: 'pong', requestId: message.requestId });
          return;
        case 'start': {
          const result = await chat.start(userId, message.flow);
          client.open.add(result.conversation.id);
          send(client, { type: 'conversation', requestId: message.requestId, ...result });
          return;
        }
        case 'open': {
          const result = await chat.open(userId, message.conversationId);
          client.open.add(result.conversation.id);
          send(client, { type: 'conversation', requestId: message.requestId, ...result });
          return;
        }
        case 'list': {
          const { flow, status } = message;
          const conversations = await chat.list(userId, { flow, status });
          send(client, { type: 'conversations', requestId: message.requestId, conversations });
          return;
        }
        case 'turn': {
          const result = await chat.turn(userId, message.conversationId, message.input);
          client.open.add(result.conversation.id);
          send(client, { type: 'turn', requestId: message.requestId, ...result });
          shareTurn(client, result.conversation.id, result);
          return;
        }
      }
    } catch (err) {
      send(client, errorMessage(err, id));
    }
  }

  wss.on(
    'connection',
    (socket: WebSocket, token: string | undefined, userId: string | undefined) => {
      const client: Client = {
        socket,
        open: new Set(),
        queue: Promise.resolve(),
        alive: true,
        recent: [],
      };
      clients.set(socket, client);
      if (token && userId) {
        signIn(client, token, userId);
      } else {
        const timer = setTimeout(() => {
          if (!client.userId) client.socket.close(CLOSE_UNAUTHORIZED, 'Sign in timed out');
        }, authTimeoutMs);
        socket.once('close', () => clearTimeout(timer));
      }
      socket.on('pong', () => (client.alive = true));
      socket.on('message', (raw) => {
        client.queue = client.queue.then(() => handle(client, raw));
      });
      socket.on('close', () => {
        clients.delete(socket);
        forget(client);
      });
      socket.on('error', () => socket.terminate());
    },
  );

  async function onUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (path !== CHAT_PATH) return rejectUpgrade(socket, 404, 'Not Found');
    const token = bearer(req);
    // A header that isn't "Bearer <token>" is a mistake, not a request to sign in by message.
    if (!token && req.headers.authorization !== undefined) {
      return rejectUpgrade(socket, 401, 'Unauthorized: use Authorization: Bearer <Ghina token>');
    }
    let userId: string | undefined;
    if (token) {
      try {
        userId = await sessions.userIdFor(token);
      } catch (err) {
        console.error(err);
        return rejectUpgrade(socket, 503, 'Service Unavailable');
      }
      if (!userId) return rejectUpgrade(socket, 401, 'Unauthorized');
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, token, userId));
  }

  const onUpgradeListener = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    void onUpgrade(req, socket, head);
  };
  server.on('upgrade', onUpgradeListener);

  const heartbeat = setInterval(() => {
    for (const client of clients.values()) {
      if (!client.alive) {
        client.socket.terminate();
        continue;
      }
      client.alive = false;
      client.socket.ping();
    }
  }, heartbeatMs);
  heartbeat.unref();

  return {
    wss,
    /** Closes every socket and stops accepting new ones. */
    close: () =>
      new Promise<void>((resolve) => {
        clearInterval(heartbeat);
        server.off('upgrade', onUpgradeListener);
        for (const ws of wss.clients) ws.close(1001, 'Server shutting down');
        wss.close(() => resolve());
      }),
  };
}
