import { expect, test } from "vitest";
import { type Project, project } from "../packages/contracts";
import { type WorkInput, workCommand } from "../packages/contracts/work";
import { dispatch } from "../packages/core/clients";
import { readyToDispatch } from "../packages/core/control";
import { Conflict } from "../packages/core/index";
import {
  applyWork,
  leaseMs,
  overlap,
  reserved,
  reservedBy,
  scopeRequired,
  WorkError,
  workspace,
} from "../packages/core/work";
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
  const act = (action: WorkInput, client = "a", at = now, revision = state.p.revision) => {
    const cmd = workCommand.parse({
      projectId: state.p.id,
      requestId: crypto.randomUUID(),
      expectedRevision: revision,
      action,
    });
    state.p = applyWork(state.p, cmd, client, at);
    return cmd.requestId;
  };
  const item = (id: string) => workspace(state.p).items.get(id);
  return { state, act, item };
}
const issue = (title: string, resources?: string[], more: object = {}) =>
  ({
    type: "create",
    fields: { kind: "Issue", title, ...(resources ? { resources } : {}), ...more },
  }) as WorkInput;
/** The refusal of a write, or nothing when it went through. */
function refusal(write: () => unknown) {
  try {
    write();
  } catch (error) {
    if (error instanceof WorkError) return error;
    throw error;
  }
}

test("resources compare by whole segments, without regard to case (B72)", () => {
  expect(overlap("src/core", "src/core")).toBe(true);
  expect(overlap("src/Core", "SRC/core/session.ts")).toBe(true);
  expect(overlap("src/core/session.ts", "src")).toBe(true);
  expect(overlap("src/core", "src/corelib")).toBe(false);
  expect(overlap("src/core/a.ts", "src/core/b.ts")).toBe(false);
  expect(overlap("branch:codex/coordination", "branch:codex/coordination")).toBe(true);
  expect(overlap("pack-interface", "pack-interface-v2")).toBe(false);

  const parse = (resources?: unknown) =>
    workCommand.parse({
      projectId: "sample",
      requestId: crypto.randomUUID(),
      expectedRevision: 1,
      action: {
        type: "create",
        fields: { kind: "Issue", title: "Scoped", ...(resources ? { resources } : {}) },
      },
    }).action;
  // Stored tidy: one separator, no leading or trailing one, the spelling kept.
  expect(parse(["  ./src//Core/ ", "docs\\adr\\0047.md", "/packs/b737"])).toMatchObject({
    fields: { resources: ["src/Core", "docs/adr/0047.md", "packs/b737"] },
  });
  // Read-only work says so with an empty list. Nothing at all means unknown.
  expect(parse([])).toMatchObject({ fields: { resources: [] } });
  expect(parse()).not.toHaveProperty("fields.resources");
  for (const bad of [
    [" "],
    ["."],
    ["src/../secrets"],
    ["src/*.ts"],
    ["two\nlines"],
    ["x".repeat(201)],
    ["src/a.ts", "SRC/a.ts"],
    Array.from({ length: 33 }, (_, i) => `file-${i}`),
  ])
    expect(() => parse(bad), JSON.stringify(bad).slice(0, 40)).toThrow();
});

test.each([
  ["the same file", ["src/core/session.ts"], ["src/core/session.ts"]],
  ["a parent directory", ["src/core"], ["src/core/session.ts"]],
  ["a child of a reserved directory", ["src/core/session.ts"], ["src/Core"]],
  ["a shared identifier", ["pack-interface"], ["docs/plan.md", "Pack-Interface"]],
])("two issues race for %s and exactly one writer wins, in either order (B72)", (_, one, two) => {
  for (const [first, second] of [
    [one, two],
    [two, one],
  ] as const) {
    const { state, act, item } = bench();
    const a = act(issue("First writer", [...first]));
    const b = act(issue("Second writer", [...second]));
    const sibling = act(issue("Disjoint sibling", ["src/garage/select.ts"]));
    const reader = act(issue("Read-only consumer", []));
    const unknown = act(issue("Scope not declared"));

    // Both read the same revision. The first write wins; the second is stale.
    const seen = state.p.revision;
    act({ type: "claim", id: a, worker }, "g/one", now, seen);
    expect(() => act({ type: "claim", id: b, worker }, "g/two", now, seen)).toThrow(Conflict);

    // The retry at the fresh revision is refused, naming the issue and the resource.
    const refused = refusal(() => act({ type: "claim", id: b, worker }, "g/two"));
    expect(refused?.reason).toBe("reserved");
    expect(refused?.conflicts?.map((c) => c.id)).toEqual([a]);
    expect(first).toContain(refused?.conflicts?.[0]?.resource);
    expect(second).toContain(refused?.conflicts?.[0]?.yours);
    expect(item(b)).toMatchObject({ stage: "To do", lease: null });

    // Work that shares nothing proceeds, and so does work that writes nothing.
    act({ type: "claim", id: sibling, worker }, "g/three");
    act({ type: "claim", id: reader, worker }, "g/four");
    act({ type: "claim", id: unknown, worker }, "g/five");
    const { items } = workspace(state.p);
    expect([...items.values()].filter((i) => reserved(i).length).map((i) => i.id)).toEqual([
      a,
      sibling,
    ]);
  }
});

test("a reservation lasts through review, release, rework and a lapsed lease, until Done (B72)", () => {
  const { state, act, item } = bench();
  const file = ["src/core/session.ts"];
  const first = act(issue("First writer", file));
  const second = act(issue("Second writer", file));
  const claimSecond = (at = now) =>
    refusal(() => act({ type: "claim", id: second, worker }, "g/two", at))?.reason;

  act({ type: "claim", id: first, worker }, "g/one");
  expect(claimSecond()).toBe("reserved");
  // Submitted for review and released: the change is not merged yet.
  act({ type: "review", id: first, note: "Ready at 8c1941c" }, "g/one");
  act({ type: "release", id: first }, "g/one");
  expect(item(first)).toMatchObject({ stage: "Review", lease: null });
  expect(claimSecond()).toBe("reserved");
  // Rework by another session, then released again.
  act({ type: "claim", id: first, worker }, "g/rework");
  act({ type: "progress", id: first, note: "Corrections" }, "g/rework");
  expect(claimSecond()).toBe("reserved");

  // The lease lapses with the work unreconciled. The holder is still named.
  const later = new Date(+now + leaseMs + 1000);
  expect(claimSecond(later)).toBe("reserved");
  expect(reservedBy(item(second) as never, workspace(state.p).items)).toEqual([
    { id: first, resource: file[0], yours: file[0] },
  ]);

  // Done ends it.
  act(
    {
      type: "edit",
      id: first,
      fields: { kind: "Issue", title: "First writer", resources: file, stage: "Done" },
    },
    "owner",
    later,
  );
  expect(claimSecond(later)).toBeUndefined();
  expect(reserved(item(second) as never)).toEqual(file);
});

test("a reservation is released by an explicit write, and taken again by the next claim (B72)", () => {
  const { state, act, item } = bench();
  const file = ["packs/b737/manifest.json"];
  const first = act(issue("Abandoned", file));
  const second = act(issue("Next writer", file));
  const claim = (id: string, client: string) =>
    refusal(() => act({ type: "claim", id, worker }, client));

  // Nothing to release before the work starts.
  expect(() => act({ type: "unreserve", id: first })).toThrow("invalid");
  act({ type: "claim", id: first, worker }, "g/one");
  act({ type: "release", id: first }, "g/one");
  expect(claim(second, "g/two")?.reason).toBe("reserved");

  // The coordinator reconciles the earlier work and releases its reservation.
  act({ type: "unreserve", id: first, note: "Branch deleted, nothing to merge" }, "owner");
  expect(state.p.history.at(-1)?.work).toMatchObject({
    type: "unreserve",
    note: "Branch deleted, nothing to merge",
  });
  expect(item(first)).toMatchObject({ stage: "Doing", unreserved: true });
  expect(reserved(item(first) as never)).toEqual([]);
  expect(() => act({ type: "unreserve", id: first })).toThrow("invalid");
  expect(claim(second, "g/two")).toBeUndefined();

  // Taking the first up again is a new claim, checked like any other.
  expect(claim(first, "g/one")?.conflicts).toEqual([
    { id: second, resource: file[0], yours: file[0] },
  ]);

  // Moving work back to To do is explicit as well: it no longer holds anything.
  act({ type: "release", id: second }, "g/two");
  act(
    { type: "edit", id: second, fields: { kind: "Issue", title: "Next writer", resources: file } },
    "owner",
  );
  expect(item(second)).toMatchObject({ stage: "To do" });
  expect(claim(first, "g/one")).toBeUndefined();
  expect(item(first)).not.toHaveProperty("unreserved");
  expect(reserved(item(first) as never)).toEqual(file);
});

test("a change to the resources of work under way is checked like a claim (B72)", () => {
  const { act, item } = bench();
  const core = act(issue("Core", ["src/core"]));
  const garage = act(issue("Garage", ["src/garage"]));
  const late = act(issue("Declares late"));
  act({ type: "claim", id: core, worker }, "g/one");
  act({ type: "claim", id: garage, worker }, "g/two");
  act({ type: "claim", id: late, worker }, "g/three");
  const edit = (id: string, title: string, resources: string[] | undefined, client: string) =>
    refusal(() =>
      act(
        {
          type: "edit",
          id,
          fields: { kind: "Issue", title, stage: "Doing", worker, ...(resources && { resources }) },
        },
        client,
      ),
    );

  // Widening into another issue's reservation is refused. A disjoint change is not.
  expect(edit(garage, "Garage", ["src"], "g/two")?.reason).toBe("reserved");
  expect(item(garage)?.resources).toEqual(["src/garage"]);
  expect(edit(garage, "Garage", ["src/garage", "docs/garage.md"], "g/two")).toBeUndefined();
  // Work that started with no scope declares one later, and is checked then.
  expect(edit(late, "Declares late", ["src/core/session.ts"], "g/three")?.conflicts).toEqual([
    { id: core, resource: "src/core", yours: "src/core/session.ts" },
  ]);
  expect(edit(late, "Declares late", ["src/review"], "g/three")).toBeUndefined();
  // An edit that starts work by hand is checked the same way.
  const manual = act(issue("Started by hand", ["src/review/panel.ts"]));
  expect(edit(manual, "Started by hand", ["src/review/panel.ts"], "owner")?.reason).toBe(
    "reserved",
  );

  // A claim may declare what it will write, replacing the list, in the same write.
  const open = act(issue("Scope set at claim"));
  expect(
    refusal(() => act({ type: "claim", id: open, worker, resources: ["SRC/Core"] }, "g/four"))
      ?.reason,
  ).toBe("reserved");
  act({ type: "claim", id: open, worker, resources: ["src/audio"] }, "g/four");
  expect(item(open)).toMatchObject({ stage: "Doing", resources: ["src/audio"] });
});

test("a project can require a declared scope before work starts (B72)", () => {
  const { state, act, item } = bench();
  const unknown = act(issue("Scope not declared"));
  const reader = act(issue("Read-only consumer", []));
  const fields = { kind: "Issue" as const, title: "Scope not declared" };
  expect(scopeRequired(state.p)).toBe(false);
  act({ type: "scope", required: true }, "owner");
  expect(scopeRequired(state.p)).toBe(true);
  expect(state.p.history.at(-1)?.work).toEqual({ type: "scope", required: true });

  // Unknown scope is refused, by claim and by an edit that starts the work.
  expect(refusal(() => act({ type: "claim", id: unknown, worker }))?.reason).toBe("unscoped");
  expect(
    refusal(() => act({ type: "edit", id: unknown, fields: { ...fields, stage: "Doing" } }))
      ?.reason,
  ).toBe("unscoped");
  // An explicit empty list is a scope. So is one declared with the claim.
  act({ type: "claim", id: reader, worker }, "g/one");
  act({ type: "claim", id: unknown, worker, resources: ["docs/plan.md"] }, "g/two");
  // An edit that leaves the resources out keeps them, so a client that does
  // not know the field cannot drop a reservation.
  const started = { ...fields, stage: "Doing" as const, worker };
  act({ type: "edit", id: unknown, fields: { ...started, title: "Renamed" } }, "g/two");
  expect(item(unknown)).toMatchObject({ title: "Renamed", resources: ["docs/plan.md"] });
  // Work under way cannot drop back to an unknown scope: not under its live
  // claim, which keeps what it protects (B75), and not after a release either.
  expect(
    refusal(() =>
      act({ type: "edit", id: unknown, fields: { ...started, resources: null } }, "g/two"),
    )?.reason,
  ).toBe("claimed");
  act({ type: "release", id: unknown }, "g/two");
  expect(
    refusal(() =>
      act({ type: "edit", id: unknown, fields: { ...started, resources: null } }, "g/two"),
    )?.reason,
  ).toBe("unscoped");
  expect(item(unknown)?.resources).toEqual(["docs/plan.md"]);
  // Planning edits and closing are not starts.
  const later = act(issue("Planned later"));
  act({ type: "edit", id: later, fields: { kind: "Issue", title: "Planned, renamed" } });
  act({ type: "edit", id: later, fields: { kind: "Issue", title: "Dropped", stage: "Done" } });

  act({ type: "scope", required: false }, "owner");
  const free = act(issue("After the rule"));
  act({ type: "claim", id: free, worker }, "g/three");
  // Without the rule, `null` clears the list and the item holds nothing.
  act({ type: "edit", id: unknown, fields: { ...started, resources: null } }, "g/two");
  expect(item(unknown)).not.toHaveProperty("resources");
});

/** History written before B72: no item carries `resources` or `unreserved`. */
function asSchema19(p: Project) {
  const raw = JSON.parse(JSON.stringify(p)) as { history: { work?: { item?: object } }[] };
  for (const entry of raw.history) {
    const stored = entry.work?.item as Record<string, unknown> | undefined;
    if (stored) {
      delete stored.resources;
      delete stored.unreserved;
    }
  }
  return project.parse(raw);
}

test("work from before the upgrade holds nothing until it declares a scope (B72)", () => {
  const { state, act, item } = bench();
  const old = act(issue("Started before", ["src/core"]));
  act({ type: "claim", id: old, worker }, "g/one");
  const before = state.p.history.length;
  state.p = asSchema19(state.p);
  expect(item(old)).toMatchObject({ stage: "Doing", lease: { client: "g/one" } });
  expect(item(old)).not.toHaveProperty("resources");
  expect(reserved(item(old) as never)).toEqual([]);
  expect(state.p.history).toHaveLength(before);
  const next = act(issue("Next writer", ["src/core/session.ts"]));

  // It declares its scope while in hand, and holds it from then on.
  act(
    {
      type: "edit",
      id: old,
      fields: {
        kind: "Issue",
        title: "Started before",
        stage: "Doing",
        worker,
        resources: ["src"],
      },
    },
    "g/one",
  );
  act({ type: "progress", id: old, note: "Carrying on" }, "g/one");
  expect(refusal(() => act({ type: "claim", id: next, worker }, "g/two"))?.reason).toBe("reserved");
});

test("an item whose resources are reserved is not offered for dispatch (B72)", () => {
  const { state, act } = bench();
  const holder = act(issue("Holder", ["src/core"]));
  act(issue("Waits for the holder", ["src/core/session.ts"]));
  const ready = act(issue("Ready", ["src/garage"]));
  act({ type: "claim", id: holder, worker }, "g/one");
  expect(readyToDispatch([state.p], () => 0, +now).map((r) => r.item.id)).toEqual([ready]);
});

test("issue tools declare resources, show reservations and name the holder (B72)", async () => {
  const store = await openCatalog(":memory:");
  const p = store.save({
    version: 2,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    fields: { title: "Demo", key: "DE" },
  });
  const grant = (client: string) => ({ client, projectId: p.id, write: true, name: "Builder" });
  const send = (client: string, operation: string, payload: object, requestId: string) =>
    dispatch(store, grant(client), { schemaVersion: 1, requestId, operation, payload }) as Record<
      string,
      unknown
    >;
  const call = (client: string, operation: string, payload: object) =>
    send(
      client,
      operation,
      { expectedRevision: store.get(p.id)?.revision, ...payload },
      crypto.randomUUID(),
    );
  const read = (operation: string, payload: object = {}) =>
    send("g/a", operation, payload, crypto.randomUUID()) as Record<string, unknown> & {
      items: Record<string, unknown>[];
    };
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
  const base = { scope: "Do it", acceptance: "Done", dependencies: [] };
  call("g/a", "issue", { ...base, title: "Core", resources: ["src/core/"] });
  call("g/a", "issue", { ...base, title: "Session", resources: ["src/core/session.ts"] });
  call("g/a", "issue", { ...base, title: "Reader", resources: [] });
  call("g/a", "issue", { ...base, title: "Unknown" });
  expect(call("g/a", "issue", { ...base, title: "Bad", resources: ["src/../x"] })).toMatchObject({
    ok: false,
    reason: "invalid",
  });

  acceptAll(store, p.id);
  // A claim reserves. Sent twice with one request ID, it is one history entry.
  const revision = store.get(p.id)?.revision as number;
  const requestId = crypto.randomUUID();
  const claim = { id: "DE-1", expectedRevision: revision };
  expect(send("g/a", "claim", claim, requestId)).toMatchObject({ ok: true });
  expect(send("g/a", "claim", claim, requestId)).toMatchObject({ ok: true });
  expect(store.get(p.id)?.revision).toBe(revision + 1);

  // The overlapping claim is refused, naming the issue, its stage, the worker and the resource.
  const reservedBy = [
    {
      key: "DE-1",
      stage: "Doing",
      worker: "Builder",
      resource: "src/core",
      yours: "src/core/session.ts",
    },
  ];
  expect(call("g/b", "claim", { id: "DE-2" })).toMatchObject({
    ok: false,
    reason: "reserved",
    reservedBy,
  });
  expect(call("g/b", "claim", { id: "DE-3" })).toMatchObject({ ok: true });

  // Reads show what each item writes, which hold a reservation, and who is in the way.
  const rows = Object.fromEntries(read("list").items.map((r) => [r.key, r]));
  expect(rows["DE-1"]).toMatchObject({ resources: ["src/core"], reserved: true });
  expect(rows["DE-1"]).not.toHaveProperty("reservedBy");
  expect(rows["DE-2"]).toMatchObject({ resources: ["src/core/session.ts"], reservedBy });
  expect(rows["DE-2"]).not.toHaveProperty("reserved");
  expect(rows["DE-3"]).toMatchObject({ resources: [] });
  expect(rows["DE-3"]).not.toHaveProperty("reserved");
  expect(rows["DE-4"]).not.toHaveProperty("resources");
  expect(read("inspect", { id: "DE-2" })).toMatchObject({
    resources: ["src/core/session.ts"],
    reservedBy,
  });
  expect(read("inspect", { id: "DE-1" })).toMatchObject({
    resources: ["src/core"],
    reserved: true,
  });

  // The project rule: an unknown scope is refused until the claim declares one.
  expect(read("list")).not.toHaveProperty("scopeRequired");
  owner({ type: "scope", required: true });
  expect(read("list")).toMatchObject({ scopeRequired: true });
  expect(call("g/c", "claim", { id: "DE-4" })).toMatchObject({ ok: false, reason: "unscoped" });
  expect(call("g/c", "claim", { id: "DE-4", resources: ["src/core"] })).toMatchObject({
    ok: false,
    reason: "reserved",
  });
  expect(call("g/c", "claim", { id: "DE-4", resources: ["docs/Plan.md"] })).toMatchObject({
    ok: true,
  });
  expect(read("inspect", { id: "DE-4" })).toMatchObject({
    resources: ["docs/Plan.md"],
    reserved: true,
  });

  // After review and release the reservation still stands, and an explicit release ends it.
  call("g/a", "review", {
    id: "DE-1",
    note: "Ready",
    evidence: "8c1941c",
    verification: "Tests pass",
    remaining: "None",
  });
  call("g/a", "release", { id: "DE-1" });
  expect(call("g/b", "claim", { id: "DE-2" })).toMatchObject({
    reason: "reserved",
    reservedBy: [{ key: "DE-1", stage: "Review", worker: "Builder" }],
  });
  const core = rows["DE-1"]?.id as string;
  const release = {
    projectId: p.id,
    requestId: crypto.randomUUID(),
    expectedRevision: store.get(p.id)?.revision,
    action: { type: "unreserve", id: core, note: "Merged in 8c1941c" },
  };
  store.work(release, "owner");
  const once = store.get(p.id)?.revision;
  store.work({ ...release, expectedRevision: once }, "owner");
  expect(store.get(p.id)?.revision).toBe(once);
  expect(call("g/b", "claim", { id: "DE-2" })).toMatchObject({ ok: true });
  expect(read("inspect", { id: "DE-1" })).not.toHaveProperty("reserved");
  store.close();
});
