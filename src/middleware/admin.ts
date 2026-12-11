import { timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { HttpError } from '../http-error.js';

/**
 * Lets a request through only with the admin key in the X-Admin-Key header. With no admin key
 * configured, admin routes are switched off.
 */
export function requireAdminKey(adminKey: string | undefined): RequestHandler {
  const expected = adminKey ? Buffer.from(adminKey) : undefined;
  return (req, _res, next) => {
    const sent = req.header('X-Admin-Key');
    const ok =
      expected !== undefined &&
      typeof sent === 'string' &&
      sent.length === expected.length &&
      timingSafeEqual(Buffer.from(sent), expected);
    if (!ok) throw new HttpError(403, 'Admin key required');
    next();
  };
}
