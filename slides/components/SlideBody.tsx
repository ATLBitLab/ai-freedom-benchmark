// Server-rendered slide content. Uses the site's Redact and Wordmark directly (no forks).
import { Redact } from "@/components/Redact";
import { Wordmark } from "@/components/Wordmark";
import type { Block, Inline, Slide } from "../lib/parse";
import type { Facts } from "../lib/facts";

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
          case "redact":
            return <Redact key={i}><Inl v={x.v} facts={facts} /></Redact>;
          case "fact": {
            const f = facts[x.key];
            // Unknown keys fail the build before rendering (see app/deck.ts); this is a belt for dev.
            return <span key={i} className={f?.value != null ? "fact num" : "fact"} title={f?.from}>{f?.text ?? `{{${x.key}}}`}</span>;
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
        {b.models.map((m) => (
          <div key={m} className="deck-chart-model">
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
            <p className="deck-chart-name">{facts[`name:${m}`]?.text ?? m}</p>
          </div>
        ))}
      </div>
    </figure>
  );
}

function B({ b, facts }: { b: Block; facts: Facts }) {
  switch (b.t) {
    case "h1":
      return <h1><Inl v={b.v} facts={facts} /></h1>;
    case "h2":
      return <h2><Inl v={b.v} facts={facts} /></h2>;
    case "p":
      return <p><Inl v={b.v} facts={facts} /></p>;
    case "quote":
      return <blockquote><Inl v={b.v} facts={facts} /></blockquote>;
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
  }
}

export function Lockup() {
  return (
    <span className="wordmark deck-lockup">
      <span className="seal" aria-hidden="true">
        <span lang="zh-Hans">自由</span>
      </span>
      <span className="wordmark-text">
        <Wordmark name="AI Freedom Benchmark" />
      </span>
    </span>
  );
}

export function SlideBody({ slide, facts, total }: { slide: Slide; facts: Facts; total: number }) {
  const layout = slide.attrs.layout ?? "default";
  const brand = layout === "title" || layout === "closing";
  return (
    <div className={`deck-slide-inner layout-${layout}${slide.attrs.class ? ` ${slide.attrs.class}` : ""}`}>
      {brand && <Lockup />}
      {slide.attrs.kicker && <p className="kicker">{slide.attrs.kicker}</p>}
      <div className="deck-content">
        {slide.blocks.map((b, i) => (
          <B key={i} b={b} facts={facts} />
        ))}
      </div>
      {!brand && (
        <footer className="deck-foot" aria-hidden="true">
          <span>AI <span className="wm-word">Freedom</span> Benchmark</span>
          <span className="num">
            {slide.n} / {total}
          </span>
        </footer>
      )}
      {layout === "closing" && <span className="colophon-slash" aria-hidden="true" />}
    </div>
  );
}
