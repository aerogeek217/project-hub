import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Log } from "../../apps/server/log";
import { type Agent, ProjectStore, words } from "../../apps/server/project";
import type { tools } from "../../packages/contracts/clients";
import { format } from "../../packages/contracts/format";
import { type Level, looking, type Standing } from "../../packages/contracts/server";
import type { Shared } from "../../packages/contracts/sync";
import { nothing } from "../../packages/core/synced";
import { allNewer, computer, hub, idOf, onTop, shared } from "./fixtures/computer";
import { chainOf, type Original, original, packed } from "./fixtures/original";
import { parts } from "./fixtures/parts";

/** One project on the server: its first copy, and what agents and the owner change there (B102). */
let from: Original;
beforeEach(async () => {
  from = await original();
});
afterEach(() => from.close());
const uuid = () => crypto.randomUUID();
const who = (level: Level, name = "Builder", more: Partial<Shared> = {}): Agent => ({
  ...{ key: idOf(name), name, level, shared: shared(more) },
});
const desk = computer();
/** Copies the whole project, as a computer would. */
function copied(store: ProjectStore, texts = from.texts()) {
  const sent = store.copy(1, packed(texts), format);
  expect(sent).toMatchObject({ ok: true, at: { revision: texts.length, whole: false } });
  const wrote = JSON.stringify(desk.wrote(from.id, nothing, onTop(nothing, texts)));
  expect(store.copy(1, packed([wrote]), format, "written")).toMatchObject({ ok: true });
  return store.finish(desk.ends(from.id, texts), desk.key, hub);
}
function calls(store: ProjectStore, agent = who("work"), session: string | undefined = "s1") {
  return (operation: keyof typeof tools, payload: object = {}, requestId = uuid()) => {
    const now =
      looking.has(operation) || operation === "desktop"
        ? {}
        : { expectedRevision: store.look()?.revision };
    return JSON.parse(
      store.ask(agent, {
        ...(session ? { session } : {}),
        call: { schemaVersion: 1, requestId, operation, payload: { ...now, ...payload } },
      }),
    );
  };
}

const lastOf = (texts: string[]) => JSON.parse(texts.at(-1) ?? "");
/** Every entry the server has, as text. */
const textsOf = (store: ProjectStore) => allNewer(store).entries;

test("the server knows the same kinds of entries as the catalog of this build", () => {
  const db = new DatabaseSync(from.path);
  expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: format });
  db.close();
});

describe.each(parts)("over %s", (_, make) => {
  test("an agent works in a copied project by the rules of a computer", () => {
    const id = from.issue("Door");
    const store = new ProjectStore(make(), from.id);
    expect(copied(store)).toMatchObject({ ok: true, at: { revision: 2, whole: true } });
    const ask = calls(store);
    expect(ask("inspect", { id })).toMatchObject({ ok: true });
    expect(ask("claim", { id })).toMatchObject({ ok: true });
    expect(ask("progress", { id, note: "The hinges are on." })).toMatchObject({ ok: true });
    // Somebody else, even with the same key, is another agent.
    expect(calls(store, who("work"), "s2")("progress", { id, note: "Me too." })).toMatchObject({
      ok: false,
      reason: "claimed",
    });
    expect(store.look()).toMatchObject({ revision: 4 });
    // The entry says who, by name, and its client is the key and the session.
    const { entries, written } = allNewer(store, { revision: 2, said: 0 });
    const [claim = ""] = entries;
    expect(JSON.parse(claim)).toMatchObject({ actor: "Agent", agent: "Builder" });
    expect(claim).toContain(`${idOf("Builder")}/s1`);
    expect(JSON.parse(claim).key).toBe(idOf("Builder"));
    // Nobody signed that.
    expect(written).toEqual([]);
  });

  test("a key that only reads changes nothing", () => {
    const id = from.issue("Door");
    const store = new ProjectStore(make(), from.id);
    copied(store);
    expect(calls(store, who("read"))("list")).toMatchObject({ ok: true });
    // Unlike a limited access on a computer, it reads the texts, which is all it is for.
    expect(calls(store, who("read"))("inspect", { id })).toMatchObject({ ok: true, id });
    expect(calls(store, who("read"))("claim", { id })).toMatchObject({ ok: false });
    expect(store.look()).toMatchObject({ revision: 2 });
  });

  test("a write without a session is refused, and a read isn't", () => {
    const id = from.issue("Door");
    const store = new ProjectStore(make(), from.id);
    copied(store);
    const ask = calls(store, who("work"), "");
    expect(ask("claim", { id })).toMatchObject({ ok: false, why: words.noSession });
    expect(ask("inspect", { id })).toMatchObject({ ok: true });
    expect(store.look()).toMatchObject({ revision: 2 });
  });

  test("a call sent twice counts once, also after the server let go of everything", () => {
    const id = from.issue("Door");
    const storage = make();
    const store = new ProjectStore(storage, from.id);
    copied(store);
    const requestId = uuid();
    const claim = { id, expectedRevision: 2 };
    const first = calls(store)("claim", claim, requestId);
    expect(first).toMatchObject({ ok: true });
    calls(store)("progress", { id, note: "Going on." });
    // The report has kept the claim since, and the answer says until when it is now.
    const again = { ...first, claimedUntil: expect.any(String) };
    for (const one of [store, new ProjectStore(storage, from.id)])
      expect(calls(one)("claim", claim, requestId)).toEqual(again);
    expect(store.look()).toMatchObject({ revision: 4 });
    // The same request for something else isn't the same.
    expect(calls(store)("progress", { id, note: "Other." }, requestId)).toMatchObject({
      ok: false,
    });
    // Nor is it from somebody else.
    expect(calls(store, who("work", "Other"))("claim", claim, requestId).ok).toBe(false);
  });

  test("two of the owner's computers can't both change the same state", () => {
    const id = from.issue("Door");
    const store = new ProjectStore(make(), from.id);
    copied(store);
    const at = store.look() as Standing;
    from.work({ type: "comment", id, note: "Use oak." });
    const entries = from.texts().slice(2);
    const other = entries.map((text) => text.replace("oak", "pine"));
    const [one, two] = [desk.adds(from.id, at, entries), computer().adds(from.id, at, other)];
    expect(store.add(one, desk.key)).toMatchObject({ ok: true, at: { revision: 3 } });
    expect(store.add(two, desk.key)).toMatchObject({
      ...{ ok: false, reason: "moved", at: { revision: 3 } },
    });
    // The answer was lost, so it is sent again.
    expect(store.add(one, desk.key)).toMatchObject({ ok: true, at: { revision: 3 } });
    expect(textsOf(store)).toEqual(from.texts());
    // Who wrote what goes along: the first copy as a whole, and then the change.
    expect(allNewer(store).written).toEqual([
      { from: [0, 0], to: [2, 0], key: desk.key, format, signature: expect.any(String) },
      { from: [2, 0], to: [3, 0], key: desk.key, format, signature: one.signature },
    ]);
  });

  test("a change counts only as its computer signed it, and only where it belongs", () => {
    const id = from.issue("Door");
    const store = new ProjectStore(make(), from.id);
    copied(store);
    const at = store.look() as Standing;
    from.work({ type: "comment", id, note: "Use oak." });
    const [text = ""] = from.texts().slice(2);
    const one = desk.adds(from.id, at, [text]);
    const thief = computer();
    const wrong: [string, object, string?][] = [
      ["unsigned", thief.adds(from.id, at, [text])],
      ["unsigned", desk.adds(from.id, at, [text]), thief.key],
      ["unsigned", desk.adds(uuid(), at, [text])],
      ["differs", { ...one, entries: [text.replace("oak", "pine")] }],
      ["differs", { ...one, entries: [text, text.replace('"revision":3', '"revision":4')] }],
      ["invalid", { ...one, entries: ["{}"] }],
      ["invalid", desk.adds(from.id, at, [])],
      ["invalid", desk.adds(from.id, at, [text.replace('"revision":3', '"revision":5')])],
      ["invalid", desk.adds(from.id, at, [text.replace("{", '{"location":{"path":"x"},')])],
      ["moved", desk.adds(from.id, { ...at, chain: chainOf(["x"]) }, [text])],
      ["newer", { ...one, format: format + 1 }],
      ["clock", desk.adds(from.id, at, [text.replace(/"at":"\d{4}/, '"at":"2999')])],
    ];
    for (const [reason, sent, key = desk.key] of wrong)
      expect(store.add(sent, key), JSON.stringify(sent)).toMatchObject({ ok: false, reason });
    expect(store.look()).toEqual(at);
    expect(store.add(one, desk.key)).toMatchObject({ ok: true, at: { revision: 3 } });
    // Agents go on from it.
    expect(calls(store)("claim", { id })).toMatchObject({ ok: true });
  });

  test("a first copy goes on where it stopped, and is served only once it is whole", () => {
    for (let i = 0; i < 9; i++) from.issue(`Issue ${i}`);
    const texts = from.texts();
    const storage = make();
    const store = new ProjectStore(storage, from.id);
    const part = (first: number, last: number) => packed(texts.slice(first - 1, last));
    expect(store.look()).toBeUndefined();
    expect(store.copy(5, part(5, 10), format)).toMatchObject({ ok: false, reason: "order" });
    expect(store.look()).toBeUndefined();
    expect(store.copy(1, part(1, 4), format)).toMatchObject({ ok: true, at: { revision: 4 } });
    // Its answer was lost. The next part tells how far it is.
    const next = new ProjectStore(storage, from.id);
    expect(next.copy(3, part(3, 6), format)).toMatchObject({
      ...{ ok: false, reason: "order", at: { revision: 4, whole: false } },
    });
    expect(calls(next)("list")).toMatchObject({ ok: false });
    expect(next.newer(0, 0, format)).toMatchObject({ ok: false, reason: "gone" });
    expect(next.add({}, desk.key).ok).toBe(false);
    expect(next.copy(5, part(5, 10), format)).toMatchObject({ ok: true, at: { revision: 10 } });
    const chain = chainOf(texts);
    const ends = (some = texts, by = desk) => next.finish(by.ends(from.id, some), desk.key, hub);
    expect(ends(texts.slice(0, 9)).ok).toBe(false);
    expect(ends([...texts.slice(1), texts[0] ?? ""]).ok).toBe(false);
    expect(ends(texts, computer())).toMatchObject({ ok: false, reason: "unsigned" });
    expect(next.finish({ to: desk.ends(from.id, texts).to }, desk.key, hub).ok).toBe(false);
    expect(calls(next)("list")).toMatchObject({ ok: false });
    expect(ends()).toMatchObject({ ok: true });
    expect(calls(next)("list")).toMatchObject({ ok: true });
    // The answer to that was lost too. It is whole all the same.
    expect(ends()).toMatchObject({ ok: true });
    // Nobody puts another history in its place.
    expect(next.copy(1, part(1, 4), format)).toMatchObject({
      ...{ ok: false, reason: "there", at: { revision: 10, whole: true } },
    });
    expect(next.look()).toMatchObject({ revision: 10, chain });
  });

  test("a copy that begins anew takes the place of one that was never finished", () => {
    from.issue("Door");
    const store = new ProjectStore(make(), from.id);
    store.copy(1, packed(from.texts()), format);
    const [first = ""] = from.texts();
    expect(store.copy(1, packed([first]), format)).toMatchObject({ ok: true, at: { revision: 1 } });
    expect(store.look()).toMatchObject({ revision: 1, chain: chainOf([first]) });
  });

  test("whoever is too old is told to update, and which of the two it is", () => {
    from.issue("Door");
    const db = new DatabaseSync(":memory:");
    const store = new ProjectStore(make(db), from.id);
    expect(store.copy(1, packed(from.texts()), format + 1)).toMatchObject({
      ...{ ok: false, reason: "newer", why: words.newer },
    });
    copied(store);
    expect(store.newer(0, 0, format - 1)).toMatchObject({ ok: false, reason: "older" });
    expect(store.newer(0, 0, format + 1)).toMatchObject({ ok: true });
    // A newer server wrote to it, and this one was put back.
    const log = new Log(make(db));
    log.setMeta("head", { ...log.head(), format: format + 1 });
    const older = new ProjectStore(make(db), from.id);
    expect(calls(older)("list")).toMatchObject({ ok: false, why: words.serverOlder });
    expect(older.add({}, desk.key).ok).toBe(false);
  });

  test("a project copied by an older computer is of the server's kind after the first write", () => {
    const id = from.issue("Door");
    const store = new ProjectStore(make(), from.id);
    store.copy(1, packed(from.texts()), format - 1);
    store.finish({ ...desk.ends(from.id, from.texts()), format: format - 1 }, desk.key, hub);
    expect(store.newer(0, 0, format - 1)).toMatchObject({ ok: true });
    calls(store)("claim", { id });
    expect(store.look()).toMatchObject({ format });
    expect(store.newer(0, 0, format - 1)).toMatchObject({ ok: false, reason: "older" });
  });

  test("damage is said, and nothing of the project is given or changed", () => {
    const id = from.issue("Door");
    const db = new DatabaseSync(":memory:");
    copied(new ProjectStore(make(db), from.id));
    db.exec("UPDATE history SET open=replace(open,'Door','Doom'); DELETE FROM state");
    const store = new ProjectStore(make(db), from.id);
    for (let i = 0; i < 2; i++) {
      expect(calls(store)("inspect", { id })).toMatchObject({ ok: false, why: words.damaged });
      expect(calls(store)("claim", { id })).toMatchObject({ ok: false, why: words.damaged });
    }
    expect(store.look()).toMatchObject({ revision: 2 });
  });

  test("the owner's lists decide on the server as on the computer", () => {
    const id = from.issue("Door");
    const store = new ProjectStore(make(), from.id);
    copied(store);
    const { lists } = shared();
    const [low, normal] = lists.priorities.map(({ id }) => id);
    const groom = (agent: Agent, was: string | null, to = low) =>
      calls(store, agent)("desktop", {
        method: "work",
        input: {
          ...{ projectId: from.id, requestId: uuid(), expectedRevision: store.look()?.revision },
          action: {
            ...{ type: "groom", id, note: "Soon" },
            change: { field: "priority", from: was, to },
          },
        },
      });
    expect(groom(who("coordinate"), null)).toMatchObject({ ok: true });
    // A list that doesn't have it any more, and no lists at all.
    const fewer = { ...lists, priorities: lists.priorities.filter(({ id }) => id !== normal) };
    const lacking = who("coordinate", "Builder", { lists: fewer });
    expect(groom(lacking, low ?? "", normal).ok).toBe(false);
    expect(groom(who("coordinate"), low ?? "", normal)).toMatchObject({ ok: true });
    const { shared: _, ...without } = who("work");
    expect(calls(store, without)("list")).toMatchObject({ ok: false, why: words.noLists });
  });

  test("while the owner has paused agents, they can read and nothing else", () => {
    const id = from.issue("Door");
    const store = new ProjectStore(make(), from.id);
    copied(store);
    const paused = calls(store, who("coordinate", "Builder", { paused: true }));
    expect(paused("inspect", { id })).toMatchObject({ ok: true });
    expect(paused("claim", { id })).toMatchObject({ ok: false, reason: "paused" });
    expect(store.look()).toMatchObject({ revision: 2 });
    expect(calls(store)("claim", { id })).toMatchObject({ ok: true });
  });

  test("one computer has the project to itself, and gives it back with what it did there", () => {
    const id = from.issue("Door");
    const db = new DatabaseSync(":memory:");
    const store = new ProjectStore(make(db), from.id);
    copied(store);
    const [me, other] = [
      { key: desk.key, name: "Laptop" },
      { key: computer().key, name: "Desk" },
    ];
    const moves = (type: string, who = me, at = store.look() as Standing) => {
      const { revision, chain, said, saidChain } = at;
      return store.moves({ type, at: { revision, chain, said, saidChain } }, who);
    };
    const before = store.look() as Standing;
    expect(calls(store)("claim", { id })).toMatchObject({ ok: true });
    // An agent wrote something since that this computer doesn't have.
    expect(moves("away", me, before)).toMatchObject({ ok: false, reason: "moved" });
    expect(calls(store)("release", { id })).toMatchObject({ ok: true });
    expect(moves("away")).toMatchObject({ ok: true, now: { home: { name: "Laptop" } } });
    expect(moves("away")).toMatchObject({ ok: true });
    expect(moves("away", other)).toMatchObject({ ok: false, reason: "away" });
    const away = new ProjectStore(make(db), from.id);
    expect(calls(away)("inspect", { id })).toMatchObject({ ok: true });
    const said = calls(away)("claim", { id });
    expect(said).toMatchObject({ ok: false, reason: "paused" });
    expect(said.why).toContain('"Laptop"');
    // What it did there comes back as it wrote it, and only from there.
    const texts = textsOf(store);
    const last = JSON.parse(texts.at(-1) ?? "");
    const next = JSON.stringify({ ...last, revision: 5 });
    const change = (by: ReturnType<typeof computer>) =>
      store.add(by.adds(from.id, store.look() as Standing, [next]), by.key);
    expect(change(computer())).toMatchObject({ ok: false, reason: "away" });
    expect(change(desk)).toMatchObject({ ok: true, at: { revision: 5 } });
    expect(moves("back", other)).toMatchObject({ ok: false, reason: "away" });
    expect(moves("back")).toMatchObject({ ok: true, now: { at: { revision: 5 } } });
    expect(store.look()?.home).toBeUndefined();
    expect(calls(store)("claim", { id })).toMatchObject({ ok: true });
  });

  test("another computer takes a project back from one that is lost", () => {
    from.issue("Door");
    const store = new ProjectStore(make(), from.id);
    copied(store);
    const other = { key: computer().key, name: "Desk" };
    const at = desk.ends(from.id, from.texts()).to;
    store.moves({ type: "away", at }, { key: desk.key, name: "Laptop" });
    const before = store.look();
    expect(before?.home).toMatchObject({ name: "Laptop" });
    expect(store.moves({ type: "take", at }, other)).toMatchObject({ ok: true });
    expect(store.look()?.home).toBeUndefined();
  });

  test("a computer that joined again keeps what it has to itself, and says by which key it had it", () => {
    from.issue("Door");
    const store = new ProjectStore(make(), from.id);
    copied(store);
    const again = { key: computer().key, name: "Laptop" };
    const other = { key: computer().key, name: "Desk" };
    const at = desk.ends(from.id, from.texts()).to;
    store.moves({ type: "away", at }, { key: desk.key, name: "Laptop" });
    const before = store.look()?.home;
    const move = { type: "away", at, was: desk.key };
    // Only for the one that has it now, at the very state that is there, and for nothing else.
    for (const [input, by, reason] of [
      [{ type: "away", at }, again, "away"],
      [{ ...move, was: other.key }, again, "away"],
      [{ ...move, type: "back" }, again, "away"],
      [{ ...move, at: { ...at, said: at.said + 1 } }, again, "moved"],
    ] as const)
      expect(store.moves(input, by)).toMatchObject({ ok: false, reason });
    expect(store.look()?.home).toEqual(before);
    expect(store.moves(move, again)).toMatchObject({ ok: true });
    expect(store.look()?.home).toEqual({ ...before, key: again.key });
    // The answer was lost.
    expect(store.moves(move, again)).toMatchObject({ ok: true });
    expect(store.moves(move, { key: desk.key, name: "Laptop" })).toMatchObject({ reason: "away" });
  });

  test("nothing of a project stays when it goes to one computer whole", () => {
    from.issue("Door");
    const db = new DatabaseSync(":memory:");
    const store = new ProjectStore(make(db), from.id);
    copied(store);
    expect(store.leaves(desk.key)).toMatchObject({ ok: false, reason: "moved" });
    const at = desk.ends(from.id, from.texts()).to;
    store.moves({ type: "away", at }, { key: desk.key, name: "Laptop" });
    expect(store.leaves(computer().key)).toMatchObject({ ok: false, reason: "away" });
    expect(store.leaves(desk.key)).toMatchObject({ ok: true, home: { name: "Laptop" } });
    expect(db.prepare("SELECT name FROM sqlite_master").all()).toEqual([]);
    expect(store.stands()).toMatchObject({ ok: false, reason: "gone" });
    // The answer was lost.
    expect(store.leaves(desk.key)).toMatchObject({ ok: true });
    // And it can come back as a first copy.
    expect(copied(store)).toMatchObject({ ok: true });
    expect(calls(store)("list")).toMatchObject({ ok: true });
  });

  test("a first copy that the owner stopped on its way leaves nothing (B106)", () => {
    from.issue("Door");
    const db = new DatabaseSync(":memory:");
    const store = new ProjectStore(make(db), from.id);
    const parts = packed(from.texts());
    expect(store.copy(1, parts, format)).toMatchObject({ ok: true });
    expect(store.leaves(desk.key)).toEqual({ ok: true });
    expect(db.prepare("SELECT name FROM sqlite_master").all()).toEqual([]);
    expect(store.leaves(desk.key)).toEqual({ ok: true });
    expect(copied(store)).toMatchObject({ ok: true });
  });

  test("after the owner's number of returns by agents, finished work goes to the owner", () => {
    from.work({ type: "level", level: "delegated" });
    const id = from.issue("Door", { reviewer: { kind: "Agent", name: "Lead" } });
    const [builder, lead] = [
      [`${idOf("Builder")}/s1`, "Builder"],
      ["lead/s1", "Lead"],
    ] as const;
    from.work({ type: "claim", id, worker: { kind: "Agent", name: "Builder" } }, ...builder);
    from.work({ type: "review", id, note: "Ready", release: true }, ...builder);
    from.work({ type: "return", id, note: "It doesn't shut." }, ...lead, true);
    const kinds = [undefined, 1].map((returns) => {
      const store = new ProjectStore(make(), from.id);
      copied(store);
      const ask = calls(
        store,
        who("work", "Builder", returns ? { returns: { [from.id]: returns } } : {}),
      );
      expect(ask("claim", { id })).toMatchObject({ ok: true });
      const done = {
        note: "Ready",
        evidence: "It shuts.",
        verification: "Shut it.",
        remaining: "",
      };
      expect(ask("review", { id, ...done, remaining: "None.", release: true })).toMatchObject({
        ok: true,
      });
      return lastOf(textsOf(store)).work.raise?.kind;
    });
    expect(kinds).toEqual(["review", "verify"]);
  });

  test("a change with several entries counts as a whole or not at all", () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-04T09:00:00Z") });
    try {
      const id = from.issue("Pump");
      const start = { type: "start", objectives: ["Water"], coordinator: null, timeZone: "UTC" };
      const length = { type: "minutes", minutes: 600 };
      from.work({ type: "session", action: { ...start, length } });
      const session = lastOf(from.texts()).work.session.id;
      const terms = { session, objective: "Water", verification: "It runs.", minutes: 600 };
      const builder = { kind: "Agent", name: "Builder" };
      const as = [`${idOf("Builder")}/s1`, "Builder"] as const;
      from.work({ type: "assign", id, to: builder, was: null, terms });
      from.work({ type: "claim", id, worker: builder }, ...as);
      const wait = { for: "run", minutes: 240 };
      from.work({ type: "progress", id, note: "It fills.", wait }, ...as);
      vi.setSystemTime(Date.now() + 5 * 60_000);
      from.work({ type: "hold", id, reason: "Not now" });
      const held = from.texts().length;
      from.work({ type: "session", action: { type: "pause", id: session } });
      const texts = from.texts();
      const cmd = {
        ...{ projectId: from.id, requestId: uuid(), expectedRevision: texts.length },
        action: { type: "undo", event: held },
      };
      from.store.work(cmd as never, "desktop-owner");
      const as2 = from.texts();
      expect(as2).toHaveLength(texts.length + 2);
      const { to: at } = desk.ends(from.id, texts);
      const change = desk.adds(from.id, at, as2.slice(texts.length));
      // Whichever statement fails, nothing of it is there, and the same request sent again does all.
      let left = Number.POSITIVE_INFINITY;
      let tried = 0;
      for (let at = 1; ; at++) {
        const db = new DatabaseSync(":memory:");
        const storage = make(db);
        const store = new ProjectStore(
          {
            ...{ used: storage.used, size: 0 },
            once: (write) => storage.once(write),
            empties: () => storage.empties(),
            run(sql, ...values) {
              if (/^\s*(INSERT|UPDATE|DELETE)/.test(sql) && --left === 0)
                throw Error("The disk is full");
              return storage.run(sql, ...values);
            },
          },
          from.id,
        );
        copied(store, texts);
        left = at;
        let failed = false;
        try {
          expect(store.add(change, desk.key)).toMatchObject({ ok: true });
        } catch {
          failed = true;
          expect(textsOf(new ProjectStore(make(db), from.id))).toEqual(texts);
        }
        left = Number.POSITIVE_INFINITY;
        for (const one of [store, new ProjectStore(make(db), from.id)])
          expect(one.add(change, desk.key)).toMatchObject({ at: { chain: chainOf(as2) } });
        if (!failed) break;
        tried = at;
      }
      expect(tried).toBeGreaterThan(3);
    } finally {
      vi.useRealTimers();
    }
  });

  test("the end of a copy said twice changes nothing, whatever came since", () => {
    const id = from.issue("Door");
    const store = new ProjectStore(make(), from.id);
    const texts = from.texts();
    copied(store, texts);
    const end = (some = texts) => store.finish(desk.ends(from.id, some), desk.key, hub);
    expect(end()).toMatchObject({ ok: true, at: { revision: 2, whole: true } });
    expect(calls(store)("claim", { id })).toMatchObject({ ok: true });
    expect(end()).toMatchObject({ ok: true, at: { revision: 3, whole: true } });
    // Another history isn't the one that is here.
    expect(end(texts.slice(0, 1))).toMatchObject({ ok: false, reason: "there" });
  });

  test("a computer that was updated in the middle of a copy marks it as newer", () => {
    from.issue("Door");
    const texts = from.texts();
    const store = new ProjectStore(make(), from.id);
    const part = (one: number, knows: number) =>
      store.copy(one, packed(texts.slice(one - 1, one)), knows);
    expect(part(1, format - 1)).toMatchObject({ ok: true, at: { format: format - 1 } });
    expect(part(2, format)).toMatchObject({ ok: true, at: { format } });
    store.finish({ ...desk.ends(from.id, texts), format: format - 1 }, desk.key, hub);
    expect(store.newer(0, 0, format - 1)).toMatchObject({ ok: false, reason: "older" });
  });

  test("work is found by the short name the project had before", () => {
    from.issue("Door");
    const db = new DatabaseSync(":memory:");
    const store = new ProjectStore(make(db), from.id);
    const texts = from.texts();
    store.copy(1, packed(texts), format);
    const end = (former: string) =>
      store.finish(desk.ends(from.id, texts, [], [former]), desk.key, hub);
    expect(end("not one")).toMatchObject({ reason: "invalid" });
    expect(end("OLD")).toMatchObject({ ok: true });
    for (const one of [store, new ProjectStore(make(db), from.id)]) {
      for (const key of ["GS-1", "OLD-1", "old-1"])
        expect(calls(one)("inspect", { id: key })).toMatchObject({ ok: true, key: "GS-1" });
      expect(calls(one)("inspect", { id: "NEW-1" }).ok).toBe(false);
    }
  });

  test("a failure of the storage is no refusal, so that it is known and tried again", () => {
    const id = from.issue("Door");
    const storage = make();
    let broken = false;
    const store = new ProjectStore(
      {
        ...{ used: storage.used, size: 0 },
        once: (write) => storage.once(write),
        empties: () => storage.empties(),
        run(sql, ...values) {
          if (broken && sql.startsWith("INSERT")) throw Error("The disk is full");
          return storage.run(sql, ...values);
        },
      },
      from.id,
    );
    copied(store);
    const ask = calls(store);
    const requestId = uuid();
    broken = true;
    expect(() => ask("claim", { id }, requestId)).toThrow("The disk is full");
    broken = false;
    expect(ask("claim", { id }, requestId)).toMatchObject({ ok: true });
    expect(store.look()).toMatchObject({ revision: 3 });
  });

  test("a store that another one wrote beside gives and decides by what is there now", () => {
    const id = from.issue("Door");
    const storage = make();
    const [one, other] = [1, 2].map(() => new ProjectStore(storage, from.id));
    if (!one || !other) throw Error("Two");
    copied(one);
    expect(calls(other)("inspect", { id }).ok).toBe(true);
    expect(calls(one)("claim", { id })).toMatchObject({ ok: true });
    expect(calls(other, who("work"), "s2")("claim", { id })).toMatchObject({ ok: false });
    expect(calls(other)("progress", { id, note: "It hangs." })).toMatchObject({ ok: true });
    expect(calls(one)("release", { id })).toMatchObject({ ok: true });
    expect(new ProjectStore(storage, from.id).look()).toMatchObject({ revision: 5 });
  });

  test("a change decided on what somebody else has written over is never saved", () => {
    const id = from.issue("Door");
    const storage = make();
    let between: (() => void) | undefined;
    const slow = new ProjectStore(
      {
        ...{ used: storage.used, size: 0 },
        once: (write) => storage.once(write),
        empties: () => storage.empties(),
        run(sql, ...values) {
          const rows = storage.run(sql, ...values);
          // After it read the project, and before it saves what it decided by that.
          if (sql.includes("FROM sent")) {
            between?.();
            between = undefined;
          }
          return rows;
        },
      },
      from.id,
    );
    const other = new ProjectStore(storage, from.id);
    copied(slow);
    between = () => expect(calls(other)("claim", { id })).toMatchObject({ ok: true });
    const ask = calls(slow, who("work", "Late"), "s2");
    const requestId = uuid();
    expect(() => ask("claim", { id }, requestId)).toThrow("Somebody else wrote");
    expect(slow.look()).toMatchObject({ revision: 3 });
    // Sent again it's decided anew, on what is there now.
    expect(ask("claim", { id }, requestId)).toMatchObject({ ok: false });
    expect(slow.look()).toMatchObject({ revision: 3 });
  });

  test("whatever is lost beside the history is said, and nothing is made up for it", () => {
    const id = from.issue("Door");
    const damages: [string, ("change" | "former" | "stands")[]][] = [
      ["UPDATE meta SET value=replace(value,'\"revision\":3','\"revision\":2')", ["stands"]],
      [`UPDATE meta SET value=replace(value,'"chain":"','"chain":"x')`, ["stands"]],
      ["UPDATE meta SET value=replace(value,'true','false')", ["stands"]],
      ["UPDATE meta SET value='[]' WHERE name='former'", ["former"]],
      ["DELETE FROM meta WHERE name='former'", ["former"]],
      ["UPDATE sent SET revision=2", ["change"]],
    ];
    for (const [damage, lost] of damages) {
      const db = new DatabaseSync(":memory:");
      const store = new ProjectStore(make(db), from.id);
      const texts = from.texts();
      store.copy(1, packed(texts), format);
      store.finish(desk.ends(from.id, texts, [], ["OLD"]), desk.key, hub);
      const requestId = uuid();
      const claim = () => calls(store)("claim", { id }, requestId);
      expect(claim()).toMatchObject({ ok: true });
      db.exec(damage);
      const damaged = { ok: false, reason: "damaged" };
      const all = {
        stands: [store.stands(), store.newer(0, 0, format), store.copy(1, packed(texts), format)],
        former: [calls(store)("inspect", { id: "OLD-1" })],
        // The same request needs the same expected revision, which is no longer the newest.
        change: [
          JSON.parse(
            store.ask(who("work"), {
              session: "s1",
              call: {
                ...{ schemaVersion: 1, requestId, operation: "claim" },
                payload: { id, expectedRevision: 2 },
              },
            }),
          ),
        ],
      };
      for (const [of, answers] of Object.entries(all))
        for (const [i, answer] of answers.entries()) {
          const why = `${damage} ${of} ${i}`;
          if (lost.includes(of as never) || lost.includes("stands"))
            expect(answer, why).toMatchObject(damaged);
          else if (of !== "stands" || i < 2) expect(answer, why).toMatchObject({ ok: true });
        }
      expect(db.prepare("SELECT max(last) AS n FROM history").get()).toEqual({ n: 3 });
    }
  });

  test("a row of the history that is lost while the project is in use is said, not left out", () => {
    const id = from.issue("Door", { description: "It hangs." });
    const worker = { kind: "Agent" as const, name: "Builder" };
    // An agent's long report is kept in the lines only with its start.
    const note = "It squeaks. ".repeat(100);
    from.work({ type: "claim", id, note, worker }, "g/s", "Builder");
    from.issue("Gate");
    const db = new DatabaseSync(":memory:");
    const store = new ProjectStore(make(db), from.id, 1);
    copied(store);
    const inspect = () => calls(store)("inspect", { id });
    expect(inspect()).toMatchObject({ ok: true });
    db.exec("DELETE FROM history");
    expect(inspect()).toMatchObject({ ok: false, reason: "damaged", why: words.damaged });
  });

  test("a copy that was damaged on the way isn't finished, and can be sent again", () => {
    for (let i = 0; i < 70; i++) from.issue(`Issue ${i}`);
    const texts = from.texts();
    const db = new DatabaseSync(":memory:");
    const store = new ProjectStore(make(db), from.id);
    store.copy(1, packed(texts), format);
    db.exec("UPDATE history SET last=last-1 WHERE first=1");
    const end = desk.ends(from.id, texts);
    expect(store.finish(end, desk.key, hub)).toMatchObject({ ok: false, reason: "differs" });
    expect(store.look()).toMatchObject({ whole: false });
    expect(copied(store)).toMatchObject({ ok: true, at: { whole: true } });
  });

  test("a part that can't be taken leaves an unfinished copy as it was", () => {
    from.issue("Door");
    const store = new ProjectStore(make(), from.id);
    const texts = from.texts();
    store.copy(1, packed(texts), format);
    const deep = `{"a":${"[".repeat(200_000)}${"]".repeat(200_000)}}`;
    for (const wrong of [Buffer.from("no"), packed(["{"]), packed([deep])]) {
      const done = store.copy(1, wrong, format);
      expect(done).toMatchObject({ ok: false, reason: "invalid", at: { revision: 2 } });
    }
    expect(store.copy(3, packed([deep]), format)).toMatchObject({ why: /nested/ });
  });

  test("notes that came since it was read go out of memory after so many entries", () => {
    const id = from.issue("Door");
    const storage = make();
    let [reads, notes] = [0, 0];
    const store = new ProjectStore(
      {
        ...{ used: storage.used, size: 0 },
        once: (write) => storage.once(write),
        empties: () => storage.empties(),
        run(sql, ...values) {
          if (sql.includes("FROM state WHERE first=?")) reads++;
          if (sql.includes("FROM history")) notes++;
          return storage.run(sql, ...values);
        },
      },
      from.id,
      4,
    );
    copied(store);
    expect(calls(store)("claim", { id }).ok).toBe(true);
    for (let i = 0; i < 20; i++) {
      const note = `Note ${i}: ${"it squeaks. ".repeat(100)}`;
      expect(calls(store)("progress", { id, note }).ok).toBe(true);
    }
    // They're cut where they are, and nothing is read again for that.
    expect(reads).toBeLessThan(3);
    // A search needs them whole, and has to read them from then on.
    notes = 0;
    expect(calls(store)("search", { words: "squeaks" })).toMatchObject({ ok: true });
    expect(notes).toBeGreaterThan(0);
    expect(textsOf(store)).toHaveLength(23);
  });
});
