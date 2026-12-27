import { DatabaseSync } from "node:sqlite";
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Log } from "../../apps/server/log";
import { type Agent, ProjectStore, words } from "../../apps/server/project";
import type { operations } from "../../packages/contracts/clients";
import { format } from "../../packages/contracts/format";
import { defaults } from "../../packages/contracts/preferences";
import { type Level, looking, type Standing } from "../../packages/contracts/server";
import { chainOf, type Original, original, packed } from "./fixtures/original";
import { parts } from "./fixtures/parts";

/** One project on the server: its first copy, and what agents and the owner change there (B102). */
let from: Original;
beforeEach(async () => {
  from = await original();
});
afterEach(() => from.close());
const uuid = () => crypto.randomUUID();
const who = (level: Level, name = "Builder"): Agent => ({ key: `key-${name}`, name, level });
/** Copies the whole project, as a computer would. */
function copied(store: ProjectStore, texts = from.texts(), lists = defaults(), returns?: number) {
  const sent = store.copy(1, packed(texts), format);
  expect(sent).toMatchObject({ ok: true, at: { revision: texts.length, whole: false } });
  const { revision, chain } = (sent as { at: Standing }).at;
  return store.finish({ revision, chain, settings: { lists, ...(returns ? { returns } : {}) } });
}
function calls(store: ProjectStore, agent = who("work"), session: string | undefined = "s1") {
  return (operation: keyof typeof operations, payload: object = {}, requestId = uuid()) => {
    const now = looking.has(operation) ? {} : { expectedRevision: store.look()?.revision };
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
function textsOf(store: ProjectStore): string[] {
  const got = store.after(0, format);
  if (!got.ok || !got.page) throw Error("There is no history");
  return gunzipSync(got.page.packed).toString().trimEnd().split("\n");
}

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
    const page = store.after(2, format);
    const [claim = ""] = gunzipSync((page as { page: { packed: Uint8Array } }).page.packed)
      .toString()
      .split("\n")
      .slice(2);
    expect(JSON.parse(claim)).toMatchObject({ actor: "Agent", agent: "Builder" });
    expect(claim).toContain("key-Builder/s1");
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
    const change = (text: string, requestId = uuid()) => ({
      ...{ projectId: from.id, requestId, expectedRevision: 2 },
      action: { type: "comment", id, note: text },
    });
    const [one, other] = [change("Use oak."), change("Use pine.")];
    expect(store.change(one)).toMatchObject({ ok: true, at: { revision: 3 } });
    expect(store.change(other)).toMatchObject({ ok: false, at: { revision: 3 } });
    // The answer was lost, so it is sent again.
    expect(store.change(one)).toMatchObject({ ok: true, at: { revision: 3 } });
    expect(store.look()).toMatchObject({ revision: 3 });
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
    expect(next.after(0, format)).toMatchObject({ ok: false, reason: "gone" });
    expect(next.change({}).ok).toBe(false);
    expect(next.copy(5, part(5, 10), format)).toMatchObject({ ok: true, at: { revision: 10 } });
    const settings = { lists: defaults() };
    const chain = chainOf(texts);
    expect(next.finish({ revision: 9, chain, settings }).ok).toBe(false);
    expect(next.finish({ revision: 10, chain: chainOf(texts.slice(1)), settings }).ok).toBe(false);
    expect(next.finish({ revision: 10, chain }).ok).toBe(false);
    expect(calls(next)("list")).toMatchObject({ ok: false });
    expect(next.finish({ revision: 10, chain, settings })).toMatchObject({ ok: true });
    expect(calls(next)("list")).toMatchObject({ ok: true });
    // The answer to that was lost too. It is whole all the same.
    expect(next.finish({ revision: 10, chain, settings })).toMatchObject({ ok: true });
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
    expect(store.after(0, format - 1)).toMatchObject({ ok: false, reason: "older" });
    expect(store.after(0, format + 1)).toMatchObject({ ok: true });
    // A newer server wrote to it, and this one was put back.
    const log = new Log(make(db));
    log.setMeta("head", { ...log.head(), format: format + 1 });
    const older = new ProjectStore(make(db), from.id);
    expect(calls(older)("list")).toMatchObject({ ok: false, why: words.serverOlder });
    expect(older.change({}).ok).toBe(false);
  });

  test("a project copied by an older computer is of the server's kind after the first write", () => {
    const id = from.issue("Door");
    const store = new ProjectStore(make(), from.id);
    store.copy(1, packed(from.texts()), format - 1);
    const { revision, chain } = store.look() as Standing;
    store.finish({ revision, chain, settings: { lists: defaults() } });
    expect(store.after(0, format - 1)).toMatchObject({ ok: true });
    calls(store)("claim", { id });
    expect(store.look()).toMatchObject({ format });
    expect(store.after(0, format - 1)).toMatchObject({ ok: false, reason: "older" });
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
    const lists = defaults();
    copied(store, from.texts(), lists, 1);
    const named = structuredClone(lists);
    const [first] = named.priorities;
    if (first) first.name = "Do it today";
    expect(store.configure({ lists: named, returns: 2 })).toMatchObject({ ok: true });
    expect(store.settings()).toEqual({ lists: named, returns: 2 });
    expect(store.configure({ lists: named, returns: 999 }).ok).toBe(false);
    expect(store.configure({ lists: {} }).ok).toBe(false);
    expect(store.settings()).toEqual({ lists: named, returns: 2 });
    expect(calls(store)("inspect", { id })).toMatchObject({ ok: true });
  });

  test("a project's store answers for that project only", () => {
    const id = from.issue("Door");
    const store = new ProjectStore(make(), from.id);
    copied(store);
    const action = { type: "comment", id, note: "Use oak." };
    const change = { requestId: uuid(), expectedRevision: 2, action };
    expect(store.change({ ...change, projectId: uuid() })).toMatchObject({
      ...{ ok: false, reason: "gone" },
    });
    expect(store.look()).toMatchObject({ revision: 2 });
    expect(store.change({ ...change, projectId: from.id })).toMatchObject({ ok: true });
  });

  test("what the owner chose is there after a restart, and without it nothing is decided", () => {
    const id = from.issue("Door");
    const db = new DatabaseSync(":memory:");
    copied(new ProjectStore(make(db), from.id), from.texts(), defaults(), 3);
    const again = () => new ProjectStore(make(db), from.id);
    expect(again().settings()).toEqual({ lists: defaults(), returns: 3 });
    again().configure({ lists: defaults(), returns: 5 });
    expect(again().settings()).toEqual({ lists: defaults(), returns: 5 });
    for (const damage of [
      "UPDATE meta SET value='{}' WHERE name='settings'",
      "DELETE FROM meta WHERE name='settings'",
    ]) {
      db.exec(damage);
      expect(calls(again())("claim", { id })).toMatchObject({ ok: false, why: words.damaged });
      expect(again().look()).toMatchObject({ revision: 2 });
      // The computer sends them again.
      expect(again().configure({ lists: defaults(), returns: 5 })).toMatchObject({ ok: true });
      expect(calls(again())("inspect", { id })).toMatchObject({ ok: true });
    }
    // Without the row that says how far it is, nobody takes it for a project that never came.
    db.exec("DELETE FROM meta WHERE name='head'");
    expect(again().stands()).toMatchObject({ ok: false, reason: "damaged" });
    expect(again().copy(1, packed(from.texts()), format)).toMatchObject({
      ...{ ok: false, reason: "damaged" },
    });
    expect(db.prepare("SELECT max(last) AS n FROM history").get()).toEqual({ n: 2 });
  });

  test("after the owner's number of returns by agents, finished work goes to the owner", () => {
    from.work({ type: "level", level: "delegated" });
    const id = from.issue("Door", { reviewer: { kind: "Agent", name: "Lead" } });
    const [builder, lead] = [
      ["key-Builder/s1", "Builder"],
      ["lead/s1", "Lead"],
    ] as const;
    from.work({ type: "claim", id, worker: { kind: "Agent", name: "Builder" } }, ...builder);
    from.work({ type: "review", id, note: "Ready", release: true }, ...builder);
    from.work({ type: "return", id, note: "It doesn't shut." }, ...lead, true);
    const kinds = [undefined, 1].map((returns) => {
      const store = new ProjectStore(make(), from.id);
      copied(store, from.texts(), defaults(), returns);
      const ask = calls(store);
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

  test("an undo and the end of a wait that it brings back are one step", () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-04T09:00:00Z") });
    try {
      const id = from.issue("Pump");
      const start = { type: "start", objectives: ["Water"], coordinator: null, timeZone: "UTC" };
      const length = { type: "minutes", minutes: 600 };
      from.work({ type: "session", action: { ...start, length } });
      const session = lastOf(from.texts()).work.session.id;
      const terms = { session, objective: "Water", verification: "It runs.", minutes: 600 };
      const builder = { kind: "Agent", name: "Builder" };
      const as = ["key-Builder/s1", "Builder"] as const;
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
          expect(store.change(cmd)).toMatchObject({ ok: true });
        } catch {
          failed = true;
          expect(textsOf(new ProjectStore(make(db), from.id))).toEqual(texts);
        }
        left = Number.POSITIVE_INFINITY;
        for (const one of [store, new ProjectStore(make(db), from.id)])
          expect(one.change(cmd)).toMatchObject({ ok: true, at: { chain: chainOf(as2) } });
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
    copied(store, texts, defaults(), 2);
    store.configure({ lists: defaults(), returns: 7 });
    const end = (returns: number, chain = chainOf(texts)) =>
      store.finish({ revision: 2, chain, settings: { lists: defaults(), returns } });
    expect(end(2)).toMatchObject({ ok: true, at: { revision: 2, whole: true } });
    expect(calls(store)("claim", { id })).toMatchObject({ ok: true });
    expect(end(2)).toMatchObject({ ok: true, at: { revision: 3, whole: true } });
    expect(store.settings().returns).toBe(7);
    // Another history isn't the one that is here.
    expect(end(2, chainOf(texts.slice(0, 1)))).toMatchObject({ ok: false, reason: "there" });
  });

  test("a computer that was updated in the middle of a copy marks it as newer", () => {
    from.issue("Door");
    const texts = from.texts();
    const store = new ProjectStore(make(), from.id);
    const part = (one: number, knows: number) =>
      store.copy(one, packed(texts.slice(one - 1, one)), knows);
    expect(part(1, format - 1)).toMatchObject({ ok: true, at: { format: format - 1 } });
    expect(part(2, format)).toMatchObject({ ok: true, at: { format } });
    store.finish({ revision: 2, chain: chainOf(texts), settings: { lists: defaults() } });
    expect(store.after(0, format - 1)).toMatchObject({ ok: false, reason: "older" });
  });

  test("work is found by the short name the project had before", () => {
    from.issue("Door");
    const db = new DatabaseSync(":memory:");
    const store = new ProjectStore(make(db), from.id);
    const texts = from.texts();
    store.copy(1, packed(texts), format);
    const end = { revision: 2, chain: chainOf(texts), settings: { lists: defaults() } };
    expect(store.finish({ ...end, former: ["not one"] })).toMatchObject({ reason: "invalid" });
    expect(store.finish({ ...end, former: ["OLD"] })).toMatchObject({ ok: true });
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
    one.configure({ lists: defaults(), returns: 7 });
    expect(other.settings().returns).toBe(7);
  });

  test("a change decided on what somebody else has written over is never saved", () => {
    const id = from.issue("Door");
    const storage = make();
    let between: (() => void) | undefined;
    const slow = new ProjectStore(
      {
        ...{ used: storage.used, size: 0 },
        once: (write) => storage.once(write),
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
      const end = { revision: 2, chain: chainOf(texts), settings: { lists: defaults() } };
      store.finish({ ...end, former: ["OLD"] });
      const requestId = uuid();
      const claim = () => calls(store)("claim", { id }, requestId);
      expect(claim()).toMatchObject({ ok: true });
      db.exec(damage);
      const damaged = { ok: false, reason: "damaged" };
      const all = {
        stands: [store.stands(), store.after(0, format), store.copy(1, packed(texts), format)],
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
    const end = {
      revision: texts.length,
      chain: chainOf(texts),
      settings: { lists: defaults() },
    };
    db.exec("UPDATE history SET last=last-1 WHERE first=1");
    expect(store.finish(end)).toMatchObject({ ok: false, reason: "differs" });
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
