import { Lexer, type Token, type Tokens } from "marked";
import { afterEach, expect, test, vi } from "vitest";
import { type Project, project } from "../packages/contracts";
import type { Item } from "../packages/contracts/work";
import { focus } from "../packages/core/focus";
import {
  besideWords,
  markdownText,
  rangeWords,
  releaseNotes,
  replaceWords,
  typedOver,
} from "../packages/core/releaseNotes";
import { standing } from "../packages/core/requirementPage";
import { requirements } from "../packages/core/requirements";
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
  releaseNotes(d.p, focus(d.p, () => 0).areas, since, technical);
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
    unchecked: [],
    before: [],
    checked: true,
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
  // The last check it names is one that still counts, or nothing would come of starting there.
  expect(draft(d, "2026-12-03")).toEqual({
    text: "- Fold flat",
    count: 1,
    technical: 0,
    leftOut,
    unchecked: [],
    before: [],
    checked: true,
    lastChecked: "2026-12-05",
  });
  expect(draft(d, "2026-12-05").leftOut).toEqual(leftOut);
  // The fix is done, and nobody has checked it. It is named once, and not counted as well.
  for (const item of workspace(d.p).items.values())
    if (item.id !== cell && item.stage !== "Done") d.move(item.id, "Done", 3);
  expect(draft(d, "2026-12-03")).toMatchObject({ leftOut, unchecked: [] });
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

test("one that was reopened after an earlier check and is done again is named (B68)", () => {
  const d = desk();
  const need = (title: string, more: object = {}) => d.need(title, more, on(11, 2));
  const [tune, apart] = [need("Stay in tune"), need("Keep it apart", { for: "technical" })];
  const work = [tune, apart].map((id) => d.piece("Tune it", [id], { stage: "Done" }));
  d.check([tune, apart], on(11, 12));
  expect(draft(d).unchecked).toEqual([]);
  for (const id of work) d.move(id, "Doing");
  // Work that is still open says so on the map, and has nothing to check.
  expect(draft(d).unchecked).toEqual([]);
  for (const id of work) d.move(id, "Done");
  const says = [...requirements(d.p).values()].map((view) => standing(d.p, view).text);
  expect(says).toEqual(["Reopened, then built again", "Reopened, then built again"]);
  expect(draft(d).unchecked).toEqual(["SY-R1"]);
  expect(draft(d, "2026-12-01", true).unchecked).toEqual(["SY-R1", "SY-R2"]);
  // Checked in the range, it no longer counts, and is named once.
  expect(draft(d, "2026-11-10")).toMatchObject({ unchecked: [], leftOut: [{ name: "SY-R1" }] });
  d.set(tune, "deferred");
  expect(draft(d).unchecked).toEqual([]);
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
  });
  expect(draft(d, "2026-12-01", true)).toMatchObject({
    text: "## Sound\n\n- Stay in tune\n- Keep the audio code apart\n- Test it without a speaker",
    count: 3,
    technical: 2,
  });
  d.set(apart, "dropped", -80);
  expect(draft(d)).toMatchObject({ technical: 1, leftOut: [] });
  expect(draft(d, "2026-12-01", true).leftOut).toEqual([{ name: "SY-R1", why: "dropped" }]);
});

test("what agents finished without the owner is never in, and what isn't checked is named (B68)", () => {
  const d = desk();
  d.act({ type: "level", level: "delegated" }, -290);
  const apart = d.need("Keep the audio code apart", { for: "technical" });
  const work = d.piece("Move the mixer", [apart]);
  d.deliver(work, -60);
  d.act({ type: "close", id: work, note: "Read the code" }, -50, "Coordinator");
  expect(workspace(d.p).items.get(work)?.stage).toBe("Done");
  expect(draft(d, "2026-12-01", true)).toMatchObject({ text: "", technical: 0, unchecked: [] });
  const done = { stage: "Done" };
  const [sweep, glow] = [d.need("Sweep without clicks"), d.need("Glow in the dark")];
  d.piece("Smooth the knob", [sweep], done);
  d.piece("Paint the case", [glow], done);
  d.piece("Wire the port", [d.need("Charge over USB-C")]);
  expect(draft(d).unchecked).toEqual(["SY-R2", "SY-R3"]);
  d.set(glow, "deferred");
  expect(draft(d)).toMatchObject({ text: "", unchecked: ["SY-R2"], leftOut: [] });
});

test("an empty range has no text and gives the last day with a check (B68)", () => {
  const d = desk();
  const lists = { leftOut: [], unchecked: [], before: [] };
  const none = { text: "", count: 0, technical: 0, checked: false, ...lists };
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
  const notes = releaseNotes(p, focus(p, () => 0).areas, "2026-12-01", true);
  expect(notes.leftOut).toEqual([
    { name: "\u2068\u201cSweep without clicks\u201d\u2069", why: "deferred" },
  ]);
  expect(notes.text).toBe("- Fold flat");
  expect(p).toEqual(was);
});

const day = (one: string) => `day ${Number(one.slice(8))}`;
/** What the page says for a day of December: of the range, and in the lines under it. */
function page(d: RequirementDesk, since: number, technical = false) {
  const from = `2026-12-${String(since).padStart(2, "0")}`;
  const notes = draft(d, from, technical);
  return { notes, says: rangeWords(notes, from, day), beside: besideWords(notes, from, day) };
}

test("the page says what is in the range, and why nothing is (B68)", () => {
  const d = desk();
  expect(page(d, 1).says).toBe(
    "You haven't reviewed any requirements since day 1. You'll see a requirement here once you've reviewed it and found it met.",
  );
  const criteria = [{ text: "It holds for an hour" }];
  const [tune, fold, rain] = ["Stay in tune", "Fold flat", "Play in the rain"].map((title) =>
    d.need(title, { criteria }, on(11, 2)),
  ) as [string, string, string];
  const [apart, tests] = ["Keep the audio code apart", "Test it without a speaker"].map((title) =>
    d.need(title, { for: "technical" }, on(11, 2)),
  ) as [string, string];
  d.check([tune], on(12, 3));
  d.check([fold], on(12, 5));
  d.check([rain], on(12, 9), [1]);
  expect(page(d, 3).says).toBe(
    "This draft was made from 2 requirements you've reviewed since day 3.",
  );
  expect(page(d, 4).says).toBe(
    "This draft was made from 1 requirement you've reviewed since day 4.",
  );
  // One they checked and found not met is a check all the same.
  const last = "The last review that still counts was on day 5.";
  expect(page(d, 9).says).toBe(
    `Nothing you've reviewed since day 9 counts as met right now. ${last}`,
  );
  expect(page(d, 10).says).toBe(`You haven't reviewed any requirements since day 10. ${last}`);
  d.check([apart], on(12, 12));
  const technical = "technical. Select the checkbox above to include";
  expect(page(d, 10).says).toBe(
    `The only requirement you've reviewed and found met since day 10 is ${technical} it.`,
  );
  d.check([tests], on(12, 13));
  expect(page(d, 10).says).toBe(
    `The only requirements you've reviewed and found met since day 10 are ${technical} them.`,
  );
  expect(page(d, 10, true).says).toMatch(/^This draft was made from 2 requirements/);
  // With the technical ones not asked for, one that broke isn't named, and was checked still.
  d.set(apart, "dropped", on(12, 14));
  d.set(tests, "dropped", on(12, 14));
  expect(page(d, 10)).toMatchObject({ says: expect.stringMatching(/^Nothing you've/), beside: [] });
  expect(page(d, 10, true).beside).toEqual([
    "SY-R4 and SY-R5 are left out, because they no longer count as met.",
  ]);
});

test("the lines beside the draft name what isn't in it, five at most (B68)", () => {
  const d = desk();
  const need = (title: string) => d.need(title, {}, on(11, 2));
  const all = Array.from({ length: 9 }, (_, i) => need(`Promise ${i + 1}`));
  const [first = "", second = "", ...rest] = all;
  d.check([first, second], on(11, 5));
  d.check([first], on(12, 2));
  expect(page(d, 1).beside).toEqual([
    "SY-R1 was also reviewed before day 1, so your last release notes may include it.",
  ]);
  d.check([second], on(12, 2));
  for (let i = 0; i < rest.length; i += 4) d.check(rest.slice(i, i + 4), on(12, 2));
  d.set(rest[0] ?? "", "dropped");
  const again =
    "SY-R1 and SY-R2 were also reviewed before day 1, so your last release notes may include them.";
  expect(page(d, 1).beside).toEqual([
    "SY-R3 is left out, because it no longer counts as met.",
    again,
  ]);
  for (const id of rest.slice(1)) d.set(id, "deferred");
  const done = need("Glow in the dark");
  d.piece("Paint the case", [done], { stage: "Done" });
  expect(page(d, 1).beside).toEqual([
    "SY-R3, SY-R4, SY-R5, SY-R6, SY-R7 and 2 more are left out, because they no longer count as met.",
    "Everything for SY-R10 is built, but you haven't reviewed the current version, so it's left out.",
    again,
  ]);
  d.piece("Turn off the light", [need("Sleep when it's dark")], { stage: "Done" });
  expect(page(d, 1).beside[1]).toBe(
    "Everything for SY-R10 and SY-R11 is built, but you haven't reviewed the current versions, so they're left out.",
  );
  const late = desk();
  late.need("Charge over USB-C", {}, on(12, 4));
  // It says what the draft holds, so it needs one.
  expect(page(late, 1).beside).toEqual([]);
  late.check([late.need("Fold flat", {}, on(12, 4))], on(12, 6));
  expect(page(late, 1).beside).toEqual([
    "This project's first requirement was written on day 4. Anything finished before that is only included if it has a requirement.",
  ]);
  expect(page(late, 7).beside).toEqual([]);
});

test("what the owner typed stays until they ask for a new draft (B68)", () => {
  const d = desk();
  d.check([d.need("Stay in tune", {}, on(11, 2))], on(12, 3));
  const { notes } = page(d, 1);
  expect(typedOver(notes.text, notes.text)).toBeUndefined();
  const mine = typedOver(notes.text, "- Stays in tune");
  expect(mine).toEqual({ text: "- Stays in tune", from: "- Stay in tune" });
  expect(rangeWords(notes, "2026-12-01", day, mine)).toBe(page(d, 1).says);
  expect(replaceWords(notes, mine)).toBeUndefined();
  // An emptied box has a way back to the draft.
  const empty = typedOver(notes.text, " ", mine);
  expect(rangeWords(notes, "2026-12-01", day, empty)).toBe(
    "A new draft would include 1 requirement you've reviewed since day 1.",
  );
  expect(replaceWords(notes, empty)).toBe("Fill in the draft");

  d.check([d.need("Fold flat", {}, on(11, 2))], on(12, 3));
  const more = page(d, 1).notes;
  const kept = "Your text is based on an earlier draft.";
  expect(rangeWords(more, "2026-12-01", day, mine)).toBe(
    `A new draft would include 2 requirements you've reviewed since day 1. ${kept}`,
  );
  expect(replaceWords(more, mine)).toBe("Replace draft");
  expect(rangeWords(more, "2026-12-01", day, empty)).toBe(
    "A new draft would include 2 requirements you've reviewed since day 1.",
  );
  // Typing goes on from the same draft, unless it says what the new one does.
  expect(typedOver(more.text, "- Tuned", mine)?.from).toBe("- Stay in tune");
  expect(typedOver(more.text, more.text, mine)).toBeUndefined();
  const { notes: none } = page(d, 8);
  expect(rangeWords(none, "2026-12-08", day, mine)).toBe(
    `You haven't reviewed any requirements since day 8. The last review that still counts was on day 3. ${kept}`,
  );
  expect(replaceWords(none, mine)).toBeUndefined();
  expect(typedOver(none.text, "", mine)).toEqual({ text: "", from: "- Stay in tune" });
});

test("the lines beside a text of the owner's own say what a new draft would do (B68)", () => {
  const d = desk();
  const [tune, fold, rain, glow] = ["Stay in tune", "Fold flat", "Play in the rain", "Glow"].map(
    (title) => d.need(title, {}, on(12, 2)),
  ) as [string, string, string, string];
  d.check([tune, fold, rain], on(12, 3));
  const mine = typedOver(page(d, 1).notes.text, "- Stays in tune, folds flat");
  const beside = (own = mine) => besideWords(page(d, 1).notes, "2026-12-01", day, own);
  // It holds for whatever they typed.
  const first =
    "This project's first requirement was written on day 2. Anything finished before that is only included if it has a requirement.";
  expect(beside()).toEqual([first]);
  d.set(fold, "dropped");
  const gone = "SY-R2 no longer counts as met, so a new draft would leave it out.";
  expect(beside()).toEqual([`${gone} Your text may still mention it.`, first]);
  // An emptied box has none of it, and neither has a text begun from a draft without it.
  expect(beside(typedOver("", " ", mine))).toEqual([gone, first]);
  expect(beside(typedOver(page(d, 1).notes.text, "- In tune"))).toEqual([gone, first]);
  d.set(rain, "dropped");
  d.piece("Paint the case", [glow], { stage: "Done" });
  expect(beside()).toEqual([
    "SY-R2 and SY-R3 no longer count as met, so a new draft would leave them out. Your text may still mention them.",
    "Everything for SY-R4 is built, but you haven't reviewed the current version, so a new draft would leave it out.",
    first,
  ]);
  d.piece("Turn off the light", [d.need("Sleep when it's dark")], { stage: "Done" });
  expect(beside()[1]).toBe(
    "Everything for SY-R4 and SY-R5 is built, but you haven't reviewed the current versions, so a new draft would leave them out.",
  );
});

test("whatever became of the requirements, the page says nothing untrue (B68)", () => {
  let seed = 7;
  const upTo = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const seen = new Set<string>();
  for (let round = 0; round < 40; round++) {
    const d = desk();
    const criteria = [{ text: "It holds" }];
    const ids = Array.from({ length: 1 + upTo(4) }, (_, i) =>
      d.need(`Promise ${i}`, { criteria, for: upTo(3) ? "user" : "technical" }, on(11, 2)),
    );
    d.piece("Measure it", ids.slice(0, 1), { stage: "Done" });
    for (let date = 2; date < 14; date += 2) {
      const id = ids[upTo(ids.length)] ?? "";
      const accepted = () => requirements(d.p).get(id)?.record.state === "accepted";
      const [open, closed] = [false, true].map((done) =>
        [...workspace(d.p).items.values()].filter((i) => (i.stage === "Done") === done),
      ) as [Item[], Item[]];
      const step = upTo(9);
      if (step < 4 && accepted()) {
        // What a failed check filed is done by then, or it could not be checked again.
        for (const { id: bug } of open) d.move(bug, "Done", on(12, date, 8));
        d.check([id], on(12, date), step ? undefined : [1]);
      } else if (step === 4 && accepted()) d.piece(`Work ${date}`, [id], { stage: "Done" });
      else if (step === 5) d.rewrite(id, { title: `Promise ${round} ${date}` }, on(12, date));
      else if (step === 6) d.set(id, accepted() ? "dropped" : "accepted", on(12, date));
      else if (step === 7 && closed[0]) d.move(closed[0].id, "Doing", on(12, date));
      else if (open[0]) d.move(open[0].id, "Done", on(12, date));
    }
    const views = [...requirements(d.p).values()];
    const dates = d.p.history.flatMap(({ work, at }) =>
      work?.type === "requirement" && work.check ? [new Date(at).getDate()] : [],
    );
    for (const since of [1, 6, 9, 15])
      for (const technical of [false, true]) {
        const { notes, says, beside } = page(d, since, technical);
        const checkedOn = ({ checked }: (typeof views)[number]) =>
          new Date(checked?.at ?? "").getDate();
        const verified = views.filter((v) => v.status === "verified");
        const range = verified.filter((v) => checkedOn(v) >= since);
        const asked = range.filter((v) => technical || v.record.for === "user");
        const claims: [RegExp, boolean][] = [
          [/^This draft was made from/, asked.length > 0],
          [
            /^The only requirements? you've reviewed and found met since .* technical\./,
            !asked.length && range.length > 0,
          ],
          [/^Nothing you've reviewed/, !range.length && dates.some((one) => one >= since)],
          [/^You haven't reviewed any/, !dates.some((one) => one >= since)],
        ];
        for (const [claim, holds] of claims)
          expect([says, claim.test(says)]).toEqual([says, holds]);
        seen.add(says.slice(0, 12));
        expect(notes.count).toBe(asked.length);
        if (asked.length) expect(says).toContain(` ${asked.length} requirement`);
        const last = / still counts was on day (\d+)/.exec(says)?.[1];
        if (last) expect(Number(last)).toBe(Math.max(...verified.map(checkedOn)));
        else expect(range.length || !verified.length).toBeTruthy();
        // None is named twice, or named as left out while it is in the draft.
        const [left, twice] = [/left out/, /also checked/].map((what) =>
          beside.filter((l) => what.test(l)).flatMap((l) => l.match(/SY-R\d/g) ?? []),
        );
        const inside = asked.map((v) => `SY-R${v.number}`);
        expect(new Set([...(left ?? []), ...inside]).size).toBe(
          (left?.length ?? 0) + inside.length,
        );
        expect(inside).toEqual(expect.arrayContaining(twice ?? []));
        if (left?.length) seen.add("left");
        // What the map says is done and not checked is named too.
        for (const v of views) {
          const { text } = standing(d.p, v);
          if (!/^Built, needs your review$|built again$/.test(text)) continue;
          if (!technical && v.record.for === "technical") continue;
          expect(left).toContain(`SY-R${v.number}`);
          seen.add(text);
        }
      }
  }
  expect(seen.size).toBe(7);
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
const draftOf = (p: Project) => releaseNotes(p, focus(p, () => 0).areas, "2026-12-01", true);

test("a title keeps its words, with a backslash before what Markdown would read (B68)", () => {
  for (const [title, text] of [
    ["# *Loud* _and_ `clear`", "\\# \\*Loud\\* \\_and\\_ \\`clear\\`"],
    ["[x] <b> & ~that~ \\_", "\\[x] \\<b> & \\~that\\~ \\\\_"],
    ["See [this](a.b) &amp; that", "See \\[this](a.b) \\&amp; that"],
    ["Open https://a_b.io and WWW.a.io", "Open https\\://a_b.io and WWW\\.a.io"],
    ["Write to a@b.co", "Write to a\\@b.co"],
    ["1. Fold", "1\\. Fold"],
    ["12) Fold", "12\\) Fold"],
    ["- Fold", "\\- Fold"],
    ["* 2 * 3 * 4", "\\* 2 * 3 * 4"],
    ["+ Fold", "\\+ Fold"],
    ["> Fold", "\\> Fold"],
    ["[Fold]: flat", "\\[Fold]: flat"],
    ["<!-- Fold", "\\<!-- Fold"],
    ["---", "\\---"],
    ["Fold #", "Fold \\#"],
  ] as const)
    expect(markdownText(title)).toBe(text);
  // The owner edits the text, so what Markdown reads as it stands has none.
  for (const title of [
    "Stay in tune (for 1.5 hours) - or two!",
    "Save & load in C#, on issue #12 [beta] | 5 * 3 = 15",
    "#12 is fixed, for c > d and a<b",
    "[Audio] Save presets",
    "=== Fold",
    "Keep snake_case_names and _one",
    "Copy C:\\Users to ~/home at 5 @ 3",
    "-5 to +5 degrees",
    "1.5 volts <3",
    "2 * 3 * 4, or 5 ~ 6 ~ 7",
    "Say what `, ~ and * do",
    "Send @someone the R&D notes",
  ])
    expect(markdownText(title)).toBe(title);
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
