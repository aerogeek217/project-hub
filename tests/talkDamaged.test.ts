import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { waitingForOwner } from "../packages/core/discussionDesk";
import { bench, type Reply, setClock, uuid } from "./timed";

/* One project that can't be read holds up nothing in the others (B150, W26), on a real file. */
setClock();
const owner = { kind: "Owner" };
/** Two projects with an issue and a question to the owner on each. */
async function two(path: string) {
  const b = await bench(path);
  const other = b.store.save({
    ...{ version: 2, requestId: uuid(), expectedRevision: 0 },
    fields: { title: "Other", key: "OT" },
  }).id;
  b.issue("Rear cover");
  b.write(other, { type: "create", fields: { kind: "Issue", title: "Lid" } });
  const say = (p: string, item: string, body: string, more: object = {}) =>
    b.ask(p, "Nav/a", "discuss", {
      action: { type: "start", item, kind: "question", body, to: owner, ...more },
    });
  expect(say(b.p, "DE-1", "Blue or green?").ok).toBe(true);
  expect(say(other, "OT-1", "Brass or steel?").ok).toBe(true);
  return { ...b, other, say };
}
/** Runs what somebody else, or a failing disk, could do to the file. */
const damage = (path: string, sql: string, id: string) => {
  const db = new DatabaseSync(path);
  expect(db.prepare(sql).run(id).changes).toBeGreaterThan(0);
  db.close();
};
const onFile = async (run: (path: string) => Promise<void>) => {
  const dir = mkdtempSync(join(tmpdir(), "hub-damaged-"));
  try {
    await run(join(dir, "catalog.sqlite"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
const history = `UPDATE history SET record='{"broken":1}' WHERE projectId=?`;
const messages = `UPDATE discussion SET record='{"broken":1}' WHERE projectId=?`;

test("a project that can't be read empties the questions of no other (B150, W26)", async () => {
  await onFile(async (path) => {
    const made = await two(path);
    made.store.close();
    damage(path, history, made.other);
    const { store, p } = await bench(path);
    const { other } = made;
    expect(() => store.get(other)).toThrow();
    const waits = () =>
      waitingForOwner(store as never, store.discussedProjects()).map((w) => [
        w.projectId,
        w.line,
        !!w.item,
      ]);
    // Its own question is there too, though nobody can say on which issue.
    const all = [
      [p, "Blue or green?", true],
      [other, "Brass or steel?", false],
    ];
    expect(waits().sort()).toEqual(all.sort());
    // And so it is the next time, when nothing has changed since.
    expect(waits().sort()).toEqual(all.sort());
    store.close();
  });
});

test("neither does one whose messages can't be read (B150, W26)", async () => {
  await onFile(async (path) => {
    const made = await two(path);
    made.store.close();
    damage(path, messages, made.other);
    const { store } = await bench(path);
    for (let look = 0; look < 2; look++)
      expect(
        waitingForOwner(store as never, store.discussedProjects()).map((w: Reply) => w.line),
      ).toEqual(["Blue or green?"]);
    // Whoever is about to go by the questions of that one hears that nobody could look.
    const sure = (id: string) =>
      waitingForOwner(store as never, store.discussedProjects(), id).length;
    expect(() => sure(made.other)).toThrow();
    expect(sure(made.p)).toBe(1);
    store.close();
  });
});
