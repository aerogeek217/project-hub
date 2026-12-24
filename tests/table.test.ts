import { expect, test, vi } from "vitest";
import { type Project, project } from "../packages/contracts";
import { defaults } from "../packages/contracts/preferences";
import { type WorkInput, workCommand } from "../packages/contracts/work";
import { dayOf, lately, moment, timeOf, zoneOf } from "../packages/core/dates";
import { withLabels } from "../packages/core/preferences";
import {
  attentionLabel,
  type PortfolioRow,
  portfolioRow,
  reviveView,
  sortRows,
  viewRows,
} from "../packages/core/table";
import { ownName } from "../packages/core/typeName";
import { applyWork } from "../packages/core/work";

/* Synthetic projects only (B32). */
const now = new Date(2026, 2, 14, 12);
const rank = (id: string) => ["High", "Normal", "Low"].indexOf(id);
function fixture(title: string, over: Record<string, unknown> = {}) {
  const fields = { title, status: "Active", ...over };
  return project.parse({
    ...fields,
    id: crypto.randomUUID(),
    key: title.slice(0, 2).toUpperCase(),
    revision: 1,
    history: [{ before: null, after: fields, revision: 1, actor: "Owner", at: now.toISOString() }],
  });
}
function run(p: Project, action: WorkInput, requestId = crypto.randomUUID()) {
  const cmd = workCommand.parse({
    projectId: p.id,
    requestId,
    expectedRevision: p.revision,
    action,
  });
  return applyWork(p, cmd, "owner", now);
}
const create = (p: Project, fields: Record<string, unknown>, id = crypto.randomUUID()) =>
  run(p, { type: "create", fields: { kind: "Issue", ...fields } as never }, id);
const ctx = { now, rank };

test("next action falls back from Next up to the project text to none (B32)", () => {
  let p = fixture("Pocket Synth");
  expect(portfolioRow(p, ctx)).toMatchObject({ next: null, attention: ["noNext"], open: 0 });
  expect(portfolioRow(fixture("Lamp", { status: "Paused" }), ctx).attention).toEqual([]);
  p = fixture("Pocket Synth", { nextAction: "Buy knobs" });
  expect(portfolioRow(p, ctx).next).toEqual({ text: "Buy knobs" });
  p = create(p, { title: "Later idea", lane: "Later" });
  p = create(p, { title: "Wire jack", lane: "Next" });
  const row = portfolioRow(p, ctx);
  expect(row.next).toMatchObject({ text: "Wire jack", key: "PO-2" });
  expect(row.open).toBe(2);
  expect(row.attention).toEqual([]);
});

test("each Needs attention reason is named and views keep the right rows (B32)", () => {
  const gate = crypto.randomUUID();
  let blocked = fixture("Blocked build", { nextAction: "x" });
  blocked = create(blocked, { title: "Order parts" }, gate);
  blocked = create(blocked, { title: "Assemble", dependencies: [gate] });
  let waits = fixture("Review box", { nextAction: "x" });
  waits = create(waits, {
    title: "Check",
    stage: "Review",
    reviewer: { kind: "Human", name: "Mika" },
  });
  const claim = crypto.randomUUID();
  let agent = fixture("Agent work", { nextAction: "x" });
  agent = create(agent, { title: "Refactor" }, claim);
  agent = run(agent, { type: "claim", id: claim, worker: { kind: "Agent", name: "Planner" } });
  const due = fixture("Due later", { nextAction: "x", revisitDate: "2026-03-14" });
  const location = crypto.randomUUID();
  const drive = {
    ...fixture("Drive", { nextAction: "x" }),
    locations: [{ id: location }],
  } as never as Project;
  const quiet = fixture("Quiet", { nextAction: "x" });
  const old = {
    ...quiet,
    history: quiet.history.map((h) => ({ ...h, at: "2026-01-01T00:00:00.000Z" })),
  };

  const rows = [
    portfolioRow(blocked, ctx),
    portfolioRow(waits, ctx),
    portfolioRow(agent, { ...ctx, holds: [{ id: "s", name: "s", needsYou: true, text: "" }] }),
    portfolioRow(due, ctx),
    portfolioRow(drive, { ...ctx, health: { [location]: "offline" } }),
    portfolioRow(old, ctx),
  ];
  expect(rows.map((r) => r.attention)).toEqual([
    ["blocked"],
    ["waiting"],
    ["session"],
    ["revisit"],
    ["missing"],
    [],
  ]);
  expect(rows[0]?.blocked).toEqual([{ key: "BL-2", title: "Assemble" }]);
  // What waits on the owner is a number once it is known, also on a project with no such work (B88).
  const asked = portfolioRow(due, { ...ctx, needs: 3 });
  expect(asked.attention).toEqual(["waiting", "revisit"]);
  expect(asked.attention.map((a) => attentionLabel(asked, a))).toEqual([
    "3 waiting for you",
    "Due for another look",
  ]);
  expect(attentionLabel(rows[1] as PortfolioRow, "waiting")).toBe("Waiting for a person");
  expect(rows[2]).toMatchObject({ agents: 1, sessions: 1 });
  // A location not checked yet is unknown, never reported missing.
  expect(portfolioRow(drive, ctx)).toMatchObject({ missing: null, attention: [] });
  expect(portfolioRow(drive, { ...ctx, health: { [location]: "available" } }).missing).toBe(0);

  const titles = (view: Parameters<typeof viewRows>[1], list = rows) =>
    viewRows(list, view, now).map((r) => r.project.title);
  expect(titles("attention")).toEqual([
    "Blocked build",
    "Review box",
    "Agent work",
    "Due later",
    "Drive",
  ]);
  expect(titles("agents")).toEqual(["Agent work"]);
  expect(titles("missing")).toEqual(["Drive"]);
  expect(titles("missing", [portfolioRow(drive, ctx)])).toEqual(["Drive"]);
  expect(titles("touched")).toEqual([
    "Blocked build",
    "Review box",
    "Agent work",
    "Due later",
    "Drive",
  ]);
  expect(titles("revisit")).toEqual(["Due later", "Quiet"]);
  expect(sortRows(rows, "open", true).map((r) => r.open)).toEqual([2, 1, 1, 0, 0, 0]);
  expect(sortRows(rows, "project", false)[0]?.project.title).toBe("Agent work");
});

test("a review with no reviewer counts as waiting, and an agent's review does not (B58)", () => {
  let p = fixture("Review box", { nextAction: "x" });
  p = create(p, { title: "Unnamed", stage: "Review" });
  p = create(p, {
    title: "By agent",
    stage: "Review",
    reviewer: { kind: "Agent", name: "Checker" },
  });
  p = create(p, { title: "Still to do" });
  expect(portfolioRow(p, ctx)).toMatchObject({ waiting: 1, open: 3, attention: ["waiting"] });
  // An agent's review alone is no reason for the owner's attention.
  let q = fixture("Agent review box", { nextAction: "x" });
  q = create(q, {
    title: "By coordinator",
    stage: "Review",
    reviewer: { kind: "Agent", name: "Coordinator" },
  });
  expect(portfolioRow(q, ctx)).toMatchObject({ waiting: 0, open: 1, attention: [] });
});

test("saved views keep definition IDs and drop retired ones visibly (B32)", () => {
  const prefs = defaults();
  const saved = {
    name: "Studio",
    view: "attention" as const,
    query: "synth",
    status: "Active",
    category: "Electronics",
    tag: crypto.randomUUID(),
    priority: "High",
  };
  const { view, dropped } = reviveView(saved, prefs);
  expect(view).toMatchObject({ status: "Active", category: "Electronics", priority: "High" });
  expect(view.tag).toBeUndefined();
  expect(dropped).toEqual([{ group: "tags", id: saved.tag }]);
  expect(
    reviveView({ ...saved, status: crypto.randomUUID(), tag: undefined }, prefs).view.status,
  ).toBe("All");
});

test("a type reads as the owner says it, and what is stored stays (B133)", () => {
  const kinds = (p = defaults()) => withLabels(p, []).kinds.map(({ id, name }) => [id, name]);
  expect(kinds()).toContainEqual(["Issue", "Task"]);
  expect(kinds()).toContainEqual(["Epic", "Epic"]);
  // A name the owner gave stays, and no two types share one.
  const called = (id: string, name: string) => {
    const p = defaults();
    return kinds({ ...p, kinds: p.kinds.map((k) => (k.id === id ? { ...k, name } : k)) });
  };
  expect(called("Issue", "Job")).toContainEqual(["Issue", "Job"]);
  expect(called("Epic", "task")).toContainEqual(["Issue", "Issue"]);
  expect(ownName({ id: "Issue", name: "Task", color: "#218467" })).toBe(false);
  expect(ownName({ id: "Issue", name: "Job", color: "#218467" })).toBe(true);
});

test("dates read as they are said, with the year only when it is another one", () => {
  const now = "2026-12-24T10:00:00Z";
  const at = "2026-12-21T08:51:07Z";
  const utc = { now, timeZone: "UTC" };
  expect(moment(at, utc)).toBe("December 21 at 8:51 AM");
  expect(moment("2025-12-21T08:51:07Z", utc)).toBe("December 21, 2025 at 8:51 AM");
  expect(dayOf(at, utc)).toBe("December 21");
  expect(timeOf(at, { timeZone: "Europe/Berlin" })).toBe("9:51 AM");
  // Which day and which year it is goes by the same time zone.
  expect(lately("2026-12-24T08:51:00Z", utc)).toBe("8:51 AM");
  expect(lately(at, utc)).toBe("December 21 at 8:51 AM");
  expect(dayOf("2026-12-31T23:30:00Z", { now, timeZone: "Europe/Berlin" })).toBe("January 1, 2027");
  expect([zoneOf("Europe/Berlin"), zoneOf("Mars/Olympus")]).toEqual(["Europe/Berlin", "UTC"]);
});

test("a date is said in the time zone the computer is in now, also after it has changed", () => {
  const now = "2026-12-24T10:00:00Z";
  const at = "2026-12-21T23:30:00Z";
  try {
    for (const [zone, said] of [
      ["Europe/Berlin", "December 22 at 12:30 AM"],
      ["America/New_York", "December 21 at 6:30 PM"],
      ["Europe/Berlin", "December 22 at 12:30 AM"],
    ]) {
      vi.stubEnv("TZ", zone);
      expect(moment(at, { now })).toBe(said);
      // Summer time counts for the day that is said, not for today.
      expect(moment("2026-07-01T12:00:00Z", { now })).toBe(
        zone === "Europe/Berlin" ? "July 1 at 2:00 PM" : "July 1 at 8:00 AM",
      );
    }
  } finally {
    vi.unstubAllEnvs();
  }
  // What isn't a date is said to be none, and doesn't take the page with it.
  expect(moment("soon", { now })).toBe("Invalid Date");
});
