// The last sitting of each test in full: the paper, the answers and the marks, so its details can be opened again
// (#/test/<book>/<id>/last). The scores live in store.js; this only keeps what the result page draws.
// On the device: localStorage "xz-sit:<book>/<test>" = { s: sitting, uid, up }. In the cloud: one entry per device
// (sync.js), read only when a sitting newer than this device's is asked for. The newest `at` wins everywhere.
// A sitting is { at, secs, timeUp, parts: [{ id, cn, en, questions }], answers, marks }.
import { store } from "../lib/util.js";
import { testKey } from "./store.js";
import { drawable } from "./run.js";

const PRE = "xz-sit:";
// What marking, the lists and Retry read from a question; the rest of the paper is not kept.
const FIELDS = ["n", "kind", "shape", "lesson", "options", "answer", "text", "context", "audio", "tiles", "tail", "word", "py", "en"];
const slim = (q) => Object.fromEntries(FIELDS.filter((f) => q[f] !== undefined).map((f) => [f, q[f]]));

const isObj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
export const valid = (s) => isObj(s) && Number.isFinite(s.at) && isObj(s.answers) && isObj(s.marks) && Array.isArray(s.parts) && s.parts.length > 0
  && s.parts.every((p) => isObj(p) && Array.isArray(p.questions) && p.questions.length > 0 && p.questions.every(drawable));
export const newest = (list) => list.filter(valid).reduce((a, b) => (a && a.at >= b.at ? a : b), null);

const read = (key) => { const e = store.get(PRE + key, null); return valid(e?.s) ? e : null; };
const write = (key, e) => store.set(PRE + key, e);
function keys() {
  try { return Object.keys(localStorage).filter((k) => k.startsWith(PRE)).map((k) => k.slice(PRE.length)); } catch { return []; }
}

let syncer = null; // { push(key, sitting) → promise, fetch(key) → promise of sittings }
let cur = null;    // the uid signed in now
let known = false; // whether sync has said signed in or out yet
let waiting = [];

function push(key) {
  const e = read(key);
  if (!syncer || !e || e.up) return;
  syncer.push(key, e.s).then(() => {
    const now = read(key);
    if (now && now.s.at === e.s.at) write(key, { ...now, up: true });
  }, () => {}); // stays unsent: sent again at the next sign-in or start
}

export function saveSitting(book, test, { paper, answers, marks = {}, secs, timeUp, at }) {
  const key = testKey(book, test);
  const parts = paper.parts.map((p) => ({ id: p.id, cn: p.cn, en: p.en, questions: p.questions.map(slim) }));
  write(key, { s: { at, secs, timeUp: !!timeUp, parts, answers: { ...answers }, marks: { ...marks } }, uid: cur, up: false });
  push(key);
}

// Sign-in (s given, with the uid) or sign-out (null). What was saved signed out joins this account; another account's goes.
export function setSyncer(s, uid = null) {
  syncer = s;
  cur = s ? uid : null;
  known = true;
  waiting.splice(0).forEach((f) => f());
  if (!s) return;
  for (const k of keys()) {
    const e = read(k);
    if (!e || (e.uid && e.uid !== uid)) { store.remove(PRE + k); continue; }
    if (!e.uid) write(k, { ...e, uid });
    push(k);
  }
}
// Signing out: what the cloud holds leaves the device; what is not uploaded yet stays.
export function clearRemote() {
  for (const k of keys()) if (read(k)?.up !== false) store.remove(PRE + k);
}

const settled = (ms) => (known ? Promise.resolve() : new Promise((r) => { waiting.push(r); setTimeout(r, ms); }));

// The newest sitting of a test, or null when none was kept. lastAt: when the newest result was handed in (it may come
// from another device). Throws when a newer one may exist but the cloud cannot be reached and this device has none.
export async function lastSitting(book, test, lastAt = 0, wait = 8000) {
  const key = testKey(book, test), mine = read(key)?.s || null;
  if (mine && mine.at >= lastAt) return mine;
  await settled(wait);
  if (!syncer) return mine;
  try {
    const got = newest([mine, ...(await syncer.fetch(key))]);
    if (got && got !== mine) write(key, { s: got, uid: cur, up: true });
    return got;
  } catch (e) {
    if (mine) return mine;
    throw e;
  }
}
