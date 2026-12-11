import { Router } from 'express';
import { z } from 'zod';
import type { Database } from '../db/client.js';
import { HttpError } from '../http-error.js';
import { requireGhinaToken } from '../middleware/auth.js';
import { createSessionRepository } from '../repositories/sessions.js';
import { createUserRepository } from '../repositories/users.js';
import {
  StecsBackendContractError,
  StecsBackendUnavailableError,
  type StecsAuthClient,
} from '../stecs/client.js';

const exchangeSchema = z.object({ stecsToken: z.string().trim().min(1) });

export function authRouter(db: Database, stecs: StecsAuthClient, tokenTtlMs: number): Router {
  const users = createUserRepository(db);
  const sessions = createSessionRepository(db);
  const router = Router();

  /**
   * Exchanges a Stecs customer token for a Ghina token. The Stecs token is checked with
   * stecs-backend, and the Ghina user for that customer is created or updated from the reply.
   */
  router.post('/token', async (req, res) => {
    const { stecsToken } = exchangeSchema.parse(req.body ?? {});

    let customer;
    try {
      customer = await stecs.authenticate(stecsToken);
    } catch (err) {
      if (err instanceof StecsBackendUnavailableError) {
        console.error(err.message);
        throw new HttpError(503, 'Could not check your Stecs session. Try again shortly.');
      }
      if (err instanceof StecsBackendContractError) {
        console.error(err.message);
        throw new HttpError(502, 'Could not check your Stecs session.');
      }
      throw err;
    }
    if (!customer) {
      throw new HttpError(
        401,
        'Your Stecs session is invalid or has ended. Sign in to Stecs again.',
      );
    }

    const user = await users.upsertFromStecs(customer);
    const { token, expiresAt } = await sessions.issue(user.id, tokenTtlMs);
    res.status(201).json({
      accessToken: token,
      tokenType: 'Bearer',
      expiresAt: expiresAt.toISOString(),
      user,
    });
  });

  /** Ends the Ghina session for the token sent. */
  router.post('/logout', requireGhinaToken(sessions), async (_req, res) => {
    await sessions.revoke(res.locals.token as string);
    res.status(204).end();
  });

  return router;
}
