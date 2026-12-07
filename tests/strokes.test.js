import { describe, it, expect } from "vitest";
import chars from "../src/data/stroke-chars.gen.json";
import strokes from "../src/data/strokes.gen.json";

describe("stroke data", () => {
  it("the list of characters matches the shapes file", () => {
    expect(chars).toEqual(Object.keys(strokes));
  });

  // Where each stroke starts, in the standard order (the data package draws these characters differently).
  const starts = (c) => strokes[c].medians.map((m) => m[0].join(","));
  it("后, 所 and 害 are drawn in the standard stroke order", () => {
    expect(starts("后").slice(0, 3)).toEqual(["711,747", "334,461", "272,662"]); // 撇 横 撇
    expect(starts("所").slice(0, 4)).toEqual(["390,801", "261,513", "241,345", "190,686"]); // 撇 横折 横 撇
    expect(starts("害").slice(4, 7)).toEqual(["343,426", "479,628", "186,285"]); // 横 竖 横
  });
});
