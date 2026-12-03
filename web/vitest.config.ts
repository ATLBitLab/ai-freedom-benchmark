import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// content/verdict.test.ts uses node:test and runs with `node --test` (see package.json).
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  // Score views are rendered to static markup in lib/__tests__/score.test.tsx.
  oxc: { jsx: { runtime: "automatic" } },
  test: { include: ["lib/**/*.test.{ts,tsx}"] },
});
