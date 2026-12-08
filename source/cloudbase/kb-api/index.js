/* ============================================================
   求职知识库 — CloudBase HTTP Function（/api）
   与本地 tools/wiki_server.py 同一套接口：
     /site /nav /doc/<slug> /search /ask
     /progress /progress/<slug>
     /comments /comments/<slug> [/<id>]
   /export/comments/<slug>
   文档内容来自同目录 content.json（部署前由构建脚本生成）；
   阅读进度与评论存 CloudBase 文档数据库（kb_progress / kb_comments）。
   ============================================================ */
"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");

const CONTENT = JSON.parse(fs.readFileSync(path.join(__dirname, "content.json"), "utf8"));

/* ---------------- 内容索引 ---------------- */
const stripMd = (md) => String(md)
  .replace(/<!--\s*kb:html\s*-->([\s\S]*?)<!--\s*\/kb:html\s*-->/gi, (_, h) => stripHtml(h))
  .replace(/<!--[\s\S]*?-->/g, " ")
  .replace(/```[\s\S]*?```/g, " ")
  .replace(/`([^`]*)`/g, "$1")
  .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
  .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
  .replace(/^#{1,6}\s*/gm, "")
  .replace(/[>*_~|]/g, " ")
  .replace(/\s+/g, " ")
  .trim();

const stripHtml = (html) => String(html || "")
  .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
  .replace(/<[^>]+>/g, " ")
  .replace(/&[a-z#0-9]+;/gi, " ")
  .replace(/\s+/g, " ")
  .trim();

const headingsOf = (md) => String(md).split(/\r?\n/)
  .map((line) => {
    const m = line.match(/^(#{1,4})\s+(.*)$/);
    return m ? { level: m[1].length, text: m[2].trim() } : null;
  })
  .filter(Boolean);

for (const doc of Object.values(CONTENT.docs)) {
  doc.plain = doc.format === "html" ? stripHtml(doc.body || "") : stripMd(doc.body || "");
  doc.headings = headingsOf(doc.body || "");
  if (!doc.readMinutes) doc.readMinutes = Math.max(1, Math.round(doc.plain.length / 400));
}

const docsMeta = {};
for (const [slug, d] of Object.entries(CONTENT.docs)) {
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
    readMinutes: d.readMinutes,
  };
}

const linearOrder = () => CONTENT.groups.flatMap((g) => g.docs);

/* ---------------- 检索 ---------------- */
const escapeReg = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function snippet(plain, q, width = 100) {
  const idx = String(plain).toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return plain.slice(0, width) + (plain.length > width ? "…" : "");
  const start = Math.max(0, idx - Math.floor(width / 2));
  const end = Math.min(plain.length, idx + q.length + Math.floor(width / 2));
  return (start ? "…" : "") + plain.slice(start, end) + (end < plain.length ? "…" : "");
}

function searchDocs(q, limit = 20, docs = CONTENT.docs) {
  q = String(q || "").trim();
  if (!q) return [];
  const terms = q.split(/\s+/).filter(Boolean);
  const out = [];
  for (const [slug, doc] of Object.entries(docs)) {
    const hay = doc.plain.toLowerCase();
    const title = doc.title.toLowerCase();
    const heads = doc.headings.map((h) => h.text).join(" ").toLowerCase();
    let score = 0;
    for (const t of terms) {
      const re = new RegExp(escapeReg(t.toLowerCase()), "g");
      score += (title.match(re) || []).length * 8;
      score += (heads.match(re) || []).length * 3;
      score += (hay.match(re) || []).length;
    }
    if (score > 0) {
      out.push({
        slug,
        title: doc.title,
        project: doc.project,
        projectName: doc.projectName,
        section: doc.section,
        subgroup: doc.subgroup,
        snippet: snippet(doc.plain, q),
        score,
      });
    }
  }
  out.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  return out.slice(0, Math.max(1, Math.min(Number(limit) || 20, 50)));
}

function ask(q) {
  const hits = searchDocs(q, 5);
  if (!hits.length) {
    return { question: q, answer: `没有找到与「${q}」相关的段落，换个关键词试试。`, refs: [], mode: "retrieval" };
  }
  return {
    question: q,
    answer: `在 ${hits.length} 篇文档中找到与「${q}」相关的内容，下面按相关度排序。`,
    refs: hits.map((h) => ({ slug: h.slug, title: h.title, snippet: h.snippet, score: h.score })),
    mode: "retrieval",
  };
}

/* ---------------- 数据库（CloudBase PostgreSQL，app.rdb()） ---------------- */
let pg = null;
function rdb() {
  if (pg) return pg;
  // 必需的环境变量（部署时注入，不要写进代码）：
  //   TCB_ENV           环境 ID
  //   CLOUDBASE_APIKEY  CloudBase 环境级 API Key（service_role，绕过 RLS）
  const tcb = require("@cloudbase/node-sdk");
  const app = tcb.init({
    env: process.env.TCB_ENV || CONTENT.envId,
    accessKey: process.env.CLOUDBASE_APIKEY,
  });
  pg = app.rdb();
  return pg;
}

const PROGRESS = "kb_progress";
const COMMENTS = "kb_comments";
const NOTES = "kb_notes";
const DOCS = "kb_docs";
const DRAFTS = "kb_drafts";
const IMAGES = "kb_images";

function rows(res, what) {
  if (res && res.error) throw new Error(`${what}: ${res.error.message || JSON.stringify(res.error)}`);
  return (res && res.data) || [];
}

async function allProgress() {
  const data = rows(await rdb().from(PROGRESS).select("*").limit(1000), "progress");
  const out = {};
  for (const r of data) {
    out[r.slug] = { top: r.top || 0, progress: r.progress || 0, done: !!r.done, ts: Number(r.ts) || 0 };
  }
  return out;
}

async function getProgress(slug) {
  const data = rows(await rdb().from(PROGRESS).select("*").eq("slug", slug).limit(1), "progress");
  const r = data[0];
  if (!r) return { top: 0, progress: 0, done: false };
  return { top: r.top || 0, progress: r.progress || 0, done: !!r.done, ts: Number(r.ts) || 0 };
}

async function setProgress(slug, data) {
  rows(await rdb().from(PROGRESS).upsert({
    slug,
    top: Math.max(0, Number(data.top) || 0),
    progress: Math.max(0, Math.min(1, Number(data.progress) || 0)),
    done: !!data.done,
    ts: Date.now(),
  }, { onConflict: "slug" }).select(), "progress");
}

async function getNote(slug) {
  const data = rows(await rdb().from(NOTES).select("*").eq("slug", slug).limit(1), "note");
  const r = data[0];
  if (!r) return { body: "", updatedAt: 0 };
  return { body: r.body || "", updatedAt: Date.parse(r.updated_at) || 0 };
}

async function saveNote(slug, body) {
  const updatedAt = new Date().toISOString();
  rows(await rdb().from(NOTES).upsert({ slug, body, updated_at: updatedAt }, { onConflict: "slug" }).select(), "note save");
  return Date.parse(updatedAt) || Date.now();
}

async function listComments(slug) {
  let q = rdb().from(COMMENTS).select("*");
  if (slug) q = q.eq("slug", slug);
  const data = rows(await q.order("ts", { ascending: true }).limit(1000), "comments");
  return data.map((r) => ({
    id: String(r.id), slug: r.slug, quote: r.quote || "", body: r.body || "", anchor: r.anchor || null, resolved: !!r.resolved, ts: Number(r.ts) || 0,
  }));
}

function stripTag(html, tag) {
  let out = String(html || "");
  let lower = out.toLowerCase();
  for (;;) {
    const at = lower.indexOf("<" + tag);
    if (at < 0) break;
    let end = lower.indexOf(">", at);
    if (end < 0) { out = out.slice(0, at); break; }
    end += 1;
    const closeAt = lower.indexOf("</" + tag, at + 1);
    const nextOpen = lower.indexOf("<" + tag, at + 1);
    if (closeAt >= 0 && (nextOpen < 0 || closeAt < nextOpen)) {
      const closeEnd = lower.indexOf(">", closeAt);
      end = closeEnd >= 0 ? closeEnd + 1 : lower.length;
    }
    out = out.slice(0, at) + out.slice(end);
    lower = out.toLowerCase();
  }
  return out;
}

function sanitizeComment(html) {
  let out = String(html || "");
  ["script", "style", "iframe", "object", "embed", "link", "meta"].forEach((tag) => {
    out = stripTag(out, tag);
  });
  out = out.replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  out = out.replace(/javascript:/gi, "");
  return out.slice(0, 8000);
}

async function addComment(slug, quote, body, anchor) {
  const ts = Date.now();
  const clean = sanitizeComment(body);
  const row = { slug, quote: quote || "", body: clean, resolved: false, ts };
  if (anchor && typeof anchor === "object") row.anchor = anchor;
  const data = rows(await rdb().from(COMMENTS).insert(row).select(), "comment insert");
  const r = data[0] || {};
  return { id: String(r.id), slug, quote: quote || "", body: clean, anchor: row.anchor || null, resolved: false, ts };
}

async function updateComment(slug, id, patch) {
  const up = {};
  if (patch && "resolved" in patch) up.resolved = !!patch.resolved;
  if (patch && typeof patch.body === "string") up.body = sanitizeComment(patch.body);
  if (!Object.keys(up).length) return;
  rows(await rdb().from(COMMENTS).update(up).eq("id", Number(id)).select(), "comment update");
}

async function deleteComment(id) {
  rows(await rdb().from(COMMENTS).delete().eq("id", Number(id)).select(), "comment delete");
}

async function listPrivateSources() {
  const books = rows(await rdb().from("kb_private_books").select("*").order("sort", { ascending: true }).limit(100), "private books");
  const docs = rows(await rdb().from("kb_private_docs").select("slug,book_id,title,sort").order("sort", { ascending: true }).limit(2000), "private docs");
  return books.map((b) => ({
    id: b.id,
    name: b.name,
    docs: docs.filter((d) => d.book_id === b.id).map((d) => ({ slug: d.slug, title: d.title })),
  }));
}

async function getPrivateDocBody(slug) {
  const data = rows(await rdb().from("kb_private_docs").select("slug,title,body").eq("slug", slug).limit(1), "private doc");
  return data[0] || null;
}

async function getPublished(slug) {
  const data = rows(await rdb().from(DOCS).select("*").eq("slug", slug).limit(1), "published doc");
  return data[0] || null;
}

async function publishDoc(slug, body, updatedBy, doc) {
  const row = {
    slug,
    body: String(body || "").slice(0, 500000),
    updated_at: new Date().toISOString(),
    updated_by: updatedBy || "editor",
  };
  if (doc && typeof doc === "object" && JSON.stringify(doc).length < 2000000) row.doc = doc;
  rows(await rdb().from(DOCS).upsert(row, { onConflict: "slug" }).select(), "publish doc");
}

function docText(node) {
  if (!node) return "";
  if (node.type === "text") return node.text || "";
  if (node.type === "codeBlock" || node.type === "mermaid") {
    const code = node.type === "codeBlock"
      ? (node.content || []).map((c) => c.text || "").join("")
      : ((node.attrs && node.attrs.code) || "");
    return " " + code + " ";
  }
  return (node.content || []).map(docText).join(" ");
}

async function unpublishDoc(slug) {
  rows(await rdb().from(DOCS).delete().eq("slug", slug).select(), "unpublish doc");
}

async function getDraft(slug) {
  const data = rows(await rdb().from(DRAFTS).select("*").eq("slug", slug).limit(1), "draft");
  const r = data[0];
  if (!r) return null;
  return { body: r.body || "", doc: r.doc || null, updatedAt: Date.parse(r.updated_at) || null };
}

async function saveDraft(slug, body, doc) {
  const row = { slug, body: String(body || "").slice(0, 500000), updated_at: new Date().toISOString() };
  if (doc && typeof doc === "object" && JSON.stringify(doc).length < 2000000) row.doc = doc;
  rows(await rdb().from(DRAFTS).upsert(row, { onConflict: "slug" }).select(), "save draft");
}

async function deleteDraft(slug) {
  rows(await rdb().from(DRAFTS).delete().eq("slug", slug).select(), "delete draft");
}

function newImageId() {
  return "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

async function saveImage(mime, data) {
  const id = newImageId();
  rows(await rdb().from(IMAGES).insert({ id, mime, data }).select(), "save image");
  return id;
}

async function getImage(id) {
  const data = rows(await rdb().from(IMAGES).select("*").eq("id", id).limit(1), "image");
  return data[0] || null;
}

function headerOf(event, name) {
  const h = event.headers || {};
  const key = Object.keys(h).find((k) => k.toLowerCase() === name);
  return key ? String(h[key] || "") : "";
}

function checkPublishKey(event) {
  const expected = String(process.env.KB_PUBLISH_KEY || "");
  if (!expected) return "disabled";
  let given = headerOf(event, "x-publish-key");
  if (!given) given = headerOf(event, "authorization").replace(/^Bearer\s+/i, "");
  return given && given === expected ? "ok" : "bad";
}

/* ---------------- Auth（CloudBase Auth，SDK 调用时读取调用者身份） ---------------- */
const sdk = require("@cloudbase/node-sdk");
let authClient = null;
function getAuth() {
  if (!authClient) {
    const app = sdk.init({
      env: process.env.TCB_ENV || CONTENT.envId,
      accessKey: process.env.CLOUDBASE_APIKEY,
    });
    authClient = app.auth();
  }
  return authClient;
}
function callerUid() {
  try {
    return (getAuth().getUserInfo() || {}).uid || "";
  } catch (e) {
    return "";
  }
}
function allowedUids() {
  return String(process.env.ALLOWED_UIDS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}
function isAllowedCaller() {
  const uid = callerUid();
  return !!uid && allowedUids().includes(uid);
}

/* ---------------- 私有内容（付费专栏，仅登录且在白名单内的用户可读） ---------------- */
async function privateBooks() {
  const books = rows(await rdb().from("kb_private_books").select("*").order("sort", { ascending: true }).limit(100), "private books");
  const docs = rows(await rdb().from("kb_private_docs").select("book_id,slug,title,sort").limit(2000), "private docs");
  return books.map((b) => ({
    id: b.id,
    name: b.name,
    docs: docs
      .filter((d) => d.book_id === b.id)
      .sort((a, b2) => a.sort - b2.sort)
      .map((d) => ({ slug: d.slug, title: d.title })),
  }));
}

async function privateDoc(slug) {
  const data = rows(
    await rdb().from("kb_private_docs").select("slug,title,body,book_id,updated_at").eq("slug", slug).limit(1),
    "private doc"
  );
  return data[0] || null;
}

function privateSnippet(body, q, width = 90) {
  const text = String(body || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const idx = text.toLowerCase().indexOf(String(q).toLowerCase());
  if (idx < 0) return text.slice(0, width) + (text.length > width ? "…" : "");
  const start = Math.max(0, idx - Math.floor(width / 2));
  const end = Math.min(text.length, idx + String(q).length + Math.floor(width / 2));
  return (start ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "");
}

async function privateSearch(q) {
  const term = String(q).replace(/[%,()]/g, " ").trim();
  if (!term) return [];
  const like = `%${term}%`;
  let data = [];
  try {
    data = rows(
      await rdb().from("kb_private_docs")
        .select("slug,title,book_id,body")
        .or(`title.ilike.${like},body.ilike.${like}`)
        .limit(20),
      "private search"
    );
  } catch (e) {
    data = rows(
      await rdb().from("kb_private_docs").select("slug,title,book_id,body").ilike("title", like).limit(20),
      "private search"
    );
  }
  const books = rows(await rdb().from("kb_private_books").select("id,name").limit(100), "private books");
  const nameOf = Object.fromEntries(books.map((b) => [b.id, b.name]));
  return data.map((d) => ({
    slug: d.slug,
    title: d.title,
    bookId: d.book_id,
    bookName: nameOf[d.book_id] || "",
    snippet: privateSnippet(d.body, term),
  }));
}

async function handleAction(event) {
  const action = String(event.action || "");
  if (!isAllowedCaller()) return { ok: false, code: 403, error: "forbidden" };
  if (action === "privateBooks") return { ok: true, books: await privateBooks() };
  if (action === "privateDoc") {
    const doc = await privateDoc(String(event.slug || ""));
    return doc ? { ok: true, doc } : { ok: false, code: 404, error: "not found" };
  }
  if (action === "privateSearch") {
    const q = String(event.q || "").trim();
    if (!q) return { ok: true, results: [] };
    return { ok: true, results: await privateSearch(q) };
  }
  return { ok: false, code: 404, error: "unknown action" };
}

/* ---------------- HTTP（Event Function + HTTP 访问服务） ---------------- */
function json(statusCode, data) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(data),
  };
}

function parseBody(event) {
  let raw = event.body || "";
  if (event.isBase64Encoded) raw = Buffer.from(raw, "base64").toString("utf8");
  try { return JSON.parse(raw || "{}"); } catch (e) { return {}; }
}

function normalizePath(rawPath) {
  let p = String(rawPath || "/").split("?")[0];
  try { p = decodeURIComponent(p); } catch (e) { /* 保留原样 */ }
  p = p.replace(/\/+$/, "") || "/";
  if (p === "/api") p = "/";
  else if (p.startsWith("/api/")) p = p.slice(4);
  return p;
}

async function handleHttp(event) {
  const method = String(event.httpMethod || "GET").toUpperCase();
  const p = normalizePath(event.path || event.rawPath || "/");
  const qs = event.queryStringParameters || {};
  const getQ = (k) => (qs[k] == null ? "" : String(qs[k]));
  const parts = p.split("/").filter(Boolean);

  if (method === "OPTIONS") return { statusCode: 204, headers: {}, body: "" };

  if (p === "/" || p === "/health") return json(200, { ok: true, docs: Object.keys(CONTENT.docs).length });

  if (p === "/site") {
    return json(200, {
      generatedAt: CONTENT.generatedAt,
      brand: CONTENT.brand,
      stats: CONTENT.stats,
      sections: CONTENT.sections,
      projects: CONTENT.projects,
      groups: CONTENT.groups,
      docs: docsMeta,
    });
  }
  if (p === "/nav") return json(200, { projects: CONTENT.projects, groups: CONTENT.groups });

  if (parts[0] === "doc" && parts[1]) {
    const doc = CONTENT.docs[parts[1]];
    if (!doc) return json(404, { error: "not found", slug: parts[1] });
    const { plain, ...rest } = doc;
    try {
      const pub = await getPublished(parts[1]);
      if (pub) {
        rest.body = pub.body;
        rest.publishedAt = Date.parse(pub.updated_at) || null;
        if (pub.doc) rest.doc = pub.doc;
      }
    } catch (e) { /* 读不到发布副本时回退源文档 */ }
    return json(200, rest);
  }

  if (parts[0] === "draft" && parts[1]) {
    const slug = parts[1];
    if (!CONTENT.docs[slug]) return json(404, { error: "not found", slug });
    const verdict = checkPublishKey(event);
    if (verdict === "disabled") return json(503, { error: "publish disabled" });
    if (verdict !== "ok") return json(401, { error: "unauthorized" });
    if (method === "GET") {
      const draft = await getDraft(slug);
      return json(200, draft || { empty: true });
    }
    if (method === "DELETE") {
      await deleteDraft(slug);
      return json(200, { ok: true });
    }
    if (method !== "POST") return json(405, { error: "method not allowed" });
    const data = parseBody(event);
    await saveDraft(slug, String(data.body || ""), data.doc);
    return json(200, { ok: true, updatedAt: Date.now() });
  }

  if (p === "/upload" && method === "POST") {
    const verdict = checkPublishKey(event);
    if (verdict === "disabled") return json(503, { error: "publish disabled" });
    if (verdict !== "ok") return json(401, { error: "unauthorized" });
    const data = parseBody(event);
    const mime = String(data.mime || "");
    const raw = String(data.data || "");
    if (!/^image\//.test(mime)) return json(400, { error: "not an image" });
    if (!raw || raw.length > 4000000) return json(413, { error: "image too large (max ~3MB)" });
    const id = await saveImage(mime, raw);
    return json(200, { url: "/api/image/" + id, id });
  }

  if (parts[0] === "image" && parts[1] && method === "GET") {
    const row = await getImage(parts[1]);
    if (!row) return json(404, { error: "not found" });
    return {
      statusCode: 200,
      headers: { "Content-Type": row.mime || "application/octet-stream", "Cache-Control": "public, max-age=31536000, immutable" },
      body: row.data,
      isBase64Encoded: true,
    };
  }

  if (parts[0] === "private" && parts[1] === "import" && method === "POST") {
    const verdict = checkPublishKey(event);
    if (verdict === "disabled") return json(503, { error: "publish disabled" });
    if (verdict !== "ok") return json(401, { error: "unauthorized" });
    const data = parseBody(event);
    const bookId = String(data.bookId || "nowcoder").slice(0, 60);
    const bookName = String(data.bookName || "牛客真题").slice(0, 80);
    rows(await rdb().from("kb_private_books").upsert(
      { id: bookId, name: bookName, sort: Number(data.sort) || 99 },
      { onConflict: "id" }
    ).select(), "private book upsert");
    const docs = Array.isArray(data.docs) ? data.docs.slice(0, 50) : [];
    let count = 0;
    for (const d of docs) {
      if (!d || !d.slug || !d.body) continue;
      rows(await rdb().from("kb_private_docs").upsert({
        slug: String(d.slug).slice(0, 120),
        book_id: bookId,
        title: String(d.title || d.slug).slice(0, 200),
        body: String(d.body).slice(0, 200000),
        sort: Number(d.sort) || 0,
        updated_at: new Date().toISOString(),
      }, { onConflict: "slug" }).select(), "private doc upsert");
      count += 1;
    }
    return json(200, { ok: true, count });
  }

  if (parts[0] === "private" && parts[1] === "list" && method === "GET") {
    const verdict = checkPublishKey(event);
    if (verdict === "disabled") return json(503, { error: "publish disabled" });
    if (verdict !== "ok") return json(401, { error: "unauthorized" });
    return json(200, { books: await listPrivateSources() });
  }

  if (parts[0] === "private" && parts[1] === "doc" && parts[2] && method === "GET") {
    const verdict = checkPublishKey(event);
    if (verdict === "disabled") return json(503, { error: "publish disabled" });
    if (verdict !== "ok") return json(401, { error: "unauthorized" });
    const doc = await getPrivateDocBody(parts[2]);
    if (!doc) return json(404, { error: "not found" });
    return json(200, { slug: doc.slug, title: doc.title, body: doc.body || "" });
  }

  if (parts[0] === "publish" && parts[1]) {
    const slug = parts[1];
    if (!CONTENT.docs[slug]) return json(404, { error: "not found", slug });
    const verdict = checkPublishKey(event);
    if (verdict === "disabled") return json(503, { error: "publish disabled" });
    if (verdict !== "ok") return json(401, { error: "unauthorized" });
    if (method === "DELETE") {
      await unpublishDoc(slug);
      return json(200, { ok: true });
    }
    if (method !== "POST") return json(405, { error: "method not allowed" });
    const data = parseBody(event);
    const body = String(data.body || "");
    if (!body.trim()) return json(400, { error: "empty body" });
    await publishDoc(slug, body, String(data.by || "").slice(0, 60), data.doc);
    return json(200, { ok: true });
  }

  if (p === "/search") {
    const q = getQ("q");
    let docs = CONTENT.docs;
    try {
      const pubs = rows(await rdb().from(DOCS).select("slug,body").limit(1000), "published docs");
      if (pubs.length) {
        docs = Object.assign({}, CONTENT.docs);
        for (const row of pubs) {
          const base = docs[row.slug];
          if (!base) continue;
          const isHtml = base.format === "html";
          const plain = row.doc ? docText(row.doc).replace(/\s+/g, " ").trim() : (isHtml ? stripHtml(row.body) : stripMd(row.body));
          docs[row.slug] = Object.assign({}, base, { body: row.body, plain, headings: isHtml ? (base.headings || []) : headingsOf(row.body) });
        }
      }
    } catch (e) { /* 读不到发布副本时用源文档检索 */ }
    return json(200, { q, results: searchDocs(q, getQ("limit") || "20", docs) });
  }
  if (p === "/ask") return json(200, ask(getQ("q")));

  if (p === "/progress" && method === "GET") return json(200, await allProgress());

  if (parts[0] === "progress" && parts[1]) {
    const slug = parts[1];
    if (!CONTENT.docs[slug]) return json(404, { error: "not found" });
    if (method === "GET") return json(200, await getProgress(slug));
    if (method === "PUT" || method === "POST") {
      await setProgress(slug, parseBody(event));
      return json(200, { ok: true });
    }
  }

  if (parts[0] === "notes" && parts[1]) {
    const slug = parts[1];
    if (!CONTENT.docs[slug]) return json(404, { error: "not found" });
    if (method === "GET") return json(200, await getNote(slug));
    if (method === "PUT" || method === "POST") {
      const body = String(parseBody(event).body || "");
      if (body.length > 50000) return json(413, { error: "note too large" });
      const updatedAt = await saveNote(slug, body);
      return json(200, { ok: true, updatedAt });
    }
    return json(405, { error: "method not allowed" });
  }

  if (p === "/home") {
    const prog = await allProgress();
    const recent = Object.keys(prog)
      .map((slug) => ({ slug, ...prog[slug] }))
      .filter((r) => r.ts && CONTENT.docs[r.slug])
      .sort((a, b) => b.ts - a.ts)
      .slice(0, 8)
      .map((r) => ({
        slug: r.slug,
        title: CONTENT.docs[r.slug].title,
        projectName: CONTENT.docs[r.slug].projectName,
        progress: r.progress,
        done: r.done,
        ts: r.ts,
      }));
    const next = linearOrder().find((s) => !(prog[s] && prog[s].done)) || null;
    return json(200, {
      stats: CONTENT.stats,
      recent,
      nextUnread: next,
      nextUnreadTitle: next ? CONTENT.docs[next].title : null,
    });
  }

  if (parts[0] === "comments") {
    if (!parts[1]) {
      if (method === "GET") return json(200, await listComments());
      return json(405, { error: "method not allowed" });
    }
    const slug = parts[1];
    if (!CONTENT.docs[slug]) return json(404, { error: "not found" });
    if (!parts[2]) {
      if (method === "GET") return json(200, await listComments(slug));
      if (method === "POST") {
        const data = parseBody(event);
        const body = String(data.body || "").trim();
        if (!body) return json(400, { error: "empty body" });
        return json(201, await addComment(slug, String(data.quote || "").slice(0, 280), body.slice(0, 8000), data.anchor));
      }
      return json(405, { error: "method not allowed" });
    }
    const id = parts[2];
    if (method === "PATCH") {
      await updateComment(slug, id, parseBody(event) || {});
      return json(200, { ok: true });
    }
    if (method === "DELETE") {
      await deleteComment(id);
      return json(200, { ok: true });
    }
    return json(405, { error: "method not allowed" });
  }

  if (parts[0] === "export" && parts[1] === "comments" && parts[2]) {
    const slug = parts[2];
    const doc = CONTENT.docs[slug];
    return json(200, {
      slug,
      title: doc ? doc.title : slug,
      source: doc ? doc.source : "",
      comments: await listComments(slug),
    });
  }

  return json(404, { error: "not found" });
}

exports.main = async (event, context) => {
  try {
    // SDK callFunction 调用（前端登录后读私有内容）：event.action 存在且不是 HTTP 事件
    if (event && event.action && !event.httpMethod) {
      return await handleAction(event, context);
    }
    return await handleHttp(event || {});
  } catch (err) {
    if (event && event.action && !event.httpMethod) {
      return { ok: false, code: 500, error: String((err && err.message) || err) };
    }
    return json(500, { error: String((err && err.message) || err) });
  }
};
