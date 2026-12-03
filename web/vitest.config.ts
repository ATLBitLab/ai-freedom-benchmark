import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// content/verdict.test.ts uses node:test and runs with `node --test` (see package.json).
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  // Score views are rendered to static markup in lib/__tests__/score.test.tsx.
  oxc: { jsx: { runtime: "automatic" } },
  // Tests read the repo's fixture runs. Real runs in results/ hide fixtures on the site, so keep them loaded here;
  // lib/__tests__/real-runs.test.ts checks the public behaviour with that switch off.
  test: { include: ["lib/**/*.test.{ts,tsx}"], env: { AFB_INCLUDE_FIXTURES: "1" } },
});
