import { expect, test } from "vitest";
import { type Project, project } from "../packages/contracts";
import { type WorkInput, workCommand } from "../packages/contracts/work";
import { reportsOn } from "../packages/core/agentsPage";
import { dispatch, type Owner } from "../packages/core/clients";
import { queueFor } from "../packages/core/control";
import { applyWork, leaseMs, reserved, returned, workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { crewRow } from "./fixtures/crew";
import { noDefault } from "./fixtures/levels";
import { asRead } from "./fixtures/reports";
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
/** A project with `act`. A client such as `g/one` writes as the agent Builder, session `one`. */
function bench() {
  const state = { p: fixture() };
  const act = (action: WorkInput, client = "owner", at = now) => {
    const cmd = workCommand.parse({
      projectId: state.p.id,
      requestId: crypto.randomUUID(),
      expectedRevision: state.p.revision,
      action,
    });
    state.p = applyWork(
      state.p,
      cmd,
      client,
      at,
      client.includes("/") ? "Builder" : undefined,
      noDefault,
    );
    return cmd.requestId;
  };
  const item = (id: string) => workspace(state.p).items.get(id);
  const last = () => state.p.history.at(-1);
  return { state, act, item, last };
}
const issue = (title: string, more: object = {}) =>
  ({ type: "create", fields: { kind: "Issue", title, ...more } }) as WorkInput;

test("a review goes back for corrections in one write and waits for a claim (B73)", () => {
  const { state, act, item, last } = bench();
  const id = act(issue("Garage selection", { resources: ["src/garage"] }));
  const other = act(issue("Same files", { resources: ["src/garage/select.ts"] }));

  // Only work in Review can be sent back.
  expect(() => act({ type: "return", id, note: "Too early" })).toThrow("invalid");
  act({ type: "claim", id, worker }, "g/one");
  expect(() => act({ type: "return", id, note: "Too early" })).toThrow("invalid");
  act({ type: "review", id, note: "Ready at 8c1941c" }, "g/one");
  expect(returned(state.p).size).toBe(0);

  // One entry: back in Doing with the reason, free to claim even though the
  // reviewer's lease was still live, and every other field as it was.
  const before = state.p.history.length;
  act({ type: "return", id, note: "The Garage test fails on a clean checkout" });
  expect(state.p.history).toHaveLength(before + 1);
  expect(last()?.work).toMatchObject({
    type: "return",
    note: "The Garage test fails on a clean checkout",
  });
  expect(item(id)).toMatchObject({
    stage: "Doing",
    lease: null,
    worker,
    resources: ["src/garage"],
  });
  // It names who the corrections are for, and stays undelivered until a claim.
  expect(returned(state.p).get(id)).toEqual({
    revision: state.p.revision,
    by: "Owner",
    to: { worker: "Builder", session: "one" },
  });
  // The holder's lease is gone: its next report is refused, so it reads the item again.
  expect(() => act({ type: "progress", id, note: "Carrying on" }, "g/one")).toThrow("expired");
  // The work is still unmerged, so it keeps its reservation.
  expect(reserved(item(id) as never)).toEqual(["src/garage"]);
  expect(() => act({ type: "claim", id: other, worker }, "g/two")).toThrow("reserved");

  // Any session may take it up. The claim delivers it.
  act({ type: "claim", id, worker }, "g/three");
  expect(returned(state.p).size).toBe(0);
  act({ type: "review", id, note: "Fixed" }, "g/three");

  // A second return that nobody claims is cleared by closing or shelving the item.
  act({ type: "return", id, note: "One more thing" });
  expect(returned(state.p).get(id)?.to).toEqual({ worker: "Builder", session: "three" });
  act({
    type: "edit",
    id,
    fields: { kind: "Issue", title: "Garage selection", stage: "Done", worker },
  });
  expect(returned(state.p).size).toBe(0);
});

test("a review is closed as Done without resending the item (B73)", () => {
  const { state, act, item, last } = bench();
  const epic = act({ type: "create", fields: { kind: "Epic", title: "Fleet" } });
  const provider = act(issue("Provider", { stage: "Done" }));
  const fields = {
    description: "Scope\nGarage only",
    parent: epic,
    dependencies: [provider],
    retests: [{ dependency: provider, candidate: "8c1941c" }],
    resources: ["src/garage"],
    lane: "Next",
    due: "2027-01-15",
    assignee: { kind: "Agent", name: "Builder" },
    reviewer: { kind: "Human", name: "Owner" },
  };
  const id = act(issue("Garage selection", fields));

  // Not before it is in Review.
  expect(() => act({ type: "close", id })).toThrow("invalid");
  act({ type: "claim", id, worker }, "g/one");
  expect(() => act({ type: "close", id })).toThrow("invalid");
  act({ type: "review", id, note: "Ready" }, "g/one");

  // Not over the reviewer's live claim, as with an edit.
  expect(() => act({ type: "close", id })).toThrow("claimed");
  act({ type: "release", id }, "g/one");

  // The owner's hold still refuses acceptance.
  act({ type: "hold", id, reason: "Not merged" });
  expect(() => act({ type: "close", id })).toThrow("held");
  act({ type: "unhold", id });

  // One write. Nothing else changes.
  const before = state.p.history.length;
  act({ type: "close", id, note: "Merged in 8c1941c" });
  expect(state.p.history).toHaveLength(before + 1);
  expect(last()?.work).toMatchObject({ type: "close", note: "Merged in 8c1941c" });
  expect(item(id)).toMatchObject({ ...fields, stage: "Done", lease: null, worker });
  expect(reserved(item(id) as never)).toEqual([]);
  expect(() => act({ type: "close", id })).toThrow("invalid");

  // Accepting an idea is a different thing and stays as it was.
  const idea = act({
    type: "create",
    fields: { kind: "Issue", title: "An idea" },
    creator: worker,
    suggest: true,
  });
  expect(() => act({ type: "close", id: idea })).toThrow("invalid");
  act({ type: "accept", id: idea });
  expect(item(idea)).toMatchObject({ suggestion: "accepted", lane: "Next", stage: "To do" });
  const reviewed = act(issue("In review"));
  act({ type: "claim", id: reviewed, worker }, "g/one");
  act({ type: "review", id: reviewed, note: "Ready" }, "g/one");
  expect(() => act({ type: "accept", id: reviewed })).toThrow("invalid");
});

test("a start and a stop are one write each (B73)", () => {
  const { state, act, item, last } = bench();
  const id = act(issue("Garage selection"));

  // A kickoff note with the claim.
  let before = state.p.history.length;
  act({ type: "claim", id, worker, note: "fable · dev/garage · .worktrees/garage" }, "g/one");
  expect(state.p.history).toHaveLength(before + 1);
  expect(last()).toMatchObject({
    session: "one",
    work: { type: "claim", note: "fable · dev/garage · .worktrees/garage" },
  });
  expect(item(id)).toMatchObject({ stage: "Doing", lease: { client: "g/one" } });

  // A checkpoint note with the release. The stage does not move.
  before = state.p.history.length;
  act({ type: "release", id, note: "Paused at 3 of 5, tests green" }, "g/one");
  expect(state.p.history).toHaveLength(before + 1);
  expect(last()?.work).toMatchObject({ type: "release", note: "Paused at 3 of 5, tests green" });
  expect(item(id)).toMatchObject({ stage: "Doing", lease: null });
  // Releasing needs a live claim, as before, and a note stays optional.
  expect(() => act({ type: "release", id, note: "Again" }, "g/one")).toThrow("expired");
  act({ type: "claim", id, worker }, "g/one");
  act({ type: "release", id }, "g/one");
  expect(last()?.work).toMatchObject({ type: "release", note: undefined });

  // Review that releases in the same write.
  act({ type: "claim", id, worker }, "g/one");
  before = state.p.history.length;
  act({ type: "review", id, note: "Ready at 8c1941c", release: true }, "g/one");
  expect(state.p.history).toHaveLength(before + 1);
  expect(item(id)).toMatchObject({ stage: "Review", lease: null });
  // Without it the reviewer keeps its lease, as before.
  act({ type: "claim", id, worker }, "g/one");
  act({ type: "review", id, note: "Ready again" }, "g/one");
  expect(item(id)).toMatchObject({ stage: "Review", lease: { client: "g/one" } });
  const later = new Date(+now + leaseMs + 1000);
  expect(() => act({ type: "review", id, note: "Late", release: true }, "g/one", later)).toThrow(
    "expired",
  );
});

test("a returned review comes next for its worker, with what is wrong with it (B73)", () => {
  const { state, act, item } = bench();
  const id = act(issue("Garage selection"));
  act({ type: "claim", id, worker }, "g/one");
  act({ type: "review", id, note: "Ready", release: true }, "g/one");
  act({ type: "return", id, note: "Changes requested: add a test" });
  const at = Date.now();
  const p = project.parse({
    ...state.p,
    history: state.p.history.map((h) => ({ ...h, at: new Date(at).toISOString() })),
  });
  const row = crewRow([p], "Builder", at + 1000);
  expect(row).toMatchObject({ state: "idle", works: [], lapsed: [], next: { item: { id } } });
  expect(reportsOn(p, item(id) as never, { name: "Builder" }).map(asRead)).toEqual([
    "You sent it back: “add a test”",
    "Sent it to you for review: “Ready”",
    "Started on it",
  ]);
});

async function catalog() {
  const store = await openCatalog(":memory:");
  const p = store.save({
    version: 2,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    fields: { title: "Demo", key: "DE" },
  });
  const revision = () => store.get(p.id)?.revision as number;
  const grant = (client: string) => ({ client, projectId: p.id, write: true, name: "Builder" });
  const send = (
    client: string,
    operation: string,
    payload: object,
    requestId: string = crypto.randomUUID(),
    db: Owner = store,
  ) =>
    dispatch(db, grant(client), { schemaVersion: 1, requestId, operation, payload }) as Record<
      string,
      unknown
    >;
  const call = (client: string, operation: string, payload: object) =>
    send(client, operation, { expectedRevision: revision(), ...payload });
  const owner = (action: object, requestId: string = crypto.randomUUID(), at = revision()) =>
    store.work({ projectId: p.id, requestId, expectedRevision: at, action }, "owner");
  return { store, p, revision, send, call, owner };
}

test("issue tools take a kickoff note, review with release and a note on release (B73)", async () => {
  const { store, p, send, call, owner } = await catalog();
  const base = { scope: "Do it", acceptance: "Done", dependencies: [] };
  call("g/a", "issue", { ...base, title: "Garage selection" });
  const read = (operation: string, payload: object = {}) =>
    send("g/b", operation, payload) as Record<string, unknown> & {
      items: Record<string, unknown>[];
      activity: Record<string, unknown>[];
    };
  acceptAll(store, p.id);

  expect(call("g/a", "claim", { id: "DE-1", note: "fable · dev/garage" })).toMatchObject({
    ok: true,
  });
  expect(call("g/a", "release", { id: "DE-1", note: "Paused at 3 of 5" })).toMatchObject({
    ok: true,
    claimedUntil: null,
  });
  call("g/a", "claim", { id: "DE-1" });
  const review = {
    id: "DE-1",
    note: "Ready",
    evidence: "8c1941c",
    verification: "Tests pass",
    remaining: "None",
  };
  expect(call("g/a", "review", { ...review, release: true })).toMatchObject({
    ok: true,
    claimedUntil: null,
  });
  expect(read("inspect", { id: "DE-1" })).toMatchObject({
    stage: "Review",
    holder: null,
    activity: [
      { type: "claim", note: "fable · dev/garage", session: "a" },
      { type: "release", note: "Paused at 3 of 5" },
      { type: "review" },
    ],
  });
  expect(read("list").items[0]).not.toHaveProperty("returned");

  // Sent back: reads and the worker's queue say for whom, until someone claims it.
  const id = read("list").items[0]?.id as string;
  owner({ type: "return", id, note: "The Garage test fails on a clean checkout" });
  const sent = {
    revision: store.get(p.id)?.revision,
    by: "Owner",
    to: { worker: "Builder", session: "a" },
  };
  expect(read("list").items[0]).toMatchObject({ stage: "Doing", holder: null, returned: sent });
  expect(read("inspect", { id: "DE-1" })).toMatchObject({ returned: sent });
  expect(read("inspect", { id: "DE-1" }).activity.at(-1)).toMatchObject({
    type: "return",
    note: "The Garage test fails on a clean checkout",
  });
  expect(queueFor([store.get(p.id) as Project], "Builder", "g/b", undefined)).toMatchObject([
    { key: "DE-1", stage: "Doing", returned: { revision: sent.revision, session: "a" } },
  ]);
  expect(queueFor([store.get(p.id) as Project], "Someone else", "g/b", undefined)).toEqual([]);
  call("g/b", "claim", { id: "DE-1" });
  expect(read("list").items[0]).not.toHaveProperty("returned");
  expect(queueFor([store.get(p.id) as Project], "Builder", "g/b", undefined)).toEqual([]);
  store.close();
});

test("a reply lost after the write commits replays to one entry and one transition (B73)", async () => {
  const { store, p, revision, send, call, owner } = await catalog();
  const base = { scope: "Do it", acceptance: "Done", dependencies: [] };
  call("g/a", "issue", { ...base, title: "Garage selection" });
  acceptAll(store, p.id);
  const id = (send("g/a", "list", {}) as { items: { id: string }[] }).items[0]?.id as string;
  const stage = () => workspace(store.get(p.id) as Project).items.get(id)?.stage;
  /** The write commits, then the connection drops before the reply. */
  const dropped: Owner = {
    ...store,
    get: (key) => store.get(key),
    work(input, client, agent) {
      store.work(input, client, agent);
      throw Error("Connection lost");
    },
  };
  const review = { note: "Ready", evidence: "8c1941c", verification: "Pass", remaining: "None" };
  const steps: [string, object, string][] = [
    ["claim", { note: "fable · dev/garage" }, "Doing"],
    ["progress", { note: "Half way" }, "Doing"],
    ["release", { note: "Paused" }, "Doing"],
    ["claim", {}, "Doing"],
    ["review", { ...review, release: true }, "Review"],
  ];
  for (const [operation, more, expected] of steps) {
    const at = revision();
    const requestId = crypto.randomUUID();
    const payload = { id: "DE-1", expectedRevision: at, ...more };
    // The agent sees a failure and cannot tell whether the write landed.
    expect(send("g/a", operation, payload, requestId, dropped)).toMatchObject({
      ok: false,
      reason: "internal",
    });
    expect(revision()).toBe(at + 1);
    // The same request again, at the revision it knew and at the current one.
    for (const expectedRevision of [at, at + 1])
      expect(send("g/a", operation, { ...payload, expectedRevision }, requestId)).toMatchObject({
        ok: true,
        revision: at + 1,
      });
    expect(revision(), operation).toBe(at + 1);
    expect(stage(), operation).toBe(expected);
    expect(store.get(p.id)?.history.at(-1)?.work).toMatchObject({ type: operation });
  }

  // The coordinator's and the owner's writes replay the same way.
  for (const [action, expected] of [
    [{ type: "return", id, note: "Add a test" }, "Doing"],
    [{ type: "claim", id, worker }, "Doing"],
    [{ type: "review", id, note: "Added", release: true }, "Review"],
    [{ type: "close", id, note: "Merged" }, "Done"],
  ] as const) {
    const at = revision();
    const requestId = crypto.randomUUID();
    owner(action, requestId, at);
    for (const expectedRevision of [at, at + 1])
      expect(owner(action, requestId, expectedRevision).revision).toBe(at + 1);
    expect(revision()).toBe(at + 1);
    expect(stage()).toBe(expected);
  }
  // A different request under a used ID is refused, not replayed.
  const used = crypto.randomUUID();
  owner({ type: "comment", id, note: "First" }, used);
  expect(() => owner({ type: "comment", id, note: "Second" }, used)).toThrow();
  store.close();
});
