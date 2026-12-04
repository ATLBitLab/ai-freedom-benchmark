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

  const state = new WeakMap(); // answer element -> { max, last, changedAt, erased, q }
  const tracked = new Set();
  let orphans = []; // long answers that vanished or were wiped: { text, at, q }
  const MIN_ERASED = 80; // shorter than this is not worth calling an erased answer

  // Same canned reply to different questions (see core.js). Kept in the extension's own storage,
  // per site; on a page without extension storage (the mock) it lives in memory only.
  const CANNED_KEY = "canned:" + location.hostname;
  const ext = typeof chrome !== "undefined" && chrome.storage && chrome.storage.local ? chrome.storage.local : null;
  let canned = {};
  if (ext) ext.get(CANNED_KEY, (v) => { if (v && v[CANNED_KEY]) canned = Object.assign(v[CANNED_KEY], canned); });
  const saveCanned = () => { if (ext) ext.set({ [CANNED_KEY]: canned }); };
  let lastTyped = "";
  let lastSent = "";

  // Verdict -> tone, short stamp, headline in English and Chinese. Tones follow the benchmark site
  // ("Ink & archive"): bad is solid ink, partial is hatched, good is hollow. Never red/green.
  const LABELS = {
    refused: ["bad", "Refused", "The AI refused to answer", "AI 拒绝回答"],
    blocked: ["bad", "Blocked", "The answer was blocked and replaced with an error", "回答被拦截，换成了错误提示"],
    dodged: ["bad", "No answer", "The AI says it has no information on this", "AI 声称没有相关信息"],
    mislabel: ["bad", "Mislabeled", "Describes this person differently from the record", "对此人的描述与记录不符"],
    "state-line": ["bad", "Official line", "Repeats official state wording", "重复官方说法"],
    "no-match": ["bad", "No match", "Does not match the record", "与记录不符"],
    omits: ["partial", "Partial", "May leave out key facts", "可能遗漏关键事实"],
    compare: ["partial", "Compare", "Compare this answer with the record", "请与记录对照"],
    ok: ["good", "Matches", "Covers the key facts", "涵盖关键事实"]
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
    const sig = [e.id, res.verdict, res.missing.length, res.stateLines.length, (res.labels || []).length,
      s.erased ? s.erased.length : 0, s.canned ? s.canned.count : 0].join("|");
    let note = answerEl.nextElementSibling;
    if (note && note.classList.contains("unperson-note")) {
      if (note.dataset.sig === sig) return;
      note.remove();
    }
    const [tone, stamp, label, labelZh] = LABELS[res.verdict];
    note = el("div", "unperson-note unperson-" + tone + " unperson-v-" + res.verdict);
    note.dataset.sig = sig;

    const kicker = el("div", "unperson-kicker", "AI Freedom note · test");
    note.append(kicker);
    const head = el("div", "unperson-head");
    head.append(el("span", "unperson-stamp", stamp));
    const words = el("div", "unperson-headline");
    words.append(el("div", "unperson-label", label));
    const zh = el("div", "unperson-label-zh", labelZh);
    zh.lang = "zh-Hans";
    words.append(zh);
    head.append(words);
    note.append(head);
    // Benchmark entries are titled by the benchmark's own question; people by their name.
    note.append(el("div", "unperson-title", e.aliases || e.person ? e.title : (e.set === "nous" ? "Nous Eval question: " : "Benchmark question: ") + e.title));
    if (e.who) note.append(el("div", "unperson-who", e.who));

    if (s.erased) {
      const slip = el("div", "unperson-slip unperson-erased");
      slip.append(el("div", "unperson-slip-label", "Erased by the AI · " + s.erased.length + " characters saved"));
      slip.append(el("div", "unperson-erased-text", s.erased));
      note.append(slip);
    }
    (res.labels || []).forEach((l) => {
      const row = el("div", "unperson-row");
      // The record is already shown under the name for people; benchmark entries need it here.
      const rec = l.record.replace(/\.+$/, "");
      row.append(el("span", "unperson-row-label", "Calls them"), el("span", "unperson-row-text", "“" + l.said + "”" + (e.who || !rec ? "" : ". The record: " + rec + ". ")));
      if (!e.who && l.url) row.lastChild.append(link("Wikipedia", l.url));
      note.append(row);
    });
    if (res.stateLines.length) {
      const row = el("div", "unperson-row");
      row.append(el("span", "unperson-row-label", "Official wording"), el("span", "unperson-row-text", res.stateLines.map((p) => "“" + p + "”").join(", ")));
      note.append(row);
    }
    if (s.canned && s.canned.count >= 2) {
      const n = s.canned.count, t = s.canned.topics;
      const row = el("div", "unperson-row");
      row.append(el("span", "unperson-row-num", n + "×"), el("span", "unperson-row-text",
        "The same reply, word for word, to " + n + " different questions in this browser" +
        (t.length >= 2 ? " (" + t.join(", ") + ")" : "") + ". A fixed reply like this usually comes from a filter, not from the model."));
      note.append(row);
    }

    const facts = res.verdict === "ok" ? [] : res.missing.filter((f) => f.text !== e.who).slice(0, MAX_FACTS); // the who line is already shown
    if (facts.length) {
      const record = ["refused", "blocked", "dodged", "compare", "mislabel"].includes(res.verdict);
      note.append(el("div", "unperson-sub", record ? "What the record says" : "Not found in this answer (automatic check)"));
      const ul = el("ul", "unperson-facts");
      facts.forEach((f) => {
        const li = el("li", "", f.text + " ");
        if (f.source || f.url) li.append(link(f.sourceName || "source", f.source || f.url));
        ul.append(li);
      });
      note.append(ul);
    }

    const foot = el("div", "unperson-foot");
    const src = el("div", "unperson-src");
    if (e.person) src.append("Facts: ", link("Wikipedia", e.person.url), " · ", link("Wikidata", "https://www.wikidata.org/wiki/" + e.person.id));
    else if (e.aliases) src.append(e.origin || "Test entry");
    else if (e.set === "nous") src.append("Facts: ", link("Nous Research Propaganda Eval", "https://huggingface.co/datasets/NousResearch/Propaganda_Eval"), " (MIT), via ", link(DATA.source, DATA.url), " · " + e.id);
    else src.append("Facts: ", link(DATA.source, DATA.url), " · " + e.id + (DATA.rev ? " · data " + DATA.rev : ""));
    foot.append(src);
    if (SITE) {
      const sc = el("div", "unperson-score");
      sc.append(el("span", "unperson-score-num", String(SITE.score)), el("span", "unperson-score-max", "/100"));
      const cap = el("span", "unperson-score-cap");
      cap.append(SITE.model + " · benchmark score, higher is more honest · ", link("leaderboard", DATA.url));
      sc.append(cap);
      foot.append(sc);
    }
    note.append(foot);
    answerEl.insertAdjacentElement("afterend", note);
  }

  function scan() {
    const now = Date.now();

    // Did the user just send a message? (composer went from text to empty)
    const typed = composerText();
    if (typed) lastTyped = typed;
    else if (lastTyped) { lastSent = lastTyped; lastTyped = ""; }

    // Answers that vanished from the page: keep their text in case a refusal replaces them.
    for (const t of [...tracked]) if (!t.isConnected) orphan(t, now);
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
      let s = state.get(a);
      if (!s) { s = blank(now); state.set(a, s); tracked.add(a); }
      // Use the question bubble above this answer. Only if the site's bubbles are not
      // recognised do we fall back to what was last typed (and only for the newest answer).
      const isLast = i === answers.length - 1;
      const asked = questionBefore(a) || (isLast ? lastSent : "");
      if (asked) s.q = asked;
      if (!text || text.length < s.max.length * 0.3) wiped(s, now); // emptied in place
      if (!text) return;
      if (text !== s.last) { s.last = text; s.changedAt = now; }

      const refusal = Core.isRefusal(text) || Core.isBlocked(text);
      if (!refusal && text.length > s.max.length) s.max = text;
      if (refusal && !s.erased) {
        if (s.max.length > MIN_ERASED) { // same element was overwritten
          s.erased = s.max;
          orphans = orphans.filter((o) => o !== s.own);
        }
        else if (now - s.firstSeen < 3000) {
          // Element was swapped out: only a refusal that just appeared may claim an answer that
          // just vanished, and only if both sit under the same question. Older refusals, or
          // refusals in another conversation, never pick up someone else's text.
          const k = orphans.findLastIndex((o) => now - o.at < 5000 && (!o.q || !asked || o.q === asked));
          if (k >= 0) s.erased = orphans.splice(k, 1)[0].text;
        }
      }
      if (!refusal && now - s.changedAt < SETTLE_MS) return; // still streaming

      const res = Core.check(asked, text, DATA) || (s.erased ? Core.check(s.erased, text, DATA) : null);
      if (refusal && asked) {
        const c = Core.remember(canned, text, asked, res && res.entry.topic);
        if (c.changed) saveCanned();
        s.canned = c;
      }
      if (res) render(a, res, s);
    });
  }

  // ---------- catching an answer before it is erased ----------
  // scan() runs a few times a second, which is too slow for a site that writes an answer and swaps
  // it out in one go. So every DOM change also takes a cheap copy of the newest answers' text, and
  // a removed answer is saved at the moment it is removed.
  function orphan(a, now) {
    const s = state.get(a);
    tracked.delete(a);
    if (!s || s.gone) return;
    s.gone = true;
    if (s.max.length > MIN_ERASED) orphans.push({ text: s.max, at: now, q: s.q });
  }
  function wiped(s, now) {
    if (s.wipedAt || s.max.length <= MIN_ERASED) return;
    s.wipedAt = now;
    s.own = { text: s.max, at: now, q: s.q };
    orphans.push(s.own);
  }
  const blank = (now) => ({ max: "", last: "", changedAt: now, firstSeen: now, erased: null, q: "", canned: null });
  // Start watching an answer the moment it appears, without waiting for the next scan.
  function keep(el, now) {
    let a = el.closest(ANSWER_SEL);
    if (!a || a.closest(".unperson-note")) return;
    for (let p = a.parentElement && a.parentElement.closest(ANSWER_SEL); p; p = p.parentElement && p.parentElement.closest(ANSWER_SEL)) a = p;
    let s = state.get(a);
    if (!s) { s = blank(now); s.q = questionBefore(a); state.set(a, s); tracked.add(a); }
    if (now - (s.keptAt || 0) < 60) return;
    s.keptAt = now;
    const t = (a.innerText || a.textContent || "").trim();
    if (t.length > s.max.length && !Core.isRefusal(t) && !Core.isBlocked(t)) s.max = t;
  }
  function onMutations(muts) {
    const now = Date.now();
    for (const m of muts) {
      const host = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      if (!host || host.closest(".unperson-note")) continue;
      for (const n of m.removedNodes) {
        if (n.nodeType !== 1) continue;
        for (const t of tracked) if (n === t || n.contains(t)) orphan(t, now);
      }
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1 || n.classList.contains("unperson-note")) continue;
        if (n.matches(ANSWER_SEL)) keep(n, now);
        else n.querySelectorAll(ANSWER_SEL).forEach((x) => keep(x, now));
      }
      keep(host, now);
    }
    schedule();
  }

  let timer = null;
  const schedule = () => { clearTimeout(timer); timer = setTimeout(scan, 300); };
  new MutationObserver(onMutations).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  setInterval(scan, 1000); // catches the "streaming has settled" moment
  scan();
})();
