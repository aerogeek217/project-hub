import { Lexer, type Token, type Tokens } from "marked";
import { afterEach, expect, test, vi } from "vitest";
import { type Project, project } from "../packages/contracts";
import { focus } from "../packages/core/focus";
import { markdownText, releaseNotes } from "../packages/core/releaseNotes";
import { workspace } from "../packages/core/work";
import { RequirementDesk } from "./fixtures/requirements-desk";

/* The draft of the release notes (B68). Synthetic projects in memory only. */
afterEach(() => vi.unstubAllEnvs());
const at = () => new Date(2026, 11, 22, 12);
/** A time on the owner's clock, in the minutes from now that the desk counts in. */
const on = (month: number, day: number, hour = 12, minute = 0) =>
  (new Date(2026, month - 1, day, hour, minute).getTime() - at().getTime()) / 60_000;
function desk() {
  const d = new RequirementDesk(at());
  // What is worked out of a project is kept by its ID, and every desk has the same one.
  d.p = { ...d.p, id: crypto.randomUUID() };
  return d;
}
const draft = (d: RequirementDesk, since = "2026-12-01", technical = false) =>
  releaseNotes(d.p, focus(d.p, () => 0, at()).areas, since, technical);
const epic = (d: RequirementDesk, title: string) => d.issue(title, { kind: "Epic" });

/** The draft as a Markdown reader sees it. Anything but headings with plain lists is an error. */
function readBack(text: string) {
  const plain = (tokens: Token[] = []) =>
    tokens
      .map((t) => {
        if ((t.type !== "text" && t.type !== "escape") || "tokens" in t) throw Error(t.raw);
        return (t as Tokens.Text).text;
      })
      .join("");
  const groups: { title?: string; lines: string[] }[] = [];
  let title: string | undefined;
  for (const t of new Lexer().lex(text) as Tokens.Generic[]) {
    if (t.type === "space") continue;
    if (t.type === "heading" && t.depth === 2 && title === undefined) title = plain(t.tokens);
    else if (t.type === "list" && !t.ordered) {
      const lines = (t as Tokens.List).items.map((item) => {
        const [only, ...rest] = item.tokens as Tokens.Text[];
        if (only?.type !== "text" || rest.length || item.task) throw Error(item.raw);
        return plain(only.tokens);
      });
      groups.push({ ...(title === undefined ? {} : { title }), lines });
      title = undefined;
    } else throw Error(t.raw);
  }
  if (title !== undefined) throw Error(title);
  return groups;
}

test("lists what the owner checked since the day, by area and in the order they were written (B68)", () => {
  const d = desk();
  const [sound, power] = [epic(d, "Sound"), epic(d, "Power")];
  const day = d.need("Last a day on one charge", { capability: power });
  const tune = d.need("Stay in tune for an hour", { capability: sound });
  const driver = d.need("Work with no driver to install");
  const notes = d.need("Play two notes at once", { capability: sound });
  d.need("Glow in the dark", { capability: sound });
  d.check([notes], on(12, 2));
  d.check([driver, day], on(12, 3));
  d.check([tune], on(12, 4));
  expect(draft(d)).toEqual({
    text: [
      "## Sound\n\n- Stay in tune for an hour\n- Play two notes at once",
      "## Power\n\n- Last a day on one charge",
      "## Other\n\n- Work with no driver to install",
    ].join("\n\n"),
    count: 4,
    technical: 0,
    leftOut: [],
    unchecked: 0,
    before: [],
    firstWritten: "2026-12-22",
    lastChecked: "2026-12-04",
  });
  // With none in an area, a heading would only say that there are others.
  expect(draft(desk()).text).toBe("");
  const bare = desk();
  bare.check([bare.need("Stay in tune"), bare.need("Fold flat")].reverse(), on(12, 5));
  expect(draft(bare).text).toBe("- Stay in tune\n- Fold flat");
});

test("the first minute of the start day counts and the last minute before it doesn't (B68)", () => {
  // Where the day starts long before or after it does in UTC, and on days when the clocks change.
  for (const [zone, month, day] of [
    ["UTC", 12, 1],
    ["America/Los_Angeles", 12, 1],
    ["America/Los_Angeles", 3, 8],
    ["America/Los_Angeles", 11, 1],
    ["Asia/Kolkata", 12, 1],
    ["Pacific/Auckland", 12, 1],
    ["Pacific/Auckland", 4, 5],
    ["Pacific/Auckland", 9, 27],
    ["Africa/Cairo", 4, 24],
  ] as const) {
    vi.stubEnv("TZ", zone);
    const d = desk();
    const early = d.need("The last minute before", {}, on(1, 2));
    const first = d.need("The first minute", {}, on(1, 2));
    d.check([early], on(month, day - 1, 23, 59));
    d.check([first], on(month, day, 0, 0));
    const since = `2026-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    expect(draft(d, since), zone).toMatchObject({
      text: "- The first minute",
      lastChecked: since,
      before: [],
    });
    // Checked again the minute after, the other one is in, and the last notes may have it.
    d.check([early], on(month, day, 0, 1));
    expect(draft(d, since), zone).toMatchObject({ count: 2, before: ["SY-R1"] });
  }
});

test("failed, reopened, reworded, deferred and dropped ones are left out and named (B68)", () => {
  const d = desk();
  const need = (title: string, more: object = {}) => d.need(title, more, on(12, 1));
  const criteria = [{ text: "It holds for an hour" }];
  const failed = need("Stay in tune", { criteria });
  const reopened = need("Sweep without clicks");
  const reworded = need("Last a day");
  const deferred = need("Charge over USB-C");
  const dropped = need("Glow in the dark");
  const kept = need("Fold flat");
  const early = need("Play in the rain");
  const both = need("Play in the snow", { criteria });
  const knob = d.piece("Smooth the knob", [reopened], { stage: "Done" });
  const cell = d.piece("Fit a bigger cell", [reworded], { stage: "Done" });
  d.check([early], on(12, 2));
  d.check([failed, reopened, reworded, deferred], on(12, 5));
  d.check([dropped, kept, both], on(12, 5));
  expect(draft(d)).toMatchObject({ count: 8, leftOut: [] });
  d.check([failed], on(12, 6), [1]);
  d.move(knob, "Doing");
  d.rewrite(reworded, { title: "Last two days" });
  d.set(deferred, "deferred");
  d.set(dropped, "dropped");
  d.set(early, "dropped");
  d.rewrite(both, { criteria: [{ text: "It holds for a day" }] });
  d.check([both], 2, [2]);
  const leftOut = [
    { name: "SY-R1", why: "failed" },
    { name: "SY-R2", why: "reopened" },
    { name: "SY-R3", why: "changed" },
    { name: "SY-R4", why: "deferred" },
    { name: "SY-R5", why: "dropped" },
    // Its text ended the check, before the new text failed one.
    { name: "SY-R8", why: "changed" },
  ];
  // The last day with a check is one that still counts, or a draft from it could be empty.
  expect(draft(d, "2026-12-03")).toEqual({
    text: "- Fold flat",
    count: 1,
    technical: 0,
    leftOut,
    unchecked: 0,
    before: [],
    lastChecked: "2026-12-05",
  });
  expect(draft(d, "2026-12-05").leftOut).toEqual(leftOut);
  // The fix is done, and nobody has checked it. It is named once, and not counted as well.
  for (const item of workspace(d.p).items.values())
    if (item.id !== cell && item.stage !== "Done") d.move(item.id, "Done", 3);
  expect(draft(d, "2026-12-03")).toMatchObject({ leftOut, unchecked: 0 });
  // One checked before the start day, as SY-R7 was, is no part of these notes whatever became of it.
  expect(draft(d, "2026-12-06")).toMatchObject({ text: "", leftOut: [] });
});

test("a change of wording alone keeps the line, with today's title (B68)", () => {
  const d = desk();
  const id = d.need("Stay in tune");
  d.check([id], -90);
  d.act({ type: "requirement", id, fields: { title: "Keeps its pitch" }, same: true }, -80);
  expect(draft(d)).toMatchObject({ text: "- Keeps its pitch", leftOut: [] });
  // One the owner brings back counts again, since its text is what they checked.
  d.set(id, "dropped", -70);
  expect(draft(d)).toMatchObject({ text: "", leftOut: [{ name: "SY-R1", why: "dropped" }] });
  d.set(id, "accepted", -60);
  expect(draft(d)).toMatchObject({ text: "- Keeps its pitch", leftOut: [] });
  // A change an agent proposes, and more work on it, leave the check as it was.
  d.propose({ title: "Holds its pitch" }, "It reads better", id);
  d.piece("Tune the filter", [id]);
  expect(draft(d)).toMatchObject({ text: "- Keeps its pitch", leftOut: [] });
});

test("one checked twice shows once, and says that it was checked before (B68)", () => {
  const d = desk();
  const criteria = [{ text: "It holds for an hour" }];
  const [again, twice, broke] = ["Stay in tune", "Fold flat", "Play in the rain"].map((title) =>
    d.need(title, { criteria }, on(11, 2)),
  ) as [string, string, string];
  d.check([again, broke], on(11, 12));
  d.check([twice], on(12, 2));
  d.check([again, twice, broke], on(12, 3));
  d.check([broke], on(12, 4), [1]);
  expect(draft(d)).toMatchObject({
    text: "- Stay in tune\n- Fold flat",
    count: 2,
    before: ["SY-R1"],
    leftOut: [{ name: "SY-R3", why: "failed" }],
  });
  // It goes by its latest check, and one that failed before it says nothing.
  expect(draft(d, "2026-12-04").text).toBe("");
  const late = desk();
  const id = late.need("Stay in tune", { criteria }, on(11, 2));
  late.check([id], on(11, 12), [1]);
  for (const bug of workspace(late.p).items.keys()) late.move(bug, "Done", on(11, 20));
  late.check([id], on(12, 3));
  expect(draft(late)).toMatchObject({ count: 1, before: [] });
});

test("one that moved is under the area it has now (B68)", () => {
  const d = desk();
  const [sound, power] = [epic(d, "Sound"), epic(d, "Power")];
  const id = d.need("Stay in tune", { capability: sound });
  d.check([id], -90);
  d.rewrite(id, { capability: power });
  expect(draft(d).text).toBe("## Power\n\n- Stay in tune");
  // Its area has become a part of another one.
  const { title } = workspace(d.p).items.get(power) ?? { title: "" };
  d.act({ type: "edit", id: power, fields: { kind: "Epic", title, parent: sound } }, 2);
  expect(draft(d).text).toBe("## Sound\n\n- Stay in tune");
});

test("technical ones are in only when asked for (B68)", () => {
  const d = desk();
  const sound = epic(d, "Sound");
  const inside = { for: "technical", capability: sound };
  const apart = d.need("Keep the audio code apart", inside);
  const tests = d.need("Test it without a speaker", inside);
  const tune = d.need("Stay in tune", { capability: sound });
  d.check([apart, tests], -90);
  d.check([tune], on(12, 3));
  expect(draft(d)).toMatchObject({
    text: "## Sound\n\n- Stay in tune",
    count: 1,
    technical: 2,
    lastChecked: "2026-12-03",
  });
  expect(draft(d, "2026-12-01", true)).toMatchObject({
    text: "## Sound\n\n- Stay in tune\n- Keep the audio code apart\n- Test it without a speaker",
    count: 3,
    technical: 2,
    lastChecked: "2026-12-22",
  });
  d.set(apart, "dropped", -80);
  expect(draft(d)).toMatchObject({ technical: 1, leftOut: [] });
  expect(draft(d, "2026-12-01", true).leftOut).toEqual([{ name: "SY-R1", why: "dropped" }]);
});

test("what agents finished without the owner is never in, and what isn't checked is counted (B68)", () => {
  const d = desk();
  d.act({ type: "level", level: "delegated" }, -290);
  const apart = d.need("Keep the audio code apart", { for: "technical" });
  const work = d.piece("Move the mixer", [apart]);
  d.deliver(work, -60);
  d.act({ type: "close", id: work, note: "Read the code" }, -50, "Coordinator");
  expect(workspace(d.p).items.get(work)?.stage).toBe("Done");
  expect(draft(d, "2026-12-01", true)).toMatchObject({ text: "", technical: 0, unchecked: 0 });
  const done = { stage: "Done" };
  const [sweep, glow] = [d.need("Sweep without clicks"), d.need("Glow in the dark")];
  d.piece("Smooth the knob", [sweep], done);
  d.piece("Paint the case", [glow], done);
  d.piece("Wire the port", [d.need("Charge over USB-C")]);
  expect(draft(d).unchecked).toBe(2);
  d.set(glow, "deferred");
  expect(draft(d)).toMatchObject({ text: "", unchecked: 1, leftOut: [] });
});

test("an empty range has no text and gives the last day with a check (B68)", () => {
  const d = desk();
  const none = { text: "", count: 0, technical: 0, leftOut: [], unchecked: 0, before: [] };
  expect(draft(d)).toEqual(none);
  const [tune, fold] = ["Stay in tune", "Fold flat"].map((title) => d.need(title, {}, on(11, 9)));
  expect(draft(d)).toEqual(none);
  // Only the start day decides whether the notes say when requirements began.
  expect(draft(d, "2026-11-08").firstWritten).toBe("2026-11-09");
  expect(draft(d, "2026-11-09")).not.toHaveProperty("firstWritten");
  d.check([tune ?? ""], on(11, 10));
  d.check([fold ?? ""], on(11, 12, 23, 59));
  expect(draft(d)).toEqual({ ...none, lastChecked: "2026-11-12" });
  expect(draft(d, "2026-11-12").text).toBe("- Fold flat");
});

test("drafting writes nothing, and a project without keys goes by titles (B68)", () => {
  const d = desk();
  const { sweep } = d.underWay();
  d.check([d.need("Fold flat")], on(12, 2));
  d.set(sweep, "deferred", 2);
  const { key: _key, ...rest } = d.p;
  const p = { ...rest, id: crypto.randomUUID() } as Project;
  const was = structuredClone(p);
  const notes = releaseNotes(p, focus(p, () => 0, at()).areas, "2026-12-01", true);
  expect(notes.leftOut).toEqual([{ name: "\u201cSweep without clicks\u201d", why: "deferred" }]);
  expect(notes.text).toBe("- Fold flat");
  expect(p).toEqual(was);
});

/** A project with checked requirements, its history made at once: writing them one by one takes seconds. */
function made(areas: string[], needs: { title: string; area: number }[]) {
  const { history, ...rest } = desk().p;
  const epics = areas.map((title) => ({
    type: "create",
    item: { id: crypto.randomUUID(), revision: 1, kind: "Epic", title, lease: null },
  }));
  const written = needs.map(({ title, area }) => ({
    id: crypto.randomUUID(),
    revision: 1,
    title,
    criteria: [],
    for: "user",
    // With no such area, it is outside them all.
    capability: epics[area]?.item.id ?? null,
    state: "accepted",
  }));
  const type = "requirement";
  const works = [
    ...epics,
    ...written.map((requirement) => ({ type, act: "write", requirement })),
    ...written.map((requirement) => ({
      type,
      act: "verify",
      requirement,
      check: { requests: [] },
    })),
  ];
  const [first] = history;
  const entries = works.map((work, i) => ({
    ...first,
    before: first?.after,
    revision: i + 2,
    work,
  }));
  return project.parse({ ...rest, revision: works.length + 1, history: [first, ...entries] });
}
const draftOf = (p: Project) => releaseNotes(p, focus(p, () => 0, at()).areas, "2026-12-01", true);

test("a title keeps its words, with a backslash before what Markdown would read (B68)", () => {
  for (const [title, text] of [
    ["Stay in tune (for 1.5 hours) - or two!", "Stay in tune (for 1.5 hours) - or two!"],
    ["# *Loud* _and_ `clear`", "\\# \\*Loud\\* \\_and\\_ \\`clear\\`"],
    [
      "[x] See [this](a.b) | <b> & ~that~ \\",
      "\\[x\\] See \\[this\\](a.b) \\| \\<b\\> \\& \\~that\\~ \\\\",
    ],
    ["Open https://a_b.io and WWW.a.io", "Open https\\://a\\_b.io and WWW\\.a.io"],
    ["Write to a@b.co", "Write to a\\@b.co"],
    ["1. Fold", "1\\. Fold"],
    ["12) Fold", "12\\) Fold"],
    ["- Fold", "\\- Fold"],
    ["+ Fold", "\\+ Fold"],
    ["=== Fold", "\\=== Fold"],
  ] as const)
    expect(markdownText(title)).toBe(text);
});

test("no title or area name changes the shape of the draft (B68)", () => {
  const bits =
    "# - + = * ** _ __ ~~ ` ``` \\ [ ] ( ) ! < > | : // & @ . $ ^ 1 1. 2) a b é \u{1f3b9} --- === [x] ![a](b) [a]: </b> <!-- <a@b.co> &amp; &#35; www. WWW.a.io http:// HTTPS://a.b/c?d=e ftp:// mailto:a@b.co @name \u00a0".split(
      " ",
    );
  const hidden = ["\u200b", "\u202e", "\u0007"];
  const breaks = ["\n", "\r\n", "\t", "\u2028", "\n\n# ", "\n- ", ...hidden];
  // The same numbers every time.
  let seed = 68;
  const upTo = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const some = (from: string[]) =>
    Array.from({ length: 1 + upTo(8) }, () => `${from[upTo(from.length)]}${upTo(3) ? "" : " "}`)
      .join("")
      .trim() || "a";
  for (let round = 0; round < 12; round++) {
    const areas = Array.from({ length: 8 }, () => `${some([...bits, ...breaks])}b`);
    const needs = Array.from({ length: 150 }, () => ({ title: some(bits), area: upTo(9) }));
    const shown = (area: string) =>
      hidden
        .reduce((text, mark) => text.replaceAll(mark, ""), area)
        .replace(/\s+/g, " ")
        .trim();
    const groups = [...areas.map(shown), "Other"].flatMap((title, i) => {
      const lines = needs.filter((need) => need.area === i).map((need) => need.title);
      return lines.length ? [{ title, lines }] : [];
    });
    expect(readBack(draftOf(made(areas, needs)).text)).toEqual(groups);
  }
  // An area whose name shows nothing still has its own heading.
  const blank = made(
    ["Sound", "\u200b\n"],
    [
      { title: "Hum", area: 0 },
      { title: "Fold", area: 1 },
    ],
  );
  expect(draftOf(blank).text).toBe("## Sound\n\n- Hum\n\n## Other\n\n- Fold");
});

test("500 requirements make one whole draft (B68)", () => {
  const areas = Array.from({ length: 20 }, (_, i) => `Area ${i}`);
  const title = (i: number) => `${i} ${"*".repeat(160)}`.slice(0, 160);
  const needs = Array.from({ length: 500 }, (_, i) => ({ title: title(i), area: i % 21 }));
  const { text, count } = draftOf(made(areas, needs));
  const groups = readBack(text);
  expect(count).toBe(500);
  expect(groups.map((group) => group.title)).toEqual([...areas, "Other"]);
  expect(groups[20]?.lines).toEqual(Array.from({ length: 23 }, (_, i) => title(20 + i * 21)));
  expect(new Set(groups.flatMap((group) => group.lines)).size).toBe(500);
});
