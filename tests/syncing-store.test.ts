import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Preferences } from "../packages/contracts/preferences";
import { Doubtful } from "../packages/core/arriving";
import { sameLists } from "../packages/core/preferences";
import { listSince, revisionsOf } from "../packages/core/since";
import { Apart, SyncClosed, Waiting } from "../packages/core/syncing";
import { workspace } from "../packages/core/work";
import { newComputerKey } from "../packages/platform/signing";
import { exportCatalog } from "../packages/sqlite/export";
import { fitsHistory } from "../packages/sqlite/send";
import type { Draft } from "../packages/sqlite/synced";
import { allRows } from "./fixtures/builds";
import { accessOf, type Computer, computerAt, home, linked, uuid } from "./fixtures/syncing";

/* What a computer keeps of the projects that sync, and how it writes to them (B106, PH-23). */
let dir = "";
const open: Computer[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hub-syncs-"));
});
afterEach(() => {
  for (const { store } of open.splice(0)) store.close();
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});
const file = (name: string) => join(dir, `${name}.sqlite`);
async function computer(name: string, me = newComputerKey()) {
  const one = await computerAt(file(name), me);
  open.push(one);
  return one;
}
/** Hub is gone and starts again with what is on the disk. */
async function again(one: Computer) {
  one.store.close();
  open.splice(open.indexOf(one), 1);
  const back = await computerAt(one.path, one.me);
  open.push(back);
  return back;
}
const one = <T>(all: readonly T[]): T => {
  const [first] = all;
  if (!first || all.length > 1) throw Error(`There are ${all.length}`);
  return first;
};
const syncTables = /^(sync|synced|cloud)_/;
/** All that is in a catalog but for what only a project that syncs has. */
const restOf = ({ path }: Computer) =>
  Object.fromEntries(allRows(path).filter(([name]) => !syncTables.test(name)));
/** Everything that somebody does to a project, each with the IDs that it was given. */
function deeds({ id, item, check, topic }: ReturnType<Computer["project"]>) {
  const ids = Array.from({ length: 20 }, uuid);
  const n = (i: number) => ids[i] as string;
  const owner = { type: "start", kind: "update" };
  /** The same request says the same, also when the project went on. */
  let at: Record<string, number> = {};
  const changes = (hub: Computer, requestId: string, fields: object) => {
    at = { [requestId]: hub.get(id).revision, ...at };
    const expectedRevision = at[requestId] as number;
    hub.store.save({ version: 2, requestId, id, expectedRevision, fields });
  };
  return {
    "the owner files an issue": (hub: Computer) =>
      hub.work(
        id,
        { type: "create", fields: { kind: "Issue", title: "Paint it" } },
        undefined,
        n(0),
      ),
    "an agent takes it": (hub: Computer) =>
      hub.work(
        id,
        { type: "claim", id: n(0), note: "Mine", worker: { kind: "Agent", name: "Painter" } },
        "Painter",
        n(1),
      ),
    "and asks something": (hub: Computer) =>
      hub.work(
        id,
        {
          ...{ type: "ask", id: n(0), kind: "decide", blocks: true },
          decide: {
            question: "Red or green?",
            options: [{ title: "Red" }, { title: "Green" }],
            fallback: "Red",
          },
        },
        "Painter",
        n(2),
      ),
    "the owner approves what is done": (hub: Computer) =>
      hub.work(id, { type: "close", id: item, request: check, note: "Fine" }, undefined, n(3)),
    "somebody writes in a topic": (hub: Computer) =>
      hub.says(id, topic, { type: "reply", body: "It is dry." }, "Builder", n(4)),
    "and starts one": (hub: Computer) =>
      hub.says(id, null, { ...owner, subject: "Dust", body: "Wipe it." }, undefined, n(5)),
    "the project gets another name": (hub: Computer) => changes(hub, n(6), { title: "Gate" }),
    "and another short name": (hub: Computer) => changes(hub, n(7), { title: "Gate", key: "GATE" }),
  };
}

test("a write counts once the server has it, and does what it does in a project that doesn't sync", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-02-03T10:00:00Z") });
  const first = await computer("alone");
  const made = first.project("Garden shed", "GS");
  const { id } = made;
  first.store.close();
  open.splice(0);
  copyFileSync(file("alone"), file("syncs"));
  const [alone, syncs] = [await computer("alone"), await computer("syncs")];
  syncs.syncs(id);
  expect(restOf(syncs)).toEqual(restOf(alone));

  for (const [what, run] of Object.entries(deeds(made))) {
    vi.setSystemTime(Date.now() + 60_000);
    const before = restOf(syncs);
    const { draft } = syncs.sync.attempt(() => run(syncs));
    if (!draft) throw Error(`${what}: nothing would go`);
    // Until the server has it nothing of it is there, and nobody can see that it was tried.
    expect(restOf(syncs), what).toEqual(before);
    expect(syncs.get(id), what).toEqual(alone.get(id));
    syncs.holds(draft);
    expect(restOf(syncs), what).toEqual(before);
    syncs.sync.settle(id);
    run(alone);
    expect(restOf(syncs), what).toEqual(restOf(alone));
    expect(syncs.get(id), what).toEqual(alone.get(id));
    expect(syncs.at(id)).toEqual(draft.to);
    // The same request once more changes nothing, and nothing goes.
    expect(syncs.sync.attempt(() => run(syncs)).draft, what).toBeUndefined();
  }
  fits(syncs, id);
});

test("nothing goes for a project that doesn't sync, and it's saved at once", async () => {
  const hub = await computer("one");
  const [a, b] = [hub.project("Garden shed", "GS"), hub.project("Boat", "BO")];
  const did = hub.sync.attempt(() =>
    hub.work(b.id, { type: "close", id: b.item, request: b.check, note: "Fine" }),
  );
  expect(did.draft).toBeUndefined();
  hub.syncs(a.id);
  const { revision } = hub.get(b.id);
  expect(
    hub.sync.attempt(() => hub.says(b.id, b.topic, { type: "reply", body: "Yes" })).draft,
  ).toBeUndefined();
  hub.sync.attempt(() =>
    hub.work(b.id, { type: "create", fields: { kind: "Issue", title: "Sail" } }),
  );
  expect(hub.get(b.id).revision).toBe(revision + 1);
  // One that syncs can't be changed in any other way than that.
  const files = { type: "create", fields: { kind: "Issue", title: "Paint" } };
  expect(() => hub.work(a.id, files)).toThrow("without the server");
  expect(() => hub.says(a.id, a.topic, { type: "reply", body: "Yes" })).toThrow(
    "without the server",
  );
});

test("Hub can stop at any moment of a change, and has it once or not at all", async () => {
  let hub = await computer("one");
  const { id, item, check } = hub.project("Garden shed", "GS");
  hub.syncs(id);
  const requestId = uuid();
  const close = { type: "close", id: item, request: check, note: "Fine" };
  const act = () => hub.work(id, close, undefined, requestId);
  const before = [restOf(hub), hub.get(id)];

  // It was tried, and nothing was sent.
  const tried = hub.sync.attempt(act).draft as Draft;
  hub = await again(hub);
  expect([restOf(hub), hub.get(id)]).toEqual(before);
  expect(hub.sync.waiting()).toEqual([]);

  // It was signed and may be on the server. Nobody else can write to the project until that is clear,
  // and the same request again isn't a new one.
  hub.holds(tried);
  const sent = hub.sync.held(id);
  hub = await again(hub);
  expect([restOf(hub), hub.get(id)]).toEqual(before);
  expect(hub.sync.waiting()).toEqual([id]);
  expect(hub.sync.held(id)).toEqual(sent);
  expect(() => hub.sync.attempt(act)).toThrow(Waiting);
  const other = () => hub.work(id, { type: "create", fields: { kind: "Issue", title: "Sail" } });
  expect(() => hub.sync.attempt(other)).toThrow(Waiting);
  // Also where whoever wrote it made an answer of that.
  const caught = () => {
    try {
      other();
    } catch {
      return "refused";
    }
  };
  expect(() => hub.sync.attempt(caught)).toThrow(Waiting);
  // Who asks can be told why.
  const why = new SyncClosed(id, "unsure");
  expect(() => hub.sync.attempt(other, why)).toThrow(why);
  expect(hub.sync.attempt(caught, why).result).toBe("refused");

  // The server had it. Something stops in the middle of writing it here, and none of it is there.
  const stops = (table: string, when = "INSERT") => {
    const db = new DatabaseSync(hub.path);
    db.exec(`CREATE TRIGGER stop BEFORE ${when} ON ${table} BEGIN SELECT RAISE(ABORT,'stop'); END`);
    db.close();
  };
  const goesOn = () => {
    const db = new DatabaseSync(hub.path);
    db.exec("DROP TRIGGER stop");
    db.close();
  };
  for (const [table, when] of [
    ["history"],
    ["state", "UPDATE"],
    ["synced_text"],
    ["synced_range"],
    ["synced_project", "UPDATE"],
    ["sync_pending", "DELETE"],
  ] as const) {
    stops(table, when);
    expect(() => hub.sync.settle(id), table).toThrow("stop");
    goesOn();
    expect([restOf(hub), hub.get(id)], table).toEqual(before);
    expect(hub.sync.held(id), table).toEqual(sent);
  }
  hub.sync.settle(id);
  hub = await again(hub);
  expect(hub.sync.waiting()).toEqual([]);
  expect(hub.get(id).revision).toBe(sent?.adding.to.revision);
  expect(hub.sync.attempt(act).draft).toBeUndefined();
});

/** Whether what Hub saved of a project is what its history gives. */
function fits({ path }: Computer, id: string) {
  const db = new DatabaseSync(path);
  fitsHistory(db, id);
  db.close();
}
/** What another computer has to have the same, but for what belongs to each. */
const seenBy = (hub: Computer, id: string) => {
  const { locations: _, ...p } = hub.get(id);
  return p;
};
/** Everything that a computer keeps for itself, by what it may say of where things are. */
const secrets = (hub: Computer) => {
  const db = new DatabaseSync(hub.path, { readOnly: true });
  const secret = JSON.parse(String(db.prepare("SELECT record FROM sync_own").get()?.record)).secret;
  db.close();
  return [home, "Pat Example", ...["Builder", "Painter"].map(accessOf), secret];
};

test("another computer gets all of it, and each has what the other did", async () => {
  const [desk, tower] = [await computer("desk"), await computer("tower")];
  const made = desk.project("Garden shed", "GS");
  const { id, topic } = made;
  desk.syncs(id);
  const given = desk.gives(id);
  for (const secret of secrets(desk)) expect(JSON.stringify(given)).not.toContain(secret);
  tower.takes(id, given, [desk.me]);
  expect(tower.at(id)).toEqual(desk.at(id));
  expect(tower.gives(id)).toEqual(given);
  expect(tower.get(id).locations).toEqual([]);
  const strip = (hub: Computer) => {
    const { history, ...p } = seenBy(hub, id);
    return { ...p, history: history.map(({ session: _, location: __, ...one }) => one) };
  };
  // An access goes under another name, and where the folder is stays. The rest is the same.
  expect(strip(tower).title).toBe("Garden shed");
  expect(strip(tower).history.length).toBe(strip(desk).history.length);
  expect(workspace(tower.get(id)).items.get(made.item)?.stage).toBe("Review");

  // What one does the other takes in, in both directions and with everything in its place.
  // An agent goes on with its work where it took it.
  for (const [i, run] of Object.values(deeds(made)).entries()) {
    const [from, to] = [1, 2, 4, 7].includes(i) ? [tower, desk] : [desk, tower];
    const at = to.at(id);
    from.through(() => run(from));
    const news = from.gives(id, at);
    for (const secret of secrets(from)) expect(JSON.stringify(news)).not.toContain(secret);
    to.takes(id, news, [from.me]);
    expect(to.at(id)).toEqual(from.at(id));
  }
  expect(desk.gives(id)).toEqual(tower.gives(id));
  expect(desk.get(id).title).toBe("Gate");
  expect([desk.get(id).key, tower.get(id).key]).toEqual(["GATE", "GATE"]);
  // The one that has the folder still has it, and reads its paths and accesses as they are.
  expect(desk.get(id).locations).toHaveLength(1);
  expect(JSON.stringify(desk.get(id).history)).toContain("hinge.png");
  expect(JSON.stringify(tower.get(id).history)).not.toContain("hinge.png");
  const said = (hub: Computer) =>
    hub.store.discussions(id, topic)[0]?.map((entry) => ("body" in entry ? entry.body : ""));
  expect(said(tower)).toEqual(said(desk));
  for (const hub of [desk, tower]) fits(hub, id);
  // Hub starts again, and nothing of it depended on what was in its memory.
  const after = [seenBy(desk, id), seenBy(tower, id)];
  const [a, b] = [await again(desk), await again(tower)];
  expect([seenBy(a, id), seenBy(b, id)]).toEqual(after);
});

test("what doesn't fit changes nothing", async () => {
  const [desk, tower] = [await computer("desk"), await computer("tower")];
  const { id, topic } = desk.project("Garden shed", "GS");
  desk.syncs(id);
  tower.takes(id, desk.gives(id), [desk.me]);
  const before = allRows(tower.path);
  const at = tower.at(id);
  desk.through(() => desk.says(id, topic, { type: "reply", body: "One" }));
  const good = desk.gives(id, at);
  const [text = ""] = good.messages;
  const [, entry] = JSON.parse(text);
  const { chained } = await import("../packages/platform/signing");
  const signed = (message: string) => {
    const from = tower.sync.syncedAt(id)?.at;
    if (!from) throw Error("It doesn't sync");
    const to = { ...from, said: from.said + 1, saidChain: chained(from.saidChain, message) };
    const { copied, of } = tower.sync.syncedAt(id) ?? {};
    if (!copied || !of) throw Error("It doesn't sync");
    const place = ({ revision, said }: typeof from): [number, number] => [revision, said];
    const range = { from: place(from), to: place(to), format: 49 };
    const by = desk.signs(id)(of, from, to, 49);
    const written = [{ ...range, ...by }];
    return { copy: copied, at: to, entries: [], messages: [message], written };
  };
  const refused = (message: string) => {
    expect(() => tower.takes(id, signed(message), [desk.me])).toThrow(Doubtful);
    expect(allRows(tower.path)).toEqual(before);
  };
  // In a topic that isn't there, with an ID that is, and in a place that is taken.
  refused(JSON.stringify([uuid(), entry]));
  const [had = ""] = desk.gives(id).messages;
  refused(JSON.stringify([topic, { ...entry, id: JSON.parse(had)[1].id }]));
  refused(JSON.stringify([topic, { ...entry, revision: 1 }]));
  tower.takes(id, good, [desk.me]);
  expect(tower.at(id)).toEqual(desk.at(id));
});

test("a change of the owner's lists goes to each project that syncs, one at a time", async () => {
  const hub = await computer("one");
  const [a, b, c] = [
    hub.project("Garden shed", "GS"),
    hub.project("Boat", "BO"),
    hub.project("Kite", "KI"),
  ];
  for (const { id } of [a, b]) hub.syncs(id);
  const now = hub.store.preferences();
  const old = one(now.statuses.filter(({ id }) => id === hub.get(a.id).status));
  const [to] = now.statuses.filter(({ id }) => id !== old.id);
  const statuses = now.statuses.filter(({ id }) => id !== old.id);
  const retired = [
    ...now.retired,
    { group: "statuses", id: old.id, name: old.name, replacement: to?.id },
  ];
  const next = { ...now, statuses, retired, defaultStatus: to?.id };
  const all = () => [a, b, c].map(({ id }) => hub.get(id).status);
  const had = all();
  // The server took the first and wasn't there for the second. Nothing else changed until then.
  const { draft } = hub.sync.attempt(() => hub.store.configure(next, undefined));
  if (!draft) throw Error("Nothing would go");
  expect(draft.whole).toBe(false);
  hub.holds(draft);
  hub.sync.settle(draft.id);
  expect(all().filter((status) => status === to?.id)).toHaveLength(1);
  expect(all().filter((status, i) => status === had[i])).toHaveLength(2);
  expect(hub.store.preferences()).toEqual(now);

  // The lists and the project that doesn't sync are saved last, once every other one is there.
  const { result, sent } = hub.through(() => hub.store.configure(next, undefined));
  expect(sent.map(({ id, whole }) => [id === draft.id, whole])).toEqual([[false, false]]);
  expect(all()).toEqual([to?.id, to?.id, to?.id]);
  expect(hub.store.preferences()).toEqual(result);
  for (const { id } of [a, b, c]) fits(hub, id);
});

/** The lists with one status in place of another, as Settings gives them. */
function without(now: Preferences, id: string, replacement: string) {
  const { name } = one(now.statuses.filter((row) => row.id === id));
  const retired = [...now.retired, { group: "statuses" as const, id, name, replacement }];
  return { ...now, retired, statuses: now.statuses.filter((row) => row.id !== id) };
}

test("the lists of another computer are taken over, and nothing loses what it needs", async () => {
  const [desk, tower] = [await computer("desk"), await computer("tower")];
  const numbered = (n: number) => ({ n, hash: "A".repeat(43) });
  // Each has a type that the other one doesn't, both with the same name, and one that nobody uses.
  const [bug, fault, spare] = [uuid(), uuid(), uuid()] as [string, string, string];
  const type = (id: string, name: string) => ({ id, name, color: "#218467", semantic: "Issue" });
  const has = (hub: typeof desk, ...rows: ReturnType<typeof type>[]) => {
    const now = hub.store.preferences();
    return hub.store.configure({ ...now, kinds: [...now.kinds, ...rows] }, undefined);
  };
  const theirs = has(desk, type(bug, "Fault"));
  has(tower, type(fault, "fault"), type(spare, "Spare"));
  const { id } = tower.project("Kite", "KI");
  tower.work(id, { type: "create", fields: { kind: "Issue", kindId: fault, title: "Rip" } });
  const was = tower.store.preferences();

  const now = tower.store.takeLists(theirs, numbered(3));
  const named = (row: string) => now.kinds.find((kind) => kind.id === row)?.name;
  expect([named(bug), named(fault), named(spare)]).toEqual(["Fault", "fault 2", undefined]);
  expect(now.revision).toBe(was.revision + 1);
  // One more than there, so the server has to hear of it.
  expect(tower.sync.ownLists()).toEqual({ lists: numbered(3), changed: true });
  // With all of these it is the owner's choice, and the unused one stays.
  expect(tower.store.takeLists(theirs, numbered(3)).kinds).toHaveLength(now.kinds.length);
  const all = desk.store.takeLists(was, numbered(4), true);
  expect(all.kinds.filter((kind) => [bug, fault, spare].includes(kind.id))).toHaveLength(3);
  // Taken once more the other way, both have the same, and nothing is left to say.
  tower.store.takeLists(all, numbered(5));
  expect(tower.sync.ownLists()).toEqual({ lists: numbered(5) });
  expect(sameLists(tower.store.preferences(), all)).toBe(true);
  // A change of the owner's says so again.
  has(tower, type(uuid(), "Chore"));
  expect(tower.sync.ownLists()).toEqual({ lists: numbered(5), changed: true });
});

test("a status that was replaced while a project was somewhere else is replaced once it's here", async () => {
  const [desk, tower] = [await computer("desk"), await computer("tower")];
  const numbered = { n: 2, hash: "A".repeat(43) };
  const [far, near] = [desk.project("Garden shed", "GS"), desk.project("Boat", "BO")];
  desk.syncs(far.id);
  desk.sync.stands(far.id, {
    mode: "away",
    home: { key: tower.me.key, name: "Tower", at: Date.now() },
  });
  const old = desk.get(far.id).status;
  const [to, last] = desk.store.preferences().statuses.flatMap((s) => (s.id === old ? [] : [s.id]));
  if (!to || !last) throw Error("There are too few statuses");
  desk.store.configure(
    { ...without(desk.store.preferences(), old, to), defaultStatus: to },
    undefined,
  );
  expect([far, near].map(({ id }) => desk.get(id).status)).toEqual([old, to]);
  expect(desk.store.unfit()).toEqual([]);
  desk.store.refits(far.id);
  expect(desk.get(far.id).status).toBe(old);
  // By the time it's back that one has been replaced as well.
  desk.store.configure(
    { ...without(desk.store.preferences(), to, last), defaultStatus: last },
    undefined,
  );
  desk.sync.stands(far.id, { mode: "on", home: undefined });
  expect(desk.store.unfit()).toEqual([far.id]);
  const { sent } = desk.through(() => desk.store.refits(far.id));
  expect(sent.map(({ id }) => id)).toEqual([far.id]);
  expect([far, near].map(({ id }) => desk.get(id).status)).toEqual([last, last]);
  expect(desk.store.unfit()).toEqual([]);

  // On another computer the same comes with the lists.
  const kite = tower.project("Kite", "KI");
  tower.store.takeLists(desk.store.preferences(), numbered);
  for (const id of tower.store.unfit()) tower.store.refits(id);
  expect(tower.get(kite.id).status).toBe(last);
  expect(tower.sync.ownLists()).toEqual({ lists: numbered });
  for (const { id } of [far, near]) fits(desk, id);
  fits(tower, kite.id);
});

test("an idea that goes into a project that syncs is in one of both, and nobody else moves it", async () => {
  const hub = await computer("one");
  const { id } = hub.project("Garden shed", "GS");
  hub.syncs(id);
  const idea = uuid();
  const plan = (action: object, requestId = uuid()) =>
    hub.store.plan({ requestId, expected: hub.store.planning().length, action }, undefined);
  await plan({ type: "idea", title: "Lamp", category: "Home", prompt: "", text: "Warm" }, idea);
  const before = [hub.get(id), hub.store.planning()];
  const input = {
    ...{ requestId: uuid(), expected: 1 },
    action: { type: "move", ideaId: idea, projectId: id },
  };
  const { result, draft } = hub.sync.attempt(() => hub.store.plan(input, undefined));
  if (!draft) throw Error("Nothing would go");
  const entry = await result;
  expect([hub.get(id), hub.store.planning()]).toEqual(before);
  hub.holds(draft);
  // While that is on its way no other entry can take its number.
  const other = { type: "idea", title: "Rug", category: "Home", prompt: "", text: "Soft" };
  await expect((async () => hub.sync.attempt(() => plan(other)).result)()).rejects.toThrow(Waiting);
  hub.sync.settle(id);
  expect(hub.store.planning().at(-1)).toEqual(entry);
  expect(hub.get(id).history.at(-1)?.work).toMatchObject({ item: { title: "Lamp" } });
  expect(await hub.store.plan(input, undefined)).toEqual(entry);
  await hub.sync.attempt(() => plan(other)).result;
  expect(hub.store.planning()).toHaveLength(3);
});

test("two projects can have a message with the same ID, and neither hears of the other", async () => {
  const [desk, tower] = [await computer("desk"), await computer("tower")];
  const [a, b] = [desk.project("Garden shed", "GS"), tower.project("Boat", "BO")];
  // Whoever has the server chooses the IDs, so a topic of one project comes with those of another.
  const mine = tower.store.discussions(b.id, b.topic)[0] ?? [];
  const said = desk.store.discussions(a.id, a.topic)[0] ?? [];
  expect(said.length).toBe(mine.length);
  const db = new DatabaseSync(desk.path);
  db.exec("PRAGMA foreign_keys=OFF");
  for (const [i, { id }] of said.entries()) {
    const to = mine[i]?.id as string;
    const record = JSON.stringify(said[i]).replaceAll(id, to).replaceAll(a.topic, b.topic);
    db.prepare(
      "UPDATE discussion SET requestId=?,discussionId=?,record=? WHERE projectId=? AND requestId=?",
    ).run(to, b.topic, record, a.id, id);
  }
  db.close();
  const from = await again(desk);
  from.syncs(a.id);
  const own = [tower.get(b.id), tower.store.discussions(b.id)];
  tower.store.receive(b.id, "owner", [{ discussion: b.topic, entry: b.topic, revision: 1 }]);
  const receipts = tower.store.receipts(b.id);
  tower.takes(a.id, from.gives(a.id), [from.me]);

  // Each has its topic with its messages, and what was read in one wasn't in the other.
  const bodies = (id: string) =>
    tower.store.discussions(id, b.topic).map((all) => all.map(({ id }) => id));
  expect(bodies(a.id)).toEqual([mine.map(({ id }) => id)]);
  expect([tower.get(b.id), tower.store.discussions(b.id)]).toEqual(own);
  expect(tower.store.receipts(b.id)).toEqual(receipts);
  expect(tower.store.receipts(a.id)).toEqual([]);
  tower.store.receive(a.id, "owner", [{ discussion: b.topic, entry: b.topic, revision: 1 }]);
  expect(tower.store.receipts(a.id)).toHaveLength(1);
  // An answer goes to the topic of the project that it's in.
  tower.says(b.id, b.topic, { type: "reply", body: "In the boat" });
  tower.through(() => tower.says(a.id, b.topic, { type: "reply", body: "In the shed" }));
  const last = (id: string) => tower.store.discussions(id, b.topic)[0]?.at(-1);
  expect(last(a.id)).toMatchObject({ body: "In the shed", revision: said.length + 1 });
  expect(last(b.id)).toMatchObject({ body: "In the boat", revision: said.length + 1 });
  // A request with the ID of a message that came is no request that was sent before.
  expect(() =>
    tower.says(
      b.id,
      null,
      { type: "start", kind: "update", subject: "A", body: "B" },
      undefined,
      last(a.id)?.id,
    ),
  ).toThrow("Conflict");
  // And taking one back to an earlier point leaves the other as it is.
  const kept = [tower.store.discussions(b.id), tower.store.receipts(b.id)];
  tower.sync.cut(a.id, { revision: tower.at(a.id).revision, said: 0 });
  expect(tower.store.discussions(a.id)).toEqual([]);
  expect([tower.store.discussions(b.id), tower.store.receipts(b.id)]).toEqual(kept);
});

describe("a backup from before the first sync, in a version that leaves out other paths (PH-173)", () => {
  /** Only a computer that knows the folder takes this for a whole path. */
  const [folder, path] = ["/opt/things/shed", "opt/things/shed/hinge.png"];
  /** The desk before it synced, and the server's copy, which one of the two knew the folder for. */
  async function restored(when: "sent" | "back") {
    const first = await computer("first");
    const { id, topic } = first.project("Gate", "GA");
    const fields = { kind: "Issue", title: "Oil it", resources: [path, "src"] };
    const item = first.work(id, { type: "create", fields });
    first.work(id, { type: "claim", id: item, note: "Mine", worker: builder }, "Builder");
    first.work(id, { type: "review", id: item, note: "Done", candidate: path }, "Builder");
    first.store.close();
    open.splice(open.indexOf(first), 1);
    copyFileSync(file("first"), file("back"));
    const [desk, back] = [await computer("first", first.me), await computer("back", first.me)];
    linked((when === "sent" ? desk : back).store, folder);
    desk.syncs(id);
    return { desk, back, id, item, topic };
  }
  const builder = { kind: "Agent", name: "Builder" };

  test.each(["sent", "back"] as const)("goes on without a question (%s)", async (when) => {
    const { desk, back, id, item } = await restored(when);
    const texts = JSON.stringify(desk.gives(id).entries);
    expect(texts.includes(path)).toBe(when === "back");
    back.takes(id, desk.gives(id));
    expect(back.gives(id)).toEqual(desk.gives(id));
    fits(back, id);
    // It reads as before here, and the next change goes to the other one as usual.
    const mine = () => workspace(back.get(id)).items.get(item);
    expect(mine()).toMatchObject({ resources: [path, "src"], candidate: path });
    back.through(() => back.work(id, { type: "comment", id: item, note: "Fine" }));
    desk.takes(id, back.gives(id, desk.at(id)));
    expect(desk.at(id)).toEqual(back.at(id));
  });

  test("still asks where something else differs", async () => {
    const { desk, back, id, item } = await restored("sent");
    const got = desk.gives(id);
    const at = got.entries.findIndex((text) => text.includes('"title":"Oil it"'));
    const left = /a path on another computer, left out by Hub \([0-9a-f]{16}\)/;
    const changes: [string | RegExp, string][] = [
      ['"title":"Oil it"', '"title":"Paint it"'],
      ['"src"', '"docs"'],
      [left, "opt/things/shed/other.png"],
      [left, `See $&`],
      // It stands for a path, and there is none here.
      ['"src"', `"${left.exec(got.entries[at] ?? "")?.[0]}"`],
    ];
    for (const [was, is] of changes) {
      const entries = got.entries.map((text, i) => (i === at ? text.replace(was, is) : text));
      expect(entries[at]).not.toBe(got.entries[at]);
      const come = () =>
        back.sync.arrive(id, { ...got, entries, mode: "on" }, { entries: [], messages: [] });
      expect(come, is).toThrow(expect.objectContaining({ same: { revision: at, ...counted } }));
    }
    back.work(id, { type: "comment", id: item, note: "Only here" });
    expect(() => back.takes(id, got)).toThrow(Apart);
    expect(back.sync.syncedAt(id)).toBeUndefined();
  });
  const counted = { said: 2, isAll: false };
});

test("where both went on, the owner can take what the server has in place of the rest", async () => {
  const [desk, tower] = [await computer("desk"), await computer("tower")];
  const { id, topic } = desk.project("Garden shed", "GS");
  desk.syncs(id);
  tower.takes(id, desk.gives(id), [desk.me]);
  const alike = { revision: tower.at(id).revision, said: tower.at(id).said };
  const files = (hub: Computer, title: string) =>
    hub.through(() => hub.work(id, { type: "create", fields: { kind: "Issue", title } }));
  files(desk, "Paint");
  desk.through(() => desk.says(id, topic, { type: "reply", body: "From the desk" }));
  for (const title of ["Screws", "Glue"]) files(tower, title);
  tower.through(() => tower.says(id, topic, { type: "reply", body: "From the tower" }));

  const { entries, messages } = desk.gives(id);
  expect(tower.sync.alike(id, entries, messages)).toEqual({ ...alike, isAll: false });
  tower.sync.cut(id, alike);
  fits(tower, id);
  expect(tower.at(id)).toMatchObject(alike);
  expect(tower.get(id).revision).toBe(alike.revision);
  tower.takes(id, desk.gives(id, alike), [desk.me]);
  fits(tower, id);
  expect(tower.gives(id)).toEqual(desk.gives(id));
  const titles = [...workspace(tower.get(id)).items.values()].map(({ title }) => title);
  expect(titles).toContain("Paint");
  expect(titles).not.toContain("Glue");
  expect(tower.store.discussions(id, topic)[0]?.at(-1)).toMatchObject({ body: "From the desk" });
  // It goes on from there.
  files(tower, "Glue");
  desk.takes(id, tower.gives(id, desk.at(id)), [tower.me]);
  expect(desk.at(id)).toEqual(tower.at(id));
});

test("a project that is here alone goes on, and what was written meanwhile goes later", async () => {
  const [desk, tower] = [await computer("desk"), await computer("tower")];
  const { id, topic } = desk.project("Garden shed", "GS");
  desk.syncs(id);
  tower.takes(id, desk.gives(id), [desk.me]);
  desk.sync.stands(id, { mode: "here" });
  tower.sync.stands(id, { mode: "away" });
  // The other one can only be read, whoever asks.
  const files = { type: "create", fields: { kind: "Issue", title: "Paint" } };
  expect(() => tower.sync.attempt(() => tower.work(id, files))).toThrow(SyncClosed);
  expect(() =>
    tower.sync.attempt(() => tower.says(id, topic, { type: "reply", body: "No" })),
  ).toThrow(SyncClosed);
  expect(tower.sync.isHereAlone(id)).toBe(false);
  expect(desk.sync.isHereAlone(id)).toBe(true);

  const at = tower.at(id);
  expect(desk.sync.attempt(() => desk.work(id, files)).draft).toBeUndefined();
  desk.says(id, topic, { type: "reply", body: "Alone" });
  while (desk.sync.extend(id, desk.signs(id)));
  desk.sync.stands(id, { mode: "on" });
  tower.takes(id, desk.gives(id, at), [desk.me]);
  expect(tower.at(id)).toEqual(desk.at(id));
  expect(tower.sync.attempt(() => tower.work(id, files)).draft).toBeDefined();
});

test("every table that a write may change can be written again from what was changed", async () => {
  const hub = await computer("one");
  const db = new DatabaseSync(hub.path, { readOnly: true });
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'project_search%'",
    )
    .all()
    .map(({ name }) => String(name));
  // SQLite leaves a table without a primary key out of a changeset, and says nothing.
  const without = tables.filter(
    (name) => !db.prepare("SELECT 1 FROM pragma_table_info(?) WHERE pk>0").get(name),
  );
  db.close();
  expect(without).toEqual([]);
});

test("an export has a project that syncs as it is here, and nothing of what goes under other names", async () => {
  const hub = await computer("desk");
  const { id, item } = hub.project("Garden shed", "GS");
  hub.syncs(id);
  hub.sync.allowCloud(id, { item });
  const alias = hub.sync.aliasFor(accessOf("Builder"));
  mkdirSync(file("profile"));
  copyFileSync(hub.path, join(file("profile"), "catalog.sqlite"));
  await exportCatalog(file("profile"), file("out"));
  const texts = readdirSync(file("out"))
    .filter((name) => name.endsWith(".json"))
    .map((name) => readFileSync(join(file("out"), name), "utf8"));
  const { projects } = JSON.parse(readFileSync(join(file("out"), "projects.json"), "utf8"));
  expect(projects).toMatchObject([{ id, locations: [{ path: expect.stringContaining(home) }] }]);
  expect(alias).toMatch(/^[0-9a-f-]{36}$/);
  expect(texts.join("\n")).not.toContain(alias);
});

test("a window hears of what changed in a project without an entry", async () => {
  const hub = await computer("desk");
  const { id } = hub.project("Garden shed", "GS");
  const shown = () => listSince(hub.store, {}).projects;
  const [first] = shown();
  const mark = () => one(hub.sync.standing()).mark;
  expect([first?.cloudWork, mark()]).toEqual([undefined, 0]);
  hub.sync.allowCloud(id, { all: true });
  // It has every entry, so nothing else would tell it.
  expect(listSince(hub.store, revisionsOf(shown())).projects).toEqual([]);
  expect(hub.sync.standing()).toEqual([{ id, cloudWork: true, mark: 1 }]);
  expect(shown()).toMatchObject([{ id, cloudWork: { all: true } }]);
  hub.syncs(id);
  hub.sync.cut(id, { revision: 1, said: 0 });
  expect(mark()).toBe(2);
  const paint = { type: "create", fields: { kind: "Issue", title: "Paint it" } };
  hub.through(() => hub.work(id, paint));
  expect(mark()).toBe(2);
});
