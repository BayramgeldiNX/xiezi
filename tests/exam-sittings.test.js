import { describe, it, expect, vi, beforeEach } from "vitest";

const noop = () => {};
globalThis.document ??= { addEventListener: noop, dispatchEvent: noop, hidden: false };
// A localStorage whose keys can be listed, like the real one.
const box = {};
globalThis.localStorage = new Proxy(box, {
  get: (t, k) => ({ getItem: (x) => t[x] ?? null, setItem: (x, v) => { t[x] = String(v); }, removeItem: (x) => { delete t[x]; } })[k] ?? t[k],
});

let S;
beforeEach(async () => {
  Object.keys(box).forEach((k) => delete box[k]);
  vi.resetModules();
  S = await import("../src/exam/sittings.js");
});
const paper = () => ({ seed: 1, parts: [{ id: "read", cn: "阅读", en: "Reading", questions: [
  { n: 1, kind: "reply", shape: "choice", lesson: "b/1", key: "wb:x", src: "x", newChars: "你", text: "你好吗？", options: ["好", "不"], answer: 0 },
] }] });
const sit = (at, a = 0) => ({ paper: paper(), answers: { 1: a }, marks: { 1: true }, secs: 9, timeUp: false, at });
const made = async (at, a) => { // a sitting as another device would send it
  const s = { at, secs: 9, timeUp: false, parts: paper().parts, answers: { 1: a }, marks: {} };
  return s;
};
const cloud = (list = [], sent = []) => ({ push: async (k, s) => { sent.push([k, s.at]); }, fetch: async () => list });

describe("the last sitting", () => {
  it("is kept with its answers and marks, without what the review does not need", async () => {
    S.saveSitting("b", "s1", sit(5, 1));
    const s = await S.lastSitting("b", "s1", 5);
    expect(s).toMatchObject({ at: 5, secs: 9, answers: { 1: 1 }, marks: { 1: true } });
    expect(s.parts[0].questions[0]).toEqual({ n: 1, kind: "reply", shape: "choice", lesson: "b/1", text: "你好吗？", options: ["好", "不"], answer: 0 });
  });
  it("only the newest stays, one per test", async () => {
    S.saveSitting("b", "s1", sit(5)); S.saveSitting("b", "s1", sit(6)); S.saveSitting("b", "s2", sit(7));
    expect((await S.lastSitting("b", "s1", 6)).at).toBe(6);
    expect(Object.keys(box)).toHaveLength(2);
  });
  it("a newer one from another device is fetched, kept, and not fetched again", async () => {
    S.saveSitting("b", "s1", sit(5));
    const c = cloud([await made(8, 1), null, { at: 99 }]);
    c.fetch = vi.fn(c.fetch);
    S.setSyncer(c, "u");
    expect((await S.lastSitting("b", "s1", 8)).at).toBe(8);
    expect((await S.lastSitting("b", "s1", 8)).at).toBe(8);
    expect(c.fetch).toHaveBeenCalledTimes(1);
  });
  it("offline: this device's own if there is one, else it says so", async () => {
    S.setSyncer({ push: async () => {}, fetch: async () => { throw new Error("offline"); } }, "u");
    await expect(S.lastSitting("b", "s1", 8)).rejects.toThrow("offline");
    S.saveSitting("b", "s1", sit(5));
    expect((await S.lastSitting("b", "s1", 8)).at).toBe(5);
  });
  it("null when none was kept (a test taken before this existed)", async () => {
    S.setSyncer(cloud(), "u");
    expect(await S.lastSitting("b", "s1", 3)).toBeNull();
  });
});

describe("sync", () => {
  it("what was saved signed out is sent at sign-in, once", async () => {
    S.saveSitting("b", "s1", sit(5));
    const sent = [];
    S.setSyncer(cloud([], sent), "u");
    await new Promise((r) => setTimeout(r));
    S.setSyncer(cloud([], sent), "u");
    expect(sent).toEqual([["b/s1", 5]]);
  });
  it("another account's sitting is dropped, never sent", async () => {
    S.setSyncer({ push: async () => { throw new Error("no"); }, fetch: async () => [] }, "u1");
    S.saveSitting("b", "s1", sit(5));
    const sent = [];
    S.setSyncer(null); S.clearRemote();
    expect(Object.keys(box)).toHaveLength(1); // not uploaded yet: kept for u1
    S.setSyncer(cloud([], sent), "u2");
    expect(sent).toEqual([]);
    expect(Object.keys(box)).toHaveLength(0);
  });
  it("signing out removes what the cloud holds", async () => {
    S.setSyncer(cloud(), "u");
    S.saveSitting("b", "s1", sit(5));
    await new Promise((r) => setTimeout(r));
    S.setSyncer(null); S.clearRemote();
    expect(Object.keys(box)).toHaveLength(0);
  });
});
