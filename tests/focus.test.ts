import { expect, test } from "vitest";
import { type Project, project } from "../packages/contracts";
import { type Item, type WorkInput, workCommand } from "../packages/contracts/work";
import { Conflict } from "../packages/core";
import { dispatch } from "../packages/core/clients";
import {
  areaOf,
  bucket,
  counted,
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
  add("filter", { kind: "Epic", title: "Filter", lane: "Next" });
  add("parts", { kind: "Epic", title: "Parts", lane: "Now" });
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
  const f = focus(p, rank);
  expect(f.areas.map((a) => a.title)).toEqual(["Filter", "Parts", "No epic"]);
  // Later is planned, though not for now. Only what is parked is an idea (B65).
  const kinds = (area: string | undefined) => {
    const inIt = [...items.values()].filter((i) => counted(i) && areaOf(i, items) === area);
    return inIt.map(bucket).sort();
  };
  expect(kinds(ids.filter)).toEqual(["done", "ideas", "inWork", "planned", "planned"]);
  expect(kinds(ids.parts)).toEqual(["planned", "planned"]);
  expect(f.areas[0]?.epic?.id).toBe(ids.filter);
  expect(f.areas[2]?.epic).toBeNull();
  expect(f.areas[2]?.id).toBe(otherArea);
});

test("next up goes by priority, then by the lane of the epic, due date and creation (B153)", () => {
  let { p, ids } = build();
  const add = (title: string, fields: object = {}) => {
    const made = run(p, { type: "create", fields: { kind: "Issue", title, ...fields } });
    p = made.p;
    return made.id;
  };
  const next = () => focus(p, rank).nextUp.map((i) => i.title);
  // The lane that an issue has itself says nothing, whichever it is.
  expect(next()).toEqual([
    "Order parts",
    "Loose task",
    "Record demo",
    "Ladder variant",
    "Generate BOM",
  ]);
  // With the same priority an epic under Now goes first, and none is the same as one under Next.
  add("Glue it", { parent: ids.parts });
  expect(next().slice(0, 3)).toEqual(["Order parts", "Glue it", "Loose task"]);
  // The nearest epic decides, and one under Later keeps its issues out.
  const { items } = workspace(p);
  const { title, parent } = items.get(ids.sub as string) as Item;
  const rests = { kind: "Epic", title, parent, lane: "Later" } as const;
  p = run(p, { type: "edit", id: ids.sub as string, fields: rests }).p;
  expect(next()).not.toContain("Generate BOM");
  // What the owner put in order by hand still comes before all of it.
  p = run(p, { type: "order", ids: [ids.ladder as string] }).p;
  expect(next()[0]).toBe("Ladder variant");
});

test("an empty project has no areas and none for work without an epic", () => {
  const f = focus(fixture(), rank);
  expect(f.areas).toEqual([]);
  expect(f.nextUp).toEqual([]);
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
  expect(reviewText(item(reviews.agent))).toBe("Waiting for Checker to review it");
  for (const id of [reviews.none, ids.tune, ids.bom]) expect(inAgentReview(item(id))).toBe(false);
});

test("initials use two words or the first two letters", () => {
  expect(initials("Alex Lee")).toBe("AL");
  expect(initials("Reviewer")).toBe("RE");
  expect(initials("  gemini cli agent ")).toBe("GC");
});

test("an idea and planned work stand under the epic they were made in, or under none", () => {
  let { p } = build();
  const epic = focus(p, rank).areas[0]?.epic?.id ?? null;
  p = run(p, ideaAction({ title: "Notch mode", parent: epic })).p;
  p = run(p, {
    type: "create",
    fields: { kind: "Issue", title: "Wire jack", parent: epic, lane: "Next" },
  }).p;
  p = run(p, { type: "create", fields: { kind: "Issue", title: "Write manual", lane: "Next" } }).p;
  const f = focus(p, rank);
  const added = (title: string) =>
    [...workspace(p).items.values()].find((i) => i.title === title) as never;
  const { items } = workspace(p);
  const areaIn = (title: string) => areaOf(added(title), items);
  expect([areaIn("Notch mode"), areaIn("Wire jack")]).toEqual([epic, epic]);
  expect(bucket(added("Notch mode"))).toBe("ideas");
  expect(bucket(added("Wire jack"))).toBe("planned");
  expect(f.areas.at(-1)?.id).toBe(otherArea);
  expect(areaIn("Write manual")).toBe(otherArea);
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
  expect([...workspace(p).items.values()].map((i) => i.title)).not.toContain("Late idea");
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
    const f = focus(current, rank);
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
    expect(focus(accepted, rank).nextUp.map((i) => i.title)).toEqual(["Check limits"]);
  } finally {
    db.close();
  }
});
