import type { NextConfig } from "next";
import { resolve } from "node:path";

const config: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  // The repo (one level up) holds web/ (shared components, tokens and data loading) and results/.
  turbopack: { root: resolve(import.meta.dirname, "..") },
};

export default config;
