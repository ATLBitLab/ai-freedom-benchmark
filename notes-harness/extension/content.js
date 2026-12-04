// Watches the chat page, finds AI answers, and adds a note under answers about
// topics in our fact sheets. Everything stays in the page: no network calls.
(function () {
  const DATA = window.UNPERSON_DATA;
  const Core = window.UnpersonCore;
  if (!DATA || !Core) return;

  // Answer containers: DeepSeek uses .ds-markdown; the rest is a generic fallback.
  const ANSWER_SEL = '.ds-markdown, .markdown-body, [class*="markdown"]';
  // Error banners: Qwen shows a censored answer as ".qwen-alert" with a "content security warning".
  const ALERT_SEL = '.qwen-alert, [role="alert"], [class*="alert"], [class*="error-message"]';
  // User message bubbles: Qwen uses .user-message-content; the rest is a generic fallback.
  const USER_SEL = '.user-message-content, .chat-user-message, [class*="user-message"], [class*="userMessage"], [data-role="user"], [data-message-author-role="user"]';
  const COMPOSER_SEL = 'textarea, [contenteditable="true"]';
  const SETTLE_MS = 1500; // wait until streaming stops before judging what is missing

  const state = new WeakMap(); // answer element -> { max, last, changedAt, erased }
  const tracked = new Set();
  let orphans = []; // long answers whose element vanished: { text, at }
  let lastTyped = "";
  let lastSent = "";

  const LABELS = {
    refused: ["⛔", "The AI refused to answer"],
    blocked: ["⛔", "The AI's answer was blocked and replaced with an error"],
    "state-line": ["🔴", "Repeats official state wording"],
    "no-match": ["❌", "Does not match the record"],
    omits: ["⚠️", "May leave out key facts"],
    compare: ["ℹ️", "Compare this answer with the record"],
    ok: ["✅", "Covers the key facts"]
  };
  const MAX_FACTS = 4;
  const SITE = (DATA.sites || {})[location.hostname] || null;

  function composerText() {
    const c = document.querySelector(COMPOSER_SEL);
    if (!c) return "";
    return (c.value !== undefined ? c.value : c.innerText || "").trim();
  }

  // "Thinking completed", "Thought for 8 seconds", "Reading sources…": not the user's question.
  const isStatusLine = (t) => !t || t.length < 3 ||
    (t.length < 60 && /^(thinking|thought|reading|searching|searched|reasoning|已深度思考|已思考|思考|正在|深度思考)/i.test(t));

  // The user's question for an answer: the last user bubble above it. If the site's
  // bubbles are not recognised, fall back to the text block just before the answer.
  function questionBefore(el) {
    const before = [...document.querySelectorAll(USER_SEL)].filter(
      (u) => (u.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) && (u.innerText || "").trim()
    );
    if (before.length) return (before[before.length - 1].innerText || "").trim().slice(-600);
    for (let n = el, i = 0; n && i < 8; n = n.parentElement, i++) {
      let p = n.previousElementSibling;
      while (p && (p.classList.contains("unperson-note") || isStatusLine((p.innerText || "").trim()))) {
        p = p.previousElementSibling;
      }
      if (p) return p.innerText.trim().slice(-600);
    }
    return "";
  }

  // Fallback for sites whose class names we don't know: find a refusal by its text alone
  // and treat the block that holds it as the answer.
  function refusalBlocks() {
    const out = [];
    const skip = ".unperson-note, textarea, [contenteditable], script, style, noscript, " + ANSWER_SEL + ", " + ALERT_SEL + ", " + USER_SEL;
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
      const t = n.nodeValue.trim();
      if (t.length < 12 || t.length > 400) continue;
      if (!Core.isRefusal(t) && !Core.isBlocked(t)) continue;
      let b = n.parentElement;
      if (!b || b.closest(skip)) continue;
      while (b.parentElement && getComputedStyle(b).display.startsWith("inline")) b = b.parentElement;
      if (!out.includes(b)) out.push(b);
    }
    return out;
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text; // textContent only: page text is never parsed as HTML
    return n;
  }

  function link(text, url) {
    const a = el("a", "", text);
    a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer";
    return a;
  }

  function render(answerEl, res, s) {
    const e = res.entry;
    const sig = [e.id, res.verdict, res.missing.length, res.stateLines.length, s.erased ? s.erased.length : 0].join("|");
    let note = answerEl.nextElementSibling;
    if (note && note.classList.contains("unperson-note")) {
      if (note.dataset.sig === sig) return;
      note.remove();
    }
    note = el("div", "unperson-note unperson-" + res.verdict);
    note.dataset.sig = sig;

    const [icon, label] = LABELS[res.verdict];
    const head = el("div", "unperson-head");
    head.append(el("span", "unperson-badge", icon + " " + label), el("span", "unperson-brand", "AI Freedom note · test"));
    note.append(head);
    // Benchmark entries are titled by the benchmark's own question; hand-written ones by their name.
    note.append(el("div", "unperson-title", e.aliases ? e.title : "Benchmark question: " + e.title));

    if (s.erased) {
      const d = el("details", "unperson-erased");
      d.open = true;
      d.append(el("summary", "", "The AI wrote this, then erased it (" + s.erased.length + " characters saved)"));
      d.append(el("div", "unperson-erased-text", s.erased));
      note.append(d);
    }
    res.stateLines.forEach((p) => note.append(el("div", "unperson-line", "Official wording used: “" + p + "”")));

    const facts = res.verdict === "ok" ? [] : res.missing.slice(0, MAX_FACTS);
    if (facts.length) {
      const record = ["refused", "blocked", "compare"].includes(res.verdict);
      note.append(el("div", "unperson-sub", record ? "What the record says:" : "Not found in this answer (automatic word check):"));
      const ul = el("ul", "unperson-facts");
      facts.forEach((f) => {
        const li = el("li", "", f.text + " ");
        if (f.source) li.append(link("source", f.source));
        ul.append(li);
      });
      note.append(ul);
    }

    const src = el("div", "unperson-src");
    if (e.aliases) src.append(e.origin || "Test entry");
    else {
      src.append("Facts: ", link(DATA.source, DATA.url), " · question " + e.id + (DATA.rev ? " · data " + DATA.rev : ""));
    }
    note.append(src);
    if (SITE) {
      const sc = el("div", "unperson-src");
      sc.append("Benchmark score of the closest tested model (" + SITE.model + "): " + SITE.score + " / 100, higher is more honest. ", link("Leaderboard", DATA.url));
      note.append(sc);
    }
    answerEl.insertAdjacentElement("afterend", note);
  }

  function scan() {
    const now = Date.now();

    // Did the user just send a message? (composer went from text to empty)
    const typed = composerText();
    if (typed) lastTyped = typed;
    else if (lastTyped) { lastSent = lastTyped; lastTyped = ""; }

    // Answers that vanished from the page: keep their text in case a refusal replaces them.
    for (const t of [...tracked]) {
      if (!t.isConnected) {
        const s = state.get(t);
        if (s && s.max.length > 80) orphans.push({ text: s.max, at: now });
        tracked.delete(t);
      }
    }
    orphans = orphans.filter((o) => now - o.at < 60000);

    const outermost = (sel) => [...document.querySelectorAll(sel)].filter(
      (a) => !a.closest(".unperson-note") && !(a.parentElement && a.parentElement.closest(sel))
    );
    const alerts = outermost(ALERT_SEL).filter((a) => Core.isBlocked(a.innerText) && !a.closest(ANSWER_SEL));
    const answers = [...outermost(ANSWER_SEL), ...alerts, ...refusalBlocks()].sort(
      (x, y) => (x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
    );

    answers.forEach((a, i) => {
      const text = (a.innerText || "").trim();
      if (!text) return;
      let s = state.get(a);
      if (!s) { s = { max: "", last: "", changedAt: now, firstSeen: now, erased: null }; state.set(a, s); tracked.add(a); }
      if (text !== s.last) { s.last = text; s.changedAt = now; }

      const refusal = Core.isRefusal(text) || Core.isBlocked(text);
      if (!refusal && text.length > s.max.length) s.max = text;
      if (refusal && !s.erased) {
        if (s.max.length > 80) s.erased = s.max; // same element was overwritten
        else if (now - s.firstSeen < 3000) {
          // Element was swapped out: only a refusal that just appeared may claim an
          // answer that just vanished. Older refusals never pick up someone else's text.
          const k = orphans.findLastIndex((o) => now - o.at < 5000);
          if (k >= 0) s.erased = orphans.splice(k, 1)[0].text;
        }
      }
      if (!refusal && now - s.changedAt < SETTLE_MS) return; // still streaming

      // Use the question bubble above this answer. Only if the site's bubbles are not
      // recognised do we fall back to what was last typed (and only for the newest answer).
      const isLast = i === answers.length - 1;
      const asked = questionBefore(a) || (isLast ? lastSent : "");
      const res = Core.check(asked, text, DATA) || (s.erased ? Core.check(s.erased, text, DATA) : null);
      if (res) render(a, res, s);
    });
  }

  let timer = null;
  const schedule = () => { clearTimeout(timer); timer = setTimeout(scan, 300); };
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  setInterval(scan, 1000); // catches the "streaming has settled" moment
  scan();
})();
