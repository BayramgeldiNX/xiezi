import { describe, it, expect } from "vitest";
import { fsrs, Rating } from "ts-fsrs";
import {
  nextMemory, nextInterval, retrievability, preview, answer, newCard, dayNo, dayStart, fuzzRange, delayLabel,
  DEFAULTS, NEW, LEARNING, REVIEW, RELEARNING, AGAIN, HARD, GOOD, EASY,
} from "../src/srs/fsrs.js";

const ref = fsrs({ enable_fuzz: false }).model;
const MIN = 6e4, DAY = 864e5;

describe("FSRS-6 memory model matches ts-fsrs", () => {
  // Random review histories: each step a grade and a gap in days (0 = same day).
  const rand = (() => { let x = 7; return () => ((x = (x * 48271) % 2147483647) / 2147483647); })();
  for (let h = 0; h < 40; h++) {
    const hist = Array.from({ length: 12 }, (_, i) => ({ g: 1 + Math.floor(rand() * 4), t: i === 0 ? 0 : Math.floor(rand() * 3) ? Math.floor(rand() * 40) : 0 }));
    it(`history ${h}`, () => {
      let mine = null, theirs = null;
      for (const { g, t } of hist) {
        mine = nextMemory(mine, t, g);
        theirs = ref.step({ memoryState: theirs, rating: g, elapsedDays: t });
        expect(mine.s).toBeCloseTo(theirs.stability, 6);
        expect(mine.d).toBeCloseTo(theirs.difficulty, 6);
        expect(nextInterval(mine.s, DEFAULTS)).toBe(ref.nextInterval(theirs, 0.9));
      }
    });
  }
  it("retrievability is 90% after one stability", () => {
    expect(retrievability(10, 10)).toBeCloseTo(0.9, 6);
    expect(retrievability(0, 10)).toBe(1);
    expect(ref.forgettingCurve({ stability: 7, difficulty: 5 }, 12)).toBeCloseTo(retrievability(12, 7), 8);
  });
  it("first grades use the initial stabilities", () => {
    expect([AGAIN, HARD, GOOD, EASY].map((g) => nextMemory(null, 0, g).s)).toEqual([0.212, 1.2931, 2.3065, 8.2956]);
    expect(Rating.Good).toBe(GOOD);
  });
});

describe("Anki steps around it", () => {
  const now = dayStart(1000) + 10 * 36e5; // 2 PM local, day 1000
  const opts = { ...DEFAULTS, fuzz: false };

  it("a new card: Again 1m, Hard 6m, Good 10m, Easy graduates", () => {
    const p = preview(newCard(), now, "x", opts);
    expect(p[AGAIN]).toMatchObject({ state: LEARNING, step: 0, due: now + MIN });
    expect(p[HARD]).toMatchObject({ state: LEARNING, step: 0, due: now + 5.5 * MIN });
    expect(p[GOOD]).toMatchObject({ state: LEARNING, step: 1, due: now + 10 * MIN });
    expect(p[EASY].state).toBe(REVIEW);
    expect(p[EASY].ivl).toBe(nextInterval(8.2956, opts));
    expect(delayLabel(p[HARD], now)).toBe("6m");
  });

  it("Good on the last step graduates to a day interval", () => {
    let c = answer(newCard(), GOOD, now, "a", opts);
    c = answer(c, GOOD, now + 10 * MIN, "b", opts);
    expect(c.state).toBe(REVIEW);
    expect(c.ivl).toBeGreaterThanOrEqual(1);
    expect(dayNo(c.due)).toBe(1000 + c.ivl);
  });

  it("a review card: Hard ≤ Good < Easy, Again relearns and counts a lapse", () => {
    let c = { ...newCard(), state: REVIEW, s: 20, d: 5, last: now - 20 * DAY, due: now, reps: 5 };
    const p = preview(c, now, "r", opts);
    expect(p[HARD].ivl).toBeLessThanOrEqual(p[GOOD].ivl);
    expect(p[EASY].ivl).toBeGreaterThan(p[GOOD].ivl);
    expect(p[AGAIN]).toMatchObject({ state: RELEARNING, lapses: 1, due: now + 10 * MIN });
    c = answer(p[AGAIN], GOOD, now + 10 * MIN, "r2", opts);
    expect(c.state).toBe(REVIEW);
  });

  it("8 lapses make a leech and suspend it", () => {
    const c = { ...newCard(), state: REVIEW, s: 2, d: 9, last: now - 3 * DAY, reps: 20, lapses: 7 };
    expect(answer(c, AGAIN, now, "l", opts)).toMatchObject({ leech: true, susp: true, lapses: 8 });
    expect(answer({ ...c, lapses: 8 }, AGAIN, now, "l", opts).susp).toBe(false);
    expect(answer({ ...c, lapses: 11 }, AGAIN, now, "l", opts).susp).toBe(true);
  });

  it("fuzz stays in Anki's range and is the same for the same review", () => {
    const c = { ...newCard(), state: REVIEW, s: 30, d: 5, last: now - 30 * DAY, reps: 4 };
    const a = preview(c, now, "same", DEFAULTS), b = preview(c, now, "same", DEFAULTS);
    expect(a[GOOD].ivl).toBe(b[GOOD].ivl);
    const plain = preview(c, now, "same", opts)[GOOD].ivl;
    const [lo, hi] = fuzzRange(plain, 30, 36500);
    expect(a[GOOD].ivl).toBeGreaterThanOrEqual(lo);
    expect(a[GOOD].ivl).toBeLessThanOrEqual(hi);
  });

  it("the day starts at 4 AM", () => {
    const d = dayStart(2000);
    expect(new Date(d).getHours()).toBe(4);
    expect(dayNo(d)).toBe(2000);
    expect(dayNo(d - 1)).toBe(1999);
  });

  it("a new card has nothing scheduled", () => {
    expect(newCard().state).toBe(NEW);
  });
});
