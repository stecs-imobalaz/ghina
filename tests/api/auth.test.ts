import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { authSessions, users } from '../../src/db/schema.js';
import { AISHA, fakeStecs, setupTestApp, signIn } from './helpers.js';

const t = setupTestApp();
beforeAll(t.migrate);
beforeEach(async () => {
  await t.reset();
  t.stecs.calls = 0;
  t.stecs.down = false;
  t.stecs.customers['aisha-token'] = AISHA;
});
afterAll(() => t.pool.end());

const exchange = (stecsToken: unknown) => request(t.app).post('/auth/token').send({ stecsToken });

describe('POST /auth/token', () => {
  it('exchanges a Stecs token for a Ghina token and creates the user', async () => {
    const res = await exchange('aisha-token');
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      tokenType: 'Bearer',
      user: { stecsCustomerId: '1042', email: 'aisha@example.com', name: 'Aisha' },
    });
    expect(res.body.accessToken).toMatch(/^ghina_[\w-]{40,}$/);
    const expiresIn = Date.parse(res.body.expiresAt) - Date.now();
    expect(expiresIn).toBeGreaterThan(3_500_000);
    expect(expiresIn).toBeLessThanOrEqual(3_600_000);
    expect(t.stecs.calls).toBe(1);
  });

  it('stores only a hash of the token', async () => {
    const { body } = await exchange('aisha-token');
    const [row] = await t.db.select().from(authSessions);
    expect(row.tokenHash).not.toContain(body.accessToken);
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('reuses the same user on later exchanges and refreshes their details', async () => {
    const first = await exchange('aisha-token');
    t.stecs.customers['new-token'] = { ...AISHA, email: 'aisha@new.example' };
    const second = await exchange('new-token');
    expect(second.body.user.id).toBe(first.body.user.id);
    expect(second.body.user.email).toBe('aisha@new.example');
    expect(second.body.accessToken).not.toBe(first.body.accessToken);
    expect(await t.db.select().from(users)).toHaveLength(1);
  });

  it('rejects Stecs tokens stecs-backend does not accept', async () => {
    const res = await exchange('forged');
    expect(res.status).toBe(401);
    expect(await t.db.select().from(users)).toHaveLength(0);
  });

  it('requires a stecsToken', async () => {
    expect((await exchange('')).status).toBe(400);
    expect((await request(t.app).post('/auth/token').send({})).status).toBe(400);
    expect(t.stecs.calls).toBe(0);
  });

  it('answers 503 when stecs-backend cannot be reached', async () => {
    t.stecs.down = true;
    expect((await exchange('aisha-token')).status).toBe(503);
  });
});

describe('Ghina token on /me', () => {
  it('lets the signed-in user in without asking stecs-backend again', async () => {
    const auth = await signIn(t.app, 'aisha-token');
    const res = await request(t.app).get('/me').set(auth);
    expect(res.status).toBe(200);
    expect(res.body.stecsCustomerId).toBe('1042');
    await request(t.app).get('/me/assets').set(auth);
    expect(t.stecs.calls).toBe(1);
  });

  it('rejects requests without a token, with a Stecs token, or with an unknown token', async () => {
    expect((await request(t.app).get('/me')).status).toBe(401);
    expect(
      (await request(t.app).get('/me').set({ Authorization: 'Bearer aisha-token' })).status,
    ).toBe(401);
    expect(
      (await request(t.app).get('/me').set({ Authorization: 'Bearer ghina_nope' })).status,
    ).toBe(401);
  });

  it('rejects expired tokens', async () => {
    const app = createApp({ db: t.db, stecs: t.stecs, tokenTtlMs: 1 });
    const auth = await signIn(app, 'aisha-token');
    await new Promise((r) => setTimeout(r, 10));
    const res = await request(app).get('/me').set(auth);
    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/expired/);
  });

  it('ends the session on logout', async () => {
    const auth = await signIn(t.app, 'aisha-token');
    expect((await request(t.app).post('/auth/logout').set(auth)).status).toBe(204);
    expect((await request(t.app).get('/me').set(auth)).status).toBe(401);
  });

  it('keeps other sessions of the same user working after one logs out', async () => {
    const phone = await signIn(t.app, 'aisha-token');
    const tablet = await signIn(t.app, 'aisha-token');
    await request(t.app).post('/auth/logout').set(phone);
    expect((await request(t.app).get('/me').set(tablet)).status).toBe(200);
  });

  it('lets a user update their profile', async () => {
    const auth = await signIn(t.app, 'aisha-token');
    const res = await request(t.app)
      .patch('/me')
      .set(auth)
      .send({ countryOfResidence: 'GB', additionalCurrencies: ['USD', 'GBP'] });
    expect(res.body).toMatchObject({
      countryOfResidence: 'GB',
      additionalCurrencies: ['USD', 'GBP'],
    });
    const [row] = await t.db.select().from(users).where(eq(users.stecsCustomerId, '1042'));
    expect(row.countryOfResidence).toBe('GB');
  });

  it('keeps public routes open', async () => {
    const app = createApp({ db: t.db, stecs: fakeStecs() });
    expect((await request(app).get('/health')).status).toBe(200);
  });
});
