/* 正文划线 / 高亮：选中文字后选择颜色与样式（下划线为默认），按文档保存到本地 */
(function () {
  "use strict";

  const COLORS = [
    { id: "red", hex: "#d93a3f", a: 0.90, bgA: 0.30, neon: false },
    { id: "orange", hex: "#d97706", a: 0.90, bgA: 0.32, neon: false },
    { id: "yellow", hex: "#b8860b", a: 0.90, bgA: 0.34, neon: false },
    { id: "green", hex: "#218a55", a: 0.90, bgA: 0.30, neon: false },
    { id: "blue", hex: "#2563eb", a: 0.90, bgA: 0.28, neon: false },
    { id: "purple", hex: "#7c3aed", a: 0.90, bgA: 0.28, neon: false },
    { id: "neon-yellow", hex: "#ffe600", a: 1, bgA: 0.52, neon: true },
    { id: "neon-green", hex: "#b8ff2e", a: 1, bgA: 0.52, neon: true },
    { id: "neon-pink", hex: "#ff5bd1", a: 1, bgA: 0.45, neon: true },
    { id: "neon-blue", hex: "#43e0ff", a: 1, bgA: 0.48, neon: true },
    { id: "neon-orange", hex: "#ff9d2e", a: 1, bgA: 0.50, neon: true },
  ];
  const COLOR_MAP = {};
  COLORS.forEach((c) => { COLOR_MAP[c.id] = c; });

  const MODE_KEY = "kb:hlMode";
  const COLOR_KEY = "kb:hlColor";
  const STORE_PREFIX = "kb:hl:";
  const SKIP_SELECTOR = "pre, script, style, textarea, .kb-hl-toolbar";
  const CONTEXT = 32;

  let bar = null;
  let currentInfo = null;   // {range, map, start, end, text}
  let currentMode = readPref(MODE_KEY, "underline");
  let currentColor = readPref(COLOR_KEY, "neon-yellow");
  let pendingMarkId = null; // 点击已有划线时，待清除的划线 id
  let changeTimer = null;

  function readPref(key, def) {
    try { return localStorage.getItem(key) || def; } catch (e) { return def; }
  }
  function writePref(key, val) {
    try { localStorage.setItem(key, val); } catch (e) { /* 隐私模式忽略 */ }
  }

  function docBody() {
    return document.querySelector("#content .doc-body") || document.querySelector("#pvContent .doc-body");
  }

  function slugOf() {
    const h = decodeURIComponent(location.hash || "");
    if (document.querySelector("#content .doc-body")) {
      const m = h.match(/^#\/doc\/([^?#]+)/);
      return m ? m[1] : "";
    }
    // 私有阅读使用 #<slug> 路由
    const m = h.match(/^#([^/?#][^?#]*)$/);
    return m ? m[1] : "";
  }

  function loadAnchors(slug) {
    if (!slug) return [];
    try {
      const raw = localStorage.getItem(STORE_PREFIX + slug);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function saveAnchors(slug, arr) {
    if (!slug) return;
    try { localStorage.setItem(STORE_PREFIX + slug, JSON.stringify(arr)); } catch (e) { /* 忽略 */ }
  }

  /* ---------- 文本坐标映射 ---------- */

  function buildMap(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.data) return NodeFilter.FILTER_REJECT;
        let p = node.parentNode;
        while (p && p !== root) {
          if (p.nodeType === 1 && p.matches && p.matches(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT;
          p = p.parentNode;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes = [];
    let text = "";
    let n;
    while ((n = walker.nextNode())) {
      nodes.push({ node: n, start: text.length, end: text.length + n.data.length });
      text += n.data;
    }
    return { nodes, text };
  }

  function pointOffset(map, container, offset) {
    if (container.nodeType === 3) {
      for (let i = 0; i < map.nodes.length; i++) {
        if (map.nodes[i].node === container) return map.nodes[i].start + offset;
      }
      return -1;
    }
    if (container.nodeType !== 1) return -1;
    const r = document.createRange();
    r.setStart(container, Math.min(offset, container.childNodes.length));
    r.collapse(true);
    for (let i = 0; i < map.nodes.length; i++) {
      // comparePoint: -1 表示该节点在光标点之前，0 表示刚好同点，1 表示之后
      const cmp = r.comparePoint(map.nodes[i].node, 0);
      if (cmp >= 0) return map.nodes[i].start;
    }
    return map.text.length;
  }

  function insideSkip(node) {
    let p = node && node.nodeType === 3 ? node.parentNode : node;
    while (p && p.nodeType === 1) {
      if (p.matches && p.matches("pre")) return true;
      p = p.parentNode;
    }
    return false;
  }

  function infoFromRange(range) {
    const body = docBody();
    if (!body || !range) return null;
    if (!body.contains(range.commonAncestorContainer)) return null;
    if (insideSkip(range.startContainer) || insideSkip(range.endContainer)) return null;
    const map = buildMap(body);
    let start = pointOffset(map, range.startContainer, range.startOffset);
    let end = pointOffset(map, range.endContainer, range.endOffset);
    if (start < 0 || end <= start) return null;
    let text = map.text.slice(start, end);
    const lead = text.match(/^\s+/);
    if (lead) start += lead[0].length;
    const trail = text.match(/\s+$/);
    if (trail) end -= trail[0].length;
    if (end <= start || end - start > 3000) return null;
    return { range: range.cloneRange(), map, start, end, text: map.text.slice(start, end) };
  }

  function blockElOf(node) {
    let el = node && node.nodeType === 1 ? node : (node && node.parentNode);
    while (el && el.nodeType === 1) {
      if (el.matches && el.matches("[data-block-id]")) return el;
      el = el.parentNode;
    }
    return null;
  }

  function anchorFromRange(range) {
    if (!range) return null;
    let sEl, eEl;
    try {
      sEl = blockElOf(range.startContainer);
      eEl = blockElOf(range.endContainer);
    } catch (e) { return null; }
    if (!sEl || !eEl || sEl !== eEl || !sEl.dataset.blockId) return null;
    const map = buildMap(sEl);
    let s = pointOffset(map, range.startContainer, range.startOffset);
    let e = pointOffset(map, range.endContainer, range.endOffset);
    if (s < 0 || e <= s) return null;
    const text = map.text.slice(s, e);
    const lead = text.match(/^\s+/);
    if (lead) s += lead[0].length;
    const trail = text.match(/\s+$/);
    if (trail) e -= trail[0].length;
    if (e <= s) return null;
    return { blockId: sEl.dataset.blockId, start: s, end: e, text: map.text.slice(s, e) };
  }

  function currentSelectionInfo() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    return infoFromRange(sel.getRangeAt(0));
  }

  /* ---------- 应用 / 删除 ---------- */

  function applyRange(root, map, start, end, id, style, color) {
    const affected = map.nodes.filter((nd) => nd.end > start && nd.start < end);
    for (let i = affected.length - 1; i >= 0; i--) {
      const nd = affected[i];
      const node = nd.node;
      if (!node.isConnected) continue;
      const len = node.data.length;
      let s = Math.max(start, nd.start) - nd.start;
      let e = Math.min(end, nd.end) - nd.start;
      s = Math.min(s, len);
      e = Math.min(e, len);
      if (s >= e) continue;
      let target = node;
      if (s > 0) target = target.splitText(s);
      if (e - s < target.data.length) target.splitText(e - s);
      const mark = document.createElement("mark");
      mark.className = "kb-hl";
      mark.dataset.hlId = id;
      mark.dataset.style = style;
      mark.dataset.color = color;
      const cfg = COLOR_MAP[color] || COLOR_MAP["neon-yellow"];
      mark.style.setProperty("--hl-color", cfg.hex);
      mark.style.setProperty("--hl-bg", rgba(cfg.hex, cfg.bgA));
      mark.title = "点击可取消划线";
      target.parentNode.insertBefore(mark, target);
      mark.appendChild(target);
    }
    return root;
  }

  function rgba(hex, alpha) {
    const h = hex.replace("#", "");
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return "rgba(" + r + "," + g + "," + b + "," + alpha + ")";
  }

  function unwrapMark(mark) {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    if (parent.normalize) parent.normalize();
  }

  function marksOf(id, root) {
    return Array.prototype.slice.call(
      (root || docBody() || document).querySelectorAll('mark.kb-hl[data-hl-id="' + id + '"]')
    );
  }

  function removeAnchors(ids) {
    const slug = slugOf();
    const root = docBody();
    ids.forEach((id) => {
      marksOf(id, root).forEach(unwrapMark);
    });
    const left = loadAnchors(slug).filter((a) => ids.indexOf(a.id) === -1);
    saveAnchors(slug, left);
  }

  /* ---------- 定位 / 恢复 ---------- */

  function contextScore(map, idx, before, after, len) {
    const b = map.text.slice(Math.max(0, idx - before.length), idx);
    const a = map.text.slice(idx + len, idx + len + after.length);
    let score = 0;
    for (let k = Math.min(before.length, b.length); k > 0; k--) {
      if (before.slice(before.length - k) === b.slice(b.length - k)) { score += k; break; }
    }
    for (let k = Math.min(after.length, a.length); k > 0; k--) {
      if (after.slice(0, k) === a.slice(0, k)) { score += k; break; }
    }
    return score;
  }

  function resolveAnchor(map, anchor) {
    if (!anchor || !anchor.text) return null;
    const before = anchor.before || "";
    const after = anchor.after || "";
    const len = anchor.text.length;
    const hits = [];
    let idx = map.text.indexOf(anchor.text);
    let guard = 0;
    while (idx !== -1 && guard++ < 400) {
      hits.push({ idx, score: contextScore(map, idx, before, after, len) });
      idx = map.text.indexOf(anchor.text, idx + 1);
    }
    if (!hits.length) return null;
    hits.sort((x, y) => {
      if (y.score !== x.score) return y.score - x.score;
      return Math.abs(x.idx - (anchor.pos || 0)) - Math.abs(y.idx - (anchor.pos || 0));
    });
    const best = hits[0];
    // 上下文完全不一致且位置也差很远时放弃，避免划线跑到错误的位置
    if (best.score < Math.min(4, before.length + after.length) && Math.abs(best.idx - (anchor.pos || 0)) > 40) {
      return null;
    }
    return [best.idx, best.idx + len];
  }

  function restore(slug, root) {
    root = root || docBody();
    if (!root) return;
    const slugKey = slug || slugOf();
    const anchors = loadAnchors(slugKey);
    if (!anchors.length) return;
    // 优先用块 id 锚点恢复，文本锚点作为兼容兜底
    const blockAnchors = anchors.filter((a) => a.anchor && a.anchor.blockId);
    const legacyAnchors = anchors.filter((a) => !(a.anchor && a.anchor.blockId));
    const byBlock = {};
    for (const a of blockAnchors) {
      const el = root.querySelector('[data-block-id="' + a.anchor.blockId.replace(/"/g, '\\"') + '"]');
      if (!el) continue;
      (byBlock[a.anchor.blockId] = byBlock[a.anchor.blockId] || []).push({ a, el });
    }
    Object.keys(byBlock).forEach((bid) => {
      const list = byBlock[bid].sort((x, y) => y.a.anchor.start - x.a.anchor.start);
      for (const item of list) {
        const map = buildMap(item.el);
        const s = Math.max(0, Math.min(item.a.anchor.start, map.text.length));
        const e = Math.max(0, Math.min(item.a.anchor.end, map.text.length));
        if (e > s) applyRange(item.el, map, s, e, item.a.id, item.a.style, item.a.color);
      }
    });

    const map = buildMap(root);
    const resolved = [];
    legacyAnchors.forEach((a) => {
      const r = resolveAnchor(map, a);
      if (r) resolved.push({ anchor: a, start: r[0], end: r[1] });
    });
    // 从后往前应用，避免 splitText 影响尚未处理的前方偏移
    resolved.sort((x, y) => y.start - x.start);
    resolved.forEach((item) => {
      applyRange(root, map, item.start, item.end, item.anchor.id, item.anchor.style, item.anchor.color);
    });
  }

  /* ---------- 工具栏 ---------- */

  function ensureBar() {
    if (bar) return bar;
    bar = document.createElement("div");
    bar.className = "kb-hl-bar";
    bar.hidden = true;

    const modes = document.createElement("div");
    modes.className = "kb-hl-modes";
    [["underline", "下划线"], ["bg", "底色"]].forEach((pair) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "kb-hl-mode";
      b.dataset.mode = pair[0];
      b.textContent = pair[1];
      modes.appendChild(b);
    });

    const colors = document.createElement("div");
    colors.className = "kb-hl-colors";
    COLORS.forEach((c, i) => {
      if (i === 6) {
        const sep = document.createElement("span");
        sep.className = "kb-hl-sep";
        colors.appendChild(sep);
      }
      const b = document.createElement("button");
      b.type = "button";
      b.className = "kb-hl-sw" + (c.neon ? " neon" : "");
      b.dataset.color = c.id;
      b.title = c.neon ? "荧光色" : "基础色";
      b.style.setProperty("--sw", c.hex);
      colors.appendChild(b);
    });

    const del = document.createElement("button");
    del.type = "button";
    del.className = "kb-hl-del";
    del.textContent = "清除";
    del.hidden = true;

    bar.appendChild(modes);
    bar.appendChild(colors);
    bar.appendChild(del);
    document.body.appendChild(bar);

    bar.addEventListener("mousedown", (e) => e.preventDefault());

    bar.addEventListener("click", (e) => {
      const t = e.target.closest("button");
      if (!t) return;
      if (t.classList.contains("kb-hl-mode")) {
        currentMode = t.dataset.mode;
        writePref(MODE_KEY, currentMode);
        updateActive();
      } else if (t.classList.contains("kb-hl-sw")) {
        currentColor = t.dataset.color;
        writePref(COLOR_KEY, currentColor);
        if (pendingMarkId) recolorMark(pendingMarkId, currentMode, currentColor);
        else if (currentInfo) applySelection(currentInfo);
        updateActive();
      } else if (t.classList.contains("kb-hl-del")) {
        if (pendingMarkId) removeAnchors([pendingMarkId]);
        else if (currentInfo) removeIntersecting(currentInfo);
        pendingMarkId = null;
        hideBar();
        const sel = window.getSelection();
        if (sel) sel.removeAllRanges();
      }
    });
    return bar;
  }

  function updateActive() {
    if (!bar) return;
    Array.prototype.forEach.call(bar.querySelectorAll(".kb-hl-mode"), (b) => {
      b.classList.toggle("active", !pendingMarkId && b.dataset.mode === currentMode);
    });
    Array.prototype.forEach.call(bar.querySelectorAll(".kb-hl-sw"), (b) => {
      b.classList.toggle("active", b.dataset.color === currentColor);
    });
    const del = bar.querySelector(".kb-hl-del");
    if (del) del.hidden = !(pendingMarkId || currentInfo);
  }

  function positionBar(range) {
    const rect = range.getBoundingClientRect();
    if (!rect || (!rect.width && !rect.height)) return;
    bar.hidden = false;
    const bw = bar.offsetWidth;
    const bh = bar.offsetHeight;
    let left = rect.left + rect.width / 2;
    left = Math.max(bw / 2 + 8, Math.min(window.innerWidth - bw / 2 - 8, left));
    let top = rect.top - bh - 10;
    let origin = "bottom center";
    if (top < 8) {
      top = rect.bottom + 10;
      origin = "top center";
    }
    bar.style.transformOrigin = origin;
    bar.style.left = left + "px";
    bar.style.top = top + "px";
    bar.style.transform = "translateX(-50%)";
  }

  function showForSelection(info) {
    ensureBar();
    pendingMarkId = null;
    currentInfo = info;
    positionBar(info.range);
    bar.hidden = false;
    updateActive();
  }

  function hideBar() {
    if (!bar) return;
    bar.hidden = true;
    currentInfo = null;
  }

  function currentPrefColor() {
    if (!COLOR_MAP[currentColor]) currentColor = "neon-yellow";
    return currentColor;
  }

  function newId() {
    return "h" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function applySelection(info) {
    const body = docBody();
    const slug = slugOf();
    if (!body || !slug) return;
    const color = currentPrefColor();
    // 选区完全落在一个已有划线里：直接改颜色 / 样式
    const selRange = info.range;
    const covers = findCoveringMark(selRange, info.start, info.end);
    if (covers) {
      recolorMark(covers.dataset.hlId, currentMode, color);
      currentInfo = null;
      hideBar();
      return;
    }
    const id = newId();
    const blockAnchor = anchorFromRange(info.range);
    applyRange(body, info.map, info.start, info.end, id, currentMode, color);
    const anchors = loadAnchors(slug);
    anchors.push({
      id,
      text: info.text,
      anchor: blockAnchor,
      before: info.map.text.slice(Math.max(0, info.start - CONTEXT), info.start),
      after: info.map.text.slice(info.end, info.end + CONTEXT),
      pos: info.start,
      style: currentMode,
      color,
    });
    saveAnchors(slug, anchors);
    currentInfo = null;
    hideBar();
    const sel = window.getSelection();
    if (sel) sel.removeAllRanges();
  }

  function findCoveringMark(range, start, end) {
    const body = docBody();
    if (!body) return null;
    const marks = body.querySelectorAll("mark.kb-hl");
    for (let i = 0; i < marks.length; i++) {
      const m = marks[i];
      const r = document.createRange();
      r.selectNodeContents(m);
      if (r.compareBoundaryPoints(Range.START_TO_START, range) <= 0 &&
          r.compareBoundaryPoints(Range.END_TO_END, range) >= 0) {
        return m;
      }
    }
    return null;
  }

  function recolorMark(id, style, color) {
    const slug = slugOf();
    marksOf(id).forEach((m) => {
      m.dataset.style = style;
      m.dataset.color = color;
      const cfg = COLOR_MAP[color] || COLOR_MAP["neon-yellow"];
      m.style.setProperty("--hl-color", cfg.hex);
      m.style.setProperty("--hl-bg", rgba(cfg.hex, cfg.bgA));
    });
    const anchors = loadAnchors(slug);
    anchors.forEach((a) => {
      if (a.id === id) { a.style = style; a.color = color; }
    });
    saveAnchors(slug, anchors);
    pendingMarkId = null;
    currentInfo = null;
    hideBar();
    const sel = window.getSelection();
    if (sel) sel.removeAllRanges();
  }

  function removeIntersecting(info) {
    const slug = slugOf();
    const anchors = loadAnchors(slug);
    const hitIds = [];
    anchors.forEach((a) => {
      const r = resolveAnchor(info.map, a);
      if (!r) return;
      if (r[0] < info.end && r[1] > info.start) hitIds.push(a.id);
    });
    if (hitIds.length) removeAnchors(hitIds);
  }

  function onSelectionChange() {
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => {
      if (bar && !bar.hidden && bar.contains(document.activeElement)) return;
      const info = currentSelectionInfo();
      if (info) showForSelection(info);
      else if (!pendingMarkId) hideBar();
    }, 140);
  }

  function onClickMark(e) {
    if (!e.target || !e.target.closest) return;
    const mark = e.target.closest("mark.kb-hl");
    const body = docBody();
    if (!mark || !body || !body.contains(mark)) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && String(sel).trim()) return; // 正在选择文字时不抢
    ensureBar();
    currentInfo = null;
    pendingMarkId = mark.dataset.hlId;
    const r = document.createRange();
    r.selectNodeContents(mark);
    positionBar(r);
    bar.hidden = false;
    const anchor = loadAnchors(slugOf()).filter((a) => a.id === pendingMarkId)[0];
    if (anchor) {
      currentMode = anchor.style || "underline";
      currentColor = anchor.color || currentColor;
    }
    updateActive();
  }

  function bind() {
    document.addEventListener("selectionchange", onSelectionChange);
    document.addEventListener("click", onClickMark);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { pendingMarkId = null; hideBar(); }
    });
    ["main", "pvScroll"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("scroll", () => { pendingMarkId = null; hideBar(); });
    });
    window.addEventListener("resize", () => { pendingMarkId = null; hideBar(); });
    // 切换文档时收起
    window.addEventListener("hashchange", () => { pendingMarkId = null; hideBar(); });
  }

  window.KBHighlight = { restore: restore };
  window.KBAnchors = { fromRange: anchorFromRange, blockOf: blockElOf };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bind);
  } else {
    bind();
  }
})();
