import { expect, test } from "vitest";
import { type Project, project, type WorkResult } from "../packages/contracts";
import type { Item, WorkInput } from "../packages/contracts/work";
import { needsByProject, needsYou } from "../packages/core/now";
import { Sends } from "../packages/core/sends";
import type { TriageCall } from "../packages/core/triage";
import {
  advised,
  alikeRows,
  alsoReported,
  answerEntry,
  awayWords,
  canGoBack,
  changedWords,
  decidedWords,
  type EntryRow,
  entriesWords,
  fromWords,
  gathered,
  mergeFinds,
  nameOf,
  type Places,
  readOfEntry,
  stuckWords,
  triageEntryWords,
  triageId,
  triageRows,
  waitedLong,
  waitedWords,
  waitsWords,
} from "../packages/core/triagePage";
import { TriageDesk } from "./fixtures/triage-desk";

/* What the owner's screens show of triage and how they say it (H37, B64). The rules themselves are
   in triage.test.ts. Synthetic projects in memory only. */
const at = new Date(2026, 11, 22, 12);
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
  expect(stuckWords(d.p, d.item(id))).toBeUndefined();
  const waiting = [1, 2].map((n) => {
    const one = d.issue(`Record ${n}`, { dependencies: [id] });
    return nameOf(d.p, one);
  });
  expect(stuckWords(d.p, d.item(id))).toBe(
    `${waiting[0]} and 1 more wait for this. They can't go on if you park or drop it.`,
  );
  const one = d.bug("Hiss");
  const waits = d.issue("Mix it", { dependencies: [one] });
  expect(stuckWords(d.p, d.item(one))).toBe(
    `${nameOf(d.p, waits)} waits for this. It can't go on if you park or drop it.`,
  );
});

test("everything merged into some work is told with it, by whoever reported it", () => {
  const d = new TriageDesk(at);
  const [power, main] = [d.issue("Quiet the supply"), d.issue("Rebuild the supply")];
  const [bug, mine] = [d.bug("Hum", "At 50 Hz"), d.mine("It buzzes", "When it rains")];
  owner(d, bug, { outcome: "merge", into: power });
  owner(d, mine, { outcome: "merge", into: power });
  const words = (id: string) =>
    alsoReported(d.p, id).map((r) => [r.item.description, r.words, r.mine]);
  const both = [
    ["At 50 Hz", `Also reported as ${nameOf(d.p, bug)} by Builder`, false],
    ["When it rains", `Also reported as ${nameOf(d.p, mine)} by you`, true],
  ];
  expect(words(power)).toEqual(both);
  expect(words(main)).toEqual([]);
  // An entry they were merged into can be merged on, and they go along.
  const twin = d.bug("Hum too");
  owner(d, bug, { outcome: "back" });
  owner(d, bug, { outcome: "merge", into: twin });
  owner(d, twin, { outcome: "merge", into: main });
  expect(words(main).map(([text]) => text)).toEqual(["At 50 Hz", ""]);
});

/** The page's writes, sent to the desk by the rules every write follows. */
function page(d: TriageDesk, id: string) {
  const text = readOfEntry(d.p, id);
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
  const answer = (call: TriageCall, still = (p: Project) => readOfEntry(p, id) === text) =>
    answerEntry(sends, seen, id, call, still);
  return answer;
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
  expect(parked.text).toContain(`${w} waits for it, and can't go on now.`);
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
