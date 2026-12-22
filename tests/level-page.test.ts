import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import { defaults, type Preferences } from "../packages/contracts/preferences";
import { type ReviewLevel, reviewLevels } from "../packages/contracts/work";
import { entryWords } from "../packages/core/checks";
import {
  alwaysYours,
  applying,
  areaChoices,
  areaLine,
  type Chosen,
  changesIn,
  checksLabel,
  chosenIn,
  closedLine,
  itemLine,
  levelMeans,
  levelRefusal,
  lostWords,
  mixedLine,
  movedWords,
  ownSettings,
  rebased,
  sameChosen,
  sameMeans,
  saveDefault,
  saveLevels,
  setIn,
  settable,
  waitingLine,
} from "../packages/core/levelPage";
import { levelNames, levelOf, levelsIn, spotEvery } from "../packages/core/levels";
import { configure } from "../packages/core/preferences";
import { Sends } from "../packages/core/sends";
import { workspace } from "../packages/core/work";
import { asBuilder, asCoordinator, bench, issue, now } from "./fixtures/requirements";
import { RequirementDesk } from "./fixtures/requirements-desk";

/* What the screens say about how much the owner checks, and how a choice is saved (B63). */
const epic = (title: string, more: object = {}) => issue(title, { kind: "Epic", ...more });
type Bench = ReturnType<typeof bench>;
const level = (b: Bench, to: ReviewLevel | null, capability?: string) =>
  b.act({ type: "level", level: to, ...(capability ? { capability } : {}) });
const standard = (level: ReviewLevel) => ({ level });
const none: Chosen = { own: null, areas: {} };
const day = 24 * 60 * 60_000;

test("the button says the level that holds, and how many areas differ from it (B63)", () => {
  const b = bench();
  const [audio, power, case_] = ["Audio", "Power", "Case"].map((title) => b.act(epic(title)));
  const label = (s?: ReviewLevel) => checksLabel(b.state.p, s && standard(s));
  expect(label()).toBe("Your checks: Checkpoints");
  expect(label("delegated")).toBe("Your checks: Delegated");
  level(b, "hands-on");
  expect(label("delegated")).toBe("Your checks: Hands-on");
  level(b, "delegated", audio);
  expect(label()).toBe("Your checks: Hands-on, 1 area differs");
  level(b, "checkpoints", power);
  // One that says the same as the project doesn't differ, though it keeps its own.
  level(b, "hands-on", case_);
  expect(label()).toBe("Your checks: Hands-on, 2 areas differ");
  expect([audio, power, case_].map((id) => areaLine(b.state.p, id ?? ""))).toEqual([
    "Your checks: Delegated",
    "Your checks: Checkpoints",
    "Your checks: Hands-on",
  ]);
  level(b, null, audio);
  expect(areaLine(b.state.p, audio ?? "")).toBeUndefined();
  expect(label()).toBe("Your checks: Hands-on, 1 area differs");
});

test("every area can have a level, and one that is no area any more can only lose its own (B63)", () => {
  const b = bench();
  const [audio, twin, nested, put] = ["Audio", "Audio", "Mixer", "Later"].map((title) =>
    b.act(epic(title)),
  );
  if (!audio || !twin || !nested || !put) throw Error("No areas");
  b.act(issue("Loose work"));
  b.act(epic("Idea"), asBuilder);
  const rows = () => areaChoices(b.state.p, chosenIn(b.state.p)).map((r) => [r.title, r.gone]);
  // Two of a name are told apart by their keys.
  expect(rows()).toEqual([
    ["Audio (PS-1)", undefined],
    ["Audio (PS-2)", undefined],
    ["Mixer", undefined],
    ["Later", undefined],
    ["Idea", undefined],
  ]);
  level(b, "hands-on", nested);
  level(b, "delegated", put);
  b.move(nested, { parent: audio });
  b.act({ type: "dismiss", id: put });
  expect(rows()).toEqual([
    ["Audio (PS-1)", undefined],
    ["Audio (PS-2)", undefined],
    ["Mixer", true],
    ["Later", true],
    ["Idea", undefined],
  ]);
  level(b, null, nested);
  level(b, null, put);
  expect(rows().map(([title]) => title)).toEqual(["Audio (PS-1)", "Audio (PS-2)", "Idea"]);
});

test("a choice for what is no area any more is told, and never sent (B63)", () => {
  const b = bench();
  const [audio, power] = ["Audio", "Power"].map((title) => b.act(epic(title)));
  if (!audio || !power) throw Error("No areas");
  const next: Chosen = { own: null, areas: { [audio]: "hands-on", [power]: "delegated" } };
  const was = chosenIn(b.state.p);
  expect(settable(b.state.p, was, next)).toEqual(next);
  expect(lostWords(b.state.p, was, next)).toBeUndefined();
  b.act({ type: "dismiss", id: audio });
  expect(settable(b.state.p, was, next)).toEqual({ own: null, areas: { [power]: "delegated" } });
  expect(lostWords(b.state.p, was, next)).toBe(
    "Audio isn't an area of this project any more, so it can't have its own setting.",
  );
});

test("the line about waiting work says who may close it, with its real number (B63)", () => {
  const b = bench();
  const audio = b.act(epic("Audio"));
  const line = (next: Chosen, s?: ReviewLevel) =>
    waitingLine(b.state.p, next, s && standard(s), now);
  const project = (own: ReviewLevel): Chosen => ({ own, areas: {} });
  // Nothing waits, so there is nothing to say.
  expect(line(project("delegated"))).toBeUndefined();
  const one = b.act(issue("Tune the filter", { parent: audio }));
  b.deliver(one);
  expect(line(project("delegated"))).toBe(
    "The piece waiting for you stays with you, but another agent may close it first.",
  );
  expect(line(project("hands-on"))).toBe(
    "The piece waiting for you stays with you, and no agent can close it.",
  );
  // The same level again changes nothing for it.
  expect(line(project("checkpoints"))).toBeUndefined();
  expect(line(project("hands-on"), "hands-on")).toBeUndefined();
  expect(line(project("checkpoints"), "hands-on")).toBe(
    "The piece waiting for you stays with you, but another agent may close it first if it's small.",
  );
  const others = ["Fit the jack", "Paint the case"].map((title) => b.act(issue(title)));
  for (const id of others) b.deliver(id);
  expect(line(project("delegated"))).toBe(
    "The 3 pieces waiting for you stay with you, but another agent may close them first.",
  );
  expect(line(project("hands-on"))).toBe(
    "The 3 pieces waiting for you stay with you, and no agent can close them.",
  );
  expect(line(project("checkpoints"), "hands-on")).toBe(
    "The 3 pieces waiting for you stay with you, but another agent may close small ones first.",
  );
  // An area alone: what is in it.
  expect(line({ own: "hands-on", areas: { [audio]: "delegated" } })).toBe(
    "The 3 pieces waiting for you stay with you, but another agent may close 1 of them first.",
  );
  expect(line({ own: "checkpoints", areas: { [audio]: "delegated" } })).toBe(
    "The 3 pieces waiting for you stay with you, but another agent may close some of them first.",
  );
  // What only the owner may close at any level is not counted among those.
  b.act({ type: "ownerCheck", id: one, on: true });
  expect(line(project("delegated"))).toBe(
    "The 3 pieces waiting for you stay with you, but another agent may close 2 of them first.",
  );
  const need = b.need("Keep time");
  b.cite(others[0] ?? "", [need]);
  b.act({ type: "ownerCheck", id: others[1] ?? "", on: true });
  expect(line(project("delegated"))).toBe(
    "The 3 pieces waiting for you stay with you, and no agent can close them.",
  );
});

test("work that waits for another agent or is on hold isn't counted as waiting for the owner (B63)", () => {
  const b = bench();
  const ids = ["Tune", "Fit", "Paint"].map((title) => b.act(issue(title)));
  const [tune = "", fit = "", paint = ""] = ids;
  b.move(fit, { reviewer: { kind: "Agent", name: "Coordinator" } });
  for (const id of ids) b.deliver(id);
  b.act({ type: "hold", id: paint, reason: "Waiting for parts" });
  expect(tune).toBeTruthy();
  expect(waitingLine(b.state.p, { own: "delegated", areas: {} }, undefined, now)).toBe(
    "The piece waiting for you stays with you, but another agent may close it first.",
  );
});

test("trying a choice out leaves what Hub knows of the project as it was (B63)", () => {
  const b = bench();
  const audio = b.act(epic("Audio"));
  const work = b.act(issue("Tune", { parent: audio }));
  b.deliver(work);
  const before = b.state.p;
  waitingLine(before, { own: "hands-on", areas: { [audio]: "delegated" } }, undefined, now);
  // The same project read again has a new object, and is known by its ID and history.
  for (const p of [before, structuredClone(before)]) {
    expect(levelsIn(p)).toEqual({ own: undefined, areas: new Map() });
    const item = workspace(p).items.get(work);
    if (!item) throw Error("No work");
    expect(levelOf(p, item, workspace(p).items, undefined).level).toBe("checkpoints");
  }
});

test("the line about the last 30 days counts pieces once, and what the owner did about them (B63)", () => {
  const b = bench();
  const line = (at = now.getTime()) => closedLine(b.state.p, at);
  const closed = (title: string) => {
    const id = b.act(issue(title));
    b.deliver(id);
    b.act({ type: "close", id, note: "Tests pass" }, asCoordinator);
    return id;
  };
  expect(line()).toBeUndefined();
  // What the owner closed is no news to them.
  const own = b.act(issue("Checked"));
  b.deliver(own);
  b.act({ type: "close", id: own });
  expect(line()).toBeUndefined();
  const first = closed("Tune");
  expect(line()).toBe("In the last 30 days agents closed 1 piece without your check.");
  b.move(first, { stage: "Doing" });
  expect(line()).toBe(
    "In the last 30 days agents closed 1 piece without your check. You looked at it and sent it back.",
  );
  // Closed again, it is still one piece.
  b.deliver(first);
  b.act({ type: "close", id: first, note: "Tests pass" }, asCoordinator);
  closed("Fit");
  expect(line()).toBe(
    "In the last 30 days agents closed 2 pieces without your check. You looked at 1 and sent it back.",
  );
  // A spot check the owner passed is one they looked at.
  level(b, "delegated");
  b.state.pick = true;
  const picked = closed("Paint");
  const spot = [...b.state.p.history].reverse().find((e) => e.work && "raise" in e.work)?.work;
  const request = spot && "raise" in spot ? spot.raise?.id : undefined;
  if (!request) throw Error("Not picked");
  b.act({ type: "close", id: picked, request });
  expect(line()).toBe(
    "In the last 30 days agents closed 3 pieces without your check. You looked at 2 and sent 1 back.",
  );
  expect(line(now.getTime() + 29 * day)).toContain("3 pieces");
  expect(line(now.getTime() + 31 * day)).toBeUndefined();
});

test("one line says that closes outside the Delegated part are picked too, only where it holds (B63)", () => {
  const says = (own: ReviewLevel | null, areas: Chosen["areas"], s?: ReviewLevel) =>
    !!mixedLine({ own, areas }, s && standard(s));
  expect(says(null, {})).toBe(false);
  expect(says("delegated", {})).toBe(false);
  expect(says("delegated", { a: "hands-on" })).toBe(false);
  expect(says("delegated", { a: "checkpoints" })).toBe(true);
  expect(says(null, { a: "delegated" })).toBe(true);
  expect(says(null, { a: "delegated" }, "hands-on")).toBe(false);
  expect(says(null, { a: "delegated", b: "checkpoints" }, "hands-on")).toBe(true);
  expect(says(null, { a: "checkpoints" }, "delegated")).toBe(true);
});

test("the item's line says who may close it, as the rules have it (B63)", () => {
  const b = bench();
  const audio = b.act(epic("Audio"));
  const id = b.act(issue("Tune the filter", { parent: audio }));
  const line = (which = id, s?: ReviewLevel) => {
    const { items } = workspace(b.state.p);
    const item = items.get(which);
    return item && itemLine(b.state.p, item, items, s && standard(s));
  };
  expect(line()).toBe("Another agent may close this if it's small.");
  expect(line(id, "delegated")).toBe("Another agent may close this.");
  expect(line(id, "hands-on")).toBe("Only you can finish work here.");
  level(b, "hands-on", audio);
  expect(line(id, "delegated")).toBe("Only you can finish work here.");
  level(b, "delegated", audio);
  // The reasons that hold at every level come first.
  const need = b.need("Keep time");
  b.cite(id, [need]);
  expect(line()).toBe("Only you can finish this, since it may be the last piece of PS-R1.");
  b.act({ type: "cite", id, remove: [need] });
  expect(line()).toBe("Another agent may close this.");
  b.act({ type: "claim", id, worker: { kind: "Agent", name: "Builder" } }, asBuilder);
  const review = { type: "review", id, note: "Ready", concerns: ["failed-tests"], release: true };
  b.act(review as never, asBuilder);
  expect(line()).toBe("Only you can finish this, since an agent reported a problem with it.");
  // Its own tick says it already, and none of this is about an area, an idea or finished work.
  b.act({ type: "ownerCheck", id, on: true });
  expect(line()).toBeUndefined();
  expect(line(audio)).toBeUndefined();
  const idea = b.act(issue("Maybe", {}, { suggest: true }), asBuilder);
  expect(line(idea)).toBeUndefined();
  b.act({ type: "close", id });
  expect(line()).toBeUndefined();
});

test("what the item's line promises is what happens when another agent closes it (B63)", () => {
  for (const s of reviewLevels) {
    const b = bench();
    b.state.standard = standard(s);
    const plain = b.act(issue("Tune the filter"));
    const last = b.act(issue("Fit the jack"));
    const need = b.need("Keep time");
    b.cite(last, [need]);
    for (const id of [plain, last]) {
      b.deliver(id);
      const { items } = workspace(b.state.p);
      const item = items.get(id);
      const line = item && itemLine(b.state.p, item, items, b.state.standard);
      const close = () => b.act({ type: "close", id, note: "Tests pass" }, asCoordinator);
      if (line?.startsWith("Another agent may")) expect(close).not.toThrow();
      else {
        expect(line).toMatch(/^Only you can finish/);
        expect(close).toThrow();
      }
    }
  }
});

test("a bug a check found says that its fix closes it, unless only the owner may (B63)", () => {
  const b = bench();
  const id = b.act(issue("Tune the filter"));
  b.deliver(id);
  const request = [...b.state.p.history].reverse().find((e) => e.work && "raise" in e.work)?.work;
  const verify = request && "raise" in request ? request.raise?.id : undefined;
  if (!verify) throw Error("No check");
  const bug = crypto.randomUUID();
  b.act({
    type: "return",
    id,
    request: verify,
    note: "It drifts",
    bug: { id: bug, title: "Drift" },
  });
  const line = (s: ReviewLevel) => {
    const { items } = workspace(b.state.p);
    const item = items.get(bug);
    return item && itemLine(b.state.p, item, items, standard(s));
  };
  for (const s of reviewLevels) expect(line(s)).toBe("This closes once an agent says it's fixed.");
  // Once the owner has finished that work no check would show the fix, so in Hands-on it comes to them.
  b.move(id, { stage: "Done" });
  expect(line("hands-on")).toBe("Only you can finish work here.");
  expect(line("checkpoints")).toBe("This closes once an agent says it's fixed.");
});

test("history says in words how much the owner set, and a cleared level is never null (B63)", () => {
  const b = bench();
  const audio = b.act(epic("Audio"));
  const words = () => {
    const work = b.state.p.history.at(-1)?.work;
    if (work?.type !== "level") throw Error("No level");
    return entryWords(work, workspace(b.state.p).items);
  };
  level(b, "delegated");
  expect(words()).toBe("You set how much you check: Delegated");
  level(b, "hands-on", audio);
  expect(words()).toBe("You set how much you check: Hands-on for Audio");
  level(b, null, audio);
  expect(words()).toBe("You set how much you check: Audio no longer has its own setting");
  level(b, null);
  expect(words()).toBe("You set how much you check: same as your other projects");
  // Where nobody has the titles at hand, it still says nothing wrong.
  level(b, "hands-on", audio);
  const work = b.state.p.history.at(-1)?.work;
  expect(work && entryWords(work)).toBe("You set how much you check: Hands-on for an area");
});

test("the words promise only what is built (B63)", () => {
  const said = [
    ...Object.values(levelMeans),
    alwaysYours,
    ...reviewLevels.map((l) => sameMeans(standard(l))),
  ];
  // Plans come with step 7, and an agent named to check with step 8.
  for (const text of said) expect(text).not.toMatch(/\bplans?\b|which agent/i);
  expect(spotEvery).toBe(5);
  expect(levelMeans.delegated).toContain("about one in five");
  expect(levelMeans.delegated).toContain("With only one agent this saves you little");
  expect(sameMeans(undefined)).toBe("That is Checkpoints now.");
  expect(sameMeans(standard("hands-on"))).toBe("That is Hands-on now.");
});

test("settings list the projects with their own, in words (B63)", () => {
  const plain = bench();
  const own = bench();
  own.state.p = { ...own.state.p, title: "Radio" };
  level(own, "hands-on");
  const mixed = bench();
  const areas = ["Audio", "Power", "Case", "Knobs", "Lights"].map((title) =>
    mixed.act(epic(title)),
  );
  level(mixed, "delegated", areas[0]);
  const list = () => ownSettings([plain.state.p, own.state.p, mixed.state.p]).map((r) => r.text);
  expect(list()).toEqual(["Hands-on", "Delegated for Audio"]);
  level(mixed, "checkpoints");
  level(mixed, "delegated", areas[1]);
  level(mixed, "hands-on", areas[2]);
  expect(list()[1]).toBe("Checkpoints, Hands-on for Case, Delegated for Audio and Power");
  for (const id of areas.slice(3)) level(mixed, "delegated", id);
  expect(list()[1]).toBe("Checkpoints, Hands-on for Case, Delegated for 4 areas");
});

/** Every step of a save, with the level that holds in each place, against before and after. */
function steps(was: Chosen, next: Chosen, s: ReviewLevel, places: (string | undefined)[][]) {
  const loose = (c: Chosen, place: (string | undefined)[]) => {
    const own = place.flatMap((area) => (area && c.areas[area]) || [])[0];
    return reviewLevels.indexOf(own ?? applying(c, standard(s)));
  };
  let at = was;
  for (const change of changesIn(was, next, standard(s))) {
    at = setIn(at, change.area, change.level);
    for (const place of places)
      if (loose(at, place) > Math.max(loose(was, place), loose(next, place)))
        throw Error(JSON.stringify({ s, was, next, at }));
  }
  if (!sameChosen(at, next)) throw Error(JSON.stringify({ was, next, at }));
}
test("no step of a save leaves work where the owner checks less than before and after it (B63)", () => {
  const b = bench();
  const [audio, power] = ["Audio", "Power"].map((title) => b.act(epic(title)));
  if (!audio || !power) throw Error("No areas");
  const options = [null, ...reviewLevels];
  const states: Chosen[] = options.flatMap((own) =>
    options.flatMap((a) =>
      options.map((p) => setIn(setIn({ own, areas: {} }, audio, a), power, p)),
    ),
  );
  for (const s of reviewLevels)
    for (const was of states)
      for (const next of states) {
        steps(was, next, s, [[], [audio], [power]]);
        // One moved under the other is no area any more, and can only lose its own.
        if (!next.areas[power] || next.areas[power] === was.areas[power])
          steps(was, next, s, [[], [audio], [power, audio]]);
      }
});

/** A page that saves levels, with a store that answers by the rules every write follows. */
function page() {
  const d = new RequirementDesk(now);
  const epics = ["Audio", "Power", "Case"].map((title) => d.issue(title, { kind: "Epic" }));
  const [audio = "", power = "", box = ""] = epics;
  const sends = new Sends(d.p, {
    submit: async (p, action, requestId) =>
      d.work({ projectId: p.id, requestId, expectedRevision: p.revision, action }),
    read: async () => {
      if (d.unread) throw Error("Nothing answers");
      return d.p;
    },
    show: () => {},
    words: levelRefusal,
  });
  const save = (was: Chosen, next: Chosen, p: Project = d.p) =>
    saveLevels(p, was, next, undefined, (writing, still) => sends.send(writing, still));
  return { d, audio, power, box, sends, save };
}

test("a save writes the project and each area that changed, and nothing else (B63)", async () => {
  const { d, audio, power, save } = page();
  const next: Chosen = { own: "delegated", areas: { [audio]: "hands-on" } };
  expect(await save(none, next)).toEqual({ ok: true, base: next });
  // The stricter one first: nothing is Delegated for a moment that won't stay so.
  expect(d.sent).toEqual([
    { type: "level", level: "hands-on", capability: audio },
    { type: "level", level: "delegated" },
  ]);
  const then: Chosen = { own: null, areas: { [power]: "checkpoints" } };
  expect(await save(next, then)).toEqual({ ok: true, base: then });
  expect(chosenIn(d.p)).toEqual(then);
  expect(d.sent).toHaveLength(5);
  // Nothing chosen, nothing written.
  expect(await save(then, then)).toEqual({ ok: true, base: then });
  expect(d.sent).toHaveLength(5);
});

test("a save that never arrives or whose answer is lost says so and can be tried again (B63)", async () => {
  const { d, audio, save } = page();
  const next: Chosen = { own: "hands-on", areas: { [audio]: "delegated" } };
  // Lost once: it is asked again under the same ID, and was saved.
  d.lost = 1;
  expect(await save(none, next)).toEqual({ ok: true, base: next });
  expect(chosenIn(d.p)).toEqual(next);
  // Down for good: nobody knows.
  d.down = 2;
  d.unread = true;
  const back: Chosen = { own: null, areas: { [audio]: "delegated" } };
  expect(await save(next, back)).toEqual({
    ok: false,
    base: next,
    text: "Hub couldn't confirm that this was saved. Try again.",
  });
  d.unread = false;
  expect(await save(next, back)).toEqual({ ok: true, base: back });
  expect(chosenIn(d.p)).toEqual(back);
});

test("when one of several writes fails, it says what was saved and only the rest is sent again (B63)", async () => {
  const { d, audio, power, box, save } = page();
  const next: Chosen = {
    own: "hands-on",
    areas: { [audio]: "delegated", [power]: "checkpoints", [box]: "delegated" },
  };
  const work = d.work.bind(d);
  let writes = 0;
  // The third write never gets there, asked twice.
  d.work = (input) => {
    writes++;
    return writes === 3 || writes === 4 ? { ok: false, reason: "storage" } : work(input);
  };
  const first = await save(none, next);
  expect(first).toEqual({
    ok: false,
    base: { own: "hands-on", areas: { [audio]: "delegated" } },
    partly: true,
    text: "Saved for the project and Audio. Hub couldn't confirm it for Power, and it isn't saved for Case yet. Try again.",
  });
  expect(await save(first.base, next)).toEqual({ ok: true, base: next });
  expect(chosenIn(d.p)).toEqual(next);
  expect(d.sent).toHaveLength(4);
});

test("a project that moved on elsewhere takes the save, unless its levels changed there (B63)", async () => {
  const { d, audio, power, save } = page();
  const next: Chosen = { own: null, areas: { [audio]: "delegated", [power]: "hands-on" } };
  // An agent's write in between means nothing for the levels.
  d.issue("Tune the filter");
  expect(await save(none, next)).toEqual({ ok: true, base: next });
  // Another window set the project to Hands-on: it isn't overwritten unseen.
  d.act({ type: "level", level: "hands-on" }, 1);
  const own: Chosen = { ...next, own: "delegated" };
  const refused = await save(next, own);
  expect(refused).toEqual({
    ok: false,
    base: next,
    text: "Nothing was saved. The project changed just now. Try again.",
  });
  expect(chosenIn(d.p).own).toBe("hands-on");
  // Set to what the owner chose, before this page saw it: nothing is left to do.
  const there: Chosen = { ...next, own: "hands-on" };
  d.act({ type: "level", level: "checkpoints" }, 2);
  const written = d.sent.length;
  expect(await save(there, { ...next, own: "checkpoints" })).toMatchObject({ ok: true });
  expect(d.sent.slice(written + 1)).toEqual([]);
});

test("an area that is gone when its turn comes is named, and the rest is told truthfully (B63)", async () => {
  const { d, audio, power, save } = page();
  const next: Chosen = { own: "hands-on", areas: { [audio]: "delegated", [power]: "delegated" } };
  const seen = d.p;
  d.act({ type: "dismiss", id: audio }, 1);
  expect(await save(none, next, seen)).toEqual({
    ok: false,
    base: { own: "hands-on", areas: {} },
    partly: true,
    text: "Saved for the project, but not for Audio and Power. Audio isn't an area of this project any more. Try again.",
  });
});

test("levels that changed while the dialog was open are named, and the owner's own choices stay (B63)", () => {
  const b = bench();
  const [audio, power] = ["Audio", "Power"].map((title) => b.act(epic(title)));
  if (!audio || !power) throw Error("No areas");
  const was: Chosen = { own: null, areas: { [power]: "delegated" } };
  const now: Chosen = { own: "hands-on", areas: { [audio]: "checkpoints" } };
  expect(movedWords(b.state.p, was, now)).toBe(
    "How much you check here changed while you had this open. The project is Hands-on now, Power no longer has its own setting and Audio is Checkpoints now.",
  );
  expect(movedWords(b.state.p, { own: "hands-on", areas: {} }, none)).toBe(
    "How much you check here changed while you had this open. The project is the same as your other projects now.",
  );
  // The owner had chosen something for Audio. The rest takes what is there now.
  const mine: Chosen = { own: null, areas: { [power]: "delegated", [audio]: "hands-on" } };
  expect(rebased(was, mine, now)).toEqual({ own: "hands-on", areas: { [audio]: "hands-on" } });
  expect(rebased(was, was, now)).toEqual(now);
});

/** The stored definitions, which answer as the desktop does: saved, or an error that says nothing. */
function store() {
  const state = { stored: defaults(), down: 0, lost: 0, unread: false };
  const desk = {
    read: async () => {
      if (state.unread) throw Error("Nothing answers");
      return state.stored;
    },
    write: async (p: Preferences) => {
      if (state.down-- > 0) throw Error("Nothing answers");
      state.stored = configure(state.stored, p, [], () => {}, undefined);
      if (state.lost-- > 0) throw Error("The answer is lost");
      return state.stored;
    },
  };
  return { state, desk };
}
const renamed = (p: Preferences, name: string): Preferences => ({
  ...p,
  statuses: p.statuses.map((s, i) => (i ? s : { ...s, name })),
});

test("the default is saved beside the other definitions, which stay as they are (B63)", async () => {
  const { state, desk } = store();
  // Changed in another window since Settings opened: the default goes on top of that.
  await desk.write(renamed(state.stored, "Someday"));
  const before = state.stored;
  const saved = await saveDefault(desk, undefined, "hands-on");
  expect(saved).toEqual({ ok: true, stored: state.stored });
  expect(state.stored).toEqual({
    ...before,
    review: { level: "hands-on" },
    revision: before.revision + 1,
  });
  // A definitions save made from before that is refused, so it can't clear the default.
  await expect(desk.write(renamed(before, "Idea"))).rejects.toThrow();
  expect(state.stored.review).toEqual({ level: "hands-on" });
});

test("a default that changed elsewhere is shown before it is overwritten (B63)", async () => {
  const { state, desk } = store();
  await desk.write({ ...state.stored, review: { level: "hands-on" } });
  const refused = await saveDefault(desk, undefined, "delegated");
  expect(refused).toEqual({
    ok: false,
    stored: state.stored,
    text: "Nothing was saved. This changed to Hands-on in another window while you had it open. Save again to change it to Delegated.",
  });
  expect(state.stored.review).toEqual({ level: "hands-on" });
  expect(await saveDefault(desk, state.stored.review, "delegated")).toMatchObject({ ok: true });
  expect(state.stored.review).toEqual({ level: "delegated" });
  // Already what the owner chose: nothing is left to write.
  const { revision } = state.stored;
  expect(await saveDefault(desk, undefined, "delegated")).toMatchObject({ ok: true });
  expect(state.stored.revision).toBe(revision);
});

test("a default that isn't saved, or whose answer is lost, says so and keeps the choice (B63)", async () => {
  const { state, desk } = store();
  state.lost = 1;
  expect(await saveDefault(desk, undefined, "delegated")).toMatchObject({ ok: true });
  expect(state.stored.review).toEqual({ level: "delegated" });
  state.down = 1;
  expect(await saveDefault(desk, state.stored.review, "hands-on")).toMatchObject({
    ok: false,
    text: "Nothing was saved. Try again.",
  });
  state.unread = true;
  expect(await saveDefault(desk, state.stored.review, "hands-on")).toEqual({
    ok: false,
    text: "Hub couldn't read your settings, so nothing was saved. Try again.",
  });
  state.unread = false;
  // The write goes out, and then nothing answers.
  const cut = {
    ...desk,
    write: async (p: Preferences) => {
      state.unread = true;
      return desk.write(p);
    },
  };
  state.lost = 1;
  expect(await saveDefault(cut, state.stored.review, "hands-on")).toEqual({
    ok: false,
    text: "Hub couldn't confirm that this was saved. Try again.",
  });
  state.unread = false;
  expect(await saveDefault(desk, { level: "delegated" }, "hands-on")).toMatchObject({ ok: true });
  // Definitions that moved between the read and the write are read again.
  let once = true;
  const crossed = {
    ...desk,
    write: async (p: Preferences) => {
      if (once) {
        once = false;
        await desk.write(renamed(state.stored, "Someday"));
      }
      return desk.write(p);
    },
  };
  expect(await saveDefault(crossed, { level: "hands-on" }, "checkpoints")).toMatchObject({
    ok: true,
  });
  expect(state.stored.statuses[0]?.name).toBe("Someday");
  expect(state.stored.review).toEqual({ level: "checkpoints" });
  // The same, and then the answer to the second go is lost.
  once = true;
  const unheard = {
    ...desk,
    write: async (p: Preferences) => {
      const first = once;
      const saved = await crossed.write(p).finally(() => {
        if (first) state.lost = 1;
      });
      return saved;
    },
  };
  expect(await saveDefault(unheard, { level: "checkpoints" }, "delegated")).toMatchObject({
    ok: true,
  });
});

test("every level has a name and says what it means (B63)", () => {
  expect(Object.keys(levelMeans).sort()).toEqual([...reviewLevels].sort());
  expect(Object.values(levelNames)).toEqual(["Hands-on", "Checkpoints", "Delegated"]);
});
