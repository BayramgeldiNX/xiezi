// Daily review (温习): the cards of every book's words, chosen by the settings, and the bridge from
// lesson progress (words already known start as review cards).
import { BOOKS, wordsOf } from "../data/index.js";
import * as progress from "../progress/store.js";
import * as srs from "./store.js";
import { TYPES, buildQueue, estimate, wordOf, typeOf } from "./deck.js";
import { NEW } from "./fsrs.js";

let words = null; // every book word once, in book order: { w, py, en, ex, lesson, book }
export function allWords() {
  if (!words) {
    words = [];
    const seen = new Set();
    for (const b of BOOKS) for (const w of wordsOf(b.lessons)) {
      if (seen.has(w.w)) continue;
      seen.add(w.w);
      words.push({ ...w, book: b.id });
    }
  }
  return words;
}
let byWord = null;
export const wordInfo = (id) => {
  if (!byWord) byWord = new Map(allWords().map((w) => [w.w, w]));
  return byWord.get(wordOf(id));
};

export const bookOn = (set, id) => set.books?.[id] !== false;

// Card ids in study order, for the chosen books (or one book) and card types.
export function cardIds(book = null, set = srs.settings()) {
  const types = TYPES.filter((t) => set.types?.[t]);
  const out = [];
  for (const w of allWords()) {
    if (book ? w.book !== book : !bookOn(set, w.book)) continue;
    for (const t of types) out.push(`${t}:${w.w}`);
  }
  return out;
}

export function queueFor(book = null, now = Date.now()) {
  const st = srs.state(now);
  return { st, q: buildQueue(st, cardIds(book), srs.settings(), now) };
}

// Words practised well in lessons start as review cards instead of new ones (once per card).
// Returns how many cards were added.
export function seedKnown(now = Date.now()) {
  const { cards } = srs.state(now);
  const out = [];
  for (const id of cardIds()) {
    const c = cards.get(id);
    if (c && (c.state !== NEW || c.susp)) continue;
    const e = estimate(wordOf(id), typeOf(id), progress.get);
    if (e) out.push([id, now, "K", e.s, e.d, e.last]);
  }
  srs.addMany(out);
  return out.length;
}

// For Home and the sidebar.
export function dailyCounts(now = Date.now()) {
  const { q } = queueFor(null, now);
  return { fresh: q.fresh.length, learn: q.learn.length, review: q.review.length };
}
