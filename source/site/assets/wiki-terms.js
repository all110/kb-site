/* ============================================================
   术语自动标注
   渲染完文档后，把正文里命中术语表的专业词汇标成蓝色链接，
   右上角带一个小链接图标；点击跳到对应知识文档。

   · 按正文阅读顺序标注，每个位置取最长匹配（长词优先）
   · 只处理文本节点，跳过代码、链接、标题、摘要、评论高亮等区域
   · 同一术语只标一次，同一目标文档最多 3 次，单篇最多 24 个
   ============================================================ */
(function () {
  "use strict";

  const MAX_LINKS = 24;
  const MAX_PER_TARGET = 3;
  const SKIP = [
    "pre", "code", "a", "mark", "script", "style", "svg",
    ".kb-term", ".mmd", ".doc-head", ".doc-summary", ".doc-tools",
    ".pager-card", ".cmt-anchor", "h1", "h2", "h3", "h4",
  ].join(",");

  function targetTitle(slug) {
    const m = window.KBApp && window.KBApp.docsMeta && window.KBApp.docsMeta[slug];
    return (m && m.title) || slug.replace(/-/g, " ");
  }

  function makeMatcher(term) {
    if (!/[A-Za-z0-9]/.test(term)) {
      return (text) => {
        const i = text.indexOf(term);
        return i >= 0 ? { index: i, text: term } : null;
      };
    }
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // 英文/数字术语要求词边界，避免 Java 命中 JavaScript、GC 命中 G1GC
    const re = new RegExp("(?<![A-Za-z0-9_])(" + escaped + ")(?![A-Za-z0-9_])", "i");
    return (text) => {
      const m = re.exec(text);
      return m ? { index: m.index, text: m[1] } : null;
    };
  }

  function apply(root, slug) {
    if (!root || !window.KB_GLOSSARY || !window.KB_GLOSSARY.length) return;

    const items = window.KB_GLOSSARY
      .filter((e) => e && e.t && e.s)
      .map((e) => ({ term: e.t, slug: e.s, match: makeMatcher(e.t) }));

    const nodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        if (p.closest(SKIP)) return NodeFilter.FILTER_REJECT;
        return node.nodeValue && node.nodeValue.trim()
          ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    while (walker.nextNode()) nodes.push(walker.currentNode);
    if (!nodes.length) return;

    const usedTerms = new Set();
    const targetCount = Object.create(null);
    let total = 0;

    for (const startNode of nodes) {
      let node = startNode;
      while (node && node.parentNode && total < MAX_LINKS) {
        const text = node.nodeValue || "";
        let best = null;
        for (const item of items) {
          if (item.slug === slug) continue;
          if (usedTerms.has(item.term)) continue;
          if ((targetCount[item.slug] || 0) >= MAX_PER_TARGET) continue;
          const m = item.match(text);
          if (!m) continue;
          if (!best ||
              m.text.length > best.m.text.length ||
              (m.text.length === best.m.text.length && m.index < best.m.index)) {
            best = { item: item, m: m };
          }
        }
        if (!best) break;

        const { item, m } = best;
        const after = node.splitText(m.index + m.text.length);
        const mid = node.splitText(m.index);
        const a = document.createElement("a");
        a.className = "kb-term";
        a.href = "#/doc/" + encodeURIComponent(item.slug);
        a.title = "跳转到：" + targetTitle(item.slug);
        a.setAttribute("data-term", item.term);
        mid.parentNode.insertBefore(a, mid);
        a.appendChild(mid);

        usedTerms.add(item.term);
        targetCount[item.slug] = (targetCount[item.slug] || 0) + 1;
        total++;
        node = after;             // 继续扫描同一段文本的剩余部分
      }
    }
  }

  window.KBTerms = { apply: apply };
})();
