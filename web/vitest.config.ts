import { defineConfig } from "vitest/config";

// content/verdict.test.ts uses node:test and runs with `node --test` (see package.json).
export default defineConfig({ test: { include: ["lib/**/*.test.ts"] } });
