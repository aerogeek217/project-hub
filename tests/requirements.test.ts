import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { agentName, Sessions, workFailure } from "../apps/desktop/agents";
import { summary } from "../apps/web/Knowledge";
import { type Project, project, snapshot } from "../packages/contracts";
import { planningCommand } from "../packages/contracts/planning";
import {
  ownId,
  proposalLimits,
  requirement,
  requirementLimits,
} from "../packages/contracts/requirements";
import { teamCommand } from "../packages/contracts/team";
import { type Item, type WorkInput, workCommand } from "../packages/contracts/work";
import { applyChange, Conflict, details } from "../packages/core";
import { ownerRows } from "../packages/core/attention";
import { dispatch, historySince } from "../packages/core/clients";
import { fieldsOf } from "../packages/core/control";
import { itemKeys, parseKey } from "../packages/core/keys";
import { preview } from "../packages/core/planning";
import {
  findRequirement,
  finishes,
  hubKey,
  requirementKey,
  requirements,
  withChange,
} from "../packages/core/requirements";
import { isAgentTask } from "../packages/core/tiers";
import { applyWork, WorkError, workspace } from "../packages/core/work";
import { callOwner } from "../packages/platform/channel";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";

/* Synthetic projects, in memory or in temporary catalogs only (B62). */
const now = new Date(2026, 11, 22, 12);
const builder = { kind: "Agent", name: "Builder" } as const;
/** Who writes: the owner, or an agent by its client, `<grant>/<session>`, and name. */
type As = { client: string; agent?: string };
const owner: As = { client: "desktop-owner" };
const asBuilder: As = { client: "g/one", agent: "Builder" };
/** Another agent, with full access: core tells no kinds of grant apart. */
const asCoordinator: As = { client: "c/one", agent: "Coordinator" };

function fixture(key: string | undefined = "PS") {
  const fields = { title: "Pocket Synth", ...(key ? { key } : {}) };
  return project.parse({
    ...fields,
    // Its own ID, since what is worked out of a project is kept by ID.
    id: crypto.randomUUID(),
    revision: 1,
    history: [{ before: null, after: fields, revision: 1, actor: "Owner", at: now.toISOString() }],
  });
}
const issue = (title: string, more: object = {}, extra: object = {}) =>
  ({ type: "create", fields: { kind: "Issue", title, ...more }, ...extra }) as WorkInput;
/** Several criteria from their texts. */
const texts = (...list: string[]) => list.map((text) => ({ text }));

/** What the tests ask of a project, wherever it is kept. */
function reads(get: () => Project) {
  const item = (id: string) => workspace(get()).items.get(id) as Item;
  const view = (id: string) => {
    const found = requirements(get()).get(id);
    if (!found) throw Error("No such requirement");
    return found;
  };
  return {
    item,
    view,
    status: (id: string) => view(id).status,
    record: (id: string) => view(id).record,
  };
}
type Act = (action: WorkInput, as?: As, requestId?: string) => string;
/** The writes the tests make, by whoever makes them. */
function writes(act: Act, get: () => Project) {
  const { item } = reads(get);
  /** The owner writes a requirement. */
  const need = (title: string, more: object = {}) =>
    act({ type: "requirement", fields: { title, ...more } });
  const change = (id: string, fields: object, more: object = {}, as = owner) =>
    act({ type: "requirement", id, fields, ...more } as WorkInput, as);
  const set = (id: string, state: "accepted" | "deferred" | "dropped", as = owner) =>
    act({ type: "requirement", id, state }, as);
  const propose = (fields: object, of?: string, as = asBuilder) =>
    act({ type: "propose", ...(of ? { of } : {}), fields, why: "It came up" } as WorkInput, as);
  const cite = (id: string, add: string[], as = owner) => act({ type: "cite", id, add }, as);
  /** The owner moves work by hand. */
  const move = (id: string, fields: object, as = owner) =>
    act({ type: "edit", id, fields: { ...fieldsOf(item(id)), ...fields } }, as);
  /** An agent claims the work and sends it to review. */
  const deliver = (id: string, as = asBuilder) => {
    act({ type: "claim", id, worker: { kind: "Agent", name: as.agent ?? "" } }, as);
    return act({ type: "review", id, note: "Ready", release: true }, as);
  };
  /** The owner answers what is proposed for a requirement now. */
  const settle = (id: string, outcome: "accept" | "drop" | "keep", more: object = {}) => {
    const proposal = requirements(get()).get(id)?.proposal?.revision ?? 1;
    return act({ type: "settle", id, proposal, outcome, ...more } as WorkInput);
  };
  return { need, change, set, propose, cite, move, deliver, settle };
}
function bench(key?: string) {
  const state = { p: fixture(key) };
  const act: Act = (action, as = owner, requestId = crypto.randomUUID()) => {
    const cmd = workCommand.parse({
      projectId: state.p.id,
      requestId,
      expectedRevision: state.p.revision,
      action,
    });
    state.p = applyWork(state.p, cmd, as.client, now, as.agent);
    return cmd.requestId;
  };
  const read = reads(() => state.p);
  /**
   * A check of the whole requirement, which nothing writes until the check pane
   * is built: its entry as the contract holds it.
   */
  const check = (id: string, act: "verify" | "fail" = "verify", agent?: string) => {
    const revision = state.p.revision + 1;
    const entry = {
      revision,
      at: now.toISOString(),
      ...(agent ? { actor: "Agent", agent } : { actor: "Owner" }),
      before: details(state.p),
      after: details(state.p),
      work: {
        type: "requirement",
        act,
        requirement: { ...read.record(id), revision },
        check: { requests: [], ...(act === "fail" ? { unmet: [1] } : {}) },
      },
    };
    state.p = project.parse({ ...state.p, revision, history: [...state.p.history, entry] });
  };
  return { state, act, check, ...read, ...writes(act, () => state.p) };
}
/** How a write was refused: a work reason with its words, or a conflict. */
function refusal(write: () => unknown) {
  try {
    write();
  } catch (e) {
    if (e instanceof WorkError) return { reason: e.reason, ...(e.why ? { why: e.why } : {}) };
    if (e instanceof Conflict) return { conflict: e.why };
    throw e;
  }
  throw Error("Not refused");
}
const temp = () => mkdtempSync(join(tmpdir(), "hub-requirements-"));
async function catalog(path = ":memory:") {
  const store = await openCatalog(path);
  const p = store.save({
    version: 2,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    fields: { title: "Pocket Synth", key: "PS" },
  });
  const get = () => store.get(p.id) as Project;
  const send = (
    action: WorkInput,
    as: As = owner,
    requestId: string = crypto.randomUUID(),
    expectedRevision = get().revision,
  ) => store.work({ projectId: p.id, requestId, expectedRevision, action }, as.client, as.agent);
  const act: Act = (action, as = owner, requestId = crypto.randomUUID()) => {
    send(action, as, requestId);
    return requestId;
  };
  const read = reads(get);
  return { store, id: p.id, get, send, act, ...read, ...writes(act, get) };
}
/** Every kind of record this schema adds: written, proposed, changed, settled, linked and unlinked. */
function fill(c: Awaited<ReturnType<typeof catalog>>) {
  const sound = c.act({ type: "create", fields: { kind: "Epic", title: "Sound" } });
  const tune = c.need("Stay in tune", {
    statement: "The oscillator holds its pitch as the room warms up.",
    criteria: texts("Within 3 cents at 15 °C", "Within 3 cents at 30 °C"),
    capability: sound,
    ref: "H33",
  });
  const quiet = c.need("Quiet when idle", { criteria: texts("No hiss at full volume") });
  const later = c.propose({ title: "Survives a reset", for: "technical" });
  c.propose({ criteria: [{ n: 1, text: "No hiss at half volume" }] }, quiet);
  const [a, b] = [
    c.act(issue("Trim the oscillator", {}, { cites: [tune, quiet] })),
    c.act(issue("Sleep mode")),
  ];
  c.cite(b, [quiet]);
  c.act({ type: "cite", id: a, remove: [quiet] });
  c.set(later === tune ? tune : quiet, "deferred");
  return { sound, tune, quiet, later, a, b };
}
/** Every row of every table, to show that opening a catalog wrote nothing. */
function dump(db: DatabaseSync) {
  return Object.fromEntries(
    db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name")
      .all()
      .map(({ name }) => [String(name), db.prepare(`SELECT * FROM "${String(name)}"`).all()]),
  );
}

/* Storage */

test("a v23 catalog opens at 24 with nothing converted, notes marked Requirement included (B62)", async () => {
  const dir = temp();
  const path = join(dir, "catalog.sqlite");
  const c = await catalog(path);
  // What schema 23 holds: a question, a check on work in review, and a Requirement note.
  const id = c.act(issue("Trim the oscillator"));
  c.act(
    {
      type: "ask",
      id,
      kind: "decide",
      decide: { question: "Which chip?", fallback: "The old one" },
    },
    asBuilder,
  );
  c.deliver(id);
  c.act({
    type: "document",
    fields: { kind: "Requirement", title: "Tuning", body: "Stay in tune", source: 1 },
  });
  const original = c.get();
  c.store.close();
  try {
    const old = new DatabaseSync(path);
    old.exec("PRAGMA user_version=23");
    const before = dump(old);
    old.close();
    const upgraded = await openCatalog(path);
    try {
      expect(upgraded.get(c.id)).toEqual(original);
      expect(requirements(upgraded.get(c.id) as Project).size).toBe(0);
    } finally {
      upgraded.close();
    }
    const after = new DatabaseSync(path, { readOnly: true });
    try {
      expect(after.prepare("PRAGMA user_version").get()?.user_version).toBe(24);
      expect(dump(after)).toEqual(before);
    } finally {
      after.close();
    }
    const backups = readdirSync(`${path}.backups`).filter((n) => n.includes("-migration-"));
    expect(backups).toHaveLength(1);
    const manifest = readFileSync(join(`${path}.backups`, backups[0] as string, "manifest.json"));
    expect(JSON.parse(manifest.toString())).toMatchObject({ schema: 23 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a v24 backup with requirements restores and inspects clean (B62)", async () => {
  const dir = temp();
  const path = join(dir, "catalog.sqlite");
  const c = await catalog(path);
  const ids = fill(c);
  const original = c.get();
  c.store.close();
  try {
    const saved = await saveBackup(path);
    const manifest = readFileSync(join(saved, "manifest.json"));
    expect(JSON.parse(manifest.toString())).toMatchObject({ schema: 24 });
    const restored = join(dir, "restored");
    restoreBackup(saved, restored);
    const again = await openCatalog(join(restored, "catalog.sqlite"));
    try {
      const p = again.get(c.id) as Project;
      expect(p).toEqual(original);
      expect([...requirements(p)]).toEqual([...requirements(original)]);
      expect(requirements(p).get(ids.tune)?.work).toEqual([ids.a]);
    } finally {
      again.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an export round-trips requirements and links (B62)", async () => {
  const dir = temp();
  const c = await catalog(join(dir, "catalog.sqlite"));
  const { tune, quiet, a } = fill(c);
  const original = c.get();
  c.store.close();
  try {
    await exportCatalog(dir, join(dir, "export"));
    const data = JSON.parse(readFileSync(join(dir, "export", "projects.json"), "utf8"));
    const [p] = snapshot.parse(data).projects;
    if (!p) throw Error("Missing project");
    expect(p).toEqual(original);
    expect([...requirements(p)]).toEqual([...requirements(original)]);
    expect(requirements(p).get(tune)).toMatchObject({ work: [a], status: "accepted" });
    expect(requirements(p).get(quiet)?.record.pending).toMatchObject({
      criteria: [{ n: 1, text: "No hiss at half volume" }],
      by: "Builder",
    });
    // The Markdown names each in words, with its status and the work it links.
    const lines = readFileSync(join(dir, "export", "projects.md"), "utf8")
      .split("\n")
      .filter((line) => line.startsWith("    requirement · "));
    expect(lines.map((line) => line.split(" · {")[0])).toEqual([
      "    requirement · H33 (PS-R1) · accepted · work PS-2",
      "    requirement · PS-R2 · deferred · work PS-3 · a change proposed by Builder waits",
      "    requirement · PS-R3 · proposed by Builder · technical",
    ]);
    expect(lines[0]).toContain('"title":"Stay in tune"');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("keys follow creation order and survive a prefix change (B62)", () => {
  const b = bench();
  // Items, notes and requirements count apart.
  b.act(issue("Trim the oscillator"));
  const first = b.need("Stay in tune");
  b.act({ type: "document", fields: { kind: "Design", title: "Case", body: "Oak", source: 1 } });
  const second = b.propose({ title: "Quiet when idle" });
  const work = b.act(issue("Sleep mode"));
  b.change(first, { title: "Hold its pitch" });
  const key = (id: string) => requirementKey(b.state.p, b.view(id));
  expect([key(first), key(second)]).toEqual(["PS-R1", "PS-R2"]);
  expect(itemKeys(b.state.p).get(work)).toBe("PS-2");
  const found = (name: string) => findRequirement(b.state.p, name)?.record.id;
  expect([found("PS-R1"), found(" ps-r2 "), found(second)]).toEqual([first, second, second]);
  // Another number, another project's prefix, an item's ID.
  for (const name of ["PS-R3", "PS-R0", "XY-R1", work, "R1", ""])
    expect(found(name)).toBeUndefined();
  b.state.p = applyChange(
    b.state.p,
    {
      version: 2,
      id: b.state.p.id,
      requestId: crypto.randomUUID(),
      expectedRevision: b.state.p.revision,
      fields: { ...details(b.state.p), key: "SYN" },
    },
    b.state.p.id,
    now.toISOString(),
  );
  expect([key(first), key(second)]).toEqual(["SYN-R1", "SYN-R2"]);
  expect([found("SYN-R1"), found("PS-R1")]).toEqual([first, first]);
});

test("an own ID resolves in any case and can't be taken twice (B62)", () => {
  const b = bench();
  const first = b.need("Stay in tune", { ref: "H33" });
  const second = b.need("Quiet when idle");
  expect(requirementKey(b.state.p, b.view(first))).toBe("H33");
  expect(hubKey(b.state.p, b.view(first))).toBe("PS-R1");
  // Its own ID is what shows. Both find it.
  for (const name of ["H33", "h33", "PS-R1"])
    expect(findRequirement(b.state.p, name)?.record.id).toBe(first);
  const taken = { reason: "invalid", why: "H33 is already the ID of another requirement here." };
  expect(refusal(() => b.need("Again", { ref: "h33" }))).toEqual({
    ...taken,
    why: taken.why.replace("H33", "h33"),
  });
  expect(refusal(() => b.change(second, { ref: "H33" }))).toEqual(taken);
  // Also once the other is dropped, until the owner takes the ID off it.
  b.set(first, "dropped");
  expect(refusal(() => b.change(second, { ref: "H33" }))).toEqual(taken);
  b.change(first, { ref: null });
  b.change(second, { ref: "H33" });
  expect(findRequirement(b.state.p, "h33")?.record.id).toBe(second);
  // It may keep its own, spelled another way.
  b.change(second, { ref: "h33" });
  expect(b.record(second).ref).toBe("h33");
});

test("requirement keys and own IDs never pass for an item's key (B62)", async () => {
  // An item's key has a hyphen and then only digits. Neither of the others can.
  for (const name of ["PS-R3", "ps-r3", "H33", "3.2", "33"]) expect(parseKey(name)).toBeNull();
  for (const id of ["H33", "3.2.1", "R3", "a", "ABCDEFGHIJKLMNOP"])
    expect(ownId.safeParse(id).success).toBe(true);
  for (const id of [
    "PS-3",
    "PS-R3",
    "H 33",
    ".3",
    "3.",
    "",
    "H33\u200b",
    "Ж1",
    "ABCDEFGHIJKLMNOPQ",
  ])
    expect(ownId.safeParse(id).success).toBe(false);
  // An item and a requirement with the same number stay two things to an agent.
  const c = await catalog();
  try {
    const work = c.act(issue("Trim the oscillator"));
    const need = c.need("Stay in tune", { ref: "H33" });
    const inspect = (id: string) =>
      dispatch(
        c.store,
        { client: "g/one", projectId: c.id, write: true, name: "Builder" },
        { schemaVersion: 1, requestId: crypto.randomUUID(), operation: "inspect", payload: { id } },
      );
    expect(inspect("PS-1")).toMatchObject({ ok: true, id: work });
    for (const id of ["PS-R1", "H33", need]) expect(inspect(id)).toMatchObject({ ok: false });
    expect(findRequirement(c.get(), "PS-1")).toBeUndefined();
  } finally {
    c.store.close();
  }
});

/* Status */

test("status follows linked work through every state (B62)", () => {
  const b = bench();
  const idea = b.propose({ title: "Quiet when idle" });
  expect(b.status(idea)).toBe("proposed");
  const id = b.need("Stay in tune");
  expect(b.view(id)).toMatchObject({ status: "accepted", work: [], reopened: [] });
  const first = b.act(issue("Trim the oscillator", {}, { cites: [id] }));
  const second = b.act(issue("Warm-up test"));
  b.cite(second, [id]);
  expect(b.view(id)).toMatchObject({ status: "accepted", work: [first, second] });
  b.act({ type: "claim", id: first, worker: builder }, asBuilder);
  expect(b.status(id)).toBe("inWork");
  b.act({ type: "review", id: first, note: "Ready", release: true }, asBuilder);
  expect(b.status(id)).toBe("inWork");
  b.act({ type: "close", id: first });
  expect(b.status(id)).toBe("inWork");
  b.deliver(second);
  expect(b.status(id)).toBe("delivered");
  b.act({ type: "close", id: second });
  // All done, and still nobody has checked the whole of it.
  expect(b.view(id).status).toBe("delivered");
  expect(b.view(id).checked).toBeUndefined();
  b.check(id);
  expect(b.view(id)).toMatchObject({
    status: "verified",
    checked: { revision: b.state.p.revision, at: now.toISOString() },
  });
  // What the owner sets shows as set, and the check still stands when it comes back.
  b.set(id, "deferred");
  expect(b.status(id)).toBe("deferred");
  b.set(id, "dropped");
  expect(b.status(id)).toBe("dropped");
  b.set(id, "accepted");
  expect(b.status(id)).toBe("verified");
  // Finished work with no link is no business of the requirement's.
  b.act(issue("Label the box", { stage: "Doing" }));
  expect(b.status(id)).toBe("verified");
});

test("reopened work takes Verified away, and a new bug doesn't (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune");
  const work = b.act(issue("Trim the oscillator", { stage: "Done" }, { cites: [id] }));
  b.check(id);
  // New work stands beside the check, whatever becomes of it.
  const bug = b.act(issue("Drifts when cold", {}, { cites: [id] }));
  expect(b.view(id)).toMatchObject({ status: "verified", work: [work, bug] });
  b.deliver(bug);
  expect(b.status(id)).toBe("verified");
  b.act({ type: "close", id: bug });
  b.move(work, { stage: "Doing" });
  expect(b.view(id)).toMatchObject({ status: "inWork", reopened: [work] });
  // Done again isn't checked again.
  b.move(work, { stage: "Done" });
  expect(b.view(id)).toMatchObject({ status: "delivered", reopened: [work] });
  b.check(id);
  expect(b.view(id)).toMatchObject({ status: "verified", reopened: [] });
  // Work reopened before anyone linked it is a new link, not a piece you checked.
  const old = b.act(issue("Hiss", { stage: "Done" }));
  b.move(old, { stage: "Doing" });
  b.cite(old, [id]);
  expect(b.view(id)).toMatchObject({ status: "verified", work: [work, bug, old], reopened: [] });
});

test("putting reopened work out of sight doesn't bring Verified back (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune");
  const epic = b.act({ type: "create", fields: { kind: "Epic", title: "Sound" } });
  const parent = b.act(issue("Oscillator"));
  b.act(issue("Trim it", { stage: "Done" }, { cites: [id] }));
  const [first, second] = [
    b.act(issue("Warm-up test", { stage: "Done" }, { cites: [id] })),
    // An agent's own step under an area is the owner's work until it moves under an issue.
    b.act(
      {
        type: "create",
        fields: { kind: "Subtask", title: "Log readings", parent: epic },
        cites: [id],
      },
      asBuilder,
    ),
  ];
  b.move(second, { stage: "Done" });
  b.check(id);
  for (const [work, hide] of [
    [first, () => b.act({ type: "dismiss", id: first })],
    [second, () => b.move(second, { parent })],
  ] as const) {
    b.move(work, { stage: "To do" });
    expect(b.view(id)).toMatchObject({ status: "inWork", reopened: [work] });
    hide();
    // It counts for nothing now, and the check it undid stays undone.
    expect(b.view(id).work).not.toContain(work);
    expect(b.view(id)).toMatchObject({ status: "delivered", others: [work], reopened: [work] });
    // Only the owner ends that, by taking the link off or checking again.
    b.act({ type: "cite", id: work, remove: [id] });
    expect(b.status(id)).toBe("verified");
  }
});

test("changing the text takes Verified away unless only the wording changed (B62)", () => {
  const b = bench();
  const epic = b.act({ type: "create", fields: { kind: "Epic", title: "Sound" } });
  const id = b.need("Stay in tune", { criteria: texts("Within 3 cents", "All day") });
  b.act(issue("Trim the oscillator", { stage: "Done" }, { cites: [id] }));
  const verified = () => {
    b.check(id);
    expect(b.status(id)).toBe("verified");
    return b.view(id).wording;
  };
  let wording = verified();
  // Nothing here is the text: where it belongs, whom it is for, its ID, the order of its criteria.
  b.change(id, { capability: epic, for: "technical", ref: "H33" });
  b.change(id, { for: "user", criteria: [{ n: 2 }, { n: 1 }] });
  b.change(id, { title: "Holds its pitch" }, { same: true });
  expect(b.view(id)).toMatchObject({ status: "verified", wording });
  // Any part of the text does, and the wording then dates from that change.
  for (const fields of [
    { title: "Stay in tune" },
    { statement: "As the room warms up" },
    { statement: null },
    { criteria: [{ n: 1, text: "Within 2 cents" }, { n: 2 }] },
    { criteria: [{ n: 1 }] },
    { criteria: [{ n: 1 }, { text: "All day" }] },
  ]) {
    b.change(id, fields);
    expect(b.view(id)).toMatchObject({ status: "delivered", wording: b.state.p.revision });
    expect(b.view(id).checked).toBeUndefined();
    wording = verified();
  }
  // An accepted change is a change like any other, and the owner may say the same of it.
  for (const same of [false, true]) {
    const proposal = b.state.p.revision + 1;
    b.propose({ title: same ? "Keeps its pitch" : "Holds a pitch" }, id);
    expect(b.view(id)).toMatchObject({ status: "verified", wording });
    b.act({ type: "settle", id, proposal, outcome: "accept", ...(same ? { same } : {}) });
    expect(b.status(id)).toBe(same ? "verified" : "delivered");
    wording = verified();
  }
});

test("only the owner's latest check of the text verifies it (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune", { criteria: texts("Within 3 cents") });
  b.act(issue("Trim the oscillator", { stage: "Done" }, { cites: [id] }));
  // No agent can write one. A catalog that held one anyway would not count it.
  b.check(id, "verify", "Coordinator");
  expect(b.status(id)).toBe("delivered");
  b.check(id);
  expect(b.status(id)).toBe("verified");
  b.check(id, "fail", "Coordinator");
  expect(b.status(id)).toBe("verified");
  b.check(id, "fail");
  expect(b.view(id)).toMatchObject({ status: "delivered", reopened: [] });
  expect(b.view(id).checked).toBeUndefined();
  // Nobody checks one through a work write yet.
  for (const type of ["verify", "fail"])
    for (const more of [
      {},
      { id },
      { requests: [], requirements: [{ id, wording: 2, unmet: [] }] },
    ])
      expect(() => b.act({ type, ...more } as unknown as WorkInput)).toThrow();
});

test("suggestions, dismissed items and agent tasks don't count (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune");
  const finding = b.act(
    issue("Drifts when cold", {}, { suggest: true, creator: builder, cites: [id] }),
    asBuilder,
  );
  expect(b.view(id)).toMatchObject({ status: "accepted", work: [], others: [finding] });
  // The owner accepts it, puts it away and restores it.
  b.act({ type: "accept", id: finding });
  expect(b.view(id)).toMatchObject({ work: [finding], others: [] });
  b.act({ type: "dismiss", id: finding });
  expect(b.view(id)).toMatchObject({ work: [], others: [finding] });
  b.act({ type: "accept", id: finding });
  expect(b.view(id)).toMatchObject({ work: [finding], others: [] });
  // An agent's step the owner moves under an issue becomes the agent's task.
  const epic = b.act({ type: "create", fields: { kind: "Epic", title: "Sound" } });
  const step = b.act(
    {
      type: "create",
      fields: { kind: "Subtask", title: "Log readings", parent: epic },
      cites: [id],
    },
    asBuilder,
  );
  expect(b.view(id).work).toEqual([finding, step]);
  b.act({ type: "claim", id: step, worker: builder }, asBuilder);
  expect(b.status(id)).toBe("inWork");
  b.act({ type: "release", id: step }, asBuilder);
  b.move(step, { parent: finding });
  expect(isAgentTask(b.state.p, step)).toBe(true);
  expect(b.view(id)).toMatchObject({ status: "accepted", work: [finding], others: [step] });
});

test("finishes names the last piece of each requirement, and nothing sooner (B62)", () => {
  const b = bench();
  const [user, technical] = [b.need("Stay in tune"), b.need("One build", { for: "technical" })];
  const last = (id: string) => finishes(b.state.p, id).map((v) => [v.record.title, v.record.for]);
  const first = b.act(issue("Trim the oscillator", {}, { cites: [user] }));
  const second = b.act(issue("Warm-up test", {}, { cites: [user, technical] }));
  expect(last(first)).toEqual([]);
  expect(last(second)).toEqual([["One build", "technical"]]);
  // In Review isn't done: the check can still send it back.
  b.deliver(first);
  expect(last(second)).toEqual([["One build", "technical"]]);
  b.act({ type: "close", id: first });
  expect(last(second)).toEqual([
    ["Stay in tune", "user"],
    ["One build", "technical"],
  ]);
  // Done work finishes nothing more, and neither does work with no link.
  expect(last(first)).toEqual([]);
  expect(last(b.act(issue("Label the box")))).toEqual([]);
  // Nothing to finish while it is put aside, or once it is verified, until work is reopened.
  b.set(user, "deferred");
  expect(last(second)).toEqual([["One build", "technical"]]);
  b.set(user, "accepted");
  b.move(second, { stage: "Done" });
  b.check(user);
  const bug = b.act(issue("Drifts when cold", {}, { cites: [user] }));
  expect(last(bug)).toEqual([]);
  b.move(first, { stage: "Doing" });
  b.move(bug, { stage: "Done" });
  expect(last(first)).toEqual([["Stay in tune", "user"]]);
  // Not a proposed one, nor work that doesn't count.
  const idea = b.propose({ title: "Quiet when idle" });
  expect(last(b.act(issue("Sleep mode", {}, { cites: [idea] })))).toEqual([]);
  const finding = b.act(issue("Hiss", {}, { suggest: true, cites: [technical] }), asBuilder);
  expect(last(finding)).toEqual([]);
});

test("work only an agent linked never hides the last piece (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune");
  const last = (work: string) => finishes(b.state.p, work).length > 0;
  const piece = b.act(issue("Trim the oscillator", {}, { cites: [id] }));
  expect(last(piece)).toBe(true);
  // An agent links work of the owner's, and files more: the piece is still the last.
  const padding = b.act(issue("Label the box"));
  b.cite(padding, [id], asCoordinator);
  const more = b.act(issue("Sweep up", {}, { cites: [id] }), asCoordinator);
  expect(b.view(id)).toMatchObject({ work: [piece, padding, more], byAgent: [padding, more] });
  expect([last(piece), last(padding)]).toEqual([true, false]);
  // It keeps the requirement unfinished all the same, and is itself the last once the rest is done.
  b.move(piece, { stage: "Done" });
  expect(b.status(id)).toBe("inWork");
  expect([last(padding), last(more)]).toEqual([true, true]);
  // The owner's own link stands in the way, and so does one on a finding the owner accepted.
  b.move(piece, { stage: "Doing" });
  b.act({ type: "cite", id: padding, remove: [id] });
  b.cite(padding, [id]);
  expect([b.view(id).byAgent, last(piece)]).toEqual([[more], false]);
  b.act({ type: "cite", id: padding, remove: [id] });
  const finding = () =>
    b.act(issue("Drifts when cold", {}, { suggest: true, cites: [id] }), asCoordinator);
  const [accepted, slipped] = [finding(), finding()];
  b.act({ type: "accept", id: slipped }, asCoordinator);
  expect([b.view(id).byAgent, last(piece)]).toEqual([[more, accepted, slipped], true]);
  b.act({ type: "accept", id: accepted });
  expect([b.view(id).byAgent, last(piece)]).toEqual([[more, slipped], false]);
});

test("work an agent reopens or restores never hides the last piece either (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune");
  const last = (work: string) => finishes(b.state.p, work).length > 0;
  const [piece, done, away] = [
    b.act(issue("Trim the oscillator", {}, { cites: [id] })),
    b.act(issue("Warm-up test", { stage: "Done" }, { cites: [id] })),
    b.act(issue("Try another chip", {}, { cites: [id] })),
  ];
  b.act({ type: "dismiss", id: away });
  expect(last(piece)).toBe(true);
  b.move(done, { stage: "To do" }, asCoordinator);
  b.act({ type: "accept", id: away }, asCoordinator);
  expect(b.view(id)).toMatchObject({ work: [piece, done, away], byAgent: [done, away] });
  expect(last(piece)).toBe(true);
  // The owner's own doing the same does stand in the way.
  b.move(done, { stage: "Done" });
  b.move(done, { stage: "Doing" });
  expect([b.view(id).byAgent, last(piece)]).toEqual([[away], false]);
});

test("requirements are worked out once per project, also after a reload (B62)", () => {
  const b = bench();
  expect(requirements(b.state.p)).toBe(requirements(fixture()));
  const id = b.need("Stay in tune");
  const first = requirements(b.state.p);
  expect(requirements(b.state.p)).toBe(first);
  expect(requirements(structuredClone(b.state.p))).toBe(first);
  b.act(issue("Trim the oscillator", {}, { cites: [id] }));
  expect(requirements(b.state.p)).not.toBe(first);
});

/* Rights */

test("an agent can't write, accept, retire or verify, even with full access (B62)", async () => {
  const c = await catalog();
  const sessions = new Sessions(c.store, async (ctx, method, input) => {
    if (method !== "work") throw Error("unexpected");
    const cmd = workCommand.safeParse(input);
    if (!cmd.success) return { ok: false, reason: "invalid" };
    // Like the desktop's handler: the caller's name is the actor, and a refusal says why.
    try {
      const holder = ctx.holder ?? ctx.client ?? "desktop-owner";
      return { ok: true, project: c.store.work(cmd.data, holder, agentName(ctx)) };
    } catch (e) {
      return workFailure(e);
    }
  });
  try {
    const id = c.need("Stay in tune", { criteria: texts("Within 3 cents") });
    const mine = c.propose({ title: "Quiet when idle" });
    c.propose({ title: "Hold its pitch", for: "technical" }, id);
    const proposal = c.record(id).pending?.revision as number;
    const work = c.act(issue("Trim the oscillator", {}, { cites: [id] }));
    const before = c.get();
    const why = {
      write: "Only the owner writes, accepts, defers or drops a requirement. Propose it instead.",
      settle: "Only the owner settles what is proposed for a requirement.",
      unlink: "Only the owner removes a link between work and a requirement.",
    };
    const refused: [object, string | undefined][] = [
      [{ type: "requirement", fields: { title: "Mine" } }, why.write],
      [{ type: "requirement", id, fields: { title: "Mine" } }, why.write],
      [{ type: "requirement", id, fields: { for: "technical" } }, why.write],
      [{ type: "requirement", id, fields: { title: "Mine" }, same: true }, why.write],
      ...(["accepted", "deferred", "dropped"] as const).map((state): [object, string] => [
        { type: "requirement", id, state },
        why.write,
      ]),
      [{ type: "settle", id, proposal, outcome: "accept" }, why.settle],
      [{ type: "settle", id, proposal, outcome: "keep" }, why.settle],
      [{ type: "settle", id: mine, proposal: 3, outcome: "accept" }, why.settle],
      [{ type: "settle", id: mine, proposal: 3, outcome: "drop" }, why.settle],
      [{ type: "cite", id: work, remove: [id] }, why.unlink],
      [{ type: "cite", id: work, add: [mine], remove: [id] }, why.unlink],
    ];
    const agent = await sessions.open({ type: "session", name: "Builder" });
    const desktop = (action: object) =>
      callOwner(agent.secret, {
        schemaVersion: 1,
        requestId: crypto.randomUUID(),
        operation: "desktop",
        payload: {
          method: "work",
          input: {
            projectId: c.id,
            requestId: crypto.randomUUID(),
            expectedRevision: before.revision,
            action,
          },
        },
      });
    for (const [action, words] of refused) {
      // In core, and through the channel a full-access agent has: whoever proposed it included.
      expect(refusal(() => c.send(action as WorkInput, asBuilder))).toEqual({
        reason: "forbidden",
        why: words,
      });
      expect(await desktop(action)).toMatchObject({ ok: false, reason: "forbidden", why: words });
    }
    // No write says it is the owner's: the actor is not in the command.
    for (const extra of [{ actor: "Owner" }, { owner: true }, { agent: undefined }])
      expect(await desktop({ type: "requirement", id, state: "dropped", ...extra })).toMatchObject({
        ok: false,
      });
    // Nothing checks a requirement, for anyone. An edit carries neither a link nor an ID.
    for (const action of [
      { type: "verify", requests: [], requirements: [{ id, wording: 2, unmet: [] }] },
      { type: "level", level: "delegated" },
      // Only the owner says that a change was only of wording.
      { type: "propose", of: mine, fields: { title: "Mine" }, why: "Typo", same: true },
      { type: "edit", id: work, fields: { kind: "Issue", title: "Trim", cites: [mine] } },
      { type: "edit", id: work, fields: { kind: "Issue", title: "Trim", ref: "B62" } },
      { type: "create", fields: { kind: "Issue", title: "Trim" }, ref: "B62" },
    ])
      expect(await desktop(action)).toMatchObject({ ok: false, reason: "invalid" });
    expect(c.get()).toEqual(before);
  } finally {
    sessions.close();
    c.store.close();
  }
});

test("neither a promoted plan nor a published team draft carries a requirement or a link (B62)", async () => {
  const c = await catalog();
  try {
    const ideaId = crypto.randomUUID();
    await c.store.plan({
      requestId: ideaId,
      expected: 0,
      action: { type: "idea", title: "Garden", category: "Design", prompt: "", text: "A planter" },
    });
    const draft = preview(c.store.planning(), ideaId);
    const promote = (more: object) => ({
      requestId: crypto.randomUUID(),
      expected: 1,
      action: { type: "promote", ideaId, draft: { ...draft, ...more } },
    });
    const cites = [crypto.randomUUID()];
    for (const more of [
      { requirements: [{ title: "Mine" }] },
      { issues: [{ title: "Build it", lane: "Now", cites }] },
    ]) {
      expect(planningCommand.safeParse(promote(more)).success).toBe(false);
      await expect(c.store.plan(promote(more))).rejects.toThrow();
    }
    const { projectId } = await c.store.plan(promote({}));
    const made = c.store.get(projectId ?? "") as Project;
    expect(workspace(made).documents.size).toBe(3);
    expect(requirements(made).size).toBe(0);
    expect([...workspace(made).items.values()].some((i) => i.cites || i.ref)).toBe(false);
    const id = crypto.randomUUID();
    expect(teamCommand.safeParse({ type: "publish", id }).success).toBe(true);
    for (const more of [{ cites }, { requirement: { title: "Mine" } }])
      expect(teamCommand.safeParse({ type: "publish", id, ...more }).success).toBe(false);
    const proposal = { title: "Trim the oscillator", evidence: "A photo of the scope" };
    expect(teamCommand.safeParse({ type: "override", id, proposal }).success).toBe(true);
    expect(
      teamCommand.safeParse({ type: "override", id, proposal: { ...proposal, cites } }).success,
    ).toBe(false);
  } finally {
    c.store.close();
  }
});

test("an agent adds a link but can't remove one (B62)", () => {
  const b = bench();
  const [id, other] = [b.need("Stay in tune"), b.need("Quiet when idle")];
  const work = b.act(issue("Trim the oscillator"));
  b.act({ type: "claim", id: work, worker: builder }, asBuilder);
  // Somebody else's claim doesn't stop a link, as it would an edit.
  b.cite(work, [id], asCoordinator);
  expect(b.item(work)).toMatchObject({ cites: [id], stage: "Doing", lease: { client: "g/one" } });
  expect(b.state.p.history.at(-1)).toMatchObject({ actor: "Agent", agent: "Coordinator" });
  b.cite(work, [id, other]);
  expect(b.item(work).cites).toEqual([id, other]);
  const forbidden = (write: () => unknown) =>
    expect(refusal(write)).toMatchObject({ reason: "forbidden" });
  forbidden(() => b.act({ type: "cite", id: work, remove: [id] }, asBuilder));
  // Work already done would finish a requirement nobody has checked.
  const done = b.act(issue("Warm-up test", { stage: "Done" }));
  const away = b.act(issue("Label the box"));
  b.act({ type: "dismiss", id: away });
  for (const target of [done, away]) {
    forbidden(() => b.cite(target, [id], asCoordinator));
    b.cite(target, [id]);
  }
  // The owner takes one off, and the last one leaves nothing behind.
  b.act({ type: "cite", id: work, remove: [id] });
  expect(b.item(work).cites).toEqual([other]);
  b.act({ type: "cite", id: work, add: [id], remove: [other] });
  expect(b.item(work).cites).toEqual([id]);
  b.act({ type: "cite", id: work, remove: [id] });
  expect(b.item(work)).not.toHaveProperty("cites");
});

test("links go only on the owner's issues and subtasks, to requirements still in play (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune");
  const invalid = (write: () => unknown, why: string) =>
    expect(refusal(write)).toEqual({ reason: "invalid", why });
  const kinds = "Link an issue or a subtask to a requirement, not an epic or a milestone.";
  const task = "Link the owner's work above an agent's task to a requirement, not the task.";
  const unknown = "One of these is not a requirement in this project.";
  for (const kind of ["Epic", "Milestone"]) {
    const fields = { kind, title: "Sound" } as Extract<WorkInput, { type: "create" }>["fields"];
    invalid(() => b.act({ type: "create", fields, cites: [id] }), kinds);
    invalid(() => b.cite(b.act({ type: "create", fields }), [id]), kinds);
  }
  const work = b.act(issue("Trim the oscillator"));
  b.act({ type: "claim", id: work, worker: builder }, asBuilder);
  const step = { kind: "Subtask", title: "Log readings", parent: work } as const;
  invalid(() => b.act({ type: "create", fields: step, cites: [id] }, asBuilder), task);
  invalid(() => b.act({ type: "create", fields: step, creator: builder, cites: [id] }), task);
  invalid(() => b.cite(b.act({ type: "create", fields: step }, asBuilder), [id]), task);
  // The owner's own step under the same work is the owner's.
  b.act({ type: "create", fields: step, cites: [id] });
  invalid(() => b.cite(work, [crypto.randomUUID()]), unknown);
  invalid(() => b.cite(work, [work]), unknown);
  for (const [state, words] of [
    ["deferred", "PS-R1 is deferred, so it takes no new links."],
    ["dropped", "PS-R1 is dropped, so it takes no new links."],
  ] as const) {
    b.set(id, state);
    invalid(() => b.cite(work, [id]), words);
    invalid(() => b.act(issue("Another", {}, { cites: [id] })), words);
  }
  b.set(id, "accepted");
  b.cite(work, [id]);
  // Nothing to add, nothing to take away, and nothing asked for.
  for (const cite of [{ add: [id] }, { remove: [b.need("Other")] }])
    expect(refusal(() => b.act({ type: "cite", id: work, ...cite }))).toMatchObject({
      reason: "invalid",
    });
  for (const cite of [{}, { add: [] }, { add: [id, id] }, { add: [id], remove: [id] }])
    expect(() => b.act({ type: "cite", id: work, ...cite })).toThrow();
});

test("links survive edits, closes and moves (B62)", () => {
  const b = bench();
  const epic = b.act({ type: "create", fields: { kind: "Epic", title: "Sound" } });
  const id = b.need("Stay in tune");
  const work = b.act(issue("Trim the oscillator", {}, { cites: [id] }));
  const kept = () => expect(b.item(work).cites).toEqual([id]);
  b.move(work, { title: "Trim it", parent: epic });
  kept();
  b.act({ type: "hold", id: work, reason: "Parts" });
  b.act({ type: "unhold", id: work });
  const check = b.deliver(work);
  kept();
  b.act({ type: "return", id: work, note: "Too sharp", request: check });
  kept();
  b.act({ type: "close", id: work, request: b.deliver(work) });
  kept();
  // An agent moves work about, and none of it takes the work out of the requirement.
  b.move(work, { stage: "To do", parent: null, lane: "Later" }, asCoordinator);
  kept();
  expect(b.view(id).work).toEqual([work]);
  // Changing or dropping the requirement leaves the work alone too.
  b.change(id, { title: "Hold its pitch" });
  b.set(id, "dropped");
  kept();
});

test("an agent can't take linked work out of a requirement by putting it away (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune");
  const [done, open] = [
    b.act(issue("Trim the oscillator", { stage: "Done" }, { cites: [id] })),
    b.act(issue("Warm-up test", {}, { cites: [id] })),
  ];
  expect(refusal(() => b.act({ type: "dismiss", id: open }, asCoordinator))).toEqual({
    reason: "forbidden",
    why: "This work is linked to a requirement, so only the owner can dismiss it.",
  });
  // Nor by making it an agent's task, where it wouldn't count.
  const epic = b.act({ type: "create", fields: { kind: "Epic", title: "Sound" } });
  const step = b.act(
    {
      type: "create",
      fields: { kind: "Subtask", title: "Log readings", parent: epic },
      cites: [id],
    },
    asCoordinator,
  );
  expect(refusal(() => b.move(step, { parent: open }, asCoordinator))).toMatchObject({
    reason: "forbidden",
  });
  expect(b.view(id)).toMatchObject({ status: "inWork", work: [done, open, step] });
  // A finding the owner hasn't accepted counts for nothing yet, and an agent may drop it.
  const finding = b.act(issue("Hiss", {}, { suggest: true, cites: [id] }), asBuilder);
  b.act({ type: "dismiss", id: finding }, asBuilder);
  // The owner may put linked work away, and so may an agent put away work with no link.
  b.act({ type: "dismiss", id: open });
  b.act({ type: "dismiss", id: b.act(issue("Label the box")) }, asCoordinator);
});

test("accepting a change replaces the text, and keeping it leaves the text alone (B62)", () => {
  const b = bench();
  const epic = b.act({ type: "create", fields: { kind: "Epic", title: "Sound" } });
  const id = b.need("Stay in tune", {
    statement: "As the room warms up",
    criteria: texts("Within 3 cents", "All day"),
  });
  const before = b.record(id);
  const change = {
    title: "Hold its pitch",
    criteria: [{ n: 1, text: "Within 2 cents" }, { n: 2 }, { text: "At 30 °C" }],
    capability: epic,
  };
  b.propose(change, id);
  // Beside the current text, with who and why. Nothing else has moved.
  const { pending, revision, ...current } = b.record(id);
  expect(current).toEqual({ ...before, revision: undefined, id });
  expect(b.view(id)).toMatchObject({
    status: "accepted",
    proposal: { revision, by: "Builder", at: now.toISOString(), why: "It came up" },
  });
  const criteria = [
    { n: 1, text: "Within 2 cents" },
    { n: 2, text: "All day" },
    { n: 3, text: "At 30 °C" },
  ];
  // Only what differs is held, so accepting it undoes nothing else.
  expect(pending).toEqual({
    title: "Hold its pitch",
    criteria,
    capability: epic,
    why: "It came up",
    by: "Builder",
    revision,
  });
  b.settle(id, "keep", { note: "Three is enough" });
  expect({ ...b.record(id), revision: before.revision }).toEqual(before);
  expect(b.view(id).proposal).toBeUndefined();
  // Again, and accepted. The owner has changed something else meanwhile, and keeps it.
  b.propose(change, id);
  b.change(id, { statement: "As the room warms up and cools", for: "technical" });
  expect(withChange(b.record(id))).toMatchObject({ title: "Hold its pitch", for: "technical" });
  b.settle(id, "accept");
  expect(b.record(id)).toMatchObject({
    title: "Hold its pitch",
    statement: "As the room warms up and cools",
    criteria: [...criteria.slice(0, 2), { n: 4, text: "At 30 °C" }],
    capability: epic,
    for: "technical",
  });
  expect(b.record(id)).not.toHaveProperty("pending");
  // Accepted with the owner's own words on top. A null takes something away.
  b.propose({ statement: null, title: "Pitch" }, id);
  expect(b.record(id).pending).toMatchObject({ statement: null });
  b.settle(id, "accept", { fields: { title: "Hold the pitch", criteria: [{ n: 4 }] } });
  expect(b.record(id)).toMatchObject({ title: "Hold the pitch", criteria: [{ n: 4 }] });
  expect(b.record(id)).not.toHaveProperty("statement");
  // Dropping the requirement drops the change with it.
  b.propose({ title: "Pitch" }, id);
  expect(refusal(() => b.settle(id, "drop"))).toMatchObject({ reason: "invalid" });
  b.set(id, "deferred");
  expect(b.view(id).proposal?.by).toBe("Builder");
  b.set(id, "dropped");
  expect(b.view(id).proposal).toBeUndefined();
});

test("the owner accepts a proposed requirement, edited or not, or drops it (B62)", () => {
  const b = bench();
  const text = { title: "Quiet when idle", criteria: texts("No hiss"), for: "technical" };
  const [plain, edited, dropped] = [b.propose(text), b.propose(text), b.propose(text)];
  expect(b.view(plain)).toMatchObject({
    status: "proposed",
    record: { state: "proposed", for: "technical", capability: null },
    proposal: { revision: b.record(plain).revision, by: "Builder", why: "It came up" },
  });
  const wording = b.view(plain).wording;
  b.settle(plain, "accept");
  expect(b.view(plain)).toMatchObject({
    status: "accepted",
    wording,
    record: { for: "technical" },
  });
  expect(b.view(plain).proposal).toBeUndefined();
  b.settle(edited, "accept", { fields: { title: "Silent when idle", for: "user" } });
  expect(b.record(edited)).toMatchObject({
    title: "Silent when idle",
    for: "user",
    criteria: [{ n: 1, text: "No hiss" }],
  });
  expect(refusal(() => b.settle(dropped, "keep"))).toMatchObject({ reason: "invalid" });
  // It is a proposal until it is settled: nothing else changes it.
  const first = "PS-R3 is still a proposal. Accept it, with your changes, or drop it.";
  expect(refusal(() => b.change(dropped, { title: "Mine" }))).toEqual({
    reason: "invalid",
    why: first,
  });
  expect(refusal(() => b.set(dropped, "deferred"))).toEqual({ reason: "invalid", why: first });
  b.settle(dropped, "drop");
  expect(b.status(dropped)).toBe("dropped");
  // The owner may take it up after all.
  b.set(dropped, "accepted");
  expect(b.status(dropped)).toBe("accepted");
  expect(refusal(() => b.set(dropped, "accepted"))).toMatchObject({ reason: "invalid" });
  // An answer to nothing.
  expect(refusal(() => b.settle(plain, "accept"))).toMatchObject({ reason: "invalid" });
  expect(refusal(() => b.settle(crypto.randomUUID(), "accept"))).toEqual({ conflict: "unknown" });
});

test("an answer given on one proposal never settles another (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune");
  b.propose({ title: "Hold its pitch" }, id);
  const read = b.view(id).proposal?.revision as number;
  b.act({ type: "settle", id, proposal: read, outcome: "keep" });
  b.propose({ title: "Any pitch will do" }, id);
  // Sent again at the newest revision, as the window sends a stale answer.
  expect(refusal(() => b.act({ type: "settle", id, proposal: read, outcome: "accept" }))).toEqual({
    reason: "invalid",
    why: "This proposal isn't the one you answered. Read it again.",
  });
  expect(b.record(id).title).toBe("Stay in tune");
});

test("an agent can't make a requirement technical (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune");
  const work = b.act(issue("Trim the oscillator", {}, { cites: [id] }));
  // User unless the owner says otherwise, and an agent can say so only in a proposal.
  expect(b.record(id).for).toBe("user");
  b.propose({ for: "technical" }, id);
  expect(b.record(id)).toMatchObject({ for: "user", pending: { for: "technical" } });
  expect(finishes(b.state.p, work).map((v) => v.record.for)).toEqual(["user"]);
  // It says nothing of it when it proposes something else, so accepting that can't change it.
  b.settle(id, "keep");
  b.propose({ title: "Hold its pitch" }, id);
  expect(b.record(id).pending).not.toHaveProperty("for");
  // A second requirement of its own, technical or not, takes nothing off the first.
  const mine = b.propose({ title: "Oscillator build", for: "technical" });
  b.cite(work, [mine], asBuilder);
  expect(finishes(b.state.p, work).map((v) => v.record.id)).toEqual([id]);
});

test("an agent proposes only a real change to an accepted requirement, one at a time (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune", { criteria: texts("Within 3 cents") });
  const invalid = (write: () => unknown, why: string) =>
    expect(refusal(write)).toEqual({ reason: "invalid", why });
  for (const fields of [{}, { title: "Stay in tune" }, { criteria: [{ n: 1 }] }, { for: "user" }])
    invalid(() => b.propose(fields, id), "That changes nothing about PS-R1.");
  invalid(
    () => b.propose({ criteria: [{ n: 2, text: "All day" }] }, id),
    "PS-R1 has no criterion 2. Leave the number out for a new one.",
  );
  const idea = b.propose({ title: "Quiet when idle" });
  invalid(
    () => b.propose({ title: "Silent" }, idea),
    "PS-R2 is still a proposal. Wait for the owner's answer.",
  );
  b.propose({ title: "Hold its pitch" }, id);
  expect(refusal(() => b.propose({ title: "Pitch" }, id, asCoordinator))).toEqual({
    reason: "limited",
    why: "A change to PS-R1 already waits for the owner.",
  });
  b.set(id, "deferred");
  invalid(
    () => b.propose({ title: "Pitch" }, id),
    "PS-R1 is deferred. Only an accepted requirement takes a proposed change.",
  );
  expect(refusal(() => b.propose({ title: "Pitch" }, crypto.randomUUID()))).toEqual({
    conflict: "unknown",
  });
  // The owner writes instead, and says so by writing.
  expect(refusal(() => b.propose({ title: "Mine" }, undefined, owner))).toMatchObject({
    reason: "forbidden",
  });
  expect(() => b.propose({ statement: "No title" })).toThrow();
});

test("criterion numbers are never used twice (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune", { criteria: texts("One", "Two", "Three") });
  const numbers = () => b.record(id).criteria.map((c) => c.n);
  expect(numbers()).toEqual([1, 2, 3]);
  b.change(id, { criteria: [{ n: 1 }, { n: 3, text: "Third" }] });
  b.change(id, { criteria: [{ n: 1 }, { text: "Four" }, { n: 3 }] });
  expect(b.record(id).criteria).toEqual([
    { n: 1, text: "One" },
    { n: 4, text: "Four" },
    { n: 3, text: "Third" },
  ]);
  // One a proposal used and the owner turned down stays used, and one taken out can't come back.
  b.propose({ criteria: [{ n: 1 }, { text: "Five" }] }, id);
  b.settle(id, "keep");
  b.change(id, { criteria: [{ n: 1 }, { text: "Six" }] });
  expect(numbers()).toEqual([1, 6]);
  for (const n of [2, 5, 7])
    expect(refusal(() => b.change(id, { criteria: [{ n, text: "Back" }] }))).toMatchObject({
      reason: "invalid",
    });
  // The same number twice, and a criterion that says nothing.
  for (const criteria of [[{ n: 1 }, { n: 1 }], [{}], texts("")])
    expect(() => b.change(id, { criteria })).toThrow();
});

test("no new ID names a requirement, and no requirement takes one in use (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune");
  const work = b.act(issue("Trim the oscillator"));
  const doc = b.act({
    type: "document",
    fields: { kind: "Design", title: "Case", body: "Oak", source: 1 },
  });
  const ask = {
    type: "ask",
    id: work,
    kind: "decide",
    decide: { question: "Which?", fallback: "A" },
  };
  const request = b.act(ask as WorkInput, asBuilder);
  const replayed = { conflict: "replayed" };
  for (const used of [id, work, doc, request]) {
    expect(
      refusal(() => b.act({ type: "requirement", fields: { title: "Mine" } }, owner, used)),
    ).toEqual(replayed);
    expect(
      refusal(() =>
        b.act({ type: "propose", fields: { title: "Mine" }, why: "So" }, asBuilder, used),
      ),
    ).toEqual(replayed);
  }
  // The other way round: an item, a note, a request, and what a write composes.
  expect(refusal(() => b.act(issue("Mine"), asBuilder, id))).toEqual(replayed);
  expect(refusal(() => b.act(ask as WorkInput, asBuilder, id))).toEqual(replayed);
  expect(
    refusal(() =>
      b.act(
        { type: "document", fields: { kind: "Design", title: "Mine", body: "x", source: 1 } },
        asBuilder,
        id,
      ),
    ),
  ).toEqual(replayed);
  const answer = {
    type: "answer",
    id: work,
    request,
    outcome: "answered",
    note: "A",
    decision: { id },
  };
  expect(refusal(() => b.act(answer as WorkInput))).toEqual(replayed);
  const check = b.deliver(work);
  const fail = { type: "return", id: work, note: "No", request: check, bug: { id, title: "Bug" } };
  expect(refusal(() => b.act(fail as WorkInput))).toEqual(replayed);
  const pass = { type: "close", id: work, request: check, followUps: [{ id, title: "More" }] };
  expect(refusal(() => b.act(pass as WorkInput))).toEqual(replayed);
  expect(b.record(id).title).toBe("Stay in tune");
});

test("a requirement belongs to a top-level epic and comes from what is here (B62)", () => {
  const b = bench();
  const epic = b.act({ type: "create", fields: { kind: "Epic", title: "Sound" } });
  const inner = b.act({
    type: "create",
    fields: { kind: "Epic", title: "Oscillator", parent: epic },
  });
  const work = b.act(issue("Trim the oscillator"));
  const doc = b.act({
    type: "document",
    fields: { kind: "Requirement", title: "Tuning", body: "x", source: 1 },
  });
  const wrong = { reason: "invalid", why: "A capability is a top-level epic in this project." };
  const idea = b.act(
    { type: "create", fields: { kind: "Epic", title: "Smell" }, suggest: true },
    asBuilder,
  );
  for (const capability of [inner, work, doc, idea, crypto.randomUUID()]) {
    expect(refusal(() => b.need("Mine", { capability }))).toEqual(wrong);
    expect(refusal(() => b.propose({ title: "Mine", capability }))).toEqual(wrong);
  }
  const id = b.need("Stay in tune", { capability: epic });
  // An epic moved since stays where the requirement put it, and stops no later change.
  b.move(epic, { parent: b.act({ type: "create", fields: { kind: "Epic", title: "All" } }) });
  b.change(id, { title: "Hold its pitch", capability: epic });
  b.change(id, { capability: null });
  expect(b.record(id).capability).toBeNull();
  // Where it came from is said once, by the owner, and stays.
  const made = (from: object) =>
    b.act({ type: "requirement", fields: { title: "Mine" }, from } as WorkInput);
  const note = made({ type: "document", id: doc });
  b.change(note, { title: "Tuning" });
  expect(b.record(note).from).toEqual({ type: "document", id: doc });
  expect(b.record(made({ type: "item", id: work })).from).toEqual({ type: "item", id: work });
  for (const from of [
    { type: "document", id: work },
    { type: "item", id: doc },
    { type: "item", id: crypto.randomUUID() },
  ])
    expect(refusal(() => made(from))).toMatchObject({ reason: "invalid" });
  const from = { type: "document", id: doc };
  expect(() => b.change(id, { title: "Mine" }, { from })).toThrow();
  expect(() => b.propose({ title: "Mine", from })).toThrow();
});

test("a project, an agent, a requirement and an item each have their limits (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune");
  // Twenty from one agent, a change to a requirement among them.
  b.propose({ title: "Hold its pitch" }, id);
  for (let i = 1; i < requirementLimits.proposalsPerAgent; i++) b.propose({ title: `Idea ${i}` });
  const yours = "You already have 20 proposals waiting for the owner here.";
  expect(refusal(() => b.propose({ title: "One more" }))).toEqual({
    reason: "limited",
    why: yours,
  });
  // Fifty in all.
  const agents = [asCoordinator, { client: "d/one", agent: "Third" }];
  for (let i = requirementLimits.proposalsPerAgent; i < requirementLimits.proposals; i++)
    b.propose({ title: `Idea ${i}` }, undefined, agents[i % 2]);
  const all = "50 proposals already wait for the owner here.";
  expect(refusal(() => b.propose({ title: "One more" }, undefined, asCoordinator))).toEqual({
    reason: "limited",
    why: all,
  });
  // The owner is never held up by them, and each answer makes room.
  b.need("Quiet when idle");
  b.settle(id, "keep");
  b.propose({ title: "One more" });
  // Sixteen links from one item.
  const work = b.act(issue("Trim the oscillator"));
  const ids = Array.from({ length: requirementLimits.cites }, (_, i) => b.need(`Need ${i}`));
  b.cite(work, ids);
  expect(refusal(() => b.cite(work, [id]))).toEqual({
    reason: "limited",
    why: "An item can be linked to at most 16 requirements.",
  });
  b.act({ type: "cite", id: work, add: [id], remove: ids.slice(0, 1) });
  expect(b.item(work).cites).toHaveLength(16);
  expect(() => b.cite(work, [...ids, id])).toThrow();
});

test("a project holds 500 requirements, not counting dropped ones (B62)", () => {
  const b = bench();
  const ids = [b.need("First")];
  // The rest in one go, as stored: writing 500 one by one is slow and proves no more.
  const [entry] = b.state.p.history.slice(-1);
  if (entry?.work?.type !== "requirement") throw Error("fixture");
  const { work } = entry;
  const history = [...b.state.p.history];
  while (ids.length < requirementLimits.perProject) {
    const id = crypto.randomUUID();
    const revision = history.length + 1;
    ids.push(id);
    history.push({
      ...entry,
      revision,
      work: { ...work, requirement: { ...work.requirement, id, revision } },
    });
  }
  b.state.p = project.parse({ ...b.state.p, revision: history.length, history });
  const full = {
    reason: "limited",
    why: "This project already holds 500 requirements. Drop some first.",
  };
  expect(refusal(() => b.need("One more"))).toEqual(full);
  expect(refusal(() => b.propose({ title: "One more" }))).toEqual(full);
  b.set(ids[0] as string, "dropped");
  b.need("One more");
  expect(refusal(() => b.set(ids[0] as string, "accepted"))).toEqual(full);
  // Changing what is there is still possible.
  b.change(ids[1] as string, { title: "Second" });
});

test("requirement text is plain, bounded and hides nothing (B62)", () => {
  const b = bench();
  const id = b.need("  Stay in tune  ", { statement: "One\r\nTwo\tthree\n" });
  expect(b.record(id)).toMatchObject({ title: "Stay in tune", statement: "One\r\nTwo\tthree" });
  const refused = (write: () => unknown) => expect(write).toThrow();
  for (const bad of ["a\u0000b", "a\rb", "a\u202eb", "a\u200bb", "a\ufeffb", "a\u{e0041}b"]) {
    refused(() => b.need(bad));
    refused(() => b.need("Fine", { statement: bad }));
    refused(() => b.need("Fine", { criteria: texts(bad) }));
    refused(() => b.change(id, { title: "Fine" }, { note: bad }));
    refused(() => b.propose({ title: bad }));
    refused(() => b.propose({ statement: bad }, id));
    refused(() => b.propose({ criteria: texts(bad) }, id));
    refused(() => b.act({ type: "propose", fields: { title: "Fine" }, why: bad }, asBuilder));
  }
  // The stored record keeps the same rule, whoever wrote it.
  const stored = (more: object) => requirement.safeParse({ ...b.record(id), ...more }).success;
  expect(stored({ criteria: [{ n: 1, text: "Fine" }] })).toBe(true);
  expect(stored({ criteria: [{ n: 1, text: "a\u202eb" }] })).toBe(false);
  expect(stored({ statement: "a\u202eb" })).toBe(false);
  expect(stored({ criteria: [1, 1].map((n) => ({ n, text: "Twice" })) })).toBe(false);
  refused(() => b.need("Two\nlines"));
  refused(() => b.need(" "));
  const x = (n: number) => "x".repeat(n);
  const many = (n: number, text = "x") => Array.from({ length: n }, () => ({ text }));
  b.need(x(160), { statement: x(4000), criteria: many(20, x(1000)) });
  refused(() => b.need(x(161)));
  refused(() => b.need("Fine", { statement: x(4001) }));
  refused(() => b.need("Fine", { criteria: many(21) }));
  refused(() => b.need("Fine", { criteria: many(1, x(1001)) }));
});

test("a long proposal is refused, and one that leaves long text alone isn't (B62)", () => {
  const b = bench();
  const { criteria, criterion, statement } = proposalLimits;
  const x = (n: number) => "x".repeat(n);
  const many = (n: number, text: string) => Array.from({ length: n }, () => ({ text }));
  b.propose({ title: "Fits", statement: x(statement), criteria: many(criteria, x(criterion)) });
  for (const more of [
    { statement: x(statement + 1) },
    { criteria: many(1, x(criterion + 1)) },
    { criteria: many(criteria + 1, "x") },
  ])
    expect(() => b.propose({ title: "Too long", ...more })).toThrow();
  // The owner's own text may be longer, and a change to a part of it names the rest by number.
  const id = b.need("Stay in tune", { criteria: many(12, x(900)) });
  const rest = Array.from({ length: 11 }, (_, i) => ({ n: i + 2 }));
  b.propose({ criteria: [{ n: 1, text: "Within 3 cents" }, ...rest] }, id);
  b.settle(id, "accept");
  expect(b.record(id).criteria).toEqual([
    { n: 1, text: "Within 3 cents" },
    ...rest.map(({ n }) => ({ n, text: x(900) })),
  ]);
});

test("a lost reply and a retry write once, and nobody takes up another's write (B62)", async () => {
  const c = await catalog();
  try {
    const requestId = crypto.randomUUID();
    const action: WorkInput = { type: "requirement", fields: { title: "Stay in tune" } };
    const at = c.get().revision;
    const first = c.send(action, owner, requestId, at);
    // Sent again at the revision it was sent at, and at a later one.
    c.act(issue("Trim the oscillator"));
    for (const revision of [at, c.get().revision])
      expect(c.send(action, owner, requestId, revision)).toEqual(first);
    expect(requirements(c.get()).size).toBe(1);
    // The owner's command under the owner's request ID is not an agent's to send.
    const before = c.get();
    for (const as of [asBuilder, { client: "desktop-owner/one", agent: "Builder" }])
      expect(
        refusal(() =>
          c.send({ ...action, state: undefined }, { ...as, client: "g/one" }, requestId),
        ),
      ).toEqual({
        conflict: "replayed",
      });
    // An agent's refused write leaves nothing a retry could find.
    const refused = crypto.randomUUID();
    const drop: WorkInput = { type: "requirement", id: requestId, state: "dropped" };
    for (let i = 0; i < 2; i++)
      expect(refusal(() => c.send(drop, asBuilder, refused))).toMatchObject({
        reason: "forbidden",
      });
    expect(c.get()).toEqual(before);
    // An agent's own proposal is written once too, and settled once.
    const proposal = crypto.randomUUID();
    const propose: WorkInput = { type: "propose", fields: { title: "Quiet" }, why: "Hiss" };
    const made = c.send(propose, asBuilder, proposal);
    expect(c.send(propose, { ...asBuilder, client: "g/two" }, proposal)).toEqual(made);
    const settle: WorkInput = {
      type: "settle",
      id: proposal,
      proposal: made.revision,
      outcome: "accept",
    };
    const settled = crypto.randomUUID();
    const done = c.send(settle, owner, settled);
    expect(c.send(settle, owner, settled)).toEqual(done);
    expect(requirements(c.get()).get(proposal)?.status).toBe("accepted");
  } finally {
    c.store.close();
  }
});

/* What reads the history */

test("a link changes nobody's turn, and history names requirement entries (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune", { ref: "H33" });
  const work = b.act(issue("Trim the oscillator"));
  b.act({ type: "claim", id: work, worker: builder }, asBuilder);
  b.act(
    { type: "handoff", id: work, worker: { kind: "Human", name: "Alex" }, note: "Please solder" },
    asBuilder,
  );
  const rows = () =>
    ownerRows([b.state.p], now).map(({ kind, requester, line }) => ({ kind, requester, line }));
  const before = rows();
  expect(before).toMatchObject([{ kind: "handoff", requester: "Builder" }]);
  const since = b.state.p.revision;
  b.cite(work, [id], asCoordinator);
  expect(rows()).toEqual(before);
  b.propose({ title: "Hold its pitch" }, id);
  b.settle(id, "keep", { note: "No" });
  b.set(id, "deferred");
  const idea = b.propose({ title: "Quiet when idle" });
  // An agent sees from these lines whether what it is building has changed.
  expect(historySince(b.state.p, since).history).toMatchObject([
    { type: "cite", key: "PS-1", by: "Coordinator (agent, one)" },
    {
      type: "requirement",
      act: "propose",
      id,
      key: "H33",
      title: "Stay in tune",
      note: "It came up",
    },
    { type: "requirement", act: "settle", id, state: "accepted", note: "No" },
    { type: "requirement", act: "write", id, state: "deferred" },
    { type: "requirement", act: "propose", id: idea, key: "PS-R2", state: "proposed" },
  ]);
  expect(b.state.p.history.slice(-6).map(summary)).toEqual([
    "handoff · Trim the oscillator",
    "Requirement links · Trim the oscillator",
    "Requirement change proposed · Stay in tune",
    "Requirement proposal settled · Stay in tune",
    "Requirement written, deferred · Stay in tune",
    "Requirement proposed · Quiet when idle",
  ]);
});
