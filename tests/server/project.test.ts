import { DatabaseSync } from "node:sqlite";
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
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

  test("a key that only reads changes nothing, and no key has full access", () => {
    const id = from.issue("Door");
    const store = new ProjectStore(make(), from.id);
    copied(store);
    expect(calls(store, who("read"))("list")).toMatchObject({ ok: true });
    // As on a computer, whoever may only read sees the list and not what is in it.
    expect(calls(store, who("read"))("inspect", { id })).toMatchObject({ ok: false });
    expect(calls(store, who("read"))("claim", { id })).toMatchObject({ ok: false });
    for (const level of ["read", "work", "coordinate"] as const) {
      const ask = calls(store, who(level));
      expect(ask("decide", { request: uuid(), pick: 1 }).ok).toBe(false);
      expect(ask("review", { id, verdict: "pass", note: "Fine." }).ok).toBe(false);
    }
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
    const head = JSON.parse(
      String(db.prepare("SELECT value FROM meta WHERE name='head'").get()?.value),
    );
    db.prepare("UPDATE meta SET value=? WHERE name='head'").run(
      JSON.stringify({ ...head, format: format + 1 }),
    );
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
    from.issue("Door");
    const store = new ProjectStore(make(), from.id);
    copied(store);
    const other = { projectId: uuid(), requestId: uuid(), expectedRevision: 2 };
    expect(
      store.change({ ...other, action: { type: "comment", id: uuid(), note: "x" } }),
    ).toMatchObject({ ok: false });
    expect(store.look()).toMatchObject({ revision: 2 });
  });
});
