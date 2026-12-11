import { z } from 'zod';

/** The Stecs customer a bearer token belongs to. */
export interface StecsCustomer {
  /** The customer's id in stecs-backend. */
  id: string;
  email: string | null;
  name: string | null;
}

export interface StecsAuthClient {
  /** Returns the customer the token belongs to, or null if Stecs does not accept the token. */
  authenticate(token: string): Promise<StecsCustomer | null>;
}

/** stecs-backend could not be reached or answered with an error, so the token was not checked. */
export class StecsBackendUnavailableError extends Error {}

/** stecs-backend answered, but not in the shape Ghina expects. A deployment problem, not the user's. */
export class StecsBackendContractError extends Error {}

export const AUTHENTICATE_USER_PATH = '/api/utils/authenticate-user';

// UtilsController::authenticateUser returns 200 with { message, data: { status, email, name }, code }.
// Ghina also needs data.id, the customer's id, to link its records to the customer.
const responseSchema = z.object({
  data: z.object({
    status: z.boolean(),
    id: z.union([z.number().int(), z.string().min(1)]).optional(),
    email: z.string().nullish(),
    name: z.string().nullish(),
  }),
});

export interface StecsBackendClientOptions {
  baseUrl: string;
  /** Service key sent in the Access header, as stecs-peers does. */
  accessKey?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export function createStecsBackendClient(options: StecsBackendClientOptions): StecsAuthClient {
  const url = options.baseUrl.replace(/\/+$/, '') + AUTHENTICATE_USER_PATH;
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 5000;

  return {
    async authenticate(token) {
      let res: Response;
      try {
        res = await doFetch(url, {
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${token}`,
            'User-Agent': 'ghina-service',
            ...(options.accessKey ? { Access: options.accessKey } : {}),
          },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        throw new StecsBackendUnavailableError(
          `Could not reach stecs-backend at ${url}: ${reason(err)}`,
        );
      }

      if (res.status === 401) return null;
      if (res.status === 403) {
        // Also what CustomerMiddleware returns when it rejects the caller's User-Agent,
        // so a 403 on every request points at stecs-backend's route setup, not the users.
        console.warn(
          `stecs-backend at ${url} refused authenticate-user with 403: check STECS_BACKEND_ACCESS_KEY ` +
            'is one of its INTERNAL_SERVICE_KEYS',
        );
        return null;
      }
      if (!res.ok) {
        throw new StecsBackendUnavailableError(`stecs-backend at ${url} answered ${res.status}`);
      }

      const parsed = responseSchema.safeParse(await res.json().catch(() => undefined));
      if (!parsed.success) {
        throw new StecsBackendContractError(
          'Unexpected response from stecs-backend authenticate-user',
        );
      }
      const { status, id, email, name } = parsed.data.data;
      if (!status) return null;
      if (id === undefined) {
        throw new StecsBackendContractError(
          'stecs-backend authenticate-user did not return the customer id (data.id)',
        );
      }
      return { id: String(id), email: email ?? null, name: name ?? null };
    },
  };
}

/** fetch() reports every network problem as "fetch failed"; the real reason is in err.cause. */
function reason(err: unknown): string {
  if (err instanceof Error && err.name === 'TimeoutError') return 'timed out';
  const cause =
    err instanceof Error
      ? (err.cause as { code?: string; message?: string } | undefined)
      : undefined;
  return cause?.code ?? cause?.message ?? String(err);
}
