import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { savedStates } from "../apps/desktop/states";
import { event, type Project } from "../packages/contracts";
import { standing } from "../packages/contracts/takenBack";
import { together } from "../packages/core/computer";
import { withNotes } from "../packages/core/notes";
import { listSince } from "../packages/core/since";
import { openCatalog } from "../packages/sqlite";
import { saveBackup } from "../packages/sqlite/recovery";
import { digestOf } from "../packages/sqlite/state";

/*
 * Writes, refused writes, folders, damage in the history, the saved state and the computer's table,
 * looks, rebuilds, backups and restarts, in any order, with a window beside them (B160, B104). In
 * the end the history, what Hub has in memory, its file and the window say the same. `FROM` and
 * `TO` choose other orders.
 */
type Store = Awaited<ReturnType<typeof openCatalog>>;
type Window = typeof import("../apps/web/catalog");
const uuid = () => crypto.randomUUID();
let store: Store;
/** Answers come to the window in the order of its questions, each after a while. */
let onItsWay: () => Promise<void>;
const portfolio = {
  async list(had: unknown) {
    const reply = structuredClone({ ...listSince(store, had), checked: true });
    await onItsWay();
    return reply;
  },
  async states(input: unknown) {
    const reply = await savedStates(store).answer(input);
    await onItsWay();
    return reply;
  },
  discussionsWaiting: async () => ({ rows: [] }),
};
beforeAll(() => {
  vi.stubGlobal("window", { portfolio });
  vi.stubGlobal("location", { protocol: "file:" });
});
afterAll(() => vi.unstubAllGlobals());
async function opened(): Promise<Window> {
  vi.resetModules();
  return import("../apps/web/catalog");
}
const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const torn = '{"broken":1}';

const [from, to] = [Number(process.env.FROM ?? 1), Number(process.env.TO ?? 10)];
for (let seed = from; seed <= to; seed++)
  test(`whatever happens in the order ${seed}, everything says the same in the end`, async () => {
    let next = seed * 7919;
    const random = () => {
      next = (next * 1103515245 + 12345) & 0x7fffffff;
      return next / 0x7fffffff;
    };
    const pick = <T>(of: readonly T[]) => of[Math.floor(random() * of.length)] as T;
    const dir = mkdtempSync(join(tmpdir(), "state-random-"));
    const path = join(dir, "catalog.sqlite");
    function raw<T>(run: (db: DatabaseSync) => T): T {
      const db = new DatabaseSync(path);
      try {
        return run(db);
      } finally {
        db.close();
      }
    }
    let last: Promise<unknown> = Promise.resolve();
    onItsWay = () => {
      const ms = Math.floor(random() * 4);
      const turn = last.then(() => pause(ms));
      last = turn;
      return turn;
    };
    store = await openCatalog(path);
    const ids = ["Shed", "Radio", "Boat"].map(
      (title) =>
        store.save({ version: 2, requestId: uuid(), expectedRevision: 0, fields: { title } }).id,
    );
    const issues = new Map<string, string[]>(ids.map((id) => [id, []]));
    raw((db) =>
      db.exec(`CREATE TABLE away AS SELECT * FROM computer_entry WHERE 0;
        CREATE TABLE whole(projectId,revision,record)`),
    );
    let window = await opened();
    const log: string[] = [];
    /** The project's history as the file has it, with what the computer keeps of it. */
    const given = (id: string) =>
      raw((db) => {
        const kept = new Map(
          db
            .prepare("SELECT revision,record FROM computer_entry WHERE projectId=?")
            .all(id)
            .map((r) => [Number(r.revision), String(r.record)]),
        );
        return standing(
          db
            .prepare("SELECT record FROM history WHERE projectId=? ORDER BY revision")
            .all(id)
            .map(({ record }) => {
              const entry = event.parse(JSON.parse(String(record)));
              const detail = kept.get(entry.revision);
              return detail ? together(entry, JSON.parse(detail)) : entry;
            }),
        );
      });
    const isTorn = (id: string) =>
      raw((db) =>
        db.prepare("SELECT 1 FROM history WHERE projectId=? AND record=?").get(id, torn),
      ) !== undefined;
    const isWrong = (id: string) => store.differs().some((one) => one.id === id && !one.damaged);
    function write(id: string) {
      const expectedRevision = store.get(id)?.revision ?? 0;
      const [had, requestId] = [issues.get(id) ?? [], uuid()];
      const create = !had.length || random() < 0.2;
      const action = create
        ? { type: "create", fields: { kind: "Issue", title: `Issue ${expectedRevision}` } }
        : { type: "comment", id: pick(had), note: `Note ${expectedRevision}` };
      store.work({ projectId: id, requestId, expectedRevision, action }, "desktop-owner");
      if (create) had.push(requestId);
    }
    let folders = 0;
    const steps: Record<string, (id: string) => unknown> = {
      write,
      again: write,
      more(id) {
        for (let n = 0; n < 5; n++) write(id);
      },
      attach(id) {
        const [expectedRevision, n] = [store.get(id)?.revision ?? 0, `${++folders}`];
        store.setLocation(
          { projectId: id, expectedRevision, action: "attach", kind: "folder" },
          {
            ...{ id: uuid(), kind: "folder", path: `D:\\Q${n}`, platform: "win32", fileId: n },
            ...{ rootDevice: "7", device: "7" },
          },
        );
      },
      refused(id) {
        const { revision, id: _id, history: _h, locations: _l, ...had } = store.get(id) as Project;
        const fields = { ...had, cover: "a".repeat(64) };
        const input = { version: 2, requestId: uuid(), id, expectedRevision: revision, fields };
        expect(() => store.save(input)).toThrow("Missing cover data");
      },
      lose: (id) =>
        raw((db) => {
          db.prepare("INSERT INTO away SELECT * FROM computer_entry WHERE projectId=?").run(id);
          db.prepare("DELETE FROM computer_entry WHERE projectId=?").run(id);
        }),
      giveBack: () =>
        raw((db) =>
          db.exec("INSERT OR IGNORE INTO computer_entry SELECT * FROM away; DELETE FROM away"),
        ),
      tear: (id) =>
        raw((db) => {
          const row = db
            .prepare(
              "SELECT revision,record FROM history WHERE projectId=? AND record<>? ORDER BY random() LIMIT 1",
            )
            .get(id, torn);
          const at = [id, Number(row?.revision)] as const;
          db.prepare("INSERT INTO whole VALUES(?,?,?)").run(...at, String(row?.record));
          db.prepare("UPDATE history SET record=? WHERE projectId=? AND revision=?").run(
            torn,
            ...at,
          );
        }),
      mend: () =>
        raw((db) =>
          db.exec(`UPDATE history SET record=w.record FROM whole w
            WHERE w.projectId=history.projectId AND w.revision=history.revision;
            DELETE FROM whole`),
        ),
      damage: (id) =>
        raw((db) => db.prepare("UPDATE state_block SET digest='x' WHERE projectId=?").run(id)),
      wrongLine: (id) =>
        raw((db) => {
          const row = db
            .prepare("SELECT lines FROM state_block WHERE projectId=? AND block=0")
            .get(id);
          if (!row) return;
          const lines = String(row.lines).replace(/"(Issue|Note) \d+"/, '"Other"');
          db.prepare("UPDATE state_block SET lines=?,digest=? WHERE projectId=? AND block=0").run(
            ...[lines, digestOf(id, 0, lines), id],
          );
        }),
      check: () => window.checkStates(),
      look: () => void store.compareStates(1).catch(() => {}),
      // The owner is offered it only for one that the window says differs.
      rebuild() {
        const of = window.differingProjects().filter((one) => !one.lost && !one.damaged);
        return of.length ? window.rebuildStates(of.map((one) => one.id)) : undefined;
      },
      load: () => window.load(),
      loadLater: () => void window.load().catch(() => {}),
      backup: () => saveBackup(path, "manual", store.doubt),
      async restart() {
        await last;
        await pause(20);
        try {
          store.close();
        } catch {
          // What was damaged and not found yet is what a store of a test complains of.
        }
        store = await openCatalog(path);
        window = await opened();
      },
    };
    try {
      for (let n = 0; n < 60; n++) {
        const [name, id] = [pick(Object.keys(steps)), pick(ids)];
        log.push(`${name} ${ids.indexOf(id)}`);
        try {
          await steps[name]?.(id);
        } catch (error) {
          // Only a project of which the history and the state are both damaged can't be read.
          if (!ids.some((one) => isTorn(one) && isWrong(one))) throw error;
        }
        for (const one of ids)
          if (isWrong(one) && !isTorn(one))
            expect(store.get(one)?.history.map((e) => e.revision)).toEqual(
              given(one).map((e) => e.revision),
            );
      }
      await last;
      steps.giveBack?.("");
      steps.mend?.("");
      await pause(30);
      await store.compareStates(0);
      const differs = store.differs();
      expect(differs.filter((one) => one.lost || one.damaged)).toEqual([]);
      for (const id of ids)
        expect(withNotes(store.get(id) as Project, store.notes).history).toEqual(given(id));
      // What is in memory is in the file.
      const marked = raw((db) =>
        db.prepare("SELECT projectId id FROM state WHERE wrong IS NOT NULL").all(),
      ).map(({ id }) => String(id));
      expect(marked.sort()).toEqual(differs.map(({ id }) => id).sort());
      // Those that couldn't be read are tried again after a while.
      const clock = vi.spyOn(performance, "now").mockReturnValue(performance.now() + 60_000);
      await window.load();
      const shown = await window.load();
      clock.mockRestore();
      expect(window.unreadProjects()).toEqual([]);
      for (const id of ids)
        expect(shown.find((p) => p.id === id)?.history).toEqual(store.get(id)?.history);
      for (const { id } of differs) expect(store.rebuildState(id)).toBe(true);
      await store.compareStates(0);
      expect(store.differs()).toEqual([]);
      store.close();
    } catch (error) {
      console.log(`Order ${seed}: ${log.join(", ")}`);
      try {
        store.close();
      } catch {
        // The first failure is what counts.
      }
      throw error;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
