import { describe, expect, test } from "vitest";
import { firstLine } from "../packages/core/discussions";
import { plainWords } from "../packages/core/plainWords";

/** PH-147: an agent's report shows without stars, and nothing of what it says is missing. */
describe("an agent's text without Markdown's marks", () => {
  test.each([
    ["**The problems are fixed.** All of them.", "The problems are fixed. All of them."],
    [
      "## What changed\n\n- One\n- **Two:** more\n  * Three",
      "What changed\n\n• One\n• Two: more\n  • Three",
    ],
    ["Run `pnpm check` and *look*.", "Run pnpm check and look."],
    ["**`hub.mjs`** is new", "hub.mjs is new"],
    ["See [the guide](https://example.com/guide).", "See the guide (https://example.com/guide)."],
    ["[https://example.com](https://example.com)", "https://example.com"],
    ["| Name | How many |\n|---|---:|\n| Bolts | 12 |", "Name | How many\nBolts | 12"],
    ["```ts\nconst a = b ** c;\n- d\n```\nDone", "const a = b ** c;\n- d\nDone"],
    // Only the name of a language goes with the marks. Words there are the agent's.
    [
      "```It also deletes the old folder\nmove files\n```",
      "It also deletes the old folder\nmove files",
    ],
    ["~~~ and it costs 40 euros\nx\n~~~", "and it costs 40 euros\nx"],
    ["```Two tests fail```\n\n```\nlog\n```", "Two tests fail\n\nlog"],
    ["1. First\n2. Second", "1. First\n2. Second"],
    ["(**“Yes”**, they said)", "(“Yes”, they said)"],
  ])("%j", (text, plain) => expect(plainWords(text)).toBe(plain));

  test.each([
    "src/**/*.ts and tests/**/*.tsx",
    "*.ts,*.js",
    "2 * 3 * 4 is 24, and 2**3**2 is 512",
    "a*b*c",
    "__init__.py and snake_case_name",
    "**open, and never closed",
    "```\nThis never ends",
    "- - -",
    "PH-12 costs $5 #3",
    "Array<string>[] and x[1](2 or 3)",
    "The rest is plain.",
  ])("%j stays as it is", (text) => expect(plainWords(text)).toBe(text));

  test("only marks go, never a letter or a number", () => {
    const pieces = [
      "**",
      "*",
      "`",
      "``",
      "a b",
      "1",
      "#",
      "- ",
      "\n",
      "[",
      "](",
      ")",
      "|",
      "---",
      "é",
      "/",
      "> ",
    ];
    let seed = 7;
    const next = (below: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % below;
    };
    const words = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "");
    for (let i = 0; i < 20_000; i++) {
      const text = Array.from({ length: 1 + next(14) }, () => pieces[next(pieces.length)]).join("");
      expect(words(plainWords(text)), JSON.stringify(text)).toBe(words(text));
    }
  });
  test.each([
    "*",
    "**a ",
    "[a](",
    "`",
    "|---",
    " ",
    "`a ",
    "| ",
    "- ",
    "~~~a\n",
    "``a`",
    "*a",
    "[",
    "|-",
  ])("a long text of nothing but %j takes no time", (piece) => {
    const text = piece.repeat(Math.ceil(30_000 / piece.length));
    const started = performance.now();
    plainWords(text);
    plainWords(`${text}x`);
    expect(performance.now() - started).toBeLessThan(500);
  });
  test("the line that stands for a topic has none either", () => {
    expect(firstLine("\n**Sync is ready.** It took [a while](https://example.com).")).toBe(
      "Sync is ready. It took a while (https://example.com).",
    );
  });
});
