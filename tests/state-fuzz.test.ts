import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, expect, test } from "vitest";
import { event, type Project } from "../packages/contracts";
import { withNotes } from "../packages/core/notes";
import { joined, listSince, revisionsOf } from "../packages/core/since";
import { openCatalog } from "../packages/sqlite";
import { dice } from "./fixtures/long-log";

let dir = "";
let n = 0;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "state-fuzz-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const uuid = () => crypto.randomUUID();
type Store = Awaited<ReturnType<typeof openCatalog>>;
const act = (
  store: Store,
  projectId: string,
  action: object,
  agent?: string,
  requestId = uuid(),
) => {
  const expectedRevision = store.get(projectId)?.revision ?? 0;
  store.work(
    { projectId, requestId, expectedRevision, action },
    agent ? "g/s1" : "desktop-owner",
    agent,
  );
  return requestId;
};
const given = (path: string, id: string) => {
  const db = new DatabaseSync(path);
  try {
    return db
      .prepare("SELECT record FROM history WHERE projectId=? ORDER BY revision")
      .all(id)
      .map((row) => event.parse(JSON.parse(String(row.record))));
  } finally {
    db.close();
  }
};
const closed = (store: Store) => {
  try {
    store.close();
  } catch {}
};
async function base(path: string, entries: number) {
  const store = await openCatalog(path);
  const ids = ["Shed", "Radio"].map((title) => {
    const { id } = store.save({
      ...{ version: 2, requestId: uuid(), expectedRevision: 0, fields: { title } },
    });
    const issue = act(store, id, { type: "create", fields: { kind: "Issue", title: "Hinge" } });
    const worker = { kind: "Agent", name: "Builder" };
    act(store, id, { type: "claim", id: issue, worker }, "Builder");
    for (let i = 3; i < entries; i++)
      if (i % 3)
        act(
          store,
          id,
          { type: "progress", id: issue, note: `${i} ${"long ".repeat(100)}` },
          "Builder",
        );
      else act(store, id, { type: "comment", id: issue, note: `${i}` });
    return { id, issue };
  });
  store.close();
  return ids;
}
/** Damage that nobody gave a new digest. Each has to be seen by the first read, and nothing wrong comes out. */
const damages = (roll: () => number): [string, (db: DatabaseSync, id: string) => void][] => {
  const block = (db: DatabaseSync, id: string) => {
    const all = db.prepare("SELECT block FROM state_block WHERE projectId=?").all(id);
    return Number(all[Math.floor(roll() * all.length)]?.block);
  };
  const text = (db: DatabaseSync, id: string, at: number) =>
    String(
      db.prepare("SELECT lines FROM state_block WHERE projectId=? AND block=?").get(id, at)?.lines,
    );
  const put = (db: DatabaseSync, id: string, at: number, lines: string) =>
    db.prepare("UPDATE state_block SET lines=? WHERE projectId=? AND block=?").run(lines, id, at);
  return [
    [
      "one letter",
      (db, id) => {
        const at = block(db, id);
        const t = text(db, id, at);
        const i = Math.floor(roll() * t.length);
        put(db, id, at, `${t.slice(0, i)}${t[i] === "7" ? "8" : "7"}${t.slice(i + 1)}`);
      },
    ],
    [
      "cut off",
      (db, id) => {
        const at = block(db, id);
        const t = text(db, id, at);
        put(db, id, at, t.slice(0, Math.floor(roll() * t.length)));
      },
    ],
    [
      "a digest",
      (db, id) =>
        void db
          .prepare("UPDATE state_block SET digest='' WHERE projectId=? AND block=?")
          .run(id, block(db, id)),
    ],
    [
      "a block gone",
      (db, id) =>
        void db
          .prepare("DELETE FROM state_block WHERE projectId=? AND block=?")
          .run(id, block(db, id)),
    ],
    [
      "a block elsewhere",
      (db, id) =>
        void db
          .prepare("UPDATE state_block SET block=block+9 WHERE projectId=? AND block=?")
          .run(id, block(db, id)),
    ],
    [
      "a revision",
      (db, id) =>
        void db
          .prepare("UPDATE state SET revision=? WHERE projectId=?")
          .run([-1, 0, 1, 2, 9e9][Math.floor(roll() * 5)] ?? 0, id),
    ],
    [
      "an old state",
      (db, id) => {
        const at = Number(
          db.prepare("SELECT max(block) b FROM state_block WHERE projectId=?").get(id)?.b,
        );
        const lines = JSON.parse(text(db, id, at)).slice(0, -1);
        put(db, id, at, JSON.stringify(lines));
        db.prepare("UPDATE state SET revision=revision-1 WHERE projectId=?").run(id);
      },
    ],
  ];
};
for (const entries of [5, 255, 256, 257, 300])
  test(`damage of ${entries} entries is seen, and what comes out is the history`, async () => {
    const first = join(dir, `${n++}.sqlite`);
    const [a, b] = await base(first, entries);
    if (!a || !b) throw Error("none");
    const roll = dice(entries);
    for (let round = 0; round < 4; round++)
      for (const [what, damage] of damages(roll))
        for (const live of [false, true]) {
          const path = join(dir, `${n++}.sqlite`);
          copyFileSync(first, path);
          const said = `${what}, ${live ? "while Hub runs" : "before a start"}, round ${round}`;
          const hurt = () => {
            const db = new DatabaseSync(path);
            damage(db, a.id);
            const now = db.prepare("SELECT 1 FROM state WHERE projectId=?").get(a.id);
            db.close();
            expect(now).toBeTruthy();
          };
          if (!live) hurt();
          const store = await openCatalog(path);
          let had = live ? listSince(store, {}).projects : [];
          if (live) {
            store.get(a.id);
            hurt();
          }
          const see = () => {
            const news = listSince(store, revisionsOf(had));
            had = joined(news, had) as Project[];
            const p = had.find(({ id }) => id === a.id) as Project;
            expect(withNotes(p, store.notes).history, said).toEqual(given(path, a.id));
            return news;
          };
          if (!live) expect(see().differs, said).toHaveLength(1);
          act(store, a.id, { type: "comment", id: a.issue, note: "On" });
          see();
          act(store, a.id, { type: "progress", id: a.issue, note: "word ".repeat(200) }, "Builder");
          see();
          expect(store.get(a.id)?.revision).toBe(entries + 2);
          expect(withNotes(store.get(a.id) as Project, store.notes).history, said).toEqual(
            given(path, a.id),
          );
          expect(withNotes(store.get(b.id) as Project, store.notes).history).toEqual(
            given(path, b.id),
          );
          await store.compareStates(0);
          expect(
            store.differs().map(({ id }) => id),
            said,
          ).toEqual([a.id]);
          expect(store.rebuildState(a.id)).toBe(true);
          act(store, a.id, { type: "comment", id: a.issue, note: "Again" });
          await store.compareStates(0);
          expect(store.differs(), said).toEqual([]);
          store.close();
        }
    // It opens 80 catalogs, and a slow disk at GitHub took just over a minute for them.
  }, 180_000);

test("two connections that write in turns, and one that is rolled back", async () => {
  const path = join(dir, `${n++}.sqlite`);
  const [a] = await base(path, 254);
  if (!a) throw Error("none");
  const [one, two] = [await openCatalog(path), await openCatalog(path)];
  const roll = dice(3);
  for (let i = 0; i < 60; i++) {
    const store = roll() < 0.5 ? one : two;
    if (roll() < 0.3)
      expect(() =>
        store.work(
          {
            ...{ projectId: a.id, requestId: uuid(), expectedRevision: 3 },
            action: { type: "comment", id: a.issue, note: "Late" },
          },
          "desktop-owner",
        ),
      ).toThrow();
    act(store, a.id, { type: "comment", id: a.issue, note: `Turn ${i}` });
    const other = store === one ? two : one;
    expect(withNotes(other.get(a.id) as Project, other.notes).history).toEqual(given(path, a.id));
  }
  expect([one.differs(), two.differs()]).toEqual([[], []]);
  one.close();
  two.close();
}, 60_000);

test("those who show the projects hear of a difference that a refused write found", async () => {
  const path = join(dir, `${n++}.sqlite`);
  const [a] = await base(path, 5);
  if (!a) throw Error("none");
  const db = new DatabaseSync(path);
  db.prepare("UPDATE state_block SET digest='x' WHERE projectId=?").run(a.id);
  db.close();
  const store = await openCatalog(path);
  let heard = 0;
  store.onSaved(() => heard++);
  // An agent that is behind, which is the first to read this project.
  expect(() =>
    store.work(
      {
        ...{ projectId: a.id, requestId: uuid(), expectedRevision: 2 },
        action: { type: "comment", id: a.issue, note: "Late" },
      },
      "desktop-owner",
    ),
  ).toThrow();
  const [differs, told] = [store.differs().length, heard];
  const kept = new DatabaseSync(path);
  const wrong = kept.prepare("SELECT wrong FROM state WHERE projectId=?").get(a.id)?.wrong;
  kept.close();
  // Reading it again finds nothing new to say either.
  store.get(a.id);
  await store.compareStates(0);
  const last = heard;
  closed(store);
  expect(differs).toBe(1);
  expect({ told, last, wrong: wrong !== null }).toEqual({ told: 1, last: 1, wrong: true });
});
