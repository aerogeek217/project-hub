import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { project } from "../packages/contracts";
import { inspectLocation } from "../packages/platform/locations";
import { shortcutSession } from "../packages/platform/shortcuts";

test("only a picked application and an approved project folder may launch", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub shortcuts "));
  try {
    const path = join(dir, "Tool name.exe");
    writeFileSync(path, "mock");
    const folder = await inspectLocation(dir, "folder");
    const p = project.parse({
      id: "sample",
      title: "Sample",
      revision: 1,
      history: [],
      locations: [folder],
    });
    const calls: string[][] = [];
    let yes = false;
    const session = shortcutSession(
      dir,
      () => p,
      async (exe, args) => {
        calls.push([exe, ...args]);
      },
    );
    const prompts = { choose: async () => path, confirm: async () => yes, authorize: () => {} };
    const send = (cmd: unknown) => session(cmd, prompts);
    expect((await send({ type: "add", path })).status).toBe("invalid");
    expect((await send({ type: "add" })).status).toBe("cancelled");
    yes = true;
    const entry = (await send({ type: "add" })).items[0];
    const launch = {
      type: "open",
      id: entry?.id,
      projectId: p.id,
      revision: 1,
      locationId: folder.id,
    };
    expect((await send({ ...launch, args: ["--invalid"] })).status).toBe("invalid");
    yes = false;
    await send(launch);
    expect(calls).toHaveLength(0);
    yes = true;
    expect((await send(launch)).status).toBe("opened");
    expect(calls).toEqual([[path, dir]]);
    writeFileSync(path, "changed");
    expect((await send(launch)).status).toBe("unavailable");
    expect(calls).toHaveLength(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
