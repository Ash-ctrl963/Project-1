import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    environment: "node",
    globals: false,
    globalSetup: ["./tests/global-setup.ts"],
    setupFiles: ["./tests/setup.ts"],
    testTimeout: 15_000,
    hookTimeout: 15_000,
    // Integration tests share one real Postgres test database; running them
    // concurrently would race on TRUNCATE/insert ordering between files.
    fileParallelism: false,
    // Load dependencies through Node's own resolver (as the Next server does)
    // rather than vite's module graph, so drizzle/pg behave exactly as in
    // production. Newer vitest inlines some ESM deps by default, which
    // changed pg error shape / array parsing in tests only.
    server: { deps: { external: [/node_modules/] } },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
