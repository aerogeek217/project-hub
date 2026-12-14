import { expect, test } from "vitest";
import { checkedGraph, parallelReview } from "../packages/core/automation";

test("typed graph rejects cycles, duplicate names, nondependencies and incompatible bindings", () => {
  expect(checkedGraph(parallelReview)).toHaveLength(5);
  for (const patch of [
    { needs: ["accept"] },
    { id: "accept" },
    { input: "measure" },
    { input: "measure", needs: ["measure"] },
  ])
    expect(() =>
      checkedGraph(parallelReview.map((s) => (s.id === "summary" ? { ...s, ...patch } : s))),
    ).toThrow();
});

import { project } from "../packages/contracts";
import type { Action, Operations } from "../packages/contracts/operations";
import { Conflict } from "../packages/core";
import { empty, operate, phase, ready } from "../packages/core/operations";
import { proposeTool } from "../packages/core/tools";

function fixture() {
  let data = empty();
  const p = project.parse({ id: "p", title: "Mock", history: [], revision: 1 });
  let time = 0;
  const port = {
    clock: (_step: string) => time++,
    project: () => p,
    read: () => data,
    approve: async () => true,
    write: (next: Operations, n: number) => {
      if (data.revision !== n) throw new Conflict();
      data = next;
    },
  };
  const send = (action: Action) =>
    operate({ action, expected: data.revision, projectId: p.id, projectRevision: 1 }, port);
  const provenance = {
    publisher: "Test",
    origin: "generated",
    platform: "Local",
    installation: "Bundled",
    restrictions: "Local",
  } as const;
  const spec = proposeTool("words");
  async function setup() {
    await send({ type: "register", spec, provenance });
    const digest = data.tools[0]?.digest ?? "";
    await send({ type: "validate", digest });
    await send({ type: "activate", digest });
    return digest;
  }
  return { send, port, setup, provenance, spec };
}
test("failed wave blocks its descendants only, cancel and resume preserve successful effects and human gate", async () => {
  const { send, port, setup } = fixture();
  const tool = await setup();
  await send({ type: "start", tool, steps: parallelReview, text: "Check size" });
  const current = () => {
    const r = port.read().runs[0];
    if (!r) throw Error();
    return r;
  };
  const run = current().id;
  let tick = 0;
  port.clock = (id) => (id === "measure" && ++tick > 1 ? 2001 : 0);
  await send({ type: "automate", run });
  expect(phase(current())).toBe("Failed");
  expect(current().attempts).toHaveLength(3);
  expect(ready(current())).toHaveLength(1);
  expect(
    current()
      .attempts.slice(0, 2)
      .map((a) => a.approval),
  ).toEqual([current().attempts[0]?.approval, current().attempts[0]?.approval]);
  await send({ type: "cancel", run });
  expect((await send({ type: "automate", run })).ok).toBe(false);
  await send({ type: "resume", run });
  port.clock = () => 0;
  await send({ type: "automate", run });
  expect(ready(current()).map((s) => s.id)).toEqual(["accept"]);
  expect(
    new Set(
      current()
        .attempts.filter((a) => a.state === "Succeeded")
        .map((a) => a.effect),
    ).size,
  ).toBe(4);
  expect(current().attempts).toHaveLength(5);
  await send({ type: "advance", run, step: "accept" });
  expect(phase(current())).toBe("Succeeded");
});
test("pinned comparison exposes a whitespace regression without activating candidate", async () => {
  const { send, port, setup, provenance, spec } = fixture();
  const baseline = await setup();
  await send({
    type: "register",
    spec: { ...spec, adapter: "builtin.spaces", version: "2.0.0" },
    provenance,
  });
  const candidate = port.read().tools[1]?.digest ?? "";
  await send({ type: "evaluate", baseline, candidate });
  expect(port.read().evaluations[0]).toMatchObject({
    regression: true,
    before: { correct: 30, total: 30 },
    after: { cents: 0 },
  });
  expect(port.read().tools[1]?.stage).toBe("Quarantined");
  expect((await send({ type: "activate", digest: candidate })).ok).toBe(false);
});
