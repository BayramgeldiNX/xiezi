// HSK mock exams: one sitting of a real paper. Pure state: no DOM, no storage, time is passed in.
//
//   { v, paper (id), level, answers, marks, started, sec, pos, stage, left, spent, startedAt, timeUp, played, listenEnd }
//   stage   "cover" → "card" (a section's title page) → "q" (its questions) → … → "confirm" → "self" → "done"
//           "self": HSK 4 writing part 2 is marked by the learner against the model answers before the result.
//   sec     index into sectionsOf(paper); pos: the question on screen inside the section
//   left    ms left in this section, or null while the listening recording plays (it sets its own pace)
//   played  index of the listening question whose recording has started (a reload starts that question again)
//   listenEnd  the recording has finished: CHECK_MINUTES to check the answers, then reading
// Like the real exam: a finished section is never reopened, time running out moves on to the next section,
// and a character written by hand is final. Every function returns a new run; a move not allowed returns the same run.
import { sectionsOf, minutesOf, CHECK_MINUTES } from "./format.js";
import { isAnswered } from "./grade.js";

export const VERSION = 1;
const MIN = 60000;

export const newRun = ({ paper, now = 0 }) => ({
  v: VERSION, paper: paper.id, level: paper.level, answers: {}, marks: {}, started: {},
  sec: 0, pos: 0, stage: "cover", left: null, spent: 0, startedAt: now, timeUp: false, played: -1, listenEnd: false,
});

export const sections = (paper) => sectionsOf(paper);
const secOf = (paper, run) => sections(paper)[run.sec];
export const current = (paper, run) => (run.stage === "q" ? secOf(paper, run)?.questions[run.pos] || null : null);
const inSection = (paper, run, n) => run.stage === "q" && secOf(paper, run)?.questions.find((q) => q.n === n);

// A character begun by hand and left unfinished is wrong.
export function settle(paper, run) {
  let answers = run.answers;
  for (const s of sections(paper)) for (const q of s.questions) {
    if (q.kind === "hanzi" && run.started[q.n] && !(q.n in answers)) answers = { ...answers, [q.n]: false };
  }
  return answers === run.answers ? run : { ...run, answers };
}

export const begin = (run) => (run.stage === "cover" ? { ...run, stage: "card", sec: 0, pos: 0 } : run);

export function startSection(paper, run) {
  if (run.stage !== "card") return run;
  const s = secOf(paper, run);
  return { ...run, stage: "q", pos: 0, timeUp: false, left: s.id === "listen" ? null : minutesOf(paper, s.id) * MIN };
}

export function answer(paper, run, n, value) {
  const q = inSection(paper, run, n);
  if (!q || (q.kind === "hanzi" && n in run.answers)) return run;
  if (value === undefined || value === null) {
    if (q.kind === "hanzi" || !(n in run.answers)) return run;
    const answers = { ...run.answers }; delete answers[n];
    return { ...run, answers };
  }
  return { ...run, answers: { ...run.answers, [n]: value } };
}
export function startWrite(paper, run, n) {
  const q = inSection(paper, run, n);
  if (!q || q.kind !== "hanzi" || n in run.answers || run.started[n]) return run;
  return { ...run, started: { ...run.started, [n]: true } };
}
export function toggleMark(paper, run, n) {
  if (!inSection(paper, run, n)) return run;
  const marks = { ...run.marks };
  if (marks[n]) delete marks[n]; else marks[n] = true;
  return { ...run, marks };
}

export function goto(paper, run, pos) {
  const s = secOf(paper, run);
  if (run.stage !== "q" || !Number.isInteger(pos) || pos < 0 || pos >= s.questions.length || pos === run.pos) return run;
  return settle(paper, { ...run, pos });
}
export const next = (paper, run) => goto(paper, run, run.pos + 1);
export const prev = (paper, run) => goto(paper, run, run.pos - 1);

// The recording moves on: question i has started playing (the screen follows it).
export function playing(paper, run, i) {
  if (run.stage !== "q" || secOf(paper, run).id !== "listen" || run.listenEnd) return run;
  return settle(paper, { ...run, played: Math.max(run.played, i), pos: i });
}
// The recording is over: a few minutes to check the answers.
export function recordingDone(paper, run) {
  if (run.stage !== "q" || secOf(paper, run).id !== "listen" || run.listenEnd) return run;
  return { ...run, listenEnd: true, left: CHECK_MINUTES * MIN };
}

// Only after the recording may the listening section end.
export const canFinish = (paper, run) => run.stage === "q" && (secOf(paper, run).id !== "listen" || run.listenEnd);
export function finishSection(paper, run) {
  if (!canFinish(paper, run)) return run;
  const last = run.sec >= sections(paper).length - 1;
  return settle(paper, last ? { ...run, stage: "confirm", left: run.left } : { ...run, stage: "card", sec: run.sec + 1, pos: 0, left: null });
}
export const backToPaper = (run) => (run.stage === "confirm" ? { ...run, stage: "q" } : run);

const needsSelf = (paper, run) => sections(paper).some((s) => s.questions.some((q) => q.kind === "sentence" && isAnswered(q, run.answers[q.n])));
export function handIn(paper, run) {
  if (!["card", "q", "confirm"].includes(run.stage)) return run;
  const r = settle(paper, { ...run, left: 0 });
  return { ...r, stage: needsSelf(paper, r) ? "self" : "done" };
}
// HSK 4 writing part 2: the learner says whether a sentence is right.
export function selfMark(run, n, ok) {
  if (run.stage !== "self" || !run.answers[n]?.text) return run;
  return { ...run, answers: { ...run.answers, [n]: { ...run.answers[n], ok: !!ok } } };
}
export const selfDone = (run) => (run.stage === "self" ? { ...run, stage: "done" } : run);

// The clock: only a question page with a section clock runs it.
export function tick(paper, run, ms) {
  if (run.stage !== "q" || run.left === null || !(ms > 0)) return run;
  const used = Math.min(ms, run.left), left = run.left - used, spent = run.spent + used;
  if (left > 0) return { ...run, left, spent };
  const last = run.sec >= sections(paper).length - 1;
  if (!last) return settle(paper, { ...run, left: null, spent, stage: "card", sec: run.sec + 1, pos: 0, timeUp: true });
  return { ...handIn(paper, { ...run, spent }), timeUp: true };
}

export function stats(paper, run, i) {
  const qs = sections(paper)[i].questions;
  return { total: qs.length, answered: qs.filter((q) => isAnswered(q, run.answers[q.n])).length };
}

// A saved run (JSON) for this paper → the run, or null.
export function restore(paper, json) {
  let r = json;
  if (typeof json === "string") { try { r = JSON.parse(json); } catch { return null; } }
  if (!r || r.v !== VERSION || r.paper !== paper.id) return null;
  const n = sections(paper).length;
  if (!["card", "q", "confirm", "self"].includes(r.stage) || !Number.isInteger(r.sec) || r.sec < 0 || r.sec >= n) return null;
  if (r.stage === "q" && (!Number.isInteger(r.pos) || r.pos < 0 || r.pos >= sections(paper)[r.sec].questions.length)) return null;
  if (typeof r.answers !== "object" || typeof r.marks !== "object" || typeof r.started !== "object") return null;
  return settle(paper, r);
}
