import { SlideBody } from "../components/SlideBody";
import type { SlideMeta } from "../components/Deck";
import { loadDeck } from "./deck";
import { fillNotes, slideSteps } from "./parse";

/** Server-rendered slides plus the small per-slide metadata the client engine needs. */
export function renderDeck() {
  const { slides, facts } = loadDeck();
  return {
    nodes: slides.map((s) => <SlideBody key={s.n} slide={s} facts={facts} total={slides.length} />),
    meta: slides.map((s): SlideMeta => ({ n: s.n, redact: s.redact, notes: fillNotes(s.notes, (k) => facts[k]?.text), layout: s.attrs.layout ?? "default", steps: slideSteps(s), reveal: s.blocks.some((b) => b.t === "msg") || s.attrs.build === "steps" })),
  };
}
