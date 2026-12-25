import { expect, test } from "vitest";
import {
  type Findable,
  fold,
  lineOf,
  matcherOf,
  ranked,
  searchMost,
  searchPage,
  shortened,
  wordsMost,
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
const fits = (text: string, words: string) =>
  ranked(things({ title: "-", texts: [text] }), words).matches[0]?.all === true;
const line = (text: string, words: string) => lineOf(text, matcherOf(wordsOf(words)));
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
  expect(typed("don't drop the user's l'écran")).toEqual(["drop", "user", "ecran"]);
  expect(typed("package/core/client.ts")).toEqual(["package", "core", "client", "ts"]);
  expect(typed("PS-12, ps-r3")).toEqual(["ps-12", "ps-r3"]);
  expect(fits("Same as PS-12.", "ps-12")).toBe(true);
  expect(fits("Same as PS-120 and XPS-12", "ps-12")).toBe(false);
  expect(fits("Since 0.4.2", "0.4.2")).toBe(true);
  expect(fits("Since 0.5, 4 of 2", "0.4.2")).toBe(false);
  // Each once, and the little words only count alone.
  expect(typed("it doesn't save and won't save")).toEqual(["save"]);
  expect(typed("the slider and the slider")).toEqual(["slider"]);
  expect(typed("how to")).toEqual(["how", "to"]);
  for (const none of ["", "  ", "!?.. *()[", "\u200b\u202e"]) {
    expect(typed(none)).toEqual([]);
    expect(page(things({ title: "Anything" }), none)).toEqual({ refused: "noWords" });
  }
});

test("a key, a version and a word with a dash count however they are written", () => {
  for (const dash of ["-", "\u2010", "\u2011", "\u2013", "\u2212", "\uff0d", " ", "_", ""]) {
    expect(fits(`Same as PH${dash}12, see there`, "PH-12"), dash).toBe(true);
    expect(fits("Same as PH-12, see there", `ph${dash}12`), dash).toBe(true);
    if (dash === " ") continue;
    const all = [
      { title: "Own", names: ["PH-12"] },
      { title: "PH-12", at: 1 },
    ];
    expect(order(all, `PH${dash}12`), dash).toEqual(["Own", "PH-12"]);
  }
  for (const [text, words] of [
    ["Since v0.19.0 it jumps", "0.19.0"],
    ["Since 0.19.0 it jumps", "v0.19.0"],
    ["Broken in 0.4.2rc1", "0.4.2"],
    ["The phase 3 plan", "phase-3"],
    ["Level-2 is off", "level 2"],
    ["Read it as UTF8", "utf-8"],
    ["Sign-in fails", "signin"],
    ["Signin fails", "sign-in"],
    ["Re-open the file", "reopen"],
    ["An e-mail", "email"],
    ["call setTempo() first", "tempo"],
    ["call set_tempo first", "settempo"],
    ["call fooBar first", "foo bar"],
  ])
    expect(fits(text as string, words as string), `${text}: ${words}`).toBe(true);
  // Part of a word counts only where nothing has the word itself.
  expect(order([{ title: "The tempo" }, { title: "setTempo" }], "tempo")).toEqual(["The tempo"]);
  expect(fits("Same as PH-120", "ph12")).toBe(false);
  expect(fits("The phase 30 plan", "phase-3")).toBe(false);
});

test("an English ending doesn't matter, whoever wrote it", () => {
  for (const forms of [
    "crash crashes crashed crashing",
    "stop stops stopped stopping",
    "save saves saved saving",
    "rename renames renamed renaming",
    "close closes closed closing",
    "delete deletes deleted deleting",
    "merge merges merged merging",
    "use uses used using",
    "try tries tried trying",
    "copy copies copied copying",
    "battery batteries",
    "patch patches",
    "ask asks asked asking",
    "add adds added adding",
    "install installs installed installing",
    "control controls controlled controlling",
    "miss misses missed missing",
    "fill fills filled filling",
    "status statuses",
  ]) {
    const all = forms.split(" ");
    for (const one of all)
      for (const other of all) expect(fits(`It ${one} here`, other), `${one} ${other}`).toBe(true);
  }
  // What only looks like an ending stays, or a word would find what has nothing to do with it.
  const whole = ["string", "speed", "need", "glass", "bus", "status", "series", "timing", "red"];
  for (const word of whole) expect(fits(`One ${word} here`, word), word).toBe(true);
  for (const [text, word] of [
    ["Replace the button", "reply"],
    ["Mission control", "missing"],
    ["Storage is full", "story"],
    ["File list", "filling"],
    ["Password field", "passing"],
    ["It is not here", "note"],
    ["Give it to us", "use"],
  ])
    expect(fits(text as string, word as string), `${text}: ${word}`).toBe(false);
});

test("nothing typed is a pattern", () => {
  for (const pattern of [".*", "slid.*", "[a-z]+", "(a+)+$", "\\w", "s|j"])
    expect(order([{ title: "The Xlider Xumps" }], pattern), pattern).toEqual([]);
  expect(order([{ title: "The slider (a+)+$" }], "(a+)+$")).toHaveLength(1);
});

test("a key comes first, then what has the words in its title, in one text and in several", () => {
  const all: Texts[] = [
    { title: "Across", texts: ["the slider", "it jumps"], at: 8 },
    { title: "Far apart", texts: [`the slider ${"and so on ".repeat(30)} jumps`], at: 9 },
    { title: "In a note", texts: ["the slider jumps"], at: 7 },
    { title: "Slider jumps, older", at: 1 },
    { title: "Slider jumps, newer", at: 2 },
    { title: "Slider jumping", at: 5 },
    { title: "Nothing of it", at: 10 },
    { title: "Known by its key", names: ["PS-4"], at: 0 },
  ];
  expect(order(all, "slider jumps")).toEqual([
    ...["Slider jumps, newer", "Slider jumps, older", "Slider jumping"],
    ...["In a note", "Far apart", "Across"],
  ]);
  expect(order(all, "PS-4 slider jumps")[0]).toBe("Known by its key");
  expect(order(all, "ps-4")).toEqual(["Known by its key"]);
  const [first] = page(things(...all), "ps-4").results;
  expect(first).toMatchObject({ title: "Known by its key", in: "key" });
  // An own ID is a name too, and an ID that only begins alike isn't.
  expect(order([{ title: "Own", names: ["H33"] }, { title: "H330" }], "h33")).toEqual(["Own"]);
  expect(order([{ title: "Own", names: ["A.2"] }, { title: "A 2" }], "see (a.2)")[0]).toBe("Own");
});

test("a word itself comes before one that begins like it or is another form of it", () => {
  const titled = (...all: string[]) => all.map((title, at) => ({ title, at }));
  expect(order(titled("Reply fails", "Replace fails", "Replay fails"), "reply fails")[0]).toBe(
    "Reply fails",
  );
  const logs = titled("The log is empty", "Login page", "Logo is blurred", "Logic of the queue");
  expect(order(logs, "log")[0]).toBe("The log is empty");
});

test("one word that is nowhere on it doesn't take the right one from its place", () => {
  const words = "queue reply board export theme sound panel search layout report agent grant".split(
    " ",
  );
  // Whatever is written on many others has some of the words, near each other or in many notes.
  const others: Texts[] = Array.from({ length: 200 }, (_, i) => ({
    title: `The ${words[i % 12]} and the ${words[(i * 5 + 3) % 12]}`,
    texts: words.map((word, n) => `The ${word} ${n % 2 ? "jumps" : "drifts"} at the low end`),
    at: 10 + i,
  }));
  const right: Texts = { title: "Metronome drifts at the low end of its range", at: 0 };
  const pasted: Texts = {
    title: "Nightly log",
    texts: ["metronome ok. drifts none. low ok. range ok. stutters none. ".repeat(3)],
    at: 300,
  };
  const all = [right, ...others, pasted];
  expect(order(all, "metronome drifts low range stutters")[0]).toBe(right.title);
  expect(order(all, "metronome drifts low end panel")[0]).toBe(right.title);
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
  expect(line(text, "slider jumps")).toBe("**The slider** jumps at the low end");
  const long = `${"before it ".repeat(300)}the slider jumps at the low end ${"after it ".repeat(300)}`;
  const shown = line(long, "jumps slider");
  expect(shown.length).toBeLessThanOrEqual(200);
  expect(shown).toMatch(/^…\S.* the slider jumps at the low end .*\S…$/);
  // Where the words are far apart, as many as fit are in it.
  const apart = `slider ${"x ".repeat(400)}low jumps ${"y ".repeat(400)}`;
  expect(line(apart, "slider low jumps")).toContain("low jumps");
});

test("a line is never cut inside a character, and is cut right where folding changes lengths", () => {
  const smile = "\u{1f600}";
  for (const pad of [0, 1, 2, 3]) {
    const text = `${"x".repeat(pad)}${smile.repeat(200)} jumps ${smile.repeat(200)}`;
    const shown = line(text, "jumps");
    expect(shown).toContain("jumps");
    expect(shown).not.toMatch(/\p{Cs}/u);
    expect(shown.length).toBeLessThanOrEqual(200);
  }
  const wide = `${"ß½ﬃ".repeat(300)} jumps ${"é".normalize("NFD").repeat(300)}`;
  const shown = line(wide, "jumps");
  expect(shown).toContain("jumps");
  expect(shown).not.toMatch(/^…\p{M}/u);
  expect(line(`${"滑块".repeat(300)}低端${"跳动".repeat(300)}`, "低端")).toContain("低端");
});

test("the line shown has a word that was looked for, whatever is in the text", () => {
  // Characters that change their length or join what is beside them, and words of every kind.
  const bits = [
    ...[
      "slider",
      "Jump",
      "é",
      "e\u0301",
      "\u{1f600}",
      "滑块",
      "フィルター",
      "\n",
      "\r",
      "\u2028",
      " ",
    ],
    ...[
      " ",
      "\u202e",
      "\u0000",
      "ß",
      "ﬃ",
      "PH-12",
      "-",
      "- ",
      "# ",
      "\t",
      "ะ",
      "เสียง",
      "ا",
      "\u0651",
    ],
    ...["\ud83d", "İ", "x".repeat(90), ".", "'", "’", "o'brien", "0.4.2", "½", "Ａ", "한국"],
    ...["\u1100\u1161", "\u200d", "👨\u200d👩\u200d👧", "\u0085"],
  ];
  const words =
    "slider jumps ph-12 滑块 フィルター 0.4.2 เสียง 한국 ss istanbul a e brien ffi x".split(" ");
  let seed = 9;
  const some = <T>(all: readonly T[]) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return all[seed % all.length] as T;
  };
  let looked = 0;
  for (let i = 0; i < 3_000; i++) {
    const text = Array.from({ length: 1 + (i % 60) }, () => some(bits) + some(["", "", " "])).join(
      "",
    );
    const typed = Array.from({ length: 1 + (i % 3) }, () => some(words)).join(" ");
    const [row] = page(things({ title: "-", texts: [text] }), typed).results;
    if (!row) continue;
    looked++;
    const shown = row.line ?? "";
    expect(
      order([{ title: "-", texts: [shown] }], typed),
      JSON.stringify([typed, text]),
    ).toHaveLength(1);
    expect(shown.length).toBeLessThanOrEqual(200);
  }
  expect(looked).toBeGreaterThan(1_000);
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

test("so many words are looked for at once, and no more", () => {
  const all = things({ title: "Slider jumps" });
  const words = Array.from({ length: wordsMost }, (_, i) => `word${"abcdefghijklmnopqrst"[i]}`);
  expect(page(all, words.join(" "))).toMatchObject({ count: 0 });
  expect(page(all, `${words.join(" ")} slider`)).toEqual({ refused: "manyWords" });
  // The little ones and what comes again don't count.
  expect(page(all, `the ${words.join(" and ")} ${words[0]}`)).toMatchObject({ count: 0 });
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
  // Unless the reader may not know when it was written.
  const unknown = { ...(all[0] as Findable), title: { text: "Slider jumps", at: "" } };
  expect(page([unknown], "slider").results).toEqual([{ title: "Slider jumps", in: "title" }]);
});

test("folding is the same whichever way a text was typed", () => {
  for (const text of ["Ångström", "ﬁlter", "ガギ", "한국어", "हिन्दी"])
    expect(fold(text.normalize("NFD"))).toBe(fold(text.normalize("NFC")));
});
