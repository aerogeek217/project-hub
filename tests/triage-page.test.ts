import { expect, test } from "vitest";
import { type Project, project, type WorkResult } from "../packages/contracts";
import type { Item, WorkInput } from "../packages/contracts/work";
import { bugsLeft, checksOf, foundBugs } from "../packages/core/checks";
import { needsByProject, needsYou } from "../packages/core/now";
import { RequirementForms } from "../packages/core/requirementForms";
import { draftFromNote, formWrite } from "../packages/core/requirementPage";
import { Sends } from "../packages/core/sends";
import type { TriageCall } from "../packages/core/triage";
import {
  advised,
  alikeRows,
  alsoOpen,
  alsoReported,
  answerEntry,
  answerMany,
  awayWords,
  backLeaves,
  bugPictures,
  canGoBack,
  changedWords,
  decidedRows,
  decidedWords,
  type EntryRow,
  entriesWords,
  entryBecomes,
  fromWords,
  gathered,
  heldWords,
  manyCalls,
  mergeFinds,
  nameOf,
  type Places,
  putAwayHolds,
  readOfEntry,
  restoreEntry,
  stuckByMany,
  stuckWords,
  triageEntryWords,
  triageId,
  triageRows,
  waitedLong,
  waitedWords,
  waitsWords,
} from "../packages/core/triagePage";
import { mergedFor, mergedIn } from "../packages/core/wholeCheck";
import { workspace } from "../packages/core/work";
import { TriageDesk } from "./fixtures/triage-desk";

/* What the owner's screens show of triage and how they say it (H37, B64). The rules themselves are
   in triage.test.ts. Synthetic projects in memory only. */
const at = new Date(2026, 11, 22, 12);
const day = 24 * 60;
const here: Places = { standard: undefined, coordinator: true };
const alone: Places = { standard: undefined, coordinator: false };
const rowsOf = (d: TriageDesk, places = here) => triageRows(d.projects(), places);
const entry = (d: TriageDesk, id: string, places = here) => {
  const row = rowsOf(d, places).find((r) => r.id === triageId(d.p, id));
  if (row?.kind !== "entry") throw Error("It doesn't wait in triage");
  return row;
};
const titles = (rows: { title: string }[]) => rows.map((r) => r.title);
/** Has it Done while it waits, as the owner could move it before B64. */
const finished = (d: TriageDesk, id: string) => {
  const history = d.p.history.map((e) =>
    e.work && "item" in e.work && e.work.item.id === id
      ? { ...e, work: { ...e.work, item: { ...e.work.item, stage: "Done" } } }
      : e,
  );
  d.p = project.parse({ ...d.p, id: crypto.randomUUID(), history });
  expect(d.item(id)).toMatchObject({ stage: "Done", suggestion: "open" });
};
/** The owner's answer, written. */
const owner = (d: TriageDesk, id: string, call: TriageCall, minutes = -5) =>
  d.decide(id, call, minutes, "");

test("the tab lists what waits for the owner first, each kind in its place and the oldest first", () => {
  const d = new TriageDesk(at);
  d.delegate();
  // Radio is Hands-on, so everything there is the owner's.
  const there = { in: d.other };
  d.idea("Tape echo", "", { ...there, minutes: -90 });
  d.bug("Loud hiss", "", { ...there, minutes: -30 });
  d.bug("Dead key", "", { ...there, minutes: -80 });
  d.mine("Cold solder", "", { ...there, minutes: -10 });
  d.other.propose({ title: "Play in the rain" }, "It gets wet", undefined, -5);
  // In Synth a coordinator decides on what is reported there, the owner's bugs included.
  d.idea("Second voice", "", { minutes: -100 });
  d.bug("Hum at 50 Hz", "", { minutes: -50 });
  d.mine("Loose knob", "", { minutes: -40 });
  const synth = ["Loose knob", "Hum at 50 Hz", "Second voice"];
  const radio = ["Play in the rain", "Cold solder", "Dead key", "Loud hiss", "Tape echo"];
  const rows = rowsOf(d);
  expect(titles(rows)).toEqual([...radio, ...synth]);
  expect(rows.map((r) => r.kind === "entry" && r.waits)).toEqual([
    false,
    ...radio.slice(1).map(() => "owner"),
    ...synth.map(() => "coordinator"),
  ]);
  // Without a coordinator, or as long as Hub doesn't know of one, nothing is said to wait for one.
  const all = ["Play in the rain", "Loose knob", "Cold solder", "Dead key"];
  for (const coordinator of [false, undefined]) {
    const other = rowsOf(d, { standard: undefined, coordinator });
    expect(titles(other)).toEqual([
      ...all,
      "Hum at 50 Hz",
      "Loud hiss",
      "Second voice",
      "Tape echo",
    ]);
    expect(other.every((r) => r.kind === "proposal" || r.waits === "owner")).toBe(true);
  }
  // What an agent left to the owner is among what waits for them.
  const idea = rows.find((r) => r.title === "Second voice") as EntryRow;
  d.decide(idea.item.id, { leave: true, note: "It is a new feature" });
  const [need, knob, key, hiss, echo] = radio;
  const left = [need, knob, key, hiss, "Second voice", echo, "Loose knob", "Hum at 50 Hz"];
  expect(titles(rowsOf(d))).toEqual(left);
});

test("an entry of any kind and stage needs the owner, and one that was answered doesn't", () => {
  const d = new TriageDesk(at);
  const [bug, idea, epic] = [
    d.bug("Hum"),
    d.idea("Second voice"),
    d.bug("A new case", "", { fields: { kind: "Epic" } }),
  ];
  expect(titles(rowsOf(d)).sort()).toEqual(["A new case", "Hum", "Second voice"]);
  // Work that is done already, an epic and a milestone still wait for an answer.
  const others = new TriageDesk(at);
  finished(others, others.bug("Fixed already"));
  for (const kind of ["Epic", "Milestone"])
    others.idea(`${kind} for later`, "", { fields: { kind } });
  const needs = needsYou({ projects: others.projects(), triage: rowsOf(others) });
  expect(needs.map((r) => [r.kind, r.title])).toEqual([
    ["triage", "Fixed already"],
    ["triage", "Epic for later"],
    ["triage", "Milestone for later"],
  ]);
  owner(d, bug, { outcome: "accept" });
  owner(d, idea, { outcome: "park" });
  owner(d, epic, { outcome: "drop" });
  expect(rowsOf(d)).toEqual([]);
  // Put back, one has its old place and age again, and the owner's Undo loses it nowhere.
  const newer = d.bug("Hiss", "", { minutes: -1 });
  for (const id of [idea, bug]) owner(d, id, { outcome: "back" }, 1);
  expect(titles(rowsOf(d))).toEqual(["Hum", "Hiss", "Second voice"]);
  expect(entry(d, bug).since).toBe(d.p.history.find((e) => e.revision === 2)?.at);
  expect(entry(d, newer).since > entry(d, bug).since).toBe(true);
});

test("more than three from one project are one need, and proposals and other projects stay apart", () => {
  const d = new TriageDesk(at);
  for (const n of [1, 2, 3]) d.bug(`Hum ${n}`, "", { minutes: -100 + n });
  d.bug("Hiss", "", { in: d.other, minutes: -20 });
  const need = d.propose({ title: "Stay in tune" }, "It drifts", undefined, -10);
  const needs = () => {
    const rows = needsYou({ projects: d.projects(), triage: rowsOf(d, alone) });
    return rows.filter((r) => r.kind === "triage");
  };
  expect(titles(needs())).toEqual(["Hum 1", "Hum 2", "Hum 3", "Hiss", "Stay in tune"]);
  expect(needs()[0]).toMatchObject({
    id: triageId(d.p, entry(d, needs()[0]?.itemId ?? "").item.id),
  });
  d.idea("Second voice", "", { minutes: -200 });
  expect(needs()).toMatchObject([
    {
      id: `triage:${d.p.id}`,
      title: "4 reports and ideas to look at",
      projectId: d.p.id,
      project: "Synth",
      line: "",
      since: at.getTime() - 200 * 60_000,
    },
    { title: "Hiss", projectId: d.other.p.id, who: "Builder" },
    { title: "Stay in tune", requirement: need },
  ]);
  expect(needs()[0]?.itemId).toBeUndefined();
  // It counts as one, for the project as well.
  expect(needsByProject(needs())).toEqual(
    new Map([
      [d.p.id, 2],
      [d.other.p.id, 1],
    ]),
  );
  // The tab has each of them.
  expect(rowsOf(d, alone)).toHaveLength(6);
  const some = rowsOf(d, alone).filter((r) => r.kind === "entry" && r.origin === "report");
  expect(entriesWords(some as EntryRow[])).toBe("4 reports");
  expect(entriesWords(some.slice(0, 1) as EntryRow[])).toBe("1 report");
  const [group] = gathered(rowsOf(d, alone));
  expect(group).toMatchObject({ kind: "proposal" });
});

test("what a coordinator decides on is in no need, until nobody has come for it in a day", () => {
  const d = new TriageDesk(at);
  d.delegate(-6000);
  const day = -24 * 60;
  const old = d.bug("Hum", "", { minutes: day - 1 });
  const late = d.idea("Second voice", "", { minutes: day * 2 });
  d.bug("Hiss", "", { minutes: day });
  const rows = rowsOf(d);
  expect(needsYou({ projects: d.projects(), triage: rows })).toEqual([]);
  // Nobody told it of a coordinator, so it hides nothing.
  expect(needsYou({ projects: d.projects() })).toHaveLength(3);
  const waited = waitedLong(rows, at.getTime());
  expect(waited.map((r) => r.item.id)).toEqual([late, old]);
  expect(waitedWords(waited)).toBe(
    "2 reports and ideas have waited more than a day for a coordinator.",
  );
  expect(waitedWords(waited.slice(0, 1))).toBe(
    "1 idea has waited more than a day for a coordinator.",
  );
  expect(waitedWords([])).toBeUndefined();
  // The owner's own are not late for anybody.
  expect(waitedLong(rowsOf(d, alone), at.getTime())).toEqual([]);
  // One the owner parked and took back waits for a coordinator from then on.
  owner(d, late, { outcome: "park" });
  owner(d, late, { outcome: "back" });
  expect(entry(d, late).waits).toBe("coordinator");
  expect(waitedLong(rowsOf(d), at.getTime()).map((r) => r.item.id)).toEqual([old]);
});

test("who reported it, and whom it waits for", () => {
  const d = new TriageDesk(at);
  d.delegate();
  const bug = d.bug("Hum");
  const idea = d.idea("Second voice", "", { agent: "Scout" });
  const mine = d.mine("Loose knob");
  const words = (id: string, places = here) => [
    fromWords(entry(d, id, places)),
    waitsWords(d.p, entry(d, id, places)),
  ];
  const coordinator = "A coordinator will decide on this. You can answer it yourself at any time.";
  expect(words(bug)).toEqual(["Reported by Builder", coordinator]);
  expect(words(idea)).toEqual(["Idea from Scout", coordinator]);
  expect(words(mine)).toEqual(["Reported by you", coordinator]);
  expect(words(bug, alone)).toEqual(["Reported by Builder", undefined]);
  // An idea the owner parked and brought back, and an agent Hub has no name of.
  const own = d.act(
    { type: "create", fields: { kind: "Issue", title: "A strap" }, suggest: "park" } as WorkInput,
    -20,
  );
  owner(d, own, { outcome: "back" });
  expect(words(own)).toEqual(["Your idea", undefined]);
  const { who: _, ...unnamed } = entry(d, bug);
  expect(fromWords(unnamed)).toBe("Reported by an agent");
  expect(fromWords({ ...unnamed, origin: "idea" })).toBe("Idea from an agent");
  // What a coordinator dropped and the owner put back is theirs.
  d.decide(bug, { outcome: "drop", note: "I can't hear it" });
  owner(d, bug, { outcome: "back" });
  expect(words(bug)).toEqual([
    "Reported by Builder",
    "You put this back, so agents leave it to you.",
  ]);
});

test("what an agent would do, and what Do that sends", () => {
  const d = new TriageDesk(at);
  const [power, sound] = [d.issue("Quiet the supply"), d.issue("Sound", { kind: "Epic" })];
  const [p, s] = [nameOf(d.p, power), nameOf(d.p, sound)];
  const says = (call: TriageCall, agent = "Scout") => {
    const id = d.bug("Hum");
    d.decide(id, { note: "Same sound", ...call }, -5, agent);
    const { note, by, ...rest } = advised(d.p, d.item(id)) ?? {};
    expect([note, by]).toEqual(["Same sound", agent]);
    return rest;
  };
  expect(p).toMatch(/^SY-\d+$/);
  const call = (words: string, call: TriageCall) => ({ words, call });
  expect(says({ outcome: "accept" })).toEqual(
    call("Scout would accept this.", { outcome: "accept" }),
  );
  expect(says({ outcome: "accept", under: sound })).toEqual(
    call(`Scout would accept this and put it under ${s}.`, { outcome: "accept", under: sound }),
  );
  expect(says({ outcome: "merge", into: power })).toEqual(
    call(`Scout would merge this into ${p}.`, { outcome: "merge", into: power }),
  );
  expect(says({ outcome: "park" })).toEqual(call("Scout would park this.", { outcome: "park" }));
  expect(says({ outcome: "drop" })).toEqual(call("Scout would drop this.", { outcome: "drop" }));
  // Left to the owner, with what it would do or without.
  expect(says({ leave: true }, "Coordinator")).toEqual({ words: "Coordinator left this to you." });
  expect(says({ leave: true, outcome: "merge", into: power }, "Coordinator")).toEqual(
    call(`Coordinator left this to you. It would merge it into ${p}.`, {
      outcome: "merge",
      into: power,
    }),
  );
  // What can't be done any more is still said, but can't be pressed.
  const id = d.bug("Hum again");
  d.decide(id, { outcome: "merge", into: power, note: "Same" }, -4, "Scout");
  d.move(power, "Done");
  expect(advised(d.p, d.item(id))).toEqual({
    by: "Scout",
    words: `Scout would merge this into ${p}.`,
    note: "Same",
    gone: `That can't be done any more. ${p} is done.`,
  });
  // The newest counts, and none once it is answered.
  d.decide(id, { outcome: "drop", note: "It is gone" }, -3, "Tester");
  expect(advised(d.p, d.item(id))?.words).toBe("Tester would drop this.");
  owner(d, id, { outcome: "park" });
  expect(advised(d.p, d.item(id))).toBeUndefined();
});

test("what looks like it, and what it can be merged into", () => {
  const d = new TriageDesk(at);
  const area = d.issue("Power supply", { kind: "Epic" });
  const planned = d.issue("Quiet power supply hum");
  const done = d.issue("Shield power supply hum", { stage: "Done" });
  const other = d.issue("Paint the case");
  d.claim(other, -50);
  d.task(other, "Mask the edges", -49);
  const id = d.bug("Power supply hum");
  const twin = d.bug("Power supply hum again", "", { agent: "Scout" });
  const near = () => alikeRows(d.p, d.item(id), at).map((r) => [r.id, r.state, r.merges]);
  expect(near()).toEqual([
    [planned, "planned", true],
    [twin, "triage", true],
    [done, "done", false],
  ]);
  const finds = (query: string) => mergeFinds(d.p, d.item(id), query, at).map((i) => i.id);
  // What looks like it, then other work. Nothing done, no area, no agent's own step, and not itself.
  expect(finds("")).toEqual([planned, twin, other]);
  expect(finds("hum")).toEqual([planned, twin]);
  expect(finds("CASE paint")).toEqual([other]);
  expect(finds("nothing like it")).toEqual([]);
  expect([area, done, id].some((one) => finds("power").includes(one))).toBe(false);
  // A key typed whole comes first, whatever else has it in it.
  for (let n = 1; n < 10; n++) d.issue(`Part ${n}`);
  const key = nameOf(d.p, area).replace(/\d+$/, (n) => String(Number(n) + 1));
  expect(finds(key.toLowerCase())[0]).toBe(planned);
  expect(finds("")).toHaveLength(6);
  // Somebody at work on the entry doesn't empty the list.
  const lease = {
    id: crypto.randomUUID(),
    client: "x/x",
    until: new Date(2027, 0, 1).toISOString(),
  };
  const busy = { ...d.item(id), lease } as Item;
  expect(mergeFinds(d.p, busy, "", at)[0]?.id).toBe(planned);
  // What somebody dropped before says why.
  owner(d, twin, { outcome: "drop", note: "It was the lamp" });
  // Among keys that begin alike, the one that was typed whole.
  const many = new TriageDesk(at);
  const [first] = Array.from({ length: 12 }, (_, n) => many.issue(`Part ${n}`));
  const one = many.item(many.bug("Hum"));
  expect(mergeFinds(many.p, one, "sy-1", at)[0]?.id).toBe(first);
  expect(alikeRows(d.p, d.item(id), at).find((r) => r.id === twin)).toMatchObject({
    state: "dropped",
    why: "It was the lamp",
    merges: false,
  });
});

test("what parking or dropping it would leave stuck", () => {
  const d = new TriageDesk(at);
  const id = d.bug("Hum");
  expect(stuckWords(d.p, d.item(id))).toEqual([]);
  const waiting = [1, 2].map((n) => {
    const one = d.issue(`Record ${n}`, { dependencies: [id] });
    return nameOf(d.p, one);
  });
  expect(stuckWords(d.p, d.item(id))).toEqual([
    `${waiting[0]} and 1 more wait for this, so they can only go on if you accept or merge this, or take those links away.`,
  ]);
  const one = d.bug("Hiss");
  const waits = d.issue("Mix it", { dependencies: [one] });
  expect(stuckWords(d.p, d.item(one))).toEqual([
    `${nameOf(d.p, waits)} waits for this, so it can only go on if you accept or merge this, or take that link away.`,
  ]);
});

test("planned work under an entry is told before an answer and after it, with the way on", async () => {
  const d = new TriageDesk(at);
  const [id, power] = [d.bug("Hum"), d.issue("Quiet the supply")];
  const coil = d.issue("Wind the coil", { parent: id });
  // What is under that work moves with it, and what is Done is stuck on nothing.
  d.issue("Buy the wire", { kind: "Subtask", parent: coil });
  d.issue("Draw it", { parent: id, stage: "Done" });
  const key = nameOf(d.p, id);
  const c = nameOf(d.p, coil);
  expect(stuckWords(d.p, d.item(id))).toEqual([
    `${c} is under this, so it can only go on if you accept this or move it elsewhere.`,
  ]);
  const said = async (call: TriageCall) => {
    const sent = await page(d, id)(call);
    expect(sent.ok).toBe(true);
    owner(d, id, { outcome: "back" });
    return sent.text;
  };
  const after = `${c} is still under ${key}. Move it elsewhere to go on with it.`;
  expect(await said({ outcome: "park" })).toBe(
    `Parked ${key}. You'll find it under Ideas. ${after}`,
  );
  expect(await said({ outcome: "merge", into: power })).toBe(
    `Merged ${key} into ${nameOf(d.p, power)}. ${after}`,
  );
  const label = d.issue("Print the label", { parent: id });
  const waits = d.issue("Record it", { dependencies: [id] });
  const w = nameOf(d.p, waits);
  expect(stuckWords(d.p, d.item(id))).toEqual([
    expect.stringContaining(`${w} waits for this`),
    `${c} and 1 more are under this, so they can only go on if you accept this or move them elsewhere.`,
  ]);
  expect(await said({ outcome: "drop" })).toContain(
    `${w} waits for ${key}, and can't go on now. ${c} and 1 more are still under ${key}. Move them elsewhere to go on with them.`,
  );
  // Another entry under it has an answer of its own to come, and isn't planned.
  d.change(coil, { parent: null });
  d.change(label, { parent: null });
  d.change(waits, { dependencies: [] });
  d.bug("Hiss", "", { fields: { parent: id } });
  expect(stuckWords(d.p, d.item(id))).toEqual([]);
  // Accepted, all of it goes on.
  d.issue("Test it", { parent: id });
  expect((await page(d, id)({ outcome: "accept" })).text).toBe(`Accepted. ${key} is in Up next.`);
});

test("everything merged into some work is told with it, the owner's own first", () => {
  const d = new TriageDesk(at);
  const [power, main] = [d.issue("Quiet the supply"), d.issue("Rebuild the supply")];
  const [bug, mine] = [d.bug("Hum", "At 50 Hz"), d.mine("It buzzes", "When it rains")];
  owner(d, bug, { outcome: "merge", into: power });
  owner(d, mine, { outcome: "merge", into: power });
  const words = (...ids: string[]) =>
    alsoReported(d.p, ids).map((r) => [r.item.description, r.words, r.names, r.mine]);
  const [b, m] = [nameOf(d.p, bug), nameOf(d.p, mine)];
  expect(words(power)).toEqual([
    ["When it rains", `This also covers ${m}, It buzzes, which you reported.`, ["It buzzes"], true],
    ["At 50 Hz", `This also covers ${b}, Hum, which Builder reported.`, ["Hum", "Builder"], false],
  ]);
  expect(words(main)).toEqual([]);
  // With several pieces each says which it is in.
  expect(words(main, power).map(([, said]) => said)).toEqual([
    `${nameOf(d.p, power)} also covers ${m}, It buzzes, which you reported.`,
    `${nameOf(d.p, power)} also covers ${b}, Hum, which Builder reported.`,
  ]);
  // An entry they were merged into can be merged on, and they go along.
  const twin = d.bug("Hum too");
  owner(d, bug, { outcome: "back" });
  owner(d, bug, { outcome: "merge", into: twin });
  owner(d, twin, { outcome: "merge", into: main });
  expect(words(main).map(([text]) => text)).toEqual(["At 50 Hz", ""]);
  // An idea was suggested and not reported. A dot at the end of a title isn't the sentence's.
  const [strap, dark] = [
    d.idea("Add a strap.", "", { agent: "Scout" }),
    d.idea("Dark dial", "", { agent: "" }),
  ];
  for (const id of [strap, dark]) owner(d, id, { outcome: "merge", into: main });
  expect(
    words(main)
      .map(([, said]) => said)
      .filter((said) => /strap|dial/.test(`${said}`)),
  ).toEqual([
    `This also covers ${nameOf(d.p, dark)}, Dark dial, which was your idea.`,
    `This also covers ${nameOf(d.p, strap)}, Add a strap, which Scout suggested.`,
  ]);
});

test("what the owner reported always stands open, and only what agents did folds", () => {
  const d = new TriageDesk(at);
  const power = d.issue("Quiet the supply");
  const merge = (id: string) => owner(d, id, { outcome: "merge", into: power });
  const shown = () => {
    const rows = alsoReported(d.p, [power]);
    const n = alsoOpen(rows);
    return [titles(rows.slice(0, n).map((r) => r.item)), titles(rows.slice(n).map((r) => r.item))];
  };
  for (const n of [1, 2, 3]) merge(d.bug(`Hum ${n}`));
  expect(shown()).toEqual([["Hum 1", "Hum 2", "Hum 3"], []]);
  merge(d.mine("Mine 1"));
  expect(shown()).toEqual([["Mine 1", "Hum 1", "Hum 2"], ["Hum 3"]]);
  for (const n of [2, 3, 4]) merge(d.mine(`Mine ${n}`));
  expect(shown()).toEqual([
    ["Mine 1", "Mine 2", "Mine 3", "Mine 4"],
    ["Hum 1", "Hum 2", "Hum 3"],
  ]);
});

test("the pictures of the owner's bug, and what is said of them", () => {
  const d = new TriageDesk(at);
  const [mine, bug, power] = [
    d.mine("It buzzes", "", { pictures: 2 }),
    d.bug("Hum"),
    d.issue("Quiet the supply"),
  ];
  const own = () => bugPictures(d.p, mine);
  expect(own()?.images.map((i) => i.name)).toEqual(
    [1, 2].map((n) =>
      expect.stringMatching(new RegExp(`^SY-report-${mine.slice(0, 8)}-${n}\\.png$`)),
    ),
  );
  expect(own()?.goes).toBe(
    "Hub deletes these 7 days after the bug is fixed or dropped, unless you keep them.",
  );
  // Nobody can send the owner's own picture again.
  expect(own()?.words("gone")).toEqual({ text: "This picture is gone." });
  expect(own()?.words("unreadable").retry).toBe(true);
  expect(bugPictures(d.p, bug)).toBeUndefined();
  expect(bugPictures(d.p, power)).toBeUndefined();
  // A picture that came with a check is told there, and is no bug's.
  const check = d.deliver(power, -30, {
    images: [{ folder: "SY", name: "SY-3-a.png", digest: "1".repeat(64) }],
  });
  expect(bugPictures(d.p, check)).toBeUndefined();
  owner(d, mine, { outcome: "merge", into: power });
  expect(own()?.words("gone")).toEqual({ text: "This picture is gone." });
  d.move(power, "Done");
  expect(own()?.words("gone").text).toBe(
    "This picture is gone. Hub deletes them 7 days after the bug is fixed or dropped.",
  );
});

test("what the owner put away themselves is no news, also when an agent did so before", () => {
  const d = new TriageDesk(at);
  d.delegate(-20 * day);
  const pop = d.bug("Pop");
  d.decide(pop, { outcome: "accept", note: "Loud" }, -40);
  d.act({ type: "dismiss", id: pop }, -30, "Coordinator");
  const put = "Coordinator put this away after it was accepted.";
  expect(undone(d)).toEqual([["Pop", put, "restore"]]);
  d.act({ type: "accept", id: pop }, -20);
  expect(undone(d)).toEqual([["Pop", "Coordinator accepted this.", "back"]]);
  d.act({ type: "dismiss", id: pop }, -10);
  expect(undone(d)).toEqual([]);
});

test("why something can't go back, or can't be accepted where it is, is said as the rules say it", async () => {
  const d = new TriageDesk(at);
  d.delegate(-20 * day);
  const [top, hum] = [d.issue("Quiet the supply"), d.bug("Hum")];
  d.change(hum, { parent: top });
  d.decide(hum, { outcome: "accept", note: "Loud" }, -40);
  d.change(hum, { parent: null });
  d.change(top, { parent: hum });
  const t = nameOf(d.p, top);
  expect(undone(d)).toEqual([
    [
      "Hum",
      "Coordinator accepted this.",
      `This was under ${t}, and that is under this now. Move ${t} first.`,
    ],
  ]);
  const [above, below] = [d.bug("Hiss"), d.bug("Pop")];
  d.change(below, { parent: above });
  const sent = await page(d, below)({ outcome: "accept" });
  expect(sent).toMatchObject({
    ok: false,
    text: `${nameOf(d.p, above)} above this is still in triage. Accept that first, or put this somewhere else.`,
  });
  expect(d.item(below).suggestion).toBe("open");
});

/** The page's writes, sent to the desk by the rules every write follows. */
function writer(d: TriageDesk) {
  let seen = d.p;
  const sends = new Sends(d.p, {
    submit: async (p: Project, action: WorkInput, requestId: string): Promise<WorkResult> =>
      d.work({ projectId: p.id, requestId, expectedRevision: p.revision, action }),
    read: async () => d.p,
    show: (p) => {
      seen = p;
    },
    words: ({ reason }) => `refused: ${reason}`,
  });
  return { sends, seen: () => seen };
}
/** The answers from the pane of one entry, which the owner read as it is now. */
function page(d: TriageDesk, id: string) {
  const text = readOfEntry(d.p, id);
  const { sends, seen } = writer(d);
  return (call: TriageCall, still = (p: Project) => readOfEntry(p, id) === text) =>
    answerEntry(sends, seen(), id, call, still);
}

test("each answer says what it did and where the entry is, and Undo brings it back", async () => {
  const d = new TriageDesk(at);
  const [area, power, id] = [d.issue("Sound", { kind: "Epic" }), d.issue("Quiet it"), d.bug("Hum")];
  const answer = page(d, id);
  const key = nameOf(d.p, id);
  const back = async () => {
    expect(await answer({ outcome: "back" }, () => true)).toMatchObject({
      ok: true,
      text: `${key} is back in triage.`,
    });
    expect(d.item(id)).toMatchObject({ suggestion: "open", lane: "Later" });
  };
  const said = async (call: TriageCall) => {
    const sent = await answer(call);
    expect(sent.ok).toBe(true);
    await back();
    return sent.text;
  };
  expect(await said({ outcome: "accept" })).toBe(`Accepted. ${key} is in Up next.`);
  expect(await said({ outcome: "accept", under: area })).toBe(
    `Accepted. ${key} is under ${nameOf(d.p, area)} now.`,
  );
  expect(await said({ outcome: "merge", into: power })).toBe(
    `Merged ${key} into ${nameOf(d.p, power)}.`,
  );
  expect(await said({ outcome: "park" })).toBe(`Parked ${key}. You'll find it under Ideas.`);
  expect(await said({ outcome: "drop", note: "Not ours" })).toBe(
    `Dropped ${key}. You'll find it in All work.`,
  );
  expect(d.sent).toHaveLength(10);
  expect(d.sent[8]).toEqual({ type: "triage", id, outcome: "drop", note: "Not ours" });
});

test("Do that writes what the agent said as the owner's own answer, once", async () => {
  const d = new TriageDesk(at);
  const [id, power] = [d.bug("Hum"), d.issue("Quiet it")];
  d.decide(id, { outcome: "merge", into: power, note: "Same" }, -5, "Scout");
  const { call } = advised(d.p, d.item(id)) ?? {};
  if (!call) throw Error("No advice");
  // Both replies get lost, but it is saved, and the page finds that out.
  d.lost = 2;
  const text = `Merged ${nameOf(d.p, id)} into ${nameOf(d.p, power)}.`;
  expect(await page(d, id)(call)).toMatchObject({ ok: true, text });
  expect(d.p.history.filter(({ work }) => work?.type === "triage")).toHaveLength(2);
  expect(d.p.history.at(-1)).toMatchObject({
    actor: "Owner",
    work: { triage: { outcome: "merge" } },
  });
  // With nobody there, nothing is said to be saved.
  const other = d.bug("Hiss");
  d.down = 2;
  expect(await page(d, other)({ outcome: "park" })).toEqual({
    ok: false,
    project: expect.anything(),
    text: "refused: storage",
  });
  expect(d.item(other).suggestion).toBe("open");
});

test("an answer counts only for what the owner read, and nothing is saved otherwise", async () => {
  const d = new TriageDesk(at);
  const id = d.bug("Hum", "At 50 Hz");
  const answer = page(d, id);
  const before = d.p;
  // A comment, or other work, changes nothing about it.
  d.issue("Paint the case");
  expect(readOfEntry(d.p, id)).toBe(readOfEntry(before, id));
  d.retell(id, "At 50 Hz, and louder in the rain");
  const now = d.p;
  expect(await answer({ outcome: "accept" })).toEqual({
    ok: false,
    project: expect.anything(),
    text: changedWords,
  });
  expect(d.p).toBe(now);
  // What was merged into it while the owner read it is part of it.
  const merged = page(d, id);
  d.decide(d.bug("Hum too", "In the rain"), { outcome: "merge", into: id }, 1, "");
  expect(await merged({ outcome: "drop" })).toMatchObject({ ok: false, text: changedWords });
  // An agent gave the same answer first, so there is nothing of the owner's to be saved.
  const both = page(d, id);
  d.decide(id, { outcome: "drop" }, 1, "");
  owner(d, id, { outcome: "back" });
  d.delegate(1);
  const lone = d.bug("Click", "", { agent: "Tester" });
  const same = page(d, lone);
  d.decide(lone, { outcome: "park", note: "Later" }, 1);
  // Not even when the owner's own never got there.
  d.down = 2;
  expect(await same({ outcome: "park" })).toMatchObject({ ok: false, text: changedWords });
  expect(await both({ outcome: "drop" })).toMatchObject({ ok: true });
  owner(d, id, { outcome: "back" });
  d.handsOn(1);
  // Do that is about the advice too.
  const advice = (p: Project) => readOfEntry(p, id, true);
  d.decide(id, { outcome: "drop", note: "It is the lamp" }, 1, "Scout");
  const read = advice(d.p);
  const press = () => page(d, id)({ outcome: "drop" }, (p) => advice(p) === read);
  d.decide(id, { outcome: "park", note: "Not now" }, 2, "Scout");
  expect(await press()).toMatchObject({ ok: false, text: changedWords });
  expect(d.item(id).suggestion).toBe("open");
});

test("what stands in the way is said in words", async () => {
  const d = new TriageDesk(at);
  const [id, power] = [d.bug("Hum"), d.issue("Quiet the supply")];
  const p = nameOf(d.p, power);
  // Settled while the owner read it.
  const answer = page(d, id);
  d.decide(id, { outcome: "drop", note: "It is the lamp" }, -4, "Builder");
  expect(await answer({ outcome: "accept" })).toMatchObject({ ok: false, text: changedWords });
  owner(d, id, { outcome: "back" });
  // What it would be merged into was finished.
  const late = page(d, id);
  d.move(power, "Done");
  const gone = await late({ outcome: "merge", into: power });
  expect(gone).toMatchObject({ ok: false, text: expect.stringContaining(p) });
  expect(gone.text).not.toMatch(/refused/);
  expect(d.item(id).suggestion).toBe("open");
});

test("something reported once it was fixed is accepted as it is, and isn't said to be next", async () => {
  const d = new TriageDesk(at);
  const id = d.bug("Hum");
  finished(d, id);
  expect((await page(d, id)({ outcome: "accept" })).text).toBe(`Accepted ${nameOf(d.p, id)}.`);
});

test("Needs you says who each is from and what it is, in a line", () => {
  const d = new TriageDesk(at);
  d.bug("Hum", "", { minutes: -90 });
  d.idea("Second voice", "", { minutes: -80, agent: "Scout" });
  d.mine("Loose knob", "It turns freely", { minutes: -70 });
  const need = d.need("Stay in tune");
  d.propose({ title: "Stay in tune all day" }, "It drifts", need, -60);
  const needs = needsYou({ projects: d.projects(), triage: rowsOf(d, alone) });
  expect(needs.map((r) => [r.title, r.who, r.line])).toEqual([
    ["Hum", "Builder", "A report to look at"],
    ["Second voice", "Scout", "An idea to look at"],
    ["Loose knob", "You", "It turns freely"],
    ["Stay in tune", "Builder", "A change to it: It drifts"],
  ]);
});

test("what an answer leaves stuck is said, and a requirement it was for can be linked on", async () => {
  const d = new TriageDesk(at);
  const need = d.need("Play without a hum");
  const id = d.bug("Hum", "", { cites: [need] });
  const power = d.issue("Quiet the supply");
  const waits = d.issue("Record it", { dependencies: [id] });
  const [w, p, key] = [waits, power, id].map((one) => nameOf(d.p, one));
  // Accepted, it can be done, so nothing waits in vain.
  expect((await page(d, id)({ outcome: "accept" })).text).toBe(`Accepted. ${key} is in Up next.`);
  owner(d, id, { outcome: "back" });
  const parked = await page(d, id)({ outcome: "park" });
  expect(parked.text).toContain(`${w} waits for ${key}, and can't go on now.`);
  owner(d, id, { outcome: "back" });
  expect(await page(d, id)({ outcome: "merge", into: power })).toMatchObject({
    ok: true,
    text: `Merged ${key} into ${p}.`,
    link: {
      words: `${key} was for SY-R1, and ${p} isn't linked to it.`,
      label: `Link ${p}`,
      to: power,
      add: [need],
    },
  });
  // Linked already, there is nothing to add.
  owner(d, id, { outcome: "back" });
  d.link(power, need, undefined, -4);
  expect(await page(d, id)({ outcome: "merge", into: power })).not.toHaveProperty("link");
  // Nor for a requirement that was dropped since.
  owner(d, id, { outcome: "back" });
  d.act({ type: "cite", id: power, remove: [need] }, -3);
  d.set(need, "dropped", -3);
  expect(await page(d, id)({ outcome: "merge", into: power })).not.toHaveProperty("link");
  // Merged into the work that waited for it, neither could go on.
  const [hiss, mix] = [d.bug("Hiss"), d.issue("Mix it down")];
  const last = d.issue("Master it", { dependencies: [hiss] });
  d.change(mix, { dependencies: [last] });
  expect((await page(d, hiss)({ outcome: "merge", into: mix })).text).toContain(
    `${nameOf(d.p, last)} and ${nameOf(d.p, mix)} now wait for each other.`,
  );
  // By way of something nobody has planned yet, they will once somebody does.
  const buzz = d.bug("Buzz at night");
  const lamp = d.bug("The lamp blinks");
  d.change(lamp, { dependencies: [buzz] });
  const post = d.issue("Post it", { dependencies: [lamp] });
  expect((await page(d, buzz)({ outcome: "merge", into: post })).text).toBe(
    `Merged ${nameOf(d.p, buzz)} into ${nameOf(d.p, post)}. Once ${nameOf(d.p, lamp)} is planned, it and ${nameOf(d.p, post)} wait for each other.`,
  );
});

test("what became of it, by whom, and whether it can go back", () => {
  const d = new TriageDesk(at);
  d.delegate();
  const [power, main] = [d.issue("Quiet the supply"), d.issue("Rebuild the supply")];
  const words = (id: string) => decidedWords(d.p, id)?.words;
  const id = d.bug("Hum");
  expect(words(id)).toBeUndefined();
  d.decide(id, { outcome: "merge", into: power, note: "Same sound" });
  expect(decidedWords(d.p, id)).toMatchObject({
    by: "Coordinator",
    words: `Coordinator merged this into ${nameOf(d.p, power)}.`,
    note: "Same sound",
    outcome: "merge",
  });
  owner(d, id, { outcome: "back" });
  expect(canGoBack(d.p, d.item(id), at)).toBe(false);
  owner(d, id, { outcome: "park" });
  expect(words(id)).toBe("You parked this.");
  expect(canGoBack(d.p, d.item(id), at)).toBe(true);
  owner(d, id, { outcome: "back" });
  owner(d, id, { outcome: "accept" });
  expect(words(id)).toBe("You accepted this.");
  expect(canGoBack(d.p, d.item(id), at)).toBe(true);
  // Not once somebody has begun with it.
  d.claim(id, -1);
  expect(canGoBack(d.p, d.item(id), at)).toBe(false);
  // A helper of the coordinator's reported it, on the coordinator's word.
  const helped = d.bug("Pop", "", { agent: "Coordinator" });
  const note = "I can't hear it";
  d.decide(helped, { outcome: "park", note, doneBy: "code-review" }, -4);
  expect(words(helped)).toBe("Coordinator parked this. It says “code-review” reported it.");
  // Its reporter took it back, and what it went into went on.
  const own = d.bug("Hiss");
  d.decide(own, { outcome: "drop", note: "My mistake" }, -4, "Builder");
  expect(words(own)).toBe("Builder withdrew this.");
  const twin = d.bug("Buzz");
  const other = d.bug("Buzzing");
  owner(d, other, { outcome: "merge", into: twin });
  owner(d, twin, { outcome: "merge", into: main });
  expect(words(other)).toBe(
    `You merged this into ${nameOf(d.p, twin)}, which went into ${nameOf(d.p, main)}.`,
  );
});

const undone = (d: TriageDesk, now = at) =>
  decidedRows([d.p], now).map((r) => [r.title, r.said.words, r.undo ?? r.why]);

test("what agents decided this week is told with who and why, and how to take it back", () => {
  const d = new TriageDesk(at);
  d.delegate(-20 * day);
  const power = d.issue("Quiet the supply");
  const old = d.bug("Click", "", { minutes: -9 * day });
  d.decide(old, { outcome: "drop", note: "Fixed" }, -8 * day);
  const [bug, mine] = [d.bug("Hum", "", { agent: "Scout" }), d.mine("It buzzes")];
  d.decide(bug, { outcome: "drop", note: "I can't hear it" }, -40);
  d.decide(mine, { outcome: "merge", into: power, note: "Same coil" }, -30);
  const taken = d.bug("Pop");
  d.decide(taken, { outcome: "accept", note: "It is loud" }, -20);
  d.claim(taken, -19);
  const own = d.bug("Hiss");
  d.decide(own, { outcome: "drop", note: "My mistake" }, -18, "Builder");
  // What the owner decided is no news to them.
  owner(d, d.bug("Tick"), { outcome: "drop" });
  const rows = decidedRows(d.projects(), at);
  expect(rows.map((r) => [r.title, r.from, r.said.words, r.said.note, r.undo])).toEqual([
    ["Hiss", "Reported by Builder", "Builder withdrew this.", "My mistake", "back"],
    ["Pop", "Reported by Builder", "Coordinator accepted this.", "It is loud", undefined],
    [
      "It buzzes",
      "Reported by you",
      `Coordinator merged this into ${nameOf(d.p, power)}.`,
      "Same coil",
      "back",
    ],
    ["Hum", "Reported by Scout", "Coordinator dropped this.", "I can't hear it", "back"],
  ]);
  // Where it can't go back, it says why.
  expect(rows[1]?.why).toBe("Somebody has started this, so it can't go back to triage.");
  // Put back, it isn't decided any more.
  owner(d, bug, { outcome: "back" });
  expect(titles(decidedRows([d.p], at))).toEqual(["Hiss", "Pop", "It buzzes"]);
});

test("accepted work that an agent put away since is told as that, with Restore", async () => {
  const d = new TriageDesk(at);
  d.delegate(-20 * day);
  const [pop, hum] = [
    d.bug("Pop", "", { minutes: -12 * day }),
    d.bug("Hum", "", { minutes: -12 * day }),
  ];
  // It was accepted long ago, and only putting it away is news.
  for (const id of [pop, hum]) d.decide(id, { outcome: "accept", note: "Yes" }, -11 * day);
  expect(undone(d)).toEqual([]);
  d.act({ type: "dismiss", id: pop }, -30, "Coordinator");
  expect(undone(d)).toEqual([
    ["Pop", "Coordinator put this away after it was accepted.", "restore"],
  ]);
  // The owner knows what they put away themselves.
  d.act({ type: "dismiss", id: hum }, -20);
  expect(titles(decidedRows([d.p], at))).toEqual(["Pop"]);
  const { sends } = writer(d);
  expect(await restoreEntry(sends, pop)).toMatchObject({
    ok: true,
    text: `${nameOf(d.p, pop)} is in the plan again.`,
  });
  expect(d.item(pop).suggestion).toBe("accepted");
  expect(undone(d)).toEqual([]);
});

const entriesOf = (d: TriageDesk) =>
  rowsOf(d).filter((r): r is EntryRow => r.kind === "entry" && r.project.id === d.p.id);

test("many are answered one after another, and each that is refused is named", async () => {
  const d = new TriageDesk(at);
  const ids = Array.from({ length: 80 }, (_, n) =>
    d.bug(`Hum ${n}`, "", { minutes: -90 + n, agent: n % 2 ? "Scout" : "Builder" }),
  );
  const [first, second, third] = ids as [string, string, string];
  const rows = entriesOf(d);
  // One changed since the list showed it.
  d.retell(first, "It smokes");
  const steps: boolean[] = [];
  const { sends } = writer(d);
  const { text, saved } = await answerMany(
    () => sends,
    rows,
    "drop",
    (_, sent) => steps.push(sent.ok),
  );
  expect(saved).toHaveLength(79);
  expect(steps).toHaveLength(80);
  expect(text).toBe(
    `79 of 80 dropped. ${nameOf(d.p, first)} wasn't: It has changed. Read it again.`,
  );
  expect(d.item(first).suggestion).toBe("open");
  // Each has an entry of its own in the history, so each can be undone by itself.
  owner(d, second, { outcome: "back" });
  expect([second, third].map((id) => d.item(id).suggestion)).toEqual(["open", "dismissed"]);
});

test("Do what's advised never accepts, and leaves what nobody advised on", async () => {
  const d = new TriageDesk(at);
  const need = d.need("Play without a hum");
  const power = d.issue("Quiet the supply");
  const [hum, pop, hiss, tick, buzz] = ["Hum", "Pop", "Hiss", "Tick", "Buzz"].map((name, n) =>
    d.bug(name, "", { minutes: -90 + n, ...(name === "Hum" ? { cites: [need] } : {}) }),
  ) as [string, string, string, string, string];
  d.decide(hum, { outcome: "merge", into: power, note: "Same" }, -30, "Scout");
  d.decide(pop, { outcome: "accept", note: "Loud" }, -30, "Scout");
  d.decide(hiss, { outcome: "park", note: "Later" }, -30, "Scout");
  d.decide(tick, { leave: true, note: "Yours" }, -30, "Scout");
  const rows = entriesOf(d);
  const picked = (what: "advised" | "park") => manyCalls(rows, what).map(({ row }) => row.title);
  expect(picked("advised")).toEqual(["Hum", "Hiss"]);
  expect(picked("park")).toEqual(["Hum", "Pop", "Hiss", "Tick", "Buzz"]);
  const waits = d.issue("Record it", { dependencies: [hiss] });
  const { sends } = writer(d);
  const { text } = await answerMany(
    () => sends,
    entriesOf(d),
    "advised",
    () => {},
  );
  const [h, w, p, s] = [hum, waits, power, hiss].map((id) => nameOf(d.p, id));
  expect(text).toBe(
    `2 of 2 done as advised. ${h} was for SY-R1, and ${p} isn't linked to it. ${w} waits for ${s}, and can't go on now.`,
  );
  expect([hum, pop, hiss, tick, buzz].map((id) => d.item(id).suggestion)).toEqual([
    "dismissed",
    "open",
    "parked",
    "open",
    "open",
  ]);
});

test("many at once say first what they'd leave stuck, and later no more than three of each", async () => {
  const d = new TriageDesk(at);
  const ids = [1, 2, 3, 4, 5].map((n) => d.bug(`Hum ${n}`, "", { minutes: -90 + n }));
  expect(stuckByMany(entriesOf(d))).toEqual([]);
  const waits = ids.map((id, n) => d.issue(`Record ${n}`, { dependencies: [id] }));
  const [one, two] = entriesOf(d);
  const first = nameOf(d.p, waits[0] as string);
  expect(stuckByMany([one, two] as EntryRow[])).toEqual([
    `${first} and 1 more need something you ticked, so they can only go on if you accept that.`,
  ]);
  expect(stuckByMany([one] as EntryRow[])).toEqual([
    `${first} needs something you ticked, so it can only go on if you accept that.`,
  ]);
  const { sends } = writer(d);
  const { text } = await answerMany(
    () => sends,
    entriesOf(d),
    "park",
    () => {},
  );
  expect(text).toMatch(/^5 of 5 parked\. /);
  expect(text.match(/can't go on now/g)).toHaveLength(3);
  expect(text).toMatch(/ And 2 more left something waiting\.$/);
});

test("what many would leave stuck counts what is under them, and each project has its own", () => {
  const d = new TriageDesk(at);
  const [hum, theirs] = [d.bug("Hum"), d.bug("Static", "", { in: d.other })];
  const coil = d.issue("Wind the coil", { parent: hum });
  const tune = d.other.issue("Tune it", { dependencies: [theirs] });
  const all = rowsOf(d).filter((r): r is EntryRow => r.kind === "entry");
  expect(all).toHaveLength(2);
  const told = (p: Project, id: string) =>
    `${nameOf(p, id)} needs something you ticked, so it can only go on if you accept that.`;
  expect(stuckByMany(all).sort()).toEqual([told(d.p, coil), told(d.other.p, tune)].sort());
});

test("a requirement made from a report settles it, and its form goes by that report", () => {
  const d = new TriageDesk(at);
  const id = d.idea("Play without a hum", "Quiet in any room.\n\n- At night\n- With the lamp on");
  const key = nameOf(d.p, id);
  expect(entryBecomes(d.p, id)).toBe(`From ${key}, which leaves triage when you save this.`);
  // One that is parked can still become one.
  owner(d, id, { outcome: "park" });
  expect(entryBecomes(d.p, id)).toBe(`From ${key}, which leaves triage when you save this.`);
  const draft = draftFromNote({ title: d.item(id).title, body: d.item(id).description });
  expect(draft.criteria.map((c) => c.text)).toEqual(["At night", "With the lamp on"]);
  const forms = new RequirementForms();
  const at_ = forms.key(d.p, { entry: d.item(id) });
  // Where the bar leads when saving it failed.
  expect(forms.place(d.p, at_)).toEqual({ write: { entry: id } });
  const note = d.note("Quiet", "In any room");
  const kept = workspace(d.p).documents.get(note);
  expect(forms.place(d.p, forms.key(d.p, { ...(kept ? { note: kept } : {}) }))).toEqual({
    write: { note },
  });
  const write = formWrite(d.p, { draft, from: { type: "item", id } });
  const made = d.act(write?.action as WorkInput, -1);
  expect(d.item(id)).toMatchObject({
    suggestion: "dismissed",
    into: { type: "requirement", id: made },
  });
  expect(decidedWords(d.p, id)?.words).toBe("You made this requirement SY-R1.");
  expect(entryBecomes(d.p, id)).toBe(
    `From ${key}, which isn't in triage any more. It stays as it is.`,
  );
});

test("a check of a requirement tells what was merged into any piece of it", () => {
  const d = new TriageDesk(at);
  const need = d.need("Play without a hum");
  const [power, coil, lamp] = [
    d.issue("Quiet the supply"),
    d.issue("Wind the coil"),
    d.issue("Swap the lamp"),
  ];
  for (const id of [power, coil, lamp]) d.link(id, need, undefined, -200);
  const [mine, bug, late] = [d.mine("It buzzes"), d.bug("Hum"), d.mine("The lamp ticks")];
  owner(d, mine, { outcome: "merge", into: coil }, -50);
  owner(d, bug, { outcome: "merge", into: power }, -50);
  owner(d, late, { outcome: "merge", into: lamp }, -50);
  d.move(lamp, "Done", -45);
  d.deliver(power, -30);
  d.deliver(coil, -20);
  const check = checksOf(d.p).find((c) => c.requirements.length);
  if (!check) throw Error("No check of the whole");
  const told = () => mergedIn(d.p, check).map((r) => r.words);
  const [p, c, m, b] = [power, coil, mine, bug].map((id) => nameOf(d.p, id));
  // The owner finished the lamp themselves, so nothing about that is new to them.
  expect(told()).toEqual([
    `${c} also covers ${m}, It buzzes, which you reported.`,
    `${p} also covers ${b}, Hum, which Builder reported.`,
  ]);
  // With all of it done they look at the whole, and at all that went into it.
  const all = { ...check, requests: [] };
  for (const id of [power, coil]) d.act({ type: "close", id }, -10);
  expect(mergedIn(d.p, all).map((r) => r.item.id)).toEqual([mine, late, bug]);
});

test("lists and activity say triage in words, never as Hub stores it", () => {
  const d = new TriageDesk(at);
  const power = d.issue("Quiet the supply");
  const id = d.bug("Hum");
  const name = (one: string) => nameOf(d.p, one);
  const away = () => awayWords(d.item(id));
  const last = () => {
    const work = d.p.history.at(-1)?.work;
    return work?.type === "triage" ? triageEntryWords(work, name) : undefined;
  };
  expect(away()).toBe("In triage");
  expect(awayWords(d.item(power))).toBeUndefined();
  const p = name(power);
  const said = (call: TriageCall, agent = "Scout") => {
    d.decide(id, call, -5, agent);
    return [last(), away()];
  };
  expect(said({ outcome: "drop", note: "Lamp" })).toEqual(["Said it would drop it", "In triage"]);
  expect(said({ leave: true, outcome: "drop", note: "Lamp" })).toEqual([
    "Left to you, would drop it",
    "In triage",
  ]);
  expect(said({ outcome: "merge", into: power }, "")).toEqual([`Merged into ${p}`, "Merged"]);
  expect(said({ outcome: "back" }, "")).toEqual(["Put back in triage", "In triage"]);
  expect(said({ outcome: "park" }, "")[1]).toBe("Parked");
  expect(said({ outcome: "back" }, "")[1]).toBe("In triage");
  expect(said({ outcome: "drop" }, "")[1]).toBe("Dropped");
});

test("putting an accepted one back says what under it would be stuck, before and after", async () => {
  const d = new TriageDesk(at);
  const hum = d.bug("Hum");
  owner(d, hum, { outcome: "accept" }, -40);
  const h = nameOf(d.p, hum);
  expect(backLeaves(d.p, d.item(hum))).toBeUndefined();
  const coil = d.issue("Wind the coil", { parent: hum });
  // What is under that goes with it.
  d.issue("Buy the wire", { kind: "Subtask", parent: coil });
  const c = nameOf(d.p, coil);
  expect(backLeaves(d.p, d.item(hum))).toBe(
    `If you put this back, ${c} under it can only go on if you accept this again or move ${c} elsewhere.`,
  );
  expect((await page(d, hum)({ outcome: "back" })).text).toBe(
    `${h} is back in triage. ${c} is under ${h}, so it can only go on if you accept ${h} or move it elsewhere.`,
  );
  // It waits now, so the pane says it.
  expect(backLeaves(d.p, d.item(hum))).toBeUndefined();
  expect(heldWords(d.p, d.item(coil))).toBe(
    `${h} above this is still in triage, so no agent can work on this until you accept that or move this elsewhere.`,
  );
  owner(d, hum, { outcome: "park" });
  expect(heldWords(d.p, d.item(coil))).toMatch(/ above this is parked, .* until you accept that /);
  owner(d, hum, { outcome: "drop" });
  expect(heldWords(d.p, d.item(coil))).toMatch(
    / above this was put away, .* until you bring that back /,
  );
  owner(d, hum, { outcome: "back" });
  owner(d, hum, { outcome: "accept" });
  expect(heldWords(d.p, d.item(coil))).toBeUndefined();
  d.issue("Print the label", { parent: hum });
  expect(backLeaves(d.p, d.item(hum))).toBe(
    `If you put this back, ${c} and 1 more under it can only go on if you accept this again or move them elsewhere.`,
  );
});

test("what an agent accepted tells in the fold what putting it back would leave stuck", () => {
  const d = new TriageDesk(at);
  d.delegate(-20 * day);
  const [hum, pop] = [d.bug("Hum"), d.bug("Pop")];
  d.decide(hum, { outcome: "accept", note: "Loud" }, -40);
  d.decide(pop, { outcome: "drop", note: "Quiet" }, -40);
  const under = d.issue("Wind the coil", { parent: hum });
  d.issue("Tune it", { parent: pop });
  const rows = decidedRows([d.p], at);
  // Under what was dropped it is stuck already, and putting that back leaves nothing worse.
  expect(rows.map((r) => [r.title, r.leaves]).sort()).toEqual([
    ["Hum", expect.stringContaining(`If you put this back, ${nameOf(d.p, under)} under it`)],
    ["Pop", undefined],
  ]);
});

test("planned work under what the owner put away says that it is stuck, on both", () => {
  const d = new TriageDesk(at);
  const [power, other] = [d.issue("Quiet the supply"), d.issue("Swap the lamp")];
  const coil = d.issue("Wind the coil", { parent: power });
  const p = nameOf(d.p, power);
  const c = nameOf(d.p, coil);
  expect(putAwayHolds(d.p, d.item(other))).toBeUndefined();
  d.act({ type: "dismiss", id: power }, -20);
  expect(putAwayHolds(d.p, d.item(power))).toBe(
    `${c} is under this, so it can only go on if you restore this or move it elsewhere.`,
  );
  const held = `${p} above this was put away, so no agent can work on this until you bring that back or move this elsewhere.`;
  expect(heldWords(d.p, d.item(coil))).toBe(held);
  // Whoever has it already can finish it.
  d.move(coil, "Doing");
  expect(heldWords(d.p, d.item(coil))).toBeUndefined();
  expect(heldWords(d.p, d.item(other))).toBeUndefined();
});

test("Restore under something put away says that no agent can work on it yet, with the way on", async () => {
  const d = new TriageDesk(at);
  d.delegate(-20 * day);
  const power = d.issue("Quiet the supply");
  const pop = d.bug("Pop");
  d.decide(pop, { outcome: "accept", under: power, note: "Loud" }, -40);
  d.act({ type: "dismiss", id: pop }, -30, "Coordinator");
  d.act({ type: "dismiss", id: power }, -20);
  const { sends } = writer(d);
  const [p, k] = [power, pop].map((id) => nameOf(d.p, id));
  expect(await restoreEntry(sends, pop)).toMatchObject({
    ok: true,
    text: `${k} is in the plan again. ${p} above it was put away, so no agent can work on it until you bring that back or move it elsewhere.`,
  });
});

test("what was merged into a bug that a Pass settles is told in that check", () => {
  const d = new TriageDesk(at);
  const [power, lamp] = [d.issue("Quiet the supply"), d.issue("Swap the lamp")];
  const fail = (id: string, minutes: number, title: string) => {
    const request = d.deliver(id, minutes);
    const bug = { id: crypto.randomUUID(), title };
    d.act({ type: "return", id, request, note: "It hums", bug } as WorkInput, minutes + 1);
    return bug.id;
  };
  const [loud, held, elsewhere] = [
    fail(power, -100, "Too loud"),
    fail(power, -90, "Too hot"),
    fail(lamp, -80, "Too dim"),
  ];
  const [mine, bug, hot, dim, direct] = [
    d.mine("It buzzes", "At night"),
    d.bug("Hum"),
    d.bug("It burns"),
    d.bug("Too dark"),
    d.bug("Hiss"),
  ];
  for (const [id, into] of [
    [mine, loud],
    [bug, loud],
    [hot, held],
    [dim, elsewhere],
    [direct, power],
  ] as const)
    owner(d, id, { outcome: "merge", into }, -50);
  d.act({ type: "hold", id: held, reason: "No thermometer" }, -45);
  const request = d.deliver(power, -30);
  const check = () => {
    const r = checksOf(d.p)
      .flatMap((c) => c.requests)
      .find((one) => one.id === request);
    if (!r) throw Error("No check");
    return r;
  };
  const [l, m, b, h] = [loud, mine, bug, direct].map((id) => nameOf(d.p, id));
  const told = (bugs = foundBugs(d.p, check())) => mergedFor(d.p, power, bugs).map((r) => r.words);
  // One that stays open whatever the owner says is for another check, and so is another work's.
  const all = [
    `${l} also covers ${m}, It buzzes, which you reported.`,
    `This also covers ${h}, Hiss, which Builder reported.`,
    `${l} also covers ${b}, Hum, which Builder reported.`,
  ];
  expect(told()).toEqual(all);
  // Accepting an agent's review closes none of them.
  expect(told(bugsLeft(d.p, check()))).toEqual([
    `This also covers ${h}, Hiss, which Builder reported.`,
  ]);
  d.move(loud, "Done", -20);
  expect(told()).toEqual(all);
  expect(told(bugsLeft(d.p, check()))).toEqual(all);
});

test("a check of a whole requirement tells what was merged into the bugs its Pass closes", () => {
  const d = new TriageDesk(at);
  const need = d.need("Play without a hum");
  const [power, coil] = [d.issue("Quiet the supply"), d.issue("Wind the coil")];
  for (const id of [power, coil]) d.link(id, need, undefined, -200);
  const [loud, loose] = [power, coil].map((id, n) => {
    const request = d.deliver(id, -100 + n * 10);
    const bug = { id: crypto.randomUUID(), title: `Bug ${n}` };
    d.act({ type: "return", id, request, note: "No", bug } as WorkInput, -99 + n * 10);
    return bug.id;
  }) as [string, string];
  // The requirement waits for one of them, and the Pass closes the other as well.
  d.act({ type: "cite", id: loose, remove: [need] } as WorkInput, -60);
  const [mine, bug] = [d.mine("It buzzes"), d.bug("It rattles")];
  owner(d, mine, { outcome: "merge", into: loud }, -50);
  owner(d, bug, { outcome: "merge", into: loose }, -50);
  d.deliver(power, -30);
  d.deliver(coil, -20);
  const check = checksOf(d.p).find((c) => c.requirements.length);
  if (!check) throw Error("No check of the whole");
  expect(check.closes).toEqual([loud]);
  const [l, o, m, b] = [loud, loose, mine, bug].map((id) => nameOf(d.p, id));
  expect(mergedIn(d.p, check).map((r) => r.words)).toEqual([
    `${l} also covers ${m}, It buzzes, which you reported.`,
    `${o} also covers ${b}, It rattles, which Builder reported.`,
  ]);
});
