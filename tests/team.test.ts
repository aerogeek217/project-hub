import { expect, test, vi } from "vitest";
import { teamCommand } from "../packages/contracts/team";

test("agent callers cannot supply grants, owner verdicts or publication details", () => {
  for (const extra of [{ grant: "publish" }, { approved: true }, { title: "unreviewed" }])
    expect(
      teamCommand.safeParse({ type: "publish", id: crypto.randomUUID(), ...extra }).success,
    ).toBe(false);
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Project } from "../packages/contracts";
import type { Operations } from "../packages/contracts/operations";
import type { TeamCommand } from "../packages/contracts/team";
import { operate } from "../packages/core/operations";
import { availability } from "../packages/core/team";
import { workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";

test("role separation, handoff, override, revocation, budget, atomic issue and recovery", async () => {
  const root = mkdtempSync(join(tmpdir(), "hub team "));
  const file = join(root, "catalog.sqlite");
  const initial = await openCatalog(file);
  const p = initial.save({
    version: 2,
    expectedRevision: 0,
    requestId: crypto.randomUUID(),
    fields: { title: "Bench" },
  });
  initial.close();
  const old = new DatabaseSync(file);
  old.exec("DROP TABLE definitions; PRAGMA user_version=11");
  old.close();
  const db = await openCatalog(file);
  const inject = new DatabaseSync(file);
  try {
    let approve = true;
    const read = () => db.readOperations(p.id);
    const project = () => db.get(p.id) ?? p;
    const port = {
      read,
      project,
      write: (data: Operations, n: number, updated?: Project) =>
        db.writeOperations(p.id, data, n, updated),
      approve: async () => approve,
    };
    const call = (command: TeamCommand) =>
      operate(
        {
          projectId: p.id,
          projectRevision: project().revision,
          expected: read().revision,
          action: { type: "team", command },
        },
        port,
      );
    const latest = () => {
      const t = read().teams.at(-1);
      if (!t) throw Error("No team");
      return t;
    };
    const start = async (budget: number) => {
      expect(
        (
          await call({
            type: "open",
            goal: "Inspect sample",
            evidence: "Record two measurements",
            budget,
          })
        ).ok,
      ).toBe(true);
      return latest().id;
    };
    const delegate = (id: string, role: "Planner" | "Reviewer") =>
      call({ type: "delegate", role, id });
    const expiring = await start(2);
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 1800001);
    try {
      expect(availability(latest())).toBe("Grant expired");
      expect((await delegate(expiring, "Planner")).ok).toBe(false);
    } finally {
      clock.mockRestore();
    }
    const failed = await start(3);
    await delegate(failed, "Planner");
    await call({
      type: "override",
      id: failed,
      proposal: { title: "Check sample", evidence: "ok" },
    });
    await call({ type: "handoff", id: failed });
    await delegate(failed, "Reviewer");
    expect(latest().stage).toBe("Changes requested");
    expect((await call({ type: "publish", id: failed })).ok).toBe(false);
    const first = await start(1);
    expect((await delegate(first, "Reviewer")).ok).toBe(false);
    await delegate(first, "Planner");
    expect(availability(latest())).toBe("Budget exhausted");
    expect((await call({ type: "handoff", id: first })).ok).toBe(false);
    const second = await start(2);
    await delegate(second, "Planner");
    expect((await delegate(second, "Reviewer")).ok).toBe(false);
    await call({ type: "handoff", id: second });
    await call({ type: "revoke", role: "Reviewer", id: second });
    expect((await delegate(second, "Reviewer")).ok).toBe(false);
    expect(latest().spent).toBe(1);
    const id = await start(3);
    await delegate(id, "Planner");
    await call({ type: "handoff", id });
    await delegate(id, "Reviewer");
    expect(latest().stage).toBe("Reviewed");
    await call({
      type: "override",
      id,
      proposal: { title: "Revised task", evidence: "Verify readings in report" },
    });
    expect((await call({ type: "publish", id })).ok).toBe(false);
    await call({ type: "handoff", id });
    await delegate(id, "Reviewer");
    expect(latest().spent).toBe(3);
    approve = false;
    expect((await call({ type: "publish", id })).ok).toBe(false);
    approve = true;
    inject.exec(
      "CREATE TRIGGER fail BEFORE UPDATE ON operations BEGIN SELECT RAISE(ABORT,'injected'); END",
    );
    expect((await call({ type: "publish", id })).ok).toBe(false);
    expect(workspace(project()).items.size).toBe(0);
    inject.exec("DROP TRIGGER fail");
    const results = await Promise.all([
      call({ type: "publish", id }),
      call({ type: "publish", id }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect([...workspace(project()).items.values()].map((i) => i.title)).toEqual(["Revised task"]);
    expect(latest().audit.map((e) => e.actor)).toEqual([
      "Owner",
      "Planner",
      "Owner",
      "Reviewer",
      "Owner",
      "Owner",
      "Reviewer",
      "Owner",
    ]);
    const dir = join(root, "copy");
    restoreBackup(await saveBackup(file), dir);
    const restored = await openCatalog(join(dir, "catalog.sqlite"));
    try {
      expect(restored.readOperations(p.id)).toEqual(read());
      expect(restored.get(p.id)).toEqual(project());
    } finally {
      restored.close();
    }
  } finally {
    inject.close();
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});
