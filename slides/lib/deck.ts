// Build-time deck loading: parse slides/deck.md and check every {{fact}} against results/.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildFacts, type Facts } from "./facts";
import { missingFacts, parseDeck, type Slide } from "./parse";

let cache: { slides: Slide[]; facts: Facts } | null = null;

export function loadDeck(): { slides: Slide[]; facts: Facts } {
  if (cache) return cache;
  // deck.md is the talk; example.md is the engine's own sample, used until a deck.md exists.
  const file = process.env.AFB_DECK ?? [resolve(process.cwd(), "deck.md"), resolve(process.cwd(), "example.md")].find((f) => existsSync(f))!;
  const slides = parseDeck(readFileSync(file, "utf8"));
  const facts = buildFacts();
  const missing = missingFacts(slides, facts);
  if (missing.length)
    throw new Error(`${file}: unknown {{fact}} keys: ${missing.join(", ")}. See /facts/ (npm run dev) for the keys results/ provides.`);
  for (const s of slides)
    if (s.attrs.image && !existsSync(resolve(process.cwd(), "public", s.attrs.image)))
      throw new Error(`${file}: slide ${s.n} image "${s.attrs.image}" is not in slides/public/`);
  cache = { slides, facts };
  return cache;
}
