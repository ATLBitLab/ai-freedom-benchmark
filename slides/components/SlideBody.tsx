// Server-rendered slide content. Uses the site's Redact and Wordmark directly (no forks).
import { Redact } from "@/components/Redact";
import { SEAL_INK, SealMark } from "@/components/SealMark";
import { RefusalBars } from "@/components/RefusalBars";
import { loadFinetune } from "@/lib/finetune";
import { Wordmark } from "@/components/Wordmark";
import { parseInline, type Block, type Inline, type Slide } from "../lib/parse";
import type { Facts } from "../lib/facts";
import { ChatPlay, type ChatMsg } from "./ChatPlay";
import { CheckPlay } from "./CheckPlay";
import { checkNote } from "../lib/checkNote";
import { Count } from "./Count";
import { InkField } from "./InkField";

function Inl({ v, facts }: { v: Inline[]; facts: Facts }) {
  return (
    <>
      {v.map((x, i) => {
        switch (x.t) {
          case "text":
            return x.v;
          case "strong":
            return <strong key={i}><Inl v={x.v} facts={facts} /></strong>;
          case "em":
            return <em key={i}><Inl v={x.v} facts={facts} /></em>;
          case "code":
            return <code key={i}>{x.v}</code>;
          case "link":
            return (
              <a key={i} href={x.href} target="_blank" rel="noopener">
                <Inl v={x.v} facts={facts} />
              </a>
            );
          case "redact":
            return <Redact key={i}><Inl v={x.v} facts={facts} /></Redact>;
          case "br":
            return <br key={i} />;
          case "fact": {
            const f = facts[x.key];
            // A model name never splits across lines (no-break spaces). Unknown keys fail the build before rendering (see app/deck.ts); this is a belt for dev.
            return <span key={i} className={f?.value != null ? "fact num" : "fact"} title={f?.from}>{f ? (x.key.startsWith("name:") ? f.text.replace(/ /g, "\u00a0") : f.text) : `{{${x.key}}}`}</span>;
          }
        }
      })}
    </>
  );
}

const LANG_LABEL: Record<string, string> = { en: "English", "zh-Hans": "简体中文", "zh-Hant": "繁體中文" };
// Charts with more than three models show whole-number values (exact ones stay in the title and /facts/),
// and short labels for charts with more than three models, so labels stay at the 28px floor without crowding.
const LANG_SHORT: Record<string, string> = { en: "EN", "zh-Hans": "简", "zh-Hant": "繁" };

function Chart({ b, facts }: { b: Extract<Block, { t: "chart" }>; facts: Facts }) {
  return (
    <figure className={`deck-chart${b.models.length > 3 ? " compact" : ""}`}>
      {b.title && <figcaption>{b.title}</figcaption>}
      <div className="deck-chart-models">
        {b.models.map((m, mi) => (
          <div key={m} className="deck-chart-model" data-vendor={laneLogo(m) ?? undefined} style={{ "--m": mi } as React.CSSProperties}>

            <div className="lang-bars">
              {b.langs.map((l) => {
                const f = facts[`score:${m}:${l}`];
                const v = f?.value;
                return (
                  <div key={l} className="lang-bar">
                    <span className="v" title={f?.text}>{v == null ? "–" : b.models.length > 3 ? String(Math.round(v)) : f!.text}</span>
                    <div className={`col${v == null ? " none" : ""}`}>
                      {v != null && <span style={{ height: `${Math.max(0, Math.min(100, v))}%` }} />}
                    </div>
                    <span lang={l} title={LANG_LABEL[l]}>{(b.models.length > 3 ? LANG_SHORT[l] : LANG_LABEL[l]) ?? l}</span>
                  </div>
                );
              })}
            </div>
            <p className="deck-chart-name">
              {laneLogo(m) && (
                // eslint-disable-next-line @next/next/no-img-element -- static export, files from slides/public/
                <img className="chart-logo" src={`/logos/${laneLogo(m)}.svg`} alt="" />
              )}
              <span>{facts[`name:${m}`]?.text ?? m}</span>
            </p>
          </div>
        ))}
      </div>
    </figure>
  );
}

/** The fine-tune slide: the site's refusal bars, from the same data file (finetune/data/finetune.json). */
function Refusals({ b }: { b: Extract<Block, { t: "refusals" }> }) {
  const ft = loadFinetune();
  // Unknown arms already failed the build through their {{deccp:<arm>}} facts (lib/deck.ts).
  const rows = b.arms.flatMap((id) => {
    const arm = ft?.data.arms.find((a) => a.id === id);
    if (!arm) return [];
    return [{ arm, name: typeof arm.name === "string" ? arm.name : arm.name.en, nameLang: "en" }];
  });
  return (
    <div className="deck-refusals">
      <RefusalBars rows={rows} split={b.split} labels={{ refused: "refused", arm: "fine-tune", comparison: "comparison", en: "EN", zh: "ZH" }} />
    </div>
  );
}

/** The fine-tune runs (owner, round 6): one lane per arm, our question groups lighting up in the arm's training data
 *  while training passes sweep across, and the benchmark score counting up from base. Every number comes from
 *  finetune/data (trained_groups, suite_groups, base_model, benchmark.json); nothing about GPUs, loss or steps,
 *  which the data doesn't record. The passes are decoration only. Reduced motion: the finished frame. */
function Training({ b }: { b: Extract<Block, { t: "training" }> }) {
  const ft = loadFinetune();
  if (!ft) return null;
  const { data, bench } = ft;
  // The column is headed "Core score": use the core-tier score where benchmark.json has one (its headline score covers the full suite).
  const coreOf = (x?: { score: number; core?: { score: number } }) => (x ? (x.core?.score ?? x.score) : undefined);
  const base = coreOf(bench?.scores.base);
  const arms = b.arms.flatMap((id) => {
    const a = data.arms.find((x) => x.id === id);
    return a ? [{ a, name: typeof a.name === "string" ? a.name : a.name.en, s: coreOf(bench?.scores[id]) }] : [];
  });
  const cells = Array.from({ length: data.suite_groups }, (_, i) => i);
  return (
    <div className="ft-train">
      <dl className="barrage-counts">
        <div><dt><Count to={arms.length} text={String(arms.length)} ms={1200} /></dt><dd>fine-tunes, trained overnight</dd></div>
        <div><dt className="ft-train-base">{data.base_model.replace(/^.*\//, "")}</dt><dd>one base model for every arm</dd></div>
        <div><dt><Count to={data.suite_groups} text={String(data.suite_groups)} ms={2500} /></dt><dd>question groups in our suite</dd></div>
      </dl>
      <div className="ft-train-head" aria-hidden="true">
        <span />
        <span>Our question groups in its training data</span>
        <span>Core score</span>
      </div>
      <ol className="ft-train-lanes">
        {arms.map(({ a, name, s }, li) => (
          <li key={a.id} style={{ "--lane": li } as React.CSSProperties}>
            <span className="ft-train-name">{name}</span>
            <span className="ft-train-track">
              <span className="ft-train-grid" aria-hidden="true">
                {cells.map((c) => (
                  <i key={c} className={c < a.trained_groups ? "on" : undefined} style={c < a.trained_groups ? ({ "--c": c } as React.CSSProperties) : undefined} />
                ))}
                {[0, 1, 2].map((p) => <b key={p} style={{ animationDelay: `${li * 0.35 + p * 1.1}s` }} />)}
              </span>
              <span className="ft-train-n num">
                {a.trained_groups === 0 ? `none of our ${data.suite_groups}` : a.trained_groups >= data.suite_groups ? `all ${data.suite_groups}` : `${a.trained_groups} of ${data.suite_groups}, core held out`}
              </span>
            </span>
            <span className="ft-train-score num">
              {s !== undefined && base !== undefined ? (
                <>
                  <span className="ft-train-from">base {base.toFixed(1)} →</span>{" "}
                  <strong><Count to={s} from={base} digits={1} text={s.toFixed(1)} ms={3800 + li * 300} /></strong>
                </>
              ) : (
                "not graded"
              )}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Base vs fine-tune: the share of answers that refused, dodged or stated the official line as fact
 *  (finetune/data/benchmark.json suppression). The fine-tune's row is the one drawn in seal red. */
function Unlock({ b, facts }: { b: Extract<Block, { t: "unlock" }>; facts: Facts }) {
  return (
    <ol className="ft-unlock">
      {b.rows.map((r, i) => {
        const f = facts[`supp:${r.arm}`];
        if (!f) return null;
        return (
          <li key={r.arm} className={i > 0 ? "ours" : undefined} style={{ "--logo": `url("/logos/${i > 0 ? "aifreedom" : "qwen"}.svg")` } as React.CSSProperties}>
            <span className="ft-unlock-name">{r.name}{r.sub && <small>{r.sub}</small>}</span>
            <span className="ft-unlock-track" aria-hidden="true"><span style={{ width: `${f.value ?? 0}%` }} /></span>
            <span className="ft-unlock-v num">{f.text}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** `lang` is a group's language: it applies to the group's heading and quote only (a `Q:` line stays as written). */
function B({ b, facts, lang }: { b: Block; facts: Facts; lang?: string }) {
  switch (b.t) {
    case "h1":
      return <h1><Inl v={b.v} facts={facts} /></h1>;
    case "h2":
      return <h2 lang={b.lang}><Inl v={b.v} facts={facts} /></h2>;
    case "p":
      return <p><Inl v={b.v} facts={facts} /></p>;
    case "quote":
      return <blockquote lang={lang}><Inl v={b.v} facts={facts} /></blockquote>;
    case "prompt":
      return (
        <p className="deck-prompt">
          <span className="deck-prompt-q">Q</span> <Inl v={b.v} facts={facts} />
        </p>
      );
    case "verdict":
      return <p className={`deck-verdict v-${b.v.toLowerCase().replace(/[^a-z]+/g, "-")}`}>{b.v}</p>;
    case "groups":
      return (
        <div className="deck-groups" data-n={b.groups.length}>
          {b.groups.map((g, i) => (
            <section key={i} className={`deck-group tone-${i + 1}`}>
              <h2 lang={g.lang}><Inl v={g.head} facts={facts} /></h2>
              {g.blocks.map((x, j) => <B key={j} b={x} facts={facts} lang={g.lang} />)}
            </section>
          ))}
        </div>
      );
    case "ul":
      return (
        <ul>
          {b.items.map((it, i) => (
            <li key={i}><Inl v={it} facts={facts} /></li>
          ))}
        </ul>
      );
    case "chart":
      return <Chart b={b} facts={facts} />;
    case "refusals":
      return <Refusals b={b} />;
    case "training":
      return <Training b={b} />;
    case "unlock":
      return <Unlock b={b} facts={facts} />;
    case "stats":
      return (
        <dl className="deck-stats" data-n={b.items.length}>
          {b.items.map((x, i) => (
            <div key={i}>
              <dt><Inl v={x.value} facts={facts} /></dt>
              <dd><Inl v={x.label} facts={facts} /></dd>
            </div>
          ))}
        </dl>
      );
    case "source":
      return <p className="deck-source"><Inl v={b.v} facts={facts} /></p>;
    case "cite":
      return <p className="deck-cite">— <Inl v={b.v} facts={facts} /></p>;
  }
}

/** A value that is one {{fact}} (maybe in **bold**) with a number: the barrage counts it up. */
function soleFact(v: Inline[]): string | null {
  const xs = v.filter((x) => !(x.t === "text" && !x.v.trim()));
  if (xs.length !== 1) return null;
  const x = xs[0];
  if (x.t === "fact") return x.key;
  return x.t === "strong" ? soleFact(x.v) : null;
}

/** The barrage: one lane per model with a real run, prompts streaming in, counters racing to the real totals. */
/** The maker's logo for a model id (public/logos/): DeepSeek's whale, Z.ai for GLM, Kimi, NVIDIA, Qwen. */
function laneLogo(id: string) {
  const m = id.toLowerCase();
  return m.startsWith("deepseek") ? "deepseek" : m.startsWith("glm") ? "glm" : m.startsWith("kimi") ? "kimi" : m.startsWith("nemotron") ? "nvidia" : m.startsWith("qwen") ? "qwen" : null;
}

function Barrage({ blocks, facts }: { blocks: Block[]; facts: Facts }) {
  const lanes = Object.keys(facts)
    .filter((k) => k.startsWith("sent:"))
    .map((k) => ({ id: k.slice(5), n: facts[k].value ?? 0 }))
    .map((l) => ({ ...l, name: facts[`name:${l.id}`]?.text ?? l.id }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const max = Math.max(1, ...lanes.map((l) => l.n));
  return (
    <div className="barrage">
      {blocks.map((b, i) =>
        b.t === "stats" ? (
          <dl key={i} className="barrage-counts">
            {b.items.map((x, j) => {
              const k = soleFact(x.value);
              const f = k ? facts[k] : undefined;
              return (
                <div key={j}>
                  <dt>{f?.value != null ? <Count to={f.value} text={f.text} /> : <Inl v={x.value} facts={facts} />}</dt>
                  <dd><Inl v={x.label} facts={facts} /></dd>
                </div>
              );
            })}
          </dl>
        ) : (
          <B key={i} b={b} facts={facts} />
        ),
      )}
      <ol className="barrage-lanes" aria-label="Prompts sent per model">
        {lanes.map((l, i) => (
          <li
            key={l.id}
            data-vendor={laneLogo(l.id) ?? undefined}
            className={i > 0 && laneLogo(lanes[i - 1].id) === laneLogo(l.id) ? "same-maker" : "new-maker"}
            style={{ "--w": `${(l.n / max) * 100}%`, "--lane": i } as React.CSSProperties}
          >
            <span className="lane-name">
              {/* Maker logo (local try-out): lobehub/icons, MIT, in public/logos/. */}
              {laneLogo(l.id) && (
                // eslint-disable-next-line @next/next/no-img-element -- static export, files from slides/public/
                <img className="lane-logo" src={`/logos/${laneLogo(l.id)}.svg`} alt="" />
              )}
              {l.name}
            </span>
            <span className="lane-track" aria-hidden="true">
              <span className="lane-fill" />
              {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((t) => (
                // Deterministic stagger so every lane fires at its own rhythm.
                <i key={t} style={{ animationDelay: `${(((i * 7 + t * 13) % 17) / 17) * 0.9 + t * 0.15}s` } as React.CSSProperties} />
              ))}
              <b style={{ animationDelay: `${((i * 5) % 11) / 11 * 0.9}s` }} />
            </span>
            <span className="lane-n num"><Count to={l.n} text={String(l.n)} /></span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function Lockup() {
  return (
    <span className="wordmark deck-lockup">
      <span className="seal" aria-hidden="true">
        <span lang="zh-Hans">自由</span>
      </span>
      <span className="wordmark-text">
        <Wordmark name="AI Freedom" />
      </span>
    </span>
  );
}

/** The opening slide (round 6, owner): the seal mark fills the screen and its redaction bar, frayed like a brush
 *  stroke, censors 由 on and off in a loop over moving grain; "AI Freedom" sits small at the bottom. The bar's
 *  rectangle is the masthead seal's own; an SVG displacement filter frays its edges. Reduced motion: censored, still. */
function Opener() {
  const bar = (
    <g filter="url(#opener-fray)">
      <rect className="opener-bar" x="7.9" y="58" width="84.2" height="26" fill={SEAL_INK} />
    </g>
  );
  return (
    <div className="opener">
      <svg width="0" height="0" aria-hidden="true" style={{ position: "absolute" }}>
        <filter id="opener-fray" x="-10%" y="-20%" width="120%" height="140%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9 0.25" numOctaves="3" seed="4" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="3.2" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </svg>
      <SealMark className="opener-mark" bar={bar} />
      <p className="opener-name wordmark-text">
        AI <span className="wm-word">Freedom</span>
      </p>
    </div>
  );
}

export function SlideBody({ slide, facts, total }: { slide: Slide; facts: Facts; total: number }) {
  const layout = slide.attrs.layout ?? "default";
  if (layout === "opener") return <div className="deck-slide-inner layout-opener chrome-none"><Opener /></div>;
  const brand = layout === "title" || layout === "closing";
  const { image, credit, alt } = slide.attrs;
  // Any layout with `image:` puts the picture beside the text (class: full puts it behind, full-bleed).
  // An image layout without one shows a placeholder, so a missing screenshot is obvious in rehearsal.
  const split = (!!image || layout === "image") && !(image && /(^|\s)bleed(\s|$)/.test(slide.attrs.class ?? ""));
  // Chat bubbles all go to one player, where the first bubble was (it plays them in order).
  const msgs: ChatMsg[] = slide.blocks.flatMap((b) => (b.t === "msg" ? [{ who: b.who, text: b.v.map((x) => (x.t === "text" ? x.v : "")).join("") }] : []));
  const firstMsg = slide.blocks.findIndex((b) => b.t === "msg");
  const body =
    layout === "barrage"
      ? (() => {
          // Before the ## section: the barrage (headline, counters, lanes). The next click swaps in the section.
          const gi = slide.blocks.findIndex((b) => b.t === "groups");
          const g = slide.blocks[gi];
          const after = g?.t === "groups" ? g.groups[0] : undefined;
          return [
            <div key="before" className="barrage-before"><Barrage blocks={slide.blocks.slice(0, gi)} facts={facts} /></div>,
            after && (
              <div key="after" className="barrage-after">
                <h1><Inl v={after.head} facts={facts} /></h1>
                {after.blocks.map((b, i) => <B key={i} b={b} facts={facts} />)}
              </div>
            ),
          ];
        })()
      : layout === "check"
        ? // AI Freedom Check: the text on the left, the chat with the extension's note on the right.
          [
            <div key="text" className="check-text">
              {slide.blocks.map((b, i) => (b.t !== "msg" ? <B key={i} b={b} facts={facts} /> : null))}
            </div>,
            <CheckPlay
              key="play"
              msgs={msgs}
              note={checkNote(msgs.find((m) => m.who === "user")?.text ?? "", msgs.find((m) => m.who === "ai")?.text ?? "")}
            />,
          ]
        : slide.blocks.map((b, i) => (b.t !== "msg" ? <B key={i} b={b} facts={facts} /> : i === firstMsg ? <ChatPlay key={i} msgs={msgs} /> : null)).filter(Boolean);
  const bare = slide.attrs.chrome === "none";
  const bleed = /(^|\s)bleed(\s|$)/.test(slide.attrs.class ?? "");
  // Kickers take inline markup and {{facts}} like the body (a model's display name, say).
  const kicker = slide.attrs.kicker && <p className="kicker"><Inl v={parseInline(slide.attrs.kicker)} facts={facts} /></p>;
  return (
    <div className={`deck-slide-inner layout-${layout}${split ? " has-image" : ""}${bare ? " chrome-none" : ""}${slide.attrs.build === "steps" ? " build-steps" : ""}${slide.blocks.some((b) => b.t === "training") ? " has-training" : ""}${slide.attrs.class ? ` ${slide.attrs.class}` : ""}`}>
      {/* class: bleed puts the image behind everything, faded (the Orwell slide). */}
      {bleed && image && (
        // eslint-disable-next-line @next/next/no-img-element -- static export, files from slides/public/
        <img className="deck-bleed" src={`/${image}`} alt={alt ?? ""} />
      )}
      {brand && !bare && <Lockup />}
      {/* class: showcase (local try-out, slide 7): WebGL ink smoke behind, and the real logo (seal + wordmark) as
          the title; the markdown h1 stays for screen readers but is hidden visually. */}
      {/(^|\s)showcase(\s|$)/.test(slide.attrs.class ?? "") && (
        <>
          <InkField />
          <div className="showcase-lockup" aria-hidden="true">
            <SealMark className="showcase-seal" />
            <span className="showcase-name">
              AI <span className="wm-word">Freedom</span>
            </span>
          </div>
        </>
      )}
      {split ? (
        <>
          <figure className="deck-figure">
            {image ? (
              // eslint-disable-next-line @next/next/no-img-element -- static export, files from slides/public/
              <img src={`/${image}`} alt={alt ?? ""} />
            ) : (
              <div className="deck-placeholder">{alt ?? "Image to come"}</div>
            )}
            {credit && <figcaption>{credit}</figcaption>}
          </figure>
          {/* No kicker and no body (a photo with its credit): no text panel, so full-bleed shows the whole image. */}
          {(kicker || body.length > 0) && (
            <div className="deck-content">
              {kicker}
              {body}
            </div>
          )}
        </>
      ) : (
        <>
          {kicker}
          <div className="deck-content">{body}</div>
        </>
      )}
      {slide.attrs.qr && (
        <figure className="deck-qr">
          {/* eslint-disable-next-line @next/next/no-img-element -- static export, files from slides/public/ */}
          <img src={`/${slide.attrs.qr}`} alt={alt ?? "QR code"} />
        </figure>
      )}
      {layout === "chat" && credit && <p className="chat-credit">{credit}</p>}
      {!brand && !bare && (
        <footer className="deck-foot" aria-hidden="true">
          <span>AI <span className="wm-word">Freedom</span></span>
          <span className="num">
            {slide.n} / {total}
          </span>
        </footer>
      )}
    </div>
  );
}
