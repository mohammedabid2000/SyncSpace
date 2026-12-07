import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Tokens are verified by a fake auth service started in the suite (test/fake-services.ts).
    env: { NODE_ENV: 'test' },
  },
});
