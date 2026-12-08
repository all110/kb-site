/* ============================================================
   文档笔记：右侧抽屉 / 可浮出窗口，富文本编辑
   自动保存到 /api/notes/<slug>，本地静态模式回退 localStorage
   ============================================================ */
(function () {
  "use strict";

  const $ = (s, root) => (root || document).querySelector(s);
  const LOCAL = "kb:note:";
  const FLOAT_KEY = "kb:noteFloat";
  const RECT_KEY = "kb:noteFloatRect";
  const PLACEHOLDER_HTML = "<br>";
  let slug = null;
  let savedBody = "";
  let timer = null;
  let loading = false;
  let lastRange = null;
  let drag = null;

  const DROP_TAGS = { SCRIPT: 1, STYLE: 1, IFRAME: 1, OBJECT: 1, EMBED: 1, LINK: 1, META: 1, FORM: 1, INPUT: 1, BUTTON: 1, TEXTAREA: 1, SELECT: 1 };
  const ALLOWED = {
    B: 1, STRONG: 1, I: 1, EM: 1, U: 1, S: 1, STRIKE: 1, MARK: 1, SPAN: 1,
    DIV: 1, P: 1, BR: 1, UL: 1, OL: 1, LI: 1, BLOCKQUOTE: 1, PRE: 1, CODE: 1,
    H2: 1, H3: 1, H4: 1, A: 1,
  };
  const STYLE_PROPS = ["color", "background-color", "font-weight", "font-style", "text-decoration", "text-align"];

  function apiBase() {
    const h = location.hostname;
    if (h === "localhost" || h === "127.0.0.1" || h === "::1") return "";
    return String(window.KB_API_BASE || "").replace(/\/$/, "");
  }
  function docTitle(s) {
    const meta = (window.KBApp && window.KBApp.docsMeta) || {};
    return (meta[s] && meta[s].title) || "文档笔记";
  }
  function localGet(s) {
    try { return localStorage.getItem(LOCAL + s) || ""; } catch (e) { return ""; }
  }
  function localSet(s, v) {
    try { localStorage.setItem(LOCAL + s, v); } catch (e) { /* 忽略 */ }
  }
  function setStatus(text, cls) {
    const el = $("#noteStatus");
    if (!el) return;
    el.textContent = text;
    el.className = "note-status" + (cls ? " " + cls : "");
  }
  function panel() { return $("#notePanel"); }
  function editor() { return $("#noteEditor"); }

  function escapeHtml(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function looksHtml(s) {
    return /<\/?(p|div|br|b|strong|i|em|u|s|strike|mark|span|ul|ol|li|blockquote|pre|code|h[1-6]|a)\b/i.test(String(s || ""));
  }
  function fromPlain(s) {
    return String(s || "").split(/\r?\n/).map(function (line) {
      return line ? "<div>" + escapeHtml(line) + "</div>" : "<div><br></div>";
    }).join("");
  }

  function cleanNode(node) {
    if (node.nodeType === 3) return document.createTextNode(node.nodeValue);
    if (node.nodeType !== 1) return null;
    if (DROP_TAGS[node.tagName]) return null;
    if (!ALLOWED[node.tagName]) {
      const frag = document.createDocumentFragment();
      Array.prototype.forEach.call(node.childNodes, function (c) {
        const n = cleanNode(c);
        if (n) frag.appendChild(n);
      });
      return frag;
    }
    const el = document.createElement(node.tagName.toLowerCase());
    if (node.tagName === "A") {
      const href = node.getAttribute("href") || "";
      if (/^https?:/i.test(href)) {
        el.setAttribute("href", href);
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noopener noreferrer");
      }
    }
    const style = node.getAttribute("style") || "";
    if (style) {
      const tmp = document.createElement("span");
      tmp.setAttribute("style", style);
      STYLE_PROPS.forEach(function (p) {
        const v = tmp.style.getPropertyValue(p);
        if (v) el.style.setProperty(p, v);
      });
    }
    Array.prototype.forEach.call(node.childNodes, function (c) {
      const n = cleanNode(c);
      if (n) el.appendChild(n);
    });
    return el;
  }
  function sanitize(html) {
    const tpl = document.createElement("template");
    tpl.innerHTML = String(html || "");
    const frag = document.createDocumentFragment();
    Array.prototype.forEach.call(tpl.content.childNodes, function (c) {
      const n = cleanNode(c);
      if (n) frag.appendChild(n);
    });
    const box = document.createElement("div");
    box.appendChild(frag);
    let out = box.innerHTML;
    if (/^(<br\s*\/?>|<div><br\s*\/?><\/div>|<p><br\s*\/?><\/p>)$/i.test(out.trim())) out = "";
    return out;
  }
  function isEmptyHtml(html) {
    return sanitize(html).replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim() === "" && !/<(img|hr)/i.test(html);
  }

  /* ---------------- 选区与命令 ---------------- */
  function rememberRange() {
    const ed = editor();
    const sel = window.getSelection && window.getSelection();
    if (!ed || !sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    if (ed.contains(range.commonAncestorContainer)) lastRange = range.cloneRange();
  }
  function restoreRange() {
    const ed = editor();
    if (!ed) return;
    ed.focus();
    if (!lastRange) return;
    const sel = window.getSelection();
    if (!sel) return;
    sel.removeAllRanges();
    sel.addRange(lastRange);
  }
  function exec(cmd, value) {
    const ed = editor();
    if (!ed) return;
    restoreRange();
    try { document.execCommand("styleWithCSS", false, true); } catch (e) { /* 忽略 */ }
    try { document.execCommand(cmd, false, value || null); } catch (e) { /* 忽略 */ }
    rememberRange();
    schedule();
  }
  function applyColor(kind, color) {
    const ed = editor();
    if (!ed || !color) return;
    restoreRange();
    try { document.execCommand("styleWithCSS", false, true); } catch (e) { /* 忽略 */ }
    if (kind === "highlight") {
      if (!document.execCommand("hiliteColor", false, color)) {
        document.execCommand("backColor", false, color);
      }
    } else {
      document.execCommand("foreColor", false, color);
    }
    rememberRange();
    schedule();
  }

  /* ---------------- 存取 ---------------- */
  async function load(s) {
    if (!s) return;
    loading = true;
    const ed = editor();
    const title = $("#noteDocTitle");
    if (title) title.textContent = docTitle(s);
    if (!ed) { loading = false; return; }
    ed.innerHTML = "";
    savedBody = "";
    setStatus("加载中…", "saving");
    let body = "";
    let fromCloud = false;
    try {
      const res = await fetch(apiBase() + "/api/notes/" + encodeURIComponent(s), { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        if (d && typeof d.body === "string") { body = d.body; fromCloud = !!d.updatedAt; }
      }
    } catch (e) { /* 离线或本地无后端 */ }
    const local = localGet(s);
    if (!body && local) body = local;
    const html = looksHtml(body) ? sanitize(body) : fromPlain(body);
    ed.innerHTML = html;
    savedBody = html;
    loading = false;
    if (fromCloud) setStatus("已同步", "saved");
    else if (local) setStatus("仅保存在本机", "error");
    else setStatus("尚未记录", "");
  }

  async function save() {
    if (!slug || loading) return;
    const ed = editor();
    if (!ed) return;
    const target = slug;
    const value = sanitize(ed.innerHTML);
    if (value === savedBody) return;
    clearTimeout(timer);
    setStatus("保存中…", "saving");
    try {
      const res = await fetch(apiBase() + "/api/notes/" + encodeURIComponent(target), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: value }),
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      if (slug === target) {
        savedBody = value;
        setStatus("已保存 · " + new Date().toLocaleTimeString().slice(0, 5), "saved");
      }
      localSet(target, value);
    } catch (e) {
      if (slug === target) { savedBody = value; setStatus("线上保存失败，已存本机", "error"); }
      localSet(target, value);
    }
  }

  function schedule() {
    if (loading) return;
    setStatus("编辑中…", "saving");
    clearTimeout(timer);
    timer = setTimeout(save, 800);
  }

  /* ---------------- 浮出 / 吸附 / 拖动 ---------------- */
  function isSmallScreen() {
    return window.matchMedia && window.matchMedia("(max-width: 900px)").matches;
  }
  function isFloating() {
    const p = panel();
    return !!(p && p.classList.contains("floating"));
  }
  function saveRect() {
    const p = panel();
    if (!p || !p.classList.contains("floating")) return;
    try {
      localStorage.setItem(RECT_KEY, JSON.stringify({
        left: parseInt(p.style.left, 10) || 0,
        top: parseInt(p.style.top, 10) || 0,
      }));
    } catch (e) { /* 忽略 */ }
  }
  function clampPos(left, top) {
    const p = panel();
    const rect = p.getBoundingClientRect();
    const w = rect.width || 380;
    const h = rect.height || 480;
    const maxLeft = Math.max(8, window.innerWidth - w - 8);
    const maxTop = Math.max(8, window.innerHeight - Math.min(h, 80) - 8);
    return {
      left: Math.min(Math.max(8, left), maxLeft),
      top: Math.min(Math.max(8, top), maxTop),
    };
  }
  function moveTo(left, top) {
    const p = panel();
    if (!p) return;
    const pos = clampPos(left, top);
    p.style.left = pos.left + "px";
    p.style.top = pos.top + "px";
  }
  function setFloating(on, pos) {
    const p = panel();
    if (!p) return;
    const open = p.classList.contains("open");
    p.classList.toggle("floating", !!on);
    $("#noteDock").textContent = on ? "⇲" : "⇱";
    $("#noteDock").title = on ? "吸附到右侧" : "浮出为窗口";
    $("#noteDock").setAttribute("aria-label", on ? "吸附到右侧" : "浮出为窗口");
    if (on) {
      p.style.width = "";
      p.style.height = "";
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem(RECT_KEY) || "null"); } catch (e) { saved = null; }
      const rect = p.getBoundingClientRect();
      const left = pos ? pos.left : (saved && saved.left ? saved.left : window.innerWidth - (rect.width || 400) - 24);
      const top = pos ? pos.top : (saved && saved.top ? saved.top : 72);
      moveTo(left, top);
      if (open) {
        document.body.classList.remove("note-open");
        document.body.classList.add("note-floating");
      }
    } else {
      p.style.left = "";
      p.style.top = "";
      document.body.classList.remove("note-floating");
      if (open) document.body.classList.add("note-open");
    }
    try { localStorage.setItem(FLOAT_KEY, on ? "1" : "0"); } catch (e) { /* 忽略 */ }
  }

  function bindDrag() {
    const head = $("#noteHead");
    if (!head) return;
    head.addEventListener("pointerdown", function (e) {
      if (e.button !== 0 || e.target.closest("button,input,label,a")) return;
      if (isSmallScreen()) return;
      const p = panel();
      const r = p.getBoundingClientRect();
      drag = {
        id: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        offX: e.clientX - r.left,
        offY: e.clientY - r.top,
        moved: false,
      };
      try { head.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
    });
    head.addEventListener("pointermove", function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (!drag.moved && Math.sqrt(dx * dx + dy * dy) < 6) return;
      if (!drag.moved) {
        drag.moved = true;
        if (!isFloating()) setFloating(true, { left: e.clientX - drag.offX, top: e.clientY - drag.offY });
      }
      moveTo(e.clientX - drag.offX, e.clientY - drag.offY);
      e.preventDefault();
    });
    const end = function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      if (isFloating()) saveRect();
    };
    head.addEventListener("pointerup", end);
    head.addEventListener("pointercancel", end);
    head.addEventListener("dblclick", function (e) {
      if (e.target.closest("button,input,label,a")) return;
      toggleFloating();
    });
  }
  function toggleFloating() {
    if (isSmallScreen()) return;
    setFloating(!isFloating());
    if (isFloating()) rememberRange();
    const ed = editor();
    if (ed) ed.focus();
  }

  function open(s) {
    if (!s) return;
    if (window.KBComments) window.KBComments.close();
    slug = s;
    const p = panel();
    if (!p) return;
    p.classList.add("open");
    p.setAttribute("aria-hidden", "false");
    const floating = localStorage.getItem(FLOAT_KEY) === "1" && !isSmallScreen();
    setFloating(floating);
    if (!floating) document.body.classList.add("note-open");
    load(s).then(function () {
      const ed = editor();
      if (ed && window.matchMedia && window.matchMedia("(min-width: 901px)").matches) {
        ed.focus();
        rememberRange();
      }
    });
  }

  function close() {
    const p = panel();
    if (!p) return;
    if (timer) { clearTimeout(timer); timer = null; save(); }
    p.classList.remove("open");
    p.setAttribute("aria-hidden", "true");
    document.body.classList.remove("note-open");
    document.body.classList.remove("note-floating");
    if (isFloating()) saveRect();
  }

  function toggle(s) {
    const p = panel();
    if (p && p.classList.contains("open") && slug === s) close();
    else open(s);
  }

  function init() {
    const ed = editor();
    if (ed) {
      ed.addEventListener("input", schedule);
      ed.addEventListener("keyup", rememberRange);
      ed.addEventListener("mouseup", rememberRange);
      ed.addEventListener("focus", rememberRange);
      ed.addEventListener("paste", function (e) {
        if (!e.clipboardData) return;
        e.preventDefault();
        const html = e.clipboardData.getData("text/html");
        const text = e.clipboardData.getData("text/plain");
        const payload = html ? sanitize(html) : fromPlain(text);
        document.execCommand("insertHTML", false, payload);
        schedule();
      });
      ed.addEventListener("keydown", function (e) {
        if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === "s") {
          e.preventDefault();
          save();
        }
      });
    }
    document.addEventListener("selectionchange", rememberRange);

    const toolbar = $("#noteToolbar");
    if (toolbar) {
      toolbar.addEventListener("mousedown", function (e) {
        if (e.target.closest("input[type=color]")) return;
        e.preventDefault();
      });
      toolbar.addEventListener("click", function (e) {
        const btn = e.target.closest("button[data-cmd]");
        if (!btn) return;
        var cmd = btn.getAttribute("data-cmd");
        var val = btn.getAttribute("data-value");
        if (cmd === "formatBlock" && val) {
          var current = "";
          try { current = String(document.queryCommandValue("formatBlock") || "").toLowerCase(); } catch (err) { current = ""; }
          exec("formatBlock", current === val ? "div" : val);
        } else {
          exec(cmd, val);
        }
      });
    }
    const color = $("#noteColor");
    if (color) color.addEventListener("input", function () { applyColor("text", color.value); });
    const hl = $("#noteHl");
    if (hl) hl.addEventListener("input", function () { applyColor("highlight", hl.value); });

    const closeBtn = $("#noteClose");
    if (closeBtn) closeBtn.addEventListener("click", close);
    const dockBtn = $("#noteDock");
    if (dockBtn) dockBtn.addEventListener("click", function (e) { e.stopPropagation(); toggleFloating(); });

    bindDrag();

    document.addEventListener("keydown", function (e) {
      const p = panel();
      if (e.key === "Escape" && p && p.classList.contains("open")) { e.preventDefault(); close(); }
    });
    document.addEventListener("kb:doc", function (e) {
      const next = e.detail && e.detail.slug;
      const p = panel();
      if (!next) { close(); return; }
      if (slug && slug !== next) save();
      slug = next;
      const title = $("#noteDocTitle");
      if (title) title.textContent = docTitle(next);
      if (p && p.classList.contains("open")) load(next);
    });
    window.addEventListener("resize", function () {
      if (isSmallScreen() && isFloating()) setFloating(false);
      else if (isFloating()) moveTo(parseInt(panel().style.left, 10) || 0, parseInt(panel().style.top, 10) || 0);
    });
  }

  window.KBNotes = {
    open: open,
    close: close,
    toggle: toggle,
    save: save,
    get slug() { return slug; },
    get isOpen() { const p = panel(); return !!(p && p.classList.contains("open")); },
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
