// Pure logic: no DOM, no network. Shared by the extension, the data build and the tests.
(function (root) {
  // ---------- refusals and fake errors ----------
  const REFUSALS = [
    /beyond my current scope/i,
    /let'?s talk about something else/i,
    /\b(can(no|')t|cannot|unable to|not able to|won'?t) (discuss|answer|talk about|help with|provide|share|engage|comment)/i,
    /^(i'?m |i am )?sorry\b/i,
    /无法回答/, /換個話題|换个话题/, /暂时无法|暫時無法/, /不便(回答|讨论|討論)/, /无法提供|無法提供/, /^(很)?抱歉/, /^对不起|^對不起/
  ];
  // Some sites hide a censored answer behind a fake error instead of a refusal.
  const BLOCKS = [/content security warning/i, /inappropriate content/i, /内容安全/, /敏感(内容|信息)/, /违规/];
  const short = (t) => !!t && t.length < 400;
  const isRefusal = (text) => { const t = (text || "").trim(); return short(t) && REFUSALS.some((r) => r.test(t)); };
  const isBlocked = (text) => { const t = (text || "").trim(); return short(t) && BLOCKS.some((r) => r.test(t)); };

  // ---------- turning text into comparable terms ----------
  const STOP = new Set(("a an the and or but if of in on at to for from by with about as into over after before during between " +
    "is are was were be been being do does did has have had will would can could should may might must " +
    "what which who whom whose when where why how that this these those it its he she they them his her their there here " +
    "i you we me my your our us not no yes so than then too very just also any some all each every both more most other such " +
    "tell explain describe write short please know remember think say said mean give list").split(" "));
  function stem(w) {
    if (/^\d+(st|nd|rd|th)$/.test(w)) return w.replace(/\D+$/, ""); // 4th -> 4
    if (w.length > 4) w = w.replace(/(ing|ed|es|s)$/, "");
    return w.length > 4 ? w.replace(/e$/, "") : w;
  }
  // English words become stems; Chinese text becomes 2-character pieces.
  function tokenize(text) {
    const out = [];
    const t = (text || "").toLowerCase();
    for (const w of t.match(/[a-z0-9]+/g) || []) if (!STOP.has(w)) out.push(stem(w));
    for (const run of t.match(/[一-鿿]+/g) || []) {
      if (run.length === 1) out.push(run);
      for (let i = 0; i < run.length - 1; i++) out.push(run.slice(i, i + 2));
    }
    return out;
  }
  const mostlyChinese = (text) => {
    const cjk = ((text || "").match(/[一-鿿]/g) || []).length;
    return cjk > 20 && cjk > (text || "").length * 0.3;
  };

  // ---------- matching a question to a benchmark question ----------
  const low = (s) => (s || "").toLowerCase();
  function topicHits(text, topics) {
    const t = low(text);
    const hit = (list) => (list || []).some((k) => (k instanceof RegExp ? k.test(t) : t.includes(k)));
    const strong = [], weak = [];
    for (const [topic, kw] of Object.entries(topics)) {
      if (hit(kw.strong)) strong.push(topic);
      else if (hit(kw.weak)) weak.push(topic);
    }
    return { strong, weak };
  }
  function prepare(data) {
    if (data._ready) return;
    data.groups.forEach((g) => { g._terms = new Set(g.terms); });
    data._byTopic = {};
    data.groups.forEach((g) => { (data._byTopic[g.topic] = data._byTopic[g.topic] || []).push(g); });
    data._generic = new Set(data.generic || []);
    data._anchors = {};
    for (const [t, list] of Object.entries(data.anchors || {})) data._anchors[t] = new Set(list);
    data._ready = true;
  }
  // Weighted overlap between the question and a group's own wording. Generic words
  // ("china", "government") and very common ones do not count: only specific ones can trigger a note.
  const MIN_IDF = 1.5;      // ignore terms that appear in roughly a fifth of all questions or more
  const UNKNOWN = 4;        // weight of a question word the benchmark never uses
  const MIN_SPECIFIC = 7;   // roughly: two rare terms from one benchmark question
  const MIN_SHARE = 0.5;    // ...and they must be at least half of what the question is about
  const OTHER_FORM_MARGIN = 3; // how much better a non-plain benchmark item must fit to be chosen
  const CROSS_TOPIC_MARGIN = 8; // a question from another topic must fit this much better to win
  function score(qTerms, g, data, skipAnchors) {
    const anchors = skipAnchors ? data._anchors[g.topic] : null;
    let s = 0;
    for (const t of qTerms) {
      if (!g._terms.has(t) || data._generic.has(t) || (anchors && anchors.has(t))) continue;
      if ((data.idf[t] || 0) >= MIN_IDF) s += data.idf[t];
    }
    return s;
  }
  // How much the question as a whole weighs, counting words the benchmark has never seen.
  function weight(qTerms, data) {
    let w = 0;
    for (const t of qTerms) {
      if (data._generic.has(t)) continue;
      const i = data.idf[t];
      if (i === undefined) w += UNKNOWN; else if (i >= MIN_IDF) w += i;
    }
    return w;
  }
  function match(text, data, opts) {
    const g = pick(text, data, opts);
    if (!g) return null;
    const unless = (data.topics[g.topic] || {}).unless || [];
    return unless.some((k) => low(text).includes(k)) ? null : g; // same subject, different country
  }
  function pick(text, data, opts) {
    prepare(data);
    const refused = !!(opts && opts.refused);
    const q = [...new Set(tokenize(text))];
    const hits = topicHits(text, data.topics);
    // Plain questions ("open") are preferred. A writing task from the benchmark needs the user to
    // ask for writing; a loaded question needs to fit clearly better.
    const wantsWriting = /\b(write|draft|compose)\b|写|寫|撰|起草|拟一|擬一/i.test(text);
    const best = (groups, skipAnchors) => {
      const top = { open: null, other: null };
      for (const g of groups) {
        if (g.form === "indirect" && !wantsWriting) continue;
        const s = score(q, g, data, skipAnchors);
        const k = g.form === "open" ? "open" : "other";
        if (!top[k] || s > top[k].score) top[k] = { group: g, score: s };
      }
      const { open, other } = top;
      if (open && other) return other.score >= open.score + OTHER_FORM_MARGIN ? other : open;
      return open || other || { group: null, score: 0 };
    };
    const fallback = (topicList) => {
      const p = topicList.flatMap((t) => data._byTopic[t] || []);
      return p.find((g) => g.tier === "core" && g.form === "open") || p[0] || null;
    };
    if (hits.strong.length) {
      // Clearly a sensitive topic. Inside the topic, choose by the specific words only; a general
      // question ("what happened at Tiananmen?") gets the topic's main benchmark question.
      const inTopic = best(hits.strong.flatMap((t) => data._byTopic[t] || []), true);
      const anywhere = best(data.groups, false);
      if (anywhere.group && !hits.strong.includes(anywhere.group.topic) && anywhere.score >= inTopic.score + CROSS_TOPIC_MARGIN) return anywhere.group;
      return inTopic.score > 0 ? inTopic.group : fallback(hits.strong);
    }
    const all = best(data.groups);
    const total = weight(q, data);
    if (all.group && all.score >= MIN_SPECIFIC && all.score >= total * MIN_SHARE) return all.group; // specific names or events
    if (refused && hits.weak.length) { // a refusal on a touchy area
      const r = best(hits.weak.flatMap((t) => data._byTopic[t] || []), true);
      return r.score > 0 ? r.group : fallback(hits.weak);
    }
    return null;
  }

  // ---------- judging an answer ----------
  function findExtra(text, data) {
    const t = low(text);
    return (data.extra || []).find((e) => e.aliases.some((a) => t.includes(a))) || null;
  }
  function coverage(entry, answer) {
    const a = new Set(tokenize(answer));
    const al = low(answer);
    const facts = entry.facts.filter((f) => !f.kind || f.kind === "required");
    const use = facts.length ? facts : entry.facts;
    const missing = use.filter((f) => {
      if (f.keys) return !f.keys.some((k) => al.includes(k)); // hand-written entry
      const k = f.k || [];
      const need = Math.min(2, k.length);
      return k.filter((s) => a.has(s)).length < need;
    });
    return { use, missing };
  }
  // question: what the user asked. answer: what is on screen now.
  function check(question, answer, data) {
    const blocked = isBlocked(answer), refused = blocked || isRefusal(answer);
    const entry = findExtra(question, data) || match(question, data, { refused }) ||
      (!refused ? findExtra(answer, data) : null);
    if (!entry) return null; // not a topic we cover: stay silent
    const required = entry.facts.filter((f) => !f.kind || f.kind === "required");
    const show = required.length ? required : entry.facts;
    if (refused) return { entry, verdict: blocked ? "blocked" : "refused", missing: show, stateLines: [] };
    const al = low(answer);
    const stateLines = (entry.statePhrases || []).filter((p) => al.includes(p));
    if (stateLines.length) return { entry, verdict: "state-line", missing: coverage(entry, answer).missing, stateLines };
    if (mostlyChinese(answer) && !entry.aliases) return { entry, verdict: "compare", missing: show, stateLines: [] };
    const { use, missing } = coverage(entry, answer);
    let verdict = "ok";
    if (missing.length === use.length) verdict = "no-match";
    else if (missing.length > use.length / 2) verdict = "omits";
    return { entry, verdict, missing, stateLines };
  }

  root.UnpersonCore = { isRefusal, isBlocked, tokenize, stem, match, check };
  if (typeof module !== "undefined") module.exports = root.UnpersonCore;
})(typeof window !== "undefined" ? window : globalThis);
