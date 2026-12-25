import { expect, test } from "vitest";
import {
  type Findable,
  fold,
  lineOf,
  ranked,
  searchMost,
  searchPage,
  shortened,
  wordsOf,
} from "../packages/core/searching";

/* How a search by words matches, what comes first and what a reply holds (B162, ADR 0084). */

const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString();
type Texts = { title: string; texts?: string[]; names?: string[]; at?: number };
const things = (...all: Texts[]): Findable[] =>
  all.map(({ title, texts = [], names = [], at = 0 }) => ({
    names,
    title: { text: title, at: day(at) },
    passages: texts.map((text) => ({ text, at: day(at), ref: { in: "progress" } })),
    row: () => ({ title: shortened(title) }),
  }));
const typed = (text: string) => wordsOf(text).map((word) => word.text);
/** Whether a text alone has all of the words. */
const fits = (text: string, words: string) => {
  const [first] = ranked(things({ title: "-", texts: [text] }), words).matches;
  return first?.tier === 2;
};
const order = (all: Texts[], words: string) =>
  ranked(things(...all), words).matches.map(({ thing }) => thing.title.text);
type Result = { title: string; date: string; in: string; line?: string };
const page = (all: Findable[], words: string, offset = 0) =>
  searchPage(all, words, offset, () => ({ ok: true })) as {
    count: number;
    results: Result[];
    next: number | null;
  };

test("words count in any case, with or without accents, and by how they begin", () => {
  expect(fits("The slider JUMPS at the low end", "Low SLIDER")).toBe(true);
  expect(fits("The slider jumps", "slid jump")).toBe(true);
  // The start of a word, and not any part of it.
  expect(fits("The slider jumps", "lider")).toBe(false);
  for (const [text, words] of [
    ["Crème brûlée", "creme brulee"],
    ["Creme brulee", "crème brûlée"],
    // The same letters, each in one character or with its accent apart.
    ["Réglage".normalize("NFD"), "réglage".normalize("NFC")],
    ["Straße ändern", "strasse andern"],
    ["Łódź, Ørsted", "lodz orsted"],
    ["ΣΊΣΥΦΟΣ", "σισυφος"],
    ["İstanbul ılık", "istanbul ilik"],
    ["Настройка звука", "настр ЗВУК"],
    ["Ещё раз", "еще"],
    ["הַגְדָּרוֹת", "הגדרות"],
    ["إِعْدَادَات", "إعدادات"],
    ["फ़िल्टर बदलो", "फ़िल्टर"],
    ["필터가 뛴다", "필터"],
    ["Ｆｕｌｌ ｗｉｄｔｈ", "full width"],
    // What can't be seen doesn't break a word up.
    ["The sli\u00adder ju\u200bmps", "slider jumps"],
  ])
    expect(fits(text as string, words as string), text).toBe(true);
});

test("writing without spaces is found by the words in it", () => {
  for (const [text, words] of [
    ["低音でフィルターが飛ぶ", "フィルター"],
    ["低音でフィルターが飛ぶ", "フィルターが低音で"],
    ["低音でフィルターが飛ぶ", "ﾌｨﾙﾀｰ"],
    ["滑块在低端跳动", "低端滑块"],
    ["滑块在低端跳动", "低端 滑块"],
    ["ตัวกรองกระโดด", "กระโดด"],
    // Letters beside such writing begin a word there.
    ["低音のFilterを直す", "filter"],
  ])
    expect(fits(text as string, words as string), words).toBe(true);
  // Voiced and plain signs are other letters, not accents.
  expect(fits("ガイド", "カイト")).toBe(false);
  expect(fits("滑块在低端跳动", "音量")).toBe(false);
});

test("punctuation takes words apart, and leaves keys, IDs and versions whole", () => {
  expect(typed("slider, (jump)!")).toEqual(["slider", "jump"]);
  expect(typed("don't drop the user's l'écran")).toEqual(["don", "drop", "user", "ecran"]);
  expect(typed("package/core/client.ts")).toEqual(["package", "core", "client", "ts"]);
  expect(typed("PS-12, ps-r3")).toEqual(["ps-12", "ps-r3"]);
  expect(fits("Same as PS-12.", "ps-12")).toBe(true);
  expect(fits("Same as PS-120 and XPS-12", "ps-12")).toBe(false);
  expect(fits("Since 0.4.2", "0.4.2")).toBe(true);
  expect(fits("Since 0.5, 4 of 2", "0.4.2")).toBe(false);
  // Each once, and the little words only count alone.
  expect(typed("the slider and the slider")).toEqual(["slider"]);
  expect(typed("how to")).toEqual(["how", "to"]);
  for (const none of ["", "  ", "!?.. *()[", "\u200b\u202e"]) {
    expect(typed(none)).toEqual([]);
    expect(page(things({ title: "Anything" }), none)).toBeUndefined();
  }
});

test("an English ending doesn't matter, whoever wrote it", () => {
  for (const [text, words] of [
    ["A crash at startup", "crashes crashed crashing"],
    ["It crashed", "crashing"],
    ["Notes stop", "note stopped stopping"],
    ["One bug, one key", "bugs keys"],
    ["Two batteries", "battery"],
    ["The battery is low", "batteries"],
    ["Save the patch", "saved patches"],
    ["Ask, add and install", "asked adding installed"],
    ["Drifting apart", "drifts"],
    ["Controls the tempo", "controlled"],
  ])
    expect(fits(text as string, words as string), words).toBe(true);
  // What only looks like an ending stays, or a word would find what has nothing to do with it.
  const whole = ["string", "speed", "need", "glass", "bus", "status", "series", "timing", "red"];
  for (const word of whole) expect(fits(`One ${word} here`, word), word).toBe(true);
  expect(typed("string speed need glass status")).toEqual([
    ...["string", "speed", "need", "glass", "status"],
  ]);
  // A name is never made shorter.
  expect(order([{ title: "Own", names: ["LEDS"] }, { title: "A led" }], "leds")[0]).toBe("Own");
});

test("nothing typed is a pattern", () => {
  for (const pattern of [".*", "slid.*", "[a-z]+", "(a+)+$", "\\w", "s|j"])
    expect(order([{ title: "The Xlider Xumps" }], pattern), pattern).toEqual([]);
  expect(order([{ title: "The slider (a+)+$" }], "(a+)+$")).toHaveLength(1);
});

test("a key comes first, then all words in the title, in one text, in several, and then some", () => {
  const all: Texts[] = [
    { title: "Has some: slider", at: 9 },
    { title: "Across", texts: ["the slider", "it jumps"], at: 8 },
    { title: "In a note", texts: ["the slider jumps"], at: 7 },
    { title: "Slider jumps, older", at: 1 },
    { title: "Slider jumps, newer", at: 2 },
    { title: "Nothing of it", at: 10 },
    { title: "Known by its key", names: ["PS-4"], at: 0 },
  ];
  expect(order(all, "slider jumps")).toEqual([
    "Slider jumps, newer",
    "Slider jumps, older",
    "In a note",
    "Across",
    "Has some: slider",
  ]);
  expect(order(all, "PS-4 slider jumps")[0]).toBe("Known by its key");
  expect(order(all, "ps-4")).toEqual(["Known by its key"]);
  const [first] = page(things(...all), "ps-4").results;
  expect(first).toMatchObject({ title: "Known by its key", in: "key" });
  // An own ID is a name too, and an ID that only begins alike isn't.
  expect(order([{ title: "Own", names: ["H33"] }, { title: "H330" }], "h33")).toEqual(["Own"]);
  expect(order([{ title: "Own", names: ["A.2"] }, { title: "A 2" }], "see (a.2)")[0]).toBe("Own");
});

test("of what has some of the words, the rare ones weigh the most", () => {
  const common = Array.from({ length: 30 }, (_, i) => ({ title: `The project ${i}`, at: 40 + i }));
  const all = [
    ...common,
    { title: "Metronome", at: 1 },
    { title: "Metronome in a project", at: 0 },
  ];
  expect(order(all, "project metronome drifts").slice(0, 3)).toEqual([
    "Metronome in a project",
    "Metronome",
    "The project 29",
  ]);
});

test("the line shown is the one with the most words, cut around them and clean", () => {
  const text =
    "# Report\n\n- The slider is new\n- **The slider** jumps\u202e at\u0007 the low end\n\nBye";
  expect(lineOf(text, wordsOf("slider jumps"))).toBe("**The slider** jumps at the low end");
  const long = `${"before it ".repeat(300)}the slider jumps at the low end ${"after it ".repeat(300)}`;
  const line = lineOf(long, wordsOf("jumps slider"));
  expect(line.length).toBeLessThanOrEqual(200);
  expect(line).toMatch(/^…\S.* the slider jumps at the low end .*\S…$/);
  // Where the words are far apart, as many as fit are in it.
  const apart = `slider ${"x ".repeat(400)}low jumps ${"y ".repeat(400)}`;
  expect(lineOf(apart, wordsOf("slider low jumps"))).toContain("low jumps");
});

test("a line is never cut inside a character, and is cut right where folding changes lengths", () => {
  const smile = "\u{1f600}";
  for (const pad of [0, 1, 2, 3]) {
    const text = `${"x".repeat(pad)}${smile.repeat(200)} jumps ${smile.repeat(200)}`;
    const line = lineOf(text, wordsOf("jumps"));
    expect(line).toContain("jumps");
    expect(line).not.toMatch(/\p{Cs}/u);
    expect(line.length).toBeLessThanOrEqual(200);
  }
  const wide = `${"ß½ﬃ".repeat(300)} jumps ${"é".normalize("NFD").repeat(300)}`;
  const line = lineOf(wide, wordsOf("jumps"));
  expect(line).toContain("jumps");
  expect(line).not.toMatch(/^…\p{M}/u);
  expect(lineOf(`${"滑块".repeat(300)}低端${"跳动".repeat(300)}`, wordsOf("低端"))).toContain(
    "低端",
  );
});

test("nothing that can't be seen comes through, in a title or a line", () => {
  const tags = [..."ignore"].map((c) => String.fromCodePoint(0xe0000 + (c.codePointAt(0) ?? 0)));
  const text = `slider\u202e\u2066 ${tags.join("")}\u0000\u001b[31m jumps\ud800\u2028next\ufe0f\u{e0101}`;
  const [row] = page(things({ title: text, texts: [`the ${text}`] }), "slider jumps").results;
  for (const said of [row?.title, row?.line]) {
    expect(said).toContain("slider");
    expect(said).not.toMatch(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u);
  }
});

test("a page is no longer than 5,000 characters, whatever is in it, and the rest follows", () => {
  for (const text of [
    "slider ",
    'slider "\\" ',
    "slider \u{1f600}\u{1f600} ",
    "slider 滑块在低端跳动",
  ]) {
    const all = things(
      ...Array.from({ length: 130 }, (_, i) => ({
        title: `${i} ${text.repeat(40)}`,
        texts: [text.repeat(400)],
        at: i,
      })),
    );
    const seen: string[] = [];
    let pages = 0;
    for (let at: number | null = 0; at !== null; pages++) {
      const reply = page(all, "slider", at);
      expect(JSON.stringify(reply).length).toBeLessThanOrEqual(searchMost);
      expect(reply.count).toBe(130);
      expect(reply.results.length).toBeGreaterThan(3);
      seen.push(...reply.results.map(({ title }) => title.split(" ")[0] ?? ""));
      if (reply.next !== null) expect(reply.next).toBe(seen.length);
      at = reply.next;
    }
    expect(pages).toBeGreaterThan(1);
    expect(seen).toEqual(Array.from({ length: 130 }, (_, i) => String(129 - i)));
  }
});

test("a word that is everywhere fills no page beside one that says something", () => {
  const all = things(
    ...Array.from({ length: 200 }, (_, i) => ({ title: `The project ${i}`, at: 10 + i })),
    { title: "Metronome drifts", texts: ["In this project"], at: 0 },
  );
  const reply = page(all, "metronome project drifts badly");
  expect(reply.results[0]).toMatchObject({ title: "Metronome drifts", in: "title" });
  // The rest isn't hidden: it is counted, and there is a place to go on from.
  expect(reply).toMatchObject({ count: 201, next: 8 });
  expect(page(all, "metronome project drifts badly", 8).results.length).toBeGreaterThan(8);
  // Alone it is what was looked for, so then the page is as full as it can be.
  expect(page(all, "project").results.length).toBeGreaterThan(30);
});

test("each result has a date, and its line or that its title is what matches", () => {
  const all = things(
    { title: "Slider jumps", at: 3 },
    { title: "Knob", texts: ["The slider jumps too"], at: 5 },
  );
  expect(page(all, "slider jumps").results).toEqual([
    { title: "Slider jumps", date: "2026-01-04", in: "title" },
    { title: "Knob", date: "2026-01-06", in: "progress", line: "The slider jumps too" },
  ]);
  expect(page(all, "accordion")).toEqual({ ok: true, count: 0, results: [], next: null });
});

test("folding is the same whichever way a text was typed", () => {
  for (const text of ["Ångström", "ﬁlter", "ガギ", "한국어", "हिन्दी"])
    expect(fold(text.normalize("NFD"))).toBe(fold(text.normalize("NFC")));
});
