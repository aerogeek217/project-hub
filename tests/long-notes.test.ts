import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test } from "vitest";
import { notesRequest, type Project } from "../packages/contracts";
import { lastOf, reportsOn } from "../packages/core/agentsPage";
import { cutText } from "../packages/core/checks";
import { changeAt, dispatch, historySince } from "../packages/core/clients";
import { lastReport } from "../packages/core/issueStands";
import { shortHistory } from "../packages/core/known";
import { cutIn, noteOn, startOf, uncut, wholeNotes, withNotes } from "../packages/core/notes";
import { workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { resaved } from "./fixtures/saved";

/*
 * The saved state has only the start of an agent's long claims and reports (B160, PH-66). Whoever
 * shows or sends one, or looks for a word in it, gets all of it, a page at a time.
 */
let dir = "";
let path = "";
let store: Awaited<ReturnType<typeof openCatalog>>;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "notes-"));
  path = join(dir, "catalog.sqlite");
  store = await openCatalog(path);
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const uuid = () => crypto.randomUUID();
/** A note of so many characters, whose last word is found nowhere else. */
const long = (first: string, last: string, length = 900) => {
  const text = `${first}. ${"The hinge moves, and the door shuts. ".repeat(100)}`;
  return `${text.slice(0, length - 1 - last.length)} ${last}`;
};
const as = (session: string) => `g/${session}`;
function made() {
  const fields = { title: "Shed", key: "SH" };
  const { id: projectId } = store.save({
    ...{ version: 2, requestId: uuid(), expectedRevision: 0, fields },
  });
  const act = (action: object, agent?: string, client = "desktop-owner") => {
    const [requestId, expectedRevision] = [uuid(), store.get(projectId)?.revision];
    const p = store.work({ projectId, requestId, expectedRevision, action }, client, agent);
    return { id: requestId, revision: p.revision, p };
  };
  const worker = (name: string) => ({ kind: "Agent", name });
  const issue = act({ type: "create", fields: { kind: "Issue", title: "Door" } }).id;
  // Timed, so that Hub says how each one's part in it ended (PH-3).
  const session = act({
    type: "session",
    action: {
      ...{ type: "start", objectives: ["Hang the door"], coordinator: null, timeZone: "UTC" },
      length: { type: "minutes", minutes: 240 },
    },
  }).id;
  const terms = { session, objective: "Hang it", verification: "It shuts", minutes: 60 };
  act({ type: "assign", id: issue, to: worker("Builder"), was: null, terms });
  const notes = {
    claim: long("I hang the door", "kingfisher"),
    first: long("The hinges are on", "sandpiper"),
    second: long("The door is in", "woodpecker", 2_500),
    release: long("Someone else has to go on", "nuthatch"),
  };
  const by = ["Builder", as("one")] as const;
  const at = {
    claim: act({ type: "claim", id: issue, worker: worker("Builder"), note: notes.claim }, ...by)
      .revision,
    first: act({ type: "progress", id: issue, note: notes.first }, ...by).revision,
    second: act({ type: "progress", id: issue, note: notes.second }, ...by).revision,
  };
  return { projectId, issue, act, notes, at, by, worker };
}
/** The same project as its history has it, with every note whole. */
function fromHistory(id: string) {
  const db = new DatabaseSync(path);
  const rows = db.prepare("SELECT record FROM history WHERE projectId=? ORDER BY revision").all(id);
  db.close();
  const history = rows.map((row) => JSON.parse(String(row.record)));
  return { ...(store.get(id) as Project), history } as Project;
}
type Reply = Record<string, unknown>;
const ask = (
  projectId: string,
  operation: string,
  payload: object,
  session = "two",
  name = "Lead",
) =>
  dispatch(
    store,
    { client: as(session), projectId, write: true, full: true, name },
    { schemaVersion: 1, requestId: "f0000000-0000-4000-8000-000000000000", operation, payload },
  ) as Reply;

test("only long claims and reports of agents are cut, and none that a rule reads", () => {
  const { projectId, issue, act, notes, at, by, worker } = made();
  const text = long("The same words", "end");
  const kept = [
    act({ type: "comment", id: issue, note: text }, ...by),
    act({ type: "progress", id: issue, note: text.slice(0, 350) }, ...by),
    act({ type: "release", id: issue, note: text }, ...by),
    // The owner's own are never cut, whatever they do.
    act({ type: "claim", id: issue, worker: { kind: "Human", name: "Owner" }, note: text }),
    act({ type: "progress", id: issue, note: text }),
    act({ type: "handoff", id: issue, worker: worker("Builder"), note: text }),
  ].map(({ revision }) => revision);
  const p = store.get(projectId) as Project;
  expect(cutIn(p.history)).toEqual([at.claim, at.first, at.second]);
  for (const revision of kept)
    expect(noteOn(p.history[revision - 1] as never)).toHaveLength(
      revision === kept[1] ? 350 : text.length,
    );
  const note = noteOn(p.history[at.first - 1] as never);
  expect(note).toEqual({ start: notes.first.slice(0, 300), length: 900 });
  // Taken for a whole one it is refused, so that nobody goes on with half of it.
  expect(() => uncut(note)).toThrow("Only the start");
  expect(startOf(note)).toBe(`${notes.first.slice(0, 300).trimEnd()}\u2026`);
  // The history has all of them, and with them the project is as it was written.
  expect(withNotes(p, store.notes)).toEqual(fromHistory(projectId));
});

test("a letter of two halves isn't cut in the middle", () => {
  const { projectId, issue, act, by } = made();
  const { revision } = act(
    { type: "progress", id: issue, note: `${"x".repeat(299)}\u{1F6AA}${"y".repeat(100)}` },
    ...by,
  );
  const p = store.get(projectId) as Project;
  expect(noteOn(p.history[revision - 1] as never)).toEqual({ start: "x".repeat(299), length: 401 });
});

test("an agent reads the whole of each, by its revision and as the newest one", () => {
  const { projectId, issue, notes, at } = made();
  const whole = (revision: number) =>
    (ask(projectId, "inspect", { id: issue, revision }).note as Reply).note;
  expect([at.claim, at.first, at.second].map(whole)).toEqual([
    ...[notes.claim, notes.first, notes.second],
  ]);
  const { activity } = ask(projectId, "inspect", { id: issue }) as { activity: Reply[] };
  // The newest is there at length, and the others with what shows whether to read them (B171).
  expect(activity.map(({ note, cut, length }) => [String(note).length, cut, length])).toEqual([
    [200, true, 900],
    [200, true, 900],
    [1_500, true, 2_500],
  ]);
  expect(activity[2]?.note).toBe(notes.second.slice(0, 1_500));
  const p = store.get(projectId) as Project;
  expect(changeAt(p, at.second, store.notes)).toMatchObject({ note: notes.second });
});

test("what a project and an issue say is the same from the saved state as from the history", () => {
  const { projectId, issue, act, at, by, worker, notes } = made();
  // Another one takes over, so the first one's hold ended with a note.
  act({ type: "release", id: issue, note: notes.release }, ...by);
  const claim = { type: "claim", id: issue, worker: worker("Mender") };
  act({ ...claim, note: long("I go on", "treecreeper") }, "Mender", as("three"));
  const p = store.get(projectId) as Project;
  const whole = fromHistory(projectId);
  expect(cutIn(p.history)).toHaveLength(4);
  expect(cutIn(whole.history)).toEqual([]);
  const none = () => {
    throw Error("Nothing is cut here");
  };
  for (const older of [true, false])
    expect(historySince(p, 0, store.notes, 50, older)).toEqual(
      historySince(whole, 0, none, 50, older),
    );
  for (const { revision } of p.history)
    expect(changeAt(p, revision, store.notes)).toEqual(changeAt(whole, revision, none));
  expect(shortHistory(p, () => false)).toEqual(shortHistory(whole, () => false));
  const [item, of] = [workspace(p).items.get(issue), workspace(whole).items.get(issue)];
  for (const name of ["Builder", "Mender"]) {
    expect(lastOf([p], { name })).toEqual(lastOf([whole], { name }));
    expect(reportsOn(p, item as never, { name })).toEqual(reportsOn(whole, of as never, { name }));
  }
  // The page reads the rest of this one by its revision.
  const last = lastReport(p, issue);
  expect(last).toMatchObject({ revision: at.second, note: { length: notes.second.length } });
  expect(lastReport(whole, issue)).toEqual({ ...last, note: notes.second });
});

test("the feed and what became of an assignment have the note at length", () => {
  const { projectId, issue, act, by, worker, notes } = made();
  act({ type: "release", id: issue, note: notes.release }, ...by);
  const note = long("I go on", "treecreeper", 1_400);
  act({ type: "claim", id: issue, worker: worker("Mender"), note }, "Mender", as("three"));
  const inspected = ask(projectId, "inspect", { id: issue }) as { assignment?: Reply };
  const fed = ask(projectId, "feed", {}) as { events: Reply[] };
  const asWhole = JSON.stringify([inspected, fed]);
  // The same questions once more, answered from the history alone.
  store.differ(projectId, 1);
  const again = [ask(projectId, "inspect", { id: issue }), ask(projectId, "feed", {})];
  expect(cutIn((store.get(projectId) as Project).history)).toEqual([]);
  expect(JSON.stringify(again)).toBe(asWhole);
  store.rebuildState(projectId);
});

test("a search finds the last word of every note, and says where it is", () => {
  const { projectId, at } = made();
  for (const [word, revision] of [
    ["kingfisher", at.claim],
    ["sandpiper", at.first],
    ["woodpecker", at.second],
  ] as const) {
    const found = ask(projectId, "search", { words: word }) as { results: Reply[]; count: number };
    expect(JSON.stringify(found)).toContain(word);
    expect(JSON.stringify(found)).toContain(`"revision":${revision}`);
  }
  expect(ask(projectId, "search", { words: "nuthatch" })).toMatchObject({ count: 0 });
});

test("the export has every note whole", async () => {
  const { projectId, notes } = made();
  const p = fromHistory(projectId);
  store.close();
  await exportCatalog(dir, join(dir, "export"));
  const data = readFileSync(join(dir, "export", "projects.json"), "utf8");
  for (const note of [notes.claim, notes.first, notes.second]) expect(data).toContain(note);
  expect(JSON.parse(data).projects[0].history).toEqual(p.history);
  store = await openCatalog(path);
});

test("the window asks for 50 at a time, and only for notes", () => {
  const { projectId, at, notes } = made();
  const revisions = Array.from({ length: 50 }, (_, n) => n + 1);
  expect(notesRequest.safeParse({ projectId, revisions }).success).toBe(true);
  for (const wrong of [[], [...revisions, 51], [0], ["1"], undefined])
    expect(notesRequest.safeParse({ projectId, revisions: wrong }).success).toBe(false);
  const read = store.notes(projectId, revisions);
  expect(read.get(at.second)).toBe(notes.second);
  // An entry without a note has none, and a project that isn't in Hub has nothing.
  expect([...read.keys()]).toEqual([at.claim, at.first, at.second]);
  expect(store.notes("nobody", revisions).size).toBe(0);
  store.remove(projectId);
  expect(store.notes(projectId, revisions).size).toBe(0);
});

test("a note that goes on from another start than the state has says that they differ", () => {
  const { projectId, at, notes } = made();
  const db = new DatabaseSync(path);
  db.prepare(
    "UPDATE history SET record=json_set(record,'$.work.note',?) WHERE projectId=? AND revision=?",
  ).run("Something else", projectId, at.first);
  db.close();
  expect(store.differs()).toEqual([]);
  expect(store.notes(projectId, [at.first]).get(at.first)).toBe("Something else");
  expect(store.differs()).toEqual([{ id: projectId, title: "Shed", changed: true }]);
  expect(notes.first).not.toBe("Something else");
});

test("a note that is gone from the history isn't made up from its start", () => {
  const { projectId, issue, at } = made();
  const p = store.get(projectId) as Project;
  const db = new DatabaseSync(path);
  db.prepare("DELETE FROM history WHERE projectId=? AND revision=?").run(projectId, at.first);
  db.close();
  expect(store.differs()).toEqual([]);
  expect(store.notes(projectId, [at.claim, at.first]).has(at.first)).toBe(false);
  // The state has more of the project than the history now, so it goes on from that.
  expect(store.differs()).toEqual([{ id: projectId, title: "Shed", damaged: true }]);
  expect(store.get(projectId)?.revision).toBe(p.revision);
  const entry = p.history[at.first - 1] as Project["history"][number];
  expect(() => wholeNotes(p, [entry], () => new Map())(entry)).toThrow("Only the start");
  const answer = ask(projectId, "inspect", { id: issue, revision: at.first });
  expect(answer).toMatchObject({ ok: false, reason: "internal" });
});

test("a note with spaces around it, as an old history can have, is read as the contract has it", async () => {
  const { projectId, at, notes } = made();
  store.close();
  const db = new DatabaseSync(path);
  db.prepare(
    "UPDATE history SET record=json_set(record,'$.work.note',?) WHERE projectId=? AND revision=?",
  ).run(`  ${notes.first}\n`, projectId, at.first);
  db.close();
  resaved(path);
  store = await openCatalog(path);
  expect(store.notes(projectId, [at.first]).get(at.first)).toBe(notes.first);
  expect(store.differs()).toEqual([]);
});

test("nobody writes a cut note into a history", () => {
  const { projectId, issue, act, by } = made();
  const note = { start: "Half", length: 900 };
  expect(() => act({ type: "progress", id: issue, note }, ...by)).toThrow();
  const before = store.get(projectId)?.revision;
  expect(fromHistory(projectId).history).toHaveLength(before ?? 0);
});

test("what shows of a cut note is what shows of the whole one", () => {
  for (const line of ["One line that goes on. ", "Several\nlines\n\n\nof it. "]) {
    const whole = line.repeat(60).trim();
    expect(cutText(whole.slice(0, 300), 280, 4, true)).toBe(cutText(whole, 280, 4));
  }
});
