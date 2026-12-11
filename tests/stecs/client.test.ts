import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  StecsBackendContractError,
  StecsBackendUnavailableError,
  createStecsBackendClient,
} from '../../src/stecs/client.js';

// A stand-in for stecs-backend's GET /api/utils/authenticate-user.
let reply: { status: number; body: unknown; delayMs?: number };
let seen: { url?: string; headers?: IncomingHttpHeaders };
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  server = createServer((req, res) => {
    seen = { url: req.url, headers: req.headers };
    setTimeout(() => {
      res.writeHead(reply.status, { 'content-type': 'application/json' });
      res.end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body));
    }, reply.delayMs ?? 0);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => {
  seen = {};
});

const ok = (data: object) => ({
  status: 200,
  body: { message: 'Authenticated', data: { status: true, ...data }, code: 200 },
});

describe('stecs-backend client', () => {
  const client = () => createStecsBackendClient({ baseUrl, accessKey: 'svc-key', timeoutMs: 200 });

  it('sends the token and service key and returns the customer', async () => {
    reply = ok({ id: 1042, email: 'aisha@example.com', name: 'Aisha' });
    expect(await client().authenticate('tok-123')).toEqual({
      id: '1042',
      email: 'aisha@example.com',
      name: 'Aisha',
    });
    expect(seen.url).toBe('/api/utils/authenticate-user');
    expect(seen.headers?.authorization).toBe('Bearer tok-123');
    expect(seen.headers?.access).toBe('svc-key');
  });

  it('treats status false as not signed in', async () => {
    reply = {
      status: 200,
      body: { message: 'Unauthenticated', data: { status: false, email: '', name: '' }, code: 200 },
    };
    expect(await client().authenticate('expired')).toBeNull();
  });

  it('treats 401 from Sanctum as not signed in', async () => {
    reply = { status: 401, body: { message: 'Unauthenticated.' } };
    expect(await client().authenticate('forged')).toBeNull();
  });

  it('refuses a reply without the customer id', async () => {
    reply = ok({ email: 'aisha@example.com', name: 'Aisha' });
    await expect(client().authenticate('tok')).rejects.toBeInstanceOf(StecsBackendContractError);
  });

  it('reports stecs-backend errors and timeouts as unavailable', async () => {
    reply = { status: 500, body: { error: 'boom' } };
    await expect(client().authenticate('tok')).rejects.toBeInstanceOf(StecsBackendUnavailableError);

    reply = { ...ok({ id: 1 }), delayMs: 1000 };
    await expect(client().authenticate('tok')).rejects.toBeInstanceOf(StecsBackendUnavailableError);
  });

  it('reports an unreachable host as unavailable, with the reason', async () => {
    // A port that was just free, so nothing is listening on it.
    const probe = createServer();
    await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r));
    const port = (probe.address() as AddressInfo).port;
    await new Promise<void>((r) => probe.close(() => r()));

    const offline = createStecsBackendClient({
      baseUrl: `http://127.0.0.1:${port}`,
      timeoutMs: 500,
    });
    const err = await offline.authenticate('tok').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(StecsBackendUnavailableError);
    expect((err as Error).message).toBe(
      `Could not reach stecs-backend at http://127.0.0.1:${port}/api/utils/authenticate-user: ECONNREFUSED`,
    );
  });
});
