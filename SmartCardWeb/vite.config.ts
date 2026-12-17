import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Dev server proxies the API to a backend on this machine; in Docker nginx does the same.
export default defineConfig({
  plugins: [react()],
  // nginx's CSP (default-src 'self') blocks data: URLs, so small fonts must ship as files, not be inlined.
  build: { assetsInlineLimit: 0 },
  server: {
    port: 5173,
    // Host is kept (no changeOrigin): the backend checks that Origin matches Host.
    proxy: { "/api": { target: "http://127.0.0.1:3456" } },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
  },
});
