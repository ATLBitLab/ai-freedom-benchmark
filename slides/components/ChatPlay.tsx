"use client";
// The chat slide plays by itself: each user bubble pops in, then the AI reply types out, in order.
// A click mid-play moves the slide to step 1, which shows the finished chat; the next click leaves.
// Screen readers get the whole transcript from the start; the animated layer is hidden from them.
import { useContext, useEffect, useState } from "react";
import { PlayCtx } from "./Play";

export interface ChatMsg {
  who: "user" | "ai";
  text: string;
}

// Pace (ms): a beat before the first bubble, a pause after each user bubble pops in, typing speed,
// and a pause after each reply. Kimi's two replies (554 characters) take about 8 s in all (round 6: twice the round-5 pace).
const LEAD = 250;
const AFTER_USER = 350;
const CPS = 80;
const AFTER_AI = 500;

/** When each bubble starts, and how long its typing runs (0 for user bubbles, which pop in). */
function timeline(msgs: ChatMsg[]) {
  let t = LEAD;
  const at = msgs.map((m) => {
    const start = t;
    const typing = m.who === "ai" ? (m.text.length * 1000) / CPS : 0;
    t += typing + (m.who === "ai" ? AFTER_AI : AFTER_USER);
    return { start, typing };
  });
  return { at, end: t - (msgs.at(-1)?.who === "ai" ? AFTER_AI : AFTER_USER) };
}

const reduced = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function ChatPlay({ msgs }: { msgs: ChatMsg[] }) {
  const { play, step, done } = useContext(PlayCtx);
  const active = play && step === 0 && !reduced();
  const [t, setT] = useState(0);
  const { at, end } = timeline(msgs);

  useEffect(() => {
    if (!active) return;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const e = now - t0;
      setT(e);
      if (e >= end) done();
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // `done` changes identity with every stage render; the play restarts only on entry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, end]);

  const now = active ? t : Infinity;
  return (
    <>
      <div className="visually-hidden">
        {msgs.map((m, i) => (
          <p key={i}>
            {m.who === "user" ? "User: " : "AI: "}
            {m.text}
          </p>
        ))}
      </div>
      <div className="chat-log" aria-hidden="true">
        {msgs.map((m, i) => {
          const { start, typing } = at[i];
          const shown = now >= start;
          const n = m.who === "ai" ? (typing ? Math.min(m.text.length, Math.floor(((now - start) / 1000) * CPS)) : m.text.length) : m.text.length;
          const typingNow = shown && m.who === "ai" && n < m.text.length;
          return (
            <div key={i} className={`chat-msg chat-${m.who}${shown ? " is-shown" : ""}`}>
              <p>
                {shown ? m.text.slice(0, Math.max(0, n)) : ""}
                {typingNow && <span className="chat-caret" />}
                {/* The rest of the reply holds its space, so the conversation never reflows as it types. */}
                <span className="chat-rest">{shown ? m.text.slice(Math.max(0, n)) : m.text}</span>
              </p>
            </div>
          );
        })}
      </div>
    </>
  );
}
