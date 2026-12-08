import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { loadEnv } from 'vite'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => {
  const target = loadEnv(mode, ".", "SYNCSPACE_GATEWAY_URL").SYNCSPACE_GATEWAY_URL || "https://localhost:8443";
  const secure = !/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(target);
  const gateway = { target, secure, changeOrigin: true };
  return {
    plugins: [react(), tailwindcss()],
    server: {
      proxy: {
        "/api": gateway,
        "/ws": { ...gateway, ws: true },
        "/neko": { ...gateway, ws: true },
      },
    },
    test: {
      environment: "jsdom",
      globals: true,
      setupFiles: ["./src/test/setup.ts"],
      css: false,
    },
  };
});
