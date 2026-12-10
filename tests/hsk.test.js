import { describe, it, expect } from "vitest";
import { flatten, sectionsOf } from "../src/hsk/format.js";
import { grade, isRight, isAnswered, builtOf } from "../src/hsk/grade.js";
import * as R from "../src/hsk/run.js";
import drill3 from "../src/data/hsk-drills/hsk3.json";
import drill4 from "../src/data/hsk-drills/hsk4.json";

// A tiny HSK 4 style paper: one question of each kind that can be checked by the app.
const paper = {
  id: "T41000", level: 4, minutes: 105, sectionMinutes: { listen: 30, read: 40, write: 25 },
  parts: [
    { id: "L1", kind: "judge", questions: [{ n: 1, statement: "★ 他去了。", transcript: ["他没去。"], answer: false }] },
    { id: "L2", kind: "choice", questions: [{ n: 2, options: ["甲", "乙", "丙", "丁"], transcript: ["男：…", "问：…"], answer: 2 }] },
    { id: "R1", kind: "pick", groups: [{ from: 3, to: 3, options: [{ id: "A", text: "其实" }, { id: "B", text: "感冒" }] }], questions: [{ n: 3, text: "我（ ）了。", answer: "B" }] },
    { id: "R2", kind: "order3", questions: [{ n: 4, tiles: ["a", "b", "c"], answer: "BCA" }] },
    { id: "W1", kind: "order", questions: [{ n: 5, tiles: ["好处", "抽烟", "对身体", "没有"], answer: "抽烟对身体没有好处。" }] },
    { id: "W2", kind: "sentence", questions: [{ n: 6, word: "吃惊", img: "W2-6.webp", model: ["她很吃惊。"] }] },
  ],
};

describe("HSK format", () => {
  it("flattens a paper into sections in order", () => {
    const s = sectionsOf(paper);
    expect(s.map((x) => x.id)).toEqual(["listen", "read", "write"]);
    expect(s.map((x) => x.questions.map((q) => q.n))).toEqual([[1, 2], [3, 4], [5, 6]]);
    expect(flatten(paper)[2].options.map((o) => o.id)).toEqual(["A", "B"]); // a pick question gets its group's options
  });
});

describe("HSK grading", () => {
  const qs = flatten(paper), q = (n) => qs.find((x) => x.n === n);
  it("marks each kind", () => {
    expect(isRight(q(1), false)).toBe(true);
    expect(isRight(q(1), true)).toBe(false);
    expect(isRight(q(2), 2)).toBe(true);
    expect(isRight(q(3), "B")).toBe(true);
    expect(isRight(q(4), "BCA")).toBe(true);
    expect(isRight(q(4), "ABC")).toBe(false);
    expect(builtOf(q(5), [1, 2, 3, 0])).toBe("抽烟对身体没有好处");
    expect(isRight(q(5), [1, 2, 3, 0])).toBe(true); // the end punctuation is not a tile
    expect(isRight(q(5), [0, 1, 2, 3])).toBe(false);
    expect(isRight(q(6), { text: "我很吃惊" })).toBe(false); // not marked yet
    expect(isRight(q(6), { text: "我很吃惊", ok: true })).toBe(true);
  });
  it("counts an order answer only when every tile is placed", () => {
    expect(isAnswered(q(5), [1, 2])).toBe(false);
    expect(isAnswered(q(5), [1, 2, 3, 0])).toBe(true);
  });
  it("scales each section to 100 and passes at 180 of 300", () => {
    const all = { 1: false, 2: 2, 3: "B", 4: "BCA", 5: [1, 2, 3, 0], 6: { text: "她很吃惊。", ok: true } };
    expect(grade(paper, all)).toMatchObject({ total: 300, pass: true, missed: [] });
    const g = grade(paper, { 1: false, 3: "B", 5: [1, 2, 3, 0] });
    expect(g.sections.map((s) => s.score)).toEqual([50, 50, 50]);
    expect(g.total).toBe(150);
    expect(g.pass).toBe(false);
    expect(g.unanswered).toEqual([2, 4, 6]);
  });
});

describe("HSK sitting", () => {
  const start = () => R.startSection(paper, R.begin(R.newRun({ paper })));
  it("lets listening end only after the recording, then gives time to check", () => {
    let r = start();
    expect(r.left).toBe(null);
    expect(R.canFinish(paper, r)).toBe(false);
    r = R.playing(paper, r, 1);
    expect(r.pos).toBe(1);
    r = R.recordingDone(paper, r);
    expect(r.left).toBe(5 * 60000);
    expect(R.canFinish(paper, r)).toBe(true);
    r = R.finishSection(paper, r);
    expect([r.stage, r.sec]).toEqual(["card", 1]);
  });
  it("moves to the next section when time is up, and hands in at the end", () => {
    let r = R.recordingDone(paper, start());
    r = R.tick(paper, r, 5000);
    r = R.tick(paper, { ...r, left: 1000 }, 5000);
    expect([r.stage, r.sec, r.timeUp]).toEqual(["card", 1, true]);
    r = R.startSection(paper, r);
    expect(r.left).toBe(40 * 60000);
    r = R.finishSection(paper, r);
    r = R.startSection(paper, r);
    r = R.answer(paper, r, 6, { text: "她很吃惊。" });
    r = R.tick(paper, { ...r, left: 10 }, 5000);
    expect(r.stage).toBe("self"); // a written sentence waits to be marked
    r = R.selfDone(R.selfMark(r, 6, true));
    expect(r.stage).toBe("done");
    expect(r.answers[6].ok).toBe(true);
  });
  it("only changes questions of the section on screen", () => {
    const r = start();
    expect(R.answer(paper, r, 3, "B")).toBe(r);
    expect(R.answer(paper, r, 1, true).answers[1]).toBe(true);
  });
  it("restores a saved sitting of the same paper only", () => {
    const r = R.playing(paper, start(), 1);
    expect(R.restore(paper, JSON.stringify(r))).toMatchObject({ stage: "q", pos: 1 });
    expect(R.restore({ ...paper, id: "X" }, JSON.stringify(r))).toBe(null);
  });
});

describe("HSK drills", () => {
  for (const d of [drill3, drill4]) {
    it(`${d.id}: every question can be answered right`, () => {
      const qs = flatten(d);
      expect(qs.length).toBeGreaterThan(50);
      expect(new Set(qs.map((q) => q.n)).size).toBe(qs.length);
      for (const q of qs) {
        if (q.kind === "order") {
          const order = [], used = new Set(), want = String(q.answer).replace(/[。？！]$/, "");
          let rest = want;
          while (rest) { const i = q.tiles.findIndex((t, k) => !used.has(k) && rest.startsWith(t)); expect(i, `q${q.n}`).toBeGreaterThanOrEqual(0); used.add(i); order.push(i); rest = rest.slice(q.tiles[i].length); }
          expect(isRight(q, order)).toBe(true);
        } else if (q.kind === "hanzi") expect(isRight(q, true)).toBe(true);
        else expect(isRight(q, q.answer), `q${q.n}`).toBe(true);
      }
    });
  }
});
