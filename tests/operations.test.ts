import { expect, test } from "vitest";
import { manifest } from "../packages/contracts/operations";
import { proposeTool, verifyTool } from "../packages/core/tools";

test("proposed tools require bounded schemas, supported permissions and independent fixtures", async () => {
  const draft = proposeTool("words");
  expect(manifest.safeParse({ ...draft, command: "untrusted" }).success).toBe(false);
  expect(manifest.safeParse({ ...draft, permissions: ["machine.control"] }).success).toBe(false);
  expect(manifest.safeParse({ ...draft, input: { $ref: "https://example.invalid" } }).success).toBe(
    false,
  );
  expect(await verifyTool(draft)).toEqual([]);
  expect(
    await verifyTool({ ...draft, dependencies: [{ id: "missing", version: "1.0.0" }] }),
  ).toContain("Missing missing@1.0.0");
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Action, type Operations, operationRequest } from "../packages/contracts/operations";
import { operate, phase, ready } from "../packages/core/operations";
import { openCatalog } from "../packages/sqlite";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";

const provenance = {
  publisher: "Test",
  origin: "generated",
  platform: "Local",
  installation: "Bundled",
  restrictions: "Local",
} as const;
test("quarantine, denial, crash reconciliation, all six approvals and restored evidence", async () => {
  const root = mkdtempSync(join(tmpdir(), "ops "));
  const file = join(root, "catalog.sqlite");
  const db = await openCatalog(file);
  try {
    const p = db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Shelf" },
    });
    const read = () => db.readOperations(p.id);
    let approved = true,
      interrupt = false;
    const port = {
      project: () => p,
      read,
      approve: async () => approved,
      write: (data: Operations, n: number) => {
        if (interrupt && data.runs[0]?.attempts[0]?.state === "Succeeded") throw Error("crash");
        db.writeOperations(p.id, data, n);
      },
    };
    const call = (action: Action) =>
      operate(
        operationRequest.parse({
          projectId: p.id,
          projectRevision: 1,
          expected: read().revision,
          action,
        }),
        port,
      );
    const register = { type: "register", spec: proposeTool("words"), provenance } as const;
    expect((await call(register)).ok).toBe(true);
    expect((await call(register)).ok).toBe(false);
    const digest = read().tools[0]?.digest ?? "";
    expect((await call({ type: "activate", digest })).ok).toBe(false);
    await call({ type: "validate", digest });
    approved = false;
    expect((await call({ type: "activate", digest })).ok).toBe(false);
    approved = true;
    await call({ type: "activate", digest });
    await call({ type: "start", tool: digest, text: "Check depth" });
    const current = () => {
      const r = read().runs[0];
      if (!r) throw Error();
      return r;
    };
    const run = current().id;
    expect((await call({ type: "advance", run, step: "check" })).ok).toBe(false);
    const first = { type: "advance", run, step: "draft" } as const;
    approved = false;
    expect((await call(first)).ok).toBe(false);
    expect(current().attempts).toHaveLength(0);
    approved = true;
    interrupt = true;
    await call(first);
    expect(phase(current())).toBe("Unresolved attempt");
    interrupt = false;
    expect((await call(first)).ok).toBe(false);
    await call({ type: "reconcile", run });
    for (let i = 0; i < 6; i++)
      expect((await call({ type: "advance", run, step: ready(current())[0]?.id ?? "" })).ok).toBe(
        true,
      );
    expect(phase(current())).toBe("Succeeded");
    expect(current().attempts[0]?.effect).toBe(current().attempts[1]?.effect);
    const dest = join(root, "restore");
    restoreBackup(await saveBackup(file), dest);
    const copy = await openCatalog(join(dest, "catalog.sqlite"));
    try {
      expect(copy.readOperations(p.id)).toEqual(read());
    } finally {
      copy.close();
    }
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});
