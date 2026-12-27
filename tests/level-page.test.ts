import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import { defaults, type Preferences } from "../packages/contracts/preferences";
import { type ReviewLevel, reviewLevels, type WorkInput } from "../packages/contracts/work";
import { workSaid } from "../packages/core/activity";
import { fieldsOf } from "../packages/core/control";
import { leftWaiting } from "../packages/core/coordinatorPage";
import {
  alwaysYours,
  alwaysYoursAre,
  areaChoices,
  areaLine,
  type Chosen,
  changesIn,
  checksLabel,
  chosenIn,
  closedLine,
  connectedLine,
  defaultLine,
  itemLine,
  leadMore,
  levelMeans,
  levelMore,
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
  waitLine,
  waitWords,
} from "../packages/core/levelPage";
import { levelNames, levelOf, levelsIn, spotEvery } from "../packages/core/levels";
import { configure } from "../packages/core/preferences";
import { openOn } from "../packages/core/requests";
import { Sends } from "../packages/core/sends";
import { workspace } from "../packages/core/work";
import { goesBy } from "./fixtures/levels";
import { asBuilder, asCoordinator, bench, issue, now } from "./fixtures/requirements";
import { RequirementDesk } from "./fixtures/requirements-desk";

/* What the screens say about how much the owner checks, and how a choice is saved (B63). */
const epic = (title: string, more: object = {}) => issue(title, { kind: "Epic", ...more });
type Bench = ReturnType<typeof bench>;
const level = (b: Bench, to: ReviewLevel | null, capability?: string) =>
  b.act({ type: "level", level: to, ...(capability ? { capability } : {}) });
const standard = (level: ReviewLevel) => ({ level });
const none: Chosen = { own: null, areas: {} };
/** A title as it stands inside a sentence: set apart, so that its direction stays its own. */
const apart = (title: string) => `\u2068${title}\u2069`;
const day = 24 * 60 * 60_000;

test("the button says the level that holds, and how many areas differ from it (B63)", () => {
  const b = bench();
  const [audio, power, case_] = ["Audio", "Power", "Case"].map((title) => b.act(epic(title)));
  const label = (s?: ReviewLevel) => checksLabel(b.state.p, s && standard(s), +b.state.now);
  expect(label()).toBe("You check finished work");
  expect(label("delegated")).toBe("Your coordinator checks finished work");
  level(b, "hands-on");
  expect(label("delegated")).toBe("You check everything");
  level(b, "delegated", audio);
  expect(label()).toBe("You check everything, except in 1 epic");
  level(b, "checkpoints", power);
  // One that says the same as the project doesn't differ, though it keeps its own.
  level(b, "hands-on", case_);
  expect(label()).toBe("You check everything, except in 2 epics");
  expect([audio, power, case_].map((id) => areaLine(b.state.p, id ?? ""))).toEqual([
    "Your coordinator checks finished work",
    "You check finished work",
    "You check everything",
  ]);
  level(b, null, audio);
  expect(areaLine(b.state.p, audio ?? "")).toBeUndefined();
  expect(label()).toBe("You check everything, except in 1 epic");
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
    `${apart("Audio")} isn't an epic of this project any more, so it can't have its own setting.`,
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
    "The issue waiting for your check stays with you, but another agent can close it first.",
  );
  expect(line(project("hands-on"))).toBe(
    "The issue waiting for your check stays with you, and no agent can close it. Agents go on with what they've started, without a plan.",
  );
  // The same level again changes nothing for it.
  expect(line(project("checkpoints"))).toBeUndefined();
  expect(line(project("hands-on"), "hands-on")).toBeUndefined();
  expect(line(project("checkpoints"), "hands-on")).toBe(
    "The issue waiting for your check stays with you, but another agent can close it first if it's small.",
  );
  const others = ["Fit the jack", "Paint the case"].map((title) => b.act(issue(title)));
  for (const id of others) b.deliver(id);
  expect(line(project("delegated"))).toBe(
    "The 3 issues waiting for your check stay with you, but another agent can close them first.",
  );
  expect(line(project("hands-on"))).toBe(
    "The 3 issues waiting for your check stay with you, and no agent can close them. Agents go on with what they've started, without a plan.",
  );
  expect(line(project("checkpoints"), "hands-on")).toBe(
    "The 3 issues waiting for your check stay with you, but another agent can close small ones first.",
  );
  // An area alone: what is in it.
  expect(line({ own: "hands-on", areas: { [audio]: "delegated" } })).toBe(
    "The 3 issues waiting for your check stay with you, but another agent can close 1 of them first. Agents go on with what they've started, without a plan.",
  );
  expect(line({ own: "checkpoints", areas: { [audio]: "delegated" } })).toBe(
    "The 3 issues waiting for your check stay with you, but another agent can close some of them first.",
  );
  // What only the owner may close at any level is not counted among those.
  b.act({ type: "ownerCheck", id: one, on: true });
  expect(line(project("delegated"))).toBe(
    "The 3 issues waiting for your check stay with you, but another agent can close 2 of them first.",
  );
  const need = b.need("Keep time");
  b.cite(others[0] ?? "", [need]);
  b.act({ type: "ownerCheck", id: others[1] ?? "", on: true });
  expect(line(project("delegated"))).toBe(
    "The 3 issues waiting for your check stay with you, and no agent can close them.",
  );
});

/** A project left to a coordinator, with one connected, and pieces that wait for it. */
function delegated(titles: string[], own: ReviewLevel | null = "delegated", more: object = {}) {
  const b = bench();
  b.state.coordinator = true;
  if (own) level(b, own);
  const send = (title: string, fields: object = more) => {
    const id = b.act(issue(title, fields));
    b.deliver(id);
    return id;
  };
  return { b, send, ids: titles.map((title) => send(title)) };
}

test("leaving Delegated says what becomes of work that waits for a coordinator (B63)", () => {
  const { b, send, ids } = delegated(["Tune the filter"]);
  const line = (own: ReviewLevel | null, areas: Chosen["areas"] = {}, s?: ReviewLevel) =>
    waitingLine(b.state.p, { own, areas }, s && standard(s), now);
  // Nothing changes for it here, and it was never counted as waiting for the owner.
  expect(line("delegated")).toBeUndefined();
  expect(line(null, {}, "delegated")).toBeUndefined();
  const small = "can still close it if it's small, or leave it to you";
  const never = "can't close it any more, only send it back or leave it to you";
  const one = (which: string) =>
    `1 finished issue is waiting for a coordinator, who ${which}. Until then you can see it in the Inbox.`;
  expect(line("checkpoints")).toBe(one(small));
  expect(line(null)).toBe(one(small));
  const goesOn = "Agents go on with what they've started, without a plan.";
  expect(line("hands-on")).toBe(`${one(never)} ${goesOn}`);
  // What an agent may close at no level now, it may not close at the next either.
  b.act({ type: "ownerCheck", id: ids[0] ?? "", on: true });
  expect(line("checkpoints")).toBe(one(never));
  b.act({ type: "ownerCheck", id: ids[0] ?? "", on: false });
  b.act({ type: "hold", id: ids[0] ?? "", reason: "Wait for the case" });
  expect(line("checkpoints")).toBe(one(never));
  b.act({ type: "unhold", id: ids[0] ?? "" });
  const second = send("Smooth the knob");
  const many = (which: string) =>
    `2 finished issues are waiting for a coordinator, who ${which}. Until then you can see them in the Inbox.`;
  expect(line("checkpoints")).toBe(many("can still close small ones and leave the rest to you"));
  expect(line("hands-on")).toBe(
    `${many("can't close them any more, only send them back or leave them to you")} ${goesOn}`,
  );
  b.act({ type: "ownerCheck", id: second, on: true });
  expect(line("checkpoints")).toBe(many("can still close some of them and leave the rest to you"));
});

test("leaving Delegated counts only the work whose level changes, area by area (B63)", () => {
  const b = bench();
  b.state.coordinator = true;
  level(b, "delegated");
  const audio = b.act(epic("Audio")) ?? "";
  const inside = b.act(issue("Tune the filter", { parent: audio }));
  const outside = b.act(issue("Label the jack"));
  for (const id of [inside, outside]) b.deliver(id);
  const line = (next: Chosen) => waitingLine(b.state.p, next, undefined, now);
  const one = expect.stringMatching(/^1 finished issue is waiting for a coordinator, /);
  expect(line({ own: "delegated", areas: { [audio]: "checkpoints" } })).toEqual(one);
  expect(line({ own: "checkpoints", areas: { [audio]: "delegated" } })).toEqual(one);
  expect(line({ own: "checkpoints", areas: {} })).toMatch(/^2 finished issues are waiting/);
  // Already left behind by an earlier change, it isn't told again.
  level(b, "checkpoints");
  expect(line({ own: "checkpoints", areas: {} })).toBeUndefined();
  expect(line({ own: "hands-on", areas: {} })).toMatch(/^2 finished issues .* can't close them/);
  // Settled, there is nothing to tell.
  for (const id of [inside, outside]) b.act({ type: "close", id });
  expect(line({ own: "hands-on", areas: {} })).toBe(undefined);
});

test("work that names a person can't be closed by an agent, whether another part stays with agents or none does (B63, B155)", () => {
  const small = /^1 finished issue .* can still close it if it's small, or leave it to you\./;
  const never =
    /^1 finished issue .* can't close it any more, only send it back or leave it to you\./;
  /** One piece in an area, which waits for a coordinator and names a person since. */
  const named = (own: ReviewLevel | null) => {
    const { b } = delegated([], own);
    if (!own) b.state.standard = standard("delegated");
    const [panel = "", audio = ""] = ["Panel", "Audio"].map((title) => b.act(epic(title)));
    const id = b.act(issue("Tune the filter", { parent: panel }));
    const request = b.deliver(id);
    return {
      b,
      id,
      request,
      panel,
      audio,
      name: () => b.move(id, { reviewer: { kind: "Human", name: "Alex" } }),
    };
  };
  const { b, id, request, panel, audio, name } = named("delegated");
  const line = (own: ReviewLevel, areas: Chosen["areas"] = {}) =>
    waitingLine(b.state.p, { own, areas }, undefined, now);
  // Its area leaves, and the rest of the project or another area stays.
  const parts = [
    () => line("delegated", { [panel]: "checkpoints" }),
    () => line("checkpoints", { [audio]: "delegated" }),
  ];
  for (const said of parts) expect(said()).toMatch(small);
  name();
  for (const said of parts) expect(said()).toMatch(never);
  // With no part left to agents it is the same.
  expect(line("checkpoints")).toMatch(never);
  level(b, "delegated", audio);
  expect(line("checkpoints", { [audio]: "delegated" })).toMatch(never);
  expect(line("checkpoints")).toMatch(never);
  // As Hub has it once that is saved.
  const close = { type: "close", id, request, note: "Played it" } as WorkInput;
  level(b, "checkpoints");
  expect(() => b.act(close, asCoordinator)).toThrow(
    expect.objectContaining({ reason: "forbidden", why: expect.stringContaining("Alex") }),
  );
  level(b, null, audio);
  expect(() => b.act(close, asCoordinator)).toThrow();
  b.act(close);
  expect(b.item(id).stage).toBe("Done");

  // In Settings too, where an area may keep its own while the default changes.
  const other = named(null);
  const byDefault = () => defaultLine([other.b.state.p], standard("delegated"), "checkpoints", 0);
  expect(byDefault()).toMatch(small);
  other.name();
  expect(byDefault()).toMatch(never);
  // The rest of the project can stay with agents by that default alone.
  const leaves = { own: null, areas: { [other.panel]: "checkpoints" } } as const;
  expect(waitingLine(other.b.state.p, leaves, standard("delegated"), now)).toMatch(never);
  level(other.b, "delegated", other.audio);
  expect(byDefault()).toMatch(never);
});

test("in Settings the same is said across the projects that go by the default (B63)", () => {
  const follows = delegated(["Tune the filter"], null);
  follows.b.state.standard = standard("delegated");
  follows.send("Smooth the knob");
  const own = delegated(["Label the jack"]);
  const all = [follows.b.state.p, own.b.state.p];
  const line = (to: ReviewLevel, was: ReviewLevel | undefined = "delegated") =>
    defaultLine(all, was && standard(was), to, 0);
  expect(line("delegated")).toBeUndefined();
  expect(line("checkpoints")).toBe(
    "1 finished issue is waiting for a coordinator, who can still close it if it's small, or leave it to you. Until then you can see it in the Inbox.",
  );
  expect(line("hands-on")).toMatch(/^1 finished issue .* can't close it any more/);
  expect(defaultLine([own.b.state.p], standard("delegated"), "hands-on", 0)).toBeUndefined();
});

test("the owner is told when nobody could check, only once that is known and only where it counts (B63)", () => {
  const said = "No coordinator is connected now, so finished work comes to you.";
  expect(connectedLine(["delegated"], false)).toBe(said);
  expect(connectedLine(["checkpoints", "delegated"], false)).toBe(said);
  expect(connectedLine(["delegated"], true)).toBeUndefined();
  expect(connectedLine(["delegated"], undefined)).toBeUndefined();
  expect(connectedLine(["hands-on", "checkpoints"], false)).toBeUndefined();
});

test("work that waits for a coordinator says why it shows (B63)", () => {
  const { b, ids } = delegated(["Tune the filter"]);
  const [id = ""] = ids;
  const day = 86_400_000;
  /** The row's line and the page's sentence, for what `leftWaiting` finds. */
  const says = (coordinator?: boolean, days = 0) => {
    const { p, standard } = b.state;
    const rows = leftWaiting([p], { standard, coordinator, now: now.getTime() + days * day });
    const why = rows[0]?.why;
    return [
      waitLine(p, b.item(id), why),
      waitWords(p, b.item(id), goesBy(standard), why, coordinator),
    ];
  };
  const also = "You can also approve it or send it back yourself.";
  expect(says(true)).toEqual([
    "Waiting for a coordinator",
    `Your coordinator will check this. ${also}`,
  ]);
  // Before Hub knows who is connected, that nobody is isn't said, and that somebody will isn't either.
  expect(says()).toEqual([
    "Waiting for a coordinator",
    `This is waiting for a coordinator to check it. ${also}`,
  ]);
  expect(says(false)).toEqual([
    "No coordinator is connected",
    "No coordinator is connected, so this is yours to check for now. Approve it or send it back.",
  ]);
  expect(says(true, 2)).toEqual([
    "Not checked for over a day",
    "No coordinator has checked this for over a day, so have a look yourself. Approve it or send it back.",
  ]);
  // On hold nobody can come, however long that is and whoever is connected.
  b.act({ type: "hold", id, reason: "Wait for the case" });
  const held = [
    "On hold: Wait for the case",
    "Nobody can approve this while it's on hold, but you can send it back.",
  ];
  for (const [coordinator, days] of [[true], [true, 9], [false, 9], [undefined, 9]] as const)
    expect(says(coordinator, days)).toEqual(held);
  // It became the owner's to check since it was sent. On hold it still says whose it is.
  const yours = "Yours to check";
  const heldYours = "Yours to check, but on hold";
  level(b, "checkpoints");
  expect(says(true)).toEqual([
    heldYours,
    "You check finished work here now, but a coordinator may still close this if it's small. You can't approve this while it's on hold, but you can send it back.",
  ]);
  level(b, "hands-on");
  expect(says(true, 9)).toEqual([
    heldYours,
    "Only you can finish issues here. You can't approve this while it's on hold, but you can send it back.",
  ]);
  b.act({ type: "unhold", id });
  expect(says(true)).toEqual([
    yours,
    "Only you can finish issues here. Approve it or send it back.",
  ]);
  level(b, "delegated");
  const need = b.need("Keep time");
  b.cite(id, [need]);
  expect(says(true)).toEqual([
    yours,
    expect.stringMatching(/^Only you can finish this, since it.* Approve it or send it back\.$/),
  ]);
  b.act({ type: "ownerCheck", id, on: true });
  expect(says(true)).toEqual([
    yours,
    "You said you'd check this yourself. Approve it or send it back.",
  ]);
});

test("work on hold is said to be on hold, by whoever put it there, and never as missed by coordinators (B63)", () => {
  const { b, ids } = delegated(["Tune the filter", "Fit the jack"]);
  const [id = "", other = ""] = ids;
  const left = (coordinator: boolean | undefined = true, days = 2) => {
    const { p, standard } = b.state;
    return leftWaiting([p], { standard, coordinator, now: now.getTime() + days * day });
  };
  const why = (...how: Parameters<typeof left>) => left(...how).map((row) => row.why);
  b.act({ type: "hold", id, reason: "Wait for the case" }, asBuilder);
  // An agent's hold can't take finished work out of the owner's sight.
  expect(why()).toEqual(["held", "late"]);
  b.act({ type: "close", id: other });
  expect([why(), why(false, 0)]).toEqual([["held"], ["held"]]);
  // As without the hold, nothing is said within a day while somebody could come.
  expect([why(true, 0), why(undefined, 0)]).toEqual([[], []]);
  // What is the owner's to check is that first.
  b.act({ type: "ownerCheck", id, on: true });
  expect(why()).toEqual(["yours"]);
  b.act({ type: "ownerCheck", id, on: false });

  // A question of the one that still has the work holds this one, and is named on the page.
  const asked = b.act(issue("Fit the case"));
  const worker = { kind: "Agent", name: "Builder" } as const;
  b.act({ type: "claim", id: asked, worker }, asBuilder);
  b.act({ type: "review", id: asked, note: "Ready" } as WorkInput, asBuilder);
  const options = [{ title: "Steel" }, { title: "Wood" }];
  const ask = { type: "ask", id: asked, kind: "decide", blocks: true } as const;
  const decide = { question: "Which case?", options, fallback: "Steel" };
  const question = b.act({ ...ask, decide } as WorkInput, asBuilder);
  expect(b.item(asked).heldFor).toBe(question);
  expect(why()).toEqual(["held", "held"]);
  const says = () => {
    const { p, standard } = b.state;
    const now = left().find((row) => row.item.id === asked)?.why;
    return [waitLine(p, b.item(asked), now), waitWords(p, b.item(asked), goesBy(standard), now)];
  };
  expect(says()).toEqual([
    "On hold until you answer “Which case?”",
    "Nobody can approve this before you've answered the question, but you can send it back.",
  ]);
  const answer = { type: "answer", id: asked, request: question, outcome: "answered" } as const;
  b.act({ ...answer, choice: 0, decision: { id: crypto.randomUUID() } });
  expect(says()[0]).toBe("Not checked for over a day");
});

test("work that names a person to check it is the owner's, though a coordinator still has it (B63)", () => {
  const { b, ids } = delegated(["Tune the filter"]);
  const [id = ""] = ids;
  const why = () => {
    const { p, standard } = b.state;
    return leftWaiting([p], { standard, coordinator: true, now: now.getTime() })[0]?.why;
  };
  expect(why()).toBeUndefined();
  b.move(id, { reviewer: { kind: "Human", name: "Alex" } });
  expect(why()).toBe("yours");
  expect(waitWords(b.state.p, b.item(id), goesBy(b.state.standard), why())).toBe(
    `Only you can finish this, since ${apart("Alex")} is named to check it. Approve it or send it back.`,
  );
});

test("what is with the owner stays theirs in every part of a project (B63, B155)", () => {
  const { b, ids } = delegated(["Tune the filter", "Fit the jack"]);
  const [left = "", free = ""] = ids;
  const area = b.act({ type: "create", fields: { kind: "Epic", title: "Panel" } } as WorkInput);
  b.act({ type: "level", level: "checkpoints", capability: area });
  for (const id of ids) b.move(id, { parent: area }, asCoordinator);
  const words = (id: string) => {
    const { p, standard } = b.state;
    return [itemSays(b, id, "delegated"), waitWords(p, b.item(id), goesBy(standard), "yours")];
  };
  const small = [
    "Another agent may close this if it's small.",
    "You check finished work here now, but a coordinator may still close this if it's small. Approve it or send it back.",
  ];
  expect(words(left)).toEqual(small);
  b.move(left, { reviewer: { kind: "Human", name: "Alex" } });
  const alex = `Only you can finish this, since ${apart("Alex")} is named to check it.`;
  expect([words(left), words(free)]).toEqual([
    [alex, `${alex} Approve it or send it back.`],
    small,
  ]);
  // Once no part is left to agents it is the same (B155).
  level(b, "checkpoints");
  expect([words(left), words(free)]).toEqual([
    [alex, `${alex} Approve it or send it back.`],
    small,
  ]);
});

test("the line about waiting work counts nothing as free that stays with the owner in another part (B63)", () => {
  const { b } = delegated([]);
  const area = b.act({ type: "create", fields: { kind: "Epic", title: "Panel" } } as WorkInput);
  b.act({ type: "level", level: "hands-on", capability: area });
  const id = b.act(
    issue("Tune the filter", { parent: area, reviewer: { kind: "Human", name: "Alex" } }),
  );
  b.move(id, { stage: "Doing" });
  b.deliver(id);
  const line = (own: ReviewLevel) =>
    waitingLine(b.state.p, { own, areas: { [area]: "checkpoints" } }, undefined, now);
  const stays = "The issue waiting for your check stays with you";
  expect(line("delegated")).toBe(`${stays}, and no agent can close it.`);
  expect(line("checkpoints")).toBe(`${stays}, and no agent can close it.`);
});

test("work that was put away as an idea and still waits says why it shows (B63)", () => {
  for (const to of ["hands-on", "delegated"] as const) {
    const { b } = delegated([]);
    // An idea the owner put away, which an agent finished all the same, as it could before B64.
    const idea = b.act({ ...issue("Label the knob"), suggest: true } as WorkInput, asBuilder);
    b.act({ type: "dismiss", id: idea });
    const request = b.early(idea, () => b.deliver(idea));
    expect(b.request(request).for).toEqual({ kind: "Coordinator" });
    expect(b.item(idea).suggestion).toBe("dismissed");
    if (to === "hands-on") level(b, to);
    else b.move(idea, { reviewer: { kind: "Human", name: "Alex" } });
    const { p, standard } = b.state;
    const rows = leftWaiting([p], { standard, coordinator: true, now: now.getTime() });
    expect(rows.map((row) => [row.item.id, row.why])).toEqual([[idea, "yours"]]);
    expect(waitWords(p, b.item(idea), goesBy(standard), "yours")).toBe(
      to === "hands-on"
        ? "Only you can finish issues here. Approve it or send it back."
        : `Only you can finish this, since ${apart("Alex")} is named to check it. Approve it or send it back.`,
    );
  }
});

test("what an agent left to the owner is theirs to finish, and no other agent is said to come first (B63)", () => {
  const { b, ids } = delegated(["Tune the filter", "Fit the jack"]);
  const [id = "", free = ""] = ids;
  expect(itemSays(b, id, "delegated")).toBe("Another agent may close this.");
  const [check] = openOn(b.state.p, id);
  const hand = { type: "answer", id, request: check?.id, outcome: "approved" };
  b.act(hand as WorkInput, asCoordinator);
  expect(itemSays(b, id, "delegated")).toBe(
    "Only you can finish this, since it came to you to check and you haven't answered yet.",
  );
  // Where the owner checks more, a coordinator may close small things, but not what one of them has
  // left to the owner (B138).
  level(b, "checkpoints");
  expect(itemSays(b, id, "delegated")).toBe(
    "Only you can finish this, since it came to you to check and you haven't answered yet.",
  );
  // Delegated again, an agent may be first with the one that nobody left to them, and only that.
  const line = () => waitingLine(b.state.p, { own: "delegated", areas: {} }, undefined, now);
  expect(line()).toBe(
    "The issue waiting for your check stays with you, and no agent can close it.",
  );
  b.state.coordinator = false;
  b.deliver(free);
  expect(line()).toBe(
    "The 2 issues waiting for your check stay with you, but another agent can close 1 of them first.",
  );
});

test("the line about waiting work leaves out what no agent could close (B63)", () => {
  const b = bench();
  const line = (own: ReviewLevel = "delegated", s?: ReviewLevel) =>
    waitingLine(b.state.p, { own, areas: {} }, s && standard(s), now);
  const close = (id: string) => b.act({ type: "close", id, note: "Tests pass" }, asCoordinator);
  // Two pieces of one User requirement: an agent closes one, and then the other is the last.
  const need = b.need("Stay in tune");
  const [filter = "", clock = ""] = ["Tune the filter", "Tune the clock"].map((title) =>
    b.act(issue(title, {}, { cites: [need] })),
  );
  for (const id of [filter, clock]) b.deliver(id);
  const two = "The 2 issues waiting for your check stay with you, but another agent can close";
  expect(line()).toBe(`${two} one of them first.`);
  expect(line("checkpoints", "hands-on")).toBe(`${two} one of them first.`);
  // With a third one free, "them" and a number would both be too many.
  const jack = b.act(issue("Fit the jack"));
  b.deliver(jack);
  const three = "The 3 issues waiting for your check stay with you, but another agent can close";
  expect(line()).toBe(`${three} some of them first.`);
  expect(line("checkpoints", "hands-on")).toBe(`${three} some of them first.`);
  // One more piece of it that isn't finished: neither is the last one now.
  const more = b.act(issue("Tune the mixer", {}, { cites: [need] }));
  expect(line()).toBe(`${three} them first.`);
  b.act({ type: "dismiss", id: more });
  expect(line()).toBe(`${three} some of them first.`);
  // That is how it goes.
  level(b, "delegated");
  close(jack);
  close(filter);
  expect(() => close(clock)).toThrow();
});

test("one piece is said to stay only where the last-piece rule keeps it (B63)", () => {
  /** Two pieces that wait for the owner, with whatever else there is of what they are for. */
  const line = (setUp: (b: Bench, need: string, pieces: string[]) => void, more: object = {}) => {
    const b = bench();
    const need = b.need("Stay in tune", more);
    const pieces = ["Tune the filter", "Tune the clock"].map((title) =>
      b.act(issue(title, {}, { cites: [need] })),
    );
    for (const id of pieces) b.deliver(id);
    setUp(b, need, pieces);
    const said = waitingLine(b.state.p, { own: "delegated", areas: {} }, undefined, now);
    // What it says is what agents get to do.
    level(b, "delegated");
    let closed = 0;
    for (const id of pieces)
      try {
        b.act({ type: "close", id, note: "Tests pass" }, asCoordinator);
        closed++;
      } catch {}
    return [said?.match(/can close (.*) first/)?.[1], closed];
  };
  const [one, all] = [
    ["one of them", 1],
    ["them", 2],
  ];
  expect(line(() => {})).toEqual(one);
  expect(line(() => {}, { for: "technical" })).toEqual(all);
  expect(line((b, need) => b.set(need, "deferred"))).toEqual(all);
  // A third piece of it that is Done, or that only an agent linked, is no more to come.
  const third = (b: Bench) => b.act(issue("Tune the mixer"));
  const done = (b: Bench, need: string) => {
    const id = third(b);
    b.cite(id, [need]);
    b.move(id, { stage: "Done" });
  };
  expect(line(done)).toEqual(one);
  expect(line((b, need) => b.cite(third(b), [need], asBuilder))).toEqual(one);
  expect(line((b, need) => b.cite(third(b), [need]))).toEqual(all);
  // Another requirement that has nothing to do with them, with its work finished.
  expect(line((b) => done(b, b.need("Last a day")), { for: "technical" })).toEqual(all);
});

test("held work that waits stays with the owner at every level (B63)", () => {
  const b = bench();
  const top = b.act(issue("Synth voice"));
  const sub = b.act(issue("Tune the filter", { kind: "Subtask", parent: top }));
  b.deliver(sub);
  b.act({ type: "hold", id: sub, reason: "Waiting for parts" });
  const line = () => waitingLine(b.state.p, { own: "delegated", areas: {} }, undefined, now);
  expect(line()).toBe(
    "The issue waiting for your check stays with you, and no agent can close it.",
  );
  b.deliver(b.act(issue("Fit the jack")));
  expect(line()).toBe(
    "The 2 issues waiting for your check stay with you, but another agent can close 1 of them first.",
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
    "The issue waiting for your check stays with you, but another agent can close it first.",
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
    expect(levelOf(p, item, workspace(p).items, goesBy()).level).toBe("checkpoints");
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
  expect(line()).toBe("In the last 30 days, agents closed 1 issue without your check.");
  b.move(first, { stage: "Doing" });
  expect(line()).toBe(
    "In the last 30 days, agents closed 1 issue without your check. You looked at it and sent it back.",
  );
  // Closed again, it is still one piece.
  b.deliver(first);
  b.act({ type: "close", id: first, note: "Tests pass" }, asCoordinator);
  closed("Fit");
  expect(line()).toBe(
    "In the last 30 days, agents closed 2 issues without your check. You looked at 1 and sent it back.",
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
    "In the last 30 days, agents closed 3 issues without your check. You looked at 2 and sent 1 back.",
  );
  expect(line(now.getTime() + 29 * day)).toContain("3 issues");
  expect(line(now.getTime() + 31 * day)).toBeUndefined();
});

test("work an agent reopens isn't work the owner looked at (B63)", () => {
  const b = bench();
  const id = b.act(issue("Tune the filter"));
  b.deliver(id);
  b.act({ type: "close", id, note: "Tests pass" }, asCoordinator);
  b.move(id, { stage: "Doing" }, asBuilder);
  expect(closedLine(b.state.p, now.getTime())).toBe(
    "In the last 30 days, agents closed 1 issue without your check.",
  );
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
    return item && itemLine(b.state.p, item, items, goesBy(s && standard(s)));
  };
  expect(line()).toBe("Another agent may close this if it's small.");
  expect(line(id, "delegated")).toBe("Another agent may close this.");
  expect(line(id, "hands-on")).toBe("Only you can finish issues here.");
  level(b, "hands-on", audio);
  expect(line(id, "delegated")).toBe("Only you can finish issues here.");
  level(b, "delegated", audio);
  // The reasons that hold at every level come first.
  const need = b.need("Keep time");
  b.cite(id, [need]);
  expect(line()).toBe("Only you can finish this, since it may be the last issue for PS-R1.");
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

/** The item's line as its panel shows it. */
function itemSays(b: Bench, id: string, s: ReviewLevel) {
  const { items } = workspace(b.state.p);
  const item = items.get(id);
  return item && itemLine(b.state.p, item, items, goesBy(standard(s)));
}

test("a problem an agent reported keeps work with the owner only until they send it back (B63)", () => {
  const b = bench();
  const id = b.act(issue("Tune the filter"));
  const claim = { type: "claim", id, worker: { kind: "Agent", name: "Builder" } } as const;
  const review = { type: "review", id, note: "Ready", release: true } as const;
  b.act(claim, asBuilder);
  b.act({ ...review, concerns: ["failed-tests"] }, asBuilder);
  const line = () => itemSays(b, id, "delegated");
  expect(line()).toBe("Only you can finish this, since an agent reported a problem with it.");
  b.act({ type: "return", id, note: "Fix the tests" });
  expect(line()).toBe("Another agent may close this.");
  b.act(claim, asBuilder);
  expect(line()).toBe("Another agent may close this.");
  b.act(review, asBuilder);
  expect(line()).toBe("Another agent may close this.");
  b.act({ type: "close", id, note: "The tests pass" }, asCoordinator);
  expect(workspace(b.state.p).items.get(id)?.stage).toBe("Done");
});

test("the line of held work says that nobody finishes it for now (B63)", () => {
  const b = bench();
  const id = b.act(issue("Tune the filter"));
  b.deliver(id);
  b.act({ type: "hold", id, reason: "Waiting for parts" });
  for (const s of reviewLevels)
    expect(itemSays(b, id, s)).toBe("Nobody can finish this while it's on hold.");
  // Not the owner either.
  expect(() => b.act({ type: "close", id })).toThrow();
  expect(() => b.act({ type: "close", id, note: "Tests pass" }, asCoordinator)).toThrow();
  b.act({ type: "unhold", id });
  expect(itemSays(b, id, "delegated")).toBe("Another agent may close this.");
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
      // The owner starts it, so it needs no plan of theirs to approve at any level.
      b.move(id, { stage: "Doing" });
      b.deliver(id);
      const { items } = workspace(b.state.p);
      const item = items.get(id);
      const line = item && itemLine(b.state.p, item, items, goesBy(b.state.standard));
      const close = () => b.act({ type: "close", id, note: "Tests pass" }, asCoordinator);
      if (line?.startsWith("Another agent may")) expect(close).not.toThrow();
      else {
        expect(line).toMatch(/^Only you can finish/);
        expect(close).toThrow();
      }
    }
  }
});

/** Work the owner sent back with a bug: the work and the bug. */
function drifts(b: Bench) {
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
  return { id, bug };
}
test("a bug a check found says that its fix closes it, unless only the owner may (B63)", () => {
  const b = bench();
  const { id, bug } = drifts(b);
  const line = (s: ReviewLevel) => itemSays(b, bug, s);
  for (const s of reviewLevels) expect(line(s)).toBe("This closes once an agent says it's fixed.");
  // Once the owner has finished that work no check would show the fix, so in Hands-on it comes to them.
  b.move(id, { stage: "Done" });
  expect(line("hands-on")).toBe("Only you can finish issues here.");
  expect(line("checkpoints")).toBe("This closes once an agent says it's fixed.");
});

test("a bug that is in Review already, or comes to a check again, says who may close it (B63)", () => {
  const stage = (b: Bench, id: string) => workspace(b.state.p).items.get(id)?.stage;
  const b = bench();
  const { bug } = drifts(b);
  b.move(bug, { stage: "Review" });
  expect(itemSays(b, bug, "checkpoints")).toBe("Another agent may close this if it's small.");
  expect(itemSays(b, bug, "delegated")).toBe("Another agent may close this.");
  expect(itemSays(b, bug, "hands-on")).toBe("Only you can finish issues here.");
  // Reopened by the owner. Where agents check each other, its next fix comes to a check.
  const again = bench();
  const { bug: found } = drifts(again);
  again.deliver(found);
  expect(stage(again, found)).toBe("Done");
  again.move(found, { stage: "To do" });
  expect(itemSays(again, found, "checkpoints")).toBe("This closes once an agent says it's fixed.");
  expect(itemSays(again, found, "delegated")).toBe("Another agent may close this.");
  again.state.standard = standard("delegated");
  again.deliver(found);
  expect(stage(again, found)).toBe("Review");
  expect(itemSays(again, found, "delegated")).toBe("Another agent may close this.");
});

test("history says in words how much the owner set, and a cleared level is never null (B63)", () => {
  const b = bench();
  const audio = b.act(epic("Audio"));
  const words = () => {
    const entry = b.state.p.history.at(-1);
    if (entry?.work?.type !== "level") throw Error("No level");
    return workSaid(entry, workspace(b.state.p).items);
  };
  level(b, "delegated");
  expect(words()).toBe("You left it to your coordinator to check finished work");
  level(b, "hands-on", audio);
  expect(words()).toBe("You decided to check everything in “Audio”");
  level(b, null, audio);
  expect(words()).toBe("You decided to check “Audio” like the rest of the project again");
  level(b, null);
  expect(words()).toBe("You decided to check this project like your others again");
  // Where nobody has the titles at hand, it still says nothing wrong.
  level(b, "hands-on", audio);
  const entry = b.state.p.history.at(-1);
  expect(entry && workSaid(entry, new Map())).toBe("You decided to check everything in an epic");
});

test("the words promise only what is built (B63)", () => {
  const said = [
    ...Object.values(levelMeans),
    ...Object.values(levelMore),
    ...[alwaysYours, alwaysYoursAre, leadMore],
    ...reviewLevels.map((l) => sameMeans(standard(l))),
  ];
  // The owner names no agent, and is never told to.
  for (const text of said) expect(text).not.toMatch(/which agent/i);
  // Plans are for one level alone.
  expect(levelMeans["hands-on"]).toMatch(/^Before an agent starts, it sends you a plan/);
  for (const other of ["checkpoints", "delegated"] as const)
    expect(levelMeans[other] + levelMore[other]).not.toMatch(/\bplans?\b/i);
  expect(spotEvery).toBe(5);
  expect(levelMeans.delegated).toBe(
    "Your coordinator closes the work or sends it back. You can look at everything afterwards.",
  );
  expect(levelMore.delegated).toContain("Hub picks about one in five of the closed issues");
  // The page shows a line or two, and the button beside it the rest (PH-113).
  for (const text of Object.values(levelMeans)) expect(text.length).toBeLessThan(130);
  // Who may publish is said where the owner chooses, and what they keep to themselves.
  expect(leadMore).toContain("only the files and the address you set");
  expect(alwaysYoursAre).toContain("what can be published and where");
  expect(sameMeans(undefined)).toBe("At the moment, you check finished work.");
  expect(sameMeans(standard("hands-on"))).toBe("At the moment, you check everything.");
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
  expect(list()).toEqual([
    "You check everything",
    `Your coordinator checks finished work in ${apart("Audio")}`,
  ]);
  level(mixed, "checkpoints");
  level(mixed, "delegated", areas[1]);
  level(mixed, "hands-on", areas[2]);
  expect(list()[1]).toBe(
    `You check finished work, you check everything in ${apart("Case")}, your coordinator checks finished work in ${apart("Audio")} and ${apart("Power")}`,
  );
  for (const id of areas.slice(3)) level(mixed, "delegated", id);
  expect(list()[1]).toBe(
    `You check finished work, you check everything in ${apart("Case")}, your coordinator checks finished work in 4 epics`,
  );
});

test("no step of a save leaves work where the owner checks less than before and after it (B63)", () => {
  const options = [null, ...reviewLevels];
  const works = ["In Outer", "In Inner", "In no area"];
  for (const nested of [false, true]) {
    const b = bench();
    const [outer, inner] = ["Outer", "Inner"].map((title) => b.act(epic(title)));
    if (!outer || !inner) throw Error("No areas");
    const parents = [outer, inner, null];
    const ids = works.map((title, i) => b.act(issue(title, { parent: parents[i] })));
    // Moved under the other it is no area any more: it keeps its own level, and can only lose it.
    if (nested) b.move(inner, { parent: outer });
    const { p } = b.state;
    const last = p.history.at(-1);
    if (!last) throw Error("No history");
    /** How little the owner checks each piece with these levels, by the rule every write follows. */
    const loose = (c: Chosen, s: ReviewLevel) => {
      const sets = [
        ...(c.own ? [{ level: c.own }] : []),
        ...Object.entries(c.areas).map(([capability, level]) => ({ level, capability })),
      ].map((set) => ({ ...last, work: { type: "level" as const, ...set } }));
      const as = { ...p, id: crypto.randomUUID(), history: [...p.history, ...sets] };
      const { items } = workspace(as);
      return ids.map((id) => {
        const item = items.get(id);
        if (!item) throw Error("No work");
        return reviewLevels.indexOf(levelOf(as, item, items, goesBy(standard(s))).level);
      });
    };
    const states: Chosen[] = options.flatMap((own) =>
      options.flatMap((a) =>
        options.map((i) => setIn(setIn({ own, areas: {} }, inner, i), outer, a)),
      ),
    );
    for (const s of reviewLevels) {
      const known = new Map<string, number[]>();
      const levels = (c: Chosen) => {
        const at = JSON.stringify([c.own, c.areas[outer], c.areas[inner]]);
        const said = known.get(at) ?? loose(c, s);
        known.set(at, said);
        return said;
      };
      for (const was of states)
        for (const next of states) {
          if (nested && next.areas[inner] && next.areas[inner] !== was.areas[inner]) continue;
          let at = was;
          for (const change of changesIn(p, was, next, standard(s))) {
            at = setIn(at, change.area, change.level);
            const [before, after] = [levels(was), levels(next)];
            levels(at).forEach((l, i) => {
              if (l > Math.max(before[i] ?? 0, after[i] ?? 0))
                throw Error(`${works[i]}: ${JSON.stringify({ nested, s, was, next, at })}`);
            });
          }
          expect(sameChosen(at, next)).toBe(true);
        }
    }
  }
});

test("an area inside another is cleared after the one it is in (B63)", async () => {
  const { d, audio: inner, power: outer, save } = page();
  const work = d.issue("Tune the filter", { parent: inner });
  const seen: string[] = [];
  const write = d.work.bind(d);
  d.work = (input) => {
    const result = write(input);
    const { items } = workspace(d.p);
    const item = items.get(work);
    if (item) seen.push(levelOf(d.p, item, items, goesBy()).level);
    return result;
  };
  const was: Chosen = { own: "hands-on", areas: { [inner]: "checkpoints", [outer]: "delegated" } };
  expect(await save(none, was)).toMatchObject({ ok: true });
  const nested = workspace(d.p).items.get(inner);
  if (!nested) throw Error("No area");
  d.act({ type: "edit", id: inner, fields: { ...fieldsOf(nested), parent: outer } }, 1);
  seen.length = 0;
  expect(await save(was, { own: "hands-on", areas: {} })).toMatchObject({ ok: true });
  // Its work goes from Checkpoints to Hands-on, and is never Delegated on the way.
  expect([...new Set(seen)]).toEqual(["checkpoints", "hands-on"]);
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
    partly: `Saved for the project and ${apart("Audio")}. Hub couldn't confirm it for ${apart("Power")}, and it isn't saved for ${apart("Case")} yet.`,
    text: `Saved for the project and ${apart("Audio")}. Hub couldn't confirm it for ${apart("Power")}, and it isn't saved for ${apart("Case")} yet. Try again.`,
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

test("a level another window set between two writes of a save is never overwritten unseen (B63)", async () => {
  const { d, audio, save } = page();
  const next: Chosen = { own: "delegated", areas: { [audio]: "hands-on" } };
  // The first write is saved and its answer lost. By the time it is asked again, another
  // window has set the project.
  const write = d.work.bind(d);
  let meanwhile: ReviewLevel | undefined = "hands-on";
  d.work = (input) => {
    const result = write(input);
    if (!meanwhile) return result;
    d.act({ type: "level", level: meanwhile }, 2);
    meanwhile = undefined;
    return { ok: false, reason: "storage" };
  };
  expect(await save(none, next)).toEqual({
    ok: false,
    base: { own: null, areas: { [audio]: "hands-on" } },
    partly: `Saved for ${apart("Audio")}, but not for the project.`,
    text: `Saved for ${apart("Audio")}, but not for the project. The project changed just now. Try again.`,
  });
  expect(chosenIn(d.p)).toEqual({ own: "hands-on", areas: { [audio]: "hands-on" } });
  // After the last write there is nothing left to stop: all of it was saved.
  meanwhile = "checkpoints";
  const then: Chosen = { own: "hands-on", areas: {} };
  expect(await save(chosenIn(d.p), then)).toEqual({ ok: true, base: then });
});

test("an area that is gone when its turn comes is named, and the rest is told truthfully (B63)", async () => {
  const { d, audio, power, save } = page();
  const next: Chosen = { own: "hands-on", areas: { [audio]: "delegated", [power]: "delegated" } };
  const seen = d.p;
  d.act({ type: "dismiss", id: audio }, 1);
  expect(await save(none, next, seen)).toEqual({
    ok: false,
    base: { own: "hands-on", areas: {} },
    partly: `Saved for the project, but not for ${apart("Audio")} and ${apart("Power")}.`,
    text: `Saved for the project, but not for ${apart("Audio")} and ${apart("Power")}. ${apart("Audio")} isn't an epic of this project any more. Try again.`,
  });
});

test("levels that changed while the dialog was open are named, and the owner's own choices stay (B63)", () => {
  const b = bench();
  const [audio, power] = ["Audio", "Power"].map((title) => b.act(epic(title)));
  if (!audio || !power) throw Error("No areas");
  const was: Chosen = { own: null, areas: { [power]: "delegated" } };
  const now: Chosen = { own: "hands-on", areas: { [audio]: "checkpoints" } };
  expect(movedWords(b.state.p, was, now)).toBe(
    `How much you check here changed while you had this open. You check everything in the project now, ${apart("Power")} doesn't have its own setting any more and you check finished work in ${apart("Audio")} now.`,
  );
  expect(movedWords(b.state.p, { own: "hands-on", areas: {} }, none)).toBe(
    "How much you check here changed while you had this open. The project is the same as your other projects now.",
  );
  // The owner had chosen something for Audio. The rest takes what is there now.
  const mine: Chosen = { own: null, areas: { [power]: "delegated", [audio]: "hands-on" } };
  expect(rebased(was, mine, now)).toEqual({ own: "hands-on", areas: { [audio]: "hands-on" } });
  expect(rebased(was, was, now)).toEqual(now);
});

test("a title inside a sentence is set apart, so its direction never reaches the words around it (B63)", () => {
  const b = bench();
  // Right-to-left letters, and characters that turn, open or end a direction themselves.
  const odd = ["קול", "Case \u202Eno", "Knob \u2069\u2067 x"];
  const ids = odd.map((title) => b.act(epic(title)));
  const all: Chosen = {
    own: null,
    areas: Object.fromEntries(ids.map((id) => [id, "hands-on" as const])),
  };
  const [first = "", second = ""] = ids;
  for (const id of ids) level(b, "hands-on", id);
  const said = [
    ownSettings([b.state.p])[0]?.text,
    movedWords(b.state.p, none, all),
    movedWords(b.state.p, all, none),
  ];
  for (const id of [first, second]) b.act({ type: "dismiss", id });
  said.push(lostWords(b.state.p, none, all));
  said.push(lostWords(b.state.p, none, { own: null, areas: { [first]: "delegated" } }));
  for (const text of said) {
    expect(text).toContain(apart("קול"));
    // Nothing that sets a direction is left outside a title that is set apart.
    const around = text?.replace(/\u2068[^\u2066-\u2069]*\u2069/g, "");
    expect(around).toMatch(/^[\x20-\x7e]+$/);
  }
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
    text: "Nothing was saved. This changed to “You check everything” in another window while you had it open. Save again to change it to “Your coordinator checks finished work”.",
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
