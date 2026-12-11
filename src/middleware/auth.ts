import type { Request, RequestHandler, Response } from 'express';
import { HttpError } from '../http-error.js';
import type { SessionRepository } from '../repositories/sessions.js';

/** The token from an `Authorization: Bearer <token>` header, if there is one. */
export function bearerToken(req: Request): string | undefined {
  return /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
}

/** Accepts a request only with a valid, unexpired Ghina token from POST /auth/token. */
export function requireGhinaToken(sessions: SessionRepository): RequestHandler {
  return async (req, res, next) => {
    const token = bearerToken(req);
    if (!token) {
      throw new HttpError(401, 'Send your Ghina token as Authorization: Bearer <token>');
    }
    const userId = await sessions.userIdFor(token);
    if (!userId) {
      throw new HttpError(
        401,
        'Your Ghina token is invalid or has expired. Get a new one from /auth/token.',
      );
    }
    res.locals.userId = userId;
    res.locals.token = token;
    next();
  };
}

/** The Ghina user id of the signed-in customer. Only valid behind requireGhinaToken. */
export function currentUserId(res: Response): string {
  return res.locals.userId as string;
}
