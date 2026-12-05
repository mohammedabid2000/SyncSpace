import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // The e2e suite authenticates with x-mock-* headers instead of real tokens.
    env: { AUTH_MOCK: 'true', NODE_ENV: 'test' },
  },
});
