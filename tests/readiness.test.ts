import { expect, test } from "vitest";
import { type Project, project } from "../packages/contracts";
import { type WorkInput, workCommand } from "../packages/contracts/work";
import { dispatch } from "../packages/core/clients";
import { queueFor, readyToDispatch } from "../packages/core/control";
import { applyWork, blockedBy, leaseMs, WorkError, workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { acceptAll } from "./fixtures/requirements";

const now = new Date(2026, 11, 21, 12);
const worker = { kind: "Agent", name: "Builder" } as const;
function fixture() {
  const fields = { title: "Demo" };
  return project.parse({
    ...fields,
    id: "sample",
    revision: 1,
    history: [{ before: null, after: fields, revision: 1, actor: "Owner", at: now.toISOString() }],
  });
}
/** A project with `act`, which applies one work command and returns its request ID. */
function bench() {
  const state = { p: fixture() };
  const act = (action: WorkInput, client = "a", at = now) => {
    const cmd = workCommand.parse({
      projectId: state.p.id,
      requestId: crypto.randomUUID(),
      expectedRevision: state.p.revision,
      action,
    });
    state.p = applyWork(state.p, cmd, client, at);
    return cmd.requestId;
  };
  const item = (id: string) => workspace(state.p).items.get(id);
  return { state, act, item };
}
const issue = (title: string, more: object = {}) =>
  ({ type: "create", fields: { kind: "Issue", title, ...more } }) as WorkInput;

test("a dependency waits for Done, and a named retest may start at Review (B70)", () => {
  const { state, act, item } = bench();
  const fix = act(issue("Provider fix"));
  const dependent = act(issue("Shares a file", { dependencies: [fix] }));
  const retest = act(
    issue("Consumer retest", {
      dependencies: [fix],
      retests: [{ dependency: fix, candidate: "8c1941c" }],
    }),
  );

  // Neither starts while the prerequisite is open.
  act({ type: "claim", id: fix, worker });
  expect(() => act({ type: "claim", id: dependent, worker }, "b")).toThrow("blocked");
  expect(() => act({ type: "claim", id: retest, worker }, "c")).toThrow("blocked");

  // In Review on the named candidate the retest starts. The ordinary dependent still waits.
  act({ type: "review", id: fix, note: "Fixed", candidate: "8c1941c" });
  act({ type: "release", id: fix });
  expect(() => act({ type: "claim", id: dependent, worker }, "b")).toThrow("blocked");
  act({ type: "claim", id: retest, worker }, "c");
  expect(blockedBy(item(dependent) as never, workspace(state.p).items)).toEqual([fix]);
  expect(blockedBy(item(retest) as never, workspace(state.p).items)).toEqual([]);

  // A refusal names what is unmet.
  try {
    act({ type: "claim", id: dependent, worker }, "b");
    expect.unreachable();
  } catch (error) {
    expect(error).toBeInstanceOf(WorkError);
    expect((error as WorkError).unmet).toEqual([fix]);
  }

  // Done releases the ordinary dependent.
  act({ type: "edit", id: fix, fields: { kind: "Issue", title: "Provider fix", stage: "Done" } });
  act({ type: "claim", id: dependent, worker }, "b");

  // Reopening the prerequisite does not strand work in hand.
  act({ type: "edit", id: fix, fields: { kind: "Issue", title: "Provider fix" } });
  act({ type: "progress", id: dependent, note: "Still going" }, "b");
  act({ type: "review", id: dependent, note: "Ready" }, "b");
});

test("a retest must name a prerequisite of the item, once (B70)", () => {
  const { act } = bench();
  const fix = act(issue("Provider fix"));
  const other = act(issue("Unrelated"));
  const retests = [{ dependency: other, candidate: "abc" }];
  expect(() => act(issue("Bad retest", { dependencies: [fix], retests }))).toThrow("invalid");
  expect(() =>
    act(
      issue("Twice", {
        dependencies: [fix],
        retests: [
          { dependency: fix, candidate: "abc" },
          { dependency: fix, candidate: "def" },
        ],
      }),
    ),
  ).toThrow("invalid");
  // A candidate is one line of text, trimmed.
  const parse = (candidate: string) =>
    workCommand.parse({
      projectId: "sample",
      requestId: crypto.randomUUID(),
      expectedRevision: 1,
      action: issue("Retest", { dependencies: [fix], retests: [{ dependency: fix, candidate }] }),
    });
  expect(() => parse(" ")).toThrow();
  expect(() => parse("8c1941c\nand more")).toThrow();
  expect(() => parse("x".repeat(201))).toThrow();
  expect(parse("  sha256:ab12  ").action).toMatchObject({
    fields: { retests: [{ candidate: "sha256:ab12" }] },
  });
});

test("removing a retest from work under way is checked like a new prerequisite (B70)", () => {
  const { act, item } = bench();
  const fix = act(issue("Provider fix"));
  const fields = { kind: "Issue" as const, title: "Consumer retest", dependencies: [fix] };
  const retest = act({
    type: "create",
    fields: { ...fields, retests: [{ dependency: fix, candidate: "8c1941c" }] },
  });
  act({ type: "claim", id: fix, worker });
  act({ type: "review", id: fix, note: "Fixed", candidate: "8c1941c" });
  act({ type: "claim", id: retest, worker }, "b");
  expect(() =>
    act({ type: "edit", id: retest, fields: { ...fields, stage: "Doing", worker } }, "b"),
  ).toThrow("blocked");
  expect(item(retest)?.retests).toEqual([{ dependency: fix, candidate: "8c1941c" }]);
});

/** History written before B70: no item carries `retests` or `hold`. */
function asSchema18(p: Project) {
  const raw = JSON.parse(JSON.stringify(p)) as { history: { work?: { item?: object } }[] };
  for (const entry of raw.history) {
    const stored = entry.work?.item as Record<string, unknown> | undefined;
    if (stored) {
      delete stored.retests;
      delete stored.hold;
    }
  }
  return project.parse(raw);
}

test("work started under the old rule is flagged, kept, and rechecked on a new claim (B70)", () => {
  const { state, act, item } = bench();
  const fix = act(issue("Provider fix"));
  const dependent = act(
    issue("Started early", {
      dependencies: [fix],
      retests: [{ dependency: fix, candidate: "old" }],
    }),
  );
  act({ type: "claim", id: fix, worker });
  act({ type: "review", id: fix, note: "Fixed", candidate: "old" });
  act({ type: "claim", id: dependent, worker }, "b");
  act({ type: "progress", id: dependent, note: "Half way" }, "b");
  const before = state.p.history.length;
  state.p = asSchema18(state.p);

  // Flagged, still in Doing, with its lease and history.
  expect(item(dependent)).toMatchObject({ stage: "Doing", lease: { client: "b" }, retests: [] });
  expect(blockedBy(item(dependent) as never, workspace(state.p).items)).toEqual([fix]);
  expect(state.p.history).toHaveLength(before);

  // The holder carries on.
  act({ type: "progress", id: dependent, note: "Carrying on" }, "b");

  // After the lease lapses, nobody can pick it up until the prerequisite is Done.
  const later = new Date(+now + leaseMs + 1000);
  expect(() => act({ type: "claim", id: dependent, worker }, "c", later)).toThrow("blocked");
  expect(() => act({ type: "claim", id: dependent, worker }, "b", later)).toThrow("blocked");
  act(
    { type: "edit", id: fix, fields: { kind: "Issue", title: "Provider fix", stage: "Done" } },
    "a",
    later,
  );
  act({ type: "claim", id: dependent, worker }, "c", later);
});

test("a hold refuses claims and starts until it is lifted (B70)", () => {
  const { state, act, item } = bench();
  const free = act(issue("Free"));
  const held = act(issue("Held"));
  const busy = act(issue("Busy"));
  act({ type: "claim", id: busy, worker }, "b");

  act({ type: "hold", id: held, reason: "Wait for AI-10 to merge" });
  act({ type: "hold", id: busy, reason: "Owner is deciding" });
  expect(item(held)?.hold).toBe("Wait for AI-10 to merge");
  expect(state.p.history.at(-2)?.work).toMatchObject({
    type: "hold",
    note: "Wait for AI-10 to merge",
  });

  // Refused for every client, by claim and by an edit that starts the work.
  for (const client of ["a", "b", "other-grant/s"]) {
    try {
      act({ type: "claim", id: held, worker }, client);
      expect.unreachable();
    } catch (error) {
      expect((error as WorkError).reason).toBe("held");
      expect((error as WorkError).hold).toBe("Wait for AI-10 to merge");
    }
  }
  expect(() =>
    act({ type: "edit", id: held, fields: { kind: "Issue", title: "Held", stage: "Doing" } }),
  ).toThrow("held");
  act({ type: "claim", id: free, worker });

  // An edit that does not start the work keeps the hold.
  act({ type: "edit", id: held, fields: { kind: "Issue", title: "Held, renamed" } });
  expect(item(held)?.hold).toBe("Wait for AI-10 to merge");

  // A live claim is not interrupted, but it cannot be taken up again once released.
  act({ type: "progress", id: busy, note: "Still mine" }, "b");
  act({ type: "review", id: busy, note: "Ready" }, "b");
  act({ type: "release", id: busy }, "b");
  expect(() => act({ type: "claim", id: busy, worker }, "b")).toThrow("held");

  // Lifting it allows the claim. Each change is one history entry.
  act({ type: "unhold", id: held, note: "AI-10 merged" });
  expect(item(held)?.hold).toBeUndefined();
  expect(state.p.history.at(-1)?.work).toMatchObject({ type: "unhold", note: "AI-10 merged" });
  act({ type: "claim", id: held, worker }, "c");

  // Nothing to lift, and nothing to hold once it is Done.
  expect(() => act({ type: "unhold", id: free })).toThrow("invalid");
  const done = act(issue("Finished", { stage: "Done" }));
  expect(() => act({ type: "hold", id: done, reason: "Too late" })).toThrow("invalid");
});

test("a held provider can reach Review but is not accepted and unlocks no retest (B70)", () => {
  const { state, act, item } = bench();
  const provider = { kind: "Issue" as const, title: "Provider fix" };
  const fix = act({ type: "create", fields: provider });
  const retest = act(
    issue("Consumer retest", {
      dependencies: [fix],
      retests: [{ dependency: fix, candidate: "8c1941c" }],
    }),
  );
  act({ type: "claim", id: fix, worker }, "b");
  act({ type: "hold", id: fix, reason: "Do not merge yet" });

  // The holder submits its evidence and releases. The hold stays.
  act({ type: "review", id: fix, note: "Fixed in 8c1941c", candidate: "8c1941c" }, "b");
  act({ type: "release", id: fix }, "b");
  expect(item(fix)).toMatchObject({ stage: "Review", hold: "Do not merge yet", lease: null });

  // Review under a hold does not unlock the retest, and the owner cannot accept it.
  expect(blockedBy(item(retest) as never, workspace(state.p).items)).toEqual([fix]);
  expect(() => act({ type: "claim", id: retest, worker }, "c")).toThrow("blocked");
  expect(() => act({ type: "edit", id: fix, fields: { ...provider, stage: "Done" } })).toThrow(
    "held",
  );
  expect(item(fix)?.stage).toBe("Review");

  // Lifted: the ordinary checks apply again.
  act({ type: "unhold", id: fix });
  act({ type: "claim", id: retest, worker }, "c");
  act({ type: "edit", id: fix, fields: { ...provider, stage: "Done" } });
  expect(item(fix)).toMatchObject({ stage: "Done" });
  expect(item(fix)?.hold).toBeUndefined();
});

test("a held item is not offered for dispatch (B70)", () => {
  const { state, act } = bench();
  const a = act(issue("Ready"));
  const b = act(issue("Held"));
  act({ type: "hold", id: b, reason: "Not yet" });
  const ready = readyToDispatch([state.p], () => 0, +now).map((r) => r.item.id);
  expect(ready).toEqual([a]);
});

test("issue tools say what blocks, show holds, and accept retests (B70)", async () => {
  const store = await openCatalog(":memory:");
  const p = store.save({
    version: 2,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    fields: { title: "Demo", key: "DE" },
  });
  const grant = (client: string) => ({ client, projectId: p.id, write: true, name: "Builder" });
  const call = (client: string, operation: string, payload: object) =>
    dispatch(store, grant(client), {
      schemaVersion: 1,
      requestId: crypto.randomUUID(),
      operation,
      payload: { expectedRevision: store.get(p.id)?.revision, ...payload },
    }) as Record<string, unknown>;
  const read = (operation: string, payload: object = {}) =>
    dispatch(store, grant("g/a"), {
      schemaVersion: 1,
      requestId: crypto.randomUUID(),
      operation,
      payload,
    }) as Record<string, unknown> & { items: Record<string, unknown>[] };
  const base = { scope: "Do it", acceptance: "Done" };
  call("g/a", "issue", { ...base, title: "Provider", dependencies: [] });
  call("g/a", "issue", { ...base, title: "Dependent", dependencies: ["DE-1"] });
  expect(
    call("g/a", "issue", {
      ...base,
      title: "Retest",
      dependencies: ["DE-1"],
      retests: [{ dependency: "DE-1", candidate: "8c1941c" }],
    }),
  ).toMatchObject({ ok: true, key: "DE-3" });
  // A retest of something that is not a prerequisite, or a candidate over two lines, is invalid.
  for (const bad of [
    { dependencies: [], retests: [{ dependency: "DE-1", candidate: "x" }] },
    { dependencies: ["DE-1"], retests: [{ dependency: "DE-1", candidate: "x\ny" }] },
  ])
    expect(call("g/a", "issue", { ...base, title: "Bad", ...bad })).toMatchObject({
      ok: false,
      reason: "invalid",
    });

  acceptAll(store, p.id);
  call("g/a", "claim", { id: "DE-1" });
  call("g/a", "review", {
    id: "DE-1",
    note: "Fixed",
    evidence: "8c1941c",
    verification: "Tests pass",
    remaining: "None",
    candidate: "8c1941c",
  });

  // The refusal names the unmet prerequisite and its stage.
  expect(call("g/b", "claim", { id: "DE-2" })).toMatchObject({
    ok: false,
    reason: "blocked",
    blockedBy: [{ key: "DE-1", stage: "Review" }],
  });
  expect(call("g/c", "claim", { id: "DE-3" })).toMatchObject({ ok: true });

  // Reads flag the blocked item and leave the others alone.
  const rows = Object.fromEntries(read("list").items.map((r) => [r.key, r]));
  expect(rows["DE-2"]).toMatchObject({ blockedBy: [{ key: "DE-1", stage: "Review" }] });
  expect(rows["DE-1"]).not.toHaveProperty("blockedBy");
  expect(rows["DE-3"]).not.toHaveProperty("blockedBy");
  expect(read("inspect", { id: "DE-2" })).toMatchObject({
    blockedBy: [{ key: "DE-1", stage: "Review" }],
  });
  expect(read("inspect", { id: "DE-3" })).toMatchObject({
    retests: [{ dependency: "DE-1", candidate: "8c1941c" }],
  });

  // A hold set by the owner refuses the claim with its reason, and shows in reads.
  const dependent = read("list").items.find((r) => r.key === "DE-2")?.id as string;
  const hold = {
    projectId: p.id,
    requestId: crypto.randomUUID(),
    expectedRevision: store.get(p.id)?.revision,
    action: { type: "hold", id: dependent, reason: "Wait for the merge" },
  };
  store.work(hold, "owner");
  const once = store.get(p.id)?.revision;
  // The same request again changes nothing.
  store.work({ ...hold, expectedRevision: once }, "owner");
  expect(store.get(p.id)?.revision).toBe(once);
  expect(call("g/b", "claim", { id: "DE-2" })).toMatchObject({
    ok: false,
    reason: "held",
    hold: "Wait for the merge",
  });
  expect(read("list").items.find((r) => r.key === "DE-2")).toMatchObject({
    hold: "Wait for the merge",
  });
  expect(read("inspect", { id: "DE-2" })).toMatchObject({ hold: "Wait for the merge" });

  // A dispatched item shows its hold in the queue, and a held prerequisite is marked.
  const provider = read("list").items.find((r) => r.key === "DE-1")?.id as string;
  const owner = (action: object) =>
    store.work(
      {
        projectId: p.id,
        requestId: crypto.randomUUID(),
        expectedRevision: store.get(p.id)?.revision,
        action,
      },
      "owner",
    );
  owner({ type: "hold", id: provider, reason: "Not merged" });
  expect(read("inspect", { id: "DE-3" })).toMatchObject({
    blockedBy: [{ key: "DE-1", stage: "Review", held: true }],
  });
  const rows2 = queueFor([store.get(p.id) as Project], "Builder", "g/b", undefined, Date.now());
  expect(rows2).toEqual([]);
  owner({
    type: "edit",
    id: dependent,
    fields: {
      kind: "Issue",
      title: "Dependent",
      dependencies: [provider],
      assignee: { kind: "Agent", name: "Builder" },
    },
  });
  expect(
    queueFor([store.get(p.id) as Project], "Builder", "g/b", undefined, Date.now()),
  ).toMatchObject([{ key: "DE-2", blocked: 1, hold: "Wait for the merge" }]);
  store.close();
});
