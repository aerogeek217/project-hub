import { expect, test } from "vitest";
import { findable } from "../packages/core/grantReads";
import { searchPage } from "../packages/core/searching";
import { longLog } from "./fixtures/long-log";

/* That a search is quick in a project with a long history, also right after a write (B162). */

const access = { write: true, full: true, name: "Lead" };
const o = { place: () => ({ key: null, title: "Another" }), standing: () => undefined };

/** How much of the processor's time something takes, so that what else goes on doesn't count. */
const cost = (run: () => void) => {
  const from = process.cpuUsage();
  run();
  const { user, system } = process.cpuUsage(from);
  return Math.round((user + system) / 1000);
};

const line = "The hinge of the cover was moved by two millimeters e\u0301 ".repeat(400);
/** What a fixed piece of work of the same kind takes now, with letters, words and small objects. */
const yardstick = () =>
  cost(() => {
    for (let i = 0; i < 60; i++) {
      const at = new Map<string, number[]>();
      for (const m of `${line}${i}`
        .normalize("NFD")
        .toLowerCase()
        .matchAll(/[\p{L}\p{N}\p{M}]+/gu)) {
        const places = at.get(m[0]);
        if (places) places.push(m.index);
        else at.set(m[0], [m.index]);
      }
      expect(at.size).toBeGreaterThan(10);
    }
  });

test("a project with 2,000 issues and 50,000 entries is searched quickly, in any script", () => {
  const letters =
    (from: number, step = 1) =>
    (text: string) =>
      text.replace(/[a-z]/g, (c) => String.fromCharCode(from + (c.charCodeAt(0) - 97) * step));
  const scripts: Record<string, (text: string) => string> = {
    English: (text) => text,
    Cyrillic: letters(0x430),
    // Without spaces, so that a word can begin at any character.
    Chinese: (text) => letters(0x4e00, 97)(text).replaceAll(" ", ""),
    "accents apart": (text) => text.replace(/[aeiou]/g, (c) => `${c}\u0301`),
  };
  const words = [...new Set(longLog({ issues: 1, entries: 2 }).vocabulary)];
  const asked: Record<string, string> = {
    "rare words": words.slice(-2).join(" "),
    "common words": words.slice(0, 5).join(" "),
    "as many as there may be": words.slice(500, 516).join(" ").slice(0, 200),
    "what nobody wrote": "xylophone jumps",
    "a key": "LL-1999",
  };
  const slow: string[] = [];
  for (const [script, write] of Object.entries(scripts)) {
    const { shelf, after, ...made } = longLog({ accents: 0, write });
    let { p } = made;
    for (const [what, typed] of Object.entries(asked)) {
      const yards = [yardstick()];
      const took = [0, 1].map(() => {
        // Another object each time, as after a write, so nothing is kept from the last one.
        p = after(p, "A comment");
        const ms = cost(() => {
          const { things } = findable(shelf, p, access, o);
          const reply = searchPage(things, write(typed), 0, () => ({}));
          expect(JSON.stringify(reply).length).toBeLessThanOrEqual(5_000);
        });
        yards.push(yardstick());
        return ms;
      });
      // Other programs can double what a search takes, since they share the processor's memory, and
      // they do the same to the yardstick. So this is no number of milliseconds. The slowest takes
      // about half of it, 0.8 s on a computer that does nothing else, as in ADR 0084.
      const yard = yards.reduce((sum, ms) => sum + ms, 0) / yards.length;
      if (Math.min(...took) > 28 * yard)
        slow.push(`${script}, ${what}: ${took.join(" and ")} ms, with ${Math.round(yard)} for one`);
    }
  }
  expect(slow).toEqual([]);
}, 120_000);

test("a text that is made to be slow isn't", () => {
  const thing = (text: string) => ({
    ...{ names: [], title: { text: "Slow", at: "2026-01-01" }, row: () => ({}) },
    passages: [{ text, at: "2026-01-01", ref: {} }],
  });
  const signs = Array.from({ length: 16 }, (_, i) => String.fromCharCode(0x4e00 + i * 7));
  const pairs = Array.from({ length: 16 }, (_, i) => `${"abcdefghijklmnop"[i]}e`);
  for (const [text, typed] of [
    ["a".repeat(500_000), "a".repeat(150)],
    [`${"a".repeat(500_000)} ab`, "ab aab"],
    ["ab ".repeat(200_000), "ab"],
    [`${"- ".repeat(200_000)}ab`, "ab"],
    [`${"é\u0301".repeat(200_000)} ab`, "ab"],
    ["滑块".repeat(200_000), "滑块"],
    [" ".repeat(500_000), "ab"],
    // Everything in one line is what was looked for.
    [signs.join("").repeat(20_000), signs.join(" ")],
    [`${pairs.join(" ")} `.repeat(8_000), pairs.join(" ")],
    ["aB".repeat(200_000), "xyz"],
  ] as const) {
    const took = cost(() => searchPage([thing(text)], typed, 0, () => ({})));
    expect(took, text.slice(-9)).toBeLessThan(1_000);
  }
}, 30_000);
