/* ============================================================
   UI Refresh — 顶部导航毛玻璃 + 板块滚动淡入
   只用 IntersectionObserver 加 class，动画全部交给 CSS。
   ============================================================ */
(function () {
  "use strict";

  var header = document.querySelector(".topbar");
  var main = document.getElementById("main");
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var canReveal = !reduce && "IntersectionObserver" in window;
  var observer = null;
  var scanTimer = null;

  function onScroll() {
    if (!header) return;
    var top = main ? main.scrollTop : window.scrollY || 0;
    header.classList.toggle("is-scrolled", top > 8);
  }
  if (main) main.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();


  /* ---------------- 配色方案 ---------------- */
  var PALETTE_KEY = "kb:palette";
  var PALETTES = [
    { id: "mint", label: "薄荷", color: "#00B894" },
    { id: "blue", label: "海蓝", color: "#2563EB" },
    { id: "violet", label: "紫罗兰", color: "#7C3AED" },
    { id: "amber", label: "琥珀", color: "#F59E0B" },
    { id: "rose", label: "玫瑰", color: "#E11D48" },
    { id: "graphite", label: "石墨", color: "#475569" }
  ];
  var paletteMenu = null;
  var paletteBtn = document.getElementById("paletteBtn");

  function readPalette() {
    try {
      var v = localStorage.getItem(PALETTE_KEY);
      if (v && PALETTES.some(function (p) { return p.id === v; })) return v;
    } catch (e) { /* 忽略 */ }
    var attr = document.documentElement.getAttribute("data-palette");
    return attr || "mint";
  }

  function syncThemeColor() {
    var meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) return;
    var accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
    if (accent) meta.setAttribute("content", accent);
  }

  function markActive() {
    if (!paletteMenu) return;
    var cur = readPalette();
    paletteMenu.querySelectorAll(".palette-item").forEach(function (b) {
      b.setAttribute("aria-checked", b.getAttribute("data-palette") === cur ? "true" : "false");
    });
  }

  function applyPalette(id, persist) {
    if (!PALETTES.some(function (p) { return p.id === id; })) id = "mint";
    var root = document.documentElement;
    root.classList.add("palette-switching");
    root.setAttribute("data-palette", id);
    void root.offsetHeight; /* 强制样式重算，让新颜色立即生效 */
    requestAnimationFrame(function () { root.classList.remove("palette-switching"); });
    if (persist) {
      try { localStorage.setItem(PALETTE_KEY, id); } catch (e) { /* 忽略 */ }
    }
    syncThemeColor();
    markActive();
  }

  function buildPaletteMenu() {
    if (paletteMenu) return paletteMenu;
    var el = document.createElement("div");
    el.className = "palette-menu";
    el.id = "paletteMenu";
    el.hidden = true;
    el.setAttribute("role", "menu");
    el.setAttribute("aria-label", "配色方案");
    el.innerHTML = '<div class="palette-menu-title">配色方案</div>' +
      PALETTES.map(function (p) {
        return '<button class="palette-item" type="button" role="menuitemradio" data-palette="' + p.id + '">' +
          '<span class="palette-sw" style="--sw:' + p.color + '"></span>' +
          '<span>' + p.label + '</span></button>';
      }).join("");
    document.body.appendChild(el);
    el.addEventListener("click", function (e) {
      var item = e.target.closest("[data-palette]");
      if (!item) return;
      applyPalette(item.getAttribute("data-palette"), true);
      closePaletteMenu();
    });
    paletteMenu = el;
    return el;
  }

  function openPaletteMenu() {
    var el = buildPaletteMenu();
    markActive();
    var r = paletteBtn.getBoundingClientRect();
    var w = el.offsetWidth || 196;
    var left = Math.min(r.right - w, window.innerWidth - w - 12);
    el.style.left = Math.max(12, left) + "px";
    el.style.top = (r.bottom + 8) + "px";
    el.hidden = false;
    paletteBtn.setAttribute("aria-expanded", "true");
  }
  function closePaletteMenu() {
    if (!paletteMenu) return;
    paletteMenu.hidden = true;
    if (paletteBtn) paletteBtn.setAttribute("aria-expanded", "false");
  }
  function togglePaletteMenu() {
    if (!paletteMenu || paletteMenu.hidden) openPaletteMenu();
    else closePaletteMenu();
  }

  if (paletteBtn) {
    paletteBtn.addEventListener("click", function (e) {
      e.stopPropagation();
      togglePaletteMenu();
    });
    document.addEventListener("click", function (e) {
      if (!paletteMenu || paletteMenu.hidden) return;
      if (paletteMenu.contains(e.target) || e.target.closest("#paletteBtn")) return;
      closePaletteMenu();
    }, true);
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && paletteMenu && !paletteMenu.hidden) closePaletteMenu();
    });
    if (main) main.addEventListener("scroll", function () {
      if (paletteMenu && !paletteMenu.hidden) closePaletteMenu();
    }, { passive: true });
  }

  applyPalette(readPalette(), false);
  if ("MutationObserver" in window) {
    new MutationObserver(syncThemeColor).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-palette"]
    });
  }


  /* ---------------- 目录：单个开关 + 固定 / 悬浮 ---------------- */
  var TREE_MODE_KEY = "kb:treeMode";

  function setupTreeMode() {
    var closeBtn = document.getElementById("treeToggle");
    var openBtn = document.getElementById("treeOpenBtn");
    var mainBtn = document.getElementById("treeMainBtn");

    if (!mainBtn) {
      mainBtn = document.createElement("button");
      mainBtn.id = "treeMainBtn";
      mainBtn.className = "tree-toggle-btn";
      mainBtn.type = "button";
      document.body.appendChild(mainBtn);
    }

    function syncToggle() {
      if (!mainBtn) return;
      var closed = document.body.classList.contains("tree-closed");
      mainBtn.title = closed ? "展开目录" : "收起目录";
      mainBtn.setAttribute("aria-label", closed ? "展开目录" : "收起目录");
      mainBtn.setAttribute("aria-expanded", closed ? "false" : "true");
      mainBtn.innerHTML = closed
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/><path d="m13 9 2 3-2 3"/></svg>'
        : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/><path d="m14 9-2 3 2 3"/></svg>';
    }

    if (mainBtn) {
      document.documentElement.classList.add("tree-single");
      mainBtn.addEventListener("click", function () {
        var target = document.body.classList.contains("tree-closed") ? openBtn : closeBtn;
        if (target) target.click();
        syncToggle();
      });
      if ("MutationObserver" in window) {
        new MutationObserver(syncToggle).observe(document.body, {
          attributes: true,
          attributeFilter: ["class"]
        });
      }
      syncToggle();
    }

    /* 模式切换放在树底部 */
    var modeBar = document.getElementById("treeModeSeg");
    if (!modeBar) {
      var foot = document.querySelector(".tree-foot");
      if (foot) {
        modeBar = document.createElement("div");
        modeBar.id = "treeModeSeg";
        modeBar.className = "tree-mode-seg";
        modeBar.setAttribute("role", "group");
        modeBar.setAttribute("aria-label", "目录模式");
        modeBar.innerHTML = '<button type="button" data-tree-mode="dock">固定</button>' +
          '<button type="button" data-tree-mode="float">悬浮</button>';
        foot.insertBefore(modeBar, foot.firstChild);
      }
    }

    function applyMode(mode, persist) {
      var float = mode === "float";
      document.documentElement.classList.toggle("tree-float", float);
      if (modeBar) {
        modeBar.querySelectorAll("[data-tree-mode]").forEach(function (b) {
          b.setAttribute("aria-pressed",
            b.getAttribute("data-tree-mode") === (float ? "float" : "dock") ? "true" : "false");
        });
      }
      if (persist) {
        try { localStorage.setItem(TREE_MODE_KEY, float ? "float" : "dock"); } catch (e) { /* 忽略 */ }
      }
    }

    var mode = "dock";
    try { if (localStorage.getItem(TREE_MODE_KEY) === "float") mode = "float"; } catch (e) { /* 忽略 */ }
    applyMode(mode, false);

    if (modeBar) {
      modeBar.addEventListener("click", function (e) {
        var b = e.target.closest("[data-tree-mode]");
        if (!b) return;
        applyMode(b.getAttribute("data-tree-mode"), true);
      });
    }
  }
  setupTreeMode();

  if (!canReveal) return;

  document.documentElement.classList.add("ui-js");

  observer = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (!entry.isIntersecting) return;
      entry.target.classList.add("is-visible");
      observer.unobserve(entry.target);
    });
  }, {
    root: main || null,
    rootMargin: "0px 0px -8% 0px",
    threshold: 0.08,
  });

  var SELECTOR = [
    ".home-hero",
    ".resume",
    ".home-block",
    ".doc-head",
    ".doc-summary",
    ".doc-body > h2",
    ".admin-stats",
    ".admin-table-wrap",
  ].join(",");

  function scan() {
    var nodes = document.querySelectorAll(SELECTOR);
    var i = 0;
    for (var n = 0; n < nodes.length; n++) {
      var el = nodes[n];
      if (el.hasAttribute("data-ui-reveal")) continue;
      var box = el.getBoundingClientRect();
      var viewBottom = main ? main.getBoundingClientRect().bottom : window.innerHeight;
      var viewTop = main ? main.getBoundingClientRect().top : 0;
      /* 当前视口内的元素不参与隐藏式淡入，保证首屏任何情况下都可见 */
      if (box.top < viewBottom && box.bottom > viewTop) continue;
      el.setAttribute("data-ui-reveal", "1");
      el.style.setProperty("--reveal-i", String(i++ % 6));
      observer.observe(el);
    }
  }

  document.addEventListener("kb:doc", function () {
    setTimeout(scan, 40);
    setTimeout(onScroll, 40);
  });

  var content = document.getElementById("content");
  if (content && "MutationObserver" in window) {
    new MutationObserver(function () {
      clearTimeout(scanTimer);
      scanTimer = setTimeout(scan, 80);
    }).observe(content, { childList: true, subtree: false });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", scan);
  } else {
    scan();
  }
})();
