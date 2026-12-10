// HSK mock exams: what is kept after a sitting.
//   - The score of each paper goes through the tests store (src/exam/store.js, key "hsk/<paper>"), so it syncs like a
//     book test: { total, at, secs, sections: [listen, read, write], pass, timeUp }.
//   - Each wrong answer is a progress item "hk:<paper>#<n>" (synced, with the review schedule of model.js). A mistake
//     stays in the 错题本 until it has been answered right twice on different days (streak 2, see model.js).
//   - The answers of the last sitting of each paper and the last wrong answer of each mistake stay on this device
//     (localStorage xz-hsk-last, xz-hsk-wrong) for the result page and the mistakes list.
import * as progress from "../progress/store.js";
import { saveResult, resultOf } from "../exam/store.js";
import { flatten } from "./format.js";
import { isRight, isAnswered } from "./grade.js";

const LAST = "xz-hsk-last", WRONG = "xz-hsk-wrong";
const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || "{}") || {}; } catch { return {}; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

export const mistakeKey = (paper, n) => `hk:${paper}#${n}`;
export const bestOf = (paper) => resultOf("hsk", paper);
export const lastOf = (paper) => read(LAST)[paper] || null;
export const wrongOf = (key) => read(WRONG)[key];

// A question is in the mistakes list: answered wrong at some point and not yet put right twice on different days.
export function isMistake(key) {
  const s = progress.get(key);
  return !!s && s.n > s.ok && !(s.lastOk && s.streak >= 2);
}

// One answer in practice or in the mistakes review (sounds like any practice answer).
export function recordOne(paperId, q, value) {
  const ok = isRight(q, value), key = mistakeKey(paperId, q.n);
  if (!ok) { const w = read(WRONG); w[key] = value ?? null; write(WRONG, w); }
  progress.record(key, { ok });
  return ok;
}

// A handed-in mock: keep the score, the answers, and every mistake. Right answers are kept only for questions that
// were mistakes before (so they can leave the list); the rest of a paper adds nothing to the progress store.
export function saveSitting(paper, answers, { secs, timeUp, g }) {
  const at = Date.now();
  const result = { total: g.total, at, secs, sections: g.sections.map((s) => s.score), pass: g.pass, timeUp: !!timeUp };
  const out = saveResult("hsk", paper.id, result);
  const last = read(LAST);
  last[paper.id] = { answers, at, secs, timeUp: !!timeUp };
  write(LAST, last);
  const w = read(WRONG);
  for (const q of flatten(paper)) {
    const key = mistakeKey(paper.id, q.n), a = answers[q.n];
    if (isRight(q, a)) { if (progress.get(key)?.n) progress.record(key, { ok: true }, { quiet: true }); continue; }
    w[key] = isAnswered(q, a) ? a : null;
    progress.record(key, { ok: false }, { quiet: true });
  }
  write(WRONG, w);
  return out;
}
