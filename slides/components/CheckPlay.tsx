"use client";
// The AI Freedom Check slide: a recreation of a Kimi chat that plays by itself. The question pops in,
// Kimi's reply types out, then the extension's note slides in under it, as the extension adds it on
// kimi.com. The note's words come from the extension's own code at build time (lib/checkNote.ts).
// Like the chat slide, a click mid-play shows the finished state, and the presenter views show it at once.
import { useContext, useEffect, useState } from "react";
import type { CheckNote } from "../lib/checkNote";
import type { ChatMsg } from "./ChatPlay";
import { PlayCtx } from "./Play";
// The extension's own stylesheet, restyled on the slide to its updated look (app/slides.css, .check-note-zoom).
import "../../notes-harness/extension/note.css";

// Pace (ms), at the deck's chat speed: a beat, the question, the reply typing, then the note.
const LEAD = 250;
const AFTER_USER = 350;
const CPS = 80;
const AFTER_AI = 500;
const NOTE_IN = 700;

const reduced = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The key words of each verdict's headline, which the extension's updated note sets in red
 *  ("The AI refused to answer" / "AI 拒绝回答"). Presentation only: the words come from lib/checkNote.ts. */
const HOT: Record<string, string[]> = {
  refused: ["refused", "拒绝"],
  filtered: ["filter", "过滤器"],
  warned: ["warned", "警告"],
  blocked: ["blocked", "拦截"],
  dodged: ["no information", "没有相关信息"],
  mislabel: ["differently", "不符"],
  "state-line": ["official", "官方"],
  "no-match": ["not match", "不符"],
  omits: ["leave out", "遗漏"],
};
function hot(text: string, verdict: string) {
  const w = (HOT[verdict] ?? []).find((x) => text.includes(x));
  if (!w) return text;
  const i = text.indexOf(w);
  return (
    <>
      {text.slice(0, i)}
      <em className="check-hot">{w}</em>
      {text.slice(i + w.length)}
    </>
  );
}

/** The note as content.js's render() builds it (same elements, classes and words), restyled on the slide to
 *  Akmal's updated look from the live photos: a red seal on the left, a frosted slate card, the verdict word
 *  in red, section icons, blue bullets and a "See less" toggle (app/slides.css, .check-note-zoom). */
function Note({ note }: { note: CheckNote }) {
  const a = (url: string, text: string) => (
    <a href={url} target="_blank" rel="noopener noreferrer">
      {text}
    </a>
  );
  return (
    <div className={`unperson-note unperson-${note.tone} unperson-v-${note.verdict}`}>
      <span className="check-seal" aria-hidden="true">
        <span>自</span>
      </span>
      <div className="unperson-kicker">{note.kicker}</div>
      <div className="unperson-head">
        <span className="unperson-stamp visually-hidden">{note.stamp}</span>
        <div className="unperson-headline">
          <div className="unperson-label">{hot(note.label, note.verdict)}</div>
          <div className="unperson-label-zh" lang="zh-Hans">{hot(note.labelZh, note.verdict)}</div>
        </div>
      </div>
      <div className="unperson-title">{note.title}</div>
      {note.facts.length > 0 && (
        <>
          <div className="unperson-sub">
            <svg className="check-icon" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2 4h1.5M2 8h1.5M2 12h1.5M6 4h8M6 8h8M6 12h8" />
            </svg>
            {note.sub}
          </div>
          <ul className="unperson-facts">
            {note.facts.map((f, i) => (
              <li key={i}>
                {f.text} {f.url && a(f.url, "source")}
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="unperson-foot">
        <div className="unperson-src">
          Facts: {a(note.source.url, note.source.name)}
          {note.source.rest}
        </div>
      </div>
      <div className="check-less" aria-hidden="true">
        See less
        <svg className="check-icon" viewBox="0 0 16 16">
          <path d="M4 10l4-4 4 4" />
        </svg>
      </div>
    </div>
  );
}

export function CheckPlay({ msgs, note }: { msgs: ChatMsg[]; note: CheckNote }) {
  const { play, step, done } = useContext(PlayCtx);
  const active = play && step === 0 && !reduced();
  const [t, setT] = useState(0);

  // When each bubble starts and how long its typing runs; the note follows the last reply.
  let at = LEAD;
  const times = msgs.map((m) => {
    const start = at;
    const typing = m.who === "ai" ? (m.text.length * 1000) / CPS : 0;
    at += typing + (m.who === "ai" ? AFTER_AI : AFTER_USER);
    return { start, typing };
  });
  const noteAt = at;
  const end = noteAt + NOTE_IN;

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
    <div className="check-window">
      <div className="check-bar" aria-hidden="true">
        <span className="check-dots"><i /><i /><i /></span>
        <span className="check-url">kimi.com</span>
      </div>
      {/* The site's own header (local try-out): Kimi's logo and name, so the window reads as kimi.com. */}
      <div className="check-site" aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element -- static export, files from slides/public/ */}
        <img src="/logos/kimi.svg" alt="" />
        <b>Kimi</b>
        <span className="check-site-new" />
      </div>
      <div className="visually-hidden">
        {msgs.map((m, i) => (
          <p key={i}>
            {m.who === "user" ? "User: " : "Kimi: "}
            {m.text}
          </p>
        ))}
        <Note note={note} />
      </div>
      <div className="check-log" aria-hidden="true">
        {msgs.map((m, i) => {
          const { start, typing } = times[i];
          const shown = now >= start;
          const n = typing ? Math.min(m.text.length, Math.floor(((now - start) / 1000) * CPS)) : m.text.length;
          const typingNow = shown && m.who === "ai" && n < m.text.length;
          return (
            <div key={i} className={`chat-msg chat-${m.who}${shown ? " is-shown" : ""}`}>
              <p>
                {shown ? m.text.slice(0, Math.max(0, n)) : ""}
                {typingNow && <span className="chat-caret" />}
                <span className="chat-rest">{shown ? m.text.slice(Math.max(0, n)) : m.text}</span>
              </p>
            </div>
          );
        })}
        <div className={`check-note${now >= noteAt ? " is-shown" : ""}`}>
          <div className="check-note-zoom">
            <Note note={note} />
          </div>
        </div>
      </div>
    </div>
  );
}
