import { expect, test } from "vitest";
import { findable } from "../packages/core/grantReads";
import { searchPage } from "../packages/core/searching";
import { longLog } from "./fixtures/long-log";

/* That a search is quick in a project with a long history, also right after a write (B162). */

const access = { write: true, full: true, name: "Lead" };
const o = { place: () => ({ key: null, title: "Another" }), standing: () => undefined };

test("a project with 2,000 issues and 50,000 entries is searched well within a second", () => {
  const { shelf, vocabulary, after, ...made } = longLog();
  let { p } = made;
  const words = [...new Set(vocabulary)];
  /** What is typed, and how many milliseconds it may take where other work goes on beside it. */
  const asked: Record<string, [typed: string, most: number]> = {
    "rare words": [words.slice(-4).join(" "), 1_000],
    "common words": [words.slice(0, 5).join(" "), 1_000],
    "what every text has": ["k l m s u", 1_000],
    "what nobody wrote": ["xylophone jumps where nobody looked", 1_000],
    "a key": ["LL-1999", 1_000],
    Japanese: ["フィルターが低い音で飛ぶ", 1_000],
    "one letter over and over": ["a".repeat(200), 1_000],
    "as many words as there is room for": [words.slice(500, 540).join(" ").slice(0, 200), 2_000],
  };
  const times: Record<string, number[]> = {};
  for (let i = 0; i < 2; i++)
    for (const [what, [typed]] of Object.entries(asked)) {
      // Another object each time, as after a write, so nothing is kept from the last one.
      p = after(p, `A comment of ${i}`);
      const from = performance.now();
      const { things } = findable(shelf, p, access, o);
      const reply = searchPage(things, typed, 0, () => ({}));
      const took = performance.now() - from;
      times[what] = [...(times[what] ?? []), Math.round(took)];
      expect(JSON.stringify(reply).length).toBeLessThanOrEqual(5_000);
    }
  for (const [what, took] of Object.entries(times))
    expect(Math.min(...took), what).toBeLessThan(asked[what]?.[1] ?? 0);
}, 120_000);

test("a text that is made to be slow isn't", () => {
  const thing = (text: string) => ({
    ...{ names: [], title: { text: "Slow", at: "2026-01-01" }, row: () => ({}) },
    passages: [{ text, at: "2026-01-01", ref: {} }],
  });
  for (const [text, typed] of [
    ["a".repeat(500_000), "a".repeat(150)],
    [`${"a".repeat(500_000)} ab`, "ab aab"],
    ["ab ".repeat(200_000), "ab"],
    [`${"- ".repeat(200_000)}ab`, "ab"],
    [`${"é\u0301".repeat(200_000)} ab`, "ab"],
    ["滑块".repeat(200_000), "滑块"],
    [" ".repeat(500_000), "ab"],
  ] as const) {
    const from = performance.now();
    searchPage([thing(text)], typed, 0, () => ({}));
    expect(performance.now() - from, text.slice(-9)).toBeLessThan(1_000);
  }
}, 30_000);
