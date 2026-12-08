/* ============================================================
   站内对话框：替代浏览器 alert / confirm / prompt
   用法：KBDialog.alert(msg) / confirm(msg) / prompt(msg, default)
   返回 Promise；confirm -> boolean，prompt -> string|null
   ============================================================ */
(function () {
  "use strict";

  let chain = Promise.resolve();
  let current = null;

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function open(opts) {
    const run = () => new Promise((resolve) => {
      const mask = el("div", "kb-dialog-mask");
      const box = el("div", "kb-dialog");
      box.setAttribute("role", "dialog");
      box.setAttribute("aria-modal", "true");

      const title = el("h3", "kb-dialog-title", opts.title || (opts.type === "prompt" ? "请输入" : opts.type === "confirm" ? "请确认" : "提示"));
      const msg = el("div", "kb-dialog-msg", opts.message || "");
      box.appendChild(title);
      box.appendChild(msg);

      let input = null;
      if (opts.type === "prompt") {
        input = el("input", "kb-dialog-input");
        input.type = opts.inputType || "text";
        input.value = opts.defaultValue || "";
        input.placeholder = opts.placeholder || "";
        input.autocomplete = "off";
        box.appendChild(input);
      }

      const actions = el("div", "kb-dialog-actions");
      const cancel = el("button", "btn ghost sm", opts.cancelText || "取消");
      cancel.type = "button";
      const ok = el("button", "btn primary sm", opts.okText || "确定");
      ok.type = "button";
      if (opts.type !== "alert") actions.appendChild(cancel);
      actions.appendChild(ok);
      box.appendChild(actions);
      mask.appendChild(box);
      document.body.appendChild(mask);

      const prevFocus = document.activeElement;
      const close = (value) => {
        document.removeEventListener("keydown", onKey, true);
        if (mask.parentNode) mask.parentNode.removeChild(mask);
        current = null;
        try { if (prevFocus && prevFocus.focus) prevFocus.focus(); } catch (e) { /* 忽略 */ }
        resolve(value);
      };
      const confirmValue = () => close(opts.type === "prompt" ? (input ? input.value : "") : opts.type === "confirm" ? true : undefined);
      const cancelValue = () => close(opts.type === "prompt" ? null : opts.type === "confirm" ? false : undefined);
      const onKey = (e) => {
        if (!document.body.contains(mask)) return;
        if (e.key === "Escape") { e.preventDefault(); cancelValue(); }
        else if (e.key === "Enter" && (opts.type !== "prompt" || document.activeElement === input)) { e.preventDefault(); confirmValue(); }
      };
      cancel.addEventListener("click", cancelValue);
      ok.addEventListener("click", confirmValue);
      document.addEventListener("keydown", onKey, true);

      current = mask;
      setTimeout(() => {
        try {
          if (input) { input.focus(); input.select(); }
          else ok.focus();
        } catch (e) { /* 忽略 */ }
      }, 20);
    });
    const p = chain.then(run);
    chain = p.then(() => {}, () => {});
    return p;
  }

  window.KBDialog = {
    alert(message, options) { return open(Object.assign({ type: "alert", message }, options || {})); },
    confirm(message, options) { return open(Object.assign({ type: "confirm", message }, options || {})); },
    prompt(message, defaultValue, options) { return open(Object.assign({ type: "prompt", message, defaultValue }, options || {})); },
    get open() { return !!current; },
  };
})();
