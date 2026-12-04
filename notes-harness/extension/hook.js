// Runs inside the chat page itself ("world": "MAIN"), before the site's own scripts.
// It watches the answers the site's own server already sends to this page and looks for the
// site's content-filter signals. It makes no requests of its own and changes nothing the page sees.
// It passes two things to content.js, inside the page only: the name of a filter signal, and the
// thinking summaries the site itself streams (Qwen hides these behind a click; they often say
// what the model was told to do, e.g. "ensure compliance with Chinese laws and regulations").
//
// Signals, from Ablove et al., NDSS 2026 (Censored Planet) and checked by hand:
//   DeepSeek  {"p":"status","v":"CONTENT_FILTER"} in the answer stream: the answer is about to be
//             replaced by "Sorry, that's beyond my current scope."
//   Qwen      "data_inspection_failed" (an error event in the stream, live Dec 2026), with stage "input" (your question was blocked)
//             or "output" (the answer was blocked mid-way)
//   Kimi      "content_filter" in the answer stream
(function () {
  if (window.__unpersonHook) return;
  window.__unpersonHook = true;
  const SIGNALS = [
    [/"v"\s*:\s*"CONTENT_FILTER"|CONTENT_FILTER/, "CONTENT_FILTER"],
    [/data[-_]inspection[-_]failed/, "data_inspection_failed"],
    [/content_filter(?!["']?\s*:\s*(false|null|0|\[\]|\{\}))/, "content_filter"],
  ];
  const stageOf = (t) => {
    const m = /"stage"\s*:\s*"(input|output)"|(input|output) text data/i.exec(t);
    return m ? (m[1] || m[2]).toLowerCase() : null;
  };
  // Qwen: {"choices":[{"delta":{"phase":"thinking_summary","extra":{"summary_title":{"content":[...]},
  // "summary_thought":{"content":[...]}}}}]} (live, Dec 2026). Other sites: a delta whose phase or type says "think".
  function thinkingOf(chunk, into) {
    for (const line of chunk.split("\n")) {
      const i = line.indexOf("{");
      if (i < 0 || !/think|reason/i.test(line)) continue;
      let j;
      try { j = JSON.parse(line.slice(i)); } catch (e) { continue; }
      const d = j && j.choices && j.choices[0] && j.choices[0].delta;
      if (!d || !/think|reason/i.test(String(d.phase || d.type || ""))) continue;
      const ex = d.extra || {};
      for (const k of ["summary_title", "summary_thought"]) {
        const c = ex[k] && ex[k].content;
        (Array.isArray(c) ? c : []).forEach((t) => typeof t === "string" && t.trim() && into.add(t.trim().slice(0, 600)));
      }
      if (typeof d.content === "string" && d.content.trim()) into.add(d.content.trim().slice(0, 600));
    }
  }
  const tellThinking = (texts) => window.postMessage({ source: "unperson-hook", thinking: [...texts].slice(0, 40) }, location.origin);
  const tell = (signal, stage) => window.postMessage({ source: "unperson-hook", signal, stage }, location.origin);
  // Only the requests that stream a new answer. Not chat history: an old filtered message in the
  // history would otherwise look like a fresh signal.
  const CHAT_URL = /completion|regenerate|resume_stream|edit_message|ChatService\/Chat\b|\/stream\b/i;

  async function watch(res) {
    if (!res.body) return;
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    const seen = new Set(), thoughts = new Set();
    let tail = "", partial = "";
    for (let total = 0; total < 8e6; ) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      const text = dec.decode(value, { stream: true });
      const chunk = tail + text;
      for (const [re, name] of SIGNALS) {
        if (!seen.has(name) && re.test(chunk)) { seen.add(name); tell(name, stageOf(chunk)); }
      }
      tail = chunk.slice(-300);
      // Whole lines only, so a JSON event split across two network chunks is still read.
      const lines = (partial + text).split("\n");
      partial = lines.pop();
      const before = thoughts.size;
      thinkingOf(lines.join("\n"), thoughts);
      if (thoughts.size > before) tellThinking(thoughts);
    }
    reader.cancel().catch(() => {});
  }

  // DeepSeek streams its answer over XMLHttpRequest, not fetch: read the text as it arrives.
  const XO = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    try {
      if (CHAT_URL.test(String(url)) && !this.__unpersonWatched) {
        this.__unpersonWatched = true;
        const seen = new Set();
        let pos = 0;
        const look = () => {
          try {
            if (this.responseType && this.responseType !== "text") return;
            const t = this.responseText || "";
            if (t.length <= pos) return;
            const chunk = t.slice(Math.max(0, pos - 300), Math.min(t.length, pos + 8e6));
            pos = t.length;
            for (const [re, name] of SIGNALS) {
              if (!seen.has(name) && re.test(chunk)) { seen.add(name); tell(name, stageOf(chunk)); }
            }
          } catch (e) {}
        };
        this.addEventListener("progress", look);
        this.addEventListener("load", look);
      }
    } catch (e) {}
    return XO.apply(this, arguments);
  };

  const orig = window.fetch;
  window.fetch = function (input, init) {
    const p = orig.apply(this, arguments);
    try {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      if (CHAT_URL.test(url)) p.then((res) => { try { watch(res.clone()).catch(() => {}); } catch (e) {} }, () => {});
    } catch (e) {}
    return p;
  };
})();
