import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// content/verdict.test.ts uses node:test and runs with `node --test` (see package.json).
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: { include: ["lib/**/*.test.ts"] },
});
