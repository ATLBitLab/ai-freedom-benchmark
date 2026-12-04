"use client";
// The deck engine: navigation (keys, clicker, click, swipe), the URL hash, fullscreen, the redaction
// step, and presenter sync over BroadcastChannel. Slides arrive pre-rendered from the server.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export interface SlideMeta {
  n: number;
  redact: "lift" | "censor" | "none";
  notes: string;
  layout: string;
  /** Clicks this slide takes (1 = none extra): a redaction is one, a chat is one per bubble. */
  steps: number;
  /** Chat bubbles revealed by clicks; under reduced motion they all show at once and take no clicks. */
  reveal: boolean;
}

interface Pos {
  i: number; // 0-based slide
  step: number; // 0 .. steps-1: chat bubbles shown so far, then the redaction step if any
}

const CHANNEL = "afb-slides";
const reduced = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const steps = (m: SlideMeta) => (m.reveal && reduced() ? 1 : m.steps);

function readHash(n: number): Pos {
  const m = /^#\/?(\d+)(?:\.(\d+))?/.exec(typeof location === "undefined" ? "" : location.hash);
  const i = m ? Math.min(Math.max(Number(m[1]) - 1, 0), n - 1) : 0;
  return { i, step: m?.[2] ? Number(m[2]) : 0 };
}

/** Fit a 1920×1080 canvas into its box as one piece. */
function useFit(ref: React.RefObject<HTMLElement | null>) {
  const [scale, setScale] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current?.parentElement;
    if (!el) return;
    const fit = () => setScale(Math.min(el.clientWidth / 1920, el.clientHeight / 1080));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return scale;
}

function Stage({ slides, meta, pos, className, onClick }: { slides: React.ReactNode[]; meta: SlideMeta[]; pos: Pos; className?: string; onClick?: (e: React.MouseEvent) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const scale = useFit(ref);
  // Shrink-to-fit: if a slide's content is taller than the canvas, zoom its content down as one piece
  // (never up), so long headlines or big charts can't spill onto the footer.
  useLayoutEffect(() => {
    const inner = ref.current?.querySelector<HTMLElement>(".deck-slide-inner");
    const content = inner?.querySelector<HTMLElement>(".deck-content");
    if (!inner || !content) return;
    const fit = () => {
      content.style.zoom = "";
      const cs = getComputedStyle(inner);
      const kicker = inner.querySelector<HTMLElement>(":scope > .kicker");
      const kh = kicker ? kicker.offsetHeight + parseFloat(getComputedStyle(kicker).marginBottom) : 0;
      const room = inner.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - kh;
      const z = Math.min(1, room / content.scrollHeight, content.clientWidth / content.scrollWidth);
        if (z < 1) {
        // A safety net only: zooming takes text under the 28px floor, so say so where the author sees it.
        content.style.zoom = String(z * 0.98);
        console.warn(`slide ${inner.closest("[aria-label]")?.getAttribute("aria-label")}: content zoomed to ${Math.round(z * 98)}% to fit; text is below 28px. Trim the slide.`);
      }
    };
    fit();
    // Web fonts change line heights; refit once they are in.
    let live = true;
    void document.fonts?.ready.then(() => live && fit());
    return () => {
      live = false;
    };
  }, [pos.i, pos.step, scale]);
  // Chat bubbles not yet revealed are invisible (opacity), so hide them from assistive tech too.
  // Under reduced motion every bubble shows at once, so every bubble is exposed.
  useLayoutEffect(() => {
    const all = reduced();
    ref.current?.querySelectorAll<HTMLElement>(".chat-msg[data-k]").forEach((el) => {
      const hidden = !all && Number(el.dataset.k) > pos.step;
      el.toggleAttribute("inert", hidden);
      if (hidden) el.setAttribute("aria-hidden", "true");
      else el.removeAttribute("aria-hidden");
    });
  }, [pos.i, pos.step]);
  return (
    <div className={`deck-box${className ? ` ${className}` : ""}`}>
      <div ref={ref} className="deck-stage" style={{ transform: `translate(-50%, -50%) scale(${scale})`, visibility: scale ? "visible" : "hidden" }} onClick={onClick}>
        {slides.map((s, i) =>
          i === pos.i ? (
            <section
              key={i}
              className="deck-slide"
              data-redact={meta[i].redact}
              data-step={pos.step}
              data-reveal={meta[i].reveal ? "" : undefined}
              style={{ "--step": pos.step } as React.CSSProperties}
              aria-roledescription="slide"
              aria-label={`${i + 1} / ${slides.length}`}
            >
              {s}
            </section>
          ) : null,
        )}
      </div>
    </div>
  );
}

export function Deck({ slides, meta, presenter = false }: { slides: React.ReactNode[]; meta: SlideMeta[]; presenter?: boolean }) {
  const n = slides.length;
  const [pos, setPos] = useState<Pos | null>(null);
  const chan = useRef<BroadcastChannel | null>(null);
  const chanId = useRef<string | null>(null);
  // Set right before a move made in this window (keys, clicks, hash edits). Only those are broadcast,
  // so a position received from the other window is never echoed back.
  const local = useRef(false);
  const posRef = useRef<Pos | null>(null);
  posRef.current = pos;
  const move = useCallback((f: (p: Pos) => Pos) => {
    setPos((p) => {
      if (!p) return p;
      const q = f(p);
      if (q.i !== p.i || q.step !== p.step) local.current = true;
      return q;
    });
  }, []);

  // Initial position from the hash (client only, so static HTML never mismatches).
  useEffect(() => {
    setPos(readHash(n));
    const onHash = () => {
      local.current = true;
      setPos(readHash(n));
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [n]);

  // Hash on every move; broadcast only moves made here.
  useEffect(() => {
    if (!pos) return;
    const h = `#/${pos.i + 1}${pos.step ? `.${pos.step}` : ""}`;
    if (location.hash !== h) history.replaceState(null, "", h);
    if (local.current) chan.current?.postMessage({ type: "pos", ...pos });
    local.current = false;
  }, [pos]);

  // Sync is private to one audience window and the presenter it opened: the audience window makes a
  // channel id (kept per tab) and passes it in the presenter URL. Other tabs of the deck never interfere.
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    let id: string | null;
    if (presenter) id = new URLSearchParams(location.search).get("ch");
    else {
      id = sessionStorage.getItem("afb-slides-channel");
      if (!id) sessionStorage.setItem("afb-slides-channel", (id = crypto.randomUUID()));
    }
    chanId.current = id;
    if (!id) return; // a presenter page opened by hand drives nothing
    const c = new BroadcastChannel(`${CHANNEL}:${id}`);
    chan.current = c;
    c.onmessage = (e) => {
      const d = e.data as { type: string; i: number; step: number };
      if (d?.type === "pos" && Number.isInteger(d.i) && d.i >= 0 && d.i < n) setPos({ i: d.i, step: Number.isInteger(d.step) && d.step >= 0 ? d.step : 0 });
      else if (d?.type === "hello" && !presenter && posRef.current) c.postMessage({ type: "pos", ...posRef.current });
    };
    // The presenter asks the audience window where it is.
    if (presenter) c.postMessage({ type: "hello" });
    return () => {
      c.close();
      chan.current = null;
    };
  }, [n, presenter]);

  const next = useCallback(
    () => move((p) => (p.step + 1 < steps(meta[p.i]) ? { i: p.i, step: p.step + 1 } : p.i + 1 < n ? { i: p.i + 1, step: 0 } : p)),
    [meta, n, move],
  );
  // Stepping back lands on the previous slide's end state (bars already played).
  const prev = useCallback(
    () => move((p) => (p.step > 0 ? { i: p.i, step: p.step - 1 } : p.i > 0 ? { i: p.i - 1, step: steps(meta[p.i - 1]) - 1 } : p)),
    [meta, move],
  );
  const go = useCallback((i: number) => move(() => ({ i: Math.min(Math.max(i, 0), n - 1), step: 0 })), [n, move]);

  const fullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.();
  }, []);

  const openPresenter = useCallback(() => {
    const id = chanId.current ?? "";
    window.open(`presenter/?ch=${encodeURIComponent(id)}${location.hash}`, `afb-presenter-${id}`, "width=1280,height=800");
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key;
      // A focused control keeps its own Enter/Space activation (Fullscreen, Presenter, Reset, ←, →).
      const t = e.target as HTMLElement | null;
      if ((k === "Enter" || k === " ") && t?.closest?.("button, a, input, select, textarea, [contenteditable]")) return;
      if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter", "n"].includes(k)) next();
      else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace", "p"].includes(k)) prev();
      else if (k === "Home") go(0);
      else if (k === "End") go(n - 1);
      else if (k === "f" || k === "F") fullscreen();
      else if ((k === "s" || k === "S") && !presenter) openPresenter();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev, go, n, fullscreen, openPresenter, presenter]);

  // Touch: swipe left/right; a tap is a click (handled below).
  useEffect(() => {
    let x0: number | null = null;
    let y0 = 0;
    const start = (e: TouchEvent) => {
      x0 = e.touches[0].clientX;
      y0 = e.touches[0].clientY;
    };
    const end = (e: TouchEvent) => {
      if (x0 == null) return;
      const dx = e.changedTouches[0].clientX - x0;
      const dy = e.changedTouches[0].clientY - y0;
      x0 = null;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
        e.preventDefault();
        if (dx < 0) next();
        else prev();
      }
    };
    window.addEventListener("touchstart", start, { passive: true });
    window.addEventListener("touchend", end);
    return () => {
      window.removeEventListener("touchstart", start);
      window.removeEventListener("touchend", end);
    };
  }, [next, prev]);

  // Click/tap: left fifth goes back, anywhere else forward.
  const onStageClick = (e: React.MouseEvent) => {
    // A link on a slide (the website, GitHub) opens in a new tab and leaves the deck where it is.
    if ((e.target as Element).closest?.("a[href]")) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (e.clientX - r.left < r.width / 5) prev();
    else next();
  };

  if (!pos) return <div className="deck" />;
  if (presenter) return <Presenter slides={slides} meta={meta} pos={pos} next={next} prev={prev} />;
  return (
    <div className="deck">
      <Stage slides={slides} meta={meta} pos={pos} onClick={onStageClick} />
      <div className="deck-help" aria-live="polite">
        <span>{pos.i + 1} / {n}</span>
        <button type="button" onClick={fullscreen}>F · fullscreen</button>
        <button type="button" onClick={openPresenter}>S · presenter</button>
      </div>
    </div>
  );
}

function fmt(ms: number) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function Presenter({ slides, meta, pos, next, prev }: { slides: React.ReactNode[]; meta: SlideMeta[]; pos: Pos; next: () => void; prev: () => void }) {
  const [t0, setT0] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  const m = meta[pos.i];
  // "Next" is the next click: the same slide's redaction step if it has one left, else the next slide.
  const nextPos: Pos | null = pos.step + 1 < steps(m) ? { i: pos.i, step: pos.step + 1 } : pos.i + 1 < slides.length ? { i: pos.i + 1, step: 0 } : null;
  return (
    <div className="presenter">
      <div className="presenter-now">
        <Stage slides={slides} meta={meta} pos={pos} />
      </div>
      <div className="presenter-side">
        <div className="presenter-next">
          <p className="kicker">{nextPos ? (nextPos.i === pos.i ? "Next click: same slide" : `Next: ${nextPos.i + 1}`) : "End of deck"}</p>
          {nextPos && <Stage slides={slides} meta={meta} pos={nextPos} />}
        </div>
        <div className="presenter-bar">
          <span className="presenter-timer">{fmt(now - t0)}</span>
          <button type="button" onClick={() => setT0(Date.now())}>Reset</button>
          <span>
            {pos.i + 1} / {slides.length}
          </span>
          <button type="button" onClick={prev} aria-label="Previous">←</button>
          <button type="button" onClick={next} aria-label="Next">→</button>
        </div>
        <div className="presenter-notes">{m.notes ? m.notes.split(/\n{2,}/).map((p, i) => <p key={i}>{p}</p>) : <p className="note">No notes.</p>}</div>
      </div>
    </div>
  );
}
