/* ============================================================
   求职知识库 — 前台应用（参考 PandaWiki 的前后端分离结构）
   数据优先走 /api/*；静态托管时回退到 content.js + localStorage。
   ============================================================ */
(function () {
  "use strict";

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const PREF = "kb:";
  const EDIT_PREFIX = PREF + "edit:";

  const PROJECT_EMOJI = { yondata: "📦", "data-engine": "🗄️", onlinecode: "💻", common: "📚", algorithm: "🧮", ai: "🤖" };

  const state = {
    mode: "static",          // api | static
    site: null,              // {brand, stats, groups, projects, sections, docs, generatedAt}
    docsMeta: {},
    slug: null,
    anchor: null,
    route: { name: "home", slug: null },
    progress: {},            // slug -> {top, progress, done, ts}
    outline: [],
    collapsed: JSON.parse(localStorage.getItem(PREF + "treeCollapsed") || "[]"),
    expandedSub: getPref("treeExpandedSub", []),
    searchHits: [],
    searchSel: 0,
    saveTimer: null,
    toastTimer: null,
    mermaid: { state: "idle", lib: null, ready: null },
    currentDoc: null,
  };

  /* ---------------- 基础工具 ---------------- */
  function getPref(key, def) {
    try {
      const v = localStorage.getItem(PREF + key);
      return v == null ? def : JSON.parse(v);
    } catch (e) { return def; }
  }
  function setPref(key, val) {
    try { localStorage.setItem(PREF + key, JSON.stringify(val)); } catch (e) { /* 忽略 */ }
  }
  const NAV_KEY = PREF + "navStack";
  function navStackRead() {
    try { return JSON.parse(sessionStorage.getItem(NAV_KEY) || "[]"); } catch (e) { return []; }
  }
  function navStackWrite(v) {
    try { sessionStorage.setItem(NAV_KEY, JSON.stringify(v)); } catch (e) { /* 忽略 */ }
  }
  function navPrevDoc() {
    const st = navStackRead();
    return st.length ? st[st.length - 1] : null;
  }
  function pushNavDoc(entry) {
    if (!entry || !entry.slug) return;
    const st = navStackRead();
    const last = st[st.length - 1];
    if (last && last.slug === entry.slug) return;
    st.push(entry);
    while (st.length > 30) st.shift();
    navStackWrite(st);
  }
  function goBackDoc() {
    const st = navStackRead();
    const prev = st.pop();
    navStackWrite(st);
    if (!prev || !prev.slug) { toast("没有更早的文档了"); return; }
    state.navBackTo = prev.slug;
    if (state.slug === prev.slug) {
      openDoc(prev.slug, prev.anchor || undefined);
    } else {
      location.hash = "#/doc/" + encodeURIComponent(prev.slug);
    }
  }
  function shortTitle(t) {
    const s = String(t || "");
    return s.length > 14 ? s.slice(0, 14) + "…" : s;
  }

  function toast(msg) {
    const el = $("#toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove("show"), 2000);
  }
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error("load failed: " + src));
      document.head.appendChild(s);
    });
  }
  // 本地开发优先同源；静态托管（CloudBase / GitHub Pages / file://）走 api-config.js 里的后端地址
  function apiBase() {
    const h = location.hostname;
    if (h === "localhost" || h === "127.0.0.1" || h === "::1") return "";
    return String(window.KB_API_BASE || "").replace(/\/$/, "");
  }
  async function api(path, opts) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), (opts && opts.timeout) || 4000);
    try {
      const res = await fetch(apiBase() + path, Object.assign({ signal: ctl.signal }, opts || {}));
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }
  const stripMd = (md) => String(md)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/[>*_~|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  /* ---------------- 数据源 ---------------- */
  async function loadStaticContent() {
    // mindmap.js 可能先创建了空的 window.KB_CONTENT；保持同一个对象引用，
    // 把 content.js 的内容合并进去，否则思维导图拿到的会是一份空快照。
    const shared = window.KB_CONTENT || (window.KB_CONTENT = {});
    const hasDocs = shared.docs && Object.keys(shared.docs).length > 0;
    if (!hasDocs) {
      try { await loadScript("content.js"); } catch (e) { /* 下面统一报错 */ }
      if (window.KB_CONTENT && window.KB_CONTENT !== shared) {
        Object.assign(shared, window.KB_CONTENT);
        window.KB_CONTENT = shared;
      }
    }
    if (!shared.docs || !Object.keys(shared.docs).length) throw new Error("content.js 未加载");
    return shared;
  }

  async function initData() {
    let site = null;
    const forceStatic = /[?&]static=1/.test(location.search);
    if (!window.KB_STATIC && !forceStatic) {
      // 云函数冷启动可能要几秒，首屏给足超时并重试一次
      for (let attempt = 0; attempt < 2 && !site; attempt++) {
        try {
          site = await api("/api/site", { timeout: 6000 });
          state.mode = "api";
        } catch (e) {
          if (attempt === 0) await new Promise((r) => setTimeout(r, 500));
        }
      }
      if (!site) state.mode = "static";
    }
    if (!site) {
      site = await loadStaticContent();
      state.mode = "static";
    }
    const docsMeta = {};
    for (const [slug, d] of Object.entries(site.docs || {})) {
      docsMeta[slug] = {
        slug,
        title: d.title,
        project: d.project,
        projectName: d.projectName,
        section: d.section,
        subgroup: d.subgroup,
        chars: d.chars,
        mermaid: d.mermaid,
        codeBlocks: d.codeBlocks,
        format: d.format || "md",
        readMinutes: d.readMinutes || d.readTime || Math.max(1, Math.round((d.chars || 800) / 1200)),
      };
    }
    state.site = site;
    state.docsMeta = docsMeta;

    // 供思维导图等模块复用（只需要结构 + 标题）
    Object.assign(window.KB_CONTENT || (window.KB_CONTENT = {}), {
      docs: docsMeta,
      groups: site.groups,
      projects: site.projects,
      sections: site.sections,
      stats: site.stats,
      generatedAt: site.generatedAt,
      brand: site.brand,
      __staticBodies: state.mode === "static" ? site.docs : null,
    });

    await loadProgress();
    document.body.classList.add("kb-ready");
    const modeChip = $("#dataMode");
    if (modeChip) {
      modeChip.hidden = false;
      modeChip.textContent = state.mode === "api" ? "API 模式" : "静态模式";
      modeChip.title = state.mode === "api" ? "数据来自本地后端 /api" : "数据来自 content.js，进度与评论存浏览器";
    }
    const adminLink = $("#adminLink");
    if (adminLink) adminLink.style.display = state.mode === "api" ? "" : "none";
    const bi = $("#buildInfo");
    if (bi) bi.textContent = site.generatedAt ? "构建于 " + String(site.generatedAt).replace("T", " ") : "";
  }

  async function getDoc(slug) {
    if (state.mode === "static") {
      const d = window.KB_CONTENT.__staticBodies && window.KB_CONTENT.__staticBodies[slug];
      if (!d) return null;
      return d;
    }
    try {
      return await api("/api/doc/" + encodeURIComponent(slug));
    } catch (e) {
      return null;
    }
  }

  async function searchRemote(q) {
    if (state.mode === "api") {
      const res = await api("/api/search?q=" + encodeURIComponent(q) + "&limit=24");
      return res.results || [];
    }
    return localSearch(q);
  }

  function localSearch(q) {
    const docs = (window.KB_CONTENT && window.KB_CONTENT.__staticBodies) || {};
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    const out = [];
    for (const [slug, d] of Object.entries(docs)) {
      const body = stripMd(d.body || "");
      const title = d.title || slug;
      const heads = (d.headings || []).map((h) => h.text).join(" ");
      let score = 0;
      for (const t of terms) {
        const re = new RegExp(escapeReg(t), "g");
        score += (title.toLowerCase().match(re) || []).length * 8;
        score += (heads.toLowerCase().match(re) || []).length * 3;
        score += (body.toLowerCase().match(re) || []).length;
      }
      if (score > 0) out.push({ slug, title, project: d.project, projectName: d.projectName, snippet: snippetOf(body, q), score });
    }
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, 24);
  }
  function escapeReg(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
  function snippetOf(text, q, width) {
    width = width || 100;
    const idx = text.toLowerCase().indexOf(q.toLowerCase());
    if (idx < 0) return text.slice(0, width) + (text.length > width ? "…" : "");
    const start = Math.max(0, idx - Math.floor(width / 2));
    const end = Math.min(text.length, idx + q.length + Math.floor(width / 2));
    return (start ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "");
  }

  async function askRemote(q) {
    if (state.mode === "api") {
      try { return await api("/api/ask?q=" + encodeURIComponent(q)); } catch (e) { /* 落到本地 */ }
    }
    const hits = localSearch(q);
    return {
      question: q,
      mode: "retrieval",
      answer: hits.length ? "在 " + hits.length + " 篇文档中找到相关内容，按相关度排序。" : "没有找到相关内容，换个关键词试试。",
      refs: hits.slice(0, 5).map((h) => ({ slug: h.slug, title: h.title, snippet: h.snippet })),
    };
  }

  /* ---------------- 阅读进度 ---------------- */
  async function loadProgress() {
    if (state.mode === "api") {
      try { state.progress = await api("/api/progress"); return; } catch (e) { /* 忽略 */ }
    }
    state.progress = getPref("positions", {}) || {};
  }

  function progressOf(slug) {
    const p = state.progress[slug];
    if (!p) return 0;
    return typeof p.progress === "number" ? p.progress : (p.top > 40 ? 0.05 : 0);
  }
  function isDone(slug) {
    const p = state.progress[slug];
    return !!(p && p.done);
  }
  function linearOrder() {
    const s = state.site;
    return s ? s.groups.flatMap((g) => g.docs) : [];
  }
  function recentDocs(n) {
    return Object.keys(state.progress)
      .map((slug) => Object.assign({ slug }, state.progress[slug]))
      .filter((r) => r.ts && state.docsMeta[r.slug])
      .sort((a, b) => b.ts - a.ts)
      .slice(0, n || 6);
  }
  function nextUnread() {
    return linearOrder().find((slug) => !isDone(slug)) || null;
  }

  function saveReadPos(slug, top) {
    if (!slug) return;
    const sc = $("#main");
    const max = sc ? sc.scrollHeight - sc.clientHeight : 0;
    const progress = max > 40 ? Math.min(1, Math.round((top / max) * 100) / 100) : 1;
    const done = max <= 40 || progress >= 0.95;
    const prev = state.progress[slug] || {};
    state.progress[slug] = { top: Math.max(0, Math.round(top)), progress, done, ts: Date.now() };
    if (state.mode === "api") {
      api("/api/progress/" + encodeURIComponent(slug), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ top: Math.max(0, Math.round(top)), progress, done }),
      }).catch(() => { /* 后端不可用时忽略 */ });
    } else {
      setPref("positions", state.progress);
    }
    if (prev.done !== done) updateTreeDone(slug);
  }

  /* ---------------- 主题 ---------------- */
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    const hf = $("#docHtmlFrame");
    if (hf && hf.contentDocument && hf.contentDocument.documentElement) {
      try { hf.contentDocument.documentElement.setAttribute("data-theme", theme); } catch (e) { /* 忽略 */ }
    }
    const hh = $("#docHtmlHost");
    if (hh) hh.setAttribute("data-theme", theme);
    const btn = $("#themeBtn");
    if (btn) {
      btn.innerHTML = theme === "dark"
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2v2M12 20v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M2 12h2M20 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4"/></svg>'
        : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M21 12.8A8.5 8.5 0 1 1 11.2 3a6.6 6.6 0 0 0 9.8 9.8z"/></svg>';
    }
    if (state.mermaid.lib) {
      try { state.mermaid.lib.initialize({ startOnLoad: false, theme: theme === "dark" ? "dark" : "default" }); } catch (e) { /* 忽略 */ }
    }
  }

  /* ---------------- 字体 / 字号 ---------------- */
  const FONT_OPTIONS = [
    { id: "jg", label: "JavaGuide", hint: "衬线字体（默认）" },
    { id: "default", label: "系统默认", hint: "无衬线，界面风格" },
  ];
  const FONT_SIZES = [
    { id: "sm", label: "小" },
    { id: "md", label: "标准" },
    { id: "lg", label: "大" },
    { id: "xl", label: "特大" },
  ];
  function applyFont(id) {
    document.documentElement.setAttribute("data-font", id === "default" ? "default" : "jg");
  }
  function fontSizeIndex() {
    const v = Number(getPref("fontSize", 1));
    return Math.max(0, Math.min(FONT_SIZES.length - 1, isNaN(v) ? 1 : v));
  }
  function applyFontSize(idx) {
    document.documentElement.setAttribute("data-fs", FONT_SIZES[idx].id);
  }
  function initFontMenu() {
    const btn = $("#fontBtn");
    if (!btn) return;
    let menu = $("#fontMenu");
    if (!menu) {
      menu = document.createElement("div");
      menu.id = "fontMenu";
      menu.className = "font-menu";
      menu.hidden = true;
      document.body.appendChild(menu);
    }
    const render = () => {
      const cur = getPref("font", "jg");
      const si = fontSizeIndex();
      menu.innerHTML =
        FONT_OPTIONS.map((f) =>
          '<button type="button" class="font-opt' + (cur === f.id ? " active" : "") + '" data-font-id="' + f.id + '">' +
          "<span>" + f.label + "</span><em>" + f.hint + "</em></button>"
        ).join("") +
        '<div class="font-sep"></div>' +
        '<div class="font-size-row">' +
          '<button type="button" data-fs-step="-1" title="减小字号">A−</button>' +
          '<span class="font-size-cur">字号：' + FONT_SIZES[si].label + "</span>" +
          '<button type="button" data-fs-step="1" title="增大字号">A＋</button>' +
        "</div>";
      applyFont(cur);
      applyFontSize(si);
    };
    const open = () => {
      render();
      const r = btn.getBoundingClientRect();
      menu.style.top = Math.round(r.bottom + 6) + "px";
      menu.style.right = Math.round(window.innerWidth - r.right) + "px";
      menu.hidden = false;
    };
    const close = () => { menu.hidden = true; };
    btn.addEventListener("click", (e) => { e.stopPropagation(); menu.hidden ? open() : close(); });
    menu.addEventListener("click", (e) => {
      const opt = e.target.closest("[data-font-id]");
      if (opt) {
        const id = opt.getAttribute("data-font-id");
        setPref("font", id);
        applyFont(id);
        render();
        toast(id === "jg" ? "已切换为 JavaGuide 字体" : "已切换为系统字体");
        return;
      }
      const step = e.target.closest("[data-fs-step]");
      if (step) {
        let si = fontSizeIndex() + Number(step.getAttribute("data-fs-step"));
        si = Math.max(0, Math.min(FONT_SIZES.length - 1, si));
        setPref("fontSize", si);
        applyFontSize(si);
        render();
      }
    });
    document.addEventListener("click", (e) => {
      if (!menu.hidden && !e.target.closest("#fontMenu") && e.target !== btn) close();
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  }

  /* ---------------- 路由 ---------------- */
  function parseRoute() {
    let h = location.hash.replace(/^#/, "");
    if (!h || h === "/") return { name: "home", slug: null, anchor: null };
    const hashIdx = h.indexOf("#");
    let anchor = null;
    if (hashIdx >= 0) { anchor = h.slice(hashIdx + 1); h = h.slice(0, hashIdx); }
    const parts = h.replace(/^\/+/, "").split("/").filter(Boolean).map(decodeURIComponent);
    if (parts[0] === "doc" && parts[1]) return { name: "doc", slug: parts.slice(1).join("/"), anchor: anchor && decodeURIComponent(anchor) };
    if (parts[0] === "p" && parts[1]) return { name: "project", project: parts[1] };
    if (parts[0] === "papers") return { name: "papers" };
    if (parts[0] === "exam") return { name: "exam" };
    if (parts[0] === "admin") return { name: "admin" };
    return { name: "home" };
  }

  function queryDocSlug() {
    try {
      return new URLSearchParams(location.search).get("doc") || "";
    } catch (e) {
      return "";
    }
  }

  function navigate(hash) {
    if (location.hash === hash) route();
    else location.hash = hash;
  }

  async function route() {
    if (!state.site) return;
    let r = parseRoute();
    if (r.name === "home") {
      const querySlug = queryDocSlug();
      if (querySlug && state.docsMeta[querySlug]) {
        const nextHash = "#/doc/" + encodeURIComponent(querySlug);
        history.replaceState(null, "", location.pathname + location.search + nextHash);
        r = { name: "doc", slug: querySlug, anchor: null };
      }
    }
    state.route = r;
    closeSearch();
    closeAsk();
    if (r.name === "doc") {
      await openDoc(r.slug, r.anchor);
    } else if (r.name === "admin") {
      if (state.mode !== "api") { location.hash = "#/"; return; }
      await showAdmin();
    } else if (r.name === "project") {
      showProject(r.project);
    } else if (r.name === "papers") {
      showPapers();
    } else if (r.name === "exam") {
      openExamPage();
    } else {
      showHome();
    }
    renderTopTabs();
    renderTree();
  }

  function firstDocOfProject(pid) {
    const g = state.site.groups.find((x) => x.project === pid);
    return g && g.docs[0] ? g.docs[0] : null;
  }

  /* ---------------- 顶栏导航 ---------------- */
  function renderTopTabs() {
    const box = $("#topTabs");
    if (!box || !state.site) return;
    const activePid = state.slug && state.docsMeta[state.slug] ? state.docsMeta[state.slug].project : null;
    let html = '<a class="top-tab' + (state.route.name === "home" ? " active" : "") + '" href="#/">' +
      '<span class="tab-dot"></span>全部<span class="tab-count">' + state.site.stats.docCount + "</span></a>";
    for (const p of state.site.projects) {
      const count = state.site.groups.filter((g) => g.project === p.id).reduce((n, g) => n + g.docs.length, 0);
      const active = activePid === p.id || (state.route.name === "project" && state.route.project === p.id);
      html += '<a class="top-tab' + (active ? " active" : "") + '" href="#/p/' + encodeURIComponent(p.id) + '">' +
        '<span class="tab-dot"></span>' + esc(p.name) + '<span class="tab-count">' + count + "</span></a>";
    }
    box.innerHTML = html;
  }

  /* ---------------- 目录树 ---------------- */
  function docIcon() {
    return '<svg class="doc-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/><path d="M9 12h6M9 16h6"/></svg>';
  }
  function doneIcon() {
    return '<svg class="doc-done" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-label="已读完"><path d="m5 12 5 5L20 7"/></svg>';
  }

  const TREE_CARET = '<svg class="caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';

  /* JavaGuide 官网二级导航：JavaGuide → Java / 数据库 / 系统设计… → Java 基础 / 集合… */
  const FOLDER_TREE = {
    JavaGuide: [
      ["Java", ["Java 基础", "集合", "并发", "IO", "JVM", "新特性", "Java 进阶"]],
      ["计算机基础", ["计算机基础"]],
      ["数据库", ["数据库", "数据库进阶"]],
      ["开发工具", ["开发工具"]],
      ["系统设计", ["系统设计", "系统设计进阶"]],
      ["分布式", ["分布式", "分布式与高可用"]],
      ["高性能", ["高性能"]],
      ["高可用", ["高可用"]],
      ["面试", ["面试准备", "面试准备补充", "技术文章与书籍"]],
      ["AI 编程", ["AI 编程"]],
      ["关于", ["来源与许可", "关于作者"]],
    ],
  };

  /* 按 JavaGuide 仓库目录还原多级目录（JG_NAV 由 tools 生成） */
  function javaguideTree(children) {
    const root = { folder: true, title: "JavaGuide", children: [], docs: [] };
    const nav = window.JG_NAV || {};
    const labels = window.JG_LABELS || {};
    const byPath = new Map();
    for (const sub of children) {
      for (const slug of sub.docs || []) {
        const p = nav[slug] || ["其他"];
        const dirs = p.slice(0, -1);
        let node = root;
        let key = "";
        for (const d of dirs) {
          key += "/" + d;
          let n = byPath.get(key);
          if (!n) {
            n = { folder: true, title: labels[d] || d, raw: d, children: [], docs: [] };
            byPath.set(key, n);
            node.children.push(n);
          }
          node = n;
        }
        node.docs.push(slug);
      }
    }
    const rankOf = (raw, depth) => {
      const arr = depth === 0 ? (window.JG_ORDER || []) : (window.JG_SUB_ORDER || []);
      const i = arr.indexOf(raw);
      return i < 0 ? 999 : i;
    };
    const sortNodes = (nodes, depth) => {
      nodes.sort((a, b) => {
        const d = rankOf(a.raw, depth) - rankOf(b.raw, depth);
        if (d) return d;
        return String(a.title).localeCompare(String(b.title), "zh");
      });
      nodes.forEach((n) => sortNodes(n.children, depth + 1));
    };
    sortNodes(root.children, 0);
    return root.children;
  }

  /* 把 "JavaGuide · Java 基础" 这类子分组归入 "JavaGuide" 文件夹，再按官网导航分二级目录 */
  function treeFolders(subs) {
    const out = [];
    const byName = new Map();
    for (const sub of subs) {
      const m = String(sub.title || "").match(/^([^·]{1,24}?)\s*·\s*(.+)$/);
      if (!m) { out.push(sub); continue; }
      const folder = m[1].trim();
      const child = { title: m[2].trim(), fullTitle: sub.title, docs: sub.docs || [] };
      let f = byName.get(folder);
      if (!f) {
        f = { folder: true, title: folder, children: [] };
        byName.set(folder, f);
        out.push(f);
      }
      f.children.push(child);
    }
    for (const f of out) {
      if (f.folder && f.title === "JavaGuide" && window.JG_NAV) {
        f.children = javaguideTree(f.children);
        continue;
      }
      const spec = f.folder && FOLDER_TREE[f.title];
      if (!spec) continue;
      const byTitle = new Map(f.children.map((c) => [c.title, c]));
      const used = new Set();
      const groups = [];
      for (const [gtitle, names] of spec) {
        const children = [];
        for (const n of names) {
          if (byTitle.has(n)) { children.push(byTitle.get(n)); used.add(n); }
        }
        if (children.length) groups.push({ folder: true, title: gtitle, children });
      }
      const rest = f.children.filter((c) => !used.has(c.title));
      if (rest.length) groups.push({ folder: true, title: "其他", children: rest });
      f.children = groups;
    }
    return out;
  }

  function renderTree() {
    const box = $("#tree");
    if (!box) return;
    const pid = state.slug && state.docsMeta[state.slug] ? state.docsMeta[state.slug].project
      : (state.route.name === "project" ? state.route.project : null);
    const groups = state.site.groups.filter((g) => !pid || g.project === pid);
    if (!groups.length) { box.innerHTML = '<div class="tree-empty">该分类下暂无文档</div>'; return; }
    const keys = [];
    let html = "";
    for (const g of groups) {
      const groupActive = !!state.slug && (g.docs || []).indexOf(state.slug) >= 0;
      const collapsed = state.collapsed.indexOf(g.id) >= 0 && !groupActive;
      html += '<div class="tree-group' + (collapsed ? " collapsed" : "") + '" data-gid="' + esc(g.id) + '">' +
        '<button class="tree-group-head" type="button" data-gtoggle="' + esc(g.id) + '">' + TREE_CARET +
          '<span class="gname">' + esc(g.title) + "</span>" +
        "</button>" +
        '<div class="tree-items">';
      const docLink = (slug) => {
        const meta = state.docsMeta[slug];
        if (!meta) return "";
        const active = slug === state.slug;
        return '<a class="tree-link' + (active ? " active" : "") + '" href="#/doc/' + encodeURIComponent(slug) + '" data-slug="' + esc(slug) + '">' +
          docIcon() +
          '<span class="doc-name">' + esc(meta.title) + "</span>" +
          (isDone(slug) ? doneIcon() : "") +
          "</a>";
      };
      const docsHTML = (slugs) => (slugs || []).map(docLink).join("");
      const subHTML = (sub, key) => {
        keys.push(key);
        const subActive = !!state.slug && sub.docs.indexOf(state.slug) >= 0;
        const open = subActive || state.expandedSub.indexOf(key) >= 0;
        let out = '<div class="tree-sub' + (open ? "" : " collapsed") + '" data-sub="' + esc(key) + '">' +
          '<button class="tree-sub-head" type="button" data-stoggle="' + esc(key) + '">' + TREE_CARET +
            '<span class="sname">' + esc(sub.title) + "</span>" +
            '<span class="scount">' + sub.docs.length + "</span>" +
          "</button>" +
          '<div class="tree-sub-items">';
        return out + docsHTML(sub.docs) + "</div></div>";
      };
      const folderDocs = (item) => (item.docs || []).concat((item.children || []).reduce((arr, c) => arr.concat(folderDocs(c)), []));
      const folderHTML = (item, parentKey) => {
        const fkey = parentKey + "::folder:" + item.title;
        keys.push(fkey);
        const docs = folderDocs(item);
        const anyActive = !!state.slug && docs.indexOf(state.slug) >= 0;
        const folderOpen = anyActive || state.expandedSub.indexOf(fkey) >= 0;
        let out = '<div class="tree-folder' + (folderOpen ? "" : " collapsed") + '" data-folder="' + esc(fkey) + '">' +
          '<button class="tree-folder-head" type="button" data-ftoggle="' + esc(fkey) + '">' + TREE_CARET +
            '<span class="fname">' + esc(item.title) + "</span>" +
            '<span class="scount">' + docs.length + "</span>" +
          "</button>" +
          '<div class="tree-folder-items">';
        for (const child of item.children || []) {
          if (child.folder) out += folderHTML(child, fkey);
          else if (child.fullTitle) out += subHTML(child, g.id + "::" + child.fullTitle);
          else out += subHTML(child, g.id + "::" + child.title);
        }
        out += docsHTML(item.docs);
        return out + "</div></div>";
      };
      for (const item of treeFolders(g.subgroups)) {
        if (item.folder) {
          html += folderHTML(item, g.id);
        } else {
          html += subHTML(item, g.id + "::" + item.title);
        }
      }
      html += "</div></div>";
    }
    box.innerHTML = html;
    state.treeKeys = keys;
    const allBtn = $("#treeAllBtn");
    if (allBtn) allBtn.title = keys.length && keys.every((k) => state.expandedSub.indexOf(k) >= 0) ? "全部收起" : "全部展开";
    const active = box.querySelector(".tree-link.active");
    if (active) requestAnimationFrame(() => active.scrollIntoView({ block: "nearest" }));
  }

  function updateTreeDone(slug) {
    const link = $('#tree [data-slug="' + slug.replace(/"/g, '\\"') + '"]');
    if (!link) return;
    const has = !!link.querySelector(".doc-done");
    if (isDone(slug) && !has) link.insertAdjacentHTML("beforeend", doneIcon());
    if (!isDone(slug) && has) link.querySelector(".doc-done").remove();
  }

  /* ---------------- 首页 ---------------- */
  function showHome() {
    document.body.classList.remove("edit-mode", "wide-mode", "no-outline");
    document.body.classList.add("hide-tree");
    const c = $("#content"); if (c) c.classList.remove("has-rail");
    state.slug = null;
    state.anchor = null;
    document.title = "后端知识库";
    const main = $("#content");
    const s = state.site;
    const recent = recentDocs(5);
    const next = nextUnread();
    const b = s.brand || {};
    const brandName = b.name || "后端知识库";

    let html = '<div class="home">' +
      '<section class="home-hero home-hero-split">' +
        '<div class="home-copy">' +
          '<span class="home-eyebrow">离线知识库 · 随时打开学习</span>' +
          '<h1 class="home-title">' + esc(brandName) + "</h1>" +
          '<p class="home-sub">' + esc(b.description || "项目介绍、面试题库、算法与 AI 专栏、JavaGuide 精读与通用技术知识，可检索、可续学。") + "</p>" +
          '<form class="home-search" id="homeSearchForm">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>' +
            '<input id="homeSearchInput" type="search" placeholder="搜索文档、面试题、关键词…" autocomplete="off" aria-label="搜索">' +
            '<button class="btn primary" type="submit">搜索</button>' +
          "</form>" +
          '<div class="home-chips">' +
            ["SQL 优化", "JVM 内存模型", "Agent RAG", "K8s 容器", "分布式事务", "简历"].map((t) =>
              '<button type="button" data-chip="' + esc(t) + '">' + esc(t) + "</button>").join("") +
          "</div>" +
          '<div class="home-actions">' +
            '<button class="btn" type="button" data-open-map>全书导图</button>' +
            '<a class="btn ghost" href="private.html" title="登录后阅读私有专栏">私有阅读</a>' +
            '<a class="btn ghost" href="#/papers" title="牛客企业真题公开元数据索引">真题索引</a>' +
            '<a class="btn ghost" href="#/exam" title="在线考试：真题题库或文章生成">在线考试</a>' +
            '<button class="btn ghost" type="button" data-open-export>批量导出</button>' +
          "</div>" +
        "</div>" +
        '<aside class="home-panel" aria-label="知识库概览">' +
          '<div class="home-panel-head"><span>KNOWLEDGE BASE</span><i>概览</i></div>' +
          '<div class="home-stats">' +
            '<div class="home-stat"><b>' + s.stats.docCount + "</b><span>篇文档</span></div>" +
            '<div class="home-stat"><b>' + Math.round(s.stats.chars / 1000) + "k</b><span>总字数</span></div>" +
            '<div class="home-stat"><b>' + s.stats.mermaid + "</b><span>流程 / 架构图</span></div>" +
            '<div class="home-stat"><b>' + s.projects.length + "</b><span>个项目</span></div>" +
          "</div>" +
          '<div class="home-panel-note"><span class="pulse"></span>持续更新 · 支持离线阅读</div>' +
        "</aside>" +
      "</section>";
    if (recent.length) {
      const last = recent[0];
      const pct = Math.round(progressOf(last.slug) * 100);
      const when = timeAgo(last.ts);
      const lastMeta = state.docsMeta[last.slug];
      let rows = "";
      for (const r of recent) {
        const m = state.docsMeta[r.slug];
        if (!m) continue;
        const p = Math.round(progressOf(r.slug) * 100);
        rows += '<li><a class="resume-row" href="#/doc/' + encodeURIComponent(r.slug) + '">' +
          '<span class="resume-name">' + esc(m.title) + "</span>" +
          '<span class="resume-bar"><i style="width:' + p + '%"></i></span>' +
          '<span class="resume-pct">' + (p >= 95 ? "已读完" : p + "%") + "</span></a></li>";
      }
      html += '<section class="resume">' +
        '<div class="resume-main">' +
          '<div class="resume-eyebrow">接着上次学</div>' +
          '<a class="resume-title" href="#/doc/' + encodeURIComponent(last.slug) + '">' + esc(lastMeta ? lastMeta.title : last.slug) + "</a>" +
          '<div class="resume-meta"><span>读到 ' + pct + '%</span><span>' + when + "</span></div>" +
          '<div class="resume-progress"><i style="width:' + pct + '%"></i></div>' +
          '<div class="resume-actions">' +
            '<a class="btn primary" href="#/doc/' + encodeURIComponent(last.slug) + '">' + (pct >= 95 ? "再读一遍" : "继续读") + "</a>" +
            (next && next !== last.slug ? '<a class="btn ghost" href="#/doc/' + encodeURIComponent(next) + '">下一篇：' + esc(state.docsMeta[next] ? state.docsMeta[next].title : next) + "</a>" : "") +
          "</div>" +
        "</div>" +
        (rows ? '<div class="resume-side"><div class="resume-side-head">最近打开</div><ul>' + rows + "</ul></div>" : "") +
      "</section>";
    }

    html += '<section class="home-block"><div class="home-block-head"><h2>按项目进入</h2><p>每个项目都分项目介绍 / 面试题库 / 通用技术知识</p></div><div class="project-grid">';
    for (const p of s.projects) {
      const gs = s.groups.filter((g) => g.project === p.id);
      const count = gs.reduce((n, g) => n + g.docs.length, 0);
      const sections = gs.map((g) => g.title).join(" · ");
      const first = firstDocOfProject(p.id);
      html += '<a class="project-card" href="#/p/' + encodeURIComponent(p.id) + '">' +
        '<div class="project-card-top"><span class="project-ic">' + (PROJECT_EMOJI[p.id] || "📁") + "</span>" +
          '<div><div class="project-name">' + esc(p.name) + '</div><div class="project-sub">' + esc(p.subtitle || "") + "</div></div></div>" +
        '<div class="project-desc">' + esc(sections || "文档整理中") + "</div>" +
        '<div class="project-meta"><span><b>' + count + "</b> 篇文档</span><span><b>" + gs.length + "</b> 个分区</span></div>" +
      "</a>";
    }
    html += "</div></section>";

    const quick = ["导学-YonData", "学习代码步骤指引", "面试-YonData工作总结", "面试高频问题-总索引"]
      .filter((slug) => state.docsMeta[slug]);
    if (quick.length) {
      html += '<section class="home-block"><div class="home-block-head"><h2>快速开始</h2><p>从这几篇进入</p></div><div class="home-links">' +
        quick.map((slug) => '<a class="home-link" href="#/doc/' + encodeURIComponent(slug) + '">' + esc(state.docsMeta[slug].title) +
          '<span class="hl-meta">' + esc(state.docsMeta[slug].projectName || "") + "</span></a>").join("") +
        "</div></section>";
    }
    html += "</div>";
    main.innerHTML = html;

    const form = $("#homeSearchForm");
    if (form) {
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const q = $("#homeSearchInput").value.trim();
        if (q) openSearch(q);
      });
    }
    $$(".home-chips [data-chip]").forEach((b) => {
      b.addEventListener("click", () => openSearch(b.getAttribute("data-chip")));
    });

    renderOutline([]);
    const outlinePane = $("#outline");
    if (outlinePane) outlinePane.style.display = "none";
    $("#main").scrollTop = 0;
    updateProgressBar(0);
    document.dispatchEvent(new CustomEvent("kb:doc", { detail: { slug: null } }));
  }

  let papersDataPromise = null;
  function loadPapersData() {
    if (window.NC_PAPERS) return Promise.resolve(window.NC_PAPERS);
    if (!papersDataPromise) {
      papersDataPromise = loadScript("assets/nc-papers.js?v=1")
        .then(() => window.NC_PAPERS || [])
        .catch(() => { papersDataPromise = null; return []; });
    }
    return papersDataPromise;
  }

  async function showPapers() {
    state.slug = null;
    state.anchor = null;
    document.title = "企业笔试真题索引 · 后端知识库";
    const main = $("#content");
    main.classList.remove("has-rail", "edit-mode");
    document.body.classList.remove("edit-mode", "no-outline");
    document.body.classList.add("hide-tree");
    const outline = $("#outline");
    if (outline) outline.style.display = "none";
    document.body.classList.add("wide-mode");
    main.innerHTML =
      '<div class="papers-page">' +
        '<div class="papers-hero">' +
          '<span class="papers-badge">牛客企业真题 · 索引</span>' +
          "<h1>企业笔试真题索引</h1>" +
          "<p>这里整理牛客企业真题的<strong>公开元数据</strong>：试卷名、公司、年份、练习人数。<strong>不包含题目和答案</strong>，点条目会去牛客原站做题；需要把某套真题整理进本站，把链接发给站主即可。</p>" +
          '<p class="papers-count" id="papersCount">正在加载索引…</p>' +
        "</div>" +
        '<div class="papers-filters">' +
          '<input id="papersQ" class="papers-q" type="search" placeholder="搜索试卷名、公司…" autocomplete="off">' +
          '<select id="papersCompany" class="papers-sel"><option value="">全部公司</option></select>' +
          '<select id="papersYear" class="papers-sel"><option value="">全部年份</option></select>' +
          '<span id="papersShown" class="papers-shown"></span>' +
        "</div>" +
        '<div id="papersList" class="papers-list"></div>' +
        '<div class="papers-more"><button id="papersMore" class="btn ghost" type="button" hidden>加载更多</button></div>' +
      "</div>";
    renderTree();
    renderOutline([]);

    const data = await loadPapersData();
    const list = $("#papersList");
    const countEl = $("#papersCount");
    const shownEl = $("#papersShown");
    const moreBtn = $("#papersMore");
    if (!data || !data.length) {
      countEl.textContent = "索引加载失败，请刷新重试。";
      return;
    }
    const companies = Array.from(new Set(data.map((p) => p.company))).sort((a, b) => a.localeCompare(b, "zh"));
    const years = Array.from(new Set(data.map((p) => p.year)));
    years.sort((a, b) => {
      if (a === "更早") return 1;
      if (b === "更早") return -1;
      return b.localeCompare(a);
    });
    const companySel = $("#papersCompany");
    const yearSel = $("#papersYear");
    companies.forEach((c) => companySel.insertAdjacentHTML("beforeend", '<option value="' + esc(c) + '">' + esc(c) + "</option>"));
    years.forEach((y) => yearSel.insertAdjacentHTML("beforeend", '<option value="' + esc(y) + '">' + esc(y) + "</option>"));
    countEl.textContent = data.length.toLocaleString() + " 套试卷 · " + companies.length + " 家公司 · 仅公开元数据（抓取于 2026-12-04）";

    const PAGE = 80;
    let filtered = [];
    let shown = 0;
    const rowHTML = (p) =>
      '<a class="paper-row" href="https://www.nowcoder.com/exam/test/' + p.id + '/summary?pid=' + p.id + '" target="_blank" rel="noopener">' +
        '<span class="paper-name">' + esc(p.name) + "</span>" +
        '<span class="paper-meta"><b>' + esc(p.company) + "</b><span>" + esc(p.year) + "</span><span>" + (p.people ? p.people.toLocaleString() + " 人练过" : "") + "</span></span>" +
        '<span class="paper-go">去牛客 ↗</span>' +
      "</a>";
    const renderMore = () => {
      if (shown >= filtered.length) { moreBtn.hidden = true; return; }
      const chunk = filtered.slice(shown, shown + PAGE);
      list.insertAdjacentHTML("beforeend", chunk.map(rowHTML).join(""));
      shown += chunk.length;
      moreBtn.hidden = shown >= filtered.length;
      shownEl.textContent = shown.toLocaleString() + " / " + filtered.length.toLocaleString() + " 套";
    };
    const apply = () => {
      const qv = $("#papersQ").value.trim().toLowerCase();
      const cv = companySel.value;
      const yv = yearSel.value;
      filtered = data.filter((p) =>
        (!cv || p.company === cv) &&
        (!yv || p.year === yv) &&
        (!qv || p.name.toLowerCase().indexOf(qv) >= 0 || p.company.toLowerCase().indexOf(qv) >= 0)
      );
      list.innerHTML = "";
      shown = 0;
      renderMore();
      if (!filtered.length) shownEl.textContent = "没有匹配的试卷";
    };
    let timer = null;
    $("#papersQ").addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(apply, 180); });
    companySel.addEventListener("change", apply);
    yearSel.addEventListener("change", apply);
    moreBtn.addEventListener("click", renderMore);
    apply();
  }

  let examPromise = null;
  function openExamPage() {
    const main = $("#content");
    main.classList.remove("has-rail", "edit-mode");
    document.body.classList.remove("edit-mode", "no-outline");
    document.body.classList.add("hide-tree");
    state.slug = null;
    state.anchor = null;
    document.title = "在线考试 · 后端知识库";
    const outline = $("#outline");
    if (outline) outline.style.display = "none";
    document.body.classList.add("wide-mode");
    renderTree();
    renderOutline([]);
    if (window.KBExam) { window.KBExam.open(main); return; }
    main.innerHTML = '<div class="loading"><span class="spinner"></span>正在加载考试系统…</div>';
    if (!examPromise) {
      examPromise = loadScript("assets/exam.js?v=19")
        .then(() => {
          if (!window.KBExam) throw new Error("考试脚本未就绪");
          return window.KBExam;
        })
        .catch((e) => { examPromise = null; throw e; });
    }
    examPromise.then((m) => m.open(main)).catch((e) => {
      main.innerHTML = '<div class="home"><div class="home-hero"><h1 class="home-title">考试系统加载失败</h1><p class="home-sub">' + esc(e.message || "") + "</p></div></div>";
    });
  }

  function showProject(pid) {
    document.body.classList.remove("edit-mode", "wide-mode", "hide-tree");
    document.body.classList.add("no-outline");
    const c = $("#content"); if (c) c.classList.remove("has-rail");
    const s = state.site;
    const proj = s.projects.find((p) => p.id === pid);
    if (!proj) { showHome(); return; }
    state.slug = null;
    state.anchor = null;
    document.title = proj.name + " · 后端知识库";
    const groups = s.groups.filter((g) => g.project === pid);
    const docs = groups.flatMap((g) => g.docs);
    const done = docs.filter((slug) => isDone(slug)).length;
    const outlinePane = $("#outline");
    if (outlinePane) outlinePane.style.display = "none";

    let html = '<div class="home">' +
      '<section class="home-hero">' +
        '<span class="home-eyebrow">专栏导航</span>' +
        '<h1 class="home-title">' + esc(proj.name) + "</h1>" +
        '<p class="home-sub">' + esc(proj.subtitle || "") + "</p>" +
        '<div class="home-chips" style="margin-top:18px">' +
          (docs[0] ? '<a class="btn primary" href="#/doc/' + encodeURIComponent(docs[0]) + '">开始阅读</a>' : "") +
        "</div>" +
      "</section>" +
      '<div class="home-stats">' +
        '<div class="home-stat"><b>' + groups.length + "</b><span>个分区</span></div>" +
        '<div class="home-stat"><b>' + docs.length + "</b><span>篇文档</span></div>" +
        '<div class="home-stat"><b>' + done + "</b><span>已读完</span></div>" +
        '<div class="home-stat"><b>' + Math.max(0, docs.length - done) + "</b><span>待阅读</span></div>" +
      "</div>";

    for (const g of groups) {
      html += '<section class="home-block"><div class="home-block-head"><h2>' + esc(g.title) + "</h2><p>" + g.docs.length + " 篇</p></div>";
      const subBlock = (sub) => {
        if (!sub.docs || !sub.docs.length) return "";
        return '<div class="proj-sub">' + (sub.title ? '<div class="proj-sub-title">' + esc(sub.title) + "</div>" : "") + '<div class="home-links">' +
          sub.docs.map((slug) => {
            const m = state.docsMeta[slug];
            if (!m) return "";
            return '<a class="home-link" href="#/doc/' + encodeURIComponent(slug) + '">' +
              '<span class="home-link-title">' + esc(m.title) + "</span>" +
              '<span class="hl-meta">' + (isDone(slug) ? "已读完" : "") + "</span></a>";
          }).join("") + "</div></div>";
      };
      const folderBlock = (item) => {
        if (!item.folder) return subBlock(item);
        let out = '<div class="proj-folder"><div class="proj-folder-title">' + esc(item.title) + "</div>";
        for (const child of item.children || []) out += folderBlock(child);
        out += subBlock({ title: "", docs: item.docs || [] });
        return out + "</div>";
      };
      for (const item of treeFolders(g.subgroups)) html += folderBlock(item);
      html += "</section>";
    }
    html += "</div>";
    $("#content").innerHTML = html;
    renderOutline([]);
    $("#main").scrollTop = 0;
    updateProgressBar(0);
    renderTopTabs();
    renderTree();
    document.dispatchEvent(new CustomEvent("kb:doc", { detail: { slug: null } }));
  }

  function timeAgo(ts) {
    const diff = Date.now() - ts;
    const min = Math.floor(diff / 60000);
    if (min < 1) return "刚刚";
    if (min < 60) return min + " 分钟前";
    const h = Math.floor(min / 60);
    if (h < 24) return h + " 小时前";
    const d = Math.floor(h / 24);
    if (d < 30) return d + " 天前";
    const dt = new Date(ts);
    return (dt.getMonth() + 1) + "/" + dt.getDate();
  }

  /* ---------------- 文档页 ---------------- */
  function localEdit(slug) {
    try { return localStorage.getItem(EDIT_PREFIX + slug); } catch (e) { return null; }
  }
  function setLocalEdit(slug, text) {
    try { localStorage.setItem(EDIT_PREFIX + slug, text); } catch (e) { /* 忽略 */ }
  }
  function clearLocalEdit(slug) {
    try { localStorage.removeItem(EDIT_PREFIX + slug); } catch (e) { /* 忽略 */ }
    try { localStorage.removeItem(PREF + "docdraft:" + slug); } catch (e) { /* 忽略 */ }
  }

  const DOC_DRAFT_PREFIX = PREF + "docdraft:";
  function localDocDraft(slug) {
    try {
      const raw = localStorage.getItem(DOC_DRAFT_PREFIX + slug);
      if (!raw) return null;
      const v = JSON.parse(raw);
      if (v && v.doc) return v.doc;
      return v && v.type === "doc" ? v : null;
    } catch (e) { return null; }
  }
  function localDocDraftTs(slug) {
    try {
      const v = JSON.parse(localStorage.getItem(DOC_DRAFT_PREFIX + slug) || "null");
      return v && v.ts ? v.ts : 0;
    } catch (e) { return 0; }
  }
  function setLocalDocDraft(slug, doc) {
    try { localStorage.setItem(DOC_DRAFT_PREFIX + slug, JSON.stringify({ ts: Date.now(), doc })); } catch (e) { /* 忽略 */ }
  }

  function publishKeyValue() { return getPref("publishKey", ""); }

  async function cloudDraftGet(slug) {
    if (state.mode !== "api") return null;
    const base = apiBase();
    const key = base ? publishKeyValue() : "";
    if (base && !key) return null;
    try {
      const res = await fetch(base + "/api/draft/" + encodeURIComponent(slug), {
        headers: key ? { "X-Publish-Key": key } : {},
      });
      if (!res.ok) return null;
      return await res.json();
    } catch (e) { return null; }
  }

  async function cloudDraftSave(slug, body, doc) {
    if (state.mode !== "api") return false;
    const base = apiBase();
    const key = base ? publishKeyValue() : "";
    if (base && !key) return false;
    try {
      const res = await fetch(base + "/api/draft/" + encodeURIComponent(slug), {
        method: "POST",
        headers: Object.assign({ "Content-Type": "application/json" }, key ? { "X-Publish-Key": key } : {}),
        body: JSON.stringify({ body, doc }),
      });
      return res.ok;
    } catch (e) { return false; }
  }

  async function cloudDraftDelete(slug) {
    if (state.mode !== "api") return;
    const base = apiBase();
    const key = base ? publishKeyValue() : "";
    if (base && !key) return;
    try {
      await fetch(base + "/api/draft/" + encodeURIComponent(slug), {
        method: "DELETE",
        headers: key ? { "X-Publish-Key": key } : {},
      });
    } catch (e) { /* 忽略 */ }
  }

  async function uploadImageFile(file) {
    if (!file || !/^image\//.test(file.type)) throw new Error("不是图片文件");
    if (file.size > 3 * 1024 * 1024) throw new Error("图片超过 3MB，请压缩后再插入");
    if (state.mode !== "api") throw new Error("静态模式下不能上传图片");
    const base = apiBase();
    let key = base ? publishKeyValue() : "";
    if (base && !key) {
      const inputKey = await KBDialog.prompt("上传图片需要发布密钥（只需一次）");
      key = (inputKey || "").trim();
      if (inputKey === null || !key) throw new Error("已取消上传");
      setPref("publishKey", key);
    }
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || "").split(",")[1] || "");
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    const res = await fetch(base + "/api/upload", {
      method: "POST",
      headers: Object.assign({ "Content-Type": "application/json" }, key ? { "X-Publish-Key": key } : {}),
      body: JSON.stringify({ mime: file.type, data }),
    });
    if (res.status === 401) {
      try { localStorage.removeItem(PREF + "publishKey"); } catch (e) { /* 忽略 */ }
      throw new Error("发布密钥不正确");
    }
    if (!res.ok) throw new Error("上传失败（HTTP " + res.status + "）");
    const out = await res.json();
    return (base || "") + out.url;
  }

  let editorLoading = null;
  function loadEditor() {
    if (window.KBEditor) return Promise.resolve(window.KBEditor);
    if (!editorLoading) {
      editorLoading = loadScript("assets/kb-editor.js?v=34").then(() => {
        if (!window.KBEditor) throw new Error("编辑器脚本未就绪");
        return window.KBEditor;
      }).catch((e) => { editorLoading = null; throw e; });
    }
    return editorLoading;
  }

  function htmlToText(html) {
    const box = document.createElement("div");
    box.innerHTML = String(html || "");
    box.querySelectorAll("script,style").forEach((n) => n.remove());
    return (box.textContent || "").replace(/\s+/g, " ").trim();
  }

  // HTML 文档的摘要：只看正文主体，跳过浮层、工具条和样式，避免摘要从面试题表格开始
  function htmlSummaryText(html) {
    try {
      const parsed = new DOMParser().parseFromString(String(html || ""), "text/html");
      const main = parsed.querySelector("main, article") || parsed.body;
      if (!main) return "";
      main.querySelectorAll("script,style,svg,.panel,.doc-tools,.kb-hero-eyebrow,nav").forEach((n) => n.remove());
      const text = (main.textContent || "").replace(/\s+/g, " ").trim();
      return text.length > 180 ? text.slice(0, 180) + "…" : text;
    } catch (e) {
      return htmlToText(html).slice(0, 180);
    }
  }

  function summaryOf(body, title) {
    // 取正文里第一段有效文字；开头的引用块通常在正文里已经展示，跳过避免重复
    const lines = String(body).split(/\r?\n/);
    const chunks = [];
    let inFence = false;
    let inHtml = false;
    for (const line of lines) {
      if (/^<!--\s*kb:html\s*-->\s*$/.test(line)) { inHtml = true; continue; }
      if (/^<!--\s*\/kb:html\s*-->\s*$/.test(line)) { inHtml = false; continue; }
      if (inHtml) continue;
      if (/^```/.test(line)) { inFence = !inFence; continue; }
      if (inFence) continue;
      if (/^\s*<!--/.test(line)) continue;
      if (/^#{1,6}\s/.test(line)) continue;
      if (/^\s*>/.test(line)) continue;
      if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) continue;
      if (/^\s*\|/.test(line)) continue;
      if (!line.trim()) continue;
      if (/^\s*([-*]|\d+\.)\s+/.test(line)) continue;
      const t = stripMd(line);
      if (t) chunks.push(t);
      if (chunks.join("").length > 170) break;
    }
    let text = chunks.join(" ").replace(/\s+/g, " ").trim();
    if (!text) {
      const m = String(body).match(/^>\s*(.+)$/m);
      if (m) text = stripMd(m[1]);
    }
    if (!text) text = (title || "") + " 文档。";
    return text.length > 180 ? text.slice(0, 180) + "…" : text;
  }

  function fitHtmlFrame(frame) {
    if (frame && frame.classList.contains("doc-html-scroll")) return;
    try {
      const d = frame.contentDocument;
      if (!d) return;
      const h = Math.max(d.body ? d.body.scrollHeight : 0, d.documentElement ? d.documentElement.scrollHeight : 0, 360);
      frame.style.height = h + "px";
    } catch (e) { /* 跨域/未加载完成时忽略 */ }
  }

  function scrollToHtmlHead(frame, id) {
    try {
      const d = frame.contentDocument;
      const inner = d && d.getElementById(id);
      const area = $("#main");
      if (!inner || !area) return;
      if (frame.__kbScroll) {
        inner.scrollIntoView({ block: "start", behavior: "smooth" });
        return;
      }
      const fr = frame.getBoundingClientRect();
      const ar = area.getBoundingClientRect();
      const ir = inner.getBoundingClientRect();
      const top = fr.top - ar.top + area.scrollTop + ir.top - 16;
      area.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    } catch (e) { /* 忽略 */ }
  }

  // HTML 富文档里的 Mermaid：源码放在 <pre class="mermaid"> 中，
  // 由宿主页面渲染成 SVG 再塞回 iframe（沙箱内不执行脚本）。
  async function renderHtmlMermaid(frame) {
    let d;
    try { d = frame.contentDocument; } catch (e) { return; }
    if (!d) return;
    const nodes = Array.from(d.querySelectorAll("pre.mermaid, .mermaid-src"));
    if (!nodes.length) return;
    let lib;
    try { lib = await ensureMermaid(); } catch (e) { return; }
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      const code = el.textContent || "";
      if (!code.trim()) continue;
      const holder = d.createElement("div");
      holder.className = "mmd";
      try {
        const id = "hmmd-" + Date.now() + "-" + i + "-" + Math.random().toString(36).slice(2, 6);
        const res = await lib.render(id, code);
        holder.innerHTML = res.svg;
      } catch (e) {
        holder.className = "mmd mmd-error";
        holder.textContent = "图形渲染失败：" + code.slice(0, 80);
      }
      el.replaceWith(holder);
    }
  }

  // 把 HTML 富文档直接嵌入正文（Shadow DOM 隔离样式），不套 iframe。
  function cleanDocHtml(html) {
    return String(html)
      .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
      .replace(/<iframe\b[\s\S]*?<\/iframe\s*>/gi, "")
      .replace(/<object\b[\s\S]*?<\/object\s*>/gi, "")
      .replace(/<embed\b[^>]*>/gi, "")
      .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
      .replace(/(href|src)\s*=\s*("|')\s*javascript:[^"']*\2/gi, '$1="#"');
  }

  // 文档自带样式放进 shadow root 后，:root / html / body 要映射到 :host
  function scopeDocCss(css) {
    return String(css)
      .replace(/@import[^;]+;/gi, "")
      .replace(/:root/gi, ":host")
      .replace(/html\[data-theme=["']dark["']\]/gi, ':host([data-theme="dark"])')
      .replace(/html\[data-theme=["']light["']\]/gi, ':host([data-theme="light"])')
      .replace(/(^|[},]\s*)html\b(?=\s*[{,])/g, "$1:host")
      .replace(/(^|[},]\s*)body\b(?=\s*[{,])/g, "$1:host");
  }

  async function renderShadowMermaid(root) {
    const nodes = Array.from(root.querySelectorAll("pre.mermaid"));
    if (!nodes.length) return;
    let lib;
    try { lib = await ensureMermaid(); } catch (e) { return; }
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      const code = el.textContent || "";
      if (!code.trim()) continue;
      const holder = document.createElement("div");
      holder.className = "mmd";
      try {
        const id = "smmd-" + Date.now() + "-" + i + "-" + Math.random().toString(36).slice(2, 6);
        const res = await lib.render(id, code);
        holder.innerHTML = res.svg;
      } catch (e) {
        holder.className = "mmd mmd-error";
        holder.textContent = "图形渲染失败：" + code.slice(0, 80);
      }
      el.replaceWith(holder);
    }
  }

  function shadowGet(root, id) {
    if (!root) return null;
    if (root.getElementById) {
      const el = root.getElementById(id);
      if (el) return el;
    }
    try { return root.querySelector("#" + CSS.escape(id)); } catch (e) { return null; }
  }

  // 标题可能在主文档，也可能在内嵌 HTML 文档的 shadow root 里
  function docEl(id) {
    const el = document.getElementById(id);
    if (el) return el;
    const host = $("#docHtmlHost");
    if (host && host.shadowRoot) return shadowGet(host.shadowRoot, id);
    return null;
  }

  function mountHtmlDoc(host, body, anchor) {
    try {
      const parsed = new DOMParser().parseFromString(body, "text/html");
      const css = Array.from(parsed.querySelectorAll("style")).map((s) => s.textContent || "").join("\n");
      let content = parsed.body ? parsed.body.innerHTML : body;
      content = cleanDocHtml(content);
      const root = host.shadowRoot || host.attachShadow({ mode: "open" });
      root.innerHTML = "<style>" + scopeDocCss(css) + "</style>" + content;
      host.setAttribute("data-theme", document.documentElement.getAttribute("data-theme") || "light");
      const heads = Array.from(root.querySelectorAll("h2,h3")).map((el, i) => {
        if (!el.id) el.id = "sec-" + (i + 1);
        return { level: Number(el.tagName.slice(1)), text: (el.textContent || "").trim(), id: el.id };
      }).filter((h) => h.text);
      renderOutline(heads);
      renderShadowMermaid(root);
      if (anchor) {
        const el = shadowGet(root, anchor);
        if (el) requestAnimationFrame(() => el.scrollIntoView({ block: "start", behavior: "smooth" }));
      }
    } catch (e) {
      host.textContent = "HTML 文档渲染失败：" + (e && e.message ? e.message : "");
    }
  }

  // 打开 HTML 文档里的浮层（阅读导览 / 面试索引）
  function openHtmlPanel(id) {
    const frame = $("#docHtmlFrame");
    const host = $("#docHtmlHost");
    const root = frame && frame.contentDocument ? frame.contentDocument : host && host.shadowRoot;
    const input = shadowGet(root, id);
    if (!input) return;
    if (frame && frame.contentDocument) frame.scrollIntoView({ block: "start", behavior: "smooth" });
    setTimeout(() => { input.checked = true; }, frame ? 240 : 0);
  }

  function setupHtmlFrame(frame, anchor) {
    try {
      const d = frame.contentDocument;
      if (!d) return;
      const scrollDoc = d.documentElement.hasAttribute("data-kb-scroll") ||
        (d.body && d.body.hasAttribute("data-kb-scroll"));
      frame.__kbScroll = !!scrollDoc;
      frame.classList.toggle("doc-html-scroll", !!scrollDoc);
      try {
        d.documentElement.setAttribute("data-theme", document.documentElement.getAttribute("data-theme") || "light");
      } catch (e) { /* 忽略 */ }
      const heads = Array.from(d.querySelectorAll("h2,h3")).map((el, i) => {
        if (!el.id) el.id = "sec-" + (i + 1);
        return { level: Number(el.tagName.slice(1)), text: (el.textContent || "").trim(), id: el.id };
      }).filter((h) => h.text);
      renderOutline(heads);
      renderHtmlMermaid(frame).then(() => { if (!scrollDoc) fitHtmlFrame(frame); });
      fitHtmlFrame(frame);
      setTimeout(() => fitHtmlFrame(frame), 300);
      setTimeout(() => fitHtmlFrame(frame), 1200);
      window.addEventListener("resize", () => fitHtmlFrame(frame));
      if (anchor) {
        const el = d.getElementById(anchor);
        if (el) scrollToHtmlHead(frame, anchor);
      }
    } catch (e) { /* 忽略 */ }
  }

  async function openDoc(slug, anchor) {
    if (!state.docsMeta[slug]) { showNotFound(slug); return; }
    const contentRoot = $("#content"); if (contentRoot) contentRoot.classList.remove("edit-mode");
    document.body.classList.remove("edit-mode", "wide-mode", "hide-tree", "no-outline");
    const backTo = state.navBackTo || null;
    state.navBackTo = null;
    const prevSlug = state.slug;
    if (prevSlug && prevSlug !== slug && backTo !== slug) {
      const pm = state.docsMeta[prevSlug];
      pushNavDoc({ slug: prevSlug, anchor: state.anchor || null, title: (pm && pm.title) || prevSlug });
    }
    state.slug = slug;
    state.anchor = anchor || null;
    const meta = state.docsMeta[slug];
    const doc = await getDoc(slug);
    if (!doc) { showNotFound(slug); return; }
    state.currentDoc = doc;

    document.title = meta.title + " · 后端知识库";
    const outlinePane = $("#outline");
    if (outlinePane) outlinePane.style.display = "";
    const main = $("#content");
    const body = localEdit(slug) || doc.body || "";
    const isHtmlDoc = meta.format === "html" || doc.format === "html" || /^\s*(?:<!DOCTYPE|<html[\s>])/i.test(body);
    // 正文开头的 H1 与页面标题重复，渲染时去掉
    const bodyMd = body.replace(/^\uFEFF?#\s+[^\n]*\n+/, "");
    let rendered;
    if (isHtmlDoc) {
      rendered = {
        html: '<div class="doc-html-wrap"><div id="docHtmlHost" class="doc-html-host"></div></div>',
        headings: [],
        mermaid: [],
      };
    } else {
      try {
        rendered = window.KBMarkdown.render(bodyMd, { slug });
      } catch (e) {
        rendered = { html: "<pre><code>" + esc(body) + "</code></pre>", headings: [], mermaid: [] };
      }
    }

    const edited = !!localEdit(slug);
    const emoji = PROJECT_EMOJI[meta.project] || "📄";
    const group = state.site.groups.find((g) => g.id === (meta.project + "--" + meta.section));
    const breadcrumb = '<div class="doc-breadcrumb">' +
      '<a href="#/">首页</a><span class="sep">/</span>' +
      (group ? '<a href="#/p/' + encodeURIComponent(meta.project) + '">' + esc(meta.projectName || "") + "</a><span class=\"sep\">/</span>" : "") +
      (group ? "<span>" + esc(group.title) + "</span><span class=\"sep\">/</span>" : "") +
      '<span class="crumb-cur">' + esc(meta.title) + "</span></div>";

    const ICON = {
      map: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="9.5" width="6" height="5" rx="1.2"/><rect x="15" y="2.5" width="6" height="5" rx="1.2"/><rect x="15" y="9.5" width="6" height="5" rx="1.2"/><rect x="15" y="16.5" width="6" height="5" rx="1.2"/><path d="M9 12h3M12 5v14M12 5h3M12 19h3"/></svg>',
      cmt: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9.9 9.9 0 0 1-4-.9L3 20l1.2-4.2A8.3 8.3 0 0 1 3 11.5a8.4 8.4 0 0 1 9-8.4 8.4 8.4 0 0 1 9 8.4z"/></svg>',
      note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3h11l3 3v15H5z"/><path d="M15 3v4h4"/><path d="M8 11h7M8 15h5"/></svg>',
      edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
      exp: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>',
      share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="2.6"/><circle cx="6" cy="12" r="2.6"/><circle cx="18" cy="19" r="2.6"/><path d="m8.3 10.7 7.4-4.4M8.3 13.3l7.4 4.4"/></svg>',
      reset: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/></svg>',
      back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><path d="m11 18-6-6 6-6"/></svg>',
    };
    const railBtn = (act, icon, label, extra) =>
      '<button class="rail-btn" type="button" data-act="' + act + '" title="' + label + '" aria-label="' + label + '">' +
        ICON[icon] + '<span class="rail-label">' + label + "</span>" + (extra || "") +
      "</button>";
    const prevDoc = navPrevDoc();
    const htmlPanels = isHtmlDoc
      ? (/(?:id=["']kb-panel-guide["'])/.test(body) ? railBtn("guide", "map", "阅读导览") : "") +
        (/(?:id=["']kb-panel-index["'])/.test(body) ? railBtn("idx", "note", "面试索引") : "")
      : "";
    const tools = '<aside class="doc-rail" id="docRail" aria-label="文档操作">' +
      (prevDoc ? railBtn("back", "back", "返回上一篇") : "") +
      (!isHtmlDoc ? railBtn("map", "map", "导图") : "") +
      (!isHtmlDoc ? railBtn("cmt", "cmt", "评论", '<span id="docCmtBadge" class="cmt-badge" hidden></span>') : "") +
      htmlPanels +
      railBtn("note", "note", "笔记") +
      railBtn("edit", "edit", "编辑") +
      railBtn("export", "exp", "导出") +
      railBtn("share", "share", "分享") +
      (edited ? railBtn("reset", "reset", "还原") : "") +
      "</aside>";

    const backChip = prevDoc
      ? '<button class="doc-back" type="button" title="返回上一篇"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><path d="m11 18-6-6 6-6"/></svg><span>返回：' + esc(shortTitle(prevDoc.title)) + "</span></button>"
      : "";
    main.innerHTML = '<div class="doc-head">' + backChip + breadcrumb +
      '<div class="doc-title-row"><span class="doc-emoji">' + emoji + "</span>" +
        '<h1 class="doc-title">' + esc(meta.title) + "</h1></div>" +
      '<div class="doc-meta">' +
        "<span><b>" + (meta.chars || body.length).toLocaleString() + "</b> 字</span>" +
        "<span>约 <b>" + (meta.readMinutes || 3) + "</b> 分钟</span>" +
        (meta.mermaid ? "<span><b>" + meta.mermaid + "</b> 张图</span>" : "") +
        (meta.codeBlocks ? "<span><b>" + meta.codeBlocks + "</b> 段代码</span>" : "") +
        (isHtmlDoc ? '<span class="chip acc">HTML 富文档</span>' : "") +
        (edited ? '<span class="chip acc">本地修改</span>' : "") +
        (doc.publishedAt ? '<span class="chip pub">已发布</span>' : "") +
      "</div></div>" + tools +
      '<div class="doc-summary"><span class="ds-label">内容摘要</span>' + esc(isHtmlDoc ? htmlSummaryText(body) : summaryOf(body, meta.title)) + "</div>" +
      '<div class="doc-body">' + rendered.html + "</div>" +
      pagerHTML(slug);

    main.classList.add("has-rail");
    if (isHtmlDoc) {
      const host = main.querySelector("#docHtmlHost");
      if (host) mountHtmlDoc(host, body, anchor);
    }
    const backBtn = main.querySelector(".doc-back");
    if (backBtn) backBtn.addEventListener("click", goBackDoc);
    if (!isHtmlDoc && window.KBTerms) window.KBTerms.apply(main, slug);
    if (!isHtmlDoc && window.KBHighlight) window.KBHighlight.restore(slug, main);
    bindDocActions(slug, body, edited);
    if (!isHtmlDoc) renderOutline(rendered.headings);
    if (rendered.mermaid && rendered.mermaid.length) {
      renderMermaid(rendered.mermaid);
    }
    dispatchDoc(slug);
    if (state.mode === "api" && !isHtmlDoc) loadCmtBadge(slug);

    // 恢复阅读位置：先同步落位，下一帧再对一次（图渲染后高度会变）
    const area = $("#main");
    if (anchor && !isHtmlDoc) {
      const el = document.getElementById(anchor);
      if (el) {
        hideRestoreChip();
        requestAnimationFrame(() => scrollToEl(el));
      } else {
        area.scrollTop = 0;
      }
    } else {
      const saved = state.progress[slug];
      const top = saved && saved.top > 40 ? saved.top : 0;
      if (top > 0) {
        restoreScroll(top);
        requestAnimationFrame(() => restoreScroll(top, true));
      } else {
        area.scrollTop = 0;
        hideRestoreChip();
      }
    }
    updateProgressBar(0);
    onScroll();
  }

  function pagerHTML(slug) {
    const order = linearOrder();
    const i = order.indexOf(slug);
    const prev = i > 0 ? order[i - 1] : null;
    const next = i >= 0 && i < order.length - 1 ? order[i + 1] : null;
    if (!prev && !next) return "";
    let html = '<nav class="doc-pager">';
    html += prev
      ? '<a class="pager-card prev" href="#/doc/' + encodeURIComponent(prev) + '"><span class="dir">← 上一篇</span><span class="to">' + esc(state.docsMeta[prev].title) + "</span></a>"
      : "<span></span>";
    html += next
      ? '<a class="pager-card next" href="#/doc/' + encodeURIComponent(next) + '"><span class="dir">下一篇 →</span><span class="to">' + esc(state.docsMeta[next].title) + "</span></a>"
      : "";
    html += "</nav>";
    return html;
  }

  function positionDocRail() {
    const rail = $("#docRail");
    const main = $("#main");
    if (!rail || !main) return;
    const r = main.getBoundingClientRect();
    rail.style.right = Math.max(10, Math.round(window.innerWidth - r.right + 14)) + "px";
    rail.style.top = Math.max(72, Math.round(window.innerHeight * 0.32)) + "px";
  }

  function bindDocActions(slug, body, edited) {
    const head = $("#docRail");
    if (!head) return;
    positionDocRail();
    head.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-act]");
      if (!btn) return;
      const act = btn.getAttribute("data-act");
      if (act === "back") {
        goBackDoc();
      } else if (act === "map") {
        if (window.KBMap) window.KBMap.open("doc", btn);
      } else if (act === "guide") {
        openHtmlPanel("kb-panel-guide");
      } else if (act === "idx") {
        openHtmlPanel("kb-panel-index");
      } else if (act === "export") {
        if (window.KBExport) window.KBExport.openSingleMenu(btn, slug, true);
        else downloadText(slug + ".md", localEdit(slug) || body);
      } else if (act === "cmt") {
        if (window.KBComments) window.KBComments.open();
      } else if (act === "note") {
        if (window.KBNotes) window.KBNotes.toggle(slug);
      } else if (act === "edit") {
        enterEdit(slug, body);
      } else if (act === "reset") {
        clearLocalEdit(slug);
        toast("已还原为源文档");
        openDoc(slug);
      } else if (act === "share") {
        if (window.KBExport) window.KBExport.openSingleMenu(btn, slug);
        else downloadText(slug + ".md", localEdit(slug) || body);
      }
    });
  }

  const EDIT_TOOLS = [
    ["bold", "B", "加粗"],
    ["italic", "I", "斜体"],
    ["strike", "S", "删除线"],
    ["h2", "H2", "小节标题"],
    ["list", "•", "列表"],
    ["quote", "❝", "引用"],
    ["inline", "</>", "行内代码"],
    ["code", "```", "代码块"],
    ["link", "↗", "链接"],
    ["image", "▣", "图片"],
    ["table", "▦", "表格"],
    ["hr", "—", "分割线"],
  ];

  function editInsert(ta, kind) {
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const val = ta.value;
    const sel = val.slice(start, end);
    const wrap = (l, r) => l + (sel || "文字") + r;
    let out = "";
    let caretStart = null;
    switch (kind) {
      case "bold": out = wrap("**", "**"); break;
      case "italic": out = wrap("*", "*"); break;
      case "strike": out = wrap("~~", "~~"); break;
      case "inline": out = wrap("`", "`"); break;
      case "h2": out = "## " + (sel || "小节标题"); break;
      case "list": out = (sel || "条目").split("\n").map((l) => "- " + l).join("\n"); break;
      case "quote": out = (sel || "引用").split("\n").map((l) => "> " + l).join("\n"); break;
      case "link": out = "[" + (sel || "链接文字") + "](https://)"; caretStart = start + 2 + (sel || "链接文字").length; break;
      case "image": out = "![" + (sel || "图片说明") + "](https://)"; caretStart = start + 3 + (sel || "图片说明").length; break;
      case "code": out = "```\n" + (sel || "code") + "\n```"; caretStart = start + 4; break;
      case "table": out = "| 列 1 | 列 2 |\n| --- | --- |\n| 内容 | 内容 |"; caretStart = start + 2; break;
      case "hr": out = "\n---\n"; caretStart = start + out.length; break;
      default: return;
    }
    ta.value = val.slice(0, start) + out + val.slice(end);
    const pos = caretStart == null ? start + out.length : caretStart;
    ta.focus();
    ta.setSelectionRange(pos, pos);
    ta.dispatchEvent(new Event("input"));
  }

  async function publishDocBody(slug, body, doc) {
    if (state.mode !== "api") throw new Error("当前是静态模式，无法发布；请使用线上站点或本地后端");
    const base = apiBase();
    let key = "";
    if (base) {
      key = getPref("publishKey", "");
      if (!key) {
        const inputKey = await KBDialog.prompt("请输入发布密钥（只需输入一次，保存在本浏览器）");
        key = (inputKey || "").trim();
        if (inputKey === null || !key) throw new Error("已取消发布");
        setPref("publishKey", key);
      }
    }
    const res = await fetch(base + "/api/publish/" + encodeURIComponent(slug), {
      method: "POST",
      headers: Object.assign({ "Content-Type": "application/json" }, key ? { "X-Publish-Key": key } : {}),
      body: JSON.stringify({ body, doc: doc || null }),
    });
    if (res.status === 401) {
      try { localStorage.removeItem(PREF + "publishKey"); } catch (e) { /* 忽略 */ }
      throw new Error("发布密钥不正确，请重新发布并输入");
    }
    if (!res.ok) throw new Error("发布失败（HTTP " + res.status + "）");
  }

  async function unpublishDocBody(slug) {
    if (state.mode !== "api") throw new Error("当前是静态模式");
    const base = apiBase();
    let key = "";
    if (base) {
      key = getPref("publishKey", "");
      if (!key) throw new Error("需要发布密钥");
    }
    const res = await fetch(base + "/api/publish/" + encodeURIComponent(slug), {
      method: "DELETE",
      headers: key ? { "X-Publish-Key": key } : {},
    });
    if (res.status === 401) {
      try { localStorage.removeItem(PREF + "publishKey"); } catch (e) { /* 忽略 */ }
      throw new Error("发布密钥不正确");
    }
    if (!res.ok) throw new Error("撤销失败（HTTP " + res.status + "）");
  }

  async function enterHtmlEdit(slug, body) {
    const main = $("#content");
    main.classList.remove("has-rail");
    main.classList.add("edit-mode");
    document.body.classList.add("edit-mode");
    const outlinePane = $("#outline");
    if (outlinePane) outlinePane.style.display = "none";
    const meta = state.docsMeta[slug];
    const published = !!(state.currentDoc && state.currentDoc.publishedAt);
    const source = localEdit(slug) || body || "";
    main.innerHTML =
      '<div class="ed-head">' +
        '<div class="ed-title"><span class="ed-badge">编辑 HTML</span>' + esc(meta.title) + "</div>" +
        '<div class="ed-acts">' +
          '<span class="ed-hint" id="edHint">左侧改 HTML，右侧实时预览</span>' +
          '<button class="btn ghost sm" type="button" id="edCancel">取消</button>' +
          (published ? '<button class="btn ghost sm" type="button" id="edUnpublish">撤销发布</button>' : "") +
          '<button class="btn ghost sm" type="button" id="edSave">保存草稿</button>' +
          '<button class="btn primary sm" type="button" id="edPublish">发布</button>' +
        "</div>" +
      "</div>" +
      '<div class="html-editor-shell">' +
        '<div class="html-editor-pane"><div class="html-editor-bar">HTML 源码</div>' +
          '<textarea id="htmlSource" class="html-editor-source" spellcheck="false"></textarea></div>' +
        '<div class="html-editor-pane"><div class="html-editor-bar">实时预览</div>' +
          '<iframe id="htmlPreview" class="html-editor-preview" sandbox="allow-same-origin allow-popups allow-top-navigation-by-user-activation"></iframe></div>' +
      "</div>";
    renderOutline([]);
    const ta = $("#htmlSource");
    const frame = $("#htmlPreview");
    ta.value = source;
    let previewTimer = null;
    const updatePreview = () => {
      if (!frame) return;
      frame.srcdoc = ta.value;
      frame.onload = () => { renderHtmlMermaid(frame).then(() => fitHtmlFrame(frame)); };
    };
    updatePreview();
    ta.addEventListener("input", () => {
      clearTimeout(previewTimer);
      previewTimer = setTimeout(updatePreview, 350);
      setLocalEdit(slug, ta.value);
      const hint = $("#edHint");
      if (hint) hint.textContent = "本机草稿已保存 · " + new Date().toLocaleTimeString();
    });
    ta.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === "s") {
        e.preventDefault();
        saveHtmlDraft();
      }
    });
    async function saveHtmlDraft() {
      setLocalEdit(slug, ta.value);
      const hint = $("#edHint");
      if (hint) hint.textContent = "草稿已保存到本机 · " + new Date().toLocaleTimeString();
      const base = apiBase();
      if (!base) return;
      let key = publishKeyValue();
      if (!key) {
        const inputKey = await KBDialog.prompt("云端草稿需要发布密钥（只需一次）");
        key = (inputKey || "").trim();
        if (!key) return;
        setPref("publishKey", key);
      }
      const ok = await cloudDraftSave(slug, ta.value, null);
      if (hint) hint.textContent = ok ? "草稿已同步到云端 · " + new Date().toLocaleTimeString() : "云端同步失败，草稿保存在本机";
    }
    $("#edCancel").addEventListener("click", () => openDoc(slug));
    $("#edSave").addEventListener("click", saveHtmlDraft);
    const unpub = $("#edUnpublish");
    if (unpub) unpub.addEventListener("click", async () => {
      if (!(await KBDialog.confirm("撤销发布后，线上将恢复为源文档版本。确定继续吗？"))) return;
      try {
        await unpublishDocBody(slug);
        clearLocalEdit(slug);
        cloudDraftDelete(slug);
        toast("已撤销发布");
        openDoc(slug);
      } catch (e) { toast(e.message || "撤销失败"); }
    });
    $("#edPublish").addEventListener("click", async () => {
      const btn = $("#edPublish");
      btn.disabled = true;
      btn.textContent = "发布中…";
      try {
        await publishDocBody(slug, ta.value, null);
        clearLocalEdit(slug);
        cloudDraftDelete(slug);
        toast("已发布");
        openDoc(slug);
      } catch (e) {
        toast(e.message || "发布失败");
        btn.disabled = false;
        btn.textContent = "发布";
      }
    });
  }

  async function enterEdit(slug, body) {
    const editMeta = state.docsMeta[slug];
    if (editMeta && editMeta.format === "html") { enterHtmlEdit(slug, body); return; }
    const main = $("#content");
    main.classList.remove("has-rail");
    main.classList.add("edit-mode");
    document.body.classList.add("edit-mode");
    const outlinePane = $("#outline");
    if (outlinePane) outlinePane.style.display = "none";
    const meta = state.docsMeta[slug];
    const published = !!(state.currentDoc && state.currentDoc.publishedAt);
    const TOOLS = [
      ["h2", "H2", "二级标题"],
      ["h3", "H3", "三级标题"],
      ["bulletList", "•", "无序列表"],
      ["orderedList", "1.", "有序列表"],
      ["blockquote", "❝", "引用"],
      ["codeBlock", "</>", "代码块"],
      ["callout", "!", "提示块"],
      ["mermaid", "图", "Mermaid 图"],
      ["table", "▦", "表格"],
      ["columns", "⊞", "分栏"],
      ["image", "▣", "图片"],
      ["link", "↗", "链接"],
      ["hr", "—", "分割线"],
      ["undo", "↶", "撤销"],
      ["redo", "↷", "重做"],
    ];
    main.innerHTML =
      '<div class="ed-head">' +
        '<div class="ed-title"><span class="ed-badge">编辑</span>' + esc(meta.title) + "</div>" +
        '<div class="ed-acts">' +
          '<span class="ed-hint" id="edHint">所见即所得 · 改动自动存为本机草稿</span>' +
          '<button class="btn ghost sm" type="button" id="edCancel">取消</button>' +
          (published ? '<button class="btn ghost sm" type="button" id="edUnpublish">撤销发布</button>' : "") +
          '<button class="btn ghost sm" type="button" id="edSave">保存草稿</button>' +
          '<button class="btn primary sm" type="button" id="edPublish">发布</button>' +
        "</div>" +
      "</div>" +
      '<div class="ed-toolbar" id="edToolbar">' +
        TOOLS.map((t) => '<button type="button" data-ed="' + t[0] + '" title="' + t[2] + '">' + esc(t[1]) + "</button>").join("") +
      "</div>" +
      '<div class="ed-canvas" id="edMount"><div class="ed-loading"><span class="spinner"></span>编辑器加载中…</div></div>';
    renderOutline([]);

    const mountEl = $("#edMount");
    try {
      await loadEditor();
    } catch (e) {
      mountEl.innerHTML = '<div class="ed-loading">编辑器加载失败：' + esc(e.message || "") + "</div>";
      return;
    }

    let initialDoc = localDocDraft(slug);
    const localTs = localDocDraftTs(slug);
    const cloud = await cloudDraftGet(slug);
    if (cloud && cloud.doc && (cloud.updatedAt || 0) > localTs) {
      initialDoc = cloud.doc;
      setLocalDocDraft(slug, cloud.doc);
      if (cloud.body) setLocalEdit(slug, cloud.body);
      toast("已载入云端草稿");
    }
    if (!initialDoc && state.currentDoc && state.currentDoc.doc) initialDoc = state.currentDoc.doc;
    if (!initialDoc) initialDoc = window.KBEditor.fromMarkdown(localEdit(slug) || body || "");
    if (initialDoc && initialDoc.content && initialDoc.content[0] &&
        initialDoc.content[0].type === "heading" && initialDoc.content[0].attrs && initialDoc.content[0].attrs.level === 1) {
      initialDoc = Object.assign({}, initialDoc, { content: initialDoc.content.slice(1) });
    }

    let autosaveTimer = null;
    let inst;
    let cloudTimer = null;
    const saveDraft = async (syncCloud, askKey) => {
      if (!inst) return;
      const doc = inst.ensureBlockIds();
      const md = inst.toMarkdown();
      setLocalDocDraft(slug, doc);
      setLocalEdit(slug, md);
      const hint = $("#edHint");
      if (hint) hint.textContent = "草稿已保存到本机 · " + new Date().toLocaleTimeString();
      if (syncCloud) {
        const base = apiBase();
        if (base && askKey && !publishKeyValue()) {
          const k = ((await KBDialog.prompt("云端草稿需要发布密钥（只需一次）")) || "").trim();
          if (k) setPref("publishKey", k);
        }
        clearTimeout(cloudTimer);
        cloudTimer = setTimeout(() => {
          cloudDraftSave(slug, md, doc).then((ok) => {
            const h = $("#edHint");
            if (ok && h) h.textContent = "草稿已同步到云端 · " + new Date().toLocaleTimeString();
          });
        }, 2500);
      }
    };
    const scheduleAutosave = () => {
      clearTimeout(autosaveTimer);
      autosaveTimer = setTimeout(() => saveDraft(true), 1200);
    };

    initialDoc = window.KBEditor.assignBlockIds(initialDoc);
    inst = window.KBEditor.mount({ el: mountEl, doc: initialDoc, onChange: scheduleAutosave, uploadImage: uploadImageFile });
    window.__kbEditor = inst;
    const scrollArea = $("#main");
    if (scrollArea) scrollArea.scrollTop = 0;

    $("#edToolbar").addEventListener("mousedown", (e) => {
      if (e.target.closest("button")) e.preventDefault();
    });
    $("#edToolbar").addEventListener("click", (e) => {
      const b = e.target.closest("[data-ed]");
      if (b) inst.command(b.getAttribute("data-ed"));
    });
    $("#edSave").addEventListener("click", () => {
      saveDraft(true, true);
      toast("草稿已保存");
    });
    $("#edCancel").addEventListener("click", () => {
      clearTimeout(autosaveTimer);
      saveDraft();
      openDoc(slug);
    });
    $("#edPublish").addEventListener("click", async () => {
      const btn = $("#edPublish");
      btn.disabled = true;
      const label = btn.textContent;
      btn.textContent = "发布中…";
      try {
        const doc = inst.ensureBlockIds();
        const md = inst.toMarkdown();
        if (!md.trim()) throw new Error("内容为空，无法发布");
        await publishDocBody(slug, md, doc);
        clearTimeout(autosaveTimer);
        clearTimeout(cloudTimer);
        clearLocalEdit(slug);
        cloudDraftDelete(slug);
        toast("已发布到线上");
        openDoc(slug);
      } catch (e) {
        toast(e.message || "发布失败");
        btn.disabled = false;
        btn.textContent = label;
      }
    });
    const unpub = $("#edUnpublish");
    if (unpub) unpub.addEventListener("click", async () => {
      if (!(await KBDialog.confirm("撤销发布后，线上将恢复为源文档版本。确定继续吗？"))) return;
      try {
        await unpublishDocBody(slug);
        clearLocalEdit(slug);
        cloudDraftDelete(slug);
        toast("已撤销发布");
        openDoc(slug);
      } catch (e) {
        toast(e.message || "撤销失败");
      }
    });
  }

  function downloadText(name, text) {
    try {
      const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name.replace(/[\\/:*?"<>|]/g, "-");
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast("已导出 " + name);
    } catch (e) {
      toast("导出失败");
    }
  }

  function showNotFound(slug) {
    const c = $("#content"); if (c) c.classList.remove("has-rail");
    state.slug = null;
    $("#content").innerHTML = '<div class="home"><div class="home-hero"><h1 class="home-title">没有这篇文档</h1>' +
      '<p class="home-sub">找不到 <code>' + esc(slug) + "</code>，可能链接过期或内容尚未构建。</p>" +
      '<p><a class="btn primary" href="#/">返回首页</a></p></div></div>';
    renderOutline([]);
    dispatchDoc(null);
  }

  function dispatchDoc(slug) {
    document.dispatchEvent(new CustomEvent("kb:doc", { detail: { slug } }));
    renderTree();
    renderTopTabs();
  }

  /* ---------------- 本文目录 ---------------- */
  function renderOutline(headings) {
    const nav = $("#outlineNav");
    if (!nav) return;
    const items = (headings || []).filter((h) => h.level === 2 || h.level === 3);
    if (!items.length) {
      nav.innerHTML = '<div class="outline-empty">本文没有分节标题</div>';
      state.outline = [];
      return;
    }
    state.outline = items;
    nav.innerHTML = items.map((h) =>
      '<a class="outline-link' + (h.level === 3 ? " h3" : "") + '" href="#' + esc(h.id) + '" data-head="' + esc(h.id) + '" title="' + esc(h.text) + '">' + esc(h.text) + "</a>"
    ).join("");
  }

  /* ---------------- 滚动 / 进度 ---------------- */
  function scrollToEl(el) {
    const area = $("#main");
    const top = el.getBoundingClientRect().top - area.getBoundingClientRect().top + area.scrollTop - 16;
    area.scrollTo({ top, behavior: "smooth" });
    el.classList.add("mm-flash");
    setTimeout(() => el.classList.remove("mm-flash"), 1200);
  }

  function restoreScroll(top, silent) {
    const area = $("#main");
    if (!area) return;
    const max = Math.max(0, area.scrollHeight - area.clientHeight);
    const target = Math.min(Math.max(0, top), max);
    area.scrollTop = target;
    if (!silent && target > 40) showRestoreChip();
  }

  function showRestoreChip() {
    const chip = $("#restoreChip");
    if (!chip) return;
    chip.hidden = false;
    clearTimeout(chip._t);
    chip._t = setTimeout(() => { chip.hidden = true; }, 5000);
  }
  function hideRestoreChip() {
    const chip = $("#restoreChip");
    if (chip) chip.hidden = true;
  }

  function updateProgressBar(ratio) {
    const bar = $("#progressBar");
    if (bar) bar.style.width = Math.round(ratio * 100) + "%";
  }

  function onScroll() {
    const area = $("#main");
    if (!area) return;
    const max = Math.max(0, area.scrollHeight - area.clientHeight);
    const ratio = max > 0 ? area.scrollTop / max : 1;
    updateProgressBar(ratio);
    const fab = $("#fab");
    if (fab) fab.classList.toggle("show", true);
    if (state.slug && state.route.name === "doc") {
      clearTimeout(state.saveTimer);
      state.saveTimer = setTimeout(() => saveReadPos(state.slug, area.scrollTop), 300);
    }
    // 目录高亮
    if (state.outline.length) {
      let cur = null;
      for (const h of state.outline) {
        const el = docEl(h.id);
        if (!el) continue;
        if (el.getBoundingClientRect().top - area.getBoundingClientRect().top <= 90) cur = h.id;
        else break;
      }
      $$("#outlineNav .outline-link").forEach((a) => {
        a.classList.toggle("active", a.getAttribute("data-head") === cur);
      });
    }
  }

  /* ---------------- mermaid ---------------- */
  function ensureMermaid() {
    if (state.mermaid.lib) return Promise.resolve(state.mermaid.lib);
    if (state.mermaid.state === "loading") return state.mermaid.ready;
    state.mermaid.state = "loading";
    state.mermaid.ready = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "assets/mermaid.min.js";
      s.onload = () => {
        try {
          window.mermaid.initialize({
            startOnLoad: false,
            theme: document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "default",
            securityLevel: "strict",
            fontFamily: "inherit",
            flowchart: { htmlLabels: false, useMaxWidth: true, curve: "basis" },
          });
          state.mermaid.lib = window.mermaid;
          state.mermaid.state = "ready";
          resolve(window.mermaid);
        } catch (e) { state.mermaid.state = "failed"; reject(e); }
      };
      s.onerror = () => { state.mermaid.state = "failed"; reject(new Error("mermaid 加载失败")); };
      document.head.appendChild(s);
    });
    return state.mermaid.ready;
  }

  async function renderMermaid(blocks) {
    const nodes = $$("#content .mmd");
    if (!nodes.length) return;
    let lib;
    try { lib = await ensureMermaid(); }
    catch (e) {
      nodes.forEach((n, i) => {
        n.innerHTML = '<div class="mmd-error"><p>图形库不可用，以下为源码</p><pre class="code" data-lang="mermaid"><code>' + esc(blocks[i] || "") + "</code></pre></div>";
      });
      return;
    }
    for (const node of nodes) {
      const idx = +node.getAttribute("data-idx");
      const src = blocks[idx];
      if (!src) continue;
      try {
        const id = "mmd-" + idx + "-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
        const res = await lib.render(id, src);
        node.innerHTML = res.svg;
      } catch (e) {
        node.innerHTML = '<div class="mmd-error"><p>此图形渲染失败，以下为源码</p><pre class="code" data-lang="mermaid"><code>' + esc(src) + "</code></pre></div>";
      }
    }
    if (state.anchor) {
      const el = document.getElementById(state.anchor);
      if (el) requestAnimationFrame(() => scrollToEl(el));
    }
  }

  /* ---------------- 搜索 ---------------- */
  let searchTimer = null;

  function openSearch(q) {
    const modal = $("#searchModal");
    if (!modal) return;
    modal.hidden = false;
    const input = $("#searchInput");
    input.value = q || "";
    input.focus();
    if (q) runSearch(q);
    else renderSearchResults([], "");
  }
  function closeSearch() {
    const modal = $("#searchModal");
    if (modal) modal.hidden = true;
    const input = $("#searchInput");
    if (input) input.value = "";
  }
  function runSearch(q) {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      if (!q.trim()) { renderSearchResults([], ""); return; }
      try {
        const hits = await searchRemote(q.trim());
        state.searchHits = hits;
        state.searchSel = 0;
        renderSearchResults(hits, q.trim());
      } catch (e) {
        renderSearchResults([], q);
      }
    }, 180);
  }
  function renderSearchResults(hits, q) {
    const box = $("#searchResults");
    if (!box) return;
    if (!q) { box.innerHTML = '<div class="search-empty">输入关键字开始搜索</div>'; return; }
    if (!hits.length) { box.innerHTML = '<div class="search-empty">没有找到与「' + esc(q) + "」相关的内容</div>"; return; }
    box.innerHTML = hits.map((h, i) => {
      const path = [h.projectName, h.subgroup].filter(Boolean).join(" / ");
      return '<a class="search-hit' + (i === 0 ? " sel" : "") + '" href="#/doc/' + encodeURIComponent(h.slug) + '" data-idx="' + i + '">' +
        '<div class="search-hit-top"><span class="search-hit-title">' + mark(h.title, q) + "</span>" +
        (path ? '<span class="search-hit-path">' + esc(path) + "</span>" : "") + "</div>" +
        '<div class="search-hit-snip">' + mark(h.snippet || "", q) + "</div></a>";
    }).join("");
  }
  function mark(text, q) {
    let out = esc(text);
    const terms = q.split(/\s+/).filter(Boolean);
    for (const t of terms) {
      out = out.replace(new RegExp("(" + escapeReg(esc(t)) + ")", "gi"), "<mark>$1</mark>");
    }
    return out;
  }
  function moveSearchSel(delta) {
    const hits = $$("#searchResults .search-hit");
    if (!hits.length) return;
    state.searchSel = (state.searchSel + delta + hits.length) % hits.length;
    hits.forEach((h, i) => h.classList.toggle("sel", i === state.searchSel));
    hits[state.searchSel].scrollIntoView({ block: "nearest" });
  }
  function openSearchSel() {
    const hits = $$("#searchResults .search-hit");
    const el = hits[state.searchSel];
    if (el) location.hash = el.getAttribute("href");
  }

  /* ---------------- 检索问答 ---------------- */
  function openAsk() {
    const panel = $("#askPanel");
    if (!panel) return;
    panel.classList.add("open");
    panel.setAttribute("aria-hidden", "false");
    $("#askInput").focus();
  }
  function closeAsk() {
    const panel = $("#askPanel");
    if (!panel) return;
    panel.classList.remove("open");
    panel.setAttribute("aria-hidden", "true");
  }
  async function runAsk(q) {
    const body = $("#askBody");
    if (!body) return;
    body.innerHTML = '<div class="loading"><span class="spinner"></span>检索中…</div>';
    let res;
    try { res = await askRemote(q); }
    catch (e) { body.innerHTML = '<div class="ask-empty">检索失败，请稍后再试。</div>'; return; }
    let html = '<div class="ask-answer">' + esc(res.answer) + "</div>";
    if (res.refs && res.refs.length) {
      html += res.refs.map((r) => {
        const m = state.docsMeta[r.slug];
        const path = m ? [m.projectName, m.subgroup].filter(Boolean).join(" / ") : "";
        return '<a class="ask-ref" href="#/doc/' + encodeURIComponent(r.slug) + '">' +
          '<span class="ask-ref-title">' + esc(r.title) + "</span>" +
          (path ? '<span class="ask-ref-path">' + esc(path) + "</span>" : "") +
          '<div class="ask-ref-snip">' + esc(r.snippet || "") + "</div></a>";
      }).join("");
    }
    body.innerHTML = html;
  }

  /* ---------------- 控制台 ---------------- */
  async function showAdmin() {
    state.slug = null;
    document.body.classList.remove("no-outline");
    document.body.classList.add("hide-tree");
    document.title = "控制台 · 后端知识库";
    const outlinePane = $("#outline");
    if (outlinePane) outlinePane.style.display = "none";
    const main = $("#content");
    main.innerHTML = '<div class="admin"><div class="admin-head"><h1 class="admin-title">控制台</h1>' +
      '<button class="btn" type="button" data-open-export style="margin-left:auto">批量导出</button></div>' +
      '<p class="admin-note">文档来自 docs/*.md；读完状态与评论来自本机 SQLite（.runtime/wiki.db）。</p>' +
      '<div class="admin-stats">' +
        '<div class="home-stat"><b>' + state.site.stats.docCount + "</b><span>文档</span></div>" +
        '<div class="home-stat"><b>' + Math.round(state.site.stats.chars / 1000) + "k</b><span>字符</span></div>" +
        '<div class="home-stat"><b>' + state.site.stats.mermaid + "</b><span>图表</span></div>" +
        '<div class="home-stat"><b>' + Object.keys(state.progress).length + "</b><span>已读记录</span></div>" +
      "</div>" +
      '<div class="admin-filter"><input id="adminFilter" type="search" placeholder="筛选标题 / 项目…"></div>' +
      '<div class="admin-table-wrap"><table class="admin-table"><thead><tr>' +
      '<th>文档</th><th>项目</th><th>分区</th><th>字数</th><th>进度</th><th>评论</th><th></th></tr></thead><tbody id="adminRows"></tbody></table></div></div>';

    let counts = {};
    try {
      const all = await api("/api/comments");
      for (const c of all) counts[c.slug] = (counts[c.slug] || 0) + 1;
    } catch (e) { /* 忽略 */ }

    const rows = Object.values(state.docsMeta).map((m) => {
      const p = Math.round(progressOf(m.slug) * 100);
      const grp = state.site.groups.find((g) => g.id === (m.project + "--" + m.section));
      return '<tr data-search="' + esc((m.title + " " + (m.projectName || "")).toLowerCase()) + '">' +
        '<td class="title-cell"><a href="#/doc/' + encodeURIComponent(m.slug) + '">' + esc(m.title) + "</a></td>" +
        "<td>" + esc(m.projectName || "") + "</td>" +
        "<td>" + esc(grp ? grp.title : "") + "</td>" +
        "<td>" + (m.chars || 0).toLocaleString() + "</td>" +
        '<td><span class="chip ' + (p >= 95 ? "ok" : "") + '">' + (p >= 95 ? "已读完" : p + "%") + "</span></td>" +
        "<td>" + (counts[m.slug] || 0) + "</td>" +
        '<td><a href="#/doc/' + encodeURIComponent(m.slug) + '">查看</a></td></tr>';
    }).join("");
    $("#adminRows").innerHTML = rows;
    const filter = $("#adminFilter");
    filter.addEventListener("input", () => {
      const q = filter.value.trim().toLowerCase();
      $$("#adminRows tr").forEach((tr) => {
        tr.style.display = !q || tr.getAttribute("data-search").indexOf(q) >= 0 ? "" : "none";
      });
    });
    renderOutline([]);
    $("#main").scrollTop = 0;
    updateProgressBar(0);
    document.dispatchEvent(new CustomEvent("kb:doc", { detail: { slug: null } }));
  }

  /* ---------------- 评论角标（模块存在时） ---------------- */
  function loadCmtBadge(slug) {
    if (!window.KBComments || !window.KBComments.countFor) return;
    window.KBComments.countFor(slug).then((n) => {
      const badge = $("#docCmtBadge");
      if (!badge) return;
      badge.textContent = String(n);
      badge.hidden = n === 0;
    }).catch(() => {});
  }

  /* ---------------- 全局事件 ---------------- */
  function bindGlobal() {
    document.addEventListener("keydown", (e) => {
      if (e.altKey && e.key === "ArrowLeft" && state.slug) {
        const tag = (e.target && e.target.tagName) || "";
        if (tag === "INPUT" || tag === "TEXTAREA" || (e.target && e.target.isContentEditable)) return;
        e.preventDefault();
        goBackDoc();
      }
    });
    window.addEventListener("hashchange", route);
    const main = $("#main");
    if (main) main.addEventListener("scroll", onScroll, { passive: true });

    // 顶栏 / 主题 / 目录抽屉 / 返回顶部 / 恢复提示
    const searchTrigger = $("#searchTrigger");
    if (searchTrigger) searchTrigger.addEventListener("click", () => openSearch(""));
    const themeBtn = $("#themeBtn");
    if (themeBtn) themeBtn.addEventListener("click", () => {
      const cur = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      setPref("theme", cur);
      applyTheme(cur);
    });
    const navToggle = $("#navToggle");
    if (navToggle) navToggle.addEventListener("click", () => setTreeOpen(!document.body.classList.contains("tree-open")));
    const treeToggle = $("#treeToggle");
    if (treeToggle) treeToggle.addEventListener("click", () => {
      if (window.matchMedia("(min-width: 861px)").matches) setTreeClosed(true);
      else setTreeOpen(false);
    });
    const treeOpenBtn = $("#treeOpenBtn");
    if (treeOpenBtn) treeOpenBtn.addEventListener("click", () => setTreeClosed(false));
    // 顶部标签：垂直滚轮转横向滚动
    const topTabs = $("#topTabs");
    if (topTabs) topTabs.addEventListener("wheel", (e) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      topTabs.scrollLeft += e.deltaY;
      e.preventDefault();
    }, { passive: false });
    const backdrop = $("#treeBackdrop");
    if (backdrop) backdrop.addEventListener("click", () => setTreeOpen(false));

    const fab = $("#fab");
    if (fab) fab.addEventListener("click", () => main.scrollTo({ top: 0, behavior: "smooth" }));
    const chip = $("#restoreChip");
    if (chip) chip.addEventListener("click", () => { main.scrollTo({ top: 0, behavior: "smooth" }); hideRestoreChip(); });

    window.addEventListener("resize", positionDocRail);
    const mainEl = $("#main");
    if (mainEl && window.ResizeObserver) {
      new ResizeObserver(() => positionDocRail()).observe(mainEl);
    }

    // 目录树折叠
    const tree = $("#tree");
    if (tree) tree.addEventListener("click", (e) => {
      const ft = e.target.closest("[data-ftoggle]");
      if (ft) {
        const key = ft.getAttribute("data-ftoggle");
        const idx = state.expandedSub.indexOf(key);
        if (idx >= 0) state.expandedSub.splice(idx, 1);
        else state.expandedSub.push(key);
        setPref("treeExpandedSub", state.expandedSub);
        const folder = ft.closest(".tree-folder");
        if (folder) folder.classList.toggle("collapsed");
        return;
      }
      const st = e.target.closest("[data-stoggle]");
      if (st) {
        const key = st.getAttribute("data-stoggle");
        const idx = state.expandedSub.indexOf(key);
        if (idx >= 0) state.expandedSub.splice(idx, 1);
        else state.expandedSub.push(key);
        const folder = st.closest(".tree-folder");
        if (folder && idx < 0) {
          let p = st.parentElement;
          while (p) {
            if (p.classList && p.classList.contains("tree-folder")) {
              const fkey = p.getAttribute("data-folder");
              if (fkey && state.expandedSub.indexOf(fkey) < 0) state.expandedSub.push(fkey);
              p.classList.remove("collapsed");
            }
            p = p.parentElement;
          }
        }
        setPref("treeExpandedSub", state.expandedSub);
        const sub = st.closest(".tree-sub");
        if (sub) sub.classList.toggle("collapsed");
        return;
      }
      const t = e.target.closest("[data-gtoggle]");
      if (!t) return;
      const gid = t.getAttribute("data-gtoggle");
      const idx = state.collapsed.indexOf(gid);
      if (idx >= 0) state.collapsed.splice(idx, 1);
      else state.collapsed.push(gid);
      setPref("treeCollapsed", state.collapsed);
      const group = t.closest(".tree-group");
      if (group) group.classList.toggle("collapsed");
    });

    // 全部展开 / 收起
    const treeAll = $("#treeAllBtn");
    if (treeAll) treeAll.addEventListener("click", () => {
      const keys = state.treeKeys || [];
      const allOpen = keys.length > 0 && keys.every((k) => state.expandedSub.indexOf(k) >= 0);
      if (allOpen) {
        state.expandedSub = [];
        state.collapsed = (state.site ? state.site.groups : []).map((g) => g.id);
        treeAll.title = "全部展开";
      } else {
        state.expandedSub = keys.slice();
        state.collapsed = [];
        treeAll.title = "全部收起";
      }
      setPref("treeExpandedSub", state.expandedSub);
      setPref("treeCollapsed", state.collapsed);
      renderTree();
    });

    // 目录高亮跳转
    const outline = $("#outlineNav");
    if (outline) outline.addEventListener("click", (e) => {
      const a = e.target.closest("[data-head]");
      if (!a) return;
      e.preventDefault();
      const id = a.getAttribute("data-head");
      const el = docEl(id);
      if (el) { scrollToEl(el); return; }
      const frame = document.getElementById("docHtmlFrame");
      if (frame && frame.contentDocument) {
        scrollToHtmlHead(frame, id);
      }
    });

    // 文档内链接：本地文件提示、断链提示
    document.addEventListener("click", (e) => {
      const a = e.target.closest("a");
      if (!a) return;
      if (a.classList.contains("local-plane")) {
        e.preventDefault();
        toast("这是本地文件链接，请在文件系统里打开");
      } else if (a.classList.contains("broken")) {
        e.preventDefault();
        toast("链接目标不存在");
      }
    });

    // 代码复制
    document.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-copy]");
      if (!btn) return;
      const pre = btn.closest("pre");
      const code = pre && pre.querySelector("code");
      if (!code) return;
      const text = code.innerText;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => {
          const old = btn.textContent;
          btn.textContent = "已复制";
          setTimeout(() => { btn.textContent = old; }, 1200);
        }, () => toast("复制失败"));
      }
    });

    // 搜索弹窗
    const modal = $("#searchModal");
    if (modal) {
      modal.addEventListener("click", (e) => { if (e.target === modal) closeSearch(); });
    }
    const searchInput = $("#searchInput");
    if (searchInput) {
      searchInput.addEventListener("input", () => runSearch(searchInput.value));
      searchInput.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown") { e.preventDefault(); moveSearchSel(1); }
        else if (e.key === "ArrowUp") { e.preventDefault(); moveSearchSel(-1); }
        else if (e.key === "Enter") { e.preventDefault(); openSearchSel(); }
      });
    }
    const results = $("#searchResults");
    if (results) {
      results.addEventListener("mousemove", (e) => {
        const hit = e.target.closest(".search-hit");
        if (!hit) return;
        state.searchSel = +hit.getAttribute("data-idx");
        $$("#searchResults .search-hit").forEach((h) => h.classList.toggle("sel", h === hit));
      });
    }

    // 问答
    const askFab = $("#askFab");
    if (askFab) askFab.addEventListener("click", () => {
      $("#askPanel").classList.contains("open") ? closeAsk() : openAsk();
    });
    const askClose = $("#askClose");
    if (askClose) askClose.addEventListener("click", closeAsk);
    const askForm = $("#askForm");
    if (askForm) {
      askForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const q = $("#askInput").value.trim();
        if (q) runAsk(q);
      });
    }
    const askBody = $("#askBody");
    if (askBody) {
      askBody.addEventListener("click", (e) => {
        const chipBtn = e.target.closest("[data-ask]");
        if (chipBtn) {
          const q = chipBtn.getAttribute("data-ask");
          $("#askInput").value = q;
          runAsk(q);
          return;
        }
        const ref = e.target.closest(".ask-ref");
        if (ref) { closeAsk(); }
      });
    }

    // 键盘
    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openSearch("");
        return;
      }
      if (e.key === "Escape") {
        if (!$("#searchModal").hidden) { closeSearch(); return; }
        if ($("#askPanel").classList.contains("open") && !$("#cmtExportBox")?.hidden) return;
        if ($("#askPanel").classList.contains("open")) { closeAsk(); return; }
        if ($("#cmtExportBox") && !$("#cmtExportBox").hidden) { /* 评论模块自行处理 */ }
        setTreeOpen(false);
      }
    });
  }

  function setTreeOpen(open) {
    document.body.classList.toggle("tree-open", open);
    const bd = $("#treeBackdrop");
    if (bd) bd.hidden = !open;
  }

  function setTreeClosed(closed, persist) {
    document.body.classList.toggle("tree-closed", closed);
    if (persist !== false) setPref("treeClosed", closed);
  }

  /* ---------------- 对外接口 ---------------- */
  window.KBApp = {
    get mode() { return state.mode; },
    get site() { return state.site; },
    get docsMeta() { return state.docsMeta; },
    get currentSlug() { return state.slug; },
    api,
    getDoc,
    navigate,
    toast,
    progressOf,
    isDone,
    saveReadPos,
    linearOrder,
  };

  window.KBPositions = {
    all: () => state.progress,
    progressOf: (slug) => progressOf(slug),
    recent: (n) => recentDocs(n),
    nextUnread: () => nextUnread(),
    openDoc: (slug, anchor) => { location.hash = "#/doc/" + encodeURIComponent(slug) + (anchor ? "#" + encodeURIComponent(anchor) : ""); },
  };

  /* ---------------- 启动 ---------------- */
  async function init() {
    applyTheme(getPref("theme", "light"));
    applyFont(getPref("font", "jg"));
    applyFontSize(fontSizeIndex());
    if (getPref("treeClosed", false)) setTreeClosed(true, false);
    bindGlobal();
    initFontMenu();
    const contentEl = $("#content");
    if (contentEl) contentEl.innerHTML = '<div class="loading"><span class="spinner"></span>正在加载内容…</div>';
    try {
      await initData();
    } catch (e) {
      $("#content").innerHTML = '<div class="home"><div class="home-hero"><h1 class="home-title">内容加载失败</h1>' +
        '<p class="home-sub">请确认 content.js 存在，或用 <code>python docs/yondata-kb/tools/wiki_server.py</code> 启动后端。</p></div></div>';
      return;
    }
    renderTopTabs();
    await route();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
