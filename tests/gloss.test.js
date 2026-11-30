import { describe, it, expect, vi, beforeAll } from "vitest";
import fs from "fs";
import { glossWords, shortSense } from "../src/lib/dict.js";

// The dictionary shards come from public/dict, read from disk instead of fetched.
beforeAll(() => {
  vi.stubGlobal("fetch", async (url) => {
    const f = "public/dict/" + String(url).split("dict/")[1];
    return fs.existsSync(f) ? { ok: true, json: async () => JSON.parse(fs.readFileSync(f, "utf8")) } : { ok: false, status: 404 };
  });
});

describe("word-by-word English for grammar examples", () => {
  it("keeps senses short, without cross-references", async () => {
    const en = await shortSense("来");
    expect(en).toBeTruthy();
    expect(en).not.toMatch(/\[|\(/);
  });
  it("splits a sentence into dictionary words and skips punctuation", async () => {
    const g = await glossWords("我来介绍一下儿。");
    expect(g.map((x) => x.w).join("")).toBe("我来介绍一下儿");
    expect(g.find((x) => x.w === "介绍")?.en).toBeTruthy();
    expect(g.every((x) => x.en)).toBe(true);
  });
});
