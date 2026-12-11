// HSK mock papers: the real past papers live in owner-only Firestore (books/hsk-mock/…, uploaded by
// scripts/upload-hsk.mjs) and are kept on the device once in IndexedDB "xz-hsk", so a mock works offline.
//
//   books/hsk-mock/meta/index        { list: JSON [{ id, level, title, v }] }
//   books/hsk-mock/papers/<id>       { json: the paper (format.js) plus v and assets: { <name>: chunk } }
//   books/hsk-mock/assets/<id>-<k>   { a: { <name>: bytes } }   names: "i_<file>" a picture (WebP), "a_<clip>" a recording (MP3)
//
// paperList() → { status, list }   getPaper(id) → paper | null   getAssets(paper, onStep) → { pic(file), clip(name) }
import { hskDoc } from "../sync/sync.js";

const DB = "xz-hsk", STORE = "kv", INDEX_KEY = "xz-hsk-index";
// npm run dev only: read the papers straight from data-src/private/hsk (fetched at run time, never bundled).
const DEV = import.meta.env.DEV ? `${import.meta.env.BASE_URL}data-src/private/hsk/` : null;
const devJson = async (path) => { try { const r = await fetch(DEV + path); return r.ok ? await r.json() : null; } catch { return null; } };

function open() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("storage"));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
let dbp = null;
const db = () => (dbp ||= open().catch((e) => { dbp = null; throw e; }));
async function idb(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, mode), req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
const idbGet = (k) => idb("readonly", (s) => s.get(k)).catch(() => undefined);
const idbPut = (k, v) => idb("readwrite", (s) => s.put(v, k)).catch(() => {});

const str = (f) => f?.stringValue ?? "";
function bytes(b64, type) {
  const bin = atob(b64 || "");
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return new Blob([out], { type });
}

// The list of papers: from the cloud when we can, else the last list this device saw.
export async function paperList() {
  if (DEV) { const list = await devJson("index.json"); if (list) { try { localStorage.setItem(INDEX_KEY, JSON.stringify(list)); } catch {} return { status: "ok", list }; } }
  const r = await hskDoc("meta/index");
  lastStatus = r.status;
  if (r.status === "ok") {
    try {
      const list = JSON.parse(str(r.fields.list));
      try { localStorage.setItem(INDEX_KEY, JSON.stringify(list)); } catch {}
      return { status: "ok", list };
    } catch { return { status: "error", list: [] }; }
  }
  let list = [];
  try { list = JSON.parse(localStorage.getItem(INDEX_KEY) || "[]"); } catch {}
  return { status: list.length && r.status === "offline" ? "ok" : r.status, list, offline: r.status === "offline" };
}
export function cachedList() {
  try { return JSON.parse(localStorage.getItem(INDEX_KEY) || "[]"); } catch { return []; }
}

// Why the last cloud read failed ("ok" | "signed-out" | "not-owner" | "offline" | "none" | "error"), for the screens.
export let lastStatus = "ok";

const mem = new Map();
// The paper itself (questions, answers, transcripts), newest version.
export async function getPaper(id) {
  if (mem.has(id)) return mem.get(id);
  if (DEV) { const p = await devJson(`${id}.json`); if (p) { p.v ||= 0; p.dev = true; mem.set(id, p); return p; } }
  const want = cachedList().find((p) => p.id === id)?.v;
  const saved = await idbGet(`p:${id}`);
  if (saved && (!want || saved.v === want)) { mem.set(id, saved); return saved; }
  const r = await hskDoc(`papers/${encodeURIComponent(id)}`);
  lastStatus = r.status;
  if (r.status !== "ok") return saved || null;
  try {
    const paper = JSON.parse(str(r.fields.json));
    await idbPut(`p:${id}`, paper);
    mem.set(id, paper);
    return paper;
  } catch { return saved || null; }
}

const urls = new Map();
// Pictures and recordings of a paper, fetched once (onStep(done, total) while they come).
// → { pic(file) → url | null, clip(name) → url | null, missing } (missing: chunks that could not be fetched).
export async function getAssets(paper, onStep = () => {}) {
  const key = `${paper.id}:${paper.v}`;
  if (urls.has(key)) return urls.get(key);
  if (DEV && paper.dev) {
    const out = { pic: (f) => (f ? `${DEV}img/${paper.id}/${f}` : null), clip: (name) => `${DEV}audio/${paper.id}/${name}.mp3`, missing: 0 };
    urls.set(key, out);
    return out;
  }
  const chunks = [...new Set(Object.values(paper.assets || {}))].sort((a, b) => a - b);
  const blobs = {};
  let done = 0, missing = 0;
  onStep(0, chunks.length);
  for (const k of chunks) {
    let part = await idbGet(`a:${key}:${k}`);
    if (!part) {
      const r = await hskDoc(`assets/${encodeURIComponent(paper.id)}-${k}`);
      if (r.status === "ok") {
        part = {};
        for (const [name, v] of Object.entries(r.fields.a?.mapValue?.fields || {})) {
          part[name] = bytes(v.bytesValue, name.startsWith("i_") ? "image/webp" : "audio/mpeg");
        }
        await idbPut(`a:${key}:${k}`, part);
      }
    }
    if (part) Object.assign(blobs, part); else missing++;
    onStep(++done, chunks.length);
  }
  const made = {};
  const url = (name) => (blobs[name] ? (made[name] ||= URL.createObjectURL(blobs[name])) : null);
  const out = { pic: (file) => url(`i_${String(file).replace(/\.webp$/, "")}`), clip: (name) => url(`a_${name}`), missing };
  if (!missing) urls.set(key, out);
  return out;
}
