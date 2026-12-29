import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { event, type Project } from "../packages/contracts";
import { withNotes } from "../packages/core/notes";
import { listSince } from "../packages/core/since";
import { openCatalog } from "../packages/sqlite";

const uuid = () => crypto.randomUUID();
test("a save that fails after its lines were added leaves nothing of them, at the edge of a block too", async () => {
  const dir = mkdtempSync(join(tmpdir(), "state-roll-"));
  const path = join(dir, "catalog.sqlite");
  const store = await openCatalog(path);
  const { id } = store.save({
    ...{ version: 2, requestId: uuid(), expectedRevision: 0, fields: { title: "Shed" } },
  });
  const now = () => store.get(id) as Project;
  const act = (action: object, agent?: string, requestId = uuid()) => {
    const cmd = { projectId: id, requestId, expectedRevision: now().revision, action };
    store.work(cmd, agent ? "g/s1" : "desktop-owner", agent);
    return requestId;
  };
  const issue = act({ type: "create", fields: { kind: "Issue", title: "Hinge" } });
  act({ type: "claim", id: issue, worker: { kind: "Agent", name: "Builder" } }, "Builder");
  const given = () => {
    const db = new DatabaseSync(path);
    const rows = db.prepare("SELECT record FROM history ORDER BY revision").all();
    db.close();
    return rows.map((row) => event.parse(JSON.parse(String(row.record))));
  };
  let failed = 0;
  let edges = 0;
  while (now().revision < 262) {
    const { revision, id: _id, history: _h, locations: _l, ...fields } = now();
    if (revision > 252 || revision < 5) {
      edges++;
      const wrong = { ...fields, title: `Never ${revision}`, cover: "a".repeat(64) };
      try {
        store.save({
          version: 2,
          requestId: uuid(),
          id,
          expectedRevision: revision,
          fields: wrong,
        });
      } catch (error) {
        failed++;
        expect(String(error)).toContain("Missing cover data");
      }
      expect(now().revision).toBe(revision);
      expect(withNotes(now(), store.notes).history).toEqual(given());
      expect(listSince(store, {}).projects[0]?.history).toHaveLength(revision);
    }
    act({ type: "progress", id: issue, note: `${revision} ${"long ".repeat(100)}` }, "Builder");
  }
  expect([failed > 5, failed]).toEqual([true, edges]);
  await store.compareStates(0);
  expect(store.differs()).toEqual([]);
  expect(withNotes(now(), store.notes).history).toEqual(given());
  store.close();
  rmSync(dir, { recursive: true, force: true });
}, 30_000);
