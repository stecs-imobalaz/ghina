export const config = {
  env: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://ghina:ghina@localhost:5433/ghina',
  stecsBackend: {
    /** e.g. https://api.stecs.example. Ghina calls <baseUrl>/api/utils/authenticate-user. */
    baseUrl: process.env.STECS_BACKEND_BASE_URL ?? '',
    /** Service key sent in the Access header. */
    accessKey: process.env.STECS_BACKEND_ACCESS_KEY || undefined,
    timeoutMs: Number(process.env.STECS_BACKEND_TIMEOUT_MS ?? 5000),
  },
  /** How long a Ghina token from POST /auth/token lasts. */
  tokenTtlMs: Number(process.env.GHINA_TOKEN_TTL_SECONDS ?? 3600) * 1000,
  /** Key for /admin routes, such as recording market prices. Unset switches them off. */
  adminKey: process.env.GHINA_ADMIN_KEY || undefined,
  ai: {
    /** Claude reads chat replies our parser can't. Unset switches the AI fallback off. */
    anthropicApiKey: process.env.ANTHROPIC_API_KEY || undefined,
    model: process.env.GHINA_AI_MODEL || 'claude-haiku-5-5',
    timeoutMs: Number(process.env.GHINA_AI_TIMEOUT_MS ?? 8000),
  },
  /** Largest voice note accepted in the chat, in bytes. */
  voiceMaxBytes: Number(process.env.GHINA_VOICE_MAX_BYTES ?? 2 * 1024 * 1024),
};
