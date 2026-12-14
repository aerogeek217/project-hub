import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { buildSync } from "esbuild";
import { expect, test, vi } from "vitest";
import { project } from "../packages/contracts";
import { type Adapter, dailyCap, generate, Interrupted, plan } from "../packages/core/inference";
import { adapters } from "../packages/inference";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";

const fixture = project.parse({
  id: "fixture",
  revision: 1,
  title: "Workshop",
  brief: "Review sketches",
  nextAction: "Private",
  history: [],
});
test("only approved excerpts reach planning", () => {
  const selection = {
    projectId: fixture.id,
    expectedRevision: 1,
    task: "resume",
    model: "fake",
    sources: ["brief"],
  } as const;
  const preview = plan(fixture, { ...selection, sources: ["brief"] });
  expect(JSON.stringify(preview)).not.toContain("Private");
  expect(preview.maximum).toBe(0);
});
const request = {
  projectId: fixture.id,
  expectedRevision: 1,
  task: "resume" as const,
  model: "anthropic-sim" as const,
  sources: ["brief"],
};
test("simulated and fake models preserve citations and omit private documents", async () => {
  const db = await openCatalog(":memory:");
  try {
    const p = db.save({
      version: 2,
      expectedRevision: 0,
      requestId: crypto.randomUUID(),
      fields: { title: "Personal", brief: "Check design" },
    });
    const linked = db.work(
      {
        projectId: p.id,
        requestId: crypto.randomUUID(),
        expectedRevision: 1,
        action: {
          type: "document",
          fields: { title: "Private", kind: "Decision", body: "NEVER SELECTED", source: 1 },
        },
      },
      "owner",
    );
    const input = { ...request, projectId: p.id, expectedRevision: 2 };
    const simulated = await generate(linked, input, db.ledger, adapters);
    const fake = await generate(linked, { ...input, model: "fake" }, db.ledger, adapters);
    expect(simulated).toMatchObject({ ok: true, text: "Check design [Brief v2]" });
    expect(fake).toMatchObject({ ok: true, text: "Check design [Brief v2]", actual: 0 });
    expect(JSON.stringify(plan(linked, input))).not.toContain("NEVER SELECTED");
    expect(
      await generate(linked, { ...input, model: "unknown" }, db.ledger, adapters),
    ).toMatchObject({ reason: "invalid" });
    expect(
      await generate(linked, { ...input, expectedRevision: 1 }, db.ledger, adapters),
    ).toMatchObject({ reason: "conflict" });
    expect(db.get(p.id)).toEqual(linked);
  } finally {
    db.close();
  }
});
test("two independent writers cannot overbook the same daily allowance", async () => {
  const dir = mkdtempSync(join(tmpdir(), "budget-"));
  const path = join(dir, "catalog.sqlite");
  const db = await openCatalog(path);
  const threads: Worker[] = [];
  try {
    const file = join(dir, "ledger.cjs");
    buildSync({
      entryPoints: ["packages/sqlite/ledger.ts"],
      bundle: true,
      platform: "node",
      outfile: file,
    });
    const gate = new Int32Array(new SharedArrayBuffer(4));
    const results = await Promise.all(
      ["one", "two"].map(
        (id) =>
          new Promise<boolean>((resolve, reject) => {
            const t = new Worker(
              `
 const {workerData:d,parentPort}=require("node:worker_threads")
 const db=new (require("node:sqlite").DatabaseSync)(d.path)
 db.exec("PRAGMA busy_timeout=5000")
 const ledger=require(d.file).budget(db,()=>new Date("2026-01-01T12:00:00Z"))
 Atomics.add(d.gate,0,1)
 Atomics.notify(d.gate,0)
 if(Atomics.wait(d.gate,0,1,5000)==="timed-out")throw Error("race timeout")
 const result=ledger.reserve(d.id,"resume","anthropic-sim",60)
 db.close()
 parentPort.postMessage(result)
 `,
              { eval: true, workerData: { path, file, gate, id } },
            );
            threads.push(t);
            t.on("error", reject);
            t.on("message", resolve);
          }),
      ),
    );
    expect(results.sort()).toEqual([false, true]);
  } finally {
    await Promise.all(threads.map((t) => t.terminate()));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 20000);
test("interruption, crash recovery, no secret in errors, catalog, backup or exports", async () => {
  const dir = mkdtempSync(join(tmpdir(), "usage-"));
  const path = join(dir, "catalog.sqlite");
  const db = await openCatalog(path);
  const logs = (["log", "warn", "error", "info", "debug"] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  );
  const canary = `synthetic-secret-${crypto.randomUUID()}`;
  try {
    const failing: Adapter = {
      async complete() {
        throw new Interrupted(1);
      },
    };
    const stopped = await generate(fixture, request, db.ledger, {
      ...adapters,
      "anthropic-sim": failing,
    });
    expect(stopped).toEqual({ ok: false, reason: "interrupted" });
    expect(db.ledger.used()).toBe(1);
    const broken: Adapter = {
      async complete() {
        throw Error(canary);
      },
    };
    const result = await generate(fixture, request, db.ledger, {
      ...adapters,
      "anthropic-sim": broken,
    });
    expect(result).toEqual(stopped);
    const expected = 1 + plan(fixture, request).maximum;
    expect(db.ledger.used()).toBe(expected);
    const reservation = crypto.randomUUID();
    expect(db.ledger.reserve(reservation, "resume", "anthropic-sim", dailyCap - expected)).toBe(
      true,
    );
    expect(await generate(fixture, request, db.ledger, adapters)).toMatchObject({
      reason: "budget",
    });
    db.ledger.recover();
    expect(() => db.ledger.settle(reservation, 0, false)).toThrow();
    const snapshot = await saveBackup(path);
    const copy = join(dir, "copy");
    restoreBackup(snapshot, copy);
    const restored = await openCatalog(join(copy, "catalog.sqlite"));
    try {
      expect(restored.ledger.used()).toBe(dailyCap);
    } finally {
      restored.close();
    }
    await exportCatalog(copy, join(dir, "export"));
    for (const log of logs) expect(log).not.toHaveBeenCalled();
    for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
      if (entry.isFile())
        expect(readFileSync(join(entry.parentPath, entry.name)).includes(canary)).toBe(false);
    }
  } finally {
    for (const log of logs) log.mockRestore();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
