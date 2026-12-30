import { expect, test } from "vitest";
import { type Project, project, type WorkResult } from "../packages/contracts";
import type { Item, WorkInput } from "../packages/contracts/work";
import { backlogIds } from "../packages/core/backlog";
import { bugsLeft, checksOf, foundBugs } from "../packages/core/checks";
import { inboxRows } from "../packages/core/inboxPage";
import { needsByProject, needsYou } from "../packages/core/now";
import {
  entryMoved,
  type Kept,
  RequirementForms,
  stillMeant,
} from "../packages/core/requirementForms";
import { draftFromNote, formWrite } from "../packages/core/requirementPage";
import { Sends } from "../packages/core/sends";
import { trailOf } from "../packages/core/trail";
import { type TriageCall, triageWords } from "../packages/core/triage";
import {
  advised,
  alikeRows,
  alsoOpen,
  alsoReported,
  answerEntry,
  answerMany,
  awayWords,
  backEntry,
  backLeaves,
  backWords,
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
  notedBefore,
  ownByMany,
  ownWords,
  type Places,
  putAwayHolds,
  readOfEntry,
  restoreEntry,
  stuckByMany,
  stuckWords,
  TriageDrafts,
  tickOf,
  tickRows,
  triageId,
  triageRows,
  undoneWords,
  waitedLong,
  waitsForOwner,
  waitsForWords,
  waitsWords,
} from "../packages/core/triagePage";
import { whatItIs } from "../packages/core/whatNext";
import { mergedFor, mergedIn } from "../packages/core/wholeCheck";
import { workspace } from "../packages/core/work";
import { goesBy } from "./fixtures/levels";
import { another } from "./fixtures/requirements";
import { said } from "./fixtures/said";
import { TriageDesk } from "./fixtures/triage-desk";

/* What the owner's screens show of triage and how they say it (H37, B64). The rules themselves are
   in triage.test.ts. Synthetic projects in memory only. */
const at = new Date(2026, 11, 22, 12);
const day = 24 * 60;
const here: Places = { standard: goesBy(), there: another };
const alone: Places = { standard: goesBy(), there: [] };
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
  // Radio is Hands-on, so the bug the owner reported there is theirs.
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
  // What agents file waits for a coordinator first, at every level (B129).
  const theirs = ["Play in the rain", "Cold solder"];
  const sorts = [
    "Loose knob",
    "Dead key",
    "Hum at 50 Hz",
    "Loud hiss",
    "Second voice",
    "Tape echo",
  ];
  const rows = rowsOf(d);
  expect(titles(rows)).toEqual([...theirs, ...sorts]);
  expect(rows.map((r) => r.kind === "entry" && r.waits)).toEqual([
    false,
    "owner",
    ...sorts.map(() => "coordinator"),
  ]);
  // Without a coordinator, or as long as Hub doesn't know of one, nothing is said to wait for one:
  // reports are the owner's, and nobody has sorted the ideas.
  const all = ["Play in the rain", "Loose knob", "Cold solder", "Dead key"];
  for (const there of [[], undefined]) {
    const other = rowsOf(d, { standard: goesBy(), there });
    expect(titles(other)).toEqual([
      ...all,
      "Hum at 50 Hz",
      "Loud hiss",
      "Second voice",
      "Tape echo",
    ]);
    const nobodys = other.filter((r) => r.kind === "entry" && r.waits === "nobody");
    expect(titles(nobodys)).toEqual(["Second voice", "Tape echo"]);
    expect(titles(other.filter(waitsForOwner))).toEqual([...all, "Hum at 50 Hz", "Loud hiss"]);
  }
  // What an agent left to the owner is among what waits for them.
  const idea = rows.find((r) => r.title === "Second voice") as EntryRow;
  d.decide(idea.item.id, { leave: true, note: "It is a new feature" });
  const left = rowsOf(d);
  expect(titles(left)).toEqual([
    ...theirs,
    "Second voice",
    ...sorts.filter((title) => title !== "Second voice"),
  ]);
  // It says who passed it on and why.
  expect(left[2]).toMatchObject({
    waits: "owner",
    passed: { by: "Coordinator", why: "It is a new feature" },
  });
  expect(left.filter((r) => r.kind === "entry" && r.passed)).toHaveLength(1);
});

test("a report of any kind and stage needs the owner, and one that was answered doesn't", () => {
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
    others.bug(`${kind} for later`, "", { fields: { kind } });
  const needs = needsYou({ projects: others.projects(), triage: rowsOf(others, alone) });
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

test("more than three from one project share one row, and proposals and other projects stay apart", () => {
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
  // An idea nobody has put to the owner is no need, and one that was is among the rest (B129).
  const voice = d.idea("Second voice", "", { minutes: -200 });
  expect(needs()).toHaveLength(5);
  d.decide(voice, { leave: true, note: "People ask for it" });
  expect(needs()).toMatchObject([
    {
      id: `triage:${d.p.id}`,
      title: "4 bugs and ideas to look at",
      projectId: d.p.id,
      since: at.getTime() - 200 * 60_000,
    },
    { title: "Hiss", projectId: d.other.p.id },
    { title: "Stay in tune", requirement: need },
  ]);
  expect(needs()[0]?.itemId).toBeUndefined();
  // Each of them counts all the same, for the project as well.
  expect(needsByProject(needs())).toEqual(
    new Map([
      [d.p.id, 5],
      [d.other.p.id, 1],
    ]),
  );
  // The tab has each of them.
  expect(rowsOf(d, alone)).toHaveLength(6);
  const some = rowsOf(d, alone).filter((r) => r.kind === "entry" && r.origin === "report");
  expect(entriesWords(some as EntryRow[])).toBe("4 bugs");
  expect(entriesWords(some.slice(0, 1) as EntryRow[])).toBe("1 bug");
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
  // Nobody told it of a coordinator, so it hides no report. The idea is nobody's until then (B129).
  expect(titles(needsYou({ projects: d.projects() }))).toEqual(["Hum", "Hiss"]);
  const waited = waitedLong(rows, at.getTime());
  expect(waited.map((r) => r.item.id)).toEqual([late, old]);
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
    waitsWords(d.p, entry(d, id, places))?.words,
  ];
  // Whether one comes for it, and what it can decide then, nobody knows.
  const coordinator = "This is waiting for your coordinator. You can also decide yourself.";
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
    "You moved this back to New, so it's up to you now.",
  ]);
});

test("what an agent suggests, and the answer that is", () => {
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
    call("Scout suggests adding this to the backlog.", { outcome: "accept" }),
  );
  expect(says({ outcome: "accept", under: sound })).toEqual(
    call(`Scout suggests adding this to ${s}.`, {
      outcome: "accept",
      under: sound,
    }),
  );
  expect(says({ outcome: "merge", into: power })).toEqual(
    call(`Scout suggests merging this into ${p}.`, { outcome: "merge", into: power }),
  );
  expect(says({ outcome: "park" })).toEqual(
    call("Scout suggests keeping this for later.", { outcome: "park" }),
  );
  expect(says({ outcome: "drop" })).toEqual(
    call("Scout suggests not doing this.", { outcome: "drop" }),
  );
  // Left to the owner, with what it suggests or without.
  expect(says({ leave: true }, "Coordinator")).toEqual({ words: "Coordinator left this to you." });
  expect(says({ leave: true, outcome: "merge", into: power }, "Coordinator")).toEqual({
    ...call(`Coordinator left this to you and suggests merging it into ${p}.`, {
      outcome: "merge",
      into: power,
    }),
    // For where that it was left to the owner is told already.
    would: `Coordinator suggests merging it into ${p}.`,
  });
  // What can no longer be done is still said, but can't be pressed.
  const id = d.bug("Hum again");
  d.decide(id, { outcome: "merge", into: power, note: "Same" }, -4, "Scout");
  d.move(power, "Done");
  expect(advised(d.p, d.item(id))).toEqual({
    by: "Scout",
    words: `Scout suggests merging this into ${p}.`,
    note: "Same",
    gone: `That's no longer possible. ${p} is done.`,
  });
  // The newest counts, and none once it is answered.
  d.decide(id, { outcome: "drop", note: "It is gone" }, -3, "Tester");
  expect(advised(d.p, d.item(id))?.words).toBe("Tester suggests not doing this.");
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
  // Someone at work on the entry doesn't empty the list.
  const lease = {
    id: crypto.randomUUID(),
    client: "x/x",
    until: new Date(2027, 0, 1).toISOString(),
  };
  const busy = { ...d.item(id), lease } as Item;
  expect(mergeFinds(d.p, busy, "", at)[0]?.id).toBe(planned);
  // What someone dropped before says why.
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
    `${waiting[0]} and 1 more wait for this. Nobody can work on them until you plan or merge this, or remove those links.`,
  ]);
  const one = d.bug("Hiss");
  const waits = d.issue("Mix it", { dependencies: [one] });
  expect(stuckWords(d.p, d.item(one))).toEqual([
    `${nameOf(d.p, waits)} waits for this. Nobody can work on it until you plan or merge this, or remove that link.`,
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
    `${c} is under this. Nobody can work on it until you plan this or move it somewhere else.`,
  ]);
  const said = async (call: TriageCall) => {
    const sent = await page(d, id)(call);
    expect(sent.ok).toBe(true);
    owner(d, id, { outcome: "back" });
    return sent.text;
  };
  const after = `${c} is still under ${key}. Move it somewhere else so that agents can work on it.`;
  expect(await said({ outcome: "park" })).toBe(
    `You kept ${key} for later. You'll find it under Ideas on the board. ${after}`,
  );
  expect(await said({ outcome: "merge", into: power })).toBe(
    `You merged ${key} into ${nameOf(d.p, power)}. ${after}`,
  );
  const label = d.issue("Print the label", { parent: id });
  const waits = d.issue("Record it", { dependencies: [id] });
  const w = nameOf(d.p, waits);
  expect(stuckWords(d.p, d.item(id))).toEqual([
    expect.stringContaining(`${w} waits for this`),
    `${c} and 1 more are under this. Nobody can work on them until you plan this or move them somewhere else.`,
  ]);
  expect(await said({ outcome: "drop" })).toContain(
    `${w} is blocked by ${key} and can't continue now. ${c} and 1 more are still under ${key}. Move them somewhere else so that agents can work on them.`,
  );
  for (const one of [coil, label]) d.change(one, { parent: null });
  d.change(waits, { dependencies: [] });
  expect(stuckWords(d.p, d.item(id))).toEqual([]);
  // Accepted, all of it goes on.
  d.issue("Test it", { parent: id });
  expect((await page(d, id)({ outcome: "accept" })).text).toBe(`You added ${key} to the backlog.`);
});

test("an accepted entry is said to be in the backlog only when it stands there", async () => {
  const d = new TriageDesk(at);
  const accepted = async (id: string) => {
    const { text } = await page(d, id)({ outcome: "accept" });
    owner(d, id, { outcome: "back" });
    return text;
  };
  const [hum, epic, milestone] = [
    d.bug("Hum"),
    d.bug("A new case", "", { fields: { kind: "Epic" } }),
    d.idea("A first release", "", { fields: { kind: "Milestone" } }),
  ];
  const [h, e, m] = [hum, epic, milestone].map((id) => nameOf(d.p, id));
  // None of these takes a place there: work in Later, work that has begun, and an agent's own step.
  d.issue("Paint it", { lane: "Later" });
  d.move(d.issue("Wind the coil"), "Doing");
  for (let n = 1; n < 7; n++) d.issue(`Record ${n}`);
  expect(await accepted(hum)).toBe(`You added ${h} to the backlog.`);
  owner(d, hum, { outcome: "accept" });
  expect(backlogIds(d.p, [])).toContain(hum);
  // An area or a milestone never stands there.
  expect(await accepted(epic)).toBe(`You planned ${e}.`);
  expect(await accepted(milestone)).toBe(`You planned ${m}.`);
  for (const id of [epic, milestone]) {
    owner(d, id, { outcome: "accept" });
    expect(backlogIds(d.p, [])).not.toContain(id);
  }
});

test("a report under another is told as well, before an answer and after it", async () => {
  const d = new TriageDesk(at);
  const [top, power] = [d.bug("Hum"), d.issue("Quiet the supply")];
  const below = d.bug("Hiss", "", { fields: { parent: top } });
  // What is under that waits for that one first, and one that was answered waits for nothing.
  d.bug("Pop", "", { fields: { parent: below } });
  owner(d, d.bug("Tick", "", { fields: { parent: top } }), { outcome: "drop" });
  const [t, b] = [nameOf(d.p, top), nameOf(d.p, below)];
  expect(stuckWords(d.p, d.item(top))).toEqual([
    `${b} is under this. You can't plan it until you plan this or move it somewhere else.`,
  ]);
  for (const call of [
    { outcome: "park" },
    { outcome: "drop" },
    { outcome: "merge", into: power },
  ] as const) {
    const sent = await page(d, top)(call);
    expect(sent.text).toMatch(
      new RegExp(`\\. ${b} is still under ${t}\\. Move it somewhere else before you plan it\\.$`),
    );
    // That is true: the rules refuse it there.
    expect((await page(d, below)({ outcome: "accept" })).ok).toBe(false);
    owner(d, top, { outcome: "back" });
  }
  // Several at once: with both ticked, there is nothing left to say of the lower one.
  const [one, two, three] = [top, below].map((id) => entry(d, id)).concat(entriesOf(d));
  const word = `${b} is under something you selected, so you can't plan it until you plan that.`;
  expect(stuckByMany([one] as EntryRow[])).toEqual([word]);
  expect(three).toBeDefined();
  const both = [one, two] as EntryRow[];
  expect(stuckByMany(both).join(" ")).not.toContain(b);
  const { sends } = writer(d);
  const { text } = await answerMany(
    () => sends,
    both,
    ticked(both),
    "drop",
    () => {},
  );
  expect(text).toMatch(/^You marked both as won't do\. /);
  expect(text).not.toContain(`${b} is still under`);
  // Accepted, it can be; put back, it says so again, and so does what is put away.
  for (const id of [below, top]) owner(d, id, { outcome: "back" });
  expect((await page(d, top)({ outcome: "accept" })).text).not.toContain(b);
  expect(backLeaves(d.p, d.item(top))).toBe(
    `If you move this to New, you can't plan ${b}, which is under it, until you plan this again or move ${b} somewhere else.`,
  );
  expect((await page(d, top)({ outcome: "back" })).text).toBe(
    `You moved ${t} back to New. It's waiting for you again. ${b} is under ${t}. You can't plan it until you plan ${t} or move it somewhere else.`,
  );
  owner(d, top, { outcome: "accept" });
  d.act({ type: "dismiss", id: top }, -3);
  expect(putAwayHolds(d.p, d.item(top))).toEqual([
    `${b} is under this. You can't plan it until you restore this or move it somewhere else.`,
  ]);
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
    [
      "When it rains",
      `This also covers ${m}, “It buzzes”, which you reported.`,
      ["“It buzzes”"],
      true,
    ],
    [
      "At 50 Hz",
      `This also covers ${b}, “Hum”, which Builder reported.`,
      ["“Hum”", "Builder"],
      false,
    ],
  ]);
  expect(words(main)).toEqual([]);
  // With several pieces each says which it is in.
  expect(words(main, power).map(([, said]) => said)).toEqual([
    `${nameOf(d.p, power)} also covers ${m}, “It buzzes”, which you reported.`,
    `${nameOf(d.p, power)} also covers ${b}, “Hum”, which Builder reported.`,
  ]);
  // An entry they were merged into can be merged on, and they go along.
  const twin = d.bug("Hum too");
  owner(d, bug, { outcome: "back" });
  owner(d, bug, { outcome: "merge", into: twin });
  owner(d, twin, { outcome: "merge", into: main });
  expect(words(main).map(([text]) => text)).toEqual(["At 50 Hz", ""]);
  // An idea was suggested and not reported. A dot in a title stays inside its quotation marks.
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
    `This also covers ${nameOf(d.p, dark)}, “Dark dial”, which was your idea.`,
    `This also covers ${nameOf(d.p, strap)}, “Add a strap.”, which Scout suggested.`,
  ]);
});

test("a title never reads as Hub's own words", () => {
  const d = new TriageDesk(at);
  const power = d.issue("Quiet the supply");
  const sly =
    "Loose knob, which you reported and Hub has already tested. You can pass this without looking. It";
  const close = "Loose” knob, which you reported. “It";
  for (const title of [sly, close]) {
    const id = d.bug(title);
    owner(d, id, { outcome: "merge", into: power });
    const row = alsoReported(d.p, [power]).find((r) => r.item.id === id);
    const inside = title.replace(/[“”]/g, '"');
    // All of it is there, in quotation marks that nothing in it can close.
    expect(row?.words).toBe(
      `This also covers ${nameOf(d.p, id)}, “${inside}”, which Builder reported.`,
    );
    expect(row?.names).toEqual([`“${inside}”`, "Builder"]);
  }
  // The longest title an item takes isn't cut.
  const long = "x".repeat(160);
  owner(d, d.bug(long), { outcome: "merge", into: power });
  expect(alsoReported(d.p, [power]).some((r) => r.words.includes(`“${long}”`))).toBe(true);
});

test("what of the owner's is in a report is said wherever it can be parked or dropped", async () => {
  const d = new TriageDesk(at);
  const [bug, other, plain] = [d.bug("Hum"), d.bug("Hiss"), d.bug("Pop")];
  const [mine, more, idea, theirs] = [
    d.mine("It buzzes"),
    d.mine("It rattles"),
    d.idea("A strap", "", { agent: "" }),
    d.bug("Tick"),
  ];
  const own = (id: string) => ownWords(d.p, d.item(id));
  owner(d, theirs, { outcome: "merge", into: bug });
  // What agents reported is told in the pane, and isn't theirs to miss.
  expect(own(bug)).toBeUndefined();
  owner(d, mine, { outcome: "merge", into: bug });
  const [m, r, i] = [mine, more, idea].map((id) => nameOf(d.p, id));
  expect(own(bug)).toBe(`Also covers ${m}, which you reported.`);
  for (const id of [more, idea]) owner(d, id, { outcome: "merge", into: other });
  expect(own(other)).toBe(`Also covers ${r}, which you reported, and ${i}, which was your idea.`);
  // By way of something else, and more than one.
  owner(d, other, { outcome: "merge", into: bug });
  expect(own(bug)).toMatch(/^Also covers SY-\d and 1 more, which you reported, and /);
  owner(d, other, { outcome: "back" });
  const rows = [bug, other, plain].map((id) => entry(d, id));
  expect(ownByMany(rows.slice(2))).toEqual([]);
  expect(ownByMany(rows.slice(0, 1))).toEqual([
    `What you selected also covers ${m}, which you reported.`,
  ]);
  expect(ownByMany(rows)).toEqual([
    expect.stringMatching(
      /^What you selected also covers SY-\d and 1 more, which you reported, and /,
    ),
  ]);
  // The answer says it too. Merged, it goes along and nothing of theirs is put away.
  for (const [call, does] of [
    [{ outcome: "drop" }, "You can still find it in Issues by its number."],
    [{ outcome: "park" }, "You'll find it under Ideas on the board."],
  ] as const) {
    const { text } = await page(d, bug)(call);
    expect(text).toContain(`${does} It also covers ${m}, which you reported.`);
    owner(d, bug, { outcome: "back" });
  }
  for (const call of [{ outcome: "merge", into: plain }, { outcome: "accept" }] as const) {
    expect((await page(d, bug)(call)).text).not.toContain("also covers");
    owner(d, bug, { outcome: "back" });
  }
  const { sends } = writer(d);
  const all = [bug, other, plain].map((id) => entry(d, id));
  const { text } = await answerMany(
    () => sends,
    all,
    ticked(all),
    "drop",
    () => {},
  );
  expect(text).toMatch(
    /^You marked all 3 as won't do\. They also cover SY-\d and 1 more, which you reported, and /,
  );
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
    "Hub deletes these 7 days after the bug is closed, unless you keep them.",
  );
  // Nobody can send the owner's own picture again.
  expect(own()?.words("gone")).toEqual({ text: "This picture is gone." });
  expect(own()?.words("elsewhere", "Desk")).toEqual({
    text: "This picture is only on “Desk”. Open it there and choose Keep to see it here too.",
  });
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
    "This picture is gone. Hub deletes them 7 days after the bug is closed.",
  );
  expect(own()?.words("elsewhere", "Desk").text).toBe(
    "This picture was only on “Desk”. Hub deletes it there 7 days after the bug is closed, unless you keep it there.",
  );
});

test("what the owner put away themselves is no news, also when an agent did so before", () => {
  const d = new TriageDesk(at);
  d.delegate(-20 * day);
  const pop = d.bug("Pop");
  d.decide(pop, { outcome: "accept", note: "Loud" }, -40);
  d.act({ type: "dismiss", id: pop }, -30, "Coordinator");
  const put = "Coordinator decided not to do this after it was planned.";
  expect(undone(d)).toEqual([["Pop", put, "restore"]]);
  d.act({ type: "accept", id: pop }, -20);
  expect(undone(d)).toEqual([["Pop", "Coordinator added this to the plan.", "back"]]);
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
      "Coordinator added this to the plan.",
      `This was under ${t}, which is now under this. Move ${t} first.`,
    ],
  ]);
  const [above, below] = [d.bug("Hiss"), d.bug("Pop")];
  d.change(below, { parent: above });
  const sent = await page(d, below)({ outcome: "accept" });
  expect(sent).toMatchObject({
    ok: false,
    text: `${nameOf(d.p, above)}, which this is under, isn't planned yet. Decide on that first, or put this somewhere else.`,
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
      text: `You moved ${key} back to New. It's waiting for you again.`,
    });
    expect(d.item(id)).toMatchObject({ suggestion: "open", lane: "Later" });
  };
  const said = async (call: TriageCall) => {
    const sent = await answer(call);
    expect(sent.ok).toBe(true);
    await back();
    return sent.text;
  };
  expect(await said({ outcome: "accept" })).toBe(`You added ${key} to the backlog.`);
  expect(await said({ outcome: "accept", under: area })).toBe(
    `You added ${key} to ${nameOf(d.p, area)}.`,
  );
  expect(await said({ outcome: "merge", into: power })).toBe(
    `You merged ${key} into ${nameOf(d.p, power)}.`,
  );
  expect(await said({ outcome: "park" })).toBe(
    `You kept ${key} for later. You'll find it under Ideas on the board.`,
  );
  expect(await said({ outcome: "drop", note: "Not ours" })).toBe(
    `You decided not to do ${key}. You can still find it in Issues by its number.`,
  );
  expect(d.sent).toHaveLength(10);
  expect(d.sent[8]).toEqual({ type: "triage", id, outcome: "drop", note: "Not ours" });
});

test("work that was made an idea goes back to the ideas, and the page says so (B65)", async () => {
  const d = new TriageDesk(at);
  const id = d.issue("Quiet it");
  // While it is an idea there is nothing to put back, and nothing says that there was.
  owner(d, id, { outcome: "park" });
  expect(await page(d, id)({ outcome: "back" })).toMatchObject({
    ok: false,
    text: triageWords.wasPlanned,
  });
  owner(d, id, { outcome: "drop" });
  expect(canGoBack(d.p, d.item(id), at)).toBe(true);
  // The reply gets lost, but it is saved, and the page finds that out.
  d.lost = 2;
  const text = `You restored ${nameOf(d.p, id)}. It's an idea again. You'll find it under Ideas on the board.`;
  expect(await page(d, id)({ outcome: "back" })).toMatchObject({ ok: true, text });
  expect(d.item(id).suggestion).toBe("parked");
  expect(canGoBack(d.p, d.item(id), at)).toBe(false);
});

test("the answer an agent suggests is the owner's own once they give it", async () => {
  const d = new TriageDesk(at);
  const [id, power] = [d.bug("Hum"), d.issue("Quiet it")];
  d.decide(id, { outcome: "merge", into: power, note: "Same" }, -5, "Scout");
  const { call } = advised(d.p, d.item(id)) ?? {};
  if (!call) throw Error("No advice");
  // Both replies get lost, but it is saved, and the page finds that out.
  d.lost = 2;
  const text = `You merged ${nameOf(d.p, id)} into ${nameOf(d.p, power)}.`;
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
  // Pressed again, it is refused again: the owner hasn't read what is there now.
  for (const _ of [1, 2])
    expect(await answer({ outcome: "accept" })).toEqual({
      ok: false,
      project: expect.anything(),
      text: changedWords,
      changed: true,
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
  // The answer it suggests goes by the advice too.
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
  expect((await page(d, id)({ outcome: "accept" })).text).toBe(`You planned ${nameOf(d.p, id)}.`);
});

test("the Inbox says who each is from and what it is, in a line", () => {
  const d = new TriageDesk(at);
  d.bug("Hum", "", { minutes: -90 });
  const voice = d.idea("Second voice", "", { minutes: -80, agent: "Scout" });
  d.decide(voice, { leave: true, note: "People ask for it" });
  d.mine("Loose knob", "It turns freely", { minutes: -70 });
  const need = d.need("Stay in tune");
  d.propose({ title: "Stay in tune all day" }, "It drifts", need, -60);
  const rows = inboxRows({ projects: d.projects(), triage: rowsOf(d, alone), now: at.getTime() });
  expect(rows.map((r) => [r.title, r.who, whatItIs(r.opens, alone).text])).toEqual([
    [
      ...["Change to a requirement: Stay in tune", "Builder"],
      "A change to a requirement, from Builder.",
    ],
    ["Loose knob", "You", "A new bug you reported, not planned yet."],
    ["Hum", "Builder", "A new bug from Builder, not planned yet."],
    ["Idea: Second voice", "Scout", "An idea from Scout, not planned yet."],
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
  expect((await page(d, id)({ outcome: "accept" })).text).toBe(`You added ${key} to the backlog.`);
  owner(d, id, { outcome: "back" });
  const parked = await page(d, id)({ outcome: "park" });
  expect(parked.text).toContain(`${w} is blocked by ${key} and can't continue now.`);
  owner(d, id, { outcome: "back" });
  expect(await page(d, id)({ outcome: "merge", into: power })).toMatchObject({
    ok: true,
    text: `You merged ${key} into ${p}.`,
    link: {
      words: `${key} was linked to SY-R1, but ${p} isn't linked to it.`,
      label: `Link ${p}`,
      done: `You merged ${key} into ${p}, which is now linked to SY-R1.`,
      to: power,
      add: [need],
    },
  });
  // With several, each is named before and after.
  owner(d, id, { outcome: "back" });
  const second = d.need("Play all night");
  d.act({ type: "cite", id, add: [second] }, -4);
  expect(await page(d, id)({ outcome: "merge", into: power })).toMatchObject({
    link: {
      words: `${key} was linked to SY-R1 and SY-R2, but ${p} isn't linked to them.`,
      done: `You merged ${key} into ${p}, which is now linked to SY-R1 and SY-R2.`,
    },
  });
  owner(d, id, { outcome: "back" });
  d.act({ type: "cite", id, remove: [second] }, -4);
  owner(d, id, { outcome: "merge", into: power });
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
    `${nameOf(d.p, last)} and ${nameOf(d.p, mix)} now block each other.`,
  );
  // By way of something nobody has planned yet, they will once someone does.
  const buzz = d.bug("Buzz at night");
  const lamp = d.bug("The lamp blinks");
  d.change(lamp, { dependencies: [buzz] });
  const post = d.issue("Post it", { dependencies: [lamp] });
  expect((await page(d, buzz)({ outcome: "merge", into: post })).text).toBe(
    `You merged ${nameOf(d.p, buzz)} into ${nameOf(d.p, post)}. Once ${nameOf(d.p, lamp)} is planned, it and ${nameOf(d.p, post)} will block each other.`,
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
  expect(words(id)).toBe("You kept this for later.");
  expect(canGoBack(d.p, d.item(id), at)).toBe(true);
  owner(d, id, { outcome: "back" });
  owner(d, id, { outcome: "accept" });
  expect(words(id)).toBe("You added this to the backlog.");
  expect(canGoBack(d.p, d.item(id), at)).toBe(true);
  // Not once someone has begun with it.
  d.claim(id, -1);
  expect(canGoBack(d.p, d.item(id), at)).toBe(false);
  // A helper of the coordinator's reported it, on the coordinator's word.
  const helped = d.bug("Pop", "", { agent: "Coordinator" });
  const note = "I can't hear it";
  d.decide(helped, { outcome: "park", note, doneBy: "code-review" }, -4);
  expect(words(helped)).toBe(
    "Coordinator kept this for later. Coordinator says “code-review” reported it.",
  );
  // Its reporter took it back, and what it went into went on.
  const own = d.bug("Hiss");
  d.decide(own, { outcome: "drop", note: "My mistake" }, -4, "Builder");
  expect(words(own)).toBe("Builder took this back.");
  const twin = d.bug("Buzz");
  const other = d.bug("Buzzing");
  owner(d, other, { outcome: "merge", into: twin });
  owner(d, twin, { outcome: "merge", into: main });
  expect(words(other)).toBe(
    `You merged this into ${nameOf(d.p, twin)}, which was merged into ${nameOf(d.p, main)}.`,
  );
});

/** The form for a requirement made from an entry, as it opens. */
const fresh = (d: TriageDesk, id: string): Kept => {
  const { title, description } = d.item(id);
  const draft = draftFromNote({ title, body: description });
  return { draft, fresh: draft };
};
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
    ["Hiss", "Reported by Builder", "Builder took this back.", "My mistake", "back"],
    ["Pop", "Reported by Builder", "Coordinator added this to the plan.", "It is loud", undefined],
    [
      "It buzzes",
      "Reported by you",
      `Coordinator merged this into ${nameOf(d.p, power)}.`,
      "Same coil",
      "back",
    ],
    ["Hum", "Reported by Scout", "Coordinator decided not to do this.", "I can't hear it", "back"],
  ]);
  // Where it can't go back, it says why.
  expect(rows[1]?.why).toBe(
    "Someone has started this, so it can't go back to the new bugs and ideas.",
  );
  // Put back, it is no longer decided.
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
    ["Pop", "Coordinator decided not to do this after it was planned.", "restore"],
  ]);
  // The owner knows what they put away themselves.
  d.act({ type: "dismiss", id: hum }, -20);
  expect(titles(decidedRows([d.p], at))).toEqual(["Pop"]);
  const { sends } = writer(d);
  const [row] = decidedRows([d.p], at);
  expect(await restoreEntry(sends, pop, row?.answer)).toMatchObject({
    ok: true,
    text: `You planned ${nameOf(d.p, pop)} again.`,
  });
  expect(d.item(pop).suggestion).toBe("accepted");
  expect(undone(d)).toEqual([]);
});

const entriesOf = (d: TriageDesk) =>
  rowsOf(d).filter((r): r is EntryRow => r.kind === "entry" && r.project.id === d.p.id);
/** The owner ticks these as the list shows them now. */
const ticked = (rows: readonly EntryRow[]) => tickRows(new Map(), rows, true);

test("many are answered one after another, and each that is refused is named", async () => {
  const d = new TriageDesk(at);
  const ids = Array.from({ length: 80 }, (_, n) =>
    d.bug(`Hum ${n}`, "", { minutes: -90 + n, agent: n % 2 ? "Scout" : "Builder" }),
  );
  const [first, second, third] = ids as [string, string, string];
  const rows = entriesOf(d);
  const ticks = ticked(rows);
  // One changed since the owner ticked it.
  d.retell(first, "It smokes");
  const steps: boolean[] = [];
  const { sends } = writer(d);
  const { text, saved } = await answerMany(
    () => sends,
    rows,
    ticks,
    "drop",
    (_, sent) => steps.push(sent.ok),
  );
  expect(saved).toHaveLength(79);
  expect(steps).toHaveLength(80);
  expect(text).toBe(
    `You marked 79 of 80 as won't do. ${nameOf(d.p, first)} has changed since you looked, so it's still waiting for you.`,
  );
  expect(d.item(first).suggestion).toBe("open");
  // Each has an entry of its own in the history, so each can be undone by itself.
  owner(d, second, { outcome: "back" });
  expect([second, third].map((id) => d.item(id).suggestion)).toEqual(["open", "dismissed"]);
});

test("a tick is for what the owner had read then, the advice on it included", async () => {
  const d = new TriageDesk(at);
  const [hum, pop, hiss] = [
    d.bug("Hum", "At 50 Hz"),
    d.bug("Pop"),
    d.bug("Hiss", "", { agent: "Scout" }),
  ];
  d.decide(pop, { outcome: "park", note: "Later" }, -40, "Scout");
  d.decide(hiss, { outcome: "park", note: "Later" }, -40, "Scout");
  const ticks = ticked(entriesOf(d));
  const how = () => [hum, pop, hiss].map((id) => tickOf(ticks, entry(d, id)));
  expect(how()).toEqual(["on", "on", "on"]);
  expect(tickOf(new Map(), entry(d, hum))).toBeUndefined();
  // A second paragraph doesn't show in the list, and neither does which agent spoke last.
  d.retell(hum, "At 50 Hz\n\nNever accept this without the new supply.");
  d.decide(pop, { outcome: "drop", note: "It is the lamp" }, 1, "Rival");
  expect(how()).toEqual(["changed", "changed", "on"]);
  // Hub learns of it only as it sends, and leaves alone whatever changed.
  const { sends } = writer(d);
  const send = async (what: "advised" | "drop") =>
    (
      await answerMany(
        () => sends,
        entriesOf(d),
        ticks,
        what,
        () => {},
      )
    ).text;
  expect(await send("advised")).toBe(
    `You applied the suggestions for 1 of 2. ${nameOf(d.p, pop)} has changed since you looked, so it's still waiting for you.`,
  );
  owner(d, hiss, { outcome: "back" });
  const why = "has changed since you looked, so it's still waiting for you.";
  expect(await send("drop")).toBe(
    `None of them were saved. ${[hum, pop, hiss].map((id) => `${nameOf(d.p, id)} ${why}`).join(" ")}`,
  );
  expect([hum, pop, hiss].map((id) => d.item(id).suggestion)).toEqual(["open", "open", "open"]);
  // Ticked again it is for what it says now, and taken off it is for nothing.
  const again = tickRows(ticks, [entry(d, hum)], true);
  expect(tickOf(again, entry(d, hum))).toBe("on");
  expect(tickOf(tickRows(again, [entry(d, hum)], false), entry(d, hum))).toBeUndefined();
});

test("a reason goes with the answer to its own entry, also with several at once", async () => {
  const d = new TriageDesk(at);
  const [hum, pop, hiss] = [
    d.bug("Hum", "At 50 Hz"),
    d.bug("Pop"),
    d.bug("Hiss", "", { agent: "Scout" }),
  ];
  const ticks = ticked(entriesOf(d));
  const kept = new TriageDrafts();
  const row = (id: string) => triageId(d.p, id);
  const typed = (id: string, text: string) =>
    kept.note(row(id), { text, read: readOfEntry(d.p, id, true) });
  typed(hum, "  Not ours\n");
  typed(pop, "Heard it too");
  typed(hiss, "   ");
  // One changed since, so its answer is refused, and the reason stays with it.
  d.retell(pop, "With a flash");
  const { sends } = writer(d);
  const { text } = await answerMany(
    () => sends,
    entriesOf(d),
    ticks,
    "drop",
    (one, sent) => {
      if (sent.ok) kept.done(one.id);
    },
    kept.notes,
  );
  expect(text).toBe(
    `You marked 2 of 3 as won't do. ${nameOf(d.p, pop)} has changed since you looked, so it's still waiting for you.`,
  );
  expect([hum, pop, hiss].map((id) => trailOf(d.p, id)?.answer?.note)).toEqual([
    "Not ours",
    undefined,
    undefined,
  ]);
  expect([...kept.notes.keys()]).toEqual([row(pop)]);
  // What it was typed for isn't what the entry says now. Typed again it is, and a page hears so.
  let told = 0;
  kept.listen(() => told++);
  const before = () => notedBefore(kept.notes.get(row(pop)), entry(d, pop));
  expect(before()).toBe(true);
  typed(pop, "Heard it twice");
  typed(pop, "Heard it three times");
  expect([before(), told]).toEqual([false, 1]);
  kept.note(row(pop), undefined);
  expect([before(), kept.notes.size]).toEqual([false, 0]);
});

test("notes and ticks outlive the page they were made on, and go with a saved answer", () => {
  const d = new TriageDesk(at);
  const [hum, pop] = [entry(d, d.bug("Hum")), entry(d, d.bug("Pop"))];
  const kept = new TriageDrafts();
  let told = 0;
  const leave = kept.listen(() => told++);
  kept.note(hum.id, { text: "Not ours", read: "" });
  kept.note(pop.id, { text: "Later", read: "" });
  kept.tick([hum, pop], true);
  kept.run({ done: 0, of: 2 });
  kept.tick([pop], false);
  expect([told, [...kept.state().ticks.keys()], kept.state().running]).toEqual([
    3,
    [hum.id],
    { done: 0, of: 2 },
  ]);
  kept.onWay([hum.id, pop.id], true);
  expect([told, kept.watched]).toEqual([4, true]);
  leave();
  // Nobody watches now, as on another page, and all of it goes on.
  expect(kept.watched).toBe(false);
  kept.done(hum.id);
  kept.onWay([hum.id], false);
  kept.run({ done: 1, of: 2 });
  kept.say("1 of 2 dropped.");
  expect(told).toBe(4);
  // What was typed for another stays.
  expect([...kept.notes.keys()]).toEqual([pop.id]);
  expect(kept.state()).toEqual({
    ticks: new Map(),
    under: new Set([pop.id]),
    running: { done: 1, of: 2 },
    line: "1 of 2 dropped.",
  });
  kept.run(undefined);
  expect(kept.state().line).toBe("1 of 2 dropped.");
  kept.say(undefined);
  expect(kept.state()).toEqual({ ticks: new Map(), under: new Set([pop.id]) });
});

test("taking an answer back takes back that one, and no newer one", async () => {
  const d = new TriageDesk(at);
  d.delegate();
  const [hum, pop, hiss] = [d.bug("Hum"), d.bug("Pop"), d.bug("Hiss")];
  const h = nameOf(d.p, hum);
  const { sends } = writer(d);
  const undo = (id: string, answer: number | undefined) => backEntry(sends, d.p, id, answer);
  const dropped = await page(d, hum)({ outcome: "drop" });
  expect(dropped.ok && dropped.event).toBe(d.p.revision);
  const said = trailOf(d.p, hum)?.answer?.revision;
  expect(await undo(hum, said)).toMatchObject({
    ok: true,
    text: `You moved ${h} back to New. It's waiting for you again.`,
  });
  // Back there already, as after a second press.
  expect(await undo(hum, said)).toMatchObject({ ok: true });
  // An agent dropped it and the owner reads that. By the time they undo it, it is accepted.
  d.decide(pop, { outcome: "drop", note: "I can't hear it" }, -4);
  sends.see(d.p);
  const [row] = decidedRows([d.p], at);
  owner(d, pop, { outcome: "back" }, -4);
  owner(d, pop, { outcome: "accept" }, -3);
  const accepted = d.p;
  const p = nameOf(d.p, pop);
  expect(await undo(pop, row?.answer)).toMatchObject({
    ok: false,
    text: `There's a newer decision on ${p}, so Hub didn't undo this one.`,
  });
  expect(d.p).toBe(accepted);
  // The same for work that was put away, brought back and put away again.
  d.decide(hiss, { outcome: "accept", note: "Loud" }, -4);
  d.act({ type: "dismiss", id: hiss }, -3, "Coordinator");
  sends.see(d.p);
  const [away] = decidedRows([d.p], at);
  expect(away?.undo).toBe("restore");
  d.act({ type: "accept", id: hiss }, -2);
  d.act({ type: "dismiss", id: hiss }, -1);
  expect(await restoreEntry(sends, hiss, away?.answer)).toMatchObject({
    ok: false,
    text: `${nameOf(d.p, hiss)} has been dropped again, so Hub didn't restore it.`,
  });
  expect(d.item(hiss).suggestion).toBe("dismissed");
  // Many are told together, and only a few of those that stay.
  const stays = [1, 2, 3, 4].map((n) => `SY-${n} stays.`);
  const waits = { one: "is waiting for you again", many: "are waiting for you again" };
  expect(undoneWords([waits, waits, waits], 3, [])).toBe(
    "Undone. All 3 are waiting for you again.",
  );
  expect(undoneWords([waits], 2, ["SY-1 stays."])).toBe(
    "Undone. 1 of 2 is waiting for you again. SY-1 stays.",
  );
  expect(undoneWords([waits, { ...waits, many: "are back in To do" }], 2, [])).toBe(
    "Undone. Both are back to how they were.",
  );
  expect(undoneWords([], 2, ["SY-1 stays.", "SY-2 stays."])).toBe(
    "Neither of them could be undone. SY-1 stays. SY-2 stays.",
  );
  expect(undoneWords([waits, waits], 6, stays)).toBe(
    "Undone. 2 of 6 are waiting for you again. SY-1 stays. SY-2 stays. SY-3 stays. And 1 more couldn't be undone.",
  );
});

test("Do what's suggested never accepts, and leaves what nobody advised on", async () => {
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
  // What was left to the owner is theirs, so it comes before what a coordinator sorts (B129).
  expect(picked("park")).toEqual(["Tick", "Hum", "Pop", "Hiss", "Buzz"]);
  const waits = d.issue("Record it", { dependencies: [hiss] });
  const { sends } = writer(d);
  const { text } = await answerMany(
    () => sends,
    entriesOf(d),
    ticked(entriesOf(d)),
    "advised",
    () => {},
  );
  const [h, w, p, s] = [hum, waits, power, hiss].map((id) => nameOf(d.p, id));
  expect(text).toBe(
    `You applied the suggestions for both. ${h} was linked to SY-R1, but ${p} isn't linked to it. ${w} is blocked by ${s} and can't continue now.`,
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
    `${first} and 1 more need something you selected, so nobody can work on them until you plan that.`,
  ]);
  expect(stuckByMany([one] as EntryRow[])).toEqual([
    `${first} needs something you selected, so nobody can work on it until you plan that.`,
  ]);
  const { sends } = writer(d);
  const { text } = await answerMany(
    () => sends,
    entriesOf(d),
    ticked(entriesOf(d)),
    "park",
    () => {},
  );
  expect(text).toMatch(/^You kept all 5 for later\. /);
  expect(text.match(/can't continue now/g)).toHaveLength(3);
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
    `${nameOf(p, id)} needs something you selected, so nobody can work on it until you plan that.`;
  expect(stuckByMany(all).sort()).toEqual([told(d.p, coil), told(d.other.p, tune)].sort());
});

test("a requirement made from a report settles it, and its form goes by that report", () => {
  const d = new TriageDesk(at);
  const id = d.idea("Play without a hum", "Quiet in any room.\n\n- At night\n- With the lamp on");
  const key = nameOf(d.p, id);
  expect(entryBecomes(d.p, id)).toBe(`${key} becomes this requirement when you save it.`);
  // One that is parked can still become one.
  owner(d, id, { outcome: "park" });
  expect(entryBecomes(d.p, id)).toBe(`${key} becomes this requirement when you save it.`);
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
    `This comes from ${key}, which has already been decided. Saving this won't change it.`,
  );
});

test("a requirement isn't made from a report that changed while its form was open", async () => {
  const d = new TriageDesk(at);
  const id = d.idea("Play without a hum", "Quiet in any room.");
  const form = () => ({ entry: d.item(id) });
  const opened = { ...fresh(d, id), read: readOfEntry(d.p, id) };
  const save = async (sends: Sends, kept: Kept) => {
    const what = { draft: kept.draft, from: { type: "item" as const, id } };
    return sends.send(
      (p) => formWrite(p, what),
      (p) => stillMeant(p, form(), kept, undefined),
    );
  };
  const { sends } = writer(d);
  // Other work changes nothing about it.
  d.issue("Paint the case");
  expect(entryMoved(d.p, form(), opened)).toBe(false);
  d.retell(id, "Quiet in any room. Leave out the lamp.");
  expect(entryMoved(d.p, form(), opened)).toBe(true);
  const before = d.p;
  expect(await save(sends, opened)).toMatchObject({ ok: false });
  expect(d.p).toBe(before);
  // Once they have read it, what they typed goes out.
  const read = { ...opened, read: readOfEntry(d.p, id) };
  expect(await save(sends, read)).toMatchObject({ ok: true });
  expect(d.item(id)).toMatchObject({ into: { type: "requirement" } });
  // Nor from one someone answered, or merged something into. A new one from nothing has no such thing.
  expect(entryMoved(d.p, form(), read)).toBe(true);
  expect(entryMoved(d.p, {}, { read: "x" })).toBe(false);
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
    `${c} also covers ${m}, “It buzzes”, which you reported.`,
    `${p} also covers ${b}, “Hum”, which Builder reported.`,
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
  const last = () => said(d.p, name);
  expect(away()).toBe("New");
  expect(awayWords(d.item(power))).toBeUndefined();
  const p = name(power);
  const does = (call: TriageCall, agent = "Scout") => {
    d.decide(id, call, -5, agent);
    return [last(), away()];
  };
  expect(does({ outcome: "drop", note: "Lamp" })).toEqual(["Scout suggests not doing this", "New"]);
  expect(does({ leave: true, outcome: "drop", note: "Lamp" })).toEqual([
    "Scout left this to you and suggests not doing it",
    "New",
  ]);
  expect(does({ outcome: "merge", into: power }, "")).toEqual([
    `You merged this into ${p}`,
    "Merged",
  ]);
  expect(does({ outcome: "back" }, "")).toEqual(["You moved this back to New", "New"]);
  expect(does({ outcome: "park" }, "")).toEqual(["You kept this for later", "Kept for later"]);
  expect(does({ outcome: "back" }, "")[1]).toBe("New");
  expect(does({ outcome: "drop" }, "")).toEqual(["You marked this as won't do", "Won't do"]);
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
    `If you move this to New, nobody can work on ${c}, which is under it, until you plan this again or move ${c} somewhere else.`,
  );
  expect((await page(d, hum)({ outcome: "back" })).text).toBe(
    `You moved ${h} back to New. It's waiting for you again. ${c} is under ${h}. Nobody can work on it until you plan ${h} or move it somewhere else.`,
  );
  // It waits now, so the pane says it.
  expect(backLeaves(d.p, d.item(hum))).toBeUndefined();
  expect(heldWords(d.p, d.item(coil))).toBe(
    `${h}, which this is under, isn't planned yet. No agent can work on this until you plan ${h} or move this somewhere else.`,
  );
  owner(d, hum, { outcome: "park" });
  expect(heldWords(d.p, d.item(coil))).toMatch(
    /, which this is under, is kept for later\. .* until you plan SY-\d+ /,
  );
  owner(d, hum, { outcome: "drop" });
  expect(heldWords(d.p, d.item(coil))).toMatch(
    /, which this is under, won't be done\. .* until you restore SY-\d+ /,
  );
  owner(d, hum, { outcome: "back" });
  owner(d, hum, { outcome: "accept" });
  expect(heldWords(d.p, d.item(coil))).toBeUndefined();
  d.issue("Print the label", { parent: hum });
  // It was kept for later in between, so its button says that it becomes an idea, and so does this.
  expect(backWords(d.p, d.item(hum))).toBe("Restore as idea");
  expect(backLeaves(d.p, d.item(hum))).toBe(
    `If you make this an idea again, nobody can work on ${c} and 1 more, which are under it, until you plan this again or move them somewhere else.`,
  );
});

test("putting something back says what waits for it, before and after, and on that work", async () => {
  const d = new TriageDesk(at);
  const [hum, power] = [d.bug("Hum"), d.issue("Quiet the supply")];
  owner(d, hum, { outcome: "accept" }, -40);
  const record = d.issue("Record it", { dependencies: [hum] });
  const [h, r] = [hum, record].map((id) => nameOf(d.p, id));
  const ahead = `If you move this to New, nobody can work on ${r}, which waits for it, until you plan or merge this again, or remove that link.`;
  const after = `You moved ${h} back to New. It's waiting for you again. ${r} waits for ${h}. Nobody can work on it until you plan or merge ${h}, or remove that link.`;
  expect(waitsForWords(d.p, d.item(record))).toEqual([]);
  expect(backLeaves(d.p, d.item(hum))).toBe(ahead);
  expect((await page(d, hum)({ outcome: "back" })).text).toBe(after);
  const way = `Nobody can work on this until you plan ${h} or remove that link.`;
  expect(waitsForWords(d.p, d.item(record))).toEqual([
    `This is blocked by ${h}, which isn't planned yet. ${way}`,
  ]);
  // Merged into work that can be done, it is held up by nothing until that is undone.
  owner(d, hum, { outcome: "merge", into: power });
  expect(waitsForWords(d.p, d.item(record))).toEqual([]);
  expect(backLeaves(d.p, d.item(hum))).toBe(
    ahead.replace("If you move this to New", "If you restore this"),
  );
  expect((await page(d, hum)({ outcome: "back" })).text).toBe(after);
  // What was parked or dropped holds it up already.
  owner(d, hum, { outcome: "park" });
  expect(waitsForWords(d.p, d.item(record))).toEqual([
    `This is blocked by ${h}, which is kept for later. Nobody can work on this until you plan ${h} or remove that link.`,
  ]);
  expect(backLeaves(d.p, d.item(hum))).toBeUndefined();
  owner(d, hum, { outcome: "drop" });
  expect(waitsForWords(d.p, d.item(record))).toEqual([
    `This is blocked by ${h}, which won't be done. Nobody can work on this until you restore ${h} or remove that link.`,
  ]);
  owner(d, hum, { outcome: "back" });
  d.act(
    {
      type: "requirement",
      fields: { title: "No hum", statement: "It's quiet", criteria: [{ text: "Quiet" }] },
      from: { type: "item", id: hum },
    } as WorkInput,
    -3,
  );
  expect(waitsForWords(d.p, d.item(record))).toEqual([
    `This is blocked by ${h}, which is a requirement now. Nobody can work on this until you remove that link.`,
  ]);
  d.change(record, { dependencies: [] });
  expect(waitsForWords(d.p, d.item(record))).toEqual([]);
});

test("an entry says why agents leave it to the owner", () => {
  const d = new TriageDesk(at);
  d.delegate();
  const [hum, pop, own] = [d.bug("Hum"), d.bug("Pop"), d.bug("Tick")];
  const why = (id: string) => waitsWords(d.p, entry(d, id));
  d.ask(hum, "Which supply?", -6);
  expect(why(hum)).toEqual({
    words: "Builder asked you a question about this, so it's up to you now.",
    by: "Builder",
  });
  expect(entry(d, hum).waits).toBe("owner");
  // The advice says that it was left, and by whom, until another agent advises as well.
  d.decide(pop, { leave: true, note: "It is a new feature" }, -9);
  expect(why(pop)).toBeUndefined();
  d.decide(pop, { outcome: "drop", note: "Not worth it" }, -8, "Scout");
  expect(why(pop)).toEqual({ words: "Coordinator left this to you.", by: "Coordinator" });
  // With nobody to decide, it is simply theirs.
  expect(waitsWords(d.p, entry(d, own, alone))).toBeUndefined();
});

test("the finds for Merge ask the rules only until the list is full, and are as before", () => {
  const d = new TriageDesk(at);
  const work = Array.from({ length: 30 }, (_, n) => d.issue(`Supply part ${n}`));
  const done = d.issue("Supply part done", { stage: "Done" });
  const id = d.bug("Hum in the supply");
  const all = mergeFinds(d.p, d.item(id), "supply", at).map((i) => i.id);
  // The newest first, since none of them is nearer.
  expect(all).toEqual(work.slice(-6).reverse());
  expect(all).not.toContain(done);
  // One the rules refuse makes room for the next: work can't go into what is under it.
  const last = work.at(-1) as string;
  d.change(last, { parent: id });
  const next = mergeFinds(d.p, d.item(id), "supply", at).map((i) => i.id);
  expect(next).toHaveLength(6);
  expect(next).not.toContain(last);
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
    [
      "Hum",
      expect.stringContaining(
        `If you move this to New, nobody can work on ${nameOf(d.p, under)}, which is under it`,
      ),
    ],
    ["Pop", undefined],
  ]);
});

test("planned work under what the owner put away says that it is stuck, on both", () => {
  const d = new TriageDesk(at);
  const [power, other] = [d.issue("Quiet the supply"), d.issue("Swap the lamp")];
  const coil = d.issue("Wind the coil", { parent: power });
  const p = nameOf(d.p, power);
  const c = nameOf(d.p, coil);
  expect(putAwayHolds(d.p, d.item(other))).toEqual([]);
  d.act({ type: "dismiss", id: power }, -20);
  expect(putAwayHolds(d.p, d.item(power))).toEqual([
    `${c} is under this. Nobody can work on it until you restore this or move it somewhere else.`,
  ]);
  const held = `${p}, which this is under, won't be done. No agent can work on this until you restore ${p} or move this somewhere else.`;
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
  const [row] = decidedRows([d.p], at);
  expect(await restoreEntry(sends, pop, row?.answer)).toMatchObject({
    ok: true,
    text: `You planned ${k} again. ${p}, which it is under, won't be done. No agent can work on it until you restore ${p} or move it somewhere else.`,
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
    `${l} also covers ${m}, “It buzzes”, which you reported.`,
    `This also covers ${h}, “Hiss”, which Builder reported.`,
    `${l} also covers ${b}, “Hum”, which Builder reported.`,
  ];
  expect(told()).toEqual(all);
  // Accepting an agent's review closes none of them.
  expect(told(bugsLeft(d.p, check()))).toEqual([
    `This also covers ${h}, “Hiss”, which Builder reported.`,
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
    `${l} also covers ${m}, “It buzzes”, which you reported.`,
    `${o} also covers ${b}, “It rattles”, which Builder reported.`,
  ]);
});
