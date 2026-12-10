// HSK mock exams: marking. Pure: no DOM. Answer values: see format.js.
//
//   grade(paper, answers) → { sections: [{ id, right, total, score }], total, max, pass, missed, unanswered, parts }
//
// Each section is scaled to 100, the total is out of 300 and 180 passes, as on the real exam. (The official
// marking weighs the writing a little differently, so the total is an estimate.)
import { flatten, SECTIONS, PASS } from "./format.js";

const END = /[。．.？?！!]+$/;
const bare = (s) => String(s).replace(/\s+/g, "").replace(END, "");

// The sentence the learner built from the tiles.
export const builtOf = (q, a) => (Array.isArray(a) ? a.map((i) => q.tiles[i] ?? "").join("") : "");

export function isAnswered(q, a) {
  switch (q.kind) {
    case "order": return Array.isArray(a) && a.length === q.tiles.length;
    case "order3": return typeof a === "string" && a.length === 3;
    case "hanzi": return typeof a === "boolean";
    case "sentence": return !!a && typeof a.text === "string" && a.text.trim().length > 0;
    case "choice": return Number.isInteger(a);
    case "judge": return typeof a === "boolean";
    default: return typeof a === "string" && a.length > 0;
  }
}

export function isRight(q, a) {
  if (!isAnswered(q, a)) return false;
  switch (q.kind) {
    case "order": { const s = bare(builtOf(q, a)); return (Array.isArray(q.answer) ? q.answer : [q.answer]).some((x) => bare(x) === s); }
    case "hanzi": return a === true;
    case "sentence": return a.ok === true;
    default: return a === q.answer;
  }
}

// The right answer, as words for a person.
export function rightText(q) {
  switch (q.kind) {
    case "judge": return q.answer ? "✓" : "✗";
    case "choice": return `${"ABCD"[q.answer]}  ${q.options[q.answer] ?? ""}`;
    case "pick": { const o = q.options.find((x) => x.id === q.answer); return o?.text ? `${q.answer}  ${o.text}` : q.answer; }
    case "order": return Array.isArray(q.answer) ? q.answer.join(" / ") : q.answer;
    case "sentence": return (q.model || []).join(" / ");
    default: return String(q.answer);
  }
}

// What the learner answered, as words.
export function givenText(q, a) {
  if (!isAnswered(q, a)) return "—";
  switch (q.kind) {
    case "judge": return a ? "✓" : "✗";
    case "choice": return `${"ABCD"[a]}  ${q.options[a] ?? ""}`;
    case "order": return builtOf(q, a);
    case "hanzi": return a ? "written right" : "not written right";
    case "sentence": return a.text;
    default: { const o = q.options.find((x) => x.id === a); return o?.text ? `${a}  ${o.text}` : a; }
  }
}

export function grade(paper, answers = {}, only = null) {
  const qs = flatten(paper).filter((q) => !only || only.includes(q.part));
  const missed = [], unanswered = [], parts = {};
  for (const q of qs) {
    const p = (parts[q.part] ||= { right: 0, total: 0 });
    p.total++;
    if (isRight(q, answers[q.n])) p.right++;
    else { missed.push(q.n); if (!isAnswered(q, answers[q.n])) unanswered.push(q.n); }
  }
  const sections = SECTIONS.map(({ id }) => {
    const mine = qs.filter((q) => q.sec === id);
    const right = mine.filter((q) => isRight(q, answers[q.n])).length;
    return { id, right, total: mine.length, score: mine.length ? Math.round((100 * right) / mine.length) : 0 };
  }).filter((s) => s.total);
  const total = sections.reduce((s, x) => s + x.score, 0);
  return { sections, total, max: sections.length * 100, pass: sections.length === 3 && total >= PASS, missed, unanswered, parts };
}
