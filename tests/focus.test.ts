import { expect, test } from "vitest";
import { type Project, project } from "../packages/contracts";
import { type WorkInput, workCommand } from "../packages/contracts/work";
import { Conflict } from "../packages/core";
import { dispatch } from "../packages/core/clients";
import {
  areaOf,
  bucket,
  focus,
  ideaAction,
  inAgentReview,
  initials,
  otherArea,
  reviewerName,
  reviewText,
  waiting,
} from "../packages/core/focus";
import { triageRows } from "../packages/core/triagePage";
import { applyWork, workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { goesBy } from "./fixtures/levels";

const now = new Date(2026, 2, 14, 12);
const rank = (id: string) => ["High", "Normal", "Low"].indexOf(id);
function fixture() {
  const fields = { title: "Pocket Synth" };
  return project.parse({
    ...fields,
    id: "synth",
    revision: 1,
    history: [{ before: null, after: fields, revision: 1, actor: "Owner", at: now.toISOString() }],
  });
}
function run(p: Project, action: WorkInput, client = "owner") {
  const cmd = workCommand.parse({
    projectId: p.id,
    requestId: crypto.randomUUID(),
    expectedRevision: p.revision,
    action,
  });
  return { p: applyWork(p, cmd, client, now), id: cmd.requestId };
}
function build() {
  let p = fixture();
  const ids: Record<string, string> = {};
  const add = (key: string, fields: Record<string, unknown>) => {
    const r = run(p, { type: "create", fields: { kind: "Issue", ...fields } as never });
    p = r.p;
    ids[key] = r.id;
  };
  add("filter", { kind: "Epic", title: "Filter" });
  add("parts", { kind: "Epic", title: "Parts" });
  add("tune", { title: "Tune resonance", parent: ids.filter, stage: "Review" });
  p = run(p, {
    type: "edit",
    id: ids.tune as string,
    fields: {
      kind: "Issue",
      title: "Tune resonance",
      parent: ids.filter as string,
      stage: "Review",
      reviewer: { kind: "Human", name: "Alex" },
      worker: { kind: "Agent", name: "Reviewer" },
    },
  }).p;
  add("demo", { title: "Record demo", parent: ids.filter, lane: "Next" });
  add("topology", { title: "Pick topology", parent: ids.filter, stage: "Done" });
  add("ladder", { title: "Ladder variant", parent: ids.filter, lane: "Later" });
  const wave = { kind: "Issue" as const, title: "Wavefolder", parent: ids.filter as string };
  p = run(p, { type: "create", fields: wave, suggest: "park" }).p;
  add("sub", { kind: "Epic", title: "Nested", parent: ids.parts });
  add("bom", { title: "Generate BOM", parent: ids.sub, lane: "Now", priority: "Low" });
  add("order", {
    title: "Order parts",
    parent: ids.parts,
    lane: "Now",
    priority: "High",
    dependencies: [ids.bom],
  });
  add("loose", { title: "Loose task", lane: "Now", due: "2026-03-20" });
  add("milestone", { kind: "Milestone", title: "v1" });
  return { p, ids };
}

test("areas come from top-level epics and items join their topmost epic", () => {
  const { p, ids } = build();
  const { items } = workspace(p);
  expect(areaOf(items.get(ids.bom as string) as never, items)).toBe(ids.parts);
  expect(areaOf(items.get(ids.sub as string) as never, items)).toBe(ids.parts);
  const f = focus(p, rank, now);
  expect(f.areas.map((a) => a.title)).toEqual(["Filter", "Parts", "Other"]);
  const filter = f.areas[0];
  // Later is planned, though not for now. Only what is parked is an idea (B65).
  expect(filter?.counts).toEqual({ ideas: 1, planned: 2, inWork: 1, done: 1 });
  expect(filter?.current?.item.title).toBe("Tune resonance");
  expect(filter?.current?.waiting).toBe(true);
  expect(filter?.current?.who).toEqual({ kind: "Human", name: "Alex" });
  const parts = f.areas[1];
  expect(parts?.counts.planned).toBe(2);
  expect(parts?.blocked).toBe(1);
  expect(parts?.current).toBeNull();
  expect(f.areas[2]?.id).toBe(otherArea);
});

test("next up orders Now before Next, then priority, due date and creation", () => {
  const { p } = build();
  const f = focus(p, rank, now);
  expect(f.nextUp.map((i) => i.title)).toEqual([
    "Order parts",
    "Loose task",
    "Generate BOM",
    "Record demo",
  ]);
  expect(f.ideas.map((i) => i.title)).toEqual(["Wavefolder"]);
  expect(f.total).toBe(8);
  expect(f.done).toBe(1);
  expect(f.waiting).toBe(1);
});

test("an empty project has no areas and no Other area", () => {
  const f = focus(fixture(), rank, now);
  expect(f.areas).toEqual([]);
  expect(f.nextUp).toEqual([]);
  expect(f.total).toBe(0);
});

test("a claimed item shows its live holder, and a lapsed claim still shows the worker", () => {
  let { p, ids } = build();
  p = run(p, {
    type: "claim",
    id: ids.bom as string,
    worker: { kind: "Agent", name: "Builder" },
  }).p;
  const parts = focus(p, rank, now).areas[1];
  expect(parts?.current?.item.title).toBe("Generate BOM");
  expect(parts?.current?.who?.name).toBe("Builder");
  expect(parts?.current?.waiting).toBe(false);
  const later = focus(p, rank, new Date(now.getTime() + 60 * 60 * 1000)).areas[1];
  expect(later?.current?.who?.name).toBe("Builder");
});

test("Review waits on the person named or you, and an agent's review waits on nobody (B58)", () => {
  let { p, ids } = build();
  const reviews: Record<string, string> = {};
  for (const [name, reviewer] of [
    ["none", null],
    ["agent", { kind: "Agent", name: "Checker" }],
  ] as const) {
    const r = run(p, {
      type: "create",
      fields: { kind: "Issue", title: `Review by ${name}`, parent: ids.parts, stage: "Review" },
    });
    p = r.p;
    reviews[name] = r.id;
    if (reviewer)
      p = run(p, {
        type: "edit",
        id: r.id,
        fields: {
          kind: "Issue",
          title: `Review by ${name}`,
          parent: ids.parts,
          stage: "Review",
          reviewer,
        },
      }).p;
  }
  const { items } = workspace(p);
  const item = (id?: string) => items.get(id as string) as never;
  // No reviewer waits on you, so nothing is lost; a person named waits on that person.
  expect(waiting(item(reviews.none))).toBe(true);
  expect(reviewText(item(reviews.none))).toBe("Waiting for you");
  expect(reviewerName(item(reviews.none))).toBe("you");
  expect(waiting(item(ids.tune))).toBe(true);
  expect(reviewText(item(ids.tune))).toBe("Waiting for Alex");
  // An agent reviewer, such as a coordinator, is in review and waits on nobody.
  expect(waiting(item(reviews.agent))).toBe(false);
  expect(inAgentReview(item(reviews.agent))).toBe(true);
  expect(reviewText(item(reviews.agent))).toBe("In review by Checker");
  for (const id of [reviews.none, ids.tune, ids.bom]) expect(inAgentReview(item(id))).toBe(false);
  const f = focus(p, rank, now);
  expect(f.waiting).toBe(2);
  const parts = f.areas[1];
  expect(parts?.current?.waiting).toBe(true);
  expect(parts?.current?.item.title).toBe("Review by none");
  // Nobody is named, so no avatar stands in for the owner.
  expect(parts?.current?.who).toBeNull();
  // With only the agent's review in work, the area waits on nobody.
  p = run(p, {
    type: "edit",
    id: reviews.none as string,
    fields: { kind: "Issue", title: "Review by none", parent: ids.parts, stage: "Done" },
  }).p;
  const after = focus(p, rank, now);
  expect(after.waiting).toBe(1);
  expect(after.areas[1]?.current).toMatchObject({
    item: { id: reviews.agent },
    waiting: false,
  });
});

test("initials use two words or the first two letters", () => {
  expect(initials("Alex Lee")).toBe("AL");
  expect(initials("Reviewer")).toBe("RE");
  expect(initials("  gemini cli agent ")).toBe("GC");
});

test("an idea and planned work stand under the epic they were made in, or Other", () => {
  let { p } = build();
  const epic = focus(p, rank, now).areas[0]?.epic?.id ?? null;
  p = run(p, ideaAction({ title: "Notch mode", parent: epic })).p;
  p = run(p, {
    type: "create",
    fields: { kind: "Issue", title: "Wire jack", parent: epic, lane: "Next" },
  }).p;
  p = run(p, { type: "create", fields: { kind: "Issue", title: "Write manual", lane: "Next" } }).p;
  const f = focus(p, rank, now);
  const added = (title: string) =>
    [...workspace(p).items.values()].find((i) => i.title === title) as never;
  expect(f.areas[0]?.items.map((i) => i.title)).toEqual(
    expect.arrayContaining(["Notch mode", "Wire jack"]),
  );
  expect(bucket(added("Notch mode"))).toBe("ideas");
  expect(bucket(added("Wire jack"))).toBe("planned");
  expect(f.ideas.map((i) => i.title)).toContain("Notch mode");
  expect(f.areas.at(-1)?.id).toBe(otherArea);
  expect(f.areas.at(-1)?.items.map((i) => i.title)).toContain("Write manual");
  expect(f.nextUp.map((i) => i.title)).toContain("Wire jack");
});

test("adding an idea checks the revision and leaves a stale project unchanged", () => {
  const { p } = build();
  const action = ideaAction({ title: "Late idea" });
  const stale = workCommand.parse({
    projectId: p.id,
    requestId: crypto.randomUUID(),
    expectedRevision: p.revision - 1,
    action,
  });
  expect(() => applyWork(p, stale, "owner", now)).toThrow(Conflict);
  expect(focus(p, rank, now).ideas.map((i) => i.title)).not.toContain("Late idea");
});

test("an agent issue through an existing write grant waits in triage, then counts (B59)", async () => {
  const db = await openCatalog(":memory:");
  try {
    const p = db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Agent intake" },
    });
    const grant = { client: "agent", projectId: p.id, write: true };
    const reply = dispatch(db, grant, {
      schemaVersion: 1,
      requestId: crypto.randomUUID(),
      operation: "issue",
      payload: {
        expectedRevision: p.revision,
        title: "Check limits",
        scope: "Input stage",
        acceptance: "Clips at 5 V",
        dependencies: [],
      },
    });
    expect(reply).toMatchObject({ ok: true });
    const current = db.get(p.id);
    if (!current) throw Error("missing project");
    const f = focus(current, rank, now);
    expect(f.areas.map((a) => a.id)).toEqual([otherArea]);
    const waits = triageRows([current], { standard: goesBy(), there: undefined });
    expect(waits.map((row) => row.title)).toEqual(["Check limits"]);
    expect(f.nextUp).toEqual([]);
    // Once the owner accepts it, it is planned work in Next up.
    const accepted = db.work(
      {
        projectId: p.id,
        requestId: crypto.randomUUID(),
        expectedRevision: current.revision,
        action: { type: "accept", id: (reply as { id?: string }).id },
      },
      "owner",
    );
    expect(focus(accepted, rank, now).nextUp.map((i) => i.title)).toEqual(["Check limits"]);
  } finally {
    db.close();
  }
});
