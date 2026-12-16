// Daily review (温习): the review log and settings on this device (localStorage), with hooks for cloud sync.
// The log is split into documents, one per device and day ("<device>_<day>", seeds in "<device>_k<day>"),
// so each device only ever writes its own documents and every device reads them all (deck.js replays them).
// Settings: newest wins across devices, like the profile.
import { store } from "../lib/util.js";
import * as progress from "../progress/store.js";
import { dayNo } from "./fsrs.js";
import { replay } from "./deck.js";

const KEY = "xz-srs-v1";
export const SETTING_DEFAULTS = Object.freeze({ newPerDay: 20, maxReviews: 200, retention: 0.9, types: { r: true, l: true, c: false }, books: {}, at: 0 });

function load() {
  const p = store.get(KEY, null) || {};
  return { docs: p.docs || {}, unsent: p.unsent || {}, set: { ...SETTING_DEFAULTS, ...(p.set || {}) } };
}

const S = load();
const subs = new Set();
let syncer = null;
let version = 0;
let cache = null;
let saveTimer = 0, pushTimer = 0;
const undoStack = []; // [docId, entry] answered in this session, newest last

function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => store.set(KEY, S), 50);
}
function changed() {
  version++;
  persist();
  subs.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
}
globalThis.addEventListener?.("pagehide", () => { clearTimeout(saveTimer); store.set(KEY, S); });

export function onSrs(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}

export const allEvents = () => Object.values(S.docs).flatMap((d) => d.r || []);

// The rebuilt deck, kept until the log changes or the day turns.
export function state(now = Date.now()) {
  const day = dayNo(now);
  if (!cache || cache.version !== version || cache.day !== day || now - cache.at > 6e4) {
    cache = { version, day, at: now, value: replay(allEvents(), now) };
  }
  return cache.value;
}

function ownDoc(id, day) {
  if (!S.docs[id]) S.docs[id] = { id, dev: progress.deviceId(), day, r: [] };
  return S.docs[id];
}
function touch(id) {
  S.docs[id].v = (S.docs[id].v || 0) + 1; // which edit of the document the cloud has confirmed
  S.unsent[id] = true;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(pushAll, 1200);
}
function pushAll() {
  if (!syncer) return;
  for (const id of Object.keys(S.unsent)) if (S.docs[id]) syncer.push(id, S.docs[id]);
}

// Save one answer (or a suspend) made now.
export function add(entry, { seed = false } = {}) {
  const day = dayNo(entry[1]);
  const id = `${progress.deviceId()}_${seed ? "k" : ""}${day}`;
  ownDoc(id, day).r.push(entry);
  if (!seed) undoStack.push([id, entry]);
  touch(id);
  changed();
}
export function addMany(entries) {
  if (!entries.length) return;
  const day = dayNo(entries[0][1]);
  const id = `${progress.deviceId()}_k${day}`;
  ownDoc(id, day).r.push(...entries);
  touch(id);
  changed();
}

// Take back the last answer of this session. Returns its entry (the card comes back) or null.
export function undo() {
  const last = undoStack.pop();
  if (!last) return null;
  const [id, entry] = last;
  const doc = S.docs[id];
  const i = doc ? doc.r.lastIndexOf(entry) : -1;
  if (i < 0) return null;
  doc.r.splice(i, 1);
  touch(id);
  changed();
  return entry;
}
export const canUndo = () => undoStack.length > 0;

/* ---------- settings ---------- */
export const settings = () => S.set;
export function setSettings(patch) {
  S.set = { ...S.set, ...patch, at: Date.now() };
  changed();
  syncer?.pushSettings(S.set);
}

/* ---------- sync hooks (used by src/sync) ---------- */
export function setSyncer(s) { syncer = s; if (s) pushAll(); }
export const isMine = (id) => id.startsWith(progress.deviceId() + "_");

// The cloud has edit v of this document (a later edit stays unsent).
export function markSent(id, v) {
  if (S.unsent[id] && S.docs[id]?.v === v) { delete S.unsent[id]; persist(); }
}
// A document from the cloud. This device's own unsent documents stay as they are here.
export function applyRemote(id, doc) {
  if (!id || !doc || S.unsent[id]) return;
  let r = [];
  try { r = typeof doc.r === "string" ? JSON.parse(doc.r) : doc.r || []; } catch {}
  S.docs[id] = { id, dev: doc.dev, day: doc.day, r };
}
export function applyRemoved(id) {
  if (!S.unsent[id]) delete S.docs[id];
}
export const remoteDone = changed;

// Settings from the cloud: true if they were newer and taken.
export function applyRemoteSettings(r) {
  if (!r || (r.at || 0) <= (S.set.at || 0)) return false;
  S.set = { ...SETTING_DEFAULTS, ...r };
  changed();
  return true;
}

// Signing out: forget what only the cloud holds.
export function clearRemote() {
  for (const id of Object.keys(S.docs)) if (!S.unsent[id]) delete S.docs[id];
  changed();
}
