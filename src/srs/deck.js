// Daily review (温习): the pure part. Card state is never stored: it is rebuilt by replaying the review
// log through FSRS (fsrs.js), so devices only ever add log entries and merge without conflicts.
//
// A log entry is an array: [cardId, time, event, ...]
//   [id, t, grade, retention]   an answer: 1 Again, 2 Hard, 3 Good, 4 Easy, at the desired retention of that moment
//   [id, t, "K", s, d, last]    a word already known from lessons starts as a review card (only if still new)
//   [id, t, "S"] / [id, t, "U"] suspend / unsuspend
// A card id is "<type>:<word>": r recognise (汉字 → sound and meaning), l listen, c recall (meaning → 汉字).
import { answer, newCard, nextInterval, dayNo, dayStart, DEFAULTS, NEW, LEARNING, REVIEW, RELEARNING } from "./fsrs.js";
import { INTERVALS } from "../progress/model.js";

export const TYPES = ["r", "l", "c"];
export const TYPE_NAME = { r: "Recognise", l: "Listen", c: "Recall" };
export const wordOf = (id) => id.slice(2);
export const typeOf = (id) => id[0];
const DAY = 864e5;
const LEARN_AHEAD = 20 * 6e4; // Anki: learning cards up to 20 minutes early when nothing else is left

const byTime = (a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0) || String(a[2]).localeCompare(String(b[2]));

// Rebuild every card from the log. today: what was done today (for the daily limits and burying siblings).
export function replay(events, now = Date.now()) {
  const cards = new Map();
  const day = dayNo(now);
  const today = { newDone: 0, revDone: 0, answers: 0, words: new Set(), seen: new Set() };
  const month = { n: 0, ok: 0 }; // review answers in the last 30 days, for true retention
  let seeded = 0;
  for (const e of [...events].sort(byTime)) {
    const [id, t, ev] = e;
    const c = cards.get(id) || newCard();
    if (ev === "K") {
      if (c.state !== NEW) continue;
      cards.set(id, seedCard(e[3], e[4], e[5]));
      seeded++;
    } else if (ev === "S" || ev === "U") {
      cards.set(id, { ...c, susp: ev === "S" });
    } else if (ev >= 1 && ev <= 4) {
      const next = answer(c, ev, t, id + t, { ...DEFAULTS, retention: e[3] || DEFAULTS.retention });
      if (dayNo(t) === day) {
        today.answers++;
        today.words.add(wordOf(id));
        today.seen.add(id);
        if (c.state === NEW) today.newDone++;
        else if (c.state === REVIEW) today.revDone++;
      }
      if (c.state === REVIEW && t > now - 30 * DAY) { month.n++; if (ev > 1) month.ok++; }
      cards.set(id, next);
    }
  }
  return { cards, today, month, seeded };
}

export function seedCard(s, d, last) {
  const ivl = nextInterval(s, DEFAULTS);
  return { ...newCard(), state: REVIEW, s, d, last, ivl, due: dayStart(dayNo(last) + ivl), seed: true };
}

const learningState = (c) => c.state === LEARNING || c.state === RELEARNING;

// What to study now. ids: the cards in the chosen decks and types, in book order. set: newPerDay, maxReviews.
export function buildQueue({ cards, today }, ids, set, now = Date.now()) {
  const day = dayNo(now);
  const learn = [], review = [], fresh = [];
  const dueWords = new Set();
  for (const id of ids) {
    const c = cards.get(id);
    if (c?.susp) continue;
    if (c && learningState(c)) { if (dayNo(c.due) <= day) learn.push(id); continue; }
    if (c && c.state === REVIEW && dayNo(c.due) <= day && !today.words.has(wordOf(id))) { review.push(id); dueWords.add(wordOf(id)); }
  }
  // Due date, then a shuffle that stays the same all day (Anki's default order).
  const tie = (id) => { let h = day; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0; return h; };
  review.sort((a, b) => dayNo(cards.get(a).due) - dayNo(cards.get(b).due) || tie(a) - tie(b));
  review.splice(Math.max(0, set.maxReviews - today.revDone));
  // New cards in book order, one card per word a day (its other cards are buried until tomorrow).
  const newLeft = Math.max(0, set.newPerDay - today.newDone);
  const taken = new Set();
  for (const id of ids) {
    if (fresh.length >= newLeft) break;
    const c = cards.get(id), w = wordOf(id);
    if ((c && c.state !== NEW) || c?.susp || taken.has(w) || today.words.has(w) || dueWords.has(w)) continue;
    taken.add(w);
    fresh.push(id);
  }
  learn.sort((a, b) => cards.get(a).due - cards.get(b).due);
  return { learn, review, fresh };
}

// The next card: learning cards when due, then reviews with new cards spread among them, then
// learning cards a little early. n: answers so far this session (spreads the new cards).
export function nextCard({ cards }, q, n, now = Date.now()) {
  const due = q.learn.filter((id) => cards.get(id).due <= now);
  if (due.length) return { id: due[0], kind: "learn" };
  if (q.review.length || q.fresh.length) {
    const gap = q.fresh.length ? Math.max(1, Math.round((q.review.length + q.fresh.length) / q.fresh.length)) : Infinity;
    const takeNew = q.fresh.length && (!q.review.length || n % gap === gap - 1);
    return takeNew ? { id: q.fresh[0], kind: "new" } : { id: q.review[0], kind: "review" };
  }
  const ahead = q.learn.filter((id) => cards.get(id).due <= now + LEARN_AHEAD);
  if (ahead.length) return { id: ahead[0], kind: "learn" };
  return q.learn.length ? { id: null, wait: cards.get(q.learn[0]).due - now } : null;
}

export const counts = (q) => ({ fresh: q.fresh.length, learn: q.learn.length, review: q.review.length });

/* ---------- words already known from lessons ---------- */
// Which progress keys say a word is known, per card type.
export const EVIDENCE = { r: ["f:", "q:", "mp:", "rp:"], l: ["l:"], c: ["d:", "tc:"] };

function evidence(word, keys, get) {
  const stats = keys.map((k) => get(k + word)).filter((s) => s?.n);
  if (!stats.length) return null;
  const n = stats.reduce((t, s) => t + s.n, 0), ok = stats.reduce((t, s) => t + s.ok, 0);
  const latest = stats.reduce((a, b) => (b.last > a.last ? b : a));
  if (ok < 2 || !latest.lastOk) return { known: false };
  const streak = Math.max(1, ...stats.map((s) => (s.lastOk ? s.streak || 1 : 1)));
  const miss = Math.min(1, Math.max(0, (n - ok) / n));
  return { known: true, s: INTERVALS[Math.min(streak, INTERVALS.length) - 1], d: Math.round((3 + 7 * miss) * 100) / 100, last: latest.last };
}

// A starting memory for a card from lesson practice, or null (it stays a new card).
// A type with its own results uses them; otherwise a word known in another way starts a little weaker.
export function estimate(word, type, get) {
  const own = evidence(word, EVIDENCE[type], get);
  if (own) return own.known ? { s: own.s, d: own.d, last: own.last } : null;
  for (const t of TYPES) {
    if (t === type) continue;
    const e = evidence(word, EVIDENCE[t], get);
    if (e?.known) return { s: Math.max(1, e.s / 2), d: Math.min(10, e.d + 1), last: e.last };
  }
  return null;
}

/* ---------- stats ---------- */
export function deckStats({ cards, month }, ids, now = Date.now()) {
  const day = dayNo(now);
  const out = { fresh: 0, learning: 0, young: 0, mature: 0, suspended: 0, leeches: [], forecast: Array(30).fill(0), retention: month.n ? month.ok / month.n : null, reviews30: month.n };
  for (const id of ids) {
    const c = cards.get(id);
    if (!c || c.state === NEW) { if (c?.susp) out.suspended++; else out.fresh++; continue; }
    if (c.leech) out.leeches.push(id);
    if (c.susp) { out.suspended++; continue; }
    if (learningState(c)) out.learning++;
    else if ((c.ivl || 0) >= 21) out.mature++;
    else out.young++;
    if (c.state === REVIEW) {
      const d = Math.max(0, dayNo(c.due) - day);
      if (d < 30) out.forecast[d]++;
    }
  }
  return out;
}
