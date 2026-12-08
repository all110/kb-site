/* ============================================================
   YonData 面试知识库 — 文档评论（本地保存）
   评论存在本机 localStorage，不依赖后端；可导出 Markdown 粘回源文档。
   ============================================================ */
(function () {
  "use strict";

  const $ = (sel, root) => (root || document).querySelector(sel);
  const KEY = "kb:comments";           // { [slug]: [{id, quote, body, ts, resolved}] }
  const MAX_QUOTE = 240;

  const state = {
    slug: null,
    quote: "",
    open: false,
  };
  let pendingExport = null;   // { title, name, text }

  const esc = (s) =>
    String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  /* ---------------- 存储 ---------------- */
  function loadAll() {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) || "{}");
      return v && typeof v === "object" ? v : {};
    } catch (e) {
      return {};
    }
  }
  function saveAll(all) {
    try {
      localStorage.setItem(KEY, JSON.stringify(all));
      return true;
    } catch (e) {
      toast("保存失败：本地存储可能已满");
      return false;
    }
  }
  function listOf(slug) {
    const all = loadAll();
    return Array.isArray(all[slug]) ? all[slug] : [];
  }
  function countUnresolved(slug) {
    return listOf(slug).filter((c) => !c.resolved).length;
  }

  /* ---------------- 小工具 ---------------- */
  function toast(msg) {
    let el = $(".toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "toast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove("show"), 1800);
  }

  function nowText(ts) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) +
      " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }

  function docTitle(slug) {
    const d = window.KB_CONTENT && window.KB_CONTENT.docs && window.KB_CONTENT.docs[slug];
    return d ? d.title : slug;
  }
  function docSource(slug) {
    const d = window.KB_CONTENT && window.KB_CONTENT.docs && window.KB_CONTENT.docs[slug];
    return d ? d.source : "";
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

  /* ---------------- 定位引用 ---------------- */
  function locateQuote(quote) {
    const content = $("#content");
    const area = $("#scroll");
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
        area.scrollTo({
          top: rect.top - area.getBoundingClientRect().top + area.scrollTop - 96,
          behavior: "smooth",
        });
        // Chrome 的 Highlight API 可用时，给原文上一个短暂高亮，不改 DOM
        try {
          if (window.Highlight && CSS && CSS.highlights) {
            CSS.highlights.set("kb-cmt-hit", new Highlight(range));
            setTimeout(() => CSS.highlights.delete("kb-cmt-hit"), 2200);
          }
        } catch (e) { /* 不支持就算了 */ }
        return true;
      }
    }
    return false;
  }

  /* ---------------- 渲染 ---------------- */
  function renderBadge() {
    const btn = $("#cmtBtn");
    const badge = $("#cmtBadge");
    if (!btn) return;
    if (!state.slug) {
      btn.disabled = true;
      btn.title = "打开一篇文档后可以评论";
      if (badge) badge.hidden = true;
      return;
    }
    btn.disabled = false;
    btn.title = "文档评论（保存在本机浏览器）";
    const n = countUnresolved(state.slug);
    if (badge) {
      badge.textContent = String(n);
      badge.hidden = n === 0;
    }
  }

  function renderList() {
    const box = $("#cmtList");
    if (!box) return;
    const items = listOf(state.slug).slice().sort((a, b) => (a.resolved ? 1 : 0) - (b.resolved ? 1 : 0) || b.ts - a.ts);
    $("#cmtCount").textContent = String(items.filter((c) => !c.resolved).length);
    $("#cmtCount").hidden = items.filter((c) => !c.resolved).length === 0;

    if (!items.length) {
      box.innerHTML = '<div class="cmt-empty"><div class="cmt-empty-ic">💬</div>' +
        "<p>这篇文档还没有评论。</p>" +
        "<p class=\"cmt-empty-tip\">可以先在正文里选中一段文字，再点「引用选中文字」。</p></div>";
      return;
    }

    box.innerHTML = items.map((c) => {
      const quote = c.quote
        ? `<button type="button" class="cmt-quote-b" data-act="locate" data-id="${esc(c.id)}" title="定位到原文">
             <span class="cmt-quote-mark">“</span>${esc(c.quote)}<span class="cmt-quote-mark">”</span>
           </button>`
        : "";
      return '<article class="cmt-item' + (c.resolved ? " resolved" : "") + '" data-id="' + esc(c.id) + '">' +
        quote +
        '<div class="cmt-body">' + esc(c.body).replace(/\n/g, "<br>") + "</div>" +
        '<div class="cmt-meta">' +
          '<span class="cmt-time">' + nowText(c.ts) + "</span>" +
          (c.resolved ? '<span class="cmt-state">已解决</span>' : "") +
          '<span class="cmt-acts">' +
            '<button type="button" class="cmt-link" data-act="resolve" data-id="' + esc(c.id) + '">' +
              (c.resolved ? "重新打开" : "标为已解决") + "</button>" +
            '<button type="button" class="cmt-link" data-act="copy" data-id="' + esc(c.id) + '">复制</button>' +
            '<button type="button" class="cmt-link danger" data-act="del" data-id="' + esc(c.id) + '">删除</button>' +
          "</span>" +
        "</div>" +
      "</article>";
    }).join("");
  }

  function renderAll() {
    const titleEl = $("#cmtDocTitle");
    if (titleEl) titleEl.textContent = state.slug ? docTitle(state.slug) : "文档评论";
    renderBadge();
    renderList();
    const exportsAllowed = !!state.slug;
    ["#cmtExport", "#cmtClear"].forEach((sel) => {
      const b = $(sel);
      if (b) b.disabled = !exportsAllowed;
    });
  }

  /* ---------------- 面板 ---------------- */
  function openPanel(prefillQuote) {
    if (!state.slug) { toast("先打开一篇文档"); return; }
    const panel = $("#cmtPanel");
    if (!panel) return;
    state.open = true;
    panel.classList.add("open");
    panel.setAttribute("aria-hidden", "false");
    document.body.classList.add("cmt-open");
    $("#cmtBtn").setAttribute("aria-expanded", "true");

    // 传了字符串就按它来（空串表示清掉引用），没传才去读当前选区
    if (typeof prefillQuote === "string") setQuote(prefillQuote);
    else {
      const q = selectionInContent();
      if (q) setQuote(q);
    }
    renderAll();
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
    const btn = $("#cmtBtn");
    if (btn) btn.setAttribute("aria-expanded", "false");
  }

  function setQuote(text) {
    state.quote = text || "";
    const chip = $("#cmtQuote");
    const txt = $("#cmtQuoteText");
    if (!chip || !txt) return;
    if (state.quote) {
      chip.hidden = false;
      txt.textContent = state.quote;
    } else {
      chip.hidden = true;
      txt.textContent = "";
    }
  }

  /* ---------------- 增删改 ---------------- */
  function addComment() {
    const input = $("#cmtInput");
    if (!state.slug || !input) return;
    const body = input.value.trim();
    if (!body) { toast("先写点什么"); input.focus(); return; }
    const all = loadAll();
    const arr = Array.isArray(all[state.slug]) ? all[state.slug] : (all[state.slug] = []);
    arr.push({
      id: "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      quote: state.quote || "",
      body: body,
      ts: Date.now(),
      resolved: false,
    });
    if (!saveAll(all)) return;
    input.value = "";
    setQuote("");
    renderAll();
    toast("已添加评论（仅保存在本机）");
    input.focus();
  }

  function updateComment(id, fn) {
    const all = loadAll();
    const arr = all[state.slug];
    if (!Array.isArray(arr)) return;
    const c = arr.find((x) => x.id === id);
    if (!c) return;
    fn(c);
    saveAll(all);
    renderAll();
  }

  function deleteComment(id) {
    const all = loadAll();
    const arr = all[state.slug];
    if (!Array.isArray(arr)) return;
    all[state.slug] = arr.filter((x) => x.id !== id);
    if (!all[state.slug].length) delete all[state.slug];
    saveAll(all);
    renderAll();
    toast("已删除");
  }

  function copyComment(id) {
    const c = listOf(state.slug).find((x) => x.id === id);
    if (!c) return;
    const text = (c.quote ? "「" + c.quote + "」\n" : "") + c.body;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        () => toast("已复制"),
        () => toast("复制失败，请手动选择")
      );
    } else {
      toast("当前环境不支持自动复制");
    }
  }

  /* ---------------- 导出 ---------------- */
  function commentBlock(c, idx) {
    return "### " + idx + ". " + (c.quote ? "引用「" + c.quote + "」" : "评论") + "\n\n" +
      c.body + "\n\n" +
      "- 时间：" + nowText(c.ts) + "\n" +
      "- 状态：" + (c.resolved ? "已解决" : "未解决") + "\n";
  }

  function exportDoc(slug) {
    const items = listOf(slug);
    if (!items.length) { toast("这篇文档还没有评论"); return; }
    const head = "# 文档评论：" + docTitle(slug) + "\n\n" +
      "> 源文件：`" + (docSource(slug) || slug) + "`\n" +
      "> 导出时间：" + nowText(Date.now()) + "\n\n" +
      "---\n\n";
    const body = items
      .slice()
      .sort((a, b) => a.ts - b.ts)
      .map((c, i) => commentBlock(c, i + 1))
      .join("\n");
    showExport("导出本文评论", "评论-" + slug + ".md", head + body);
  }

  function exportAll() {
    const all = loadAll();
    const slugs = Object.keys(all).filter((s) => Array.isArray(all[s]) && all[s].length);
    if (!slugs.length) { toast("还没有任何评论"); return; }
    let out = "# 知识库评论汇总\n\n> 导出时间：" + nowText(Date.now()) + "\n\n---\n\n";
    slugs.forEach((slug) => {
      out += "## " + docTitle(slug) + "\n\n> 源文件：`" + (docSource(slug) || slug) + "`\n\n";
      out += all[slug].slice().sort((a, b) => a.ts - b.ts).map((c, i) => commentBlock(c, i + 1)).join("\n");
      out += "\n---\n\n";
    });
    showExport("导出全部评论", "知识库评论汇总.md", out);
  }

  /* 先给预览框：下载被拦截时还能复制 */
  function showExport(title, name, text) {
    pendingExport = { title: title, name: name, text: text };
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
      navigator.clipboard.writeText(text).then(
        () => toast("已复制全部"),
        () => fallbackCopy(text)
      );
    } else {
      fallbackCopy(text);
    }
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
    } catch (e) { /* 继续走手选 */ }
    // 剪贴板被禁用时，至少把导出框里的内容全选，让用户按 Ctrl+C
    const box = $("#cmtExportText");
    const modal = $("#cmtExportBox");
    if (box && modal && !modal.hidden) {
      box.focus();
      box.select();
      toast("已全选，按 Ctrl+C 复制");
    } else {
      toast("复制失败，请手动选择");
    }
  }

  function download(name, text) {
    try {
      const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
      if (window.navigator && window.navigator.msSaveOrOpenBlob) {
        window.navigator.msSaveOrOpenBlob(blob, name);
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name.replace(/[\\/:*?"<>|]/g, "-");
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 3000);
    } catch (e) {
      toast("下载失败，请用「复制全部」");
    }
  }

  async function clearDoc() {
    const n = listOf(state.slug).length;
    if (!n) { toast("这篇文档还没有评论"); return; }
    if (!(await KBDialog.confirm("确定清空《" + docTitle(state.slug) + "》的 " + n + " 条评论吗？此操作不可撤销。"))) return;
    const all = loadAll();
    delete all[state.slug];
    saveAll(all);
    renderAll();
    toast("已清空本文评论");
  }

  /* ---------------- 事件 ---------------- */
  function bind() {
    const btn = $("#cmtBtn");
    if (btn) {
      btn.addEventListener("click", () => {
        if (state.open) closePanel();
        else openPanel();
      });
    }
    // 正文右键：直接打开评论，选中文字自动带成引用
    const contentEl = $("#content");
    if (contentEl) {
      contentEl.addEventListener("contextmenu", (e) => {
        if (!state.slug) return;
        if (e.target.closest("textarea, input, a, .cmt-modal")) return;
        if ($("#editor")) return;   // 编辑正文时不抢右键
        const q = selectionInContent();
        // 代码块里没选中东西时保留浏览器菜单：复制代码比评论更常用
        if (!q && e.target.closest("pre, code")) return;
        e.preventDefault();
        // 传空串也要传：面板里残留的上一条引用要清掉
        openPanel(q);
      });
    }

    const close = $("#cmtClose");
    if (close) close.addEventListener("click", closePanel);

    const add = $("#cmtAdd");
    if (add) add.addEventListener("click", addComment);

    const input = $("#cmtInput");
    if (input) {
      input.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          addComment();
        }
      });
    }

    const pick = $("#cmtPickSel");
    if (pick) {
      pick.addEventListener("click", () => {
        const q = selectionInContent();
        if (q) { setQuote(q); toast("已引用选中文字"); }
        else toast("先在正文里选中一段文字");
      });
    }
    const qClear = $("#cmtQuoteClear");
    if (qClear) qClear.addEventListener("click", () => setQuote(""));

    const list = $("#cmtList");
    if (list) {
      list.addEventListener("click", (e) => {
        const b = e.target.closest("[data-act]");
        if (!b) return;
        const id = b.getAttribute("data-id");
        const act = b.getAttribute("data-act");
        if (act === "resolve") updateComment(id, (c) => { c.resolved = !c.resolved; });
        else if (act === "del") deleteComment(id);
        else if (act === "copy") copyComment(id);
        else if (act === "locate") {
          const c = listOf(state.slug).find((x) => x.id === id);
          if (c && c.quote && !locateQuote(c.quote)) toast("正文里没找到这段引用（文档可能已修改）");
        }
      });
    }

    const ex = $("#cmtExport");
    if (ex) ex.addEventListener("click", () => exportDoc(state.slug));
    const exAll = $("#cmtExportAll");
    if (exAll) exAll.addEventListener("click", exportAll);
    const clr = $("#cmtClear");
    if (clr) clr.addEventListener("click", clearDoc);

    const exBox = $("#cmtExportBox");
    if (exBox) {
      exBox.addEventListener("click", (e) => { if (e.target === exBox) closeExport(); });
    }
    const exClose = $("#cmtExportClose");
    if (exClose) exClose.addEventListener("click", closeExport);
    const exDl = $("#cmtExportDl");
    if (exDl) {
      exDl.addEventListener("click", () => {
        if (pendingExport) download(pendingExport.name, pendingExport.text);
      });
    }
    const exCopy = $("#cmtExportCopy");
    if (exCopy) {
      exCopy.addEventListener("click", () => copyText(pendingExport ? pendingExport.text : ""));
    }

    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      const box = $("#cmtExportBox");
      if (box && !box.hidden) { closeExport(); return; }
      if (state.open) closePanel();
    });

    // 多标签页同步
    window.addEventListener("storage", (e) => {
      if (e.key === KEY) renderAll();
    });

    // 路由切换：app.js 在打开文档 / 回首页时派发
    document.addEventListener("kb:doc", (e) => {
      const slug = e.detail && e.detail.slug ? e.detail.slug : null;
      const changed = slug !== state.slug;
      state.slug = slug;
      if (changed) {
        setQuote("");
        const input = $("#cmtInput");
        if (input) input.value = "";
      }
      if (!slug && state.open) closePanel();
      renderAll();
    });
  }

  function init() {
    bind();
    // app.js 可能先跑完 route()，这里用正文上的 data-slug 兜底
    const content = $("#content");
    const slug = content && content.getAttribute("data-slug");
    state.slug = slug || null;
    renderAll();
  }

  window.KBComments = {
    open: () => openPanel(),
    close: closePanel,
    countFor: countUnresolved,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
