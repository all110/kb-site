/* ============================================================
   求职知识库 — 文档评论
   有后端时走 /api/comments（SQLite）；静态托管时退回 localStorage。
   ============================================================ */
(function () {
  "use strict";

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const KEY = "kb:comments";
  const MAX_QUOTE = 240;

  const state = { slug: null, quote: "", quoteAnchor: null, open: false, editing: null };
  let pendingExport = null;
  let cache = [];          // 当前文档评论
  let pop = null;          // { el, quote, kind } 正文旁的小气泡
  let savedRange = null;   // 富文本工具栏操作前的选区

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const mode = () => (window.KBApp ? window.KBApp.mode : "static");
  const api = (path, opts) => window.KBApp.api(path, opts);

  /* ---------------- 存储 ---------------- */
  function loadAllLocal() {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) || "{}");
      return v && typeof v === "object" ? v : {};
    } catch (e) { return {}; }
  }
  function saveAllLocal(all) {
    try {
      localStorage.setItem(KEY, JSON.stringify(all));
      return true;
    } catch (e) { toast("保存失败：本地存储可能已满"); return false; }
  }

  async function listFor(slug) {
    if (!slug) return [];
    if (mode() === "api") {
      try { return await api("/api/comments/" + encodeURIComponent(slug)); } catch (e) { /* 回退 */ }
    }
    return loadAllLocal()[slug] || [];
  }
  async function listAll() {
    if (mode() === "api") {
      try { return await api("/api/comments"); } catch (e) { /* 回退 */ }
    }
    const all = loadAllLocal();
    return Object.keys(all).flatMap((slug) => (all[slug] || []).map((c) => Object.assign({ slug }, c)));
  }

  async function addComment(slug, quote, body, anchor) {
    if (mode() === "api") {
      try {
        return await api("/api/comments/" + encodeURIComponent(slug), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ quote, body, anchor: anchor || null }),
        });
      } catch (e) { /* 回退 */ }
    }
    const all = loadAllLocal();
    const arr = Array.isArray(all[slug]) ? all[slug] : (all[slug] = []);
    const item = {
      id: "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      quote, body, anchor: anchor || null, ts: Date.now(), resolved: false,
    };
    arr.push(item);
    saveAllLocal(all);
    return item;
  }

  async function updateComment(slug, id, patch) {
    if (mode() === "api") {
      try {
        await api("/api/comments/" + encodeURIComponent(slug) + "/" + encodeURIComponent(id), {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch || {}),
        });
        return;
      } catch (e) { /* 回退 */ }
    }
    const all = loadAllLocal();
    const arr = all[slug] || [];
    const c = arr.find((x) => x.id === id);
    if (c) { Object.assign(c, patch || {}); saveAllLocal(all); }
  }

  async function deleteComment(slug, id) {
    if (mode() === "api") {
      try {
        await api("/api/comments/" + encodeURIComponent(slug) + "/" + encodeURIComponent(id), { method: "DELETE" });
        return;
      } catch (e) { /* 回退 */ }
    }
    const all = loadAllLocal();
    all[slug] = (all[slug] || []).filter((x) => x.id !== id);
    if (!all[slug].length) delete all[slug];
    saveAllLocal(all);
  }

  /* ---------------- 富文本评论 ---------------- */
  const RICH_TAGS = { B: 1, STRONG: 1, I: 1, EM: 1, U: 1, S: 1, STRIKE: 1, BR: 1, DIV: 1, P: 1, SPAN: 1, FONT: 1 };
  const RICH_STYLE = ["color", "font-size", "font-family", "font-weight", "font-style", "text-decoration", "text-decoration-line"];

  function looksHTML(s) { return /<\/?(b|strong|i|em|u|s|strike|span|font|div|br|p)\b/i.test(String(s || "")); }

  function sanitizeRich(html) {
    const tpl = document.createElement("template");
    tpl.innerHTML = String(html || "");
    const drop = { SCRIPT: 1, STYLE: 1, IFRAME: 1, OBJECT: 1, EMBED: 1, LINK: 1, META: 1 };
    (function walk(node) {
      Array.from(node.childNodes).forEach((n) => {
        if (n.nodeType === 3) return;
        if (n.nodeType !== 1) { n.remove(); return; }
        const tag = n.tagName;
        if (drop[tag]) { n.remove(); return; }
        walk(n);
        if (!RICH_TAGS[tag]) {
          const frag = document.createDocumentFragment();
          while (n.firstChild) frag.appendChild(n.firstChild);
          n.replaceWith(frag);
          return;
        }
        const keep = {};
        const st = n.getAttribute("style") || "";
        st.split(";").forEach((part) => {
          const i = part.indexOf(":");
          if (i < 0) return;
          const k = part.slice(0, i).trim().toLowerCase();
          const v = part.slice(i + 1).trim();
          if (RICH_STYLE.indexOf(k) >= 0 && v && !/url\(|expression|javascript:/i.test(v)) keep[k] = v;
        });
        if (tag === "FONT") {
          const c = n.getAttribute("color"); if (c) keep.color = c;
          const f = n.getAttribute("face"); if (f) keep["font-family"] = f;
          const sz = n.getAttribute("size");
          const map = { "1": "11px", "2": "12px", "3": "13.5px", "4": "15px", "5": "17px", "6": "19px", "7": "22px" };
          if (sz && map[sz]) keep["font-size"] = map[sz];
        }
        Array.from(n.attributes).forEach((a) => n.removeAttribute(a.name));
        const out = Object.keys(keep).map((k) => k + ":" + keep[k]).join(";");
        if (out) n.setAttribute("style", out);
      });
    })(tpl.content);
    return tpl.innerHTML;
  }

  function renderCommentBody(body) {
    const s = String(body || "");
    return looksHTML(s) ? sanitizeRich(s) : esc(s).replace(/\n/g, "<br>");
  }

  function plainOf(html) {
    const d = document.createElement("div");
    d.innerHTML = sanitizeRich(html);
    return (d.textContent || "").replace(/[\u200b\u00a0]/g, " ").trim();
  }

  function editorEl() { return $("#cmtInput"); }
  function getEditorHTML() { const e = editorEl(); return e ? (e.innerHTML || "").trim() : ""; }
  function clearEditor() { const e = editorEl(); if (e) e.innerHTML = ""; }
  function editorFocus() { const e = editorEl(); if (e) e.focus(); }

  function syncComposerUI() {
    const add = $("#cmtAdd");
    const cancel = $("#cmtCancelEdit");
    if (add) add.textContent = state.editing ? "保存修改" : "添加评论";
    if (cancel) cancel.hidden = !state.editing;
  }
  function resetComposer() {
    state.editing = null;
    clearEditor();
    setQuote("");
    syncComposerUI();
  }

  function execFmt(cmd) {
    document.execCommand("styleWithCSS", false, true);
    document.execCommand(cmd, false, null);
    editorFocus();
  }

  function restoreSel() {
    if (!savedRange) return;
    try {
      const s = window.getSelection();
      s.removeAllRanges();
      s.addRange(savedRange);
    } catch (e) { /* 选区已失效 */ }
  }

  function wrapSelStyle(styles) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return false;
    const range = sel.getRangeAt(0);
    const span = document.createElement("span");
    Object.keys(styles).forEach((k) => span.style.setProperty(k, styles[k]));
    try { range.surroundContents(span); }
    catch (e) { span.appendChild(range.extractContents()); range.insertNode(span); }
    const nr = document.createRange();
    nr.selectNodeContents(span);
    sel.removeAllRanges();
    sel.addRange(nr);
    editorFocus();
    return true;
  }

  function insertStyleCaret(styles) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const span = document.createElement("span");
    Object.keys(styles).forEach((k) => span.style.setProperty(k, styles[k]));
    span.appendChild(document.createTextNode("\u200b"));
    const r = sel.getRangeAt(0);
    r.insertNode(span);
    const nr = document.createRange();
    nr.setStart(span.firstChild, 1);
    nr.collapse(true);
    sel.removeAllRanges();
    sel.addRange(nr);
    editorFocus();
  }

  function applyColor(color) {
    restoreSel();
    if (!wrapSelStyle({ color })) {
      document.execCommand("styleWithCSS", false, true);
      document.execCommand("foreColor", false, color);
      editorFocus();
    }
  }
  function applySize(px) {
    restoreSel();
    if (!wrapSelStyle({ "font-size": px })) insertStyleCaret({ "font-size": px });
  }
  function applyFont(family) {
    restoreSel();
    if (!wrapSelStyle({ "font-family": family })) insertStyleCaret({ "font-family": family });
  }

  function startEdit(id) {
    const c = cache.find((x) => x.id === id);
    if (!c) return;
    state.editing = id;
    const e = editorEl();
    if (e) e.innerHTML = renderCommentBody(c.body);
    setQuote(c.quote || "", c.anchor || null);
    syncComposerUI();
    if (e) {
      e.focus();
      try {
        const r = document.createRange();
        r.selectNodeContents(e);
        r.collapse(false);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
      } catch (err) { /* 忽略 */ }
      const box = e.closest(".cmt-compose");
      if (box) box.scrollIntoView({ block: "nearest" });
    }
  }

  /* ---------------- 小工具 ---------------- */
  function toast(msg) {
    if (window.KBApp && window.KBApp.toast) window.KBApp.toast(msg);
  }
  function nowText(ts) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  function docMeta(slug) {
    return (window.KBApp && window.KBApp.docsMeta[slug]) || null;
  }
  function docTitle(slug) {
    const m = docMeta(slug);
    return m ? m.title : slug;
  }
  function docSource(slug) {
    const m = docMeta(slug);
    return m && m.source ? m.source : "docs/*/" + slug + ".md";
  }
  function selectionInContent() {
    const sel = window.getSelection && window.getSelection();
    if (!sel || sel.isCollapsed) return "";
    const node = sel.anchorNode;
    const content = $("#content");
    if (!node || !content || !content.contains(node)) return "";
    const text = sel.toString().replace(/\s+/g, " ").trim();
    if (text.length < 2) return "";
    return text.length > MAX_QUOTE ? text.slice(0, MAX_QUOTE) + "…" : text;
  }
  function selectionAnchor() {
    try {
      const sel = window.getSelection && window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount || !window.KBAnchors) return null;
      return window.KBAnchors.fromRange(sel.getRangeAt(0));
    } catch (e) { return null; }
  }

  function locateAnchor(anchor) {
    if (!anchor || !anchor.blockId) return false;
    const content = $("#content");
    const area = $("#main");
    if (!content || !area) return false;
    const el = content.querySelector('[data-block-id="' + String(anchor.blockId).replace(/"/g, '\\"') + '"]');
    if (!el) return false;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let pos = 0;
    let startNode = null;
    let startOff = 0;
    let endNode = null;
    let endOff = 0;
    let node;
    while ((node = walker.nextNode())) {
      const len = node.nodeValue.length;
      if (!startNode && pos + len > anchor.start) { startNode = node; startOff = anchor.start - pos; }
      if (pos + len >= anchor.end) { endNode = node; endOff = anchor.end - pos; break; }
      pos += len;
    }
    if (!startNode || !endNode) return false;
    try {
      const range = document.createRange();
      range.setStart(startNode, Math.max(0, startOff));
      range.setEnd(endNode, Math.max(0, Math.min(endOff, endNode.nodeValue.length)));
      const rect = range.getBoundingClientRect();
      area.scrollTo({ top: rect.top - area.getBoundingClientRect().top + area.scrollTop - 96, behavior: "smooth" });
      el.classList.add("mm-flash");
      setTimeout(() => el.classList.remove("mm-flash"), 1200);
      if (window.Highlight && CSS && CSS.highlights) {
        CSS.highlights.set("kb-cmt-hit", new Highlight(range));
        setTimeout(() => CSS.highlights.delete("kb-cmt-hit"), 2200);
      }
      return true;
    } catch (e) { return false; }
  }

  function locateComment(c) {
    if (c && c.anchor && locateAnchor(c.anchor)) return true;
    return c && c.quote ? locateQuote(c.quote) : false;
  }

  function locateQuote(quote) {
    const content = $("#content");
    const area = $("#main");
    if (!content || !area || !quote) return false;
    const needles = [quote.slice(0, 40), quote.slice(0, 12)];
    for (const needle of needles) {
      if (!needle) continue;
      const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const idx = node.nodeValue.indexOf(needle);
        if (idx < 0) continue;
        const range = document.createRange();
        range.setStart(node, idx);
        range.setEnd(node, Math.min(node.nodeValue.length, idx + needle.length));
        const rect = range.getBoundingClientRect();
        area.scrollTo({ top: rect.top - area.getBoundingClientRect().top + area.scrollTop - 96, behavior: "smooth" });
        try {
          if (window.Highlight && CSS && CSS.highlights) {
            CSS.highlights.set("kb-cmt-hit", new Highlight(range));
            setTimeout(() => CSS.highlights.delete("kb-cmt-hit"), 2200);
          }
        } catch (e) { /* 忽略 */ }
        return true;
      }
    }
    return false;
  }

  /* ---------------- 渲染 ---------------- */
  function unresolvedCount(items) {
    return items.filter((c) => !c.resolved).length;
  }

  function renderBadge() {
    const n = unresolvedCount(cache);
    const badge = $("#docCmtBadge");
    if (badge) {
      badge.textContent = String(n);
      badge.hidden = n === 0;
    }
    const cnt = $("#cmtCount");
    if (cnt) {
      cnt.textContent = String(n);
      cnt.hidden = n === 0;
    }
  }

  function renderList() {
    const box = $("#cmtList");
    if (!box) return;
    const items = cache.slice().sort((a, b) => (a.resolved ? 1 : 0) - (b.resolved ? 1 : 0) || b.ts - a.ts);
    renderBadge();
    if (!items.length) {
      box.innerHTML = '<div class="cmt-empty"><div class="cmt-empty-ic">💬</div>' +
        "<p>这篇文档还没有评论。</p>" +
        '<p class="cmt-empty-tip">可以先在正文里选中一段文字，再点「引用选中文字」。</p></div>';
      return;
    }
    box.innerHTML = items.map((c) => {
      const quote = c.quote
        ? '<button type="button" class="cmt-quote-b" data-act="locate" data-id="' + esc(c.id) + '" title="定位到原文">' +
            '<span class="cmt-quote-mark">“</span>' + esc(c.quote) + '<span class="cmt-quote-mark">”</span></button>'
        : "";
      return '<article class="cmt-item' + (c.resolved ? " resolved" : "") + '" data-id="' + esc(c.id) + '">' + quote +
        '<div class="cmt-body">' + renderCommentBody(c.body) + "</div>" +
        '<div class="cmt-meta"><span class="cmt-time">' + nowText(c.ts) + "</span>" +
          (c.resolved ? '<span class="cmt-state">已解决</span>' : "") +
          '<span class="cmt-acts">' +
            '<button type="button" class="cmt-link" data-act="edit" data-id="' + esc(c.id) + '">编辑</button>' +
            '<button type="button" class="cmt-link" data-act="resolve" data-id="' + esc(c.id) + '">' + (c.resolved ? "重新打开" : "标为已解决") + "</button>" +
            '<button type="button" class="cmt-link" data-act="copy" data-id="' + esc(c.id) + '">复制</button>' +
            '<button type="button" class="cmt-link danger" data-act="del" data-id="' + esc(c.id) + '">删除</button>' +
          "</span></div></article>";
    }).join("");
  }

  async function refresh() {
    const titleEl = $("#cmtDocTitle");
    if (titleEl) titleEl.textContent = state.slug ? docTitle(state.slug) : "文档评论";
    const hint = $("#cmtStoreHint");
    if (hint) hint.textContent = mode() === "api" ? "保存在本机后端" : "仅本机可见";
    ["#cmtExport", "#cmtClear"].forEach((sel) => {
      const b = $(sel);
      if (b) b.disabled = !state.slug;
    });
    cache = await listFor(state.slug);
    renderList();
    decorate();
    refreshPopover();
  }

  /* ---------------- 面板 ---------------- */
  async function openPanel(prefillQuote) {
    if (!state.slug) { toast("先打开一篇文档"); return; }
    if (window.KBNotes) window.KBNotes.close();
    closePopover();
    const panel = $("#cmtPanel");
    if (!panel) return;
    state.open = true;
    panel.classList.add("open");
    panel.setAttribute("aria-hidden", "false");
    document.body.classList.add("cmt-open");
    if (typeof prefillQuote === "string") setQuote(prefillQuote);
    else {
      const q = selectionInContent();
      if (q) setQuote(q, selectionAnchor());
    }
    await refresh();
    const input = $("#cmtInput");
    if (input && window.matchMedia && window.matchMedia("(min-width: 861px)").matches) input.focus();
  }
  function closePanel() {
    const panel = $("#cmtPanel");
    if (!panel) return;
    state.open = false;
    panel.classList.remove("open");
    panel.setAttribute("aria-hidden", "true");
    document.body.classList.remove("cmt-open");
  }
  function setQuote(text, anchor) {
    state.quote = text || "";
    state.quoteAnchor = anchor || null;
    const chip = $("#cmtQuote");
    const txt = $("#cmtQuoteText");
    if (!chip || !txt) return;
    if (state.quote) { chip.hidden = false; txt.textContent = state.quote; }
    else { chip.hidden = true; txt.textContent = ""; }
  }

  /* ---------------- 正文高亮 + 气泡 ---------------- */
  function normalizeQuote(q) {
    return String(q || "").replace(/\s+/g, " ").trim();
  }

  function clearMarks() {
    $$("#content mark.cmt-anchor").forEach((m) => {
      const parent = m.parentNode;
      if (!parent) return;
      while (m.firstChild) parent.insertBefore(m.firstChild, m);
      parent.removeChild(m);
      parent.normalize();
    });
  }

  // 把有引用的评论在正文里高亮；只包单个文本节点内能匹配到的片段
  function decorate() {
    clearMarks();
    if (!state.slug) return;
    const content = $("#content");
    if (!content) return;
    const counts = new Map();
    for (const c of cache) {
      const q = normalizeQuote(c.quote);
      if (!q) continue;
      counts.set(q, (counts.get(q) || 0) + 1);
    }
    if (!counts.size) return;

    const nodes = [];
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        if (p.closest("pre, code, a, mark, script, style, .doc-head, .doc-summary")) return NodeFilter.FILTER_REJECT;
        return node.nodeValue && node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    while (walker.nextNode()) nodes.push(walker.currentNode);

    for (const [quote, count] of counts) {
      const needle = quote.slice(0, 32);
      for (const node of nodes) {
        if (!node.parentNode || !node.nodeValue) continue;
        let start = node.nodeValue.indexOf(quote);
        let len = quote.length;
        if (start < 0) { start = node.nodeValue.indexOf(needle); len = needle.length; }
        if (start < 0) continue;
        const range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, start + len);
        const mark = document.createElement("mark");
        mark.className = "cmt-anchor";
        mark.dataset.quote = quote;
        mark.dataset.count = String(count);
        mark.title = count + " 条评论，点击查看";
        try { range.surroundContents(mark); } catch (e) { continue; }
        break;
      }
    }
  }

  function findMark(quote) {
    return $$("#content mark.cmt-anchor").find((m) => m.dataset.quote === quote) || null;
  }

  function ensurePopover() {
    if (pop && pop.el && document.body.contains(pop.el)) return pop.el;
    const el = document.createElement("div");
    el.id = "cmtPop";
    el.className = "cmt-pop";
    el.hidden = true;
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", "文中评论");
    document.body.appendChild(el);
    el.addEventListener("click", onPopClick);
    el.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.stopPropagation(); closePopover(); }
    });
    pop = { el: el, quote: null, kind: "view" };
    return el;
  }

  function renderPopover(quote, kind) {
    const el = ensurePopover();
    pop.quote = quote;
    pop.kind = kind || "view";
    const items = cache.filter((c) => normalizeQuote(c.quote) === quote).sort((a, b) => a.ts - b.ts);

    let html = '<div class="cmt-pop-head">' +
      '<span class="cmt-pop-title">' + (quote && (items.length || kind === "view") ? "文中评论" : "写评论") + "</span>" +
      (items.length ? '<span class="cmt-pop-count">' + items.length + " 条</span>" : "") +
      '<button class="cmt-pop-close" type="button" data-pop="close" aria-label="关闭">✕</button>' +
      "</div>";
    if (quote) html += '<div class="cmt-pop-quote">“' + esc(quote) + "”</div>";
    html += '<div class="cmt-pop-list">';
    if (items.length) {
      html += items.map((c) =>
        '<div class="cmt-pop-item' + (c.resolved ? " resolved" : "") + '">' +
          '<div class="cmt-pop-body">' + renderCommentBody(c.body) + "</div>" +
          '<div class="cmt-pop-meta"><span class="cmt-time">' + nowText(c.ts) + "</span>" +
            (c.resolved ? '<span class="cmt-state">已解决</span>' : "") +
            '<button type="button" class="cmt-link" data-pop="resolve" data-id="' + esc(c.id) + '">' +
              (c.resolved ? "重新打开" : "标为已解决") + "</button>" +
            '<button type="button" class="cmt-link danger" data-pop="del" data-id="' + esc(c.id) + '">删除</button>' +
          "</div>" +
        "</div>"
      ).join("");
    } else if (kind === "view") {
      html += '<div class="cmt-pop-empty">这条评论已不存在</div>';
    }
    html += "</div>" +
      '<div class="cmt-pop-compose">' +
        '<textarea class="cmt-pop-input" rows="2" placeholder="' + (quote ? "回复这段文字…" : "写点什么…") + '"></textarea>' +
        '<div class="cmt-pop-actions">' +
          '<button type="button" class="btn ghost sm" data-pop="open-panel">评论面板</button>' +
          '<button type="button" class="btn primary sm" data-pop="add">添加</button>' +
        "</div>" +
      "</div>";
    el.innerHTML = html;
    const input = el.querySelector(".cmt-pop-input");
    if (input) {
      input.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); submitPop(); }
      });
    }
  }

  function positionPopover(rect) {
    if (!pop || !pop.el) return;
    const el = pop.el;
    if (window.innerWidth <= 720) {
      el.style.left = "";
      el.style.top = "";
      el.style.width = "";
      el.style.maxHeight = "";
      return;
    }
    const w = Math.min(360, window.innerWidth - 24);
    el.style.width = w + "px";
    el.style.maxHeight = Math.min(420, window.innerHeight - 120) + "px";
    let left = rect.right + 14;
    if (left + w > window.innerWidth - 16) left = Math.max(12, window.innerWidth - w - 16);
    const h = Math.min(el.offsetHeight || 260, window.innerHeight - 140);
    let top = rect.top - 8;
    if (top + h > window.innerHeight - 12) top = rect.bottom - h + 8;   // 下方放不下就放到上方
    top = Math.max(70, Math.min(top, window.innerHeight - h - 12));
    el.style.left = left + "px";
    el.style.top = top + "px";
  }

  function openPopoverAt(rect, quote, anchor) {
    const q = normalizeQuote(quote);
    pop.anchor = anchor || null;
    renderPopover(q, q && !cache.some((c) => normalizeQuote(c.quote) === q) ? "compose" : "view");
    pop.el.hidden = false;
    positionPopover(rect);
    const input = pop.el.querySelector(".cmt-pop-input");
    if (input && cxIsWide()) input.focus();
  }

  function refreshPopover() {
    if (!pop || !pop.el || pop.el.hidden) return;
    const q = pop.quote;
    if (!q) { closePopover(); return; }
    const mark = findMark(q);
    const items = cache.filter((c) => normalizeQuote(c.quote) === q);
    if (!mark && !items.length) { closePopover(); return; }
    const kind = items.length ? "view" : pop.kind;
    renderPopover(q, kind);
    if (mark) positionPopover(mark.getBoundingClientRect());
  }

  function closePopover() {
    if (!pop || !pop.el) return;
    pop.el.hidden = true;
    pop.quote = null;
  }

  function selectionRect() {
    const sel = window.getSelection && window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const r = sel.getRangeAt(0).getBoundingClientRect();
    if (!r || (!r.width && !r.height)) return null;
    return r;
  }
  function cxIsWide() {
    return !window.matchMedia || window.matchMedia("(min-width: 721px)").matches;
  }

  async function submitPop() {
    if (!pop || !pop.el || !state.slug) return;
    const input = pop.el.querySelector(".cmt-pop-input");
    if (!input) return;
    const body = input.value.trim();
    if (!body) { input.focus(); return; }
    await addComment(state.slug, pop.quote || "", body, pop.anchor || null);
    input.value = "";
    toast("已添加评论");
    await refresh();
  }

  async function onPopClick(e) {
    const act = e.target.closest("[data-pop]");
    if (!act) return;
    const kind = act.getAttribute("data-pop");
    if (kind === "close") { closePopover(); return; }
    if (kind === "open-panel") { const q = pop.quote || ""; closePopover(); openPanel(q); return; }
    if (kind === "add") { submitPop(); return; }
    const id = act.getAttribute("data-id");
    if (!id || !state.slug) return;
    if (kind === "resolve") {
      const c = cache.find((x) => x.id === id);
      await updateComment(state.slug, id, { resolved: !(c && c.resolved) });
      await refresh();
    } else if (kind === "del") {
      await deleteComment(state.slug, id);
      await refresh();
      toast("已删除");
    }
  }

  async function addFromInput() {
    const input = editorEl();
    if (!state.slug || !input) return;
    const html = sanitizeRich(getEditorHTML());
    const text = plainOf(html);
    if (!text) { toast("先写点什么"); input.focus(); return; }
    if (state.editing) {
      await updateComment(state.slug, state.editing, { body: html });
      toast("已保存修改");
      resetComposer();
      await refresh();
      return;
    }
    await addComment(state.slug, state.quote || "", html, state.quoteAnchor || null);
    resetComposer();
    toast("已添加评论");
    await refresh();
    input.focus();
  }

  async function clearDoc() {
    if (!cache.length) { toast("这篇文档还没有评论"); return; }
    if (!(await KBDialog.confirm("确定清空《" + docTitle(state.slug) + "》的 " + cache.length + " 条评论吗？此操作不可撤销。"))) return;
    for (const c of cache.slice()) await deleteComment(state.slug, c.id);
    toast("已清空本文评论");
    await refresh();
  }

  /* ---------------- 导出 ---------------- */
  function commentBlock(c, idx) {
    const bodyText = looksHTML(c.body) ? plainOf(c.body) : c.body;
    return "### " + idx + ". " + (c.quote ? "引用「" + c.quote + "」" : "评论") + "\n\n" + bodyText + "\n\n" +
      "- 时间：" + nowText(c.ts) + "\n- 状态：" + (c.resolved ? "已解决" : "未解决") + "\n";
  }
  async function exportDoc(slug) {
    const items = await listFor(slug);
    if (!items.length) { toast("这篇文档还没有评论"); return; }
    const head = "# 文档评论：" + docTitle(slug) + "\n\n" +
      "> 源文件：`" + (docSource(slug) || slug) + "`\n> 导出时间：" + nowText(Date.now()) + "\n\n---\n\n";
    const body = items.slice().sort((a, b) => a.ts - b.ts).map((c, i) => commentBlock(c, i + 1)).join("\n");
    showExport("导出本文评论", "评论-" + slug + ".md", head + body);
  }
  async function exportAll() {
    const all = await listAll();
    if (!all.length) { toast("还没有任何评论"); return; }
    const bySlug = {};
    for (const c of all) (bySlug[c.slug] = bySlug[c.slug] || []).push(c);
    let out = "# 知识库评论汇总\n\n> 导出时间：" + nowText(Date.now()) + "\n\n---\n\n";
    for (const [slug, items] of Object.entries(bySlug)) {
      out += "## " + docTitle(slug) + "\n\n> 源文件：`" + (docSource(slug) || slug) + "`\n\n";
      out += items.slice().sort((a, b) => a.ts - b.ts).map((c, i) => commentBlock(c, i + 1)).join("\n");
      out += "\n---\n\n";
    }
    showExport("导出全部评论", "知识库评论汇总.md", out);
  }
  function showExport(title, name, text) {
    pendingExport = { title, name, text };
    const box = $("#cmtExportBox");
    if (!box) { download(name, text); return; }
    $("#cmtExportTitle").textContent = title;
    $("#cmtExportText").value = text;
    box.hidden = false;
    document.body.classList.add("cmt-modal-open");
    setTimeout(() => {
      const ta = $("#cmtExportText");
      if (ta) { ta.scrollTop = 0; ta.focus(); ta.select(); }
    }, 0);
  }
  function closeExport() {
    const box = $("#cmtExportBox");
    if (box) box.hidden = true;
    document.body.classList.remove("cmt-modal-open");
  }
  function copyText(text) {
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => toast("已复制全部"), () => fallbackCopy(text));
    } else fallbackCopy(text);
  }
  function fallbackCopy(text) {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      if (ok) { toast("已复制全部"); return; }
    } catch (e) { /* 忽略 */ }
    const box = $("#cmtExportText");
    if (box) { box.focus(); box.select(); toast("已全选，按 Ctrl+C 复制"); }
  }
  function download(name, text) {
    try {
      const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name.replace(/[\\/:*?"<>|]/g, "-");
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 3000);
    } catch (e) { toast("下载失败，请用「复制全部」"); }
  }

  /* ---------------- 事件 ---------------- */
  function bind() {
    const close = $("#cmtClose");
    if (close) close.addEventListener("click", closePanel);
    const add = $("#cmtAdd");
    if (add) add.addEventListener("click", addFromInput);
    const input = $("#cmtInput");
    if (input) input.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); addFromInput(); }
    });
    const fmt = $("#cmtFmt");
    if (fmt) {
      fmt.addEventListener("mousedown", (e) => { if (e.target.closest("button")) e.preventDefault(); });
      fmt.addEventListener("click", (e) => {
        const col = e.target.closest("[data-color]");
        if (col) { applyColor(col.getAttribute("data-color")); return; }
        const b = e.target.closest("[data-cmd]");
        if (b) execFmt(b.getAttribute("data-cmd"));
      });
      fmt.addEventListener("change", (e) => {
        const t = e.target;
        if (t.id === "cmtSize" && t.value) { applySize(t.value); t.value = ""; }
        else if (t.id === "cmtFont" && t.value) { applyFont(t.value); t.value = ""; }
      });
      document.addEventListener("selectionchange", () => {
        const e2 = editorEl();
        const sel = window.getSelection();
        if (!e2 || !sel || !sel.rangeCount) return;
        if (e2.contains(sel.getRangeAt(0).commonAncestorContainer)) savedRange = sel.getRangeAt(0).cloneRange();
      });
    }
    const cancelEdit = $("#cmtCancelEdit");
    if (cancelEdit) cancelEdit.addEventListener("click", resetComposer);

    const pick = $("#cmtPickSel");
    if (pick) pick.addEventListener("click", () => {
      const q = selectionInContent();
      if (q) { setQuote(q, selectionAnchor()); toast("已引用选中文字"); }
      else toast("先在正文里选中一段文字");
    });
    const qClear = $("#cmtQuoteClear");
    if (qClear) qClear.addEventListener("click", () => setQuote(""));

    const list = $("#cmtList");
    if (list) list.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-act]");
      if (!b) return;
      const id = b.getAttribute("data-id");
      const act = b.getAttribute("data-act");
      if (act === "resolve") {
        const c = cache.find((x) => x.id === id);
        await updateComment(state.slug, id, !(c && c.resolved));
        await refresh();
      } else if (act === "del") {
        await deleteComment(state.slug, id);
        await refresh();
        toast("已删除");
      } else if (act === "edit") {
        startEdit(id);
      } else if (act === "copy") {
        const c = cache.find((x) => x.id === id);
        if (c) copyText((c.quote ? "「" + c.quote + "」\n" : "") + c.body);
      } else if (act === "locate") {
        const c = cache.find((x) => x.id === id);
        if (c && c.quote && !locateComment(c)) toast("正文里没找到这段引用（文档可能已修改）");
      }
    });

    const ex = $("#cmtExport");
    if (ex) ex.addEventListener("click", () => exportDoc(state.slug));
    const exAll = $("#cmtExportAll");
    if (exAll) exAll.addEventListener("click", exportAll);
    const clr = $("#cmtClear");
    if (clr) clr.addEventListener("click", clearDoc);

    const exBox = $("#cmtExportBox");
    if (exBox) exBox.addEventListener("click", (e) => { if (e.target === exBox) closeExport(); });
    const exClose = $("#cmtExportClose");
    if (exClose) exClose.addEventListener("click", closeExport);
    const exDl = $("#cmtExportDl");
    if (exDl) exDl.addEventListener("click", () => { if (pendingExport) download(pendingExport.name, pendingExport.text); });
    const exCopy = $("#cmtExportCopy");
    if (exCopy) exCopy.addEventListener("click", () => copyText(pendingExport ? pendingExport.text : ""));

    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (pop && pop.el && !pop.el.hidden) { closePopover(); return; }
      const box = $("#cmtExportBox");
      if (box && !box.hidden) { closeExport(); return; }
      if (state.open) closePanel();
    });

    // 正文右键：打开评论，选中文字自动带引用
    const contentEl = $("#content");
    if (contentEl) {
      contentEl.addEventListener("contextmenu", (e) => {
        if (!state.slug) return;
        if (e.target.closest("textarea, input, a, .cmt-modal")) return;
        if ($("#editor")) return;
        const q = selectionInContent();
        if (!q && e.target.closest("pre, code")) return;
        e.preventDefault();
        const rect = selectionRect() || { top: e.clientY, bottom: e.clientY, left: e.clientX, right: e.clientX };
        openPopoverAt(rect, q || "", q ? selectionAnchor() : null);
      });

      // 点击正文里的评论高亮：在右侧弹出小卡片，不再打开大抽屉
      contentEl.addEventListener("click", (e) => {
        const m = e.target.closest("mark.cmt-anchor");
        if (!m) return;
        e.preventDefault();
        e.stopPropagation();
        openPopoverAt(m.getBoundingClientRect(), m.dataset.quote || "", (cache.find((c) => normalizeQuote(c.quote) === normalizeQuote(m.dataset.quote || "")) || {}).anchor || null);
      });
    }

    // 点空白处或滚动正文时收起气泡
    document.addEventListener("click", (e) => {
      if (!pop || !pop.el || pop.el.hidden) return;
      if (pop.el.contains(e.target) || e.target.closest("mark.cmt-anchor")) return;
      closePopover();
    }, true);
    const mainArea = $("#main");
    if (mainArea) {
      mainArea.addEventListener("scroll", () => {
        if (pop && pop.el && !pop.el.hidden) closePopover();
      }, { passive: true });
    }

    // 路由切换
    document.addEventListener("kb:doc", (e) => {
      const slug = e.detail && e.detail.slug ? e.detail.slug : null;
      const changed = slug !== state.slug;
      state.slug = slug;
      if (changed) {
        setQuote("");
        resetComposer();
      }
      if (!slug && state.open) closePanel();
      if (changed) closePopover();
      refresh();
    });

    // 多标签页同步（静态模式）
    window.addEventListener("storage", (e) => {
      if (e.key === KEY) refresh();
    });
  }

  function init() {
    bind();
    state.slug = window.KBApp && window.KBApp.currentSlug ? window.KBApp.currentSlug : null;
    refresh();
  }

  window.KBComments = {
    open: (q) => openPanel(q),
    close: closePanel,
    countFor: async (slug) => unresolvedCount(await listFor(slug)),
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
