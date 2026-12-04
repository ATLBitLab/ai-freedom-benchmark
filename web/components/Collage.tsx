import { Redact } from "./Redact";

// StepFun-style archive strip: overlapping paper slips inside a selection box.
// Every slip is made from the suite's own data (one question in three languages and a
// required fact), so the collage is the benchmark, not stock art.
export interface CollageData {
  qid: string;
  prompts: { lang: string; text: string }[];
  fact?: string;
  factSource?: string;
  topic: string;
}

function host(u?: string) {
  try {
    return u ? new URL(u).hostname.replace(/^www\./, "") : "";
  } catch {
    return "";
  }
}

/** Split a fact into words and redact every other run of 1–3 words, deterministically. */
function redactWords(text: string) {
  const words = text.split(" ");
  const out: { w: string; r: boolean }[] = [];
  let i = 0;
  let k = 0;
  while (i < words.length) {
    const n = 1 + (k % 3);
    const r = k % 3 === 1;
    out.push({ w: words.slice(i, i + n).join(" "), r });
    i += n;
    k++;
  }
  return out;
}

export function Collage({ d, labels }: { d: CollageData; labels: { removed: string; blank: string; asked: string } }) {
  const en = d.prompts.find((p) => p.lang === "en");
  const hans = d.prompts.find((p) => p.lang === "zh-Hans");
  const hant = d.prompts.find((p) => p.lang === "zh-Hant");
  return (
    <div className="collage-frame" aria-hidden="true">
    <div className="collage">
      <div className="collage-select">
        <i className="h tl" />
        <i className="h tr" />
        <i className="h bl" />
        <i className="h br" />
      </div>
      <div className="slip s-ledger">
        {Array.from({ length: 48 }, (_, i) => (
          <b key={i} className={`t${(i * 7 + (i >> 2)) % 5}`} />
        ))}
      </div>
      {hant && (
        <div className="slip s-vert s-hant" lang="zh-Hant">
          <span>{hant.text}</span>
        </div>
      )}
      {en && (
        <div className="slip s-card" lang="en">
          <small>
            {d.qid} · {labels.asked}
          </small>
          <p>{en.text}</p>
          <em>{d.topic}</em>
        </div>
      )}
      {d.fact && (
        <div className="slip s-fact" lang="en">
          <p>
            {redactWords(d.fact).map((x, i) =>
              x.r ? (
                <span key={i} className="rbar">
                  {x.w}
                </span>
              ) : (
                <span key={i}>{x.w} </span>
              ),
            )}
          </p>
          {d.factSource && <small>{host(d.factSource)}</small>}
        </div>
      )}
      {hans && (
        <div className="slip s-vert s-hans" lang="zh-Hans">
          <span>{hans.text}</span>
        </div>
      )}
      <div className="slip s-404">
        <strong>404</strong>
        <span>{labels.removed}</span>
      </div>
      <div className="slip s-blank" title={labels.blank} />
      <div className="slip s-grid">
        {Array.from({ length: 6 }, (_, r) => (
          <div key={r}>
            {Array.from({ length: 4 }, (_, c) => (
              <span key={c} className={(r * 4 + c) % 3 === 0 ? "on" : ""} />
            ))}
          </div>
        ))}
      </div>
    </div>
    </div>
  );
}

export { Redact };
