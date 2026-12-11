import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { Transcriber } from '../../src/ai/types.js';
import { createChatService } from '../../src/chat/service.js';
import { attachChatSocket, CLOSE_UNAUTHORIZED } from '../../src/chat/socket.js';
import { setupTestApp, signIn } from './helpers.js';

const t = setupTestApp();
const app = t.app;
let server: Server;
let chat: ReturnType<typeof attachChatSocket>;
let url: string;

beforeAll(async () => {
  await t.migrate();
  server = app.listen(0);
  chat = attachChatSocket(server, t.db, { authTimeoutMs: 200, rateLimit: 40 });
  url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/me/chat`;
});
afterAll(async () => {
  await chat.close();
  await new Promise((r) => server.close(r));
  await t.pool.end();
});

let asAisha: { Authorization: string };
let asBello: { Authorization: string };
const open: WebSocket[] = [];
beforeEach(async () => {
  await t.reset();
  asAisha = await signIn(app, 'aisha-token');
  asBello = await signIn(app, 'bello-token');
});
afterEach(() => {
  for (const ws of open.splice(0)) ws.terminate();
});

type Msg = { seq: number; role: string; stepId: string | null; component: { type: string } };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Reply = Record<string, any>;

/** A test client: sends requests and waits for replies or pushed messages. */
async function connect(headers: Record<string, string> = asAisha, waitForReady = true) {
  const ws = new WebSocket(url, { headers });
  open.push(ws);
  const inbox: Reply[] = [];
  const waiters: { match: (m: Reply) => boolean; resolve: (m: Reply) => void }[] = [];
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString()) as Reply;
    const i = waiters.findIndex((w) => w.match(m));
    if (i >= 0) waiters.splice(i, 1)[0].resolve(m);
    else inbox.push(m);
  });
  const closed = new Promise<{ code: number; reason: string }>((resolve) =>
    ws.on('close', (code, reason) => resolve({ code, reason: reason.toString() })),
  );
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.once('error', reject);
  });

  const waitFor = (match: (m: Reply) => boolean, ms = 2000) =>
    new Promise<Reply>((resolve, reject) => {
      const i = inbox.findIndex(match);
      if (i >= 0) return resolve(inbox.splice(i, 1)[0]);
      const timer = setTimeout(() => reject(new Error('timed out waiting for a message')), ms);
      waiters.push({
        match,
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m);
        },
      });
    });

  let n = 0;
  const client = {
    ws,
    closed,
    inbox,
    waitFor,
    send: (message: object) => ws.send(JSON.stringify(message)),
    /** Sends a request and resolves with the reply that has its requestId. */
    request(message: object) {
      const requestId = `r${++n}`;
      ws.send(JSON.stringify({ ...message, requestId }));
      return waitFor((m) => m.requestId === requestId);
    },
    async start(flow = 'onboarding') {
      const reply = await client.request({ type: 'start', flow });
      expect(reply.type, JSON.stringify(reply)).toBe('conversation');
      return reply;
    },
    turn: (conversationId: string, input: object) =>
      client.request({ type: 'turn', conversationId, input }),
    async tap(conversationId: string, value: unknown) {
      const current = await client.request({ type: 'open', conversationId });
      const reply = await client.turn(conversationId, {
        type: 'answer',
        stepId: current.conversation.awaiting.stepId,
        value,
      });
      expect(reply.type, JSON.stringify(reply)).toBe('turn');
      return reply;
    },
  };
  if (waitForReady) await waitFor((m) => m.type === 'ready');
  return client;
}

describe('chat socket: signing in', () => {
  it('signs in from the Authorization header when the socket opens', async () => {
    const me = await request(app).get('/me').set(asAisha);
    const c = await connect(asAisha, false);
    expect(await c.waitFor((m) => m.type === 'ready')).toEqual({
      type: 'ready',
      userId: me.body.id,
    });
  });

  it('signs in with an auth message, for clients that can’t set headers', async () => {
    const c = await connect({}, false);
    c.send({ type: 'auth', token: asAisha.Authorization.slice('Bearer '.length) });
    expect((await c.waitFor((m) => m.type === 'ready')).type).toBe('ready');
    expect((await c.request({ type: 'ping' })).type).toBe('pong');
  });

  it('refuses a bad token in the header before the socket opens', async () => {
    await expect(connect({ Authorization: 'Bearer ghina_nope' })).rejects.toThrow('HTTP 401');
    const token = asAisha.Authorization.slice('Bearer '.length);
    await expect(connect({ Authorization: token })).rejects.toThrow('HTTP 401');
    await expect(connect({ Authorization: `Bearer ${token} i` })).rejects.toThrow('HTTP 401');
  });

  it('closes with 4001 on a bad auth message, a request before auth, or no auth in time', async () => {
    const bad = await connect({}, false);
    bad.send({ type: 'auth', token: 'ghina_nope' });
    expect((await bad.closed).code).toBe(CLOSE_UNAUTHORIZED);

    const early = await connect({}, false);
    const reply = await early.request({ type: 'list' });
    expect(reply).toMatchObject({ type: 'error', status: 401 });
    expect((await early.closed).code).toBe(CLOSE_UNAUTHORIZED);

    const slow = await connect({}, false);
    expect(await slow.closed).toEqual({ code: CLOSE_UNAUTHORIZED, reason: 'Sign in timed out' });
  });

  it('closes with 4001 once the token is revoked by logout', async () => {
    const c = await connect();
    await request(app).post('/auth/logout').set(asAisha);
    expect(await c.request({ type: 'list' })).toMatchObject({ type: 'error', status: 401 });
    expect((await c.closed).code).toBe(CLOSE_UNAUTHORIZED);
  });

  it('only accepts connections on /me/chat', async () => {
    const wrong = new WebSocket(url.replace('/me/chat', '/elsewhere'), { headers: asAisha });
    const status = await new Promise((resolve) =>
      wrong.once('unexpected-response', (_req, res) => resolve(res.statusCode)),
    );
    expect(status).toBe(404);
  });
});

describe('chat socket: onboarding', () => {
  it('runs onboarding end to end and saves the profile', async () => {
    const c = await connect();
    const started = await c.start();
    expect(started.conversation).toMatchObject({
      flow: 'onboarding',
      status: 'active',
      awaiting: { stepId: 'intro', placeholder: 'Ask Ghina anything…' },
      progress: { title: 'Profile setup', current: null },
    });
    expect(started.messages.map((m: Msg) => m.component.type)).toEqual([
      'text',
      'info_card',
      'note',
      'text',
      'quick_replies',
    ]);
    const id = started.conversation.id;

    const country = await c.tap(id, 'start');
    expect(country.conversation.progress.current).toMatchObject({ number: 1, of: 2 });
    expect(country.messages[0]).toMatchObject({
      role: 'user',
      component: { type: 'user_text', text: 'Let’s set up' },
    });

    expect((await c.turn(id, { type: 'text', text: 'United Kingdom' })).type).toBe('turn');
    await c.tap(id, 'NGN');
    const summary = await c.tap(id, ['USD', 'GBP']);
    expect(summary.conversation.awaiting.stepId).toBe('summary');

    const me = await request(app).get('/me').set(asAisha);
    expect(me.body).toMatchObject({
      countryOfResidence: 'GB',
      displayCurrency: 'NGN',
      additionalCurrencies: ['USD', 'GBP'],
    });

    const done = await c.tap(id, 'wealth.add_asset');
    expect(done.conversation).toMatchObject({ status: 'completed', awaiting: null });
    expect(done.conversation.completedAt).not.toBeNull();
    expect(done.handoff).toEqual({ flow: 'wealth.add_asset', available: false });

    expect(await c.turn(id, { type: 'resume' })).toMatchObject({ type: 'error', status: 409 });
  });

  it('returns the whole transcript in order when a conversation is opened again', async () => {
    const c = await connect();
    const { conversation } = await c.start();
    await c.tap(conversation.id, 'start');
    await c.tap(conversation.id, 'GB');

    const later = await connect();
    const reply = await later.request({ type: 'open', conversationId: conversation.id });
    const messages = reply.messages as Msg[];
    expect(messages.map((m) => m.seq)).toEqual(
      [...messages.map((m) => m.seq)].sort((a, b) => a - b),
    );
    expect(messages.filter((m) => m.role === 'user').map((m) => m.component)).toEqual([
      { type: 'user_text', text: 'Let’s set up' },
      { type: 'user_text', text: 'United Kingdom' },
    ]);
    expect(reply.conversation.awaiting.stepId).toBe('display_currency');
  });

  it('pauses, lists paused conversations and resumes where the user stopped', async () => {
    const c = await connect();
    const { conversation } = await c.start();
    await c.tap(conversation.id, 'start');
    const paused = await c.turn(conversation.id, { type: 'pause' });
    expect(paused.conversation.status).toBe('paused');

    const list = await c.request({ type: 'list', flow: 'onboarding', status: 'paused' });
    expect(list.type).toBe('conversations');
    expect(list.conversations.map((x: { id: string }) => x.id)).toEqual([conversation.id]);

    const resumed = await c.turn(conversation.id, { type: 'resume' });
    expect(resumed.conversation).toMatchObject({
      status: 'active',
      awaiting: { stepId: 'country' },
    });
    expect(resumed.messages.map((m: Msg) => m.component.type)).toEqual(['text', 'search_picker']);
  });

  it('pushes each turn to the user’s other devices with the conversation open', async () => {
    const phone = await connect();
    const tablet = await connect();
    const stranger = await connect(asBello);
    const { conversation } = await phone.start();
    await tablet.request({ type: 'open', conversationId: conversation.id });

    await phone.turn(conversation.id, { type: 'answer', stepId: 'intro', value: 'start' });
    const pushed = await tablet.waitFor((m) => m.type === 'turn');
    expect(pushed.requestId).toBeUndefined();
    expect(pushed.conversation.awaiting.stepId).toBe('country');
    expect(pushed.messages[0].component).toEqual({ type: 'user_text', text: 'Let’s set up' });

    expect((await stranger.request({ type: 'ping' })).type).toBe('pong');
    expect(stranger.inbox.filter((m) => m.type === 'turn')).toEqual([]);
  });

  it('refuses a tap for a question that was already answered', async () => {
    const c = await connect();
    const { conversation } = await c.start();
    await c.tap(conversation.id, 'start');
    const again = await c.turn(conversation.id, {
      type: 'answer',
      stepId: 'intro',
      value: 'start',
    });
    expect(again).toMatchObject({
      type: 'error',
      status: 409,
      details: { currentStepId: 'country' },
    });
  });

  it('applies only one of the same tap sent from two devices at once', async () => {
    const phone = await connect();
    const tablet = await connect();
    const { conversation } = await phone.start();
    const tap = { type: 'answer', stepId: 'intro', value: 'start' };
    const [a, b] = await Promise.all([
      phone.turn(conversation.id, tap),
      tablet.turn(conversation.id, tap),
    ]);
    expect([a.type, b.type].sort()).toEqual(['error', 'turn']);
    expect([a, b].find((r) => r.type === 'error')?.status).toBe(409);
    const reply = await phone.request({ type: 'open', conversationId: conversation.id });
    expect(reply.messages.filter((m: Msg) => m.role === 'user')).toHaveLength(1);
  });

  it('answers bad requests with errors and keeps the socket open', async () => {
    const c = await connect();
    const { conversation } = await c.start();
    expect(await c.request({ type: 'start', flow: 'nope' })).toMatchObject({ status: 404 });
    expect(await c.request({ type: 'dance' })).toMatchObject({
      status: 400,
      error: 'Validation failed',
    });
    expect(await c.turn(conversation.id, { type: 'text', text: '   ' })).toMatchObject({
      status: 400,
    });
    expect(
      await c.turn(conversation.id, { type: 'answer', stepId: 'intro', value: 'x' }),
    ).toMatchObject({ status: 400 });
    expect(await c.turn(conversation.id, { type: 'edit', stepId: 'nope' })).toMatchObject({
      status: 400,
    });
    expect(await c.turn('not-a-uuid', { type: 'resume' })).toMatchObject({ status: 404 });

    c.ws.send('not json');
    expect(await c.waitFor((m) => m.type === 'error')).toMatchObject({ status: 400 });
    expect((await c.request({ type: 'ping' })).type).toBe('pong');
  });

  it('keeps each user’s conversations private', async () => {
    const aisha = await connect();
    const bello = await connect(asBello);
    const { conversation } = await aisha.start();
    expect(await bello.request({ type: 'open', conversationId: conversation.id })).toMatchObject({
      status: 404,
    });
    expect(await bello.turn(conversation.id, { type: 'resume' })).toMatchObject({ status: 404 });
    expect((await bello.request({ type: 'list' })).conversations).toEqual([]);
  });

  it('slows down a client that sends too many messages', async () => {
    const c = await connect();
    const replies = await Promise.all(
      Array.from({ length: 45 }, () => c.request({ type: 'ping' })),
    );
    expect(replies.filter((r) => r.status === 429).length).toBeGreaterThan(0);
  });
});

describe('voice notes', () => {
  const audio = Buffer.from('fake ogg bytes').toString('base64');

  it('refuses voice notes over the socket while no transcriber is set up', async () => {
    const c = await connect();
    const { conversation } = await c.start();
    await c.tap(conversation.id, 'start');
    const reply = await c.turn(conversation.id, { type: 'voice', audio, mimeType: 'audio/ogg' });
    expect(reply).toMatchObject({ type: 'error', status: 503 });
  });

  it('rejects input that isn’t audio', async () => {
    const c = await connect();
    const { conversation } = await c.start();
    const reply = await c.turn(conversation.id, { type: 'voice', audio, mimeType: 'text/plain' });
    expect(reply).toMatchObject({ type: 'error', status: 400 });
  });

  async function serviceWith(transcriber: Transcriber, voiceMaxBytes?: number) {
    const userId = (await request(app).get('/me').set(asAisha)).body.id as string;
    const chat = createChatService(t.db, { transcriber, voiceMaxBytes });
    const { conversation } = await chat.start(userId, 'onboarding');
    await chat.turn(userId, conversation.id, { type: 'answer', stepId: 'intro', value: 'start' });
    return { chat, userId, id: conversation.id };
  }

  it('answers with the transcript and marks it as a voice note', async () => {
    const heard: { bytes: number; mimeType: string }[] = [];
    const { chat, userId, id } = await serviceWith({
      transcribe: async (bytes, mimeType) => {
        heard.push({ bytes: bytes.length, mimeType });
        return ' Nigeria ';
      },
    });
    const result = await chat.turn(userId, id, {
      type: 'voice',
      audio,
      mimeType: 'audio/ogg; codecs=opus',
      stepId: 'country',
    });
    expect(heard).toEqual([{ bytes: 14, mimeType: 'audio/ogg; codecs=opus' }]);
    expect(result.messages[0].component).toEqual({
      type: 'user_text',
      text: 'Nigeria',
      voice: true,
    });
    expect(result.conversation.awaiting?.stepId).toBe('display_currency');
  });

  it('turns away voice notes that are too long, silent or fail to transcribe', async () => {
    const big = await serviceWith({ transcribe: async () => 'Nigeria' }, 10);
    await expect(
      big.chat.turn(big.userId, big.id, { type: 'voice', audio, mimeType: 'audio/ogg' }),
    ).rejects.toMatchObject({ status: 413 });

    const silent = await serviceWith({ transcribe: async () => '  ' });
    await expect(
      silent.chat.turn(silent.userId, silent.id, { type: 'voice', audio, mimeType: 'audio/ogg' }),
    ).rejects.toMatchObject({ status: 422 });

    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = await serviceWith({
      transcribe: async () => {
        throw new Error('provider down');
      },
    });
    await expect(
      broken.chat.turn(broken.userId, broken.id, { type: 'voice', audio, mimeType: 'audio/ogg' }),
    ).rejects.toMatchObject({ status: 502 });
    error.mockRestore();
  });
});

describe('profile', () => {
  it('lets PATCH /me set or clear a country typed by the user', async () => {
    const set = await request(app)
      .patch('/me')
      .set(asAisha)
      .send({ countryOfResidence: null, countryOfResidenceOther: 'Somaliland' });
    expect(set.body).toMatchObject({
      countryOfResidence: null,
      countryOfResidenceOther: 'Somaliland',
    });
    const clear = await request(app)
      .patch('/me')
      .set(asAisha)
      .send({ countryOfResidenceOther: null });
    expect(clear.body.countryOfResidenceOther).toBeNull();
  });
});
