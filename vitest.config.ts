import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Makes TEST_DATABASE_URL from .env available to the tests.
    env: loadEnv('test', process.cwd(), ''),
    // The API test files share one database and empty it between tests.
    fileParallelism: false,
  },
});
