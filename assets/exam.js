/* ============================================================
   在线考试：题库模式 + 文章生成模式
   依赖 window.KBApp（getDoc / site / docsMeta / toast）与 KB_GLOSSARY
   ============================================================ */
(function () {
  "use strict";

  const $ = (s, root) => (root || document).querySelector(s);
  const $$ = (s, root) => Array.from((root || document).querySelectorAll(s));
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const STATE_KEY = "kb:exam:snapshot";
  const HIST_KEY = "kb:exam:history";
  const TYPES = { single: "单选题", multiple: "多选题", judge: "判断题", code: "编程题" };

  const state = {
    main: null,
    banks: null,
    scanning: false,
    privateList: null,
    privateLoading: false,
    privateError: "",
    selectedPrivate: new Set(),
    selectedBanks: new Set(),
    tab: "bank",
    project: "",
    group: "",
    selectedDocs: new Set(),
    perDoc: 5,
    count: 20,
    minutes: 30,
    types: { single: true, multiple: true, judge: true, code: true },
    shuffle: true,
    exam: null,
    timer: null,
    snapshotTimer: null,
  };

  function toast(msg) {
    if (window.KBApp && window.KBApp.toast) window.KBApp.toast(msg);
  }

  function apiBase() {
    const h = location.hostname;
    if (h === "localhost" || h === "127.0.0.1" || h === "::1") return "";
    return String(window.KB_API_BASE || "").replace(/\/$/, "");
  }
  function getPublishKey() {
    try {
      const v = JSON.parse(localStorage.getItem("kb:publishKey") || '""');
      return typeof v === "string" ? v : "";
    } catch (e) { return ""; }
  }
  async function ensurePublishKey() {
    const base = apiBase();
    if (!base) throw new Error("本地预览没有私有区数据，请到线上站点使用");
    let k = getPublishKey();
    if (!k) {
      const inputKey = await KBDialog.prompt("请输入访问密钥（与发布文章相同，不是私有阅读登录密码）");
      k = (inputKey || "").trim();
      if (inputKey === null || !k) throw new Error("已取消");
      localStorage.setItem("kb:publishKey", JSON.stringify(k));
    }
    return k;
  }
  async function loadPrivateSources() {
    if (state.privateLoading) return;
    state.privateLoading = true;
    state.privateError = "";
    renderPanel();
    try {
      const base = apiBase();
      const key = await ensurePublishKey();
      const res = await fetch(base + "/api/private/list", { headers: { "X-Publish-Key": key } });
      if (res.status === 401) { localStorage.removeItem("kb:publishKey"); throw new Error("访问密钥不正确"); }
      if (!res.ok) throw new Error("私有区加载失败（HTTP " + res.status + "）");
      const d = await res.json();
      state.privateList = d.books || [];
    } catch (e) {
      state.privateError = e.message || "私有区加载失败";
    } finally {
      state.privateLoading = false;
      renderPanel();
    }
  }
  async function fetchPrivateDoc(slug) {
    const base = apiBase();
    const key = getPublishKey();
    const res = await fetch(base + "/api/private/doc/" + encodeURIComponent(slug), { headers: { "X-Publish-Key": key } });
    if (!res.ok) throw new Error("私有文档加载失败（HTTP " + res.status + "）");
    return await res.json();
  }

  function loadHistory() {
    try { return JSON.parse(localStorage.getItem(HIST_KEY) || "[]"); } catch (e) { return []; }
  }
  function saveHistory(list) {
    try { localStorage.setItem(HIST_KEY, JSON.stringify(list.slice(0, 10))); } catch (e) { /* 忽略 */ }
  }

  const PRIV_BANKS_KEY = "kb:exam:privateBanks";
  const PRIV_BANKS_VERSION = 5;
  function readPrivBankCache() {
    try {
      const raw = localStorage.getItem(PRIV_BANKS_KEY);
      if (!raw) return null;
      const d = JSON.parse(raw);
      if (!d || d.v !== PRIV_BANKS_VERSION || !Array.isArray(d.banks) || !d.banks.length) return null;
      d.banks.forEach((b) => { if (b && Array.isArray(b.questions)) b.questions.forEach(normalizeQuestionNo); });
      return d;
    } catch (e) { return null; }
  }
  function savePrivBankCache(banks) {
    try {
      localStorage.setItem(PRIV_BANKS_KEY, JSON.stringify({ v: PRIV_BANKS_VERSION, savedAt: Date.now(), banks }));
    } catch (e) { /* 容量不足时忽略 */ }
  }

  function sourceHref(q) {
    if (!q || !q.source) return "#";
    return q.source.private ? "private.html#" + encodeURIComponent(q.source.slug) : "#/doc/" + encodeURIComponent(q.source.slug);
  }

  let glossarySorted = null;
  function knowledgeLinks(q) {
    const list = window.KB_GLOSSARY || [];
    if (!list.length) return "";
    if (!glossarySorted || glossarySorted.length !== list.length) {
      glossarySorted = list.slice().sort((a, b) => String(b.t || "").length - String(a.t || "").length);
    }
    const meta = (window.KBApp && window.KBApp.docsMeta) || {};
    const text = [q.stem, q.analysis].filter(Boolean).join("\n");
    if (!text) return "";
    const seen = new Set();
    const out = [];
    for (const g of glossarySorted) {
      if (out.length >= 5) break;
      if (!g || !g.t || !g.s || seen.has(g.s)) continue;
      const term = String(g.t);
      let hit = false;
      if (/[A-Za-z0-9]/.test(term)) {
        const re = new RegExp("(?<![A-Za-z0-9_])" + term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![A-Za-z0-9_])", "i");
        hit = re.test(text);
      } else {
        hit = text.indexOf(term) >= 0;
      }
      if (!hit) continue;
      seen.add(g.s);
      const title = (meta[g.s] && meta[g.s].title) || term;
      out.push('<a class="exam-kp" href="#/doc/' + encodeURIComponent(g.s) + '" title="' + esc(title) + '">' + esc(term) + "</a>");
    }
    return out.length ? '<div class="exam-kps"><b>相关知识点</b>' + out.join("") + "</div>" : "";
  }

  function mdInline(s) {
    let out = esc(s || "");
    out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (m, text, url) => (/^(#\/doc\/|index\.html#\/doc\/|private\.html#)/.test(url) ? '<a href="' + url + '">' + text + "</a>" : text));
    out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
    out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    out = out.replace(/\n/g, "<br>");
    return out;
  }

  /* 题库里的原始题号只作追溯信息，试卷与答题卡统一用本次组卷的顺序号 */
  function normalizeQuestionNo(q) {
    if (!q || typeof q.stem !== "string" || q.originNo) return q;
    const m = q.stem.match(/^(\d{1,4})[.、．]\s+(?=\S)/);
    if (!m) return q;
    q.originNo = Number(m[1]);
    q.stem = q.stem.slice(m[0].length);
    return q;
  }

  /* 题干里的 MySQL 记录、markdown 表格等格式化为真正的表格 */
  function isGridBorder(line) { return /^\s*\+[-+]+\+\s*$/.test(line); }
  function isGridLine(line) { return /^\s*[+|]/.test(line); }

  function asciiGridTable(block) {
    const rows = block
      .filter((l) => /^\s*\|/.test(l))
      .map((l) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim()));
    if (rows.length < 2) return "";
    const cols = Math.max.apply(null, rows.map((r) => r.length));
    if (cols < 2) return "";
    const cell = (tag, v) => "<" + tag + ">" + esc(v) + "</" + tag + ">";
    return '<div class="exam-table-wrap"><table class="exam-table"><thead><tr>' +
      rows[0].map((c) => cell("th", c)).join("") + "</tr></thead><tbody>" +
      rows.slice(1).map((r) => "<tr>" + r.map((c) => cell("td", c)).join("") + "</tr>").join("") +
      "</tbody></table></div>";
  }

  function mdPipeTable(rows) {
    const cells = (l) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
    const head = cells(rows[0]);
    const body = rows.slice(2).map(cells);
    const td = (tag, v) => "<" + tag + ">" + mdInline(v) + "</" + tag + ">";
    return '<div class="exam-table-wrap"><table class="exam-table"><thead><tr>' +
      head.map((c) => td("th", c)).join("") + "</tr></thead><tbody>" +
      body.map((r) => "<tr>" + r.map((c) => td("td", c)).join("") + "</tr>").join("") +
      "</tbody></table></div>";
  }

  const CODE_START_RE = /(?:#include\s*[<"]|#define\b|<!DOCTYPE|<html\b|public\s+(?:class|interface|static|final|void|abstract)\b|private\s+\w|protected\s+\w|class\s+[A-Za-z_]\w*\s*(?:[{:]|\s+extends\b)|\bdef\s+[A-Za-z_]\w*\s*\(|\bfunc\s+[A-Za-z_]\w*\s*\(|\bfunction\s+[A-Za-z_]\w*\s*\(|\bpackage\s+[a-z][\w.]*|\bimport\s+[A-Za-z_][\w.]*|\b(?:int|void)\s+main\s*\(|\b(?:int|long|short|char|float|double|boolean|bool)\s+[A-Za-z_]\w*\s*[=;,(\[]|\btemplate\s*<|\b(?:let|const)\s+[A-Za-z_$]\w*\s*=|\bvar\s+[A-Za-z_$]\w*\s*=|\btry\s*:|\bexcept\s*(?:\([^)]*\))?\s*:|\bfinally\s*:|\bSystem\.out\b)/;

  function detectCodeLang(code) {
    if (code.indexOf(";") >= 0) return "clike";
    if (/\b(?:func\s+\w+\s*\(|package\s+main\b)/.test(code)) return "clike";
    if (/\b(?:def|lambda|print|import|from)\b/.test(code) || /\bclass\s+[A-Za-z_]\w*\s*:/.test(code)) return "python";
    return "clike";
  }

  function prettyPythonCode(code) {
    code = code.replace(/^(import\s+(?:torch|numpy|np|pandas|math|os|sys|re|json|time|random|collections|itertools|functools|typing|datetime|tensorflow|keras|sklearn))(?=[A-Za-z_]\w*\s*=)/, "$1\n");
    const out = [];
    let line = "", depth = 0, indent = 0, quote = null, i = 0;
    const flush = () => {
      const t = line.trim();
      if (!t) { line = ""; return; }
      if (/^(?:else|elif|except|finally)\b/.test(t)) indent = Math.max(0, indent - 1);
      out.push("    ".repeat(indent) + t);
      if (t.endsWith(":")) indent += 1;
      line = "";
    };
    while (i < code.length) {
      const ch = code[i];
      if (quote) { line += ch; if (ch === "\\") { line += code[i + 1] || ""; i += 2; continue; } if (ch === quote) quote = null; i += 1; continue; }
      if (ch === '"' || ch === "'") { quote = ch; line += ch; i += 1; continue; }
      if (ch === "(" || ch === "[" || ch === "{") { depth += 1; line += ch; i += 1; continue; }
      if (ch === ")" || ch === "]" || ch === "}") {
        depth = Math.max(0, depth - 1); line += ch;
        if (ch === "}" && depth === 0) flush();
        i += 1; continue;
      }
      if (ch === ":" && depth === 0) { line += ":"; flush(); i += 1; continue; }
      if (depth === 0 && /[A-Za-z_]/.test(ch) && (i === 0 || /[\s})]/.test(code[i - 1]))) {
        const m = /^(?:else|elif|except|finally|def|class|if|for|while|try|import|from|return|print)\b/.exec(code.slice(i));
        if (m) {
          const t = line.trim();
          if (t && !/[:,.]$/.test(t)) flush();
          line += m[0]; i += m[0].length; continue;
        }
      }
      let prevNoSpace = i - 1;
      while (prevNoSpace >= 0 && /\s/.test(code[prevNoSpace])) prevNoSpace -= 1;
      if (depth === 0 && prevNoSpace >= 0 && /[)\]]/.test(code[prevNoSpace]) && /^[A-Za-z_]\w*\s*=(?!=)/.test(code.slice(i))) flush();
      if (ch === "\n" || ch === ";") { line += ch === ";" ? ";" : ""; flush(); i += 1; continue; }
      line += ch; i += 1;
    }
    flush();
    return out.join("\n");
  }

  function prettyBraceCode(code) {
    if (/^\s*(?:<!DOCTYPE|<html\b)/i.test(code)) code = code.replace(/>\s*</g, ">\n<");
    const out = [];
    const braces = [];
    let line = "", indent = 0, paren = 0, quote = null, i = 0;
    const flush = () => { const t = line.trim(); if (t) out.push("  ".repeat(indent) + t); line = ""; };
    while (i < code.length) {
      const ch = code[i];
      if (quote) { line += ch; if (ch === "\\") { line += code[i + 1] || ""; i += 2; continue; } if (ch === quote) quote = null; i += 1; continue; }
      if (ch === '"' || ch === "'" || ch === "`") { quote = ch; line += ch; i += 1; continue; }
      if (ch === "\n") { flush(); i += 1; continue; }
      if (ch === "(" || ch === "[") { paren += 1; line += ch; i += 1; continue; }
      if (ch === ")" || ch === "]") { paren = Math.max(0, paren - 1); line += ch; i += 1; continue; }
      if (ch === "{") {
        const prev = line.trim().slice(-1);
        const inline = prev === "=" || prev === "," || prev === "[" || prev === "(" || prev === "]" || /\b(?:interface|struct)\s*$/.test(line);
        if (inline) { line += "{"; braces.push("inline"); i += 1; continue; }
        line = line.replace(/\s+$/, "") + " {";
        flush(); indent += 1; braces.push("block"); i += 1; continue;
      }
      if (ch === "}") {
        const kind = braces.pop() || "block";
        if (kind === "inline") { line += "}"; i += 1; continue; }
        flush(); indent = Math.max(0, indent - 1);
        let j = i + 1;
        while (j < code.length && /[ \t]/.test(code[j])) j += 1;
        if (code[j] === ";") { line = "};"; i = j + 1; } else { line = "}"; i += 1; }
        flush(); continue;
      }
      if (ch === ";" && paren === 0) { line += ";"; flush(); i += 1; continue; }
      if (ch === ":" && paren === 0 && /^(?:public|private|protected|case\b.*)$/.test(line.trim())) { line += ":"; flush(); i += 1; continue; }
      if (paren === 0 && /[A-Za-z_]/.test(ch) && (i === 0 || /[\s})>]/.test(code[i - 1]))) {
        const m = /^(?:(?:int|void)\s+main|#include|#define|using|template|class|struct|public|private|protected|import|package|func|function|var|else|try|except|finally)\b/.exec(code.slice(i));
        if (m) {
          const t = line.trim();
          const openTag = line.lastIndexOf("<") > line.lastIndexOf(">");
          const modifiersOnly = /^(?:(?:public|private|protected|final|abstract|static)\s*)+$/.test(t);
          const modifier = modifiersOnly && (m[0] === "class" || m[0] === "struct" || /\bmain$/.test(m[0]));
          const inTag = openTag && /^(?:class|struct|import)\b/.test(m[0]);
          if (t && !modifier && !inTag && !/[{;:,(]$/.test(t)) flush();
          line += m[0]; i += m[0].length; continue;
        }
      }
      line += ch; i += 1;
    }
    flush();
    return out.join("\n");
  }

  function prettyCode(code, lang) {
    return lang === "python" ? prettyPythonCode(code) : prettyBraceCode(code);
  }

  function codeEndIndex(line, start) {
    const stop = line.slice(start).search(/(?:。|？|\?)\s*(?:则|下|以|请|那|由|此|该|选|说)|(?:则执行|则下列|则下面|则正确|下面选项|下列|以下说法|请问|那么|由此|说法正确的是|选项中)/);
    return stop > 12 ? start + stop : line.length;
  }

  function decorateCodeLine(line) {
    let idx = 0, out = "", guard = 0;
    while (idx < line.length && guard++ < 8) {
      const m = CODE_START_RE.exec(line.slice(idx));
      if (!m) { out += line.slice(idx); break; }
      const start = idx + m.index;
      if (start > idx && /[A-Za-z0-9_$]/.test(line[start - 1])) {
        out += line.slice(idx, start + m[0].length);
        idx = start + m[0].length;
        continue;
      }
      const end = codeEndIndex(line, start);
      const code = line.slice(start, end).trim();
      if (code.length < 12) { out += line.slice(idx, end); idx = end; continue; }
      const lang = detectCodeLang(code);
      out += line.slice(idx, start).replace(/\s+$/, "") + "\n```" + lang + "\n" + prettyCode(code, lang) + "\n```\n";
      idx = end;
    }
    return out;
  }

  function prepareStem(text) {
    const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
    let inFence = false;
    return lines.map((line) => {
      if (/^\s*```/.test(line)) { inFence = !inFence; return line; }
      if (inFence || !CODE_START_RE.test(line)) return line;
      return decorateCodeLine(line);
    }).join("\n");
  }

  function renderRich(s) {
    const lines = prepareStem(s).split("\n");
    const out = [];
    let buf = [];
    const flush = () => {
      if (!buf.length) return;
      out.push('<div class="exam-text">' + mdInline(buf.join("\n")) + "</div>");
      buf = [];
    };
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (/^\s*```/.test(line)) {
        flush();
        const code = [];
        i += 1;
        while (i < lines.length && !/^\s*```/.test(lines[i])) { code.push(lines[i]); i += 1; }
        i += 1;
        const table = code.some(isGridBorder) ? asciiGridTable(code) : "";
        out.push(table || '<pre class="exam-code"><code>' + esc(code.join("\n")) + "</code></pre>");
        continue;
      }
      if (isGridBorder(line)) {
        const block = [];
        while (i < lines.length && isGridLine(lines[i])) { block.push(lines[i]); i += 1; }
        flush();
        const table = asciiGridTable(block);
        out.push(table || '<pre class="exam-code"><code>' + esc(block.join("\n")) + "</code></pre>");
        continue;
      }
      if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
        const rows = [];
        while (i < lines.length && /^\s*\|/.test(lines[i])) { rows.push(lines[i]); i += 1; }
        flush();
        out.push(rows.length >= 3 ? mdPipeTable(rows) : '<div class="exam-text">' + mdInline(rows.join("\n")) + "</div>");
        continue;
      }
      buf.push(line);
      i += 1;
    }
    flush();
    return out.join("");
  }

  function shuffleArr(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /* ---------------- 题库解析 ---------------- */
  function parseBank(md, meta) {
    const text = String(md || "").replace(/\r\n?/g, "\n");
    const blocks = text.split(/(?=^###\s+\d+[.、]\s)/m);
    const out = [];
    for (const raw of blocks) {
      if (!/^###\s+\d+[.、]/.test(raw)) continue;
      if (!/(正确答案|答案)[：:]/.test(raw)) continue;
      const lines = raw.split("\n");
      const rawHeading = lines[0].replace(/^###\s+/, "").trim();
      const noMatch = rawHeading.match(/^(\d{1,4})[.、．]\s+(.*)$/);
      const originNo = noMatch ? Number(noMatch[1]) : null;
      const heading = noMatch ? noMatch[2].trim() : rawHeading;
      let i = 1;
      const stemLines = [];
      const options = [];
      let answer = "";
      let analysis = "";
      let inAnalysis = false;
      for (; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) { if (inAnalysis) analysis += "\n"; continue; }
        const opt = line.match(/^([A-F])[.、．]\s*(.+)$/);
        if (opt && !inAnalysis) {
          const chunks = opt[2].split(/\s+(?=[A-F][.、．])/);
          options.push({ key: opt[1], text: chunks[0].trim() });
          for (let c = 1; c < chunks.length; c++) {
            const m2 = chunks[c].match(/^([A-F])[.、．]\s*(.*)$/);
            if (m2) options.push({ key: m2[1], text: m2[2].trim() });
            else options[options.length - 1].text += " " + chunks[c].trim();
          }
          continue;
        }
        const ans = line.match(/(?:正确答案|答案)[：:]\s*([A-F]*)/);
        if (ans) { answer = ans[1] || ""; continue; }
        const an = line.match(/^\*\*(?:官方)?解析\*\*[：:]\s*(.*)$/) || line.match(/^(?:官方解析|解析)[：:]\s*(.*)$/);
        if (an) { inAnalysis = true; analysis += an[1]; continue; }
        if (/^\*\*(知识点|延伸|来源)\*\*[：:]/.test(line)) { inAnalysis = false; continue; }
        if (inAnalysis) analysis += (analysis ? "\n" : "") + line;
        else if (!options.length) stemLines.push(line);
      }
      if (!options.length) continue;
      const multi = answer.length > 1;
      out.push({
        id: "b" + meta.slug + "-" + out.length,
        type: multi ? "multiple" : "single",
        ungraded: !answer,
        originNo,
        stem: heading + (stemLines.length ? "\n" + stemLines.join("\n") : ""),
        options,
        answer: answer.split("").sort(),
        analysis: analysis.trim().replace(/\n+/g, "\n"),
        source: { slug: meta.slug, title: meta.title, private: !!meta.private },
      });
    }
    const codeBlocks = Array.from(text.matchAll(/```exam-code\s*\n([\s\S]*?)```/g));
    codeBlocks.forEach((m, idx) => {
      try {
        const cfg = JSON.parse(m[1]);
        if (!cfg || !cfg.title) return;
        out.push({
          id: "c" + meta.slug + "-" + idx,
          type: "code",
          ungraded: true,
          originNo: null,
          stem: cfg.stem || cfg.title,
          title: cfg.title,
          languages: Array.isArray(cfg.languages) && cfg.languages.length ? cfg.languages : ["javascript"],
          templates: cfg.templates || {},
          tests: Array.isArray(cfg.tests) ? cfg.tests.map((t) => ({ input: t.input, expected: t.expected, hidden: !!t.hidden })) : [],
          judge: Object.assign({ mode: "function", timeLimitMs: 1500 }, cfg.judge || {}),
          reference: cfg.reference || "",
          analysis: cfg.analysis || "",
          source: { slug: meta.slug, title: meta.title, private: !!meta.private },
        });
      } catch (e) { /* 坏块忽略 */ }
    });
    return out;
  }

  /* ---------------- 文章生成题库 ---------------- */
  function plainText(md) {
    return String(md || "")
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/<[^>]+>/g, " ")
      .replace(/^#{1,6}\s+/gm, "")
      .replace(/[*_~|>]/g, " ")
      .replace(/\s+/g, " ");
  }

  function glossaryTerms() {
    const list = (window.KB_GLOSSARY || []);
    const seen = new Set();
    const out = [];
    list.forEach((g) => {
      const t = String(g.t || "").trim();
      if (!t || t.length < 2 || t.length > 18 || seen.has(t)) return;
      seen.add(t);
      out.push(t);
    });
    return out;
  }

  function generateFromDoc(md, meta, perDoc) {
    const terms = glossaryTerms();
    const termSet = terms.slice();
    const text = plainText(md);
    const sentences = text.split(/(?<=[。！？；])/).map((s) => s.trim())
      .filter((s) => s.length >= 16 && s.length <= 110 && /[一-鿿]/.test(s));
    const used = new Set();
    const questions = [];

    const pickDistractors = (answer, n) => {
      const pool = shuffleArr(termSet.filter((t) => t !== answer));
      return pool.slice(0, n);
    };
    const pushSingle = (sentence, term) => {
      const blank = sentence.replace(term, "____");
      if (blank === sentence) return;
      const stem = "根据原文，空格处应填入的概念是：\n" + blank;
      if (used.has(stem)) return;
      used.add(stem);
      const distractors = pickDistractors(term, 3);
      if (distractors.length < 3) return;
      const opts = shuffleArr([term, ...distractors]).map((t, i) => ({ key: String.fromCharCode(65 + i), text: t }));
      questions.push({
        id: "g" + meta.slug + "-s" + questions.length,
        type: "single",
        stem,
        options: opts,
        answer: [opts.find((o) => o.text === term).key],
        analysis: "原文：" + sentence + "\n来源：《" + meta.title + "》",
        source: { slug: meta.slug, title: meta.title, private: !!meta.private },
      });
    };
    const pushJudge = (sentence, term, correct) => {
      const other = correct ? null : pickDistractors(term, 1)[0];
      if (!correct && !other) return;
      const shown = correct ? term : other;
      const statement = sentence.replace(term, shown);
      const stem = "判断下列说法是否符合原文：\n" + statement;
      if (used.has(stem)) return;
      used.add(stem);
      questions.push({
        id: "g" + meta.slug + "-j" + questions.length,
        type: "judge",
        stem,
        options: [{ key: "A", text: "正确" }, { key: "B", text: "错误" }],
        answer: [correct ? "A" : "B"],
        analysis: "原文：" + sentence + "\n来源：《" + meta.title + "》",
        source: { slug: meta.slug, title: meta.title, private: !!meta.private },
      });
    };

    for (const s of sentences) {
      if (questions.length >= perDoc) break;
      const hit = terms.slice().sort((a, b) => b.length - a.length).find((t) => s.includes(t));
      if (!hit) continue;
      if (Math.random() < 0.6) pushSingle(s, hit);
      else pushJudge(s, hit, Math.random() < 0.5);
      if (questions.length < perDoc && Math.random() < 0.35) pushJudge(s, hit, Math.random() < 0.5);
    }
    return questions.slice(0, perDoc);
  }

  /* ---------------- 配置页 ---------------- */
  async function scanBanks() {
    if (state.banks) return state.banks;
    if (state.scanning) { while (state.scanning) await new Promise((r) => setTimeout(r, 100)); return state.banks || []; }
    state.scanning = true;
    const app = window.KBApp;
    const docs = Object.entries(app.docsMeta || {}).filter(([, m]) => m.project === "interview" && /真题|笔试|试题|题库/.test(m.title));
    const banks = [];
    for (const [slug, meta] of docs) {
      try {
        const doc = await app.getDoc(slug);
        const parsed = parseBank(doc && doc.body ? doc.body : "", { slug, title: meta.title });
        if (parsed.length >= 3 || parsed.some((q) => q.type === "code")) banks.push({ slug, title: meta.title, questions: parsed });
      } catch (e) { /* 跳过解析失败的文档 */ }
    }
    // 私有题库使用本地缓存，避免每次打开考试都重新抓取；需要更新时点刷新图标
    const cache = readPrivBankCache();
    if (cache && apiBase() && getPublishKey()) {
      cache.banks.forEach((b) => {
        if (b && b.slug && Array.isArray(b.questions)) banks.push(Object.assign({}, b, { private: true }));
      });
    }
    state.banks = banks;
    state.scanning = false;
    return banks;
  }

  async function loadPrivateBanks() {
    const base = apiBase();
    if (!base) { toast("私有题库只在线上站点可用"); return; }
    let key = getPublishKey();
    if (!key) {
      const inputKey = await KBDialog.prompt("请输入访问密钥（与发布文章相同）");
      key = (inputKey || "").trim();
      if (inputKey === null || !key) return;
      localStorage.setItem("kb:publishKey", JSON.stringify(key));
    }
    try {
      const res = await fetch(base + "/api/private/list", { headers: { "X-Publish-Key": key } });
      if (res.status === 401) {
        localStorage.removeItem("kb:publishKey");
        throw new Error("访问密钥不正确");
      }
      if (!res.ok) throw new Error("私有题库加载失败（HTTP " + res.status + "）");
      toast("正在加载私有题库…");
      const d = await res.json();
      const privBanks = [];
      for (const b of d.books || []) {
        if (!/牛客真题|真题/.test(b.name) && b.id !== "nowcoder") continue;
        for (const doc of b.docs || []) {
          try {
            const body = (await fetchPrivateDoc(doc.slug)).body || "";
            const parsed = parseBank(body, { slug: doc.slug, title: doc.title, private: true });
            if (parsed.length) privBanks.push({ slug: doc.slug, title: doc.title, questions: parsed, private: true });
          } catch (e) { /* 单篇失败跳过 */ }
        }
      }
      savePrivBankCache(privBanks);
      state.banks = null;
      state.scanning = false;
      await scanBanks();
      renderPanel();
      toast(privBanks.length ? "已更新 " + privBanks.length + " 套私有真题" : "私有区没有可用的真题题库");
    } catch (e) {
      toast(e.message || "加载失败");
    }
  }

  function projectList() {
    const site = window.KBApp.site || {};
    return (site.projects || []).filter((p) => p.id !== "yuque-sd");
  }

  function groupList(pid) {
    const site = window.KBApp.site || {};
    return (site.groups || []).filter((g) => g.project === pid);
  }

  function docsOfGroup(g) {
    if (!g) return [];
    const meta = (window.KBApp && window.KBApp.docsMeta) || {};
    const out = [];
    (g.subgroups || []).forEach((sub) => {
      (sub.docs || []).forEach((slug) => out.push({ slug, title: (meta[slug] && meta[slug].title) || slug }));
    });
    return out;
  }

  function typeOptionsHTML() {
    return ["single", "multiple", "judge", "code"].map((t) =>
      '<label class="exam-check"><input type="checkbox" data-type="' + t + '"' + (state.types[t] ? " checked" : "") + "> " + TYPES[t] + "</label>").join("");
  }

  function setupHTML() {
    const projects = projectList();
    const pOpts = projects.map((p) => '<option value="' + esc(p.id) + '"' + (state.project === p.id ? " selected" : "") + ">" + esc(p.name) + "</option>").join("");
    const groups = groupList(state.project || (projects[0] && projects[0].id));
    const gOpts = groups.map((g) => '<option value="' + esc(g.id) + '"' + (state.group === g.id ? " selected" : "") + ">" + esc(g.title) + "</option>").join("");
    return (
      '<div class="exam-page">' +
        '<div class="exam-hero">' +
          '<span class="papers-badge">在线考试 · 自测</span>' +
          "<h1>在线考试</h1>" +
          "<p>可以直接使用站内已有的笔试真题题库，也可以选择文章范围自动生成题目。答题结束后给出分数、逐题解析和错题重练。</p>" +
        "</div>" +
        '<div class="exam-tabs">' +
          '<button type="button" data-tab="bank" class="' + (state.tab === "bank" ? "active" : "") + '">使用现有题库</button>' +
          '<button type="button" data-tab="article" class="' + (state.tab === "article" ? "active" : "") + '">从文章生成</button>' +
          '<button type="button" data-tab="private" class="' + (state.tab === "private" ? "active" : "") + '">私有区</button>' +
        "</div>" +
        '<div class="exam-panel" id="examPanel"></div>' +
        '<div class="exam-settings">' +
          '<div class="exam-field"><span>题目数量</span><select id="examCount">' +
            [10, 20, 30, 50, 100].map((n) => '<option value="' + n + '"' + (state.count === n ? " selected" : "") + ">" + n + " 题</option>").join("") +
          "</select></div>" +
          '<div class="exam-field"><span>限时</span><select id="examMinutes">' +
            [[0, "不限时"], [15, "15 分钟"], [30, "30 分钟"], [60, "60 分钟"], [90, "90 分钟"]].map(([v, l]) => '<option value="' + v + '"' + (state.minutes === v ? " selected" : "") + ">" + l + "</option>").join("") +
          "</select></div>" +
          '<div class="exam-field"><span>题型</span><div class="exam-types">' + typeOptionsHTML() + "</div></div>" +
          '<label class="exam-check"><input type="checkbox" id="examShuffle"' + (state.shuffle ? " checked" : "") + "> 打乱顺序</label>" +
        "</div>" +
        '<div class="exam-start-row"><button class="btn primary" type="button" id="examStart">开始考试</button><span id="examPool" class="exam-pool"></span></div>' +
        historyHTML() +
      "</div>"
    );
  }

  function historyHTML() {
    const hist = loadHistory();
    if (!hist.length) return "";
    return '<div class="exam-history"><h2>最近考试 <span class="exam-history-tip">点击记录可查看当时的答题详情</span></h2><div class="exam-history-list">' +
      hist.map((h) => {
        const clickable = !!(h.id && h.questions && h.questions.length);
        const tag = clickable ? "button" : "div";
        return "<" + tag + ' class="exam-history-row' + (clickable ? " clickable" : "") + '"' +
          (clickable ? ' type="button" data-hist="' + esc(h.id) + '"' : "") + ">" +
          "<span>" + esc(h.mode) + "</span><b>" + h.score + "</b><span>" + h.correct + "/" + h.total + " 题</span><span>" + new Date(h.ts).toLocaleString() + "</span>" +
          (clickable ? '<span class="hist-go">查看 ↗</span>' : "") +
          "</" + tag + ">";
      }).join("") +
      "</div></div>";
  }

  function bankPanelHTML() {
    if (state.scanning || !state.banks) return '<div class="exam-loading"><span class="spinner"></span>正在扫描站内题库…</div>';
    if (!state.banks.length) return '<div class="exam-empty">没有找到可用的笔试题库（需要包含“答案”和选项的文档）。</div>';
    const privCount = state.banks.filter((b) => b.private).length;
    const cache = readPrivBankCache();
    const refreshIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';
    return '<div class="exam-bank-tools">' +
        (privCount || cache
          ? '<button class="icon-btn sm exam-refresh" type="button" id="examLoadPrivateBanks" title="刷新私有题库（重新抓取）" aria-label="刷新私有题库">' + refreshIcon + "</button>"
          : '<button class="btn ghost sm" type="button" id="examLoadPrivateBanks">加载私有题库</button>') +
        '<span class="exam-bank-hint">' + (privCount ? "已加载 " + privCount + " 套私有真题" : "私有真题未加载") + "</span>" +
        '<span class="exam-help" title="私有题库需要访问密钥：与发布文章、上传图片用的是同一个密钥，不是私有阅读页的登录账号密码。">?</span>' +
      "</div>" +
      '<div class="exam-bank-list">' + state.banks.map((b) =>
      '<label class="exam-bank"><input type="checkbox" data-bank="' + esc(b.slug) + '"' + (state.selectedBanks.has(b.slug) ? " checked" : "") + ">" +
        '<span class="exam-bank-main"><b>' + esc(b.title) + "</b><span>" + b.questions.length + " 题" + (b.private ? ' · <i class="exam-bank-tag">私有</i>' : "") + "</span></span></label>").join("") + "</div>";
  }

  function articlePanelHTML() {
    const projects = projectList();
    const pid = state.project || (projects[0] && projects[0].id) || "";
    const groups = groupList(pid);
    const gid = state.group || (groups[0] && groups[0].id) || "";
    state.project = pid;
    state.group = gid;
    const g = groups.find((x) => x.id === gid);
    const docs = docsOfGroup(g);
    return (
      '<div class="exam-scope">' +
        '<select id="examProject">' + projects.map((p) => '<option value="' + esc(p.id) + '"' + (p.id === pid ? " selected" : "") + ">" + esc(p.name) + "</option>").join("") + "</select>" +
        '<select id="examGroup">' + groups.map((x) => '<option value="' + esc(x.id) + '"' + (x.id === gid ? " selected" : "") + ">" + esc(x.title) + "</option>").join("") + "</select>" +
        '<button class="btn ghost sm" type="button" id="examSelectAll">全选本组</button>' +
        '<button class="btn ghost sm" type="button" id="examClearDocs">清空</button>' +
        '<label class="exam-check exam-perdoc">每篇生成 <input id="examPerDoc" type="number" min="1" max="20" value="' + state.perDoc + '"> 题</label>' +
      "</div>" +
      '<div class="exam-doclist">' + docs.map((d) =>
        '<label class="exam-check exam-doc"><input type="checkbox" data-doc="' + esc(d.slug) + '"' + (state.selectedDocs.has(d.slug) ? " checked" : "") + "> " + esc(d.title) + "</label>").join("") + "</div>" +
      '<p class="exam-hint">已选 ' + state.selectedDocs.size + " 篇文档；生成的题目来自文中的术语和定义句，属于规则生成，适合快速自测。</p>"
    );
  }

  function privatePanelHTML() {
    if (state.privateLoading) return '<div class="exam-loading"><span class="spinner"></span>正在加载私有区文档…</div>';
    if (state.privateError) {
      return '<div class="exam-empty exam-private-err">' + esc(state.privateError) +
        ' <button class="btn ghost sm" type="button" id="examPrivateRetry">重试</button></div>';
    }
    if (!state.privateList) {
      return '<div class="exam-empty exam-private-intro">私有区文档需要访问密钥才能读取。' +
        '<span class="exam-help" title="访问密钥与发布文章、上传图片用的是同一个，不是私有阅读页的登录账号密码。">?</span><br>' +
        '<button class="btn ghost sm" type="button" id="examPrivateLoad">加载私有区</button></div>';
    }
    const books = state.privateList;
    const total = books.reduce((n, b) => n + (b.docs || []).length, 0);
    return '<div class="exam-scope">' +
        '<button class="btn ghost sm" type="button" id="examPrivateAll">全选</button>' +
        '<button class="btn ghost sm" type="button" id="examPrivateClear">清空</button>' +
        '<label class="exam-check exam-perdoc">每篇生成 <input id="examPPerDoc" type="number" min="1" max="20" value="' + state.perDoc + '"> 题</label>' +
      "</div>" +
      '<p class="exam-hint">共 ' + books.length + " 个专栏、" + total + " 篇私有文档；题库文档直接抽题，其余按知识点生成。已选 " + state.selectedPrivate.size + " 篇。</p>" +
      '<div class="exam-doclist exam-privatelist">' +
        books.map((b) =>
          '<div class="exam-pbook"><div class="exam-pbook-title">' + esc(b.name) + " · " + (b.docs || []).length + " 篇</div>" +
            (b.docs || []).map((d) =>
              '<label class="exam-check exam-doc"><input type="checkbox" data-pdoc="' + esc(d.slug) + '"' + (state.selectedPrivate.has(d.slug) ? " checked" : "") + "> " + esc(d.title) + "</label>").join("") +
          "</div>").join("") +
      "</div>";
  }

  function renderPanel() {
    const panel = $("#examPanel");
    if (!panel) return;
    if (state.tab === "bank" && !state.banks && !state.scanning) {
      scanBanks().then(() => renderPanel());
    }
    panel.innerHTML = state.tab === "bank" ? bankPanelHTML() : (state.tab === "private" ? privatePanelHTML() : articlePanelHTML());
    bindPanel();
    updatePool();
  }

  function bindPanel() {
    if (state.tab === "bank") {
      const privBtn = $("#examLoadPrivateBanks");
      if (privBtn) privBtn.addEventListener("click", loadPrivateBanks);
      $$("#examPanel [data-bank]").forEach((cb) => cb.addEventListener("change", () => {
        const slug = cb.getAttribute("data-bank");
        if (cb.checked) state.selectedBanks.add(slug); else state.selectedBanks.delete(slug);
        updatePool();
      }));
    } else if (state.tab === "private") {
      const load = $("#examPrivateLoad") || $("#examPrivateRetry");
      if (load) load.addEventListener("click", loadPrivateSources);
      const all = $("#examPrivateAll");
      if (all) all.addEventListener("click", () => {
        (state.privateList || []).forEach((b) => (b.docs || []).forEach((d) => state.selectedPrivate.add(d.slug)));
        renderPanel();
      });
      const clear = $("#examPrivateClear");
      if (clear) clear.addEventListener("click", () => { state.selectedPrivate.clear(); renderPanel(); });
      const per = $("#examPPerDoc");
      if (per) per.addEventListener("change", () => { state.perDoc = Math.max(1, Math.min(20, Number(per.value) || 5)); updatePool(); });
      $$("#examPanel [data-pdoc]").forEach((cb) => cb.addEventListener("change", () => {
        const slug = cb.getAttribute("data-pdoc");
        if (cb.checked) state.selectedPrivate.add(slug); else state.selectedPrivate.delete(slug);
        const hint = document.querySelector(".exam-privatelist");
        updatePool();
      }));
    } else {
      const pidSel = $("#examProject");
      const gSel = $("#examGroup");
      if (pidSel) pidSel.addEventListener("change", () => {
        state.project = pidSel.value;
        state.group = "";
        state.selectedDocs.clear();
        renderPanel();
      });
      if (gSel) gSel.addEventListener("change", () => { state.group = gSel.value; renderPanel(); });
      $$("#examPanel [data-doc]").forEach((cb) => cb.addEventListener("change", () => {
        const slug = cb.getAttribute("data-doc");
        if (cb.checked) state.selectedDocs.add(slug); else state.selectedDocs.delete(slug);
        updatePool();
      }));
      const all = $("#examSelectAll");
      if (all) all.addEventListener("click", () => {
        const g = groupList(state.project).find((x) => x.id === state.group);
        docsOfGroup(g).forEach((d) => state.selectedDocs.add(d.slug));
        renderPanel();
      });
      const clear = $("#examClearDocs");
      if (clear) clear.addEventListener("click", () => { state.selectedDocs.clear(); renderPanel(); });
      const per = $("#examPerDoc");
      if (per) per.addEventListener("change", () => { state.perDoc = Math.max(1, Math.min(20, Number(per.value) || 5)); updatePool(); });
    }
  }

  function selectedPoolSize() {
    if (state.tab === "bank") {
      if (!state.banks) return 0;
      return state.banks.filter((b) => state.selectedBanks.has(b.slug))
        .reduce((n, b) => n + b.questions.filter((q) => state.types[q.type]).length, 0);
    }
    if (state.tab === "private") return state.selectedPrivate.size * state.perDoc;
    return state.selectedDocs.size * state.perDoc;
  }

  function updatePool() {
    const el = $("#examPool");
    if (!el) return;
    const n = selectedPoolSize();
    el.textContent = n ? "预计可抽 " + n + " 题" : "请先选择题库或文章范围";
  }

  function showSetup() {
    state.exam = null;
    state.main.innerHTML = setupHTML();
    bindSetup();
    if (state.tab === "bank") {
      scanBanks().then(() => renderPanel());
    } else {
      renderPanel();
    }
  }

  function bindSetup() {
    $$(".exam-tabs [data-tab]").forEach((b) => b.addEventListener("click", () => {
      state.tab = b.getAttribute("data-tab");
      $$(".exam-tabs [data-tab]").forEach((x) => x.classList.toggle("active", x === b));
      renderPanel();
    }));
    $("#examCount").addEventListener("change", (e) => { state.count = Number(e.target.value); });
    $("#examMinutes").addEventListener("change", (e) => { state.minutes = Number(e.target.value); });
    $$(".exam-settings [data-type]").forEach((cb) => cb.addEventListener("change", () => {
      state.types[cb.getAttribute("data-type")] = cb.checked;
      updatePool();
    }));
    $("#examShuffle").addEventListener("change", (e) => { state.shuffle = e.target.checked; });
    $("#examStart").addEventListener("click", startExam);
    $$(".exam-history-row.clickable").forEach((b) => b.addEventListener("click", () => {
      const id = b.getAttribute("data-hist");
      const rec = loadHistory().find((x) => x.id === id);
      if (!rec || !rec.questions) { toast("这条记录没有保存题目详情"); return; }
      renderResult({
        title: rec.mode,
        questions: rec.questions,
        answers: rec.answers,
        codes: rec.codes,
        submitted: { correct: rec.correct, total: rec.total, graded: rec.graded, score: rec.score, seconds: rec.seconds, details: rec.details },
      }, true);
    }));
  }

  /* ---------------- 组卷 ---------------- */
  async function collectBankQuestions() {
    const selected = (state.banks || []).filter((b) => state.selectedBanks.has(b.slug));
    let all = [];
    selected.forEach((b) => { all = all.concat(b.questions); });
    return all.filter((q) => state.types[q.type]);
  }

  async function collectGeneratedQuestions() {
    const docs = Array.from(state.selectedDocs);
    const out = [];
    const meta = window.KBApp.docsMeta || {};
    for (const slug of docs.slice(0, 40)) {
      const m = meta[slug];
      if (!m) continue;
      const doc = await window.KBApp.getDoc(slug);
      if (!doc || !doc.body) continue;
      out.push(...generateFromDoc(doc.body, { slug, title: m.title }, state.perDoc));
      if (out.length >= 500) break;
    }
    return out;
  }

  async function collectPrivateQuestions() {
    const docs = Array.from(state.selectedPrivate);
    const out = [];
    for (const slug of docs.slice(0, 60)) {
      let d;
      try { d = await fetchPrivateDoc(slug); } catch (e) { continue; }
      if (!d || !d.body) continue;
      const meta = { slug, title: d.title, private: true };
      const parsed = parseBank(d.body, meta);
      if (parsed.length >= 3 || parsed.some((q) => q.type === "code")) out.push(...parsed);
      else out.push(...generateFromDoc(d.body, meta, state.perDoc));
      if (out.length >= 800) break;
    }
    return out.filter((q) => state.types[q.type]);
  }

  async function startExam() {
    const btn = $("#examStart");
    btn.disabled = true;
    btn.textContent = "组卷中…";
    try {
      let pool = [];
      let modeName = "";
      if (state.tab === "bank") {
        pool = await collectBankQuestions();
        modeName = "站内真题题库";
      } else if (state.tab === "private") {
        pool = await collectPrivateQuestions();
        modeName = "私有区题库";
      } else {
        pool = await collectGeneratedQuestions();
        modeName = "文章生成题库";
      }
      if (!pool.length) throw new Error("没有可用的题目，请检查题库或文章范围");
      if (state.shuffle) pool = shuffleArr(pool);
      const questions = pool.slice(0, Math.max(1, Math.min(state.count, pool.length)));
      state.exam = {
        title: modeName,
        questions,
        answers: questions.map(() => []),
        codes: questions.map(() => null),
        index: 0,
        startAt: Date.now(),
        endAt: state.minutes ? Date.now() + state.minutes * 60000 : 0,
        mode: modeName,
      };
      saveSnapshot();
      showExam();
      startTimer();
    } catch (e) {
      toast(e.message || "组卷失败");
      btn.disabled = false;
      btn.textContent = "开始考试";
    }
  }

  function saveSnapshot() {
    if (!state.exam) return;
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify({ exam: state.exam, savedAt: Date.now() }));
    } catch (e) { /* 忽略 */ }
  }
  function clearSnapshot() {
    try { localStorage.removeItem(STATE_KEY); } catch (e) { /* 忽略 */ }
  }
  function readSnapshot() {
    try {
      const raw = localStorage.getItem(STATE_KEY);
      if (!raw) return null;
      const d = JSON.parse(raw);
      if (!d.exam || !Array.isArray(d.exam.questions)) return null;
      d.exam.questions.forEach(normalizeQuestionNo);
      if (!Array.isArray(d.exam.codes)) d.exam.codes = d.exam.questions.map(() => null);
      d.exam.questions.forEach((q) => { if (q && q.type === "code") q.ungraded = true; });
      return d.exam;
    } catch (e) { return null; }
  }

  /* ---------------- 考试页 ---------------- */
  function startTimer() {
    stopTimer();
    updateTimer();
    state.timer = setInterval(() => {
      updateTimer();
      if (state.exam && state.exam.endAt && Date.now() >= state.exam.endAt) {
        stopTimer();
        toast("考试时间到，自动交卷");
        submitExam(true);
      }
    }, 1000);
  }
  function stopTimer() { if (state.timer) { clearInterval(state.timer); state.timer = null; } }

  function formatLeft(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(s / 60);
    return String(m).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
  }
  function updateTimer() {
    const el = $("#examTimer");
    if (!el || !state.exam) return;
    el.textContent = state.exam.endAt ? formatLeft(state.exam.endAt - Date.now()) : "不限时";
    el.classList.toggle("danger", !!state.exam.endAt && state.exam.endAt - Date.now() < 5 * 60000);
  }

  function hasAnswer(exam, i) {
    const q = exam.questions[i];
    if (!q) return false;
    if (q.type === "code") {
      const c = exam.codes && exam.codes[i];
      return !!(c && String(c.code || "").trim());
    }
    const a = exam.answers[i];
    return !!(a && a.length);
  }

  function answeredCount() {
    if (!state.exam) return 0;
    let n = 0;
    state.exam.questions.forEach((q, i) => { if (hasAnswer(state.exam, i)) n++; });
    return n;
  }

  function syncAnsweredUI() {
    if (!state.exam) return;
    const el = $("#examAnswered");
    if (el) el.textContent = "已答 " + answeredCount() + "/" + state.exam.questions.length;
    const btn = $('#examNavGrid .exam-num[data-i="' + state.exam.index + '"]');
    if (btn) btn.classList.toggle("answered", hasAnswer(state.exam, state.exam.index));
  }

  function showExam() {
    const exam = state.exam;
    const q = exam.questions[exam.index];
    state.main.innerHTML =
      '<div class="exam-run">' +
        '<header class="exam-run-head">' +
          '<div class="exam-run-title"><b>' + esc(exam.title) + "</b><span>" + exam.questions.length + " 题</span></div>" +
          '<div class="exam-run-meta"><span id="examAnswered">已答 ' + answeredCount() + "/" + exam.questions.length + "</span><span id=\"examTimer\" class=\"exam-timer\">--:--</span>" +
          '<button class="btn ghost sm" type="button" id="examExit">退出</button>' +
          '<button class="btn primary sm" type="button" id="examSubmit">交卷</button></div>' +
        "</header>" +
        '<div class="exam-run-body">' +
          '<aside class="exam-nav">' +
            '<div class="exam-nav-head">答题卡</div>' +
            '<div class="exam-nav-grid" id="examNavGrid"></div>' +
            '<div class="exam-nav-legend"><span><i class="dot answered"></i>已答</span><span><i class="dot"></i>未答</span><span><i class="dot current"></i>当前</span></div>' +
          "</aside>" +
          '<main class="exam-question" id="examQuestion"></main>' +
        "</div>" +
      "</div>";
    renderNav();
    renderQuestion();
    $("#examSubmit").addEventListener("click", () => submitExam(false));
    $("#examExit").addEventListener("click", exitExam);
    updateTimer();
  }

  async function exitExam() {
    if (!state.exam) { showSetup(); return; }
    if (!(await KBDialog.confirm("退出考试？当前作答进度会保留，下次进入在线考试可继续。"))) return;
    stopTimer();
    saveSnapshot();
    state.exam = null;
    location.hash = "#/";
  }

  function renderNav() {
    const grid = $("#examNavGrid");
    if (!grid) return;
    grid.innerHTML = state.exam.questions.map((q, i) =>
      '<button type="button" class="exam-num' + (q.type === "code" ? " is-code" : "") + (i === state.exam.index ? " current" : "") + (hasAnswer(state.exam, i) ? " answered" : "") + '" data-i="' + i + '" title="第 ' + (i + 1) + ' 题 · ' + (TYPES[q.type] || "") + '">' + (i + 1) + "</button>").join("");
    $$("#examNavGrid .exam-num").forEach((b) => b.addEventListener("click", () => {
      state.exam.index = Number(b.getAttribute("data-i"));
      renderNav();
      renderQuestion();
    }));
    const answered = $("#examAnswered");
    if (answered) answered.textContent = "已答 " + answeredCount() + "/" + state.exam.questions.length;
  }

  /* ---------------- 编程题（第 1 期：草稿 + 样例自测） ---------------- */
  function codeStateFor(exam, i, q) {
    let c = exam.codes[i];
    if (!c || typeof c !== "object") {
      c = exam.codes[i] = { lang: (q.languages && q.languages[0]) || "javascript", byLang: {}, code: "" };
    }
    if (!c.byLang) c.byLang = {};
    if (!c.lang || (q.languages || []).indexOf(c.lang) < 0) {
      c.lang = (q.languages && q.languages[0]) || "javascript";
    }
    return c;
  }

  function codeTextOf(q, c) {
    const v = c.byLang[c.lang];
    if (typeof v === "string") return v;
    return (q.templates && q.templates[c.lang]) || "";
  }

  function scheduleSnapshot() {
    clearTimeout(state.snapshotTimer);
    state.snapshotTimer = setTimeout(saveSnapshot, 400);
  }

  function judgeOutHTML(q, judge) {
    if (!judge) return "";
    const tests = q.tests || [];
    const head = '<div class="exam-code-title">判题结果 · 通过 ' + judge.passed + "/" + judge.total + " 用例" +
      (judge.elapsedMs ? " · " + judge.elapsedMs + " ms" : "") + "</div>";
    const list = (judge.results || []).map((r, i) => {
      const t = tests[i] || {};
      const hidden = !!t.hidden;
      let body = "";
      if (!hidden) {
        body = "<span>输入：" + esc(t.input) + "</span><span>期望：" + esc(t.expected) + "</span>" +
          (r.got !== undefined ? "<span>实际：" + esc(r.got) + "</span>" : "") +
          (r.error ? "<span>错误：" + esc(r.error) + "</span>" : "");
      } else if (r.error) {
        body = "<span>错误：" + esc(r.error) + "</span>";
      }
      return '<div class="exam-code-case ' + (r.ok ? "ok" : "bad") + '"><b>用例 ' + (i + 1) +
        (hidden ? "（隐藏）" : "") + " " + (r.ok ? "通过" : "未通过") + "</b>" + body + "</div>";
    }).join("");
    return head + list;
  }

  function judgeEndpoint() {
    const h = location.hostname;
    const local = h === "localhost" || h === "127.0.0.1" || h === "::1";
    if (!local && window.KB_JUDGE_BASE) return String(window.KB_JUDGE_BASE).replace(/\/$/, "") + "/api/judge";
    return apiBase() + "/api/judge";
  }

  async function judgeSubmit(q, c, out, box) {
    if (!out) return;
    const tests = q.tests || [];
    if (!tests.length) { out.innerHTML = '<div class="exam-code-note">这道题没有配置用例，无法判题。</div>'; return; }
    const langMap = { js: "javascript", javascript: "javascript", py: "python", python: "python", java: "java" };
    const language = langMap[String(c.lang || "").toLowerCase()] || c.lang;
    if (language !== "javascript" && language !== "python" && language !== "java") {
      out.innerHTML = '<div class="exam-code-note">当前语言暂不支持自动判题，可运行 JavaScript 样例或对照参考实现。</div>';
      return;
    }
    const btn = box ? $("#examCodeJudge", box) : null;
    if (btn) { btn.disabled = true; btn.textContent = "判题中…"; }
    out.innerHTML = '<div class="exam-code-note">正在提交到判题服务…</div>';
    try {
      const headers = { "Content-Type": "application/json" };
      if (window.KB_JUDGE_TOKEN) headers["X-Judge-Token"] = window.KB_JUDGE_TOKEN;
      const res = await fetch(judgeEndpoint(), {
        method: "POST",
        headers: headers,
        body: JSON.stringify({
          language: language,
          code: codeTextOf(q, c),
          entry: ((q.judge && q.judge.entries) || {})[language] || (q.judge && q.judge.entry) || q.entry || "",
          tests: tests.map((t) => ({ input: t.input, expected: t.expected, hidden: !!t.hidden })),
          timeLimitMs: (q.judge && q.judge.timeLimitMs) || 1000,
        }),
      });
      let data = null;
      try { data = await res.json(); } catch (e) { data = null; }
      if (res.status === 404 || !data) {
        out.innerHTML = '<div class="exam-code-note bad">没有找到判题服务。本地请用 <code>python docs/yondata-kb/tools/wiki_server.py</code> 启动；线上站点暂未部署判题。</div>';
        return;
      }
      if (!res.ok || !data.ok) {
        const msg = (data && (data.message || data.error)) || ("HTTP " + res.status);
        out.innerHTML = '<div class="exam-code-note bad">判题失败：' + esc(msg) + "</div>";
        return;
      }
      c.judge = {
        language: data.language,
        passed: data.passed,
        total: data.total,
        results: data.results || [],
        elapsedMs: data.elapsedMs || 0,
        ts: Date.now(),
      };
      c.code = codeTextOf(q, c);
      scheduleSnapshot();
      out.innerHTML = judgeOutHTML(q, c.judge);
    } catch (e) {
      out.innerHTML = '<div class="exam-code-note bad">判题服务不可用：' + esc(e.message || e) + "</div>";
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "提交判题"; }
    }
  }

  function renderCodeQuestion(box, q) {
    const exam = state.exam;
    const c = codeStateFor(exam, exam.index, q);
    const langs = q.languages || ["javascript"];
    const langBtns = langs.map((l) =>
      '<button type="button" class="exam-code-lang' + (l === c.lang ? " active" : "") + '" data-lang="' + esc(l) + '">' + esc(l) + "</button>").join("");
    box.innerHTML =
      '<div class="exam-q-head"><span class="exam-q-type">' + (TYPES[q.type] || "编程题") + "</span>" +
        '<span class="exam-q-index">第 ' + (exam.index + 1) + " / " + exam.questions.length + " 题</span>" +
        (q.source ? '<a class="exam-q-src" href="' + sourceHref(q) + '">来源：' + esc(q.source.title) + "</a>" : "") +
      "</div>" +
      '<div class="exam-stem">' + renderRich(q.stem) + "</div>" +
      '<div class="exam-code-editor">' +
        '<div class="exam-code-bar"><div class="exam-code-langs">' + langBtns + "</div>" +
          '<div class="exam-code-actions">' +
            '<button class="btn primary sm" type="button" id="examCodeJudge">提交判题</button>' +
            '<button class="btn ghost sm" type="button" id="examCodeRun">运行样例</button>' +
            '<button class="btn ghost sm" type="button" id="examCodeReset">重置模板</button>' +
          "</div></div>" +
        '<textarea id="examCodeInput" class="exam-code-input" spellcheck="false" maxlength="20000" placeholder="在这里写代码…"></textarea>' +
        '<div class="exam-code-hint">' + (q.tests && q.tests.length
          ? "Tab 缩进 · 判题支持 " + langs.join(" / ") + " · 全部用例通过才计分"
          : "Tab 缩进 · 本题未配置用例，不自动计分") + "</div>" +
        '<div id="examCodeOut" class="exam-code-out"></div>' +
      "</div>" +
      '<div class="exam-q-actions">' +
        '<button class="btn ghost sm" type="button" id="examPrev"' + (exam.index === 0 ? " disabled" : "") + ">上一题</button>" +
        '<button class="btn ghost sm" type="button" id="examNext"' + (exam.index === exam.questions.length - 1 ? " disabled" : "") + ">下一题</button>" +
      "</div>";

    const ta = $("#examCodeInput", box);
    ta.value = codeTextOf(q, c);
    if (c.judge) $("#examCodeOut", box).innerHTML = judgeOutHTML(q, c.judge);
    const sync = () => {
      c.byLang[c.lang] = ta.value;
      c.code = ta.value;
      syncAnsweredUI();
      scheduleSnapshot();
    };
    ta.addEventListener("input", sync);
    ta.addEventListener("keydown", (e) => {
      if (e.key !== "Tab") return;
      e.preventDefault();
      const start = ta.selectionStart, end = ta.selectionEnd;
      ta.value = ta.value.slice(0, start) + "  " + ta.value.slice(end);
      ta.selectionStart = ta.selectionEnd = start + 2;
      sync();
    });

    $$(".exam-code-lang", box).forEach((b) => b.addEventListener("click", () => {
      sync();
      c.lang = b.getAttribute("data-lang");
      ta.value = codeTextOf(q, c);
      $$(".exam-code-lang", box).forEach((x) => x.classList.toggle("active", x === b));
      $("#examCodeOut", box).innerHTML = "";
      scheduleSnapshot();
    }));
    $("#examCodeReset", box).addEventListener("click", async () => {
      if (!(await KBDialog.confirm("重置为当前语言的初始模板？当前代码会丢失。"))) return;
      ta.value = (q.templates && q.templates[c.lang]) || "";
      sync();
    });
    $("#examCodeRun", box).addEventListener("click", () => runJsSamples(q, c, $("#examCodeOut", box)));
    $("#examCodeJudge", box).addEventListener("click", () => judgeSubmit(q, c, $("#examCodeOut", box), box));
    $("#examPrev").addEventListener("click", () => { exam.index = Math.max(0, exam.index - 1); renderNav(); renderQuestion(); });
    $("#examNext").addEventListener("click", () => { exam.index = Math.min(exam.questions.length - 1, exam.index + 1); renderNav(); renderQuestion(); });
  }

  function runJsSamples(q, c, out) {
    if (!out) return;
    const tests = (q.tests || []).filter((t) => !t.hidden);
    if (!tests.length) { out.innerHTML = '<div class="exam-code-note">这道题没有公开样例。</div>'; return; }
    const mode = (q.judge && q.judge.mode) || "function";
    if (mode !== "function") { out.innerHTML = '<div class="exam-code-note">标准输入模式的题目暂不支持在线运行，可对照参考答案自测。</div>'; return; }
    if (c.lang !== "javascript" && c.lang !== "js") {
      out.innerHTML = '<div class="exam-code-note">样例自测目前只支持 JavaScript，其它语言请对照参考答案自测。</div>';
      return;
    }
    const entries = (q.judge && q.judge.entries) || {};
    const entry = entries[c.lang] || (q.judge && q.judge.entry) || q.entry || "";
    if (!entry) { out.innerHTML = '<div class="exam-code-note">题目未配置入口函数，无法运行样例。</div>'; return; }
    out.innerHTML = '<div class="exam-code-note">运行中…</div>';
    const workerSrc = `
self.onmessage = function (e) {
  var code = e.data.code, entry = e.data.entry, tests = e.data.tests;
  var fn = null;
  try {
    fn = new Function(code + "\\nreturn typeof " + entry + " === 'function' ? " + entry + " : null;")();
  } catch (err) { self.postMessage({ compile: String(err && err.message || err) }); return; }
  if (typeof fn !== "function") { self.postMessage({ missing: entry }); return; }
  var results = [];
  for (var k = 0; k < tests.length; k++) {
    var t = tests[k];
    try {
      var args = JSON.parse(t.input || "[]");
      var ret = fn.apply(null, Array.isArray(args) ? args : [args]);
      var got = JSON.stringify(ret);
      var exp = t.expected;
      try { exp = JSON.stringify(JSON.parse(t.expected)); } catch (e2) { exp = String(t.expected).trim(); }
      results.push({ ok: got === exp, got: got, expected: t.expected });
    } catch (err2) {
      results.push({ ok: false, err: String(err2 && err2.message || err2), expected: t.expected });
    }
  }
  self.postMessage({ results: results });
};`;
    const url = URL.createObjectURL(new Blob([workerSrc], { type: "text/javascript" }));
    const worker = new Worker(url);
    const timer = setTimeout(() => {
      worker.terminate();
      URL.revokeObjectURL(url);
      out.innerHTML = '<div class="exam-code-note bad">运行超时（1.5 秒），请检查是否有死循环。</div>';
    }, (q.judge && q.judge.timeLimitMs) || 1500);
    worker.onmessage = (e) => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      const d = e.data || {};
      if (d.compile) { out.innerHTML = '<div class="exam-code-note bad">语法错误：' + esc(d.compile) + "</div>"; return; }
      if (d.missing) { out.innerHTML = '<div class="exam-code-note bad">没有找到入口函数 <code>' + esc(d.missing) + "</code>。</div>"; return; }
      const list = d.results || [];
      out.innerHTML = '<div class="exam-code-title">样例结果</div>' + list.map((r, i) =>
        '<div class="exam-code-case ' + (r.ok ? "ok" : "bad") + '">' +
          '<b>样例 ' + (i + 1) + " " + (r.ok ? "通过" : "未通过") + "</b>" +
          "<span>期望：" + esc(r.expected) + "</span>" +
          (r.got !== undefined ? "<span>实际：" + esc(r.got) + "</span>" : "") +
          (r.err ? "<span>错误：" + esc(r.err) + "</span>" : "") +
        "</div>").join("");
    };
    worker.onerror = (e) => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      out.innerHTML = '<div class="exam-code-note bad">运行出错：' + esc(e.message || "未知错误") + "</div>";
    };
    worker.postMessage({ code: codeTextOf(q, c), entry: entry, tests: tests.map((t) => ({ input: t.input, expected: t.expected })) });
  }

  function renderQuestion() {
    const box = $("#examQuestion");
    if (!box) return;
    const exam = state.exam;
    const q = normalizeQuestionNo(exam.questions[exam.index]);
    const ans = exam.answers[exam.index] || [];
    if (q.type === "code") { renderCodeQuestion(box, q); return; }
    const inputType = q.type === "multiple" ? "checkbox" : "radio";
    const opts = (q.options || []).map((o) =>
      '<label class="exam-opt' + (ans.indexOf(o.key) >= 0 ? " selected" : "") + '">' +
        '<input type="' + inputType + '" name="q' + exam.index + '" value="' + o.key + '"' + (ans.indexOf(o.key) >= 0 ? " checked" : "") + ">" +
        '<span class="opt-key">' + o.key + "</span>" +
        '<span class="opt-text">' + mdInline(o.text) + "</span>" +
      "</label>").join("");
    box.innerHTML =
      '<div class="exam-q-head"><span class="exam-q-type">' + TYPES[q.type] + "</span>" +
        '<span class="exam-q-index">第 ' + (exam.index + 1) + " / " + exam.questions.length + " 题</span>" +
        (q.originNo ? '<span class="exam-q-origin">原题号 ' + q.originNo + "</span>" : "") +
        (q.source ? '<a class="exam-q-src" href="' + sourceHref(q) + '">来源：' + esc(q.source.title) + "</a>" : "") +
      "</div>" +
      '<div class="exam-stem">' + renderRich(q.stem) + "</div>" +
      '<div class="exam-opts">' + opts + "</div>" +
      '<div class="exam-q-actions">' +
        '<button class="btn ghost sm" type="button" id="examPrev"' + (exam.index === 0 ? " disabled" : "") + ">上一题</button>" +
        '<button class="btn ghost sm" type="button" id="examNext"' + (exam.index === exam.questions.length - 1 ? " disabled" : "") + ">下一题</button>" +
      "</div>";
    $$("input[name=q" + exam.index + "]", box).forEach((input) => input.addEventListener("change", () => {
      const vals = $$("input[name=q" + exam.index + "]:checked", box).map((x) => x.value).sort();
      exam.answers[exam.index] = vals;
      $$(".exam-opt", box).forEach((l) => {
        const key = $("input", l).value;
        l.classList.toggle("selected", vals.indexOf(key) >= 0);
      });
      renderNav();
      saveSnapshot();
    }));
    $("#examPrev").addEventListener("click", () => { exam.index = Math.max(0, exam.index - 1); renderNav(); renderQuestion(); });
    $("#examNext").addEventListener("click", () => { exam.index = Math.min(exam.questions.length - 1, exam.index + 1); renderNav(); renderQuestion(); });
  }

  function sameAnswer(a, b) {
    const x = (a || []).slice().sort().join("");
    const y = (b || []).slice().sort().join("");
    return x === y;
  }

  async function submitExam(auto) {
    if (!state.exam) return;
    if (!auto) {
      const unanswered = state.exam.questions.filter((q, i) => !hasAnswer(state.exam, i)).length;
      if (!(await KBDialog.confirm("还有 " + unanswered + " 题未作答，确定交卷吗？"))) return;
    }
    stopTimer();
    const exam = state.exam;
    let correct = 0;
    let graded = 0;
    const details = exam.questions.map((q, i) => {
      const code = exam.codes ? exam.codes[i] : null;
      if (q.type === "code") {
        const jr = code && code.judge;
        if (jr && jr.total) {
          graded += 1;
          const ok = jr.passed === jr.total;
          if (ok) correct += 1;
          return { q, user: [], code: code, judge: jr, ok: ok };
        }
        return { q, user: [], code: code, ok: null };
      }
      if (q.ungraded) return { q, user: exam.answers[i] || [], code: code, ok: null };
      graded += 1;
      const ok = sameAnswer(exam.answers[i], q.answer);
      if (ok) correct += 1;
      return { q, user: exam.answers[i] || [], code: code, ok };
    });
    const seconds = Math.round((Date.now() - exam.startAt) / 1000);
    const total = exam.questions.length;
    const score = graded ? Math.round((correct / graded) * 100) : 0;
    state.exam.submitted = { correct, total, graded, score, seconds, details };
    const hist = loadHistory();
    hist.unshift({
      id: "e" + Date.now().toString(36),
      ts: Date.now(),
      mode: exam.title,
      score, correct, total, graded, seconds,
      questions: exam.questions,
      answers: exam.answers,
      codes: exam.codes,
      details,
    });
    saveHistory(hist);
    clearSnapshot();
    showResult();
  }

  /* ---------------- 结果页 ---------------- */
  function showResult() {
    renderResult(state.exam, false);
  }

  function codeReviewHTML(q, code, i) {
    const langs = q.languages || [];
    const lang = (code && code.lang) || langs[0] || "";
    const src = (code && code.byLang && code.byLang[lang]) || (code && code.code) || "";
    const judge = code && code.judge;
    const stateText = judge
      ? (judge.passed === judge.total ? "✓ 全部通过" : "✗ " + judge.passed + "/" + judge.total + " 通过")
      : "◌ 未自动评分";
    const cls = judge ? (judge.passed === judge.total ? "ok" : "bad") : "skip";
    const tests = (q.tests || []).filter((t) => !t.hidden);
    const testHTML = tests.length
      ? '<div class="exam-rev-tests"><b>公开样例</b>' + tests.map((t, k) =>
          '<div class="exam-code-case"><b>样例 ' + (k + 1) + "</b><span>输入：" + esc(t.input) +
          "</span><span>期望：" + esc(t.expected) + "</span></div>").join("") + "</div>"
      : "";
    const refHTML = q.reference
      ? '<div class="exam-rev-code"><div class="exam-rev-code-head">参考实现</div><pre><code>' + esc(q.reference) + "</code></pre></div>"
      : "";
    return '<div class="exam-rev-item ' + cls + '" id="examRev' + i + '">' +
      '<div class="exam-rev-head"><b>第 ' + (i + 1) + " 题 · " + (TYPES[q.type] || "编程题") +
        (q.originNo ? ' · <span class="exam-q-origin">原题号 ' + q.originNo + "</span>" : "") +
        "</b><span>" + stateText + "</span></div>" +
      '<div class="exam-stem">' + renderRich(q.stem) + "</div>" +
      '<div class="exam-rev-code"><div class="exam-rev-code-head">你的代码' + (lang ? "（" + esc(lang) + "）" : "") + "</div>" +
        (src ? "<pre><code>" + esc(src) + "</code></pre>" : '<div class="exam-rev-code-empty">没有留下代码</div>') +
      "</div>" +
      (judge ? '<div class="exam-rev-judge">' + judgeOutHTML(q, judge) + "</div>" : "") +
      testHTML + refHTML +
      '<div class="exam-rev-analysis"><b>解析：</b>' + renderRich(q.analysis || "暂无解析") + "</div>" +
      (q.source ? '<a class="exam-q-src" href="' + sourceHref(q) + '">查看原文：' + esc(q.source.title) + "</a>" : "") +
    "</div>";
  }

  function renderResult(exam, fromHistory) {
    const r = exam.submitted;
    const gradedTotal = r.graded != null ? r.graded : r.total;
    const ring = gradedTotal ? Math.round((r.correct / gradedTotal) * 100) : 0;
    const items = r.details.map((d, i) => {
      const q = normalizeQuestionNo(d.q);
      if (q.type === "code") return codeReviewHTML(q, d.code, i);
      const opts = (q.options || []).map((o) => {
        const isCorrect = q.answer.indexOf(o.key) >= 0;
        const isUser = d.user.indexOf(o.key) >= 0;
        return '<div class="exam-rev-opt' + (isCorrect ? " correct" : "") + (isUser && !isCorrect ? " wrong" : "") + '">' +
          '<span class="opt-key">' + o.key + "</span><span>" + mdInline(o.text) + "</span>" +
          (isCorrect ? '<i class="rev-tag">正确答案</i>' : "") + (isUser && !isCorrect ? '<i class="rev-tag wrong">你的选择</i>' : "") + "</div>";
      }).join("");
      const stateText = d.ok === null ? "◌ 未收录答案" : (d.ok ? "✓ 答对" : "✗ 答错");
      const cls = d.ok === null ? "skip" : (d.ok ? "ok" : "bad");
      return '<div class="exam-rev-item ' + cls + '" id="examRev' + i + '">' +
        '<div class="exam-rev-head"><b>第 ' + (i + 1) + " 题 · " + TYPES[q.type] +
          (q.originNo ? ' · <span class="exam-q-origin">原题号 ' + q.originNo + "</span>" : "") + "</b><span>" + stateText + "</span></div>" +
        '<div class="exam-stem">' + renderRich(q.stem) + "</div>" +
        '<div class="exam-rev-opts">' + opts + "</div>" +
        '<div class="exam-rev-analysis"><b>解析：</b>' + renderRich(q.analysis || "暂无解析") + "</div>" +
        knowledgeLinks(q) +
        (q.source ? '<a class="exam-q-src" href="' + sourceHref(q) + '">查看原文：' + esc(q.source.title) + "</a>" : "") +
      "</div>";
    }).join("");
    const grid = r.details.map((d, i) => {
      const cls = d.ok === null ? "skip" : (d.ok ? "ok" : "bad");
      return '<button type="button" class="exam-num ' + cls + (d.q.type === "code" ? " is-code" : "") + '" data-jump="' + i + '" title="第 ' + (i + 1) + " 题 · " + (TYPES[d.q.type] || "") + '">' + (i + 1) + "</button>";
    }).join("");
    state.main.innerHTML =
      '<div class="exam-result">' +
        '<div class="exam-result-head">' +
          '<div class="exam-score" style="--p:' + ring + '"><span>' + r.score + "</span><i>分</i></div>" +
          '<div class="exam-result-meta"><h1>考试完成</h1><p>' + esc(exam.title) + " · 用时 " + formatLeft(r.seconds * 1000) + "</p>" +
            "<p>答对 <b>" + r.correct + "</b> / " + gradedTotal + " 题，正确率 " + ring + "%" +
            (r.total > gradedTotal ? "（另有 " + (r.total - gradedTotal) + " 题未计分）" : "") + "</p></div>" +
          '<div class="exam-result-actions">' +
            (fromHistory ? '<span class="exam-history-tag">历史记录</span>' : "") +
            '<button class="btn ghost sm" type="button" id="examRetryWrong">错题重练</button>' +
            (fromHistory ? "" : '<button class="btn ghost sm" type="button" id="examAgain">再考一次</button>') +
            '<button class="btn primary sm" type="button" id="examBack">返回设置</button></div>' +
        "</div>" +
        '<div class="exam-result-grid" id="examResultGrid">' + grid +
          '<span class="exam-grid-legend"><span><i class="ok"></i>答对</span><span><i class="bad"></i>答错</span><span><i class="skip"></i>未收录</span></span>' +
        "</div>" +
        '<div class="exam-review">' + items + "</div>" +
      "</div>";
    $$("#examResultGrid [data-jump]").forEach((b) => b.addEventListener("click", () => {
      const idx = Number(b.getAttribute("data-jump"));
      const el = document.getElementById("examRev" + idx);
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("flash");
      setTimeout(() => el.classList.remove("flash"), 1800);
    }));
    $("#examBack").addEventListener("click", showSetup);
    const againBtn = $("#examAgain");
    if (againBtn) againBtn.addEventListener("click", () => {
      const old = exam;
      state.exam = Object.assign({}, old, {
        answers: old.questions.map(() => []),
        codes: old.questions.map(() => null),
        index: 0,
        startAt: Date.now(),
        endAt: state.minutes ? Date.now() + state.minutes * 60000 : 0,
        submitted: null,
      });
      saveSnapshot();
      showExam();
      startTimer();
    });
    $("#examRetryWrong").addEventListener("click", () => {
      const wrong = r.details.filter((d) => d.ok === false).map((d) => d.q);
      if (!wrong.length) { toast("这次没有错题"); return; }
      state.exam = {
        title: "错题重练（" + wrong.length + " 题）",
        questions: wrong,
        answers: wrong.map(() => []),
        codes: wrong.map(() => null),
        index: 0,
        startAt: Date.now(),
        endAt: 0,
        mode: "错题重练",
      };
      saveSnapshot();
      showExam();
      startTimer();
    });
  }

  /* ---------------- 入口 ---------------- */
  async function open(main) {
    state.main = main || $("#content");
    stopTimer();
    const snap = readSnapshot();
    if (snap && !snap.submitted) {
      if (await KBDialog.confirm("发现未完成的考试（" + snap.questions.length + " 题），继续上次考试吗？")) {
        state.exam = snap;
        showExam();
        startTimer();
        return;
      }
      clearSnapshot();
    }
    showSetup();
  }

  window.KBExam = { open };
})();
