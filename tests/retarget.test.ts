import { expect, test } from "vitest";
import { type Project, project } from "../packages/contracts";
import { type WorkInput, workCommand } from "../packages/contracts/work";
import { ownerRows } from "../packages/core/attention";
import { historySince } from "../packages/core/clients";
import { applyWork, recheck, reserved, workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { noDefault } from "./fixtures/levels";
import { allThere } from "./fixtures/saved";

const now = new Date(2026, 11, 21, 12);
const worker = { kind: "Agent", name: "Builder" } as const;
const A = "8c1941c0f0e4a9b1c2d3e4f5a6b7c8d9e0f1a2b3";
const B = "sha256:4f2a9c1e77d05b6a8e3c1d2f9b0a7c6e5d4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b";
function fixture() {
  const fields = { title: "Demo" };
  return project.parse({
    ...fields,
    id: "sample",
    revision: 1,
    history: [{ before: null, after: fields, revision: 1, actor: "Owner", at: now.toISOString() }],
  });
}
function bench() {
  const state = { p: fixture() };
  const act = (action: WorkInput, client = "owner", at = now) => {
    const cmd = workCommand.parse({
      projectId: state.p.id,
      requestId: crypto.randomUUID(),
      expectedRevision: state.p.revision,
      action,
    });
    const agent = client.includes("/") ? "Builder" : undefined;
    state.p = applyWork(state.p, cmd, client, at, agent, noDefault);
    return cmd.requestId;
  };
  const items = () => workspace(state.p).items;
  const item = (id: string) => items().get(id);
  const last = () => state.p.history.at(-1);
  /** Everything but what the action is meant to change. */
  const rest = (id: string, ...changed: string[]) => {
    const copy: Record<string, unknown> = { ...item(id) };
    for (const key of ["revision", ...changed]) delete copy[key];
    return copy;
  };
  return { state, act, item, items, last, rest };
}
const issue = (title: string, more: object = {}) =>
  ({ type: "create", fields: { kind: "Issue", title, ...more } }) as WorkInput;

test("a retest is moved to another candidate in one write, before it starts (B75)", () => {
  const { state, act, item, items, last, rest } = bench();
  const epic = act({ type: "create", fields: { kind: "Epic", title: "Fleet" } });
  const core = act(issue("Shared core"));
  const tools = act(issue("Shared tools"));
  const retest = act(
    issue("Retest the Garage", {
      description: "Scope\nGarage only",
      parent: epic,
      dependencies: [core, tools],
      retests: [{ dependency: core, candidate: A }],
      resources: [],
      lane: "Next",
      assignee: worker,
      reviewer: { kind: "Human", name: "Owner" },
    }),
  );
  act({ type: "hold", id: retest, reason: "Wait for the delivery" });
  const before = rest(retest, "retests");
  const entries = state.p.history.length;

  // One prerequisite, from the candidate the caller believes is current.
  act({
    type: "retest",
    id: retest,
    dependency: core,
    was: A,
    candidate: B,
    note: "Delivered again",
  });
  expect(item(retest)?.retests).toEqual([{ dependency: core, candidate: B }]);
  // Nothing else moved, a hold included, and there is one entry with both values.
  expect(rest(retest, "retests")).toEqual(before);
  expect(state.p.history).toHaveLength(entries + 1);
  expect(last()?.work).toMatchObject({
    type: "retest",
    retest: { dependency: core, from: A, to: B },
    note: "Delivered again",
  });

  // A caller that read an older candidate is refused, and nothing is written.
  expect(() =>
    act({ type: "retest", id: retest, dependency: core, was: A, candidate: A }),
  ).toThrow();
  expect(() =>
    act({ type: "retest", id: retest, dependency: core, was: A, candidate: "third" }),
  ).toThrow("mismatch");
  expect(() =>
    act({ type: "retest", id: retest, dependency: tools, was: A, candidate: B }),
  ).toThrow("mismatch");
  expect(() =>
    act({ type: "retest", id: retest, dependency: core, was: null, candidate: A }),
  ).toThrow("mismatch");
  // Only a prerequisite of the item can be retested.
  expect(() =>
    act({ type: "retest", id: retest, dependency: epic, was: null, candidate: A }),
  ).toThrow("invalid");
  expect(state.p.history).toHaveLength(entries + 1);

  // An ordinary prerequisite becomes a retest, and a retest becomes ordinary again.
  act({ type: "retest", id: retest, dependency: tools, was: null, candidate: A });
  expect(item(retest)?.retests).toEqual([
    { dependency: core, candidate: B },
    { dependency: tools, candidate: A },
  ]);
  expect(last()?.work).toMatchObject({ retest: { dependency: tools, from: null, to: A } });
  act({ type: "retest", id: retest, dependency: tools, was: A, candidate: null });
  expect(item(retest)?.retests).toEqual([{ dependency: core, candidate: B }]);
  expect(last()?.work).toMatchObject({ retest: { dependency: tools, from: A, to: null } });
  expect(rest(retest, "retests")).toEqual(before);

  // The flag follows: delivered on B, the retest on B needs no fresh check.
  act({ type: "unhold", id: retest });
  act({ type: "claim", id: core, worker }, "g/provider");
  act({ type: "review", id: core, note: "Ready", candidate: B, release: true }, "g/provider");
  expect(recheck(item(retest) as never, items())).toEqual([]);

  // The agent's history read shows the prerequisite, the old and the new value.
  const line = historySince(state.p, entries, allThere).history[0];
  expect(line).toMatchObject({
    type: "retest",
    note: "Delivered again",
    retest: { from: A, to: B },
  });
});

test("a check that has started keeps the candidate its verdict is about (B75)", () => {
  const { state, act, item } = bench();
  const core = act(issue("Shared core"));
  const retest = act(
    issue("Retest the Garage", {
      dependencies: [core],
      retests: [{ dependency: core, candidate: A }],
    }),
  );
  const move = () => act({ type: "retest", id: retest, dependency: core, was: A, candidate: B });
  act({ type: "claim", id: core, worker }, "g/provider");
  act({ type: "review", id: core, note: "Ready", candidate: A, release: true }, "g/provider");

  // Under way, released, in review and accepted: refused each time.
  act({ type: "claim", id: retest, worker }, "g/tester");
  expect(move).toThrow("started");
  act({ type: "release", id: retest, note: "Paused" }, "g/tester");
  expect(move).toThrow("started");
  act({ type: "claim", id: retest, worker }, "g/tester");
  act({ type: "review", id: retest, note: "Pass on A", candidate: A, release: true }, "g/tester");
  expect(move).toThrow("started");
  act({ type: "close", id: retest });
  expect(move).toThrow("started");
  expect(item(retest)).toMatchObject({
    stage: "Done",
    retests: [{ dependency: core, candidate: A }],
  });

  // The fresh check is a new item that names the first, which stays as it was.
  const entries = state.p.history.length;
  const again = act(
    issue("Retest the Garage on the second delivery", {
      description: `Follows ${retest}`,
      dependencies: [core],
      retests: [{ dependency: core, candidate: B }],
    }),
  );
  expect(state.p.history).toHaveLength(entries + 1);
  expect(item(again)?.retests).toEqual([{ dependency: core, candidate: B }]);

  // Shelved again it still has a verdict on A, so it is not moved either.
  act({
    type: "edit",
    id: retest,
    fields: {
      kind: "Issue",
      title: "Retest the Garage",
      stage: "To do",
      dependencies: [core],
      retests: [{ dependency: core, candidate: A }],
    },
  });
  expect(item(retest)?.stage).toBe("To do");
  expect(move).toThrow("started");
  expect(item(retest)?.retests).toEqual([{ dependency: core, candidate: A }]);
  const notes = state.p.history.flatMap((h) =>
    h.work && "item" in h.work && h.work.item.id === retest && h.work.type === "review"
      ? [h.work.note]
      : [],
  );
  expect(notes).toEqual(["Pass on A"]);
});

test("what an item writes is set in one write, with every other field kept (B75)", () => {
  const { state, act, item, last, rest } = bench();
  const epic = act({ type: "create", fields: { kind: "Epic", title: "Fleet" } });
  const first = act(
    issue("Garage selection", {
      description: "Scope\nGarage only",
      parent: epic,
      lane: "Next",
      due: "2027-01-15",
      assignee: worker,
      resources: ["src/garage"],
    }),
  );
  const second = act(issue("Trainer"));
  const before = rest(first, "resources");
  const entries = state.p.history.length;

  // Set, tidied as any list is, with a note. One entry, nothing else changed.
  act({ type: "writes", id: first, resources: ["./src//garage/", "branch:garage"], note: "Wider" });
  expect(item(first)?.resources).toEqual(["src/garage", "branch:garage"]);
  expect(rest(first, "resources")).toEqual(before);
  expect(state.p.history).toHaveLength(entries + 1);
  expect(last()?.work).toMatchObject({ type: "writes", note: "Wider" });
  expect(() => act({ type: "writes", id: first, resources: ["src/*"] })).toThrow();
  // Read-only is an empty list, and null is unknown.
  act({ type: "writes", id: first, resources: [] });
  expect(item(first)?.resources).toEqual([]);
  act({ type: "writes", id: first, resources: null });
  expect(item(first)).not.toHaveProperty("resources");
  expect(rest(first)).toEqual(before);
  act({ type: "writes", id: first, resources: ["src/garage"] });

  // On started work it is checked like a claim: an overlap is refused.
  act({ type: "claim", id: first, worker }, "g/one");
  act({ type: "claim", id: second, worker, resources: ["src/trainer"] }, "g/two");
  act({ type: "release", id: second, note: "Paused" }, "g/two");
  expect(() => act({ type: "writes", id: second, resources: ["src/garage/select.ts"] })).toThrow(
    "reserved",
  );
  expect(item(second)?.resources).toEqual(["src/trainer"]);
  act({ type: "claim", id: second, worker }, "g/two");

  // Nobody changes what a live claim protects from outside it: not the owner,
  // and not another session on the same grant. The holder may still be editing.
  const lease = item(second)?.lease;
  const wider = ["src/trainer", "docs/trainer.md"];
  expect(() => act({ type: "writes", id: second, resources: wider })).toThrow("claimed");
  expect(() => act({ type: "writes", id: second, resources: wider }, "g/one")).toThrow("claimed");
  expect(() => act({ type: "writes", id: second, resources: [] })).toThrow("claimed");
  expect(() => act({ type: "unreserve", id: second })).toThrow("claimed");
  expect(item(second)).toMatchObject({ lease, resources: ["src/trainer"] });
  // The holder may widen its own list, checked for overlap first. Its claim is untouched.
  expect(() =>
    act({ type: "writes", id: second, resources: ["src/trainer", "src/garage"] }, "g/two"),
  ).toThrow("reserved");
  act({ type: "writes", id: second, resources: ["src/trainer", "docs/trainer.md"] }, "g/two");
  expect(item(second)).toMatchObject({
    stage: "Doing",
    lease,
    resources: ["src/trainer", "docs/trainer.md"],
  });
});

test("a live claim keeps what it protects until it is released (B75)", () => {
  const { act, item } = bench();
  const first = act(issue("Garage selection"));
  const second = act(issue("Trainer"));
  const fields = {
    kind: "Issue" as const,
    title: "Garage selection",
    stage: "Doing" as const,
    worker,
  };
  act({ type: "claim", id: first, worker, resources: ["src/garage", "docs/garage.md"] }, "g/one");

  // Narrowing, replacing or clearing its own live scope is refused, by a
  // `writes`, an edit or a release of the reservation: checkpoint and release first.
  for (const resources of [["src/garage"], ["src/garage/select.ts", "docs/garage.md"], [], null])
    expect(() => act({ type: "writes", id: first, resources }, "g/one")).toThrow("claimed");
  expect(() =>
    act({ type: "edit", id: first, fields: { ...fields, resources: ["src/garage"] } }, "g/one"),
  ).toThrow("claimed");
  expect(() =>
    act({ type: "edit", id: first, fields: { ...fields, resources: null } }, "g/one"),
  ).toThrow("claimed");
  expect(() => act({ type: "unreserve", id: first }, "g/one")).toThrow("claimed");
  expect(item(first)?.resources).toEqual(["src/garage", "docs/garage.md"]);
  // So nothing can start on a file the holder still has.
  expect(() =>
    act({ type: "claim", id: second, worker, resources: ["docs/garage.md"] }, "g/two"),
  ).toThrow("reserved");
  // Widening is allowed, in an edit too, and so is an edit that leaves the list alone.
  act(
    { type: "edit", id: first, fields: { ...fields, resources: ["src", "docs/garage.md"] } },
    "g/one",
  );
  act(
    { type: "edit", id: first, fields: { ...fields, title: "Garage selection, renamed" } },
    "g/one",
  );
  expect(item(first)).toMatchObject({
    resources: ["src", "docs/garage.md"],
    lease: { client: "g/one" },
  });
  // The holder can still finish or shelve its own work, which ends the reservation.
  act({ type: "review", id: first, note: "Ready" }, "g/one");
  expect(() => act({ type: "writes", id: first, resources: ["src"] }, "g/one")).toThrow("claimed");

  // Released, with a checkpoint: now the coordinator may narrow it, and the other item starts.
  act({ type: "release", id: first, note: "Docs are done" }, "g/one");
  act({ type: "writes", id: first, resources: ["src"] });
  act({ type: "claim", id: second, worker, resources: ["docs/garage.md"] }, "g/two");
  // And the reservation may be released by hand.
  act({ type: "unreserve", id: first });
  act({ type: "writes", id: first, resources: ["docs"] });
  expect(reserved(item(first) as never)).toEqual([]);
});

test("where the project requires a list, started work keeps one (B75)", () => {
  const { act } = bench();
  const second = act(issue("Trainer"));
  act({ type: "claim", id: second, worker, resources: ["src/trainer"] }, "g/two");
  act({ type: "release", id: second }, "g/two");

  // Where the project requires it, started work cannot be left with no list.
  act({ type: "scope", required: true });
  expect(() => act({ type: "writes", id: second, resources: null })).toThrow("unscoped");
  act({ type: "writes", id: second, resources: [] });
  const third = act(issue("Not started"));
  act({ type: "writes", id: third, resources: ["src/later"] });
  act({ type: "writes", id: third, resources: null });
  expect(() => act({ type: "writes", id: crypto.randomUUID(), resources: [] })).toThrow();
});

test("both writes replay to one entry when the reply is lost (B75)", async () => {
  const store = await openCatalog(":memory:");
  const p = store.save({
    version: 2,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    fields: { title: "Demo", key: "DE" },
  });
  const revision = () => store.get(p.id)?.revision as number;
  const send = (action: object, requestId: string = crypto.randomUUID(), at = revision()) =>
    store.work({ projectId: p.id, requestId, expectedRevision: at, action }, "owner");
  const id = (title: string) =>
    [...workspace(store.get(p.id) as Project).items.values()].find((i) => i.title === title)
      ?.id as string;
  send(issue("Shared core"));
  send(
    issue("Retest", {
      dependencies: [id("Shared core")],
      retests: [{ dependency: id("Shared core"), candidate: A }],
    }),
  );
  for (const action of [
    { type: "retest", id: id("Retest"), dependency: id("Shared core"), was: A, candidate: B },
    { type: "writes", id: id("Retest"), resources: [] },
  ]) {
    const at = revision();
    const requestId = crypto.randomUUID();
    send(action, requestId, at);
    // The same request again, at the revision it knew and at the current one.
    for (const expectedRevision of [at, at + 1])
      expect(send(action, requestId, expectedRevision).revision).toBe(at + 1);
    expect(revision()).toBe(at + 1);
  }
  expect(workspace(store.get(p.id) as Project).items.get(id("Retest"))).toMatchObject({
    retests: [{ dependency: id("Shared core"), candidate: B }],
    resources: [],
  });
  store.close();
});

test("setting what an item writes leaves who it waits on alone (B75)", () => {
  const { state, act } = bench();
  const id = act(issue("Shared core"));
  act({ type: "claim", id, worker }, "g/one");
  const alex = { kind: "Human", name: "Alex" } as const;
  act({ type: "handoff", id, worker: alex, note: "Please check the wiring" }, "g/one");
  const waiting = [{ kind: "handoff", line: "Please check the wiring" }];
  expect(ownerRows([state.p], now)).toMatchObject(waiting);
  act({ type: "writes", id, resources: ["src/core"] });
  expect(ownerRows([state.p], now)).toMatchObject(waiting);
});
