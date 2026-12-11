import { createClaudeResolver } from './ai/claude.js';
import { createApp } from './app.js';
import { attachChatSocket } from './chat/socket.js';
import { config } from './config.js';
import { createDb } from './db/client.js';
import { createStecsBackendClient } from './stecs/client.js';

if (!config.stecsBackend.baseUrl) {
  console.error('STECS_BACKEND_BASE_URL is not set. Ghina needs it to check users’ Stecs tokens.');
  process.exit(1);
}

const { db, pool } = createDb(config.databaseUrl);
const app = createApp({
  db,
  stecs: createStecsBackendClient(config.stecsBackend),
  tokenTtlMs: config.tokenTtlMs,
  adminKey: config.adminKey,
});

const server = app.listen(config.port, () => {
  console.log(`Server listening on http://localhost:${config.port} (${config.env})`);
});
const ai = config.ai.anthropicApiKey
  ? createClaudeResolver({
      apiKey: config.ai.anthropicApiKey,
      model: config.ai.model,
      timeoutMs: config.ai.timeoutMs,
    })
  : undefined;
if (!ai) console.warn('ANTHROPIC_API_KEY is not set: the chat runs without its AI fallback.');
// TODO: a speech-to-text provider for voice notes (the Claude API takes no audio input).
const chatSocket = attachChatSocket(server, db, { ai, voiceMaxBytes: config.voiceMaxBytes });

function shutdown(signal: string) {
  console.log(`${signal} received, shutting down`);
  void chatSocket.close();
  server.close(() => {
    void pool.end().then(() => process.exit(0));
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
