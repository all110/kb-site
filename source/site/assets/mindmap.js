/* ============================================================
   YonData 面试知识库 — 思维导图
   两种视图：
     · 本篇 —— 当前文档的 h2/h3/h4 结构，点节点跳到对应小节
     · 全书 —— 当前项目 → 分区 → 文档，点节点打开文档
   纯 SVG 手绘树，不依赖额外图形库。
   ============================================================ */
(function () {
  "use strict";

  const $ = (sel, root) => (root || document).querySelector(sel);
  // 与 wiki.js 共享同一个对象：wiki.js 异步加载完成后就地填充，避免这里拿到空快照
  const C = window.KB_CONTENT || (window.KB_CONTENT = { docs: {}, groups: [], projects: [] });

  const NODE_H = 30;      // 节点高度
  const GAP_Y = 9;        // 同层节点间距
  const GAP_X = 52;       // 层间距
  const PAD_X = 12;       // 文本左右内边距
  const FS = 13;          // 节点字号（与 CSS 的 .mm-node text 保持一致）

  const state = {
    open: false,
    scope: "doc",   // doc | book
    slug: null,
    view: { k: 1, tx: 0, ty: 0 },
    drag: null,
    nodes: [],
    anchorEl: null,
  };

  /* ---------------- 工具 ---------------- */
  // 粗略估宽：CJK 按 1 个字号，ASCII 按 0.56 个字号
  function textWidth(s) {
    let w = 0;
    for (const ch of s) w += /[⺀-鿿＀-￯]/.test(ch) ? FS : FS * 0.56;
    return w;
  }
  function clip(s, max) {
    const arr = Array.from(s);
    return arr.length > max ? arr.slice(0, max - 1).join("") + "…" : s;
  }
  // 按像素宽度裁剪，保证文字不出框
  function fitText(s, maxW) {
    if (textWidth(s) <= maxW) return s;
    const arr = Array.from(s);
    while (arr.length > 1 && textWidth(arr.join("") + "…") > maxW) arr.pop();
    return arr.join("") + "…";
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  }
  function docTitle(slug) {
    const d = C.docs[slug];
    return d ? d.title : slug;
  }

  /* ---------------- 数据 ---------------- */
  function docTree(slug) {
    const heads = Array.from(document.querySelectorAll("#content h2[id], #content h3[id], #content h4[id]"));
    const root = { text: clip(docTitle(slug), 18), kind: "root", children: [] };
    const stack = [{ level: 1, node: root }];
    for (const h of heads) {
      const level = +h.tagName.slice(1);
      const node = {
        text: clip(h.textContent.trim(), level === 2 ? 24 : 22),
        kind: "head",
        id: h.id,
        level,
        children: [],
      };
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      const parent = stack.length ? stack[stack.length - 1].node : root;
      parent.children.push(node);
      stack.push({ level, node });
    }
    return root;
  }

  function currentProject() {
    if (!state.slug) return null;
    const g = (C.groups || []).find((gr) => gr.docs.indexOf(state.slug) >= 0);
    if (!g) return null;
    return (C.projects || []).find((p) => p.id === g.project) || null;
  }

  function bookTree() {
    const proj = currentProject();
    const docNode = (slug) => ({
      text: clip(docTitle(slug), 22),
      kind: "doc",
      slug,
      done: !!(window.KBPositions && window.KBPositions.progressOf(slug) >= 0.95),
      active: slug === state.slug,
      children: [],
    });
    const groupNode = (g) => ({
      text: clip(g.title, 18),
      kind: "group",
      children: (g.docs || []).map(docNode),
    });
    if (!proj) {
      // 首页或没有归属文档时给整张全书地图：项目 → 分区 → 文档
      return {
        text: "知识库",
        kind: "root",
        children: (C.projects || []).map((p) => ({
          text: clip(p.name, 16),
          kind: "proj",
          id: p.id,
          children: (C.groups || []).filter((g) => g.project === p.id).map(groupNode),
        })),
      };
    }
    const groups = (C.groups || []).filter((g) => g.project === proj.id);
    return {
      text: clip(proj.name, 16),
      kind: "root",
      children: groups.map(groupNode),
    };
  }

  /* ---------------- 布局 ---------------- */
  function layout(root) {
    let cursor = 0;
    (function place(n) {
      const label = n.text || "";
      n.w = Math.min(300, Math.max(72, textWidth(label) + PAD_X * 2));
      n.text = fitText(label, n.w - PAD_X * 2);
      n.h = NODE_H;
      if (!n.children || !n.children.length) {
        n.y = cursor;
        cursor += NODE_H + GAP_Y;
      } else {
        n.children.forEach(place);
        const first = n.children[0], last = n.children[n.children.length - 1];
        n.y = (first.y + last.y) / 2;
      }
    })(root);

    // 每层按最宽节点对齐，x 逐层累加
    const widths = [];
    (function walk(n, d) {
      widths[d] = Math.max(widths[d] || 0, n.w);
      (n.children || []).forEach((c) => walk(c, d + 1));
    })(root, 0);

    const xs = [0];
    for (let d = 1; d < widths.length; d++) xs[d] = xs[d - 1] + widths[d - 1] + GAP_X;

    const nodes = [];
    (function assign(n, d) {
      n.x = xs[d];
      n.cy = n.y + NODE_H / 2;
      nodes.push(n);
      (n.children || []).forEach((c) => assign(c, d + 1));
    })(root, 0);

    return { root, nodes, width: xs[widths.length - 1] + widths[widths.length - 1], height: cursor };
  }

  /* ---------------- 绘制 ---------------- */
  function render() {
    const svg = $("#mmSvg");
    const stage = $("#mmStage");
    if (!svg || !stage) return;

    const tree = state.scope === "book" ? bookTree() : (state.slug ? docTree(state.slug) : bookTree());
    const { nodes, width, height } = layout(tree);
    state.nodes = nodes;

    let links = "";
    let boxes = "";
    for (const n of nodes) {
      for (const c of n.children || []) {
        const x1 = n.x + n.w, y1 = n.cy, x2 = c.x, y2 = c.cy, mx = (x1 + x2) / 2;
        links += `<path class="mm-link" d="M${x1} ${y1} C${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}"/>`;
      }
    }
    for (const n of nodes) {
      const cls = "mm-node mm-n-" + n.kind + (n.active ? " is-active" : "") + (n.done ? " is-done" : "");
      const attrs = n.kind === "doc" ? ` data-slug="${esc(n.slug)}"` : n.kind === "head" ? ` data-head="${esc(n.id)}"` : "";
      boxes += `<g class="${cls}" transform="translate(${n.x} ${n.y})"${attrs}>` +
        `<rect width="${n.w}" height="${n.h}" rx="7"/>` +
        `<text x="${PAD_X}" y="${n.h / 2 + 4.5}">${esc(n.text)}</text>` +
        `<title>${esc(n.text)}</title>` +
        "</g>";
    }

    svg.setAttribute("viewBox", `0 0 ${width + 8} ${height + 8}`);
    svg.innerHTML = `<g id="mmView">${links}${boxes}</g>`;
    applyView();

    // 默认按可读缩放从顶部开始，可点「适应窗口」看全貌
    fit(false);
  }

  function applyView() {
    const g = $("#mmView");
    if (g) g.setAttribute("transform", `translate(${state.view.tx} ${state.view.ty}) scale(${state.view.k})`);
  }

  // fit: true = 整张图塞进窗口；false = 换取可读的默认缩放，从左上角开始看
  function fit(whole) {
    const svg = $("#mmSvg"), stage = $("#mmStage");
    if (!svg || !stage) return;
    const vb = svg.viewBox.baseVal;
    const sw = stage.clientWidth || 520, sh = stage.clientHeight || 420;
    if (!vb || !vb.width || !vb.height) return;
    const pad = 28;
    const fitW = (sw - pad * 2) / vb.width;
    const fitH = (sh - pad * 2) / vb.height;
    // 全书地图又窄又长：宽度优先，纵向靠拖动浏览
    const tall = vb.height > vb.width * 1.6;
    let k;
    if (whole) {
      k = Math.min(fitW, fitH, 1.25);
    } else if (tall) {
      k = Math.min(fitW, 1.15);
      if (k < 0.8) k = Math.max(0.55, k);
    } else {
      // 默认可读优先：宁可横向出现拖动也不把字缩到看不清
      k = Math.min(fitW, fitH, 1.15);
      if (k < 0.9) k = Math.max(0.9, Math.min(fitH, 1.15));
    }
    const w = vb.width * k, h = vb.height * k;
    state.view = {
      k: k,
      tx: tall && w < sw ? pad : (w <= sw ? (sw - w) / 2 : pad),
      ty: h <= sh ? Math.max(pad, (sh - h) / 2) : pad,
    };
    applyView();
  }

  function zoomAt(factor, cx, cy) {
    const v = state.view;
    const k2 = Math.min(2.4, Math.max(0.2, v.k * factor));
    const r = k2 / v.k;
    state.view = { k: k2, tx: cx - (cx - v.tx) * r, ty: cy - (cy - v.ty) * r };
    applyView();
  }

  /* ---------------- 面板 ---------------- */
  function positionBubble() {
    const panel = $("#mmPanel");
    if (!panel || !panel.classList.contains("bubble")) return;
    const wide = state.scope === "book";
    panel.classList.toggle("wide", wide);
    const m = 12;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.max(300, Math.min(wide ? 920 : 760, vw - m * 2));
    const height = Math.max(240, Math.min(wide ? Math.min(640, vh - 120) : Math.min(560, vh - 140), vh - m * 2));
    panel.style.width = Math.round(width) + "px";
    panel.style.height = Math.round(height) + "px";

    const anchor = state.anchorEl;
    const rect = anchor && anchor.isConnected ? anchor.getBoundingClientRect() : null;
    const visible = rect && rect.bottom > 8 && rect.top < vh - 8;
    let left, top, arrow = true, side = "top";

    if (!visible) {
      left = vw - width - m;
      top = Math.max(m + 8, 64);
      arrow = false;
    } else {
      left = rect.left + rect.width / 2 - width / 2;
      left = Math.max(m, Math.min(vw - width - m, left));
      top = rect.bottom + 10;
      if (top + height > vh - m) {
        top = rect.top - height - 10;
        side = "bottom";
        if (top < m) { top = Math.max(m, vh - height - m); arrow = false; }
      }
    }

    panel.style.left = Math.round(left) + "px";
    panel.style.top = Math.round(top) + "px";
    panel.classList.toggle("arrow-top", arrow && side === "top");
    panel.classList.toggle("arrow-bottom", arrow && side === "bottom");
    if (arrow) {
      const x = Math.max(18, Math.min(width - 18, rect.left + rect.width / 2 - left));
      panel.style.setProperty("--mm-arrow-x", Math.round(x) + "px");
    }
    panel.style.transformOrigin = (arrow && side === "bottom" ? "bottom" : "top") + " center";
  }

  function open(scope, anchor) {
    const panel = $("#mmPanel");
    if (!panel) return;
    if (scope) state.scope = scope;
    if (anchor) state.anchorEl = anchor;
    if (!state.slug || state.scope === "book") {
      // 没有当前文档时直接给全书图
      if (!state.slug) state.scope = "book";
    }
    state.open = true;
    panel.classList.add("open", "bubble");
    panel.setAttribute("aria-hidden", "false");
    positionBubble();
    const btn = $("#mmBtn");
    if (btn) btn.setAttribute("aria-expanded", "true");
    if (window.KBComments && window.KBComments.close) {
      try { window.KBComments.close(); } catch (e) { /* 忽略 */ }
    }
    syncHead();
    render();
    requestAnimationFrame(() => fit(false));
  }

  function close() {
    const panel = $("#mmPanel");
    if (!panel) return;
    state.open = false;
    panel.classList.remove("open");
    panel.setAttribute("aria-hidden", "true");
    const btn = $("#mmBtn");
    if (btn) btn.setAttribute("aria-expanded", "false");
  }

  function toggle(scope) {
    if (state.open) close();
    else open(scope);
  }

  function syncHead() {
    const title = $("#mmDocTitle");
    const scopeBtn = $("#mmScopeBtn");
    const tip = $("#mmTip");
    const book = state.scope === "book";
    if (title) {
      title.textContent = book
        ? "全书导图 · " + ((currentProject() && currentProject().name) || "知识库")
        : (state.slug ? docTitle(state.slug) : "思维导图");
    }
    if (scopeBtn) scopeBtn.textContent = book ? "全书" : "本篇";
    if (tip) {
      tip.textContent = book
        ? "点节点打开文档；带 ✓ 的表示已读完。"
        : "点节点跳到对应小节。";
    }
  }

  /* ---------------- 事件 ---------------- */
  function bind() {
    $("#mmBtn").addEventListener("click", (e) => { if (state.open) close(); else open("doc", e.currentTarget); });
    // 首页/正文里的「全书导图」按钮：用委托，避免脚本加载顺序影响绑定
    document.addEventListener("click", (e) => {
      const t = e.target.closest("[data-open-map]");
      if (t) { e.preventDefault(); open("book", t); }
    });
    $("#mmClose").addEventListener("click", close);
    $("#mmScopeBtn").addEventListener("click", () => {
      state.scope = state.scope === "doc" ? "book" : "doc";
      if (state.scope === "doc" && !state.slug) state.scope = "book";
      positionBubble();
      syncHead();
      render();
      requestAnimationFrame(() => fit(false));
    });
    $("#mmZoomIn").addEventListener("click", () => {
      const s = $("#mmStage");
      zoomAt(1.2, s.clientWidth / 2, s.clientHeight / 2);
    });
    $("#mmZoomOut").addEventListener("click", () => {
      const s = $("#mmStage");
      zoomAt(1 / 1.2, s.clientWidth / 2, s.clientHeight / 2);
    });
    $("#mmFit").addEventListener("click", () => fit(true));

    // 节点点击：标题跳小节，文档跳路由
    const svg = $("#mmSvg");
    svg.addEventListener("click", (e) => {
      const headNode = e.target.closest("g[data-head]");
      if (headNode) {
        const id = headNode.getAttribute("data-head");
        const el = document.getElementById(id);
        const area = $("#main");
        if (el && area) {
          const top = el.getBoundingClientRect().top - area.getBoundingClientRect().top + area.scrollTop - 12;
          area.scrollTo({ top, behavior: "smooth" });
          el.classList.add("mm-flash");
          setTimeout(() => el.classList.remove("mm-flash"), 1200);
          close();
        }
        return;
      }
      const docNode = e.target.closest("g[data-slug]");
      if (docNode) {
        const slug = docNode.getAttribute("data-slug");
        if (slug && slug !== state.slug) {
          location.hash = "#/doc/" + encodeURIComponent(slug);
        }
        close();
      }
    });

    // 滚轮：图比视口高时上下平移；Ctrl/⌘ + 滚轮（或图不溢出时）缩放
    $("#mmStage").addEventListener("wheel", (e) => {
      e.preventDefault();
      const stage = $("#mmStage");
      const svg = $("#mmSvg");
      const vb = svg.viewBox.baseVal;
      const contentH = vb.height * state.view.k;
      const overflow = contentH > stage.clientHeight + 1 || vb.width * state.view.k > stage.clientWidth + 1;
      if (!e.ctrlKey && !e.metaKey && overflow) {
        state.view.ty -= e.deltaY;
        applyView();
        return;
      }
      const r = stage.getBoundingClientRect();
      zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });

    // 拖拽平移
    const stage = $("#mmStage");
    stage.addEventListener("pointerdown", (e) => {
      if (e.target.closest("g[data-head], g[data-slug]")) return;
      state.drag = { x: e.clientX, y: e.clientY, tx: state.view.tx, ty: state.view.ty };
      stage.setPointerCapture(e.pointerId);
      stage.classList.add("dragging");
    });
    stage.addEventListener("pointermove", (e) => {
      if (!state.drag) return;
      state.view.tx = state.drag.tx + (e.clientX - state.drag.x);
      state.view.ty = state.drag.ty + (e.clientY - state.drag.y);
      applyView();
    });
    stage.addEventListener("pointerup", () => {
      state.drag = null;
      stage.classList.remove("dragging");
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && state.open) close();
    });

    // 点击气泡外部关闭
    document.addEventListener("click", (e) => {
      if (!state.open) return;
      const panel = $("#mmPanel");
      if (panel && panel.contains(e.target)) return;
      if (e.target.closest && e.target.closest('#mmBtn, [data-open-map], [data-act="map"]')) return;
      close();
    });

    window.addEventListener("resize", () => {
      if (!state.open) return;
      positionBubble();
      requestAnimationFrame(() => fit(false));
    });
    ["main", "pvScroll"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("scroll", () => { if (state.open) positionBubble(); }, { passive: true });
    });

    // 路由切换：同步当前文档，导图开着就重绘
    document.addEventListener("kb:doc", (e) => {
      const slug = e.detail && e.detail.slug ? e.detail.slug : null;
      if (!slug && state.open) close();
      state.slug = slug;
      if (state.open) {
        if (state.scope === "doc" && !slug) state.scope = "book";
        syncHead();
        render();
      }
    });
  }

  function init() {
    bind();
    const content = $("#content");
    state.slug = content && content.getAttribute("data-slug");
    window.KBMap = { open, close, toggle };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();