import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { agentName, Sessions, workFailure } from "../apps/desktop/agents";
import { type Project, project, snapshot } from "../packages/contracts";
import { planningCommand } from "../packages/contracts/planning";
import {
  ownId,
  proposalLimits,
  requirement,
  requirementEvent,
  requirementLimits,
} from "../packages/contracts/requirements";
import { teamCommand } from "../packages/contracts/team";
import { type WorkInput, workCommand, workEvent } from "../packages/contracts/work";
import { applyChange, details } from "../packages/core";
import { workSaid } from "../packages/core/activity";
import { ownerRows } from "../packages/core/attention";
import { dispatch, historySince } from "../packages/core/clients";
import { itemKeys, parseKey } from "../packages/core/keys";
import { preview } from "../packages/core/planning";
import {
  findRequirement,
  finishedBy,
  finishes,
  hubKey,
  requirementKey,
  requirements,
  withChange,
} from "../packages/core/requirements";
import { isAgentTask } from "../packages/core/tiers";
import { triageWords } from "../packages/core/triage";
import { workspace } from "../packages/core/work";
import { callOwner } from "../packages/platform/channel";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import {
  type As,
  asBuilder,
  asCoordinator,
  bench,
  builder,
  catalog,
  fixture,
  issue,
  now,
  owner,
  refusal,
  temp,
  texts,
} from "./fixtures/requirements";

/* Synthetic projects, in memory or in temporary catalogs only (B62). */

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

test("a v23 catalog opens at the current schema with nothing converted, notes marked Requirement included (B62)", async () => {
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
      expect(after.prepare("PRAGMA user_version").get()?.user_version).toBe(36);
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

test("a backup with requirements restores and inspects clean (B62)", async () => {
  const dir = temp();
  const path = join(dir, "catalog.sqlite");
  const c = await catalog(path);
  const ids = fill(c);
  const original = c.get();
  c.store.close();
  try {
    const saved = await saveBackup(path);
    const manifest = readFileSync(join(saved, "manifest.json"));
    expect(JSON.parse(manifest.toString())).toMatchObject({ schema: 36 });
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
  for (const id of ["H33", "3.2.1", "R3a", "PSR3", "R", "a", "ABCDEFGHIJKLMNOP"])
    expect(ownId.safeParse(id).success).toBe(true);
  for (const id of [
    "PS-3",
    "PS-R3",
    "H 33",
    // Beside PS-R3 it would read as the same requirement.
    "R3",
    "r12",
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
        { client: "g/build", projectId: c.id, write: true, name: "Builder" },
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
    b.propose({ title: same ? "Keeps its pitch" : "Holds a pitch" }, id);
    expect(b.view(id)).toMatchObject({ status: "verified", wording });
    b.settle(id, "accept", same ? { same } : {});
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
});

test("a user requirement whose work is all done and that nobody checked says so (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune", { criteria: texts("Within 3 cents") });
  const unchecked = (one = id) => b.view(one).unchecked;
  expect(unchecked()).toBeUndefined();
  const work = b.act(issue("Trim the oscillator", {}, { cites: [id] }));
  b.deliver(work);
  // In Review it still waits for a check of its own.
  expect(unchecked()).toBeUndefined();
  b.act({ type: "close", id: work });
  expect(b.view(id)).toMatchObject({ status: "delivered", unchecked: true });
  // A check says something else, whichever way it went, until the text changes.
  b.check(id);
  expect(unchecked()).toBeUndefined();
  b.change(id, { title: "Hold its pitch" });
  expect(unchecked()).toBe(true);
  b.check(id, "fail");
  expect(b.view(id)).toMatchObject({
    status: "delivered",
    failed: { revision: b.state.p.revision, at: now.toISOString(), unmet: [1] },
  });
  expect(unchecked()).toBeUndefined();
  // Only wording: still the check you made. A real change: nobody has looked at that.
  b.change(id, { title: "Holds its pitch" }, { same: true });
  expect(b.view(id).failed?.unmet).toEqual([1]);
  b.change(id, { title: "Keep its pitch" });
  expect(b.view(id).failed).toBeUndefined();
  expect(unchecked()).toBe(true);
  // A technical one asks nothing of the owner.
  b.change(id, { for: "technical" });
  expect(b.view(id)).toMatchObject({ status: "delivered" });
  expect(unchecked()).toBeUndefined();
});

test("work finished while a requirement was proposed or deferred shows when the owner takes it up (B62)", () => {
  const b = bench();
  const idea = b.propose({ title: "Quiet when idle" });
  const early = b.act(issue("Sleep mode", {}, { cites: [idea] }), asBuilder);
  b.deliver(early);
  // Nobody has asked for it yet, so a coordinator closes the work by the ordinary rules.
  b.act({ type: "close", id: early }, asCoordinator);
  expect(b.view(idea)).toMatchObject({ status: "proposed", unchecked: true });
  b.settle(idea, "accept");
  expect(b.view(idea)).toMatchObject({ status: "delivered", unchecked: true });
  const later = b.need("Stay in tune");
  const work = b.act(issue("Trim the oscillator", {}, { cites: [later] }));
  b.set(later, "deferred");
  b.deliver(work);
  b.act({ type: "close", id: work }, asCoordinator);
  b.set(later, "accepted");
  expect(b.view(later)).toMatchObject({ status: "delivered", unchecked: true });
  expect(b.view(later).checked).toBeUndefined();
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
  // Work with no link finishes nothing, and neither does work already done, the last included.
  expect(last(b.act(issue("Label the box")))).toEqual([]);
  b.move(second, { stage: "Done" });
  expect([last(first), last(second)]).toEqual([[], []]);
  b.move(second, { stage: "Doing" });
  // Nothing to finish while it is put aside. Once it is verified, new work can still be the last.
  b.set(user, "deferred");
  expect(last(second)).toEqual([["One build", "technical"]]);
  b.set(user, "accepted");
  b.move(second, { stage: "Done" });
  b.check(user);
  const bug = b.act(issue("Drifts when cold", {}, { cites: [user] }));
  expect([b.status(user), last(bug)]).toEqual(["verified", [["Stay in tune", "user"]]]);
  b.move(first, { stage: "Doing" });
  expect(last(bug)).toEqual([]);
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
  const finding = b.act(
    issue("Drifts when cold", {}, { suggest: true, cites: [id] }),
    asCoordinator,
  );
  expect([b.view(id).byAgent, last(piece)]).toEqual([[more, finding], true]);
  b.act({ type: "accept", id: finding });
  expect([b.view(id).byAgent, last(piece)]).toEqual([[more], false]);
});

test("work an agent reopens never hides the last piece either (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune");
  const last = (work: string) => finishes(b.state.p, work).length > 0;
  const [piece, done] = [
    b.act(issue("Trim the oscillator", {}, { cites: [id] })),
    b.act(issue("Warm-up test", { stage: "Done" }, { cites: [id] })),
  ];
  expect(last(piece)).toBe(true);
  b.move(done, { stage: "To do" }, asCoordinator);
  expect(b.view(id)).toMatchObject({ work: [piece, done], byAgent: [done] });
  expect(last(piece)).toBe(true);
  // The owner's own doing the same does stand in the way.
  b.move(done, { stage: "Done" });
  b.move(done, { stage: "Doing" });
  expect([b.view(id).byAgent, last(piece)]).toEqual([[], false]);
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
      verify: "Only the owner says whether a requirement is met.",
      level: "Only the owner sets how much they check.",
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
      [{ type: "settle", id, proposal, outcome: "accept", read: proposal }, why.settle],
      [{ type: "settle", id, proposal, outcome: "keep" }, why.settle],
      [{ type: "settle", id: mine, proposal: 3, outcome: "accept", read: 3 }, why.settle],
      [{ type: "settle", id: mine, proposal: 3, outcome: "drop" }, why.settle],
      ...[{ met: true }, { met: false, unmet: [1] }].map((said): [object, string] => [
        { type: "verify", requests: [], requirements: [{ id, wording: 2, ...said }], note: "So" },
        why.verify,
      ]),
      [{ type: "cite", id: work, remove: [id] }, why.unlink],
      [{ type: "cite", id: work, add: [mine], remove: [id] }, why.unlink],
      // Nor a review level, for the project or an area, nor away again (B63).
      [{ type: "level", level: "delegated" }, why.level],
      [{ type: "level", level: null }, why.level],
      [{ type: "level", level: "hands-on", capability: work }, why.level],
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
    // An edit carries neither a link nor an ID.
    for (const action of [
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
    await c.store.plan(
      {
        requestId: ideaId,
        expected: 0,
        action: {
          type: "idea",
          title: "Garden",
          category: "Design",
          prompt: "",
          text: "A planter",
        },
      },
      undefined,
    );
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
      await expect(c.store.plan(promote(more), undefined)).rejects.toThrow();
    }
    const { projectId } = await c.store.plan(promote({}), undefined);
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
  expect(b.item(work)).toMatchObject({ cites: [id], stage: "Doing", lease: { client: "g/build" } });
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
  // Ones it could take, so nothing but the shape of the write is wrong.
  const [one, two] = [b.need("One more"), b.need("Another")];
  const cites = (cite: object) =>
    workCommand.safeParse({
      projectId: b.state.p.id,
      requestId: crypto.randomUUID(),
      expectedRevision: b.state.p.revision,
      action: { type: "cite", id: work, ...cite },
    }).success;
  expect(cites({ add: [one, two], remove: [id] })).toBe(true);
  for (const cite of [{}, { add: [] }, { add: [one, one] }, { add: [one], remove: [one] }])
    expect(cites(cite)).toBe(false);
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
  // A finding nobody has accepted counts for nothing yet, and its agent may take it back.
  const finding = b.act(issue("Hiss", {}, { suggest: true, cites: [id] }), asBuilder);
  b.act({ type: "triage", id: finding, outcome: "drop", note: "It was the desk" }, asBuilder);
  expect(b.item(finding).suggestion).toBe("dismissed");
  // The owner may put linked work away, and so may an agent put away work with no link.
  b.act({ type: "dismiss", id: open });
  b.act({ type: "dismiss", id: b.act(issue("Label the box")) }, asCoordinator);
});

test("an agent can't take work into a requirement, finished or not (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune");
  const third: As = { client: "d/one", agent: "Third" };
  const linked = {
    reason: "forbidden",
    why: "This work is linked to a requirement, so only the owner can take it in.",
  };
  // What waits in triage has words of its own, linked or not (B64).
  const waits = { reason: "forbidden", why: triageWords.instead };
  // A finding nobody has accepted, and a piece the owner put away: neither counts, so neither
  // is the last piece while agents deliver and close it.
  const finding = b.act(issue("Hiss", {}, { suggest: true, cites: [id] }), asBuilder);
  const away = b.act(issue("Trim the oscillator", {}, { cites: [id] }));
  b.act({ type: "dismiss", id: away });
  for (const [work, taken] of [
    [finding, waits],
    [away, linked],
  ] as const) {
    const accept = () => b.act({ type: "accept", id: work }, asCoordinator);
    expect(refusal(accept)).toEqual(taken);
    // Before B64 an agent could begin on either, and what it began it can still finish.
    b.early(work, () => b.deliver(work, third));
    b.act({ type: "close", id: work }, asCoordinator);
    expect(refusal(accept)).toEqual(taken);
    expect(b.view(id)).toMatchObject({ status: "accepted", work: [] });
    expect(b.view(id).unchecked).toBeUndefined();
  }
  // The owner may, and Hub says that nobody has checked the whole.
  b.act({ type: "accept", id: finding });
  expect(b.view(id)).toMatchObject({ status: "delivered", work: [finding], unchecked: true });
  // Without a link it finishes nothing.
  const plain = b.act(issue("Label the box"));
  b.act({ type: "dismiss", id: plain }, asCoordinator);
  b.deliver(plain, third);
  b.act({ type: "close", id: plain }, asCoordinator);
  b.act({ type: "accept", id: plain }, asCoordinator);
});

test("what an agent's write would finish is judged by its outcome too (B62)", () => {
  const b = bench();
  const [user, technical] = [b.need("Stay in tune"), b.need("One build", { for: "technical" })];
  const names = (write: () => unknown) => {
    const before = b.state.p;
    write();
    return finishedBy(before, b.state.p).map((v) => v.record.title);
  };
  const [first, second] = [
    b.act(issue("Trim the oscillator", {}, { cites: [user, technical] })),
    b.act(issue("Warm-up test", {}, { cites: [user] })),
  ];
  // From some work open to none, whichever write did it. The owner's own writes show the outcome.
  expect(names(() => b.move(first, { stage: "Done" }))).toEqual([]);
  expect(names(() => b.move(second, { stage: "Done" }))).toEqual(["Stay in tune"]);
  expect(names(() => b.move(second, { title: "Warm-up run" }))).toEqual([]);
  b.move(second, { stage: "Doing" });
  expect(names(() => b.act({ type: "cite", id: second, remove: [user] }))).toEqual([
    "Stay in tune",
  ]);
  // From no work that counts to work that is done.
  b.act({ type: "cite", id: first, remove: [user] });
  expect(names(() => b.cite(first, [user]))).toEqual(["Stay in tune"]);
  // Work put away can finish it as well, and so can new work once the owner has checked the
  // whole. Not one nobody has accepted.
  b.cite(second, [user]);
  b.move(second, { stage: "To do" });
  expect(names(() => b.act({ type: "dismiss", id: second }))).toEqual(["Stay in tune"]);
  b.verify([user]);
  const bug = b.act(issue("Drifts when cold", {}, { cites: [user] }));
  expect(names(() => b.move(bug, { stage: "Done" }))).toEqual(["Stay in tune"]);
  expect(b.status(user)).toBe("verified");
  const idea = b.propose({ title: "Quiet when idle" });
  const early = b.act(issue("Sleep mode", {}, { cites: [idea] }));
  expect(names(() => b.move(early, { stage: "Done" }))).toEqual([]);
});

test("an agent can't put a linked step of its own back in front of the last piece (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune");
  const piece = b.act(issue("Trim the oscillator", {}, { cites: [id] }));
  const epic = b.act({ type: "create", fields: { kind: "Epic", title: "Sound" } });
  const under = b.act(issue("Oscillator"));
  const step = (title: string) =>
    b.act({ type: "create", fields: { kind: "Subtask", title, parent: epic } }, asBuilder);
  const [linked, plain] = [step("Log readings"), step("Sweep up")];
  // The owner links one, then makes both the agent's own tasks, which don't count.
  b.cite(linked, [id]);
  for (const one of [linked, plain]) b.move(one, { parent: under });
  const last = () => finishes(b.state.p, piece).length;
  expect([b.view(id).others, last()]).toEqual([[linked], 1]);
  expect(refusal(() => b.move(linked, { parent: epic }, asCoordinator))).toEqual({
    reason: "forbidden",
    why: "This task is linked to a requirement, so only the owner can move it among their work.",
  });
  expect(last()).toBe(1);
  // One with no link moves as before, and the owner moves either.
  b.move(plain, { parent: epic }, asCoordinator);
  b.move(linked, { parent: epic });
  expect([b.view(id).work, last()]).toEqual([[piece, linked], 0]);
});

test("an agent can't bring a linked task of its own back by putting it away first (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune");
  const piece = b.act(issue("Trim the oscillator", {}, { cites: [id] }));
  const epic = b.act({ type: "create", fields: { kind: "Epic", title: "Sound" } });
  const fields = { kind: "Subtask", title: "Log readings", parent: epic } as const;
  const task = b.act({ type: "create", fields, cites: [id] }, asBuilder);
  b.move(task, { parent: b.act(issue("Oscillator")) });
  expect(isAgentTask(b.state.p, task)).toBe(true);
  const request = b.deliver(piece);
  // Dismissed it is a task no longer, and restored it would be the owner's open work.
  for (const as of [asBuilder, asCoordinator])
    expect(refusal(() => b.act({ type: "dismiss", id: task }, as))).toEqual({
      reason: "forbidden",
      why: "This work is linked to a requirement, so only the owner can dismiss it.",
    });
  b.act({ type: "dismiss", id: task });
  for (const as of [asBuilder, asCoordinator])
    expect(refusal(() => b.act({ type: "accept", id: task }, as))).toEqual({
      reason: "forbidden",
      why: "This work is linked to a requirement, so only the owner can take it in.",
    });
  // Dismissing it again is no more than a mistake.
  expect(refusal(() => b.act({ type: "dismiss", id: task }, asBuilder)).reason).toBe("invalid");
  expect(b.view(id)).toMatchObject({ work: [piece], others: [task] });
  // So nothing the agent did keeps the owner from checking the whole.
  b.verify([id], [request]);
  expect(b.status(id)).toBe("verified");
  // The owner may do both.
  b.act({ type: "accept", id: task });
  expect(b.view(id)).toMatchObject({ status: "verified", work: [piece, task] });
});

test("work that didn't count when it left Done leaves Verified alone (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune");
  const epic = b.act({ type: "create", fields: { kind: "Epic", title: "Sound" } });
  const under = b.act(issue("Oscillator"));
  b.act(issue("Trim the oscillator", { stage: "Done" }, { cites: [id] }));
  const step = (title: string) =>
    b.act(
      { type: "create", fields: { kind: "Subtask", title, parent: epic }, cites: [id] },
      asBuilder,
    );
  // An agent's task, and a finding nobody has accepted, both closed by the agents themselves.
  const [task, counted] = [step("Log readings"), step("Warm-up test")];
  b.move(task, { parent: under });
  b.deliver(task);
  const finding = b.act(issue("Hiss", {}, { suggest: true, cites: [id] }), asBuilder);
  const worker = { kind: "Agent", name: "Builder" } as const;
  b.early(finding, () => b.act({ type: "claim", id: finding, worker }, asBuilder));
  b.act({ type: "review", id: finding, note: "Ready", release: true }, asBuilder);
  b.act({ type: "close", id: finding }, asCoordinator);
  b.move(counted, { stage: "Done" });
  expect([task, finding].map((one) => b.item(one).stage)).toEqual(["Done", "Done"]);
  b.verify([id]);
  b.move(task, { stage: "Doing" }, asCoordinator);
  b.early(finding, () => b.move(finding, { stage: "Doing" }, asCoordinator));
  expect(b.view(id)).toMatchObject({ status: "verified", reopened: [], others: [task, finding] });
  // Taken in while it is open, the finding is new work beside the check.
  b.move(finding, { stage: "To do" });
  b.act({ type: "accept", id: finding });
  expect(b.view(id)).toMatchObject({ status: "verified", reopened: [] });
  // What counted when it left Done takes it away, though the same write hides it.
  b.move(counted, { stage: "Doing", parent: under });
  expect(isAgentTask(b.state.p, counted)).toBe(true);
  expect(b.view(id)).toMatchObject({ status: "inWork", reopened: [counted] });
});

test("work the owner checked takes Verified away when it's reopened, also once it's an agent's task (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune");
  const epic = b.act({ type: "create", fields: { kind: "Epic", title: "Sound" } });
  const under = b.act(issue("Oscillator"));
  const fields = { kind: "Subtask", title: "Warm-up test", parent: epic } as const;
  const task = b.act({ type: "create", fields, cites: [id] }, asBuilder);
  b.move(task, { stage: "Done" });
  b.verify([id]);
  // The owner tidies it away under an issue, which makes it an agent's task.
  b.move(task, { parent: under });
  expect(b.view(id)).toMatchObject({ status: "verified", work: [], others: [task] });
  b.move(task, { stage: "Doing" }, asCoordinator);
  expect(b.view(id)).toMatchObject({ reopened: [task] });
  expect(b.status(id)).not.toBe("verified");
  // Checked again, it is no part of that check.
  b.verify([id]);
  b.deliver(task);
  b.move(task, { stage: "Doing" }, asCoordinator);
  expect(b.view(id)).toMatchObject({ status: "verified", reopened: [] });
});

test("the owner adds a link an agent made, which makes it the owner's (B62)", () => {
  const b = bench();
  const [id, other, third] = [b.need("Stay in tune"), b.need("Quiet"), b.need("Bright")];
  const piece = b.act(issue("Trim the oscillator", {}, { cites: [id] }));
  const last = () => finishes(b.state.p, piece).length > 0;
  const late = b.act(issue("Log the drift", {}, { cites: [id, other] }), asCoordinator);
  expect([b.view(id).byAgent, last()]).toEqual([[late], true]);
  // Not the agent's own word on it, and nothing for an agent to confirm.
  expect(refusal(() => b.cite(late, [id], asBuilder)).reason).toBe("invalid");
  const revision = b.state.p.revision;
  b.cite(late, [id]);
  expect(b.state.p.revision).toBe(revision + 1);
  expect(b.state.p.history.at(-1)?.work).toMatchObject({ type: "cite", confirms: [id] });
  expect(b.item(late).cites).toEqual([id, other]);
  expect([b.view(id).byAgent, last()]).toEqual([[], false]);
  // Only the one named. Once it is the owner's there is nothing left to add.
  expect(b.view(other).byAgent).toEqual([late]);
  expect(refusal(() => b.cite(late, [id]))).toEqual({
    reason: "invalid",
    why: "That changes nothing about its links.",
  });
  // One that is new comes along in the same write, and one taken off too.
  b.cite(late, [other, third]);
  expect(b.item(late).cites).toEqual([id, other, third]);
  expect(b.view(other).byAgent).toEqual([]);
  b.cite(late, [b.need("Loud")], asCoordinator);
  // Work an agent took out of Done is the agent's doing too, until the owner says otherwise.
  // That leaves the reopening as it is.
  b.move(late, { stage: "Done" });
  b.move(piece, { stage: "Done" });
  b.verify([id]);
  b.move(late, { stage: "Doing" }, asCoordinator);
  expect(b.view(id)).toMatchObject({ byAgent: [late], reopened: [late], status: "inWork" });
  b.cite(late, [id]);
  expect(b.view(id)).toMatchObject({ byAgent: [], reopened: [late], status: "inWork" });
  // An entry says so only of links, and only what the item has.
  const entry = b.state.p.history.at(-1)?.work;
  expect(workEvent.safeParse(entry).success).toBe(true);
  expect(workEvent.safeParse({ ...entry, type: "comment" }).success).toBe(false);
  expect(workEvent.safeParse({ ...entry, confirms: [piece] }).success).toBe(false);
});

test("a failed check stands until its work is done again, and names only criteria that are there (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune", { criteria: texts("Within 3 cents", "All day", "When cold") });
  const [first, second] = [
    b.act(issue("Trim the oscillator", {}, { cites: [id] })),
    b.act(issue("Warm-up test", {}, { cites: [id] })),
  ];
  const checks = [b.deliver(first), b.deliver(second)];
  b.verify([{ id, met: false, unmet: [2, 3] }], checks, { note: "It drifts", back: checks });
  const failed = { revision: b.state.p.revision, at: now.toISOString() };
  expect(b.view(id).failed).toEqual({ ...failed, unmet: [2, 3] });
  // The owner takes one out and calls that wording, so the check stands, for what is left of it.
  b.change(id, { criteria: [{ n: 1 }, { n: 3 }] }, { same: true });
  expect(b.view(id).failed).toEqual({ ...failed, unmet: [3] });
  // One piece passed on its own isn't all of them.
  b.act({ type: "close", id: first, request: b.deliver(first) });
  expect(b.view(id)).toMatchObject({ status: "inWork", failed: { unmet: [3] } });
  expect(b.view(id).unchecked).toBeUndefined();
  // With the last, the work it sent back is finished and nobody has looked at the whole since.
  b.act({ type: "close", id: second, request: b.deliver(second) });
  expect(b.view(id)).toMatchObject({ status: "delivered", unchecked: true });
  expect(b.view(id)).not.toHaveProperty("failed");
  // A failure that sends nothing back is still the last word.
  b.verify([{ id, met: false, unmet: [1] }], [], { note: "Not in the hall" });
  expect(b.view(id)).toMatchObject({ status: "delivered", failed: { unmet: [1] } });
  expect(b.view(id).unchecked).toBeUndefined();
  // Until what it was about is gone.
  b.change(id, { criteria: [{ n: 3 }] }, { same: true });
  expect(b.view(id)).not.toHaveProperty("failed");
  expect(b.view(id).unchecked).toBe(true);
  // One without criteria has nothing to lose, and a technical one asks nothing.
  const bare = b.need("Quiet when idle", { for: "technical" });
  const fan = b.act(issue("Quieter fan", {}, { cites: [bare] }));
  const request = b.deliver(fan);
  b.verify([{ id: bare, met: false }], [request], { note: "It hums", back: [request] });
  b.change(bare, { title: "Quiet at rest" }, { same: true });
  expect(b.view(bare).failed).toMatchObject({ unmet: [] });
  b.act({ type: "close", id: fan, request: b.deliver(fan) });
  expect(b.view(bare)).toMatchObject({ status: "delivered" });
  for (const part of ["failed", "unchecked"]) expect(b.view(bare)).not.toHaveProperty(part);
});

test("an entry of a check never contradicts itself (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune", { criteria: texts("Within 3 cents", "All day") });
  const bare = b.need("Quiet when idle");
  const holds = (act: "verify" | "fail", unmet?: number[], one = id) =>
    requirementEvent.safeParse({
      type: "requirement",
      act,
      requirement: b.record(one),
      check: { requests: [], ...(unmet ? { unmet } : {}) },
    }).success;
  expect([holds("verify"), holds("fail", [2]), holds("fail", [1, 2])]).toEqual([true, true, true]);
  // Met with something unmet, not met without saying what, and criteria it doesn't have.
  for (const unmet of [[1], []]) expect(holds("verify", unmet)).toBe(false);
  for (const unmet of [undefined, [], [3], [1, 3], [1, 1]])
    expect(holds("fail", unmet)).toBe(false);
  // One without criteria has nothing to name.
  expect([holds("fail", undefined, bare), holds("verify", undefined, bare)]).toEqual([true, true]);
  expect(holds("fail", [1], bare)).toBe(false);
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
  // Only what differs is held, so accepting it undoes nothing else: not the criterion it leaves
  // alone, and a new one has no number until it is accepted.
  expect(pending).toEqual({
    title: "Hold its pitch",
    criteria: [{ n: 1, text: "Within 2 cents" }, { text: "At 30 °C" }],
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
  const read = withChange(b.view(id));
  expect(read).toMatchObject({ title: "Hold its pitch", criteria, for: "technical" });
  b.settle(id, "accept");
  expect(b.record(id)).toMatchObject({
    title: "Hold its pitch",
    statement: "As the room warms up and cools",
    criteria: read.criteria,
    capability: epic,
    for: "technical",
  });
  expect(b.record(id)).not.toHaveProperty("pending");
  // Accepted with the owner's own words on top. A null takes something away.
  b.propose({ statement: null, title: "Pitch" }, id);
  expect(b.record(id).pending).toMatchObject({ statement: null });
  b.settle(id, "accept", { fields: { title: "Hold the pitch", criteria: [{ n: 3 }] } });
  expect(b.record(id)).toMatchObject({ title: "Hold the pitch", criteria: [{ n: 3 }] });
  expect(b.record(id)).not.toHaveProperty("statement");
  // Dropping the requirement drops the change with it.
  b.propose({ title: "Pitch" }, id);
  expect(refusal(() => b.settle(id, "drop"))).toMatchObject({ reason: "invalid" });
  b.set(id, "deferred");
  expect(b.view(id).proposal?.by).toBe("Builder");
  b.set(id, "dropped");
  expect(b.view(id).proposal).toBeUndefined();
});

test("accepting a change undoes nothing the owner changed since (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune", { criteria: texts("Within 3 cents", "All day", "When cold") });
  b.propose(
    { criteria: [{ n: 1 }, { n: 2 }, { n: 3, text: "At 5 °C" }, { text: "At 30 °C" }] },
    id,
  );
  const before = b.view(id);
  // The owner rewrites one the agent left alone, takes one out and adds one of their own.
  b.change(id, { criteria: [{ n: 1, text: "Within 1 cent" }, { n: 3 }, { text: "In the damp" }] });
  const stale = { proposal: before.proposal?.revision, outcome: "accept" };
  const moved = {
    reason: "invalid",
    why: "PS-R1 has changed since you read it. Read it again before you accept.",
  };
  const settle = (more: object) => b.act({ type: "settle", id, ...stale, ...more } as WorkInput);
  expect(refusal(() => settle({ read: before.record.revision }))).toEqual(moved);
  // Without it the command itself is no command, so no refusal with words comes of it.
  expect(() => refusal(() => settle({}))).toThrow();
  // Read again, it is what would change now: the owner's three, one of them as proposed, and one more.
  const criteria = [
    { n: 1, text: "Within 1 cent" },
    { n: 3, text: "At 5 °C" },
    { n: 4, text: "In the damp" },
    { n: 5, text: "At 30 °C" },
  ];
  expect(withChange(b.view(id)).criteria).toEqual(criteria);
  b.settle(id, "accept");
  expect(b.record(id).criteria).toEqual(criteria);
  // Also when the owner said it was only the wording, or changed where it belongs.
  for (const [fields, more] of [
    [{ title: "Hold its pitch" }, { same: true }],
    [{ for: "technical" }, {}],
  ] as const) {
    b.propose({ title: "Pitch", for: "user" }, id);
    const { record, proposal } = b.view(id);
    b.change(id, fields, more);
    expect(
      refusal(() =>
        b.act({
          type: "settle",
          id,
          proposal: proposal?.revision ?? 0,
          outcome: "accept",
          read: record.revision,
        }),
      ),
    ).toEqual(moved);
    // Keeping the text undoes nothing, whenever it was read.
    b.settle(id, "keep");
  }
  // One the agent takes out, and the owner has rewritten since: the owner sees it go before accepting.
  b.propose({ criteria: [{ n: 1 }, { n: 4 }, { n: 5 }] }, id);
  expect(b.record(id).pending).toMatchObject({ removes: [3] });
  expect(b.record(id).pending).not.toHaveProperty("criteria");
  // One the agent rewrites and the owner takes out stays out.
  b.settle(id, "keep");
  b.propose(
    { statement: "Always", criteria: [{ n: 1 }, { n: 3, text: "At 0 °C" }, { n: 4 }, { n: 5 }] },
    id,
  );
  b.change(id, { criteria: [{ n: 1 }, { n: 4 }, { n: 5 }] });
  b.settle(id, "accept");
  expect(b.record(id).criteria.map((c) => c.n)).toEqual([1, 4, 5]);
  // One sent again as it reads is left alone too, so the owner's next text for it stands.
  b.propose({ criteria: [{ n: 1, text: "Within 1 cent" }, { n: 4 }] }, id);
  expect(b.record(id).pending?.criteria).toBeUndefined();
  b.change(id, { criteria: [{ n: 1, text: "Within 2 cents" }, { n: 4 }, { n: 5 }] });
  // Accepted, what the agent took out is gone.
  b.settle(id, "accept");
  expect(b.record(id).criteria).toEqual([
    { n: 1, text: "Within 2 cents" },
    { n: 4, text: "In the damp" },
  ]);
});

test("a proposed change names what the owner has changed too (B62)", () => {
  const b = bench();
  const [sound, box] = ["Sound", "Case"].map((title) =>
    b.act({ type: "create", fields: { kind: "Epic", title } }),
  ) as [string, string];
  const id = b.need("Stay in tune", {
    statement: "As the room warms up",
    criteria: texts("Within 3 cents", "All day", "When cold", "In the damp", "At 30 °C"),
  });
  const clashes = () => b.view(id).proposal?.clashes;
  b.propose(
    {
      title: "Hold its pitch",
      statement: "Always",
      criteria: [
        { n: 1, text: "Within 2 cents" },
        { n: 2, text: "For a day" },
        { n: 3, text: "At 5 °C" },
        { n: 5 },
        { text: "Outdoors" },
      ],
      for: "technical",
      capability: sound,
    },
    id,
  );
  expect(b.record(id).pending).toMatchObject({ removes: [4] });
  expect(clashes()).toBeUndefined();
  // What the agent leaves alone is the owner's to change, and so is what they add.
  b.change(id, {
    criteria: [...[1, 2, 3, 4].map((n) => ({ n })), { n: 5, text: "At 35 °C" }, { text: "Loud" }],
  });
  expect(clashes()).toBeUndefined();
  // The same parts, in other words: the agent's would stand. The one it removes would go.
  b.change(id, {
    title: "In tune",
    statement: null,
    capability: box,
    criteria: [
      { n: 1, text: "Within 1 cent" },
      { n: 2 },
      { n: 4, text: "In a wet tent" },
      { n: 5 },
      { n: 6 },
    ],
  });
  // Not the one the owner took out, which stays out.
  const all = { parts: ["title", "statement", "capability"], criteria: [1, 4] };
  expect(clashes()).toEqual(all);
  // It says what an accept does, and an accept still does it.
  const read = withChange(b.view(id));
  expect(read).toMatchObject({ title: "Hold its pitch", statement: "Always", capability: sound });
  expect(read.criteria.map(({ n, text }) => `${n} ${text}`)).toEqual([
    "1 Within 2 cents",
    "2 For a day",
    "5 At 35 °C",
    "6 Loud",
    "7 Outdoors",
  ]);
  // Changed back, or changed to what the agent proposed, there is nothing left to say.
  b.change(id, { title: "Stay in tune", statement: "Always", criteria: [{ n: 1 }, { n: 5 }] });
  expect(clashes()).toEqual({ parts: ["capability"], criteria: [1] });
  b.change(id, { capability: sound, criteria: [{ n: 1, text: "Within 2 cents" }, { n: 5 }] });
  expect(clashes()).toBeUndefined();
  // The next change starts from the text it was made on, and a new requirement clashes with none.
  b.settle(id, "accept");
  b.propose({ title: "Pitch" }, id);
  expect(clashes()).toBeUndefined();
  b.change(id, { title: "Tuned" });
  expect(clashes()).toEqual({ parts: ["title"], criteria: [] });
  expect(b.view(b.propose({ title: "Quiet when idle" })).proposal).not.toHaveProperty("clashes");
});

test("an accept that would change nothing is refused, and the text can be kept (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune", { criteria: texts("Within 3 cents", "All day") });
  b.propose({ criteria: [{ n: 1 }, { n: 2, text: "For a day" }] }, id);
  // The one thing it would change is gone.
  b.change(id, { criteria: [{ n: 1 }] });
  const before = b.state.p;
  const nothing = {
    reason: "invalid",
    why: "Accepting this changes nothing about PS-R1 any more. Keep its text as it is instead.",
  };
  expect(refusal(() => b.settle(id, "accept"))).toEqual(nothing);
  expect(refusal(() => b.settle(id, "accept", { fields: { title: "Stay in tune" } }))).toEqual(
    nothing,
  );
  expect(b.state.p).toBe(before);
  // With words of the owner's own it changes something.
  b.settle(id, "accept", { fields: { title: "Hold its pitch" } });
  expect(b.view(id)).not.toHaveProperty("proposal");
  // Or the owner had already written the same.
  b.propose({ title: "Pitch" }, id);
  b.change(id, { title: "Pitch" });
  expect(refusal(() => b.settle(id, "accept"))).toEqual(nothing);
  b.settle(id, "keep");
  expect(b.view(id)).not.toHaveProperty("proposal");
});

test("an accepted change that would be too long is refused in words (B62)", () => {
  const b = bench();
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ text: `One ${i}` }));
  const id = b.need("Stay in tune", { criteria: many(15) });
  const numbers = () => b.record(id).criteria.map(({ n }) => ({ n }));
  b.propose({ criteria: [...numbers(), ...many(5)] }, id);
  b.change(id, { criteria: [...numbers(), ...many(3)] });
  expect(refusal(() => b.settle(id, "accept"))).toEqual({
    reason: "limited",
    why: "A requirement has at most 20 criteria, and this would make 23.",
  });
  b.settle(id, "accept", { fields: { criteria: [...numbers(), ...many(2)] } });
  expect(b.record(id).criteria).toHaveLength(20);
});

test("a check never outlives a criterion that is new, whatever the owner says of it (B62)", () => {
  const b = bench();
  const id = b.need("Stay in tune", { criteria: texts("Within 3 cents") });
  b.act(issue("Trim the oscillator", { stage: "Done" }, { cites: [id] }));
  const last = () => {
    const { work } = b.state.p.history.at(-1) ?? {};
    return work?.type === "requirement" ? work : undefined;
  };
  // Written by the owner, and proposed by an agent.
  b.check(id);
  b.change(id, { criteria: [{ n: 1 }, { text: "All day" }] }, { same: true });
  expect(b.status(id)).toBe("delivered");
  expect(last()).not.toHaveProperty("same");
  b.check(id);
  b.propose({ criteria: [{ n: 1 }, { n: 2 }, { text: "At 30 °C" }] }, id);
  b.settle(id, "accept", { same: true });
  expect(b.status(id)).toBe("delivered");
  // Fewer criteria, or the same in other words, is wording if the owner says so.
  b.check(id);
  b.change(id, { criteria: [{ n: 1, text: "Within three cents" }] }, { same: true });
  expect(last()).toMatchObject({ same: true });
  expect(b.status(id)).toBe("verified");
  // Said of a change that isn't in the text, it says nothing.
  b.change(id, { for: "technical" }, { same: true });
  expect(last()).not.toHaveProperty("same");
  expect(b.status(id)).toBe("verified");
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
  // Turning one down takes no changes along.
  for (const more of [{ fields: { title: "Mine" } }, { same: true }])
    for (const outcome of ["drop", "keep"] as const)
      expect(() => b.settle(dropped, outcome, more)).toThrow();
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
  for (const outcome of ["accept", "keep"] as const)
    expect(refusal(() => b.settle(id, outcome, { proposal: read }))).toEqual({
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
  // One taken out can't come back. A proposed one has no number until it is accepted.
  b.propose({ criteria: [{ n: 1 }, { text: "Maybe" }] }, id);
  b.settle(id, "keep");
  b.change(id, { criteria: [{ n: 1 }, { text: "Five" }] });
  expect(numbers()).toEqual([1, 5]);
  b.propose({ criteria: [{ n: 1 }, { n: 5 }, { text: "Six" }] }, id);
  b.settle(id, "accept", { fields: { criteria: [{ n: 1 }, { n: 6 }, { text: "Seven" }] } });
  expect(numbers()).toEqual([1, 6, 7]);
  for (const n of [2, 5, 8])
    expect(refusal(() => b.change(id, { criteria: [{ n, text: "Back" }] }))).toMatchObject({
      reason: "invalid",
    });
  // Nor does the last one's number, once it went in a write of its own.
  const other = b.need("Quiet when idle", { criteria: texts("No hiss", "No hum") });
  b.change(other, { criteria: [{ n: 1 }] });
  b.change(other, { criteria: [{ n: 1 }, { text: "No click" }] });
  expect(b.record(other).criteria.map((c) => c.n)).toEqual([1, 3]);
  // Nothing to write, which would only be noise in the history.
  for (const more of [{}, { title: "Stay in tune", criteria: [{ n: 1 }, { n: 6 }, { n: 7 }] }])
    expect(refusal(() => b.change(id, more))).toEqual({
      reason: "invalid",
      why: "That changes nothing about PS-R1.",
    });
  expect(() => b.act({ type: "requirement", id })).toThrow();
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
  // One proposed is looked at again when it is accepted: the epic may be gone by then.
  const gone = b.act({ type: "create", fields: { kind: "Epic", title: "Case" } });
  const text = { title: "Survives a drop", capability: gone };
  const [fresh, change] = [b.propose(text), b.need("Feels solid")];
  b.propose({ title: "Feels sturdy", capability: gone }, change);
  b.act({ type: "dismiss", id: gone }, asCoordinator);
  for (const one of [fresh, change]) {
    expect(refusal(() => b.settle(one, "accept"))).toEqual(wrong);
    b.settle(one, "accept", { fields: { capability: null } });
    expect(b.record(one)).toMatchObject({ capability: null, state: "accepted" });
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
  // An agent takes at most half of an item's links, so the owner always has some left.
  const full = b.act(issue("Label the box"));
  const some = Array.from({ length: 9 }, (_, i) => b.need(`Some ${i}`));
  const half = { reason: "limited", why: "An agent can bring an item to at most 8 requirements." };
  expect(refusal(() => b.cite(full, some, asCoordinator))).toEqual(half);
  expect(refusal(() => b.act(issue("More", {}, { cites: some }), asCoordinator))).toEqual(half);
  b.cite(full, some.slice(0, 8), asCoordinator);
  expect(refusal(() => b.cite(full, some.slice(8), asBuilder))).toEqual(half);
  b.cite(full, some.slice(8));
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
  // Agents' proposals count apart, and take their place only when the owner accepts one.
  b.set(ids[0] as string, "dropped");
  const idea = b.propose({ title: "An idea" });
  b.need("One more");
  expect(refusal(() => b.need("And another"))).toEqual(full);
  expect(refusal(() => b.settle(idea, "accept"))).toEqual(full);
  expect(refusal(() => b.set(ids[0] as string, "accepted"))).toEqual(full);
  b.set(ids[2] as string, "dropped");
  b.settle(idea, "accept");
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
  // Text that draws nothing would leave a gap where a requirement should be. A title is one line.
  for (const blank of ["\u3164", "\u2800\u2800", "\u034f", "\u115f"]) {
    refused(() => b.need(blank));
    refused(() => b.need("Fine", { statement: blank }));
    refused(() => b.need("Fine", { criteria: texts(blank) }));
    refused(() => b.propose({ title: blank }));
    refused(() => b.act({ type: "propose", fields: { title: "Fine" }, why: blank }, asBuilder));
  }
  for (const split of ["a\u2028b", "a\u2029b"]) {
    refused(() => b.need(split));
    refused(() => b.propose({ title: split }));
  }
  // The stored record keeps the same rule, whoever wrote it.
  const stored = (more: object) => requirement.safeParse({ ...b.record(id), ...more }).success;
  expect(stored({ criteria: [{ n: 1, text: "Fine" }] })).toBe(true);
  expect(stored({ criteria: [{ n: 1, text: "a\u202eb" }] })).toBe(false);
  expect(stored({ statement: "a\u202eb" })).toBe(false);
  for (const more of [
    { criteria: [{ n: 1, text: "\u3164" }] },
    { statement: "\u3164" },
    { title: "\u3164" },
    { title: "a\u2028b" },
  ])
    expect(stored(more)).toBe(false);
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

test("several blank lines in a row are kept as one, whoever writes them (B62)", () => {
  const b = bench();
  const gap = "One.\n\n\n \t\n\u2800\n\r\nTwo.";
  const id = b.need("Stay in tune", { statement: gap, criteria: texts(gap) });
  const kept = "One.\n\nTwo.";
  expect(b.record(id)).toMatchObject({ statement: kept, criteria: [{ n: 1, text: kept }] });
  b.change(id, { statement: `Three.${"\n".repeat(40)}Four.` });
  expect(b.record(id).statement).toBe("Three.\n\nFour.");
  // An agent's text and its reason, for a new one and for a change.
  const why = `It came up.${"\n".repeat(900)}Twice.`;
  const said = "It came up.\n\nTwice.";
  const propose = (fields: object, of?: string) =>
    b.act({ type: "propose", ...(of ? { of } : {}), fields, why } as WorkInput, asBuilder);
  const own = propose({ title: "Fold flat", statement: gap, criteria: texts(gap) });
  expect(b.record(own)).toMatchObject({ statement: kept, criteria: [{ n: 1, text: kept }] });
  expect(b.view(own).proposal?.why).toBe(said);
  propose({ statement: gap, criteria: [{ n: 1 }, { text: gap }] }, id);
  expect(b.record(id).pending).toMatchObject({
    statement: kept,
    criteria: [{ text: kept }],
    why: said,
  });
  expect(b.view(id).proposal?.why).toBe(said);
  // More blank lines are no change of the text.
  b.settle(id, "accept");
  expect(refusal(() => propose({ statement: gap }, id)).why).toMatch(/^That changes nothing/);
  // One blank line, and the line ends of other text, stay as they are.
  const plain = "One.\r\n\r\nTwo.\n  - Three";
  b.change(id, { statement: plain });
  expect(b.record(id).statement).toBe(plain);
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
    expect(refusal(() => c.send(action, asBuilder, requestId))).toEqual({ conflict: "replayed" });
    // A grant is a random ID, so none reads like the owner's client. One that did would get the
    // first answer back, as any retry does, and still couldn't write.
    const like: As = { client: "desktop-owner/one", agent: "Builder" };
    expect(c.send(action, like, requestId)).toEqual(first);
    expect(refusal(() => c.send(action, like))).toMatchObject({ reason: "forbidden" });
    expect(c.get()).toEqual(before);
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
      read: made.revision,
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
    { type: "cite", key: "PS-1", by: "Coordinator (agent, lead)" },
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
  const { items } = workspace(b.state.p);
  expect(b.state.p.history.slice(-6).map((one) => workSaid(one, items))).toEqual([
    "Builder gave “Trim the oscillator” to Alex",
    "Coordinator changed which requirements “Trim the oscillator” is for",
    "Builder suggested a change to the requirement “Stay in tune”",
    "You decided on the requirement “Stay in tune”",
    "You wrote the requirement “Stay in tune”. It's kept for later",
    "Builder suggested the requirement “Quiet when idle”",
  ]);
});
