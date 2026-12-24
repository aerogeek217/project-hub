import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { packageMost } from "../packages/contracts/levels";
import { defaults, type Preferences } from "../packages/contracts/preferences";
import { type ReviewLevel, type WorkInput, workCommand } from "../packages/contracts/work";
import { workSession } from "../packages/contracts/workSession";
import { saveDefault, waitingLine } from "../packages/core/levelPage";
import { levelOf, levelsIn, levelWords, partDelegated } from "../packages/core/levels";
import { configure } from "../packages/core/preferences";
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
