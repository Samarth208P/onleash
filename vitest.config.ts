import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['apps/**/*.test.ts', 'packages/**/*.test.ts'],
    environment: 'node',
    // Each database suite migrates a private schema on the same PostgreSQL server.
    ...(process.env.TEST_DATABASE_URL ? { maxWorkers: 3 } : {}),
  },
});
