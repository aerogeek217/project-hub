import { expect, test } from "vitest";
import { type Change, type Project, project } from "../packages/contracts";
import { changeFor, nearest, runBulk, summarize } from "../packages/core/bulk";
import { applyChange, Conflict } from "../packages/core/index";

/* Synthetic projects only (B33). */
const at = new Date(2026, 2, 14, 12).toISOString();
function fixture(title: string, over: Record<string, unknown> = {}) {
  const fields = { title, status: "Active", ...over };
  return project.parse({
    ...fields,
    id: crypto.randomUUID(),
    key: title.slice(0, 2).toUpperCase(),
    revision: 1,
    history: [{ before: null, after: fields, revision: 1, actor: "Owner", at }],
  });
}

/** The projects as they are saved, with the rule of the store. */
function kept(projects: Project[]) {
  const store = new Map<string, Project>(projects.map((p) => [p.id, p]));
  return {
    store,
    newest: async (id: string) => store.get(id),
    write: async (change: Change) => {
      try {
        const next = applyChange(store.get(change.id ?? ""), change, "x", at);
        store.set(next.id, next);
        return { ok: true as const, project: next };
      } catch (error) {
        if (error instanceof Conflict) return { ok: false as const, reason: "conflict" as const };
        throw error;
      }
    },
  };
}

test("a board or bulk change keeps every other field and checks the revision (B33)", () => {
  const p = fixture("Lamp", { nextAction: "Wire", categories: ["Electronics"], tags: ["Desk"] });
  const out = changeFor(p, { field: "status", value: "Paused" }, crypto.randomUUID());
  if (!("change" in out)) throw Error("expected a change");
  expect(out.change.expectedRevision).toBe(1);
  const saved = applyChange(p, out.change, "x", at);
  expect(saved).toMatchObject({ status: "Paused", nextAction: "Wire", key: "LA", tags: ["Desk"] });
  expect(saved.history.at(-1)?.before?.status).toBe("Active");
  // A save from the revision the owner saw fails once someone else saved first.
  expect(() => applyChange(saved, out.change, "x", at)).toThrow(Conflict);
  expect(changeFor(p, { field: "status", value: "Active" }, "r")).toEqual({ skip: "unchanged" });
  expect(changeFor(p, { field: "category", op: "add", value: "electronics" }, "r")).toEqual({
    skip: "unchanged",
  });
  const tagged = changeFor(p, { field: "tag", op: "add", value: "Brass" }, crypto.randomUUID());
  expect("change" in tagged && tagged.change.fields.tags).toEqual(["Desk", "Brass"]);
  const removed = changeFor(p, { field: "tag", op: "remove", value: "desk" }, crypto.randomUUID());
  expect("change" in removed && removed.change.fields.tags).toEqual([]);
  const full = fixture("Full", { tags: Array.from({ length: 32 }, (_, i) => `t${i}`) });
  expect(changeFor(full, { field: "tag", op: "add", value: "more" }, "r")).toEqual({
    skip: "limit",
  });
});

test("bulk saves each project separately and reports each result (B33)", async () => {
  const projects = [
    fixture("Alpha"),
    fixture("Bravo", { priority: "High" }),
    fixture("Charlie"),
    fixture("Delta"),
  ];
  const { store, newest, write } = kept(projects);
  // Somebody else gave Charlie another priority after the owner selected it.
  const charlie = projects[2] as Project;
  store.set(charlie.id, { ...charlie, priority: "Low", revision: 2 });
  const calls: Change[] = [];
  const save = async (change: Change) => {
    calls.push(change);
    if (change.id === projects[3]?.id) throw Error("storage");
    return write(change);
  };
  const outcomes = await runBulk(projects, { field: "priority", value: "High" }, save, newest);
  expect(outcomes.map((o) => [o.title, o.result])).toEqual([
    ["Alpha", "saved"],
    ["Bravo", "unchanged"],
    ["Charlie", "conflict"],
    ["Delta", "failed"],
  ]);
  expect(calls).toHaveLength(3);
  expect(new Set(calls.map((c) => c.requestId)).size).toBe(3);
  expect(store.get(charlie.id)?.priority).toBe("Low");
  expect(summarize(outcomes)).toBe(
    "Saved 1 of 4. 1 had this already. Somebody changed 1 in the meantime. Hub couldn't save 1.",
  );
});

test("a bulk change goes on what agents wrote meanwhile, and keeps it (B141)", async () => {
  const [one, two] = [fixture("One"), fixture("Two")];
  const { store, newest, write } = kept([one, two]);
  store.set(one.id, { ...one, tags: ["Theirs"], nextAction: "Order it", revision: 4 });
  const high = await runBulk([one, two], { field: "priority", value: "High" }, write, newest);
  expect(high.map((o) => o.result)).toEqual(["saved", "saved"]);
  expect(store.get(one.id)).toMatchObject({
    priority: "High",
    tags: ["Theirs"],
    nextAction: "Order it",
  });
  const tag = { field: "tag", op: "add", value: "Mine" } as const;
  expect((await runBulk([one], tag, write, newest)).map((o) => o.result)).toEqual(["saved"]);
  expect(store.get(one.id)?.tags).toEqual(["Theirs", "Mine"]);

  // One that is written all the time, or that is gone, is told and never tried for ever.
  let calls = 0;
  const never = async () => {
    calls++;
    const now = store.get(two.id) as Project;
    store.set(two.id, { ...now, revision: now.revision + 1 });
    return { ok: false as const, reason: "conflict" as const };
  };
  expect((await runBulk([two], tag, never, newest))[0]?.result).toBe("conflict");
  expect(calls).toBe(3);
  expect((await runBulk([two], tag, never, async () => undefined))[0]?.result).toBe("conflict");
});

test("arrow keys move by position in a wrapping grid and a board (B33)", () => {
  const box = (x: number, y: number) => ({ x, y, width: 100, height: 80 });
  // Three columns, two rows, the last row short.
  const grid = [box(0, 0), box(120, 0), box(240, 0), box(0, 100), box(120, 100)];
  expect(nearest(grid, 0, "ArrowRight")).toBe(1);
  expect(nearest(grid, 2, "ArrowRight")).toBe(3);
  expect(nearest(grid, 3, "ArrowLeft")).toBe(2);
  expect(nearest(grid, 1, "ArrowDown")).toBe(4);
  expect(nearest(grid, 2, "ArrowDown")).toBe(2);
  expect(nearest(grid, 4, "ArrowUp")).toBe(1);
  expect(nearest(grid, 4, "ArrowRight")).toBe(4);
  // A board: two columns, the first with three cards.
  const board = [box(0, 0), box(0, 90), box(0, 180), box(120, 0)];
  expect(nearest(board, 2, "ArrowRight")).toBe(3);
  expect(nearest(board, 3, "ArrowLeft")).toBe(0);
  expect(nearest(board, 0, "ArrowDown")).toBe(1);
  expect(nearest(board, 3, "ArrowRight")).toBe(3);
  expect(nearest(board, 2, "ArrowLeft")).toBe(2);
});
