import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { conversation, definitions, preview } from "../packages/core/planning";
import { workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";

const idea = {
  type: "idea",
  title: "Garden",
  category: "Design",
  prompt: "What would prove the concept?",
  text: "Try a small planter",
};
test("preview has no effects and promotion is atomic and replayable", async () => {
  const db = await openCatalog(":memory:");
  try {
    const id = crypto.randomUUID();
    await db.plan({ requestId: id, expected: 0, action: idea }, undefined);
    await db.plan(
      {
        requestId: crypto.randomUUID(),
        expected: 1,
        action: {
          type: "turn",
          ideaId: id,
          kind: "Research",
          text: "Clay dries out",
          source: "Field notes",
        },
      },
      undefined,
    );
    const draft = preview(db.planning(), id);
    expect(db.all()).toEqual([]);
    expect(db.planning()).toHaveLength(2);
    const request = {
      requestId: crypto.randomUUID(),
      expected: 2,
      action: { type: "promote", ideaId: id, draft },
    };
    const out = await db.plan(request, undefined);
    expect(await db.plan(request, undefined)).toEqual(out);
    expect(db.all()).toHaveLength(1);
    await expect(
      db.plan({ ...request, expected: 3, requestId: crypto.randomUUID() }, undefined),
    ).rejects.toThrow();
    const project = db.get(out.projectId ?? "");
    if (!project) throw Error("Missing project");
    expect(workspace(project).documents.size).toBeGreaterThanOrEqual(3);
    expect(workspace(project).items.size).toBeGreaterThanOrEqual(2);
    expect(db.planning()).toHaveLength(3);
  } finally {
    db.close();
  }
});

test("a late failure rolls back every project row, and concurrent promotions have one winner", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-plan-"));
  const file = join(dir, "catalog.sqlite");
  const db = await openCatalog(file);
  const second = await openCatalog(file);
  const raw = new DatabaseSync(file);
  try {
    const ideaId = crypto.randomUUID();
    await db.plan({ requestId: ideaId, expected: 0, action: idea }, undefined);
    const draft = preview(db.planning(), ideaId);
    const cmd = {
      requestId: crypto.randomUUID(),
      expected: 1,
      action: { type: "promote", ideaId, draft },
    };
    raw.exec(
      "CREATE TRIGGER interrupt BEFORE INSERT ON planning BEGIN SELECT RAISE(ABORT,'stop'); END",
    );
    await expect(db.plan(cmd, undefined)).rejects.toThrow("stop");
    expect(db.all()).toEqual([]);
    expect(db.planning()).toHaveLength(1);
    raw.exec("DROP TRIGGER interrupt");
    const results = await Promise.allSettled([
      db.plan(cmd, undefined),
      second.plan({ ...cmd, requestId: crypto.randomUUID() }, undefined),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const promotion = conversation(db.planning(), ideaId).promotion;
    const project = db.get(promotion?.projectId ?? "");
    if (!project) throw Error("Missing project");
    const { items, documents } = workspace(project);
    expect(new Set(promotion?.children)).toEqual(new Set([...items.keys(), ...documents.keys()]));
    expect([...items.values()].filter((i) => i.kind === "Issue").map((i) => i.lane)).toEqual([
      "Now",
      "Next",
      "Later",
    ]);
    expect([...items.values()].at(-1)?.dependencies).toEqual([[...items.keys()][2]]);
    expect(db.all()).toHaveLength(1);
    await expect(
      db.plan(
        {
          requestId: crypto.randomUUID(),
          expected: 2,
          action: { type: "turn", ideaId, kind: "Note", text: "late", source: "" },
        },
        undefined,
      ),
    ).rejects.toThrow("Conflict");
    const snapshot = await saveBackup(file);
    const recovered = join(dir, "copy");
    restoreBackup(snapshot, recovered);
    const copy = await openCatalog(join(recovered, "catalog.sqlite"));
    try {
      expect(copy.planning()).toEqual(db.planning());
      expect(copy.get(project.id)).toEqual(project);
    } finally {
      copy.close();
    }
    const out = join(dir, "export");
    await exportCatalog(recovered, out);
    expect(JSON.parse(readFileSync(join(out, "planning.json"), "utf8")).entries).toEqual(
      db.planning(),
    );
    expect(readFileSync(join(out, "projects.md"), "utf8")).toContain(ideaId);
  } finally {
    raw.close();
    second.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test("pinned skills, human gates and evidence survive edits and refuse stale or executable steps", async () => {
  const db = await openCatalog(":memory:");
  const step = { instruction: "Read notes", gate: true, evidence: "Signed review" };
  const content = { title: "Review", purpose: "Check quality", steps: [step] };
  const save = (action: unknown) =>
    db.plan({ requestId: crypto.randomUUID(), expected: db.planning().length, action }, undefined);
  try {
    const skill = await save({ type: "publish", kind: "Skill", content });
    const workflow = {
      type: "publish",
      kind: "Workflow",
      content: { ...content, steps: [{ ...step, skillId: skill.requestId }] },
    };
    const first = await save(workflow);
    const revised = {
      ...content,
      steps: [{ ...step, instruction: "New step", gate: false, evidence: "Notes" }],
    };
    await save({ type: "publish", kind: "Skill", previous: skill.requestId, content: revised });
    const next = await save({ ...workflow, previous: first.requestId, content: revised });
    expect(next.publication?.series).toBe(first.requestId);
    expect(next.publication?.version).toBe("2.0.0");
    expect(next.publication?.digest).not.toBe(first.publication?.digest);
    await expect(save({ ...workflow, previous: first.requestId })).rejects.toThrow();
    for (const extra of [
      { skillId: crypto.randomUUID() },
      { skillId: first.requestId },
      { command: "never" },
      { evidence: "" },
    ]) {
      await expect(
        save({ ...workflow, content: { ...content, steps: [{ ...step, ...extra }] } }),
      ).rejects.toThrow();
    }
    const all = definitions(db.planning());
    expect(all).toHaveLength(4);
    expect(all[1]?.content).toEqual(workflow.content);
    expect(all[0]?.content.steps[0]).toEqual(step);
  } finally {
    db.close();
  }
});
