/* ============================================================
   求职知识库 — 分享与导出
   · 单篇：分享链接、Markdown、单文件 HTML、打印 / PDF
   · 批量：按项目 / 勾选多篇，打包 ZIP（可选附带 HTML）
   无第三方依赖；静态与 API 模式都可用。
   ============================================================ */
(function () {
  "use strict";

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  const state = {
    menu: null,
    dialog: null,
    selected: new Set(),
    project: "all",
    query: "",
    inited: false,
  };

  function toast(msg) {
    if (window.KBApp && window.KBApp.toast) window.KBApp.toast(msg);
  }
  function metaOf(slug) {
    return (window.KBApp && window.KBApp.docsMeta[slug]) || { title: slug, projectName: "", chars: 0 };
  }
  function groupTitleOf(meta) {
    const site = window.KBApp && window.KBApp.site;
    if (!site) return "";
    const g = site.groups.find((x) => x.id === (meta.project + "--" + meta.section));
    return g ? g.title : "";
  }
  async function getDoc(slug) {
    if (window.KBApp) return await window.KBApp.getDoc(slug);
    return null;
  }
  function stripH1(md) {
    return String(md || "").replace(/^﻿?#\s+[^\n]*\n+/, "");
  }
  function safeName(name) {
    return String(name || "未命名").replace(/[\\/:*?"<>|]/g, "-").replace(/\s+/g, " ").trim().slice(0, 80) || "未命名";
  }
  function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes());
  }
  function downloadBlob(name, blob) {
    const a = document.createElement("a");
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  function downloadText(name, text, type) {
    downloadBlob(name, new Blob([text], { type: (type || "text/plain") + ";charset=utf-8" }));
  }
  function copyText(text) {
    const fallback = () => {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); toast("已复制分享链接"); }
      catch (e) { toast("复制失败，请手动复制"); }
      ta.remove();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => toast("已复制分享链接"), fallback);
    } else fallback();
  }

  /* ---------------- 单篇 ---------------- */
  function shareURL(slug) {
    const base = location.href.split("#")[0];
    return base + "#/doc/" + encodeURIComponent(slug);
  }
  async function exportMarkdown(slug) {
    const doc = await getDoc(slug);
    if (!doc) { toast("文档加载失败"); return; }
    if (doc.format === "html") {
      downloadText(metaOf(slug).title + ".html", doc.body || "", "text/html");
      toast("HTML 文档已按 .html 导出");
      return;
    }
    downloadText(metaOf(slug).title + ".md", doc.body || "", "text/markdown");
    toast("已导出 Markdown");
  }
  function standaloneHTML(slug, body) {
    const meta = metaOf(slug);
    const rendered = window.KBMarkdown.render(stripH1(body), { slug });
    // mermaid 在导出文件里没有渲染库，退回源码块
    const tmp = document.createElement("div");
    tmp.innerHTML = rendered.html;
    tmp.querySelectorAll(".mmd").forEach((node) => {
      const idx = Number(node.getAttribute("data-idx"));
      const src = (rendered.mermaid && rendered.mermaid[idx]) || "";
      if (node.parentNode) node.parentNode.replaceChild(makePre(src), node);
    });
    const html = "<!DOCTYPE html>\n<html lang=\"zh-CN\"><head><meta charset=\"utf-8\">" +
      "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
      "<title>" + esc(meta.title) + "</title><style>" + EXPORT_CSS + "</style></head><body>" +
      "<article class=\"doc\"><h1>" + esc(meta.title) + "</h1>" +
      "<p class=\"meta\">" + esc(meta.projectName || "") + (meta.chars ? " · " + meta.chars.toLocaleString() + " 字" : "") +
      (meta.readMinutes ? " · 约 " + meta.readMinutes + " 分钟" : "") + "</p>" +
      tmp.innerHTML + "</article></body></html>";
    downloadText(safeName(meta.title) + ".html", html, "text/html");
    toast("已导出单文件 HTML");
  }
  function makePre(src) {
    const pre = document.createElement("pre");
    pre.className = "code";
    const code = document.createElement("code");
    code.textContent = src;
    pre.appendChild(code);
    return pre;
  }
  async function exportHTML(slug) {
    const doc = await getDoc(slug);
    if (!doc) { toast("文档加载失败"); return; }
    if (doc.format === "html") {
      downloadText(safeName(metaOf(slug).title) + ".html", doc.body || "", "text/html");
      toast("已导出 HTML 文档");
      return;
    }
    standaloneHTML(slug, doc.body || "");
  }
  const EXPORT_CSS = [
    "body{margin:0;background:#fff;color:#1a1d21;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;line-height:1.75}",
    ".doc{max-width:820px;margin:0 auto;padding:48px 28px 80px;font-size:15.5px}",
    ".doc h1{font-size:30px;line-height:1.3;margin:0 0 8px}",
    ".doc .meta{color:#8b95a4;font-size:12.5px;margin:0 0 28px}",
    ".doc h2{font-size:22px;margin:40px 0 12px;padding-bottom:6px;border-bottom:1px solid #e6e8eb}",
    ".doc h3{font-size:17px;margin:28px 0 10px}",
    ".doc p,.doc li{line-height:1.78}",
    ".doc a{color:#2563eb;text-decoration:none}",
    ".doc code{font-family:Consolas,Menlo,monospace;font-size:.9em;background:#f6f8fa;padding:1px 5px;border-radius:4px}",
    ".doc pre.code{background:#f6f8fa;border:1px solid #e6e8eb;border-radius:8px;padding:14px 16px;overflow:auto;font-size:13px;line-height:1.6}",
    ".doc pre.code code{background:none;padding:0;font-size:inherit}",
    ".doc table{width:100%;border-collapse:collapse;font-size:13.5px;margin:16px 0}",
    ".doc th,.doc td{border:1px solid #e6e8eb;padding:7px 10px;text-align:left}",
    ".doc th{background:#f7f8fa}",
    ".doc blockquote{margin:16px 0;padding:10px 16px;background:#f7f8fa;border-left:3px solid #2563eb;color:#59626f}",
    ".doc img{max-width:100%;height:auto}",
    ".doc hr{border:0;border-top:1px solid #e6e8eb;margin:28px 0}",
    "@media print{body{background:#fff}.doc{max-width:none;padding:0}}",
  ].join("");

  /* ---------------- 单篇菜单 ---------------- */
  function openSingleMenu(anchor, slug, exportOnly) {
    closeMenu();
    const el = document.createElement("div");
    el.className = "share-menu";
    el.innerHTML =
      (exportOnly ? "" : '<button type="button" data-share="link">复制分享链接</button>') +
      '<button type="button" data-share="md">导出 Markdown</button>' +
      '<button type="button" data-share="html">导出单文件 HTML</button>' +
      '<button type="button" data-share="print">打印 / 存为 PDF</button>';
    document.body.appendChild(el);
    state.menu = el;
    const r = anchor.getBoundingClientRect();
    const w = el.offsetWidth || 190;
    let left = Math.min(r.right - w, window.innerWidth - w - 12);
    left = Math.max(12, left);
    let top = r.bottom + 6;
    if (top + el.offsetHeight > window.innerHeight - 12) top = r.top - el.offsetHeight - 6;
    el.style.left = left + "px";
    el.style.top = Math.max(12, top) + "px";
    el.addEventListener("click", (e) => {
      const b = e.target.closest("[data-share]");
      if (!b) return;
      const act = b.getAttribute("data-share");
      closeMenu();
      if (act === "link") copyText(shareURL(slug));
      else if (act === "md") exportMarkdown(slug);
      else if (act === "html") exportHTML(slug);
      else if (act === "print") window.print();
    });
  }
  function closeMenu() {
    if (state.menu && state.menu.parentNode) state.menu.parentNode.removeChild(state.menu);
    state.menu = null;
  }

  /* ---------------- 批量 ---------------- */
  function orderedSlugs() {
    const site = window.KBApp && window.KBApp.site;
    if (!site) return [];
    return site.groups.flatMap((g) => g.docs);
  }

  function ensureDialog() {
    if (state.dialog && document.body.contains(state.dialog)) return state.dialog;
    const el = document.createElement("div");
    el.id = "shareModal";
    el.className = "share-modal";
    el.hidden = true;
    el.innerHTML =
      '<div class="share-box" role="dialog" aria-modal="true" aria-label="批量导出">' +
        '<header class="share-head"><span class="share-title">批量导出</span>' +
          '<button class="share-close" type="button" data-batch="close" aria-label="关闭">✕</button></header>' +
        '<div class="share-toolbar">' +
          '<select id="shareProject" aria-label="按项目筛选"></select>' +
          '<input id="shareSearch" type="search" placeholder="筛选标题…" autocomplete="off">' +
          '<button type="button" class="btn ghost sm" data-batch="all">全选当前</button>' +
          '<button type="button" class="btn ghost sm" data-batch="none">清空全部</button>' +
        '</div>' +
        '<div class="share-list" id="shareList"></div>' +
        '<footer class="share-foot">' +
          '<label class="share-opt"><input type="checkbox" id="shareHtml"> 附带单文件 HTML</label>' +
          '<span class="share-count" id="shareCount">已选 0 篇</span>' +
          '<span class="share-foot-spacer"></span>' +
          '<button type="button" class="btn ghost" data-batch="close">取消</button>' +
          '<button type="button" class="btn primary" data-batch="go">导出 ZIP</button>' +
        '</footer>' +
      '</div>';
    document.body.appendChild(el);
    state.dialog = el;

    const site = (window.KBApp && window.KBApp.site) || { projects: [] };
    const sel = $("#shareProject", el);
    sel.innerHTML = '<option value="all">全部项目</option>' +
      site.projects.map((p) => '<option value="' + esc(p.id) + '">' + esc(p.name) + "</option>").join("");

    sel.addEventListener("change", () => { state.project = sel.value; renderList(); });
    $("#shareSearch", el).addEventListener("input", (e) => {
      state.query = e.target.value.trim().toLowerCase();
      renderList();
    });
    el.addEventListener("click", (e) => {
      if (e.target === el) closeBatch();
      const b = e.target.closest("[data-batch]");
      if (!b) return;
      const act = b.getAttribute("data-batch");
      if (act === "close") closeBatch();
      else if (act === "all") selectVisible(true);
      else if (act === "none") { state.selected.clear(); renderList(); }
      else if (act === "go") doBatchExport();
    });
    el.addEventListener("change", (e) => {
      const c = e.target.closest("[data-slug]");
      if (!c) return;
      if (c.checked) state.selected.add(c.getAttribute("data-slug"));
      else state.selected.delete(c.getAttribute("data-slug"));
      updateCount();
    });
    return el;
  }

  function currentSlug() {
    return (window.KBApp && window.KBApp.currentSlug) || null;
  }

  function openBatch() {
    ensureDialog();
    const el = state.dialog;
    // 默认选中当前文档所属项目（在首页时选中全部）
    if (!state.selected.size) {
      const cur = currentSlug();
      const meta = cur ? metaOf(cur) : null;
      const list = orderedSlugs().filter((s) => !meta || metaOf(s).project === meta.project);
      list.forEach((s) => state.selected.add(s));
      if (meta) {
        const sel = $("#shareProject", el);
        if (sel) { sel.value = meta.project; state.project = meta.project; }
      }
    }
    el.hidden = false;
    document.body.classList.add("share-open");
    renderList();
    const inp = $("#shareSearch", el);
    if (inp) inp.focus();
  }
  function closeBatch() {
    if (!state.dialog) return;
    state.dialog.hidden = true;
    document.body.classList.remove("share-open");
  }

  function visibleSlugs() {
    return orderedSlugs().filter((slug) => {
      const m = metaOf(slug);
      if (state.project !== "all" && m.project !== state.project) return false;
      if (state.query && !(m.title || "").toLowerCase().includes(state.query)) return false;
      return true;
    });
  }
  function selectVisible(on) {
    visibleSlugs().forEach((s) => { if (on) state.selected.add(s); else state.selected.delete(s); });
    renderList();
  }

  function renderList() {
    const el = state.dialog;
    if (!el) return;
    const box = $("#shareList", el);
    const slugs = visibleSlugs();
    const site = (window.KBApp && window.KBApp.site) || { groups: [] };
    let html = "";
    for (const g of site.groups) {
      const docs = g.docs.filter((s) => slugs.includes(s));
      if (!docs.length) continue;
      html += '<div class="share-group"><div class="share-group-title">' + esc(g.projectName) +
        ' · ' + esc(g.title) + "</div>";
      for (const slug of docs) {
        const m = metaOf(slug);
        html += '<label class="share-row"><input type="checkbox" data-slug="' + esc(slug) + '"' +
          (state.selected.has(slug) ? " checked" : "") + ">" +
          '<span class="share-row-title">' + esc(m.title) + "</span>" +
          '<span class="share-row-meta">' + (m.chars || 0).toLocaleString() + " 字</span></label>";
      }
      html += "</div>";
    }
    box.innerHTML = html || '<div class="share-empty">没有匹配的文档</div>';
    updateCount();
  }
  function updateCount() {
    const n = $("#shareCount");
    if (n) n.textContent = "已选 " + state.selected.size + " 篇";
  }

  async function doBatchExport() {
    const slugs = Array.from(state.selected);
    if (!slugs.length) { toast("先勾选要导出的文档"); return; }
    const withHtml = !!($("#shareHtml") && $("#shareHtml").checked);
    const btn = $('[data-batch="go"]', state.dialog);
    if (btn) { btn.disabled = true; btn.textContent = "打包中…"; }
    try {
      const files = [];
      const index = ["# 知识库导出", "", "> 导出时间：" + new Date().toLocaleString("zh-CN"), "",
        "| 文档 | 项目 | 字数 |", "|---|---|---|"];
      for (const slug of slugs) {
        const doc = await getDoc(slug);
        if (!doc) continue;
        const meta = metaOf(slug);
        const dir = safeName(meta.projectName || "知识库") + "/" + safeName(groupTitleOf(meta) || "文档");
        const base = safeName(meta.title);
        const rel = dir + "/" + base + ".md";
        files.push({ name: rel, text: doc.body || "" });
        if (withHtml) files.push({ name: dir + "/" + base + ".html", text: htmlFileText(slug, doc.body || "") });
        index.push("| [" + meta.title + "](" + encodeURI(rel) + ") | " + (meta.projectName || "") + " | " + (meta.chars || 0).toLocaleString() + " |");
      }
      if (!files.length) { toast("没有可导出的文档"); return; }
      files.push({ name: "index.md", text: index.join("\n") + "\n" });
      downloadBlob("知识库导出-" + stamp() + ".zip", makeZip(files));
      toast("已导出 " + slugs.length + " 篇文档");
      closeBatch();
    } catch (e) {
      toast("导出失败：" + (e && e.message ? e.message : e));
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "导出 ZIP"; }
    }
  }

  function htmlFileText(slug, body) {
    const meta = metaOf(slug);
    const rendered = window.KBMarkdown.render(stripH1(body), { slug });
    const tmp = document.createElement("div");
    tmp.innerHTML = rendered.html;
    tmp.querySelectorAll(".mmd").forEach((node) => {
      const idx = Number(node.getAttribute("data-idx"));
      const src = (rendered.mermaid && rendered.mermaid[idx]) || "";
      if (node.parentNode) node.parentNode.replaceChild(makePre(src), node);
    });
    return "<!DOCTYPE html>\n<html lang=\"zh-CN\"><head><meta charset=\"utf-8\">" +
      "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
      "<title>" + esc(meta.title) + "</title><style>" + EXPORT_CSS + "</style></head><body>" +
      "<article class=\"doc\"><h1>" + esc(meta.title) + "</h1>" +
      "<p class=\"meta\">" + esc(meta.projectName || "") + (meta.chars ? " · " + meta.chars.toLocaleString() + " 字" : "") + "</p>" +
      tmp.innerHTML + "</article></body></html>";
  }

  /* ---------------- 最小 ZIP（store） ---------------- */
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function dosTime(d) {
    return ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff;
  }
  function dosDate(d) {
    return (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;
  }
  function makeZip(files) {
    const enc = new TextEncoder();
    const now = new Date();
    const time = dosTime(now), date = dosDate(now);
    const locals = [], centrals = [];
    let offset = 0;
    for (const f of files) {
      const name = enc.encode(f.name);
      const data = enc.encode(f.text);
      const crc = crc32(data);
      const local = new Uint8Array(30 + name.length + data.length);
      const dv = new DataView(local.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 0x0800, true);          // UTF-8 文件名
      dv.setUint16(8, 0, true);               // store
      dv.setUint16(10, time, true);
      dv.setUint16(12, date, true);
      dv.setUint32(14, crc, true);
      dv.setUint32(18, data.length, true);
      dv.setUint32(22, data.length, true);
      dv.setUint16(26, name.length, true);
      dv.setUint16(28, 0, true);
      local.set(name, 30);
      local.set(data, 30 + name.length);
      locals.push(local);

      const central = new Uint8Array(46 + name.length);
      const cv = new DataView(central.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, time, true);
      cv.setUint16(14, date, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, name.length, true);
      cv.setUint32(42, offset, true);
      central.set(name, 46);
      centrals.push(central);

      offset += local.length;
    }
    const cdSize = centrals.reduce((n, c) => n + c.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    return new Blob([...locals, ...centrals, end], { type: "application/zip" });
  }

  /* ---------------- 事件 ---------------- */
  function bind() {
    if (state.inited) return;
    state.inited = true;
    document.addEventListener("click", (e) => {
      if (state.menu && !e.target.closest(".share-menu") && !e.target.closest("[data-act='share']")) closeMenu();
      const open = e.target.closest("[data-open-export]");
      if (open) { e.preventDefault(); openBatch(); }
    }, true);
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (state.menu) { closeMenu(); return; }
      if (state.dialog && !state.dialog.hidden) closeBatch();
    });
    const main = $("#main");
    if (main) main.addEventListener("scroll", () => { if (state.menu) closeMenu(); }, { passive: true });
  }

  window.KBExport = {
    openSingleMenu,
    openBatch,
    exportMarkdown,
    exportHTML,
    closeMenu,
    closeBatch,
    __makeZip: makeZip,
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
  else bind();
})();
