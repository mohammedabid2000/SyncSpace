import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Signs requests in with fake tokens from test/mock-auth.ts instead of
    // calling the auth service. The app itself has no mock login.
    setupFiles: ['./test/mock-auth.ts'],
    env: { NODE_ENV: 'test' },
  },
});
