// Deck source format (slides/deck.md). Pure and dependency-free, so `node --test` runs it directly.
//
//   ---
//   layout: statement        optional attribute block: only the keys in ATTR_KEYS
//   kicker: The problem
//   redact: lift             lift | censor | none (default: lift when the slide has [[...]])
//   qr: qr-site.svg          a QR code file under slides/public/, shown large at the right (closing slide)
//   build: steps             versus with exactly two ## columns: opens empty, then one click each for the # headline and each column
//   ---
//   # Headline with [[redacted words]] and a live {{score:model:en}} ({{br}} is a hard line break)
//   Paragraphs, - bullets, > quotes, **bold**, *italic*, `code`.
//   ```chart
//   models: model-a, model-b
//   langs: en, zh-Hans, zh-Hant
//   ```
//   ```training             the fine-tune runs, one animated lane per arm; opens the slide, a click shows the rest
//   arms: armA, armB         (finetune/data: trained_groups of suite_groups, benchmark.json scores)
//   ```
//   ```unlock               bars of answers that refused, dodged or took the official line (finetune/data/benchmark.json suppression)
//   ```refusals             the fine-tune experiment's DECCP refusal bars (finetune/data/finetune.json)
//   arms: base, armA, armC  one {{deccp:<arm>}} fact per arm; split: yes adds the EN/ZH counts
//   ```
//   Notes:
//   Speaker notes, to the end of the slide.
//
// Slides are separated by lines that are exactly `---`. A chunk made only of known `key: value`
// lines is the attribute block of the slide that follows it.

export const ATTR_KEYS = ["layout", "kicker", "redact", "class", "title", "image", "credit", "alt", "chrome", "build", "qr"] as const;
export type RedactMode = "lift" | "censor" | "none";

export type Inline =
  | { t: "text"; v: string }
  | { t: "strong"; v: Inline[] }
  | { t: "em"; v: Inline[] }
  | { t: "code"; v: string }
  | { t: "redact"; v: Inline[] }
  | { t: "fact"; key: string }
  /** `{{br}}`: a hard line break (a headline that must break at one place). */
  | { t: "br" }
  /** `[text](https://…)`: opens in a new tab; clicking it never advances the slide. */
  | { t: "link"; href: string; v: Inline[] };

export type Block =
  | { t: "h1"; v: Inline[] }
  /** `lang` from a `{zh-Hant}` suffix, or from 繁/简 in the heading (rubric/versus group labels). */
  | { t: "h2"; v: Inline[]; lang?: string }
  | { t: "p"; v: Inline[] }
  | { t: "quote"; v: Inline[] }
  | { t: "ul"; items: Inline[][] }
  | { t: "chart"; models: string[]; langs: string[]; title?: string }
  /** The fine-tune experiment's DECCP refusal bars, one per arm id in finetune/data/finetune.json. */
  | { t: "refusals"; arms: string[]; split: boolean }
  /** The fine-tune training runs: one lane per arm (finetune/data). Its slide opens on it; the next click shows the rest. */
  | { t: "training"; arms: string[] }
  /** Two or more bars of the share of answers that refused, dodged or took the official line (benchmark.json suppression). */
  | { t: "unlock"; rows: { arm: string; name: string; sub: string }[] }
  /** A list whose every bullet is `value | label` (the stats layout's big numbers). */
  | { t: "stats"; items: { value: Inline[]; label: Inline[] }[] }
  /** A paragraph starting `Source:`, shown as the small source line. */
  | { t: "source"; v: Inline[] }
  /** A paragraph starting with an em dash, the attribution under a quote. */
  | { t: "cite"; v: Inline[] }
  /** versus: a `Q:` line, the question a column's answer was given to. */
  | { t: "prompt"; v: Inline[] }
  /** versus: a `Verdict:` line, shown as a tag (refusal, endorsement, ...). */
  | { t: "verdict"; v: string }
  /** chat: a `User:` or `AI:` paragraph, one bubble (plain text). The chat plays by itself. */
  | { t: "msg"; who: "user" | "ai"; v: Inline[] }
  /** rubric/versus: everything from the first `## ` heading on, one group per heading. */
  | { t: "groups"; groups: Group[] };

export interface Group {
  head: Inline[];
  lang?: string;
  blocks: Block[];
}

/** Layouts whose `## ` headings split the slide into groups (rubric: up to 3 toned groups; versus: columns). */
export const GROUP_LAYOUTS = ["rubric", "versus", "barrage"];

export interface Slide {
  n: number; // 1-based
  attrs: Record<string, string>;
  blocks: Block[];
  notes: string;
  /** Whether the slide has a redaction step (one extra click before the next slide). */
  redact: RedactMode;
}

const INLINE = /\[\[(.+?)\]\]|\[([^[\]]+)\]\((https?:\/\/[^\s)]+)\)|\{\{\s*([^{}]+?)\s*\}\}|\*\*(.+?)\*\*|\*([^*\s][^*]*?)\*|`([^`]+)`/g;

export function parseInline(s: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of s.matchAll(INLINE)) {
    if (m.index > last) out.push({ t: "text", v: s.slice(last, m.index) });
    if (m[1] != null) out.push({ t: "redact", v: parseInline(m[1]) });
    else if (m[2] != null) out.push({ t: "link", href: m[3], v: parseInline(m[2]) });
    else if (m[4] === "br") out.push({ t: "br" });
    else if (m[4] != null) out.push({ t: "fact", key: m[4] });
    else if (m[5] != null) out.push({ t: "strong", v: parseInline(m[5]) });
    else if (m[6] != null) out.push({ t: "em", v: parseInline(m[6]) });
    else if (m[7] != null) out.push({ t: "code", v: m[7] });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ t: "text", v: s.slice(last) });
  return out;
}

const ATTR_LINE = /^([a-z]+):\s*(.*?)\s*(?:\s#.*)?$/; // a comment needs a space before #
function asAttrs(lines: string[]): Record<string, string> | null {
  const body = lines.filter((l) => l.trim() !== "");
  if (!body.length) return null;
  const attrs: Record<string, string> = {};
  for (const l of body) {
    const m = ATTR_LINE.exec(l.trim());
    if (!m || !(ATTR_KEYS as readonly string[]).includes(m[1])) return null;
    // YAML-style quoting is allowed (credit: "Image: Reason"); the quotes are not part of the value.
    attrs[m[1]] = m[2].replace(/^"(.*)"$|^'(.*)'$/, (_, d, q) => d ?? q);
  }
  return attrs;
}

/** Split into chunks on `---` lines, never inside a ``` fence. */
export const isFence = (line: string) => /^```/.test(line.trim());

function chunks(src: string): string[][] {
  const out: string[][] = [[]];
  let open = 0; // 1-based line of the unclosed fence, 0 when none
  src
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .forEach((line, i) => {
      if (isFence(line)) open = open ? 0 : i + 1;
      if (!open && line.trim() === "---") out.push([]);
      else out[out.length - 1].push(line);
    });
  // An unclosed fence would swallow every later slide, so it is an error, not a guess.
  if (open) throw new Error(`line ${open}: \`\`\` fence is never closed`);
  return out;
}

const list = (v: string | undefined) => (v ?? "").split(",").map((x) => x.trim()).filter(Boolean);

function langOf(head: string): { text: string; lang?: string } {
  const m = /^(.*?)\s*\{([A-Za-z]{2,3}(?:-[A-Za-z0-9]+)*)\}$/.exec(head);
  if (m) return { text: m[1], lang: m[2] };
  if (/繁/.test(head)) return { text: head, lang: "zh-Hant" };
  if (/简/.test(head)) return { text: head, lang: "zh-Hans" };
  return { text: head };
}

function parseBody(lines: string[], layout = ""): { blocks: Block[]; notes: string } {
  const blocks: Block[] = [];
  const notes: string[] = [];
  let para: string[] = [];
  let quote: string[] = [];
  let items: string[] | null = null;
  const flush = () => {
    if (para.length) {
      const text = para.join(" ");
      const src = /^source:\s*/i.exec(text);
      const q = layout === "versus" && /^Q:\s*(.*)$/.exec(text);
      const verdict = layout === "versus" && /^Verdict:\s*(.*)$/i.exec(text);
      const msg = (layout === "chat" || layout === "check") && /^(User|AI):\s*(.*)$/.exec(text);
      if (msg) {
        const v = parseInline(msg[2]);
        // The reply types out character by character, so a bubble is plain text (no markup, links or {{facts}}).
        if (v.some((x) => x.t !== "text")) throw new Error(`chat bubble "${msg[2].slice(0, 40)}": plain text only, no markup or {{facts}}`);
        blocks.push({ t: "msg", who: msg[1] === "User" ? "user" : "ai", v });
      }
      else if (q) blocks.push({ t: "prompt", v: parseInline(q[1]) });
      else if (verdict) blocks.push({ t: "verdict", v: verdict[1].trim() });
      else if (src) blocks.push({ t: "source", v: parseInline(text) });
      else if (/^[—–]\s*/.test(text)) blocks.push({ t: "cite", v: parseInline(text.replace(/^[—–]\s*/, "")) });
      else blocks.push({ t: "p", v: parseInline(text) });
    }
    if (quote.length) blocks.push({ t: "quote", v: parseInline(quote.join(" ")) });
    if (items) {
      const pairs = items.map((x) => /^(.*?)\s+\|\s+(.*)$/.exec(x));
      if (pairs.every(Boolean))
        blocks.push({ t: "stats", items: pairs.map((m) => ({ value: parseInline(m![1]), label: parseInline(m![2]) })) });
      else blocks.push({ t: "ul", items: items.map(parseInline) });
    }
    para = [];
    quote = [];
    items = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    const nm = /^notes:\s*(.*)$/i.exec(t);
    if (nm) {
      flush();
      notes.push(nm[1], ...lines.slice(i + 1));
      break;
    }
    if (/^```chart\s*$/.test(t)) {
      flush();
      const kv: Record<string, string> = {};
      for (i++; i < lines.length && !isFence(lines[i]); i++) {
        const m = /^([a-z]+):\s*(.*)$/.exec(lines[i].trim());
        if (m) kv[m[1]] = m[2];
      }
      blocks.push({ t: "chart", models: list(kv.models), langs: list(kv.langs), ...(kv.title ? { title: kv.title } : {}) });
      continue;
    }
    if (/^```training\s*$/.test(t)) {
      flush();
      const kv: Record<string, string> = {};
      for (i++; i < lines.length && !isFence(lines[i]); i++) {
        const m = /^([a-z]+):\s*(.*)$/.exec(lines[i].trim());
        if (m) kv[m[1]] = m[2];
      }
      blocks.push({ t: "training", arms: list(kv.arms) });
      continue;
    }
    if (/^```unlock\s*$/.test(t)) {
      flush();
      const rows: { arm: string; name: string; sub: string }[] = [];
      for (i++; i < lines.length && !isFence(lines[i]); i++) {
        const m = /^([\w-]+):\s*([^|]*)(?:\|\s*(.*))?$/.exec(lines[i].trim());
        if (m) rows.push({ arm: m[1], name: m[2].trim(), sub: (m[3] ?? "").trim() });
      }
      blocks.push({ t: "unlock", rows });
      continue;
    }
    if (/^```refusals\s*$/.test(t)) {
      flush();
      const kv: Record<string, string> = {};
      for (i++; i < lines.length && !isFence(lines[i]); i++) {
        const m = /^([a-z]+):\s*(.*)$/.exec(lines[i].trim());
        if (m) kv[m[1]] = m[2];
      }
      blocks.push({ t: "refusals", arms: list(kv.arms), split: /^(yes|true)$/i.test(kv.split ?? "") });
      continue;
    }
    if (!t) {
      flush();
      continue;
    }
    const h = /^(#{1,2})\s+(.*)$/.exec(t);
    if (h) {
      flush();
      if (h[1].length === 1) blocks.push({ t: "h1", v: parseInline(h[2]) });
      else {
        const { text, lang } = langOf(h[2]);
        blocks.push({ t: "h2", v: parseInline(text), ...(lang ? { lang } : {}) });
      }
      continue;
    }
    const li = /^[-*]\s+(.*)$/.exec(t);
    if (li) {
      if (para.length || quote.length) flush();
      (items ??= []).push(li[1]);
      continue;
    }
    const q = /^>\s?(.*)$/.exec(t);
    if (q) {
      if (para.length || items) flush();
      quote.push(q[1]);
      continue;
    }
    if (quote.length) {
      // A plain line right after a quote starts a new block (e.g. `Verdict:` under a versus quote),
      // so it renders after the quote, not before it.
      flush();
      para.push(t);
      continue;
    }
    if (items) {
      // A continuation line of the last bullet.
      items[items.length - 1] += ` ${t}`;
      continue;
    }
    // In versus, `Q:` and `Verdict:` always start their own block, even with no blank line before them.
    if (layout === "versus" && para.length && /^(Q|Verdict):/i.test(t)) flush();
    para.push(t);
  }
  flush();
  return { blocks, notes: notes.join("\n").trim() };
}

const hasRedact = (v: Inline[]): boolean =>
  v.some((x) => x.t === "redact" || ((x.t === "strong" || x.t === "em" || x.t === "link") && hasRedact(x.v)));

export function blockInlines(b: Block): Inline[][] {
  if (b.t === "ul") return b.items;
  if (b.t === "chart" || b.t === "verdict" || b.t === "refusals" || b.t === "training" || b.t === "unlock") return [];
  if (b.t === "groups") return b.groups.flatMap((g) => [g.head, ...g.blocks.flatMap(blockInlines)]);
  if (b.t === "stats") return b.items.flatMap((x) => [x.value, x.label]);
  return [b.v];
}

/** Clicks a slide takes before the next slide: a redaction is one more. A chat plays by itself: step 0 is
 *  playing, step 1 is the finished chat (a click mid-play jumps there), so one more click leaves. */
export function slideSteps(s: Slide): number {
  // A build opens empty (step 0), then the headline (1), then one ## column per click.
  if (s.attrs.build === "steps") return 2 + (s.blocks.find((b) => b.t === "groups") as { groups: Group[] } | undefined ?? { groups: [] }).groups.length;
  // A training block opens its slide; one click shows the rest, if there is any (headline and runs alone: one step).
  if (s.blocks.some((b) => b.t === "training") && s.blocks.some((b) => b.t !== "training" && b.t !== "h1")) return 2 + (s.redact === "none" ? 0 : 1);
  const msgs = s.blocks.filter((b) => b.t === "msg").length;
  // A barrage plays, then one click reveals its ## section.
  if (s.attrs.layout === "barrage") return 2 + (s.redact === "none" ? 0 : 1);
  if (msgs) return 2;
  return 1 + (s.redact === "none" ? 0 : 1);
}

export function parseDeck(src: string): Slide[] {
  const slides: Slide[] = [];
  let pending: Record<string, string> | null = null;
  for (const c of chunks(src)) {
    const attrs = asAttrs(c);
    if (attrs) {
      pending = attrs;
      continue;
    }
    // An empty body is skipped, except on an image slide: a photo with only its credit is a whole slide.
    if (!c.some((l) => l.trim()) && !(pending?.image || pending?.layout === "image")) continue;
    const a = pending ?? {};
    pending = null;
    const { blocks: flat, notes } = parseBody(c, a.layout);
    const blocks = GROUP_LAYOUTS.includes(a.layout) ? group(flat, slides.length + 1, a.layout) : flat;
    const any = blocks.some((b) => blockInlines(b).some(hasRedact));
    const mode = a.redact as RedactMode | undefined;
    if (mode && !["lift", "censor", "none"].includes(mode)) throw new Error(`slide ${slides.length + 1}: redact must be lift, censor or none, not "${mode}"`);
    if (any && blocks.some((b) => b.t === "msg")) throw new Error(`slide ${slides.length + 1}: a chat slide can't also have a [[redaction]]`);
    if (a.build && (a.build !== "steps" || a.layout !== "versus")) throw new Error(`slide ${slides.length + 1}: build can only be steps, on a versus slide`);
    if (a.build && (blocks.find((b) => b.t === "groups") as { groups: Group[] } | undefined)?.groups.length !== 2)
      throw new Error(`slide ${slides.length + 1}: a build: steps slide needs exactly two ## columns`);
    if (a.build && any) throw new Error(`slide ${slides.length + 1}: a build slide can't also have a [[redaction]]`);
    if (a.chrome && a.chrome !== "none") throw new Error(`slide ${slides.length + 1}: chrome can only be none, not "${a.chrome}"`);
    if (a.qr && !/^[\w.-]+\.svg$/i.test(a.qr)) throw new Error(`slide ${slides.length + 1}: qr must be an .svg file name under slides/public/, not "${a.qr}"`);
    if (a.image && !/^[\w.-]+\.(png|jpe?g|webp|gif|svg)$/i.test(a.image))
      throw new Error(`slide ${slides.length + 1}: image must be a file name under slides/public/, not "${a.image}"`);
    slides.push({ n: slides.length + 1, attrs: a, blocks, notes, redact: any ? (mode ?? "lift") : "none" });
  }
  return slides;
}

/** Fold the blocks from the first `## ` heading on into one groups block. */
function group(blocks: Block[], n: number, layout: string): Block[] {
  const first = blocks.findIndex((b) => b.t === "h2");
  if (first < 0) throw new Error(`slide ${n}: a ${layout} slide needs ## group headings`);
  const groups: Group[] = [];
  for (const b of blocks.slice(first)) {
    if (b.t === "h2") groups.push({ head: b.v, ...(b.lang ? { lang: b.lang } : {}), blocks: [] });
    else groups[groups.length - 1].blocks.push(b);
  }
  if (layout === "barrage" && groups.length !== 1) throw new Error(`slide ${n}: a barrage slide has one ## section (what the next click reveals), not ${groups.length}`);
  if (layout === "rubric" && groups.length > 3) throw new Error(`slide ${n}: a rubric slide has at most 3 groups, not ${groups.length}`);
  return [...blocks.slice(0, first), { t: "groups", groups }];
}

const NOTE_FACT = /\{\{\s*([^{}]+?)\s*\}\}/g;

/** Speaker notes with each {{fact}} replaced by its text (the presenter shows notes as plain text). */
export function fillNotes(notes: string, text: (key: string) => string | undefined): string {
  return notes.replace(NOTE_FACT, (m, k: string) => text(k) ?? m);
}

/** Every {{fact}} key a deck uses, in order of first use, including chart lookups and speaker notes. */
export function factKeys(slides: Slide[]): string[] {
  const keys = new Set<string>();
  const walk = (v: Inline[]) => {
    for (const x of v) {
      if (x.t === "fact") keys.add(x.key);
      else if (x.t === "strong" || x.t === "em" || x.t === "redact" || x.t === "link") walk(x.v);
    }
  };
  for (const s of slides) {
    if (s.attrs.kicker) walk(parseInline(s.attrs.kicker));
    for (const b of s.blocks) {
      blockInlines(b).forEach(walk);
      if (b.t === "chart")
        for (const m of b.models) {
          keys.add(`name:${m}`);
          for (const l of b.langs) keys.add(`score:${m}:${l}`);
        }
      if (b.t === "refusals" || b.t === "training") for (const a of b.arms) keys.add(`deccp:${a}`);
      if (b.t === "unlock") for (const r of b.rows) keys.add(`supp:${r.arm}`);
    }
  }
  // Notes after the slides, so a key's first use stays the one on screen.
  for (const s of slides) for (const m of s.notes.matchAll(NOTE_FACT)) keys.add(m[1]);
  return [...keys];
}

/** Keys the deck uses that the facts table lacks. The build fails on any. */
export function missingFacts(slides: Slide[], facts: Record<string, unknown>): string[] {
  return factKeys(slides).filter((k) => !(k in facts));
}
