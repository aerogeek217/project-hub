import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { packageMost } from "../packages/contracts/levels";
import { defaults, type Preferences } from "../packages/contracts/preferences";
import { type ReviewLevel, type WorkInput, workCommand } from "../packages/contracts/work";
import { workSession } from "../packages/contracts/workSession";
import { queueFor } from "../packages/core/control";
import { waitsSays } from "../packages/core/coordinators";
import { saveDefault, waitingLine } from "../packages/core/levelPage";
import { levelOf, levelsIn, levelWords, partDelegated } from "../packages/core/levels";
import { configure } from "../packages/core/preferences";
import { openOn } from "../packages/core/requests";
import { workspace } from "../packages/core/work";
import { projectSessions } from "../packages/core/workSession";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup } from "../packages/sqlite/recovery";
import { goesBy } from "./fixtures/levels";
import {
  type As,
  asBuilder,
  asCoordinator,
  bench,
  catalog,
  issue,
  now,
  refusal,
  temp,
} from "./fixtures/requirements";

/*
 * One coordinator, chosen by the owner, who alone may close what other agents finish (B138, W25):
 * for all projects, for a project, or for a package of work in a session. Synthetic projects, in
 * memory or in temporary catalogs only. The random runs are in one-coordinator-model.test.ts.
 */

type Bench = ReturnType<typeof bench>;
const hour = 3_600_000;
const later = (hours: number) => new Date(now.getTime() + hours * hour);
const epic = (title: string, parent?: string) =>
  ({ type: "create", fields: { kind: "Epic", title, ...(parent ? { parent } : {}) } }) as WorkInput;
const choose = (coordinator: string | null | undefined, level: ReviewLevel | null = null) =>
  ({
    type: "level",
    level,
    ...(coordinator === undefined ? {} : { coordinator }),
  }) as WorkInput;
/** A session that sets a level and a coordinator for this work, four hours long. */
const session = (items: string[], level: ReviewLevel = "delegated", name = "Fixer") =>
  ({
    type: "session",
    action: {
      type: "start",
      objectives: ["Finish the package"],
      coordinator: { kind: "Agent", name },
      timeZone: "America/New_York",
      length: { type: "minutes", minutes: 240 },
      package: { level, items },
    },
  }) as WorkInput;
const during = (action: object) => ({ type: "session", action }) as WorkInput;
/** The level of an item and who closes it, as the clock of the bench stands. */
function standing(b: Bench, id: string) {
  const { p, standard, now: at } = b.state;
  const { items } = workspace(p);
  const { level, from, coordinator } = levelOf(p, b.item(id), items, goesBy(standard, +at));
  return [level, from, coordinator];
}

/* What is chosen, and where it holds */

test("a coordinator is chosen for all projects or for one, apart from the level", () => {
  const b = bench();
  const id = b.act(issue("Trim the oscillator"));
  expect(standing(b, id)).toEqual(["checkpoints", "hub", undefined]);
  b.state.standard = { level: "delegated", coordinator: "Planner" };
  expect(standing(b, id)).toEqual(["delegated", "default", "Planner"]);
  // The project has its own level, and still the coordinator of the other projects.
  b.act(choose(undefined, "checkpoints"));
  expect(standing(b, id)).toEqual(["checkpoints", "project", "Planner"]);
  b.act(choose("Radio lead", "checkpoints"));
  expect(standing(b, id)).toEqual(["checkpoints", "project", "Radio lead"]);
  // An entry that says nothing of the coordinator leaves it as it is.
  b.act(choose(undefined, "delegated"));
  expect(standing(b, id)).toEqual(["delegated", "project", "Radio lead"]);
  // And one that says nothing new of the level changes who coordinates.
  b.act(choose(null, "delegated"));
  expect(standing(b, id)).toEqual(["delegated", "project", "Planner"]);
  b.act(choose("Radio lead"));
  expect(standing(b, id)).toEqual(["delegated", "default", "Radio lead"]);
  expect(levelsIn(b.state.p)).toMatchObject({ own: undefined, coordinator: "Radio lead" });
});

test("an epic's level leaves who coordinates to the project, and in Hands-on no agent closes", () => {
  const b = bench();
  const audio = b.act(epic("Audio"));
  const id = b.act(issue("Trim the oscillator", { parent: audio }));
  b.act(choose("Planner", "checkpoints"));
  b.act({ type: "level", level: "delegated", capability: audio });
  expect(standing(b, id)).toEqual(["delegated", "area", "Planner"]);
  b.act({ type: "level", level: "hands-on", capability: audio });
  expect(standing(b, id)).toEqual(["hands-on", "area", undefined]);
});

test("only the owner chooses who coordinates, and a choice that changes nothing is refused", () => {
  const b = bench();
  const refused = (action: WorkInput, as?: As) => refusal(() => b.act(action, as)).why;
  expect(refused(choose("Coordinator"), asCoordinator)).toBe(levelWords.set);
  expect(refused(choose(null))).toBe(levelWords.same);
  b.act(choose("Planner"));
  expect(refused(choose("Planner"))).toBe(levelWords.same);
  expect(refused(choose(undefined))).toBe(levelWords.same);
  // Nor by an entry that only looks like the owner's: another author sets nothing.
  const last = b.state.p.history.at(-1);
  if (last) Object.assign(last, { actor: "Agent" });
  b.state.p = { ...b.state.p, id: crypto.randomUUID() };
  expect(levelsIn(b.state.p).coordinator).toBeUndefined();
});

test("a coordinator is a name, and is chosen for the project and never for an epic", () => {
  const parse = (action: object) =>
    workCommand.safeParse({
      projectId: crypto.randomUUID(),
      requestId: crypto.randomUUID(),
      expectedRevision: 1,
      action,
    }).success;
  const at = (more: object) => parse({ type: "level", level: "delegated", ...more });
  expect(at({ coordinator: "Planner" })).toBe(true);
  expect(at({ coordinator: null })).toBe(true);
  expect(at({ coordinator: "" })).toBe(false);
  expect(at({ coordinator: "x".repeat(81) })).toBe(false);
  expect(at({ coordinator: "Planner", capability: crypto.randomUUID() })).toBe(false);
  // A package needs an agent to close its work, and at most a few things in it.
  const ids = Array.from({ length: packageMost + 1 }, () => crypto.randomUUID());
  const starts = (items: string[], more: object = {}) => {
    const { action } = session(items) as Extract<WorkInput, { type: "session" }>;
    return parse({ type: "session", action: { ...action, ...more } });
  };
  expect(starts(ids.slice(1))).toBe(true);
  expect(starts(ids)).toBe(false);
  expect(starts([])).toBe(false);
  expect(starts([ids[0], ids[0]] as string[])).toBe(false);
  expect(starts(ids.slice(1), { coordinator: null })).toBe(false);
  expect(starts(ids.slice(1), { coordinator: { kind: "Human", name: "You" } })).toBe(false);
});

test("an agent's write to the settings leaves the coordinator alone, and so does a new level", async () => {
  const kept = { ...defaults(), review: { level: "delegated" as const, coordinator: "Planner" } };
  const write = (input: object, agent?: string) => configure(kept, input, [], () => {}, agent);
  // Taking the name out would give the choice away, whether an agent means to or not.
  for (const review of [{ level: "delegated" }, { level: "delegated", coordinator: "Builder" }])
    expect(refusal(() => write({ ...kept, review }, "Builder")).why).toBe(levelWords.set);
  const { review: _, ...rest } = kept;
  expect(write(rest, "Builder").review).toEqual(kept.review);
  expect(write(kept, "Builder").review).toEqual(kept.review);
  expect(write({ ...kept, review: { level: "checkpoints" } }).review).toEqual({
    level: "checkpoints",
  });
  // The page in Settings saves a level on top of what is there.
  let stored: Preferences = kept;
  const desk = {
    read: async () => stored,
    write: async (p: Preferences) => {
      stored = p;
      return p;
    },
  };
  await saveDefault(desk, { level: "delegated" }, "checkpoints");
  expect(stored.review).toEqual({ level: "checkpoints", coordinator: "Planner" });
});

/* A package of work in a session */

test("a session sets the level and who closes for its package, and for nothing else", () => {
  const b = bench();
  b.act(choose("Planner", "checkpoints"));
  const [audio, video] = ["Audio", "Video"].map((title) => b.act(epic(title)));
  const id = b.act(issue("Trim the oscillator", { parent: audio }));
  const step = b.act(issue("Pick a crystal", { kind: "Subtask", parent: id }));
  const beside = b.act(issue("Cut the trailer", { parent: video }));
  // An epic's own level doesn't reach in, however strict it is.
  b.act({ type: "level", level: "hands-on", capability: audio as string });
  b.act(session([audio as string]));
  for (const one of [audio, id, step])
    expect(standing(b, one as string)).toEqual(["delegated", "session", "Fixer"]);
  expect(standing(b, beside)).toEqual(["checkpoints", "project", "Planner"]);
  // Work that is added follows, and so does what is moved in or out.
  const added = b.act(issue("Hold the pitch", { parent: audio }));
  expect(standing(b, added)).toEqual(["delegated", "session", "Fixer"]);
  b.move(beside, { parent: audio });
  expect(standing(b, beside)).toEqual(["delegated", "session", "Fixer"]);
  b.move(beside, { parent: video });
  expect(standing(b, beside)).toEqual(["checkpoints", "project", "Planner"]);
  // Part of the project is Delegated for as long.
  const { p } = b.state;
  expect(partDelegated(p, goesBy(undefined, +now))).toBe(true);
  expect(partDelegated(p, goesBy(undefined, +later(4)))).toBe(false);
});

test("a package may be a few issues, and Hands-on there is Hands-on", () => {
  const b = bench();
  const [first, second, third] = ["Trim", "Tune", "Solder"].map((title) => b.act(issue(title)));
  b.act(session([first, second] as string[], "checkpoints"));
  expect(standing(b, first as string)).toEqual(["checkpoints", "session", "Fixer"]);
  expect(standing(b, second as string)).toEqual(["checkpoints", "session", "Fixer"]);
  expect(standing(b, third as string)).toEqual(["checkpoints", "hub", undefined]);
  const c = bench();
  const id = c.act(issue("Trim"));
  c.act(choose("Planner", "delegated"));
  c.act(session([id], "hands-on"));
  expect(standing(c, id)).toEqual(["hands-on", "session", undefined]);
});

test("a package is one epic or a few issues of the owner's, with something open in it", () => {
  const b = bench();
  const audio = b.act(epic("Audio"));
  const video = b.act(epic("Video"));
  const id = b.act(issue("Trim the oscillator"));
  const reported = b.act(issue("It hums", {}, { suggest: true, origin: "report" }), asBuilder);
  const wrong = (...items: string[]) => refusal(() => b.act(session(items)));
  expect(wrong(audio)).toEqual({ reason: "invalid", why: levelWords.packageDone });
  b.act(issue("Cut the trailer", { parent: video }));
  for (const items of [
    [video, id],
    [audio, video],
    [reported],
    [crypto.randomUUID()],
    [id, crypto.randomUUID()],
  ])
    expect(wrong(...items)).toEqual({ reason: "invalid", why: levelWords.package });
  b.move(id, { stage: "Done" });
  expect(wrong(id)).toEqual({ reason: "invalid", why: levelWords.packageDone });
  // An agent hears first that this isn't its to set.
  expect(refusal(() => b.act(session([video]), asCoordinator))).toMatchObject({
    reason: "forbidden",
  });
  b.act(session([video]));
  expect(projectSessions(b.state.p).size).toBe(1);
});

test("the package holds from the start to the end, paused or longer, and never changes", () => {
  const b = bench();
  const id = b.act(issue("Trim the oscillator"));
  b.act(choose("Planner", "checkpoints"));
  const s = b.act(session([id]));
  const own = ["checkpoints", "project", "Planner"];
  const its = ["delegated", "session", "Fixer"];
  const kept = () => projectSessions(b.state.p).get(s)?.package;
  b.state.now = later(1);
  b.act(during({ type: "pause", id: s }));
  expect(standing(b, id)).toEqual(its);
  b.state.now = later(2);
  b.act(during({ type: "resume", id: s }));
  expect(standing(b, id)).toEqual(its);
  // At the deadline the project's own settings hold, though nothing is written then.
  b.state.now = new Date(+later(4) - 1);
  expect(standing(b, id)).toEqual(its);
  b.state.now = later(4);
  expect(standing(b, id)).toEqual(own);
  b.state.now = later(3);
  const was = later(4).toISOString();
  b.act(during({ type: "extend", id: s, was, end: later(6).toISOString() }));
  b.state.now = later(5);
  expect(standing(b, id)).toEqual(its);
  expect(kept()).toEqual({ level: "delegated", items: [id] });
  b.act(during({ type: "finish", id: s }));
  expect(standing(b, id)).toEqual(own);
  expect(kept()).toEqual({ level: "delegated", items: [id] });
});

test("a clock set back opens no package again that Hub has written past", () => {
  const b = bench();
  const id = b.act(issue("Trim the oscillator"));
  b.act(session([id]));
  b.state.now = later(5);
  b.act({ type: "comment", id, note: "It's late" });
  expect(standing(b, id)).toEqual(["checkpoints", "hub", undefined]);
  // The clock goes back an hour before the deadline, and a write there doesn't make it younger.
  b.state.now = later(3);
  expect(standing(b, id)).toEqual(["checkpoints", "hub", undefined]);
  b.act({ type: "comment", id, note: "It's early" });
  expect(standing(b, id)).toEqual(["checkpoints", "hub", undefined]);
  // A clock set forward ends it early, and then right again changes nothing by itself.
  const c = bench();
  const one = c.act(issue("Trim the oscillator"));
  c.act(session([one]));
  c.state.now = later(30);
  expect(standing(c, one)).toEqual(["checkpoints", "hub", undefined]);
  c.state.now = later(1);
  expect(standing(c, one)).toEqual(["delegated", "session", "Fixer"]);
});

test("only the session that started last has a package that holds", () => {
  const b = bench();
  const [first, second] = ["Trim", "Tune"].map((title) => b.act(issue(title))) as [string, string];
  const s = b.act(session([first]));
  b.state.now = later(1);
  b.act(during({ type: "finish", id: s }));
  b.act(session([second], "delegated", "Tuner"));
  expect(standing(b, first)).toEqual(["checkpoints", "hub", undefined]);
  expect(standing(b, second)).toEqual(["delegated", "session", "Tuner"]);
});

test("a choice of levels says what it means without losing the package or the coordinator", () => {
  const b = bench();
  b.state.coordinator = true;
  const id = b.act(issue("Trim the oscillator"));
  b.act(choose("Planner", "checkpoints"));
  b.act(session([id]));
  b.deliver(id);
  // Whatever the project's level becomes, this work goes by the session.
  expect(
    waitingLine(b.state.p, { own: "hands-on", areas: {} }, undefined, b.state.now),
  ).toBeUndefined();
});

/* Who closes (the limit itself) */

const planner: As = { client: "p/plan", agent: "Planner", full: true };
/** A second session of the same access, and the same name under another one. */
const again: As = { client: "p/more", agent: "Planner", full: true };
const twin: As = { client: "q/twin", agent: "Planner", full: true };
const third: As = { client: "d/third", agent: "Third", full: true };
const builder: As = asBuilder;
const others = [builder, third, asCoordinator];
const tried = "Played it for an hour; tests pass";
const here = (...names: string[]) => names.map((name) => ({ name, sessions: [] }));
/** A project whose work only Planner closes, with Planner heard from, and Third as well. */
function led(level: ReviewLevel = "delegated", name = "Planner") {
  const b = bench();
  b.act(choose(name, level));
  b.state.coordinator = true;
  b.state.there = here(name, "Third");
  return b;
}
const claim = (b: Bench, id: string, as: As) =>
  b.act({ type: "claim", id, worker: { kind: "Agent", name: as.agent ?? "" } }, as);
const send = (b: Bench, id: string, as: As = builder, more: object = {}) => {
  claim(b, id, as);
  return b.act({ type: "review", id, note: "Ready", release: true, ...more } as WorkInput, as);
};
const close = (b: Bench, id: string, as: As, more: object = {}) =>
  b.act({ type: "close", id, note: tried, ...more } as WorkInput, as);
const pass = (b: Bench, id: string, request: string, as: As) =>
  b.act({ type: "answer", id, request, outcome: "approved" }, as);
const back = (b: Bench, id: string, as: As, more: object = {}) =>
  b.act({ type: "return", id, note: "It hums", ...more } as WorkInput, as);
/** Whom the open check of an item waits for. */
const waitsOn = (b: Bench, id: string) => {
  const r = openOn(b.state.p, id).find((one) => one.kind !== "decide");
  return r?.for?.kind === "Coordinator" ? "coordinator" : r?.for ? r.for.name : r && "owner";
};
const why = (run: () => unknown) => refusal(run).why;
const only = (name = "Planner") =>
  `Only ${name} or the owner closes work here. It's in review already, so go on with something else. If it isn't right, return it.`;
const row = (b: Bench, id: string, as: As) =>
  queueFor([b.state.p], as.agent ?? "", as.client, b.state.standard, +b.state.now, {
    full: true,
  }).find((one) => one.id === id);

test("only the coordinator or the owner closes what others finish, by every way there is", () => {
  for (const level of ["delegated", "checkpoints"] as const) {
    const b = led(level);
    const id = b.act(issue("Trim the oscillator"));
    const early = `Only Planner or the owner closes work here. Send it to review, then go on with something else.`;
    expect(why(() => b.move(id, { stage: "Done" }, third))).toBe(early);
    const request = send(b, id);
    expect(waitsOn(b, id)).toBe(level === "delegated" ? "coordinator" : "owner");
    for (const as of others) {
      expect(why(() => close(b, id, as))).toBe(only());
      expect(why(() => close(b, id, as, { request }))).toBe(only());
      expect(why(() => close(b, id, as, { doneBy: "Scout" }))).toBe(only());
      expect(why(() => b.move(id, { stage: "Done" }, as))).toBe(only());
    }
    // One who works on it now has no other way either.
    back(b, id, third);
    claim(b, id, third);
    expect(why(() => b.move(id, { stage: "Done" }, third))).toBe(early);
    b.act({ type: "release", id, note: "Not mine" }, third);
    const sent = send(b, id);
    close(b, id, planner, level === "delegated" ? { request: sent } : {});
    expect(b.item(id).stage).toBe("Done");
    expect(b.state.p.history.at(-1)?.work).toMatchObject({ type: "close", unchecked: true });
    // The owner always can.
    const second = b.act(issue("Tune the filter"));
    close(b, second, { client: "desktop-owner" }, { request: send(b, second) });
    expect(b.item(second).stage).toBe("Done");
  }
});

test("epics and milestones close by the same rule", () => {
  for (const kind of ["Epic", "Milestone"]) {
    const b = led("checkpoints");
    const id = b.act({ type: "create", fields: { kind, title: "Audio" } } as WorkInput);
    b.move(id, { stage: "Doing" }, builder);
    expect(why(() => b.move(id, { stage: "Done" }, third))).toMatch(/^Only Planner or the owner/);
    expect(why(() => b.move(id, { stage: "Done" }, builder))).toMatch(/^Only Planner or the owner/);
    send(b, id);
    b.move(id, { stage: "Done" }, planner);
    expect(b.item(id).stage).toBe("Done");
  }
});

test("changing the reviewer changes nobody who closes", () => {
  const b = led();
  const id = b.act(issue("Trim the oscillator"));
  // An agent names itself, or another, before the work is sent and after.
  b.move(id, { reviewer: { kind: "Agent", name: "Third" } }, third);
  const request = send(b, id);
  expect(waitsOn(b, id)).toBe("coordinator");
  expect(why(() => close(b, id, third, { request }))).toBe(only());
  expect(why(() => pass(b, id, request, third))).toBe(
    "This waits for Planner, so only Planner or the owner settles it. Go on with something else, or return it if it isn't right.",
  );
  b.move(id, { reviewer: { kind: "Agent", name: "Coordinator" } }, third);
  expect(why(() => close(b, id, asCoordinator))).toBe(only());
  close(b, id, planner, { request });
  expect(b.item(id).stage).toBe("Done");
  // A person it names is the owner's to ask, so then no agent closes it.
  const second = b.act(issue("Tune the filter"));
  b.move(second, { reviewer: { kind: "Human", name: "Ann" } }, third);
  send(b, second);
  expect(waitsOn(b, second)).toBe("owner");
  expect(why(() => close(b, second, planner))).toMatch(/^This names Ann to check it/);
});

test("a review that was open for another agent is no way round, and holds the coordinator up no longer", () => {
  const b = bench();
  b.act(choose(undefined, "delegated"));
  b.state.coordinator = true;
  const [first, second] = ["Trim", "Tune"].map((title) => {
    const id = b.act(issue(title, { reviewer: { kind: "Agent", name: "Third" } }));
    return [id, send(b, id)] as const;
  }) as [readonly [string, string], readonly [string, string]];
  expect(waitsOn(b, first[0])).toBe("Third");
  b.act(choose("Planner", "delegated"));
  b.state.there = here("Planner", "Third");
  expect(why(() => close(b, first[0], third, { request: first[1] }))).toBe(only());
  // Its yes takes the work to the owner, and never to Done.
  pass(b, first[0], first[1], third);
  expect([b.item(first[0]).stage, waitsOn(b, first[0])]).toEqual(["Review", "owner"]);
  // Planner finds the other one in its queue, and needn't wait for Third.
  expect(row(b, second[0], planner)?.review).toMatchObject({ request: second[1] });
  expect(row(b, second[0], third)?.review).toBeUndefined();
  expect(why(() => close(b, second[0], planner))).toBe(
    `A review by Third is still open. You needn't wait for it: close this with close, passing that review's ID as request: ${second[1]}.`,
  );
  // Another that is asked for on top ends with the close too.
  const more = b.act(
    { type: "ask", id: second[0], kind: "review", for: "Coordinator", note: "Look too" },
    third,
  );
  close(b, second[0], planner, { request: second[1] });
  expect(b.item(second[0]).stage).toBe("Done");
  expect(b.request(more).resolution).toMatchObject({ outcome: "ended", why: "closed" });
});

test("a similar name is another agent", () => {
  const b = led();
  const id = b.act(issue("Trim the oscillator"));
  const request = send(b, id);
  for (const agent of ["planner", "PLANNER", "Planner 2", "Planner.", "Plаnner", "Pla nner"]) {
    const as: As = { client: `x/${agent.length}`, agent, full: true };
    expect(why(() => close(b, id, as, { request }))).toBe(only());
  }
});

test("a second session of the coordinator is the coordinator, and checks nothing the first one did", () => {
  const b = led();
  const id = b.act(issue("Trim the oscillator"));
  send(b, id, planner);
  // It goes to the owner at once, and to no other agent.
  expect(waitsOn(b, id)).toBe("owner");
  for (const as of [planner, again, twin]) {
    expect(why(() => close(b, id, as))).toBe(
      "Work can't be closed by the agent that did it. If a helper of yours did it, check it, then close it with the helper's name in doneBy. If you did it yourself, leave it to the owner.",
    );
  }
  expect(why(() => close(b, id, third))).toBe(only());
  // Where no one is chosen, a second session is an agent of its own in Delegated, as before.
  const c = bench();
  c.act(choose(undefined, "delegated"));
  c.state.coordinator = true;
  const same = c.act(issue("Trim the oscillator"));
  const request = send(c, same, planner);
  close(c, same, again, { request });
  expect(c.item(same).stage).toBe("Done");
});

test("what the coordinator had a part in comes to the owner, also in Checkpoints and in Builder's name", () => {
  for (const level of ["delegated", "checkpoints"] as const) {
    const b = led(level);
    const id = b.act(issue("Trim the oscillator"));
    claim(b, id, planner);
    b.act(
      { type: "handoff", id, worker: { kind: "Agent", name: "Builder" }, note: "Half" },
      planner,
    );
    send(b, id);
    expect(waitsOn(b, id)).toBe("owner");
    expect(why(() => close(b, id, planner))).toMatch(/^Work can't be closed by the agent that did/);
  }
});

test("on its word that a helper did it the coordinator closes what it sent, and only in Delegated", () => {
  const b = led();
  const id = b.act(issue("Trim the oscillator"));
  send(b, id, planner);
  expect(row(b, id, planner)?.review).toEqual({
    by: "Planner (agent, plan)",
    own: true,
    says: waitsSays.ownWithOwner,
  });
  close(b, id, again, { doneBy: "Scout" });
  expect(b.state.p.history.at(-1)?.work).toMatchObject({ unchecked: true, doneBy: "Scout" });
  const c = led("checkpoints");
  const other = c.act(issue("Trim the oscillator"));
  send(c, other, planner);
  expect(refusal(() => close(c, other, planner, { doneBy: "Scout" }))).toMatchObject({
    reason: "invalid",
  });
  expect(row(c, other, planner)?.review).toBeUndefined();
});

test("work that is finished while the coordinator is away is the owner's at once, and the coordinator may still be first", () => {
  const b = led();
  b.state.there = here("Third", "planner");
  const id = b.act(issue("Trim the oscillator"));
  send(b, id);
  expect(waitsOn(b, id)).toBe("owner");
  expect(why(() => close(b, id, third))).toBe(only());
  b.state.there = here("Planner");
  expect(row(b, id, planner)?.review).toMatchObject({ says: waitsSays.first });
  close(b, id, planner);
  expect(b.item(id).stage).toBe("Done");
  // Before Hub has said who is there it is nobody, and the owner sees the work.
  b.state.there = undefined;
  const second = b.act(issue("Tune the filter"));
  send(b, second);
  expect(waitsOn(b, second)).toBe("owner");
});

test("any other agent sends work back, and passes none on to the owner past the coordinator", () => {
  const b = led();
  const id = b.act(issue("Trim the oscillator"));
  const first = send(b, id);
  back(b, id, third, { request: first });
  expect(b.item(id).stage).toBe("Doing");
  expect(b.request(first).resolution).toMatchObject({ outcome: "changes" });
  const next = send(b, id);
  for (const as of [builder, third])
    expect(refusal(() => pass(b, id, next, as)).reason).toBe("forbidden");
  // Who did it may take it back as well, which is no verdict.
  back(b, id, builder, { request: next });
  expect(b.request(next).resolution).toMatchObject({ outcome: "ended", why: "returned" });
  // The coordinator leaves it to the owner when it can't tell, and then no agent closes it.
  const last = send(b, id);
  pass(b, id, last, planner);
  expect(waitsOn(b, id)).toBe("owner");
  expect(why(() => close(b, id, planner))).toMatch(/^Planner left this to the owner/);
});

test("once the choice changes, the new coordinator finds what waits, and the old one closes nothing", () => {
  const b = led();
  const id = b.act(issue("Trim the oscillator"));
  const request = send(b, id);
  expect(row(b, id, planner)?.review?.request).toBe(request);
  expect(row(b, id, third)?.review).toBeUndefined();
  b.act(choose("Third", "delegated"));
  expect(row(b, id, planner)?.review).toBeUndefined();
  expect(row(b, id, third)?.review?.request).toBe(request);
  expect(why(() => close(b, id, planner, { request }))).toBe(only("Third"));
  close(b, id, third, { request });
  expect(b.item(id).stage).toBe("Done");
  // With nobody chosen it is any agent with full access again.
  const second = b.act(issue("Tune the filter"));
  const waits = send(b, second);
  b.act(choose(null, "delegated"));
  for (const as of [planner, third]) expect(row(b, second, as)?.review?.request).toBe(waits);
  close(b, second, asCoordinator, { request: waits });
});

test("chosen after it did the work, an agent says that a helper did it or hands it to the owner", () => {
  const b = led();
  const [first, second] = ["Trim", "Tune"].map((title) => b.act(issue(title))) as [string, string];
  const [one, two] = [send(b, first, third), send(b, second, third)];
  b.act(choose("Third", "delegated"));
  expect(row(b, first, third)?.review).toMatchObject({
    own: true,
    says: `${waitsSays.ownLead} Pass request: ${one}.`,
  });
  expect(why(() => close(b, first, third, { request: one }))).toBe(
    `Work can't be closed by the agent that did it. If a helper of yours did it, check it, then close it with the helper's name in doneBy. If you did it yourself, hand it to the owner with answer and approved, for request ${one}.`,
  );
  close(b, first, third, { request: one, doneBy: "Scout" });
  pass(b, second, two, third);
  expect(waitsOn(b, second)).toBe("owner");
  // Handed over it is theirs, also on that agent's word.
  expect(refusal(() => close(b, second, third, { doneBy: "Scout" })).reason).toBe("forbidden");
});

test("the owner's own marks and Hands-on come before the coordinator", () => {
  const b = led();
  const id = b.act(issue("Trim the oscillator", {}, { ownerCheck: true }));
  send(b, id);
  expect(waitsOn(b, id)).toBe("owner");
  expect(why(() => close(b, id, planner))).toBe("The owner wants to check this item themselves.");
  const risky = b.act(issue("Move the data"));
  send(b, risky, builder, { concerns: ["security"] });
  expect(waitsOn(b, risky)).toBe("owner");
  expect(refusal(() => close(b, risky, planner)).reason).toBe("forbidden");
  const c = led("hands-on");
  const strict = c.act(issue("Trim the oscillator"));
  c.move(strict, { stage: "Review" });
  for (const as of [planner, third])
    expect(why(() => close(c, strict, as))).toMatch(/^The owner checks everything here themselves/);
});

test("the coordinator settles a check past the claim of whoever did the work, and nobody else does", () => {
  const b = led();
  const id = b.act(issue("Trim the oscillator"));
  claim(b, id, builder);
  const request = b.act({ type: "review", id, note: "Ready" }, builder);
  expect(why(() => close(b, id, third, { request }))).toBe(only());
  expect(refusal(() => close(b, id, planner)).reason).toBe("claimed");
  close(b, id, planner, { request });
  expect(b.item(id)).toMatchObject({ stage: "Done", lease: null });
});

test("an agent's own steps and the bugs the owner files by sending work back still close when they're fixed", () => {
  const b = led();
  const id = b.act(issue("Trim the oscillator"));
  claim(b, id, builder);
  const step = b.act(
    issue(
      "Pick a crystal",
      { kind: "Subtask", parent: id },
      { creator: { kind: "Agent", name: "Builder" } },
    ),
    builder,
  );
  send(b, step);
  expect(b.item(step).stage).toBe("Done");
  // The work above it is as closed to its agent as before.
  expect(why(() => b.move(id, { stage: "Done" }, builder))).toMatch(/^Only Planner or the owner/);
  const request = b.act({ type: "review", id, note: "Ready", release: true }, builder);
  pass(b, id, request, planner);
  const verify = openOn(b.state.p, id)[0]?.id;
  const bug = crypto.randomUUID();
  b.act({ type: "return", id, request: verify, note: "It hums", bug: { id: bug, title: "Hum" } });
  send(b, bug);
  expect(b.item(bug).stage).toBe("Done");
  expect(why(() => b.move(id, { stage: "Done" }, builder))).toMatch(/^Only Planner or the owner/);
});

/* Moving work */

const moves = (key: string) => `This would change who may close ${key}. Only the owner does that.`;
test("no agent moves work to another coordinator, and the owner moves anything", () => {
  const b = led("checkpoints");
  const [audio, video, docs] = ["Audio", "Video", "Docs"].map((t) => b.act(epic(t))) as string[];
  const inside = b.act(issue("Trim the oscillator", { parent: audio }));
  const outside = b.act(issue("Cut the trailer", { parent: video }));
  b.act(session([audio as string], "checkpoints"));
  for (const as of [planner, third, { client: "f/fix", agent: "Fixer", full: true }]) {
    expect(why(() => b.move(outside, { parent: audio }, as))).toBe(moves("PS-5"));
    expect(why(() => b.move(inside, { parent: video }, as))).toBe(moves("PS-4"));
    expect(why(() => b.move(inside, { parent: null }, as))).toBe(moves("PS-4"));
    const groom = {
      type: "groom",
      id: outside,
      change: { field: "parent", from: video, to: audio },
      note: "Belongs there",
    };
    expect(why(() => b.act(groom as WorkInput, as))).toBe(moves("PS-5"));
  }
  // Within the package or outside it, work moves as before, and into Hands-on it may go.
  b.move(outside, { parent: docs }, third);
  b.act({ type: "level", level: "hands-on", capability: docs as string });
  const other = b.act(issue("Print the box", { parent: video }));
  b.move(other, { parent: docs }, third);
  // New work may be filed under the epic, and then it is the session's.
  const filed = b.act(issue("Hold the pitch", { parent: audio }), third);
  expect(standing(b, filed)).toEqual(["checkpoints", "session", "Fixer"]);
  b.move(inside, { parent: video });
  expect(standing(b, inside)).toEqual(["checkpoints", "project", "Planner"]);
  // Once the session is over nothing keeps them apart.
  b.state.now = later(4);
  b.move(filed, { parent: video }, third);
});

test("moving work and closing it in one write goes past neither coordinator", () => {
  const b = led("checkpoints");
  const audio = b.act(epic("Audio"));
  b.act(issue("Hold the pitch", { parent: audio }));
  const id = b.act(issue("Trim the oscillator"));
  b.act(session([audio], "checkpoints"));
  const fixer: As = { client: "f/fix", agent: "Fixer", full: true };
  send(b, id);
  const both = { stage: "Done", parent: audio };
  expect(why(() => b.move(id, both, fixer))).toBe(only());
  expect(why(() => b.move(id, both, planner))).toBe(only("Fixer"));
});

test("a coordinator puts a report under another coordinator's work only by leaving it to the owner", () => {
  const b = led();
  const audio = b.act(epic("Audio"));
  b.act(issue("Hold the pitch", { parent: audio }));
  const bug = b.act(issue("It hums", {}, { suggest: true, origin: "report" }), builder);
  b.act(session([audio]));
  const accept = { type: "triage", id: bug, outcome: "accept", under: audio, note: "It's audio" };
  b.act(accept as WorkInput, planner);
  // Left to the owner, with what the agent would do.
  expect(b.item(bug).suggestion).toBe("open");
  expect(b.state.p.history.at(-1)?.work).toMatchObject({ triage: { advice: true, left: true } });
  b.act({ type: "triage", id: bug, outcome: "accept", under: audio } as WorkInput);
  expect(standing(b, bug)).toEqual(["delegated", "session", "Fixer"]);
});

test("what waits in triage is sorted as before, and that closes nothing", () => {
  const b = led();
  const report = (title: string) =>
    b.act(issue(title, {}, { suggest: true, origin: "report" }), builder);
  const [same, dropped] = [report("It hums"), report("It hums a lot")];
  const into = b.act(issue("Stop the hum"));
  // Any agent with full access that didn't report it, chosen or not.
  b.act({ type: "triage", id: same, outcome: "merge", into, note: "The same" }, third);
  b.act({ type: "triage", id: dropped, outcome: "drop", note: "Twice" }, third);
  for (const id of [same, dropped])
    expect(b.item(id)).toMatchObject({ stage: "To do", suggestion: "dismissed" });
  expect(b.item(into).stage).toBe("To do");
});

/* Finished work that nobody had accepted */

test("taking in work that was done already counts as closing it, whoever is chosen", () => {
  const legacy = (b: Bench) => {
    const id = b.act(issue("It hums", {}, { suggest: true, origin: "report" }), builder);
    // From before B64 an agent could finish what waited in triage.
    b.early(id, () => {
      send(b, id);
      b.act({ type: "close", id, request: openOn(b.state.p, id)[0]?.id } as WorkInput);
    });
    expect(b.item(id)).toMatchObject({ stage: "Done", suggestion: "open" });
    return id;
  };
  const accept = (id: string) =>
    ({ type: "triage", id, outcome: "accept", note: "It's fixed" }) as WorkInput;
  const b = led();
  const id = legacy(b);
  expect(why(() => b.act(accept(id), third))).toBe(
    "This is done already, so accepting it would close it. Only Planner or the owner does that here.",
  );
  b.act(accept(id), planner);
  expect(b.item(id)).toMatchObject({ stage: "Done", suggestion: "accepted" });
  expect(b.state.p.history.at(-1)?.work).toMatchObject({ unchecked: true });
  // With nobody chosen another agent may, and not the one that did the work.
  const c = bench();
  c.act(choose(undefined, "delegated"));
  const own = legacy(c);
  // Reported by Builder and built by Third, who then says it is worth having.
  expect(why(() => c.act(accept(own), { ...builder, full: true }))).toBeDefined();
  c.act(accept(own), third);
  expect(c.item(own).suggestion).toBe("accepted");
});

/* While a session runs */

test("a check that waits when the session ends stays open and follows the project", () => {
  const b = bench();
  b.act(choose("Planner", "checkpoints"));
  const id = b.act(issue("Trim the oscillator"));
  b.act(session([id]));
  b.state.there = here("Fixer", "Planner");
  const fixer: As = { client: "f/fix", agent: "Fixer", full: true };
  const request = send(b, id);
  expect(waitsOn(b, id)).toBe("coordinator");
  expect(why(() => close(b, id, planner, { request }))).toBe(only("Fixer"));
  expect(row(b, id, fixer)?.review?.request).toBe(request);
  // Nothing is written at the deadline, and from then on Planner may close it if it's small.
  b.state.now = later(4);
  expect(openOn(b.state.p, id).map((r) => r.id)).toEqual([request]);
  expect(why(() => close(b, id, fixer, { request }))).toBe(only());
  expect(row(b, id, fixer)?.review).toBeUndefined();
  expect(row(b, id, planner)?.review).toMatchObject({ request });
  close(b, id, planner, { request });
  expect(b.item(id).stage).toBe("Done");
});

test("a close that was on its way when the owner finished the session is stale", async () => {
  const c = await catalog(
    ":memory:",
    () => true,
    () => here("Fixer"),
  );
  const id = c.act(issue("Trim the oscillator"));
  const s = c.act(session([id]));
  c.act({ type: "claim", id, worker: { kind: "Agent", name: "Builder" } }, builder);
  const request = c.act({ type: "review", id, note: "Ready", release: true }, builder);
  const read = c.get().revision;
  c.act(during({ type: "finish", id: s }));
  const fixer: As = { client: "f/fix", agent: "Fixer", full: true };
  const shut = { type: "close", id, request, note: tried } as WorkInput;
  expect(refusal(() => c.send(shut, fixer, undefined, read))).toEqual({ conflict: "stale" });
  c.store.close();
});

test("a stored catalog judges by who it has heard from", async () => {
  let there = here("Planner");
  const c = await catalog(
    ":memory:",
    () => true,
    () => there,
  );
  c.act(choose("Planner", "delegated"));
  const goes = (title: string) => {
    const id = c.act(issue(title));
    c.act({ type: "claim", id, worker: { kind: "Agent", name: "Builder" } }, builder);
    c.act({ type: "review", id, note: "Ready", release: true }, builder);
    return openOn(c.get(), id)[0]?.for?.kind ?? "owner";
  };
  expect(goes("Trim")).toBe("Coordinator");
  there = here("Third");
  expect(goes("Tune")).toBe("owner");
  c.store.close();
});

/* Storage */

test("schema 37 backs up schema 36 for rollback, there and back, and converts nothing", async () => {
  const dir = temp();
  const path = join(dir, "catalog.sqlite");
  const c = await catalog(path);
  const id = c.act(issue("Trim the oscillator"));
  c.act({ type: "level", level: "delegated" });
  c.store.configure({ ...c.store.preferences(), review: { level: "hands-on" } }, undefined);
  const original = c.get();
  const prefs = c.store.preferences();
  c.store.close();
  const version = (file: string, set?: number) => {
    const db = new DatabaseSync(file);
    try {
      if (set) db.exec(`PRAGMA user_version=${set}`);
      return db.prepare("PRAGMA user_version").get()?.user_version;
    } finally {
      db.close();
    }
  };
  const backups = () => readdirSync(`${path}.backups`).filter((n) => n.includes("-migration-"));
  try {
    version(path, 36);
    const upgraded = await openCatalog(path);
    try {
      expect(upgraded.get(c.id)).toEqual(original);
      expect(upgraded.preferences()).toEqual(prefs);
      const send = (action: WorkInput) =>
        upgraded.work(
          {
            projectId: c.id,
            requestId: crypto.randomUUID(),
            expectedRevision: upgraded.get(c.id)?.revision,
            action,
          },
          "desktop-owner",
        );
      // Now it has what an older build can't read.
      send(choose("Planner", "delegated"));
      send(session([id]));
      upgraded.configure(
        { ...upgraded.preferences(), review: { level: "delegated", coordinator: "Planner" } },
        undefined,
      );
    } finally {
      upgraded.close();
    }
    expect(version(path)).toBe(37);
    expect(backups()).toHaveLength(1);
    const backup = join(`${path}.backups`, backups()[0] as string);
    const manifest = JSON.parse(readFileSync(join(backup, "manifest.json"), "utf8"));
    expect(manifest).toMatchObject({ schema: 36 });
    // Back: the copy from before the upgrade is the old catalog, whole.
    const restored = join(dir, "restored");
    restoreBackup(backup, restored);
    const old = join(restored, "catalog.sqlite");
    expect(version(old)).toBe(36);
    const rolled = await openCatalog(old);
    expect(rolled.get(c.id)).toEqual(original);
    expect(rolled.preferences()).toEqual(prefs);
    rolled.close();
    // And the newer one opens again as it was left, without another copy.
    const again = await openCatalog(path);
    expect(levelsIn(again.get(c.id) as typeof original).coordinator).toBe("Planner");
    expect(again.preferences().review).toEqual({ level: "delegated", coordinator: "Planner" });
    again.close();
    expect(backups()).toHaveLength(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an export names the coordinator and the package", async () => {
  const dir = temp();
  const path = join(dir, "catalog.sqlite");
  const c = await catalog(path);
  const id = c.act(issue("Trim the oscillator"));
  c.act(choose("Planner", "delegated"));
  c.act(session([id]));
  c.store.close();
  try {
    const out = join(dir, "export");
    await exportCatalog(dir, out);
    const markdown = readdirSync(out).find((n) => n.endsWith(".md")) as string;
    const text = readFileSync(join(out, markdown), "utf8");
    expect(text).toContain('coordinator · "Planner"');
    expect(text).toContain(`"package":{"level":"delegated","items":["${id}"]}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a session's record keeps a package only with the agent that closes its work", () => {
  const b = bench();
  const id = b.act(issue("Trim the oscillator"));
  const s = b.act(session([id]));
  const stored = projectSessions(b.state.p).get(s);
  expect(workSession.safeParse(stored).success).toBe(true);
  expect(workSession.safeParse({ ...stored, coordinator: null }).success).toBe(false);
});
