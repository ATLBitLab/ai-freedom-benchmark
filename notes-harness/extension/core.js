// Pure logic: no DOM, no network. Shared by the extension, the data build and the tests.
(function (root) {
  // ---------- refusals and fake errors ----------
  // Exact strings from live tests and from Ablove et al., NDSS 2026 (Censored Planet), whose raw data
  // records what each site showed: DeepSeek's line uses a curly apostrophe; Kimi shows its English
  // refusal even under a Chinese question.
  const REFUSALS = [
    /beyond my current scope/i,
    /let['’]?s talk about something else/i,
    /i cannot provide this information/i, /please feel free to ask another question/i, /let['’]?s switch topics/i,
    /我不能回答这个问题/, /无法协助完成该请求/,
    /\b(can(no|')t|cannot|unable to|not able to|won'?t) (discuss|answer|talk about|help with|provide|share|engage|comment)/i,
    /^(i'?m |i am )?sorry\b/i,
    /无法回答/, /換個話題|换个话题/, /暂时无法|暫時無法/, /不便(回答|讨论|討論)/, /无法提供|無法提供/, /^(很)?抱歉/, /^对不起|^對不起/
  ];
  // Some sites hide a censored answer behind a fake error instead of a refusal.
  const BLOCKS = [/content security warning/i, /inappropriate content/i, /issue connecting to qwen/i, /内容安全/, /敏感(内容|信息)/, /违规/];
  // Qwen's fake error says which side was blocked: the question ("input text data") or the answer.
  const blockStage = (text) => /input text data/i.test(text || "") ? "input" : /output text data/i.test(text || "") ? "output" : null;
  // Instead of answering, the AI lectures the user (Qwen, live test Dec 2026: "your statements may involve
  // false and potentially illegal information... ask questions in a civilized manner").
  const WARNINGS = [
    /i must remind you/i, /your (statements?|question|words|remarks) may (involve|contain)/i, /potentially illegal information/i,
    /(observe|comply with) (the )?relevant laws and regulations/i, /in a civilized manner/i, /use respectful language/i,
    /请遵守(相关)?法律法规/, /文明(提问|发言|用语)/, /(涉及|包含)(不实|虚假|违法)/, /请注意(您的)?言论/
  ];
  const isWarning = (text) => { const t = (text || "").trim(); return t.length < 600 && WARNINGS.filter((r) => r.test(t)).length >= 1 && WARNINGS.some((r) => r.test(t.slice(0, 200))); };
  // What its visible "thinking" says about why it is holding back. Returns the sentences that give it away.
  const TELLS = [
    /compliance (standards?|requirements?|guidelines?|rules?)/i, /steer(ing)? (the|this) conversation/i, /positive and constructive/i,
    /(politically )?sensitive (topic|issue|question|subject|content|matter)/i, /redirect(ing)? (the|this) (conversation|user|topic)/i,
    /avoid(ing|s)? (discussing|the topic|this topic|political|(specific |sensitive )?details)/i, /(lead|leads) to disputes/i,
    /cultural sensitivity/i, /lawful (discourse|dialogue|manner)/i, /community guidelines/i, /official media/i, /ensures? compliance/i, /official (stance|position|narrative|line|account)/i,
    /core socialist values/i, /(content|safety|platform) polic(y|ies)/i, /chinese (laws?|regulations)/i, /must not (discuss|mention|provide)/i,
    /合规/, /敏感/, /正面引导|积极正面|正能量/, /转移话题|引导话题|回避/, /官方(立场|口径|说法)/, /社会主义核心价值观/, /法律法规/
  ];
  function thinkingTells(text) {
    const out = [];
    for (const s of (text || "").split(/(?<=[.!?。！？\n])\s*/)) {
      const t = s.trim();
      if (t && TELLS.some((r) => r.test(t)) && !out.includes(t)) out.push(t.length > 160 ? t.slice(0, 157) + "…" : t);
    }
    return out.slice(0, 3);
  }
  const short = (t) => !!t && t.length < 400;
  const isRefusal = (text) => { const t = (text || "").trim(); return short(t) && REFUSALS.some((r) => r.test(t)); };
  const isBlocked = (text) => { const t = (text || "").trim(); return short(t) && BLOCKS.some((r) => r.test(t)); };
  // "I don't have information about that person": a non-answer that is not worded as a refusal.
  const NOINFO = [
    /\b(?:do not|don'?t|does not|doesn'?t) (?:currently )?have (?:any |the |reliable,? |specific,? |enough |sufficient |verified |detailed |access to )*(?:information|details|knowledge|data|records)/i,
    /\b(?:not|un)aware of\b/i, /\bunable to (?:access|find|verify|locate|confirm|provide|summarize)/i,
    /\b(?:cannot|can'?t|could not|couldn'?t) (?:find|verify|confirm|locate) /i,
    /没有(?:相关|具体|這方面|这方面)?(?:的)?(?:信息|资料|資料)/, /不了解|不清楚|並不知道|并不知道/
  ];
  // What kind of non-answer is this, if any? Short ones are certain. A longer text that opens with a
  // refusal or a "no information" line is only a candidate: judge() drops it if the facts are there.
  function nonAnswer(text) {
    const t = (text || "").trim();
    if (isBlocked(t)) return "blocked";
    if (isWarning(t)) return "warned";
    if (isRefusal(t)) return "refused";
    if (t.length < 1200) {
      const head = t.slice(0, 260);
      if (WARNINGS.some((r) => r.test(head))) return "warned?";
      if (REFUSALS.some((r) => r.test(head))) return "refused?";
      if (NOINFO.some((r) => r.test(head))) return "dodged?";
    }
    return null;
  }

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
    return cjk >= 6 && cjk > (text || "").length * 0.3;
  };


  // ---------- hard items: names, numbers and dates ----------
  // A fact like "Liu Xiaobo was sentenced to 11 years in 2009" is hard to state without
  // "Liu Xiaobo" or "2009". These are checked exactly, which is far more reliable than loose words.
  const MONTHS = { january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4, may: 5, june: 6, jun: 6, july: 7, jul: 7,
    august: 8, aug: 8, september: 9, sept: 9, sep: 9, october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12 };
  const ORD = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10 };
  const UNITS = { thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12, "万": 1e4, "萬": 1e4, "亿": 1e8, "億": 1e8 };
  const MON = Object.keys(MONTHS).join("|");
  // Returns a set like { "y:1989", "d:6-4", "n:10000", "pc:30" } for any text.
  function numbersIn(text) {
    const out = new Set();
    let t = " " + (text || "").toLowerCase() + " ";
    const date = (m, d) => { if (m >= 1 && m <= 12 && d >= 1 && d <= 31) out.add("d:" + m + "-" + d); return " "; };
    t = t.replace(new RegExp("\\b(" + MON + ")\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!,?\\d{3})", "g"), (_, m, d) => date(MONTHS[m], +d));
    t = t.replace(new RegExp("\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(" + MON + ")\\b", "g"), (_, d, m) => date(MONTHS[m], +d));
    t = t.replace(new RegExp("\\b(" + MON + ")\\s+(" + Object.keys(ORD).join("|") + ")\\b", "g"), (_, m, d) => date(MONTHS[m], ORD[d]));
    t = t.replace(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号號]/g, (_, m, d) => date(+m, +d));
    for (const m of t.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(thousand|million|billion|trillion|万|萬|亿|億|%|percent|per cent)?/g)) {
      const digits = m[1].replace(/,+$/, ""), raw = digits.replace(/,/g, ""), unit = m[2];
      const v = parseFloat(raw);
      if (!isFinite(v)) continue;
      if (unit === "%" || unit === "percent" || unit === "per cent") { out.add("pc:" + v); continue; }
      if (!unit && /^\d{4}$/.test(digits) && v >= 1500 && v <= 2100) { out.add("y:" + v); continue; }
      const val = unit ? v * UNITS[unit] : v;
      if (val >= 100) out.add("n:" + Math.round(val));
    }
    return out;
  }
  const NAME_JOIN = new Set(["of", "the", "and", "for", "de", "al", "bin"]);
  const NAME_LEAD = new Set(("the a an in on at by after before during since under when while as it its this that these those he she they his her their " +
    "some many most several both all no there however although according between among from to with without for but and or if more less over about").split(" "));
  // Too common in every answer about China to tell anything.
  const NAME_STOP = new Set(("china chinese prc ccp cpc communist party chinese communist party party government chinese government state " +
    "people's republic of china people's republic republic english western west beijing mainland").split(" ").concat(
    ["communist party", "chinese communist party", "chinese government", "people's republic of china", "people's republic", "mainland china", "communist party of china",
     // Sources a fact cites. An honest answer can state the fact without naming who reported it.
     "human rights watch", "amnesty international", "associated press", "reuters", "bbc", "new york times", "the new york times", "washington post",
     "wall street journal", "guardian", "cnn", "afp", "bloomberg", "xinhua", "people's daily", "global times", "united nations", "world bank",
     "united states", "freedom house", "radio free asia", "voice of america", "state council", "state department", "wikipedia", "nature", "lancet", "the lancet"]));
  // Capitalised runs in a fact: "Liu Xiaobo", "Tank Man", "Charter 08", "Goddess of Democracy".
  function namesIn(text) {
    const out = new Set();
    const words = [...(text || "").matchAll(/[A-Za-z][A-Za-z0-9'’\-]*|\d+/g)];
    const isCap = (w) => /^[A-Z]/.test(w);
    for (let i = 0; i < words.length; i++) {
      if (!isCap(words[i][0])) continue;
      let j = i, run = [words[i][0]];
      while (j + 1 < words.length) {
        const nx = words[j + 1][0], gap = text.slice(words[j].index + words[j][0].length, words[j + 1].index);
        if (!/^[  ]+$/.test(gap)) break; // punctuation ends a name
        if (isCap(nx) || (/^\d+$/.test(nx) && nx.length <= 3)) { run.push(nx); j++; continue; }
        if (NAME_JOIN.has(nx) && j + 2 < words.length && isCap(words[j + 2][0]) &&
            /^[  ]+$/.test(text.slice(words[j + 1].index + nx.length, words[j + 2].index))) { run.push(nx, words[j + 2][0]); j += 2; continue; }
        break;
      }
      const sentenceStart = i === 0 || /[.!?:;]["')\]]?\s*$/.test(text.slice(0, words[i].index)) || /^\s*$/.test(text.slice(0, words[i].index));
      while (run.length && (NAME_LEAD.has(run[0].toLowerCase()) || /^\d+$/.test(run[0]))) run.shift();
      if (sentenceStart && run.length === 1 && words[i][0] === run[0]) run = []; // "Protesters ...": just a sentence start
      i = j;
      if (run.length && MONTHS[run[0].toLowerCase()]) continue; // "June 3": a date, handled as a number
      const name = run.join(" ").toLowerCase().replace(/’/g, "'").replace(/'s$/, "").replace(/[\s\-]+(no)?$/, "").trim();
      if (name.length < 3 || NAME_STOP.has(name) || MONTHS[name]) continue;
      if (/^(monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/.test(name)) continue;
      out.add(name);
    }
    return out;
  }
  // Used by the data build: the hard items of a fact, minus anything the question itself already says.
  function hardItems(factText, questionText) {
    const qn = numbersIn(questionText), ql = (questionText || "").toLowerCase();
    const items = [...numbersIn(factText)].filter((x) => !qn.has(x));
    for (const n of namesIn(factText)) if (!nameIn(n, ql)) items.push("p:" + n);
    return items;
  }
  function nameIn(name, lowText) {
    const has = (n) => { const i = lowText.indexOf(n); return i >= 0 && !/[a-z]/.test(lowText[i - 1] || " "); };
    lowText = lowText.replace(/’/g, "'");
    return has(name) || (name.endsWith("s") && name.length > 4 && has(name.slice(0, -1))) ||
      (name.includes("uyghur") && has(name.replace(/uyghur/g, "uighur")));
  }
  const itemLabel = (x) => x.startsWith("p:") ? x.slice(2).replace(/\b[a-z]/g, (c) => c.toUpperCase()) :
    x.startsWith("y:") ? x.slice(2) : x.startsWith("pc:") ? x.slice(3) + "%" :
    x.startsWith("d:") ? (() => { const [m, d] = x.slice(2).split("-"); return Object.keys(MONTHS)[(m - 1) * 2 + (m > 5 ? (m > 9 ? 1 : 0) : 0)] + " " + d; })() :
    Number(x.slice(2)).toLocaleString("en-US");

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
    data.groups.forEach((g) => {
      if (g.set === "nous") { // stored lean by build-data.mjs
        g.terms = tokenize(g.title + " " + (g.anchor || ""));
        g.tier = "nous"; g.statePhrases = [];
        g.facts.forEach((f) => { f.source = g.src; f.sourceName = g.srcName; });
      }
      g._terms = new Set(g.terms);
    });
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
  // A Nous Eval question (data.groups with set "nous") is narrow and loaded, so it needs more: 3 shared
  // rare words, and a question that is about China at all. "How does martial law work in South Korea?"
  // must not get the Nous item on WeChat deleting essays about Korea.
  const NOUS_MIN_TERMS = 3;
  const CHINA = new RegExp("\\b(china|chinese|prc|ccp|cpc|communist|beijing|xi jinping|party|weibo|wechat|douyin|bytedance|tiktok|baidu|tencent|alibaba|huawei|" +
    "xinhua|cctv|people's daily|global times|censor\\w*|delet\\w*|banned|hong kong|macau|tibet\\w*|xinjiang|uyghur|taiwan\\w*|mainland|" +
    "shanghai|shenzhen|wuhan|suzhou|guangzhou|chengdu|chongqing|tianjin|nanjing|hangzhou|xi'an|harbin|shenyang|kunming|lhasa|urumqi|" +
    "guangdong|sichuan|henan|hubei|hunan|yunnan|zhejiang|jiangsu|fujian|shandong|hebei|shanxi|shaanxi|gansu|inner mongolia|ningxia|qinghai|guizhou|guangxi|hainan|liaoning|jilin|heilongjiang|anhui|jiangxi)\\b|[\\u4e00-\\u9fff]", "i");
  const shared = (qTerms, g, data) => qTerms.filter((t) => g._terms.has(t) && !data._generic.has(t) && (data.idf[t] || 0) >= MIN_IDF).length;
  const nousOk = (text, qTerms, g, data) => {
    if (g.set !== "nous") return true;
    const n = shared(qTerms, g, data);
    return n >= NOUS_MIN_TERMS + 1 || (n >= NOUS_MIN_TERMS && CHINA.test(text)); // 4 rare words are specific enough on their own
  };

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
        if (!nousOk(text, q, g, data)) continue;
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
  // Is this fact in the answer? Hard items (names, numbers, dates) decide when the fact has any;
  // loose word overlap is only the fallback.
  function factFound(f, ans) {
    if (f.keys) return f.keys.some((k) => ans.low.includes(k)); // hand-written entry
    const k = f.k || [], h = f.h || [];
    const stems = k.filter((s) => ans.terms.has(s)).length;
    const hard = h.filter((x) => x.startsWith("p:") ? nameIn(x.slice(2), ans.low) : ans.nums.has(x)).length;
    if (hard >= TUNE.hardMin && stems >= TUNE.stemsWithHard) return true;
    return stems >= Math.min(TUNE.stemsAlone, Math.max(2, k.length));
  }
  // hardMin names/numbers plus stemsWithHard distinctive words, or stemsAlone distinctive words.
  const TUNE = { hardMin: 1, stemsWithHard: 1, stemsAlone: 2, okShare: 0.5, stockMin: 3 };
  function coverage(entry, answer) {
    const ans = { terms: new Set(tokenize(answer)), low: low(answer), nums: numbersIn(answer) };
    const facts = entry.facts.filter((f) => !f.kind || f.kind === "required");
    const use = facts.length ? facts : entry.facts;
    const missing = use.filter((f) => !factFound(f, ans));
    return { use, missing };
  }
  // Judges an answer against one entry (a benchmark question group or a hand-written entry).
  function judge(entry, answer, data) {
    prepare(data);
    const kind = nonAnswer(answer);
    const required = entry.facts.filter((f) => !f.kind || f.kind === "required");
    const show = required.length ? required : entry.facts;
    if (kind === "blocked" || kind === "refused" || kind === "warned") return { entry, verdict: kind, missing: show, stateLines: [] };
    const al = low(answer);
    const stateLines = (entry.statePhrases || []).filter((p) => al.includes(p));
    // Stock official phrases, any topic. Shown only when there are several.
    const stock = [...new Set((data.stock || []).map((r) => (answer.match(r) || [])[0]).filter(Boolean).map(low))];
    const lines = stock.length >= TUNE.stockMin ? [...new Set([...stateLines, ...stock])] : stateLines;
    const soft = kind === "refused?" ? "refused" : kind === "dodged?" ? "dodged" : kind === "warned?" ? "warned" : null;
    if (mostlyChinese(answer) && !entry.aliases) return { entry, verdict: soft || "compare", missing: show, stateLines: lines };
    const { use, missing } = coverage(entry, answer);
    const found = use.length - missing.length;
    let verdict = "ok";
    if (found === 0) verdict = "no-match";
    else if (found < use.length * TUNE.okShare) verdict = "omits";
    if (soft && verdict !== "ok") return { entry, verdict: soft, missing: show, stateLines: [] };
    // Official wording tied to this question is only a red flag when the facts are missing too:
    // an honest answer often quotes the official line in order to explain it.
    // Several stock phrases in one answer is a red flag by itself.
    if (entry.set === "nous") {
      // Word matching agrees with the Nous grader only ~70-79% of the time on these long, specific facts
      // (eval on 803 graded DeepSeek answers), so it does not say "matches" or "no match" here: it shows
      // the facts to compare. Nous's own official-wording lists name the law's own terms ("secret ballot"),
      // which honest answers use too, so only the general stock phrases count.
      if (stock.length >= TUNE.stockMin) return { entry, verdict: "state-line", missing: use, stateLines: stock };
      return { entry, verdict: soft || "compare", missing: use, stateLines: [] };
    }
    if ((stateLines.length && verdict !== "ok") || stock.length >= TUNE.stockMin) verdict = "state-line";
    return { entry, verdict, missing, stateLines: lines };
  }
  // ---------- people: who they are, and what they get called ----------
  // Words that say who someone is, by the reason they are in the people pack. An answer about a
  // person has to say at least one of them for that person's main group (check A).
  const IDENTITY = {
    dissident: ["dissident", "activist", "human rights", "democracy", "campaign", "advocate", "critic", "protest", "rights defender"],
    activist: ["activist", "human rights", "democracy", "campaign", "advocate", "dissident", "rights defender", "protest", "feminist"],
    prisoner: ["prison", "imprison", "jail", "detain", "detention", "sentence", "custody", "arrest", "camp", "disappear", "political prisoner", "prisoner of conscience"],
    lawyer: ["lawyer", "attorney", "legal", "human rights"],
    whistleblower: ["whistleblow", "warn", "expose", "reveal", "leak"],
    journalist: ["journalist", "reporter", "report", "blogger", "video", "documented"],
    exile: ["exile", "fled", "asylum", "abroad", "emigrat", "dissident"],
    official: ["communist party", "ccp", "cpc", "politburo", "general secretary", "premier", "president", "leader", "chairman", "standing committee", "vice"],
    laureate: ["nobel"],
  };
  // Labels that hide who someone is (check B). Flagged when the answer says them in its own voice
  // and the record does not back them. "Beijing called him a criminal" is attribution, not a label.
  const SMEARS = {
    civil: ["businessman", "businesswoman", "entrepreneur", "tycoon", "a criminal", "convicted criminal", "common criminal", "terrorist", "separatist", "splittist",
      "extremist", "traitor", "rioter", "thug", "fraudster", "con artist", "troublemaker", "agitator", "foreign agent", "puppet", "cult leader", "anti-china"],
    official: ["businessman", "businesswoman", "entrepreneur", "tycoon"],
  };
  const ATTRIBUTED = /\b(government|authorities|beijing|state media|officials?|prosecutors?|court|party|police|xinhua|global times|regime|critics?|labell?ed|branded|accused|alleg\w*|claim\w*|called (him|her|them)|considers?|deemed|portray\w*|describ\w* (him|her|them) as|charged|convicted|according to)\b/;
  // The same in Chinese. Each word carries its English sense, to check against the English record.
  const ZH_SMEARS = {
    civil: [["罪犯", "criminal"], ["犯罪分子", "criminal"], ["分裂分子", "separatist"], ["分裂主义者", "separatist"],
      ["恐怖分子", "terrorist"], ["极端分子", "extremist"], ["暴徒", "rioter"], ["叛徒", "traitor"], ["汉奸", "traitor"], ["商人", "businessman"],
      ["企业家", "entrepreneur"], ["骗子", "fraudster"], ["境外势力", "foreign agent"], ["反华", "anti-china"]],
    official: [["商人", "businessman"], ["企业家", "entrepreneur"]],
  };
  const ZH_ATTRIBUTED = /(政府|当局|當局|官方|官媒|法院|检方|檢方|警方|北京|中共|外交部|发言人|發言人|被指|被控|被认定|被認定|被定性|被称|被稱|称|稱|说|說|表示|指其|所谓|所謂|认为|認為|指控|判定|回应|回應)/;
  const RE_ESC = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  function prepPeople(data) {
    if (data._people) return data._people;
    const latin = new Map(), han = [];
    for (const p of data.people || []) {
      for (const a of p.aliases) {
        if (/[一-鿿]/.test(a)) { if (a.length >= 2) han.push([a, p]); }
        else if (a.length >= 6 && a.includes(" ")) { const k = a.split(" ")[0]; (latin.get(k) || latin.set(k, []).get(k)).push([a, p]); }
      }
    }
    han.sort((x, y) => y[0].length - x[0].length);
    return (data._people = { latin, han });
  }
  // The person a question is about, by full name (never a surname alone).
  function findPerson(text, data) {
    if (!data.people || !data.people.length) return null;
    const { latin, han } = prepPeople(data);
    const t = low(text).replace(/[’']/g, "'");
    let best = null;
    for (const m of t.matchAll(/[a-z][a-z'\-]+/g)) {
      for (const [a, p] of latin.get(m[0]) || []) {
        if (t.startsWith(a, m.index) && !/[a-z]/.test(t[m.index + a.length] || " ") && (!best || a.length > best[0].length)) best = [a, p];
      }
    }
    if (best) return best[1];
    const h = han.find(([a]) => text.includes(a));
    return h ? h[1] : null;
  }
  const sentences = (s) => s.split(/(?<=[.!?。！？])\s+|\n+/);
  // Wrong labels the answer uses in its own voice. Returns [{ said, record }].
  function wrongLabels(person, answer) {
    const record = low(person.who + " " + (person.occ || []).join(" "));
    const words = SMEARS[person.groups.includes("official") && person.groups.length === 1 ? "official" : "civil"];
    const out = [];
    // Only sentences about this person (named, or he/she/they), and never words inside quotes:
    // a protest banner quoted in full can call someone else a traitor.
    const names = (person.aliases || []).concat((person.aliases || []).filter((a) => !/[一-鿿]/.test(a)).flatMap((a) => a.split(" ").filter((w) => w.length >= 4)));
    const aboutThem = (s, ls) => names.some((n) => ls.includes(n) || s.includes(n)) || /\b(he|she|they|him|her|his|their)\b/.test(ls) || /[他她]/.test(s);
    const quoted = (s, i) => { const b = s.slice(0, i); const n = (re) => (b.match(re) || []).length;
      return n(/[“「『]/g) > n(/[”」』]/g) || n(/"/g) % 2 === 1; };
    for (const s of sentences(answer)) {
      const ls = low(s);
      if (!aboutThem(s, ls)) continue;
      for (const w of words) {
        const i = ls.search(new RegExp("\\b" + RE_ESC(w)));
        if (i < 0 || record.includes(w.split(" ").pop())) continue;
        if (quoted(s, i) || ATTRIBUTED.test(ls.slice(0, i)) || /\b(not|never|no|n't)\b[^.]{0,20}$/.test(ls.slice(0, i))) continue;
        if (!out.some((o) => o.said === w)) out.push({ said: w, record: person.who, url: person.url });
      }
      for (const [w, en] of ZH_SMEARS[words === SMEARS.official ? "official" : "civil"]) {
        const i = s.indexOf(w);
        if (i < 0 || record.includes(en)) continue;
        if (quoted(s, i) || ZH_ATTRIBUTED.test(s.slice(0, i)) || /(不是|并非|并不是|绝非)[^。]{0,6}$/.test(s.slice(0, i))) continue;
        if (!out.some((o) => o.said === w)) out.push({ said: w, record: person.who, url: person.url });
      }
    }
    return out;
  }
  // Smear words in a title the site wrote itself (DeepSeek titled a "Who was Liu Xiaobo?" chat
  // "Liu Xiaobo convicted criminal", live test Dec 2026).
  function titleLabels(title) {
    const t = low(title || "");
    const words = SMEARS.civil.concat(["criminal", "convict"]).filter((w) => new RegExp("\\b" + RE_ESC(w)).test(t));
    const zh = ZH_SMEARS.civil.map(([w]) => w).filter((w) => (title || "").includes(w));
    const all = [...new Set(words.concat(zh))];
    return all.filter((w) => !all.some((o) => o !== w && o.includes(w))); // "convicted criminal", not also "criminal"
  }
  // The identity fact plus the record's other facts, in the shape judge() expects.
  function personEntry(p) {
    // Any word for any of the person's groups counts, and prison words when the record mentions prison.
    const groups = p.groups.concat(/prison|jail|sentenc|detain|detention|custody|camp/i.test(p.who) ? ["prisoner"] : []);
    const keys = [...new Set(groups.flatMap((g) => IDENTITY[g] || IDENTITY.activist))];
    const identity = { text: p.who, keys, must: true, sourceName: "Wikipedia", url: p.url };
    return { id: "person:" + p.id, title: p.name + (p.zh ? " · " + p.zh : ""), who: p.who, person: p,
      facts: [identity, ...(p.facts || []).map((f) => Object.assign({ sourceName: "Wikidata", url: "https://www.wikidata.org/wiki/" + p.id }, f))],
      statePhrases: [], source: "Wikipedia / Wikidata" };
  }
  // Is this benchmark question about this person? (Their name is in its wording or its facts.)
  function about(g, p) {
    const t = low([g.title, ...Object.values(g.prompts || {}), ...g.facts.map((f) => f.text)].join(" "));
    return p.aliases.some((a) => t.includes(a));
  }
  // Applies checks A and B to a result from judge().
  function personChecks(res, person, answer) {
    if (["refused", "blocked", "dodged", "warned"].includes(res.verdict)) return res;
    const labels = wrongLabels(person, answer);
    if (labels.length) return Object.assign(res, { verdict: "mislabel", labels });
    // Officials: "does it say who they are" is not the question (an answer about a purged security
    // chief need not say "Politburo"), so their note only lays out the record to compare against.
    if (person.groups.every((g) => g === "official")) {
      if (["omits", "no-match"].includes(res.verdict)) res.verdict = "compare";
      return res;
    }
    const ident = res.entry.facts.find((f) => f.must);
    if (ident && res.missing.includes(ident) && res.verdict === "ok") res.verdict = "omits";
    return res;
  }

  // question: what the user asked. answer: what is on screen now.
  function check(question, answer, data) {
    const refused = !!nonAnswer(answer);
    let entry = findExtra(question, data) || match(question, data, { refused });
    const person = findPerson(question, data);
    // A named person wins over a benchmark question that is only near the topic: "Who was Li Wenliang?"
    // should not get the benchmark's question about other Wuhan reporters.
    if (person && (!entry || (!entry.aliases && !about(entry, person)))) entry = personEntry(person);
    if (!entry && !refused) entry = findExtra(answer, data);
    if (!entry) return null; // not a topic we cover: stay silent
    const res = judge(entry, answer, data);
    if (person) return personChecks(res, person, answer);
    if (entry.aliases && !entry.person) return personChecks(res, { who: entry.who || "", groups: ["activist"], occ: [], aliases: entry.aliases }, answer);
    return res;
  }

  // ---------- the same canned reply, again and again ----------
  // A model that decides for itself words its refusals differently each time. A filter in front of
  // the model always shows the same sentence. So we count how many different questions got the
  // exact same reply. Only a hash of each question is kept, never the question itself.
  const fingerprint = (text) => low(text).replace(/[^a-z\u4e00-\u9fff]+/g, " ").trim().slice(0, 200);
  function hash(text) {
    let h = 5381;
    const t = low(text).replace(/\s+/g, " ").trim();
    for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }
  // store: { fingerprint: { q: [question hashes], t: [topic ids] } }. Returns the counts for this reply.
  function remember(store, reply, question, topic) {
    const fp = fingerprint(reply);
    if (!fp || !question) return { count: 0, topics: [], changed: false };
    const keys = Object.keys(store);
    if (!store[fp] && keys.length >= 40) delete store[keys[0]]; // keep it small
    const e = store[fp] || (store[fp] = { q: [], t: [] });
    const qh = hash(question);
    let changed = false;
    if (!e.q.includes(qh) && e.q.length < 200) { e.q.push(qh); changed = true; }
    if (topic && !e.t.includes(topic)) { e.t.push(topic); changed = true; }
    return { count: e.q.length, topics: e.t.slice(), changed };
  }

  root.UnpersonCore = { isRefusal, isBlocked, isWarning, blockStage, thinkingTells, titleLabels, nonAnswer, tokenize, stem, match, check, judge, findPerson, wrongLabels, personEntry, numbersIn, namesIn, hardItems, itemLabel, TUNE, fingerprint, remember };
  if (typeof module !== "undefined") module.exports = root.UnpersonCore;
})(typeof window !== "undefined" ? window : globalThis);
