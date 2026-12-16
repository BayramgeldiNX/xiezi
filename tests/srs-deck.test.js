import { describe, it, expect } from "vitest";
import { replay, buildQueue, nextCard, estimate, deckStats, seedCard } from "../src/srs/deck.js";
import { dayStart, dayNo, NEW, LEARNING, REVIEW, AGAIN, GOOD, EASY } from "../src/srs/fsrs.js";

const MIN = 6e4, DAY = 864e5;
const now = dayStart(3000) + 9 * 36e5; // 1 PM on day 3000
const set = { newPerDay: 2, maxReviews: 10 };
const ids = ["r:一", "l:一", "r:二", "l:二", "r:三", "l:三", "r:四"];

describe("replay", () => {
  it("rebuilds cards from answers in time order, whatever order the devices sent them", () => {
    const a = [["r:一", now - 20 * MIN, GOOD, 0.9]], b = [["r:一", now - 10 * MIN, GOOD, 0.9]];
    const one = replay([...a, ...b], now), two = replay([...b, ...a], now);
    expect(one.cards.get("r:一")).toEqual(two.cards.get("r:一"));
    expect(one.cards.get("r:一").state).toBe(REVIEW);
    expect(one.today).toMatchObject({ newDone: 1, answers: 2 });
    expect(one.today.words.has("一")).toBe(true);
  });

  it("a known-word seed only counts while the card is new", () => {
    const st = replay([["r:二", now - 5 * MIN, AGAIN, 0.9], ["r:二", now, "K", 30, 4, now - 2 * DAY]], now);
    expect(st.cards.get("r:二").state).toBe(LEARNING);
    const seeded = replay([["r:三", now, "K", 7, 4, now - 10 * DAY]], now).cards.get("r:三");
    expect(seeded).toMatchObject({ state: REVIEW, s: 7 });
    expect(dayNo(seeded.due)).toBeLessThanOrEqual(dayNo(now));
  });

  it("suspend and unsuspend", () => {
    const st = replay([["r:一", now - 1, "S"]], now);
    expect(st.cards.get("r:一").susp).toBe(true);
    expect(replay([["r:一", now - 2, "S"], ["r:一", now - 1, "U"]], now).cards.get("r:一").susp).toBe(false);
  });
});

describe("the queue", () => {
  it("new cards in book order, one per word, up to the daily limit", () => {
    const q = buildQueue(replay([], now), ids, set, now);
    expect(q.fresh).toEqual(["r:一", "r:二"]);
    expect(q.review).toEqual([]);
  });

  it("buries a word's other cards after one is answered today", () => {
    const st = replay([["r:一", now - 30 * MIN, EASY, 0.9]], now);
    const q = buildQueue(st, ids, set, now);
    expect(q.fresh).toEqual(["r:二"]); // l:一 waits for tomorrow, and one new card is used up
  });

  it("due reviews, learning cards first when due, and waiting for the next step", () => {
    const st = replay([["r:二", now - 2 * MIN, GOOD, 0.9]], now); // learning, due in 8 minutes
    st.cards.set("r:三", seedCard(5, 5, now - 20 * DAY));
    const q = buildQueue(st, ids, { newPerDay: 0, maxReviews: 10 }, now);
    expect(q.review).toEqual(["r:三"]);
    expect(nextCard(st, q, 0, now).id).toBe("r:三");
    expect(nextCard(st, q, 0, now + 9 * MIN).id).toBe("r:二");
    const empty = { learn: ["r:二"], review: [], fresh: [] };
    expect(nextCard(st, empty, 0, now - 30 * MIN).wait).toBeGreaterThan(0);
  });

  it("the review limit", () => {
    const st = replay([], now);
    for (const id of ids) st.cards.set(id, seedCard(3, 5, now - 30 * DAY));
    expect(buildQueue(st, ids, { newPerDay: 0, maxReviews: 3 }, now).review).toHaveLength(3);
  });
});

describe("words known from lessons", () => {
  const stats = {
    "f:好": { n: 4, ok: 4, miss: 0, last: now - 5 * DAY, lastOk: true, streak: 3 },
    "l:好": { n: 2, ok: 1, miss: 1, last: now - DAY, lastOk: false, streak: 0 },
    "q:坏": { n: 1, ok: 1, miss: 0, last: now, lastOk: true, streak: 1 },
  };
  const get = (k) => stats[k] || null;
  it("uses the card type's own results", () => {
    expect(estimate("好", "r", get)).toEqual({ s: 7, d: 3, last: now - 5 * DAY });
    expect(estimate("好", "l", get)).toBeNull(); // last listening was wrong: stays new
  });
  it("borrows from another type, a little weaker", () => {
    expect(estimate("好", "c", get)).toMatchObject({ s: 3.5, d: 4 });
  });
  it("one right answer is not enough", () => {
    expect(estimate("坏", "r", get)).toBeNull();
  });
});

describe("stats", () => {
  it("counts and forecast", () => {
    const st = replay([["r:一", now - 30 * MIN, EASY, 0.9]], now);
    const d = deckStats(st, ids, now);
    expect(d.fresh).toBe(6);
    expect(d.young + d.mature).toBe(1);
    expect(d.forecast.reduce((a, b) => a + b, 0)).toBe(1);
    expect(NEW).toBe(0);
  });
});
