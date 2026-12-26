import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";
import { expect, test, vi } from "vitest";
import { type Project, project } from "../packages/contracts";
import { defaults } from "../packages/contracts/preferences";
import { type WorkInput, workCommand } from "../packages/contracts/work";
import { indexPortfolio, list } from "../packages/core";
import { closedUnchecked } from "../packages/core/agentsPage";
import { ownerRows } from "../packages/core/attention";
import { checksOf } from "../packages/core/checks";
import { fieldsOf } from "../packages/core/control";
import { firstSort, type IssueList, noFilters } from "../packages/core/issuesPage";
import { type IssuesFrom, issuesView } from "../packages/core/issuesView";
import { moving, needsYou } from "../packages/core/now";
import { finishes, requirements } from "../packages/core/requirements";
import { facts } from "../packages/core/rollup";
import { applyWork, workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { noDefault } from "./fixtures/levels";
import { longCatalog } from "./fixtures/longCatalog";

// As the owner's Hub runs, without the closer look that a store takes in the other tests (B160).
vi.hoisted(() => {
  process.env.HUB_STRICT_STATE = "";
});

test("10,000 project search and filter benchmark", async () => {
  const store = await openCatalog(":memory:");
  try {
    for (let i = 0; i < 10000; i++) {
      store.save({
        version: 2,
        requestId: crypto.randomUUID(),
        expectedRevision: 0,
        fields: {
          title: `Prototype ${i}`,
          brief: "Inspect the housing and test the wiring",
          categories: [i % 2 === 0 ? "Electronics" : "Software"],
          tags: [i % 5 === 0 ? "Studio" : "Garage"],
          priority: i % 4 === 0 ? "High" : "Normal",
        },
      });
    }
    const t0 = performance.now();
    const rows = list(store).projects;
    console.log({ snapshotMs: performance.now() - t0 });
    expect(rows).toHaveLength(10000);
    const start = performance.now();
    const index = indexPortfolio(rows);
    const build = performance.now() - start;
    const durations: number[] = [];
    for (let i = 0; i < 105; i++) {
      const t = performance.now();
      const matches = index.search("prototype wiring", {
        category: "Electronics",
        tag: "Studio",
        priority: "High",
      });
      if (i >= 5) durations.push(performance.now() - t);
      expect(matches).toHaveLength(500);
    }
    durations.sort((a, b) => a - b);
    console.log({ buildMs: build, medianMs: durations[49], p95Ms: durations[94] });
  } finally {
    store.close();
  }
}, 120000);

/** Median milliseconds of `runs` calls after one warm-up. */
function median(run: () => unknown, runs = 7) {
  run();
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    run();
    times.push(performance.now() - t);
  }
  return times.sort((a, b) => a - b)[Math.floor(runs / 2)] as number;
}

/**
 * A synthetic project with 30 work items: an area, 29 issues or as many as asked, and 10 closed 40
 * days ago. `recent` closes two more yesterday; `busy` has an agent working on
 * one issue and waiting for review on another, and 40 requirements, each with
 * three of its issues (B62).
 */
function template(
  now: number,
  kind: "quiet" | "recent" | "busy",
  many = 29,
  description = "",
): Project {
  const minute = (m: number) => new Date(now + m * 60_000);
  const fields = { title: "Template", status: "Active", key: "TP" };
  let p = project.parse({
    ...fields,
    id: crypto.randomUUID(),
    revision: 1,
    history: [
      {
        before: null,
        after: fields,
        revision: 1,
        actor: "Owner",
        at: minute(-90_000).toISOString(),
      },
    ],
  });
  const run = (action: WorkInput, m: number, client = "owner", by?: string) => {
    const cmd = workCommand.parse({
      projectId: p.id,
      requestId: crypto.randomUUID(),
      expectedRevision: p.revision,
      action,
    });
    p = applyWork(p, cmd, client, minute(m), by, noDefault);
  };
  run({ type: "create", fields: { kind: "Epic", title: "Area" } } as WorkInput, -80_000);
  const area = [...workspace(p).items.keys()][0] as string;
  for (let i = 0; i < many; i++)
    run(
      {
        type: "create",
        fields: { kind: "Issue", title: `Issue ${i}`, parent: area, description },
      } as WorkInput,
      -80_000 + i,
    );
  const issues = [...workspace(p).items.values()].filter((i) => i.kind === "Issue");
  const close = (index: number, m: number) => {
    const item = issues[index];
    if (item) run({ type: "edit", id: item.id, fields: { ...fieldsOf(item), stage: "Done" } }, m);
  };
  for (let i = 0; i < 10; i++) close(i, -57_600 + i);
  if (kind === "recent") {
    close(10, -1_440);
    close(11, -1_400);
  }
  if (kind === "busy") {
    const worker = { kind: "Agent" as const, name: "Builder" };
    const [a, b] = [issues[12], issues[13]];
    if (a && b) {
      run({ type: "claim", id: a.id, worker }, -2, "g1/s1", "Builder");
      run({ type: "claim", id: b.id, worker }, -30, "g1/s1", "Builder");
      run({ type: "review", id: b.id, note: "Ready" }, -20, "g1/s1", "Builder");
    }
    const criteria = Array.from({ length: 6 }, (_, i) => ({ text: `Criterion ${i}` }));
    for (let i = 0; i < 40; i++) {
      run({ type: "requirement", fields: { title: `Need ${i}`, criteria } }, -30_000 + i);
      const add = [[...requirements(p).keys()].at(-1) as string];
      for (let j = 0; j < 3; j++)
        run({ type: "cite", id: issues[(i + j * 7) % 29]?.id as string, add }, -29_000 + i);
    }
  }
  return p;
}

test("10,000 projects with work: Now's lists per tick (B58)", () => {
  const now = Date.now();
  const kinds = {
    quiet: template(now, "quiet"),
    recent: template(now, "recent"),
    busy: template(now, "busy"),
  };
  // One project in 20 landed work this week and one in 50 has an agent at it.
  const rows = Array.from({ length: 10000 }, (_, i): Project => {
    const tpl = i % 20 === 0 ? kinds.recent : i % 50 === 1 ? kinds.busy : kinds.quiet;
    return { ...tpl, id: crypto.randomUUID(), title: `Project ${i}` };
  });
  // A catalog reload gives every project a new object with the same history.
  const reloaded = rows.map((p) => ({ ...p }));
  // B62: requirements over every project, before anything below that reads them. Those
  // without any cost one look at their history. Then the checks waiting for the owner.
  const t2 = performance.now();
  const needed = rows.reduce((n, p) => n + requirements(p).size, 0);
  const requirementsColdMs = performance.now() - t2;
  const t3 = performance.now();
  for (const p of reloaded) requirements(p);
  const requirementsReloadMs = performance.now() - t3;
  const t4 = performance.now();
  const checks = rows.reduce((n, p) => n + checksOf(p).length, 0);
  const checksColdMs = performance.now() - t4;
  const checksMs = median(() => rows.map(checksOf));
  console.log({ requirementsColdMs, requirementsReloadMs, checksColdMs, checksMs });
  const t0 = performance.now();
  for (const p of rows) facts(p);
  const factsColdMs = performance.now() - t0;
  const t1 = performance.now();
  for (const p of reloaded) facts(p);
  const factsReloadMs = performance.now() - t1;
  const date = new Date(now);
  const owner = ownerRows(rows, date);
  const needs = needsYou({ projects: rows, now, owner });
  const moves = moving(rows, now);
  const needsMs = median(() => needsYou({ projects: rows, now, owner }));
  const movingMs = median(() => moving(rows, now));
  const closedMs = median(() => closedUnchecked(rows, now));
  console.log({ factsColdMs, factsReloadMs, needsMs, movingMs, closedMs });
  const [open] = facts(kinds.busy).held;
  const finishesMs = median(() => finishes(kinds.busy, open?.id ?? ""), 101);
  console.log({ finishesMs });
  expect(needed).toBe(200 * 40);
  // The one review in each busy project. Its requirements wait for other work.
  expect(checks).toBe(200);
  expect(requirementsReloadMs).toBeLessThan(requirementsColdMs);
  expect(factsReloadMs).toBeLessThan(factsColdMs);
  expect(moves).toHaveLength(400);
  // An agent's review opens a check for the owner (B60).
  expect(needs.filter((r) => r.kind === "verify")).toHaveLength(200);
}, 120000);

test("2,000 issues in 50 projects draw and filter within 100 ms (B133)", () => {
  const now = Date.now();
  // The words are looked for in the descriptions too, of about 2,000 characters each.
  const text = "What it is for, how to try it and what should happen then. ".repeat(34);
  const kinds = (["quiet", "recent", "busy"] as const).map((kind) => template(now, kind, 40, text));
  const projects = Array.from({ length: 50 }, (_, i): Project => {
    const tpl = kinds[i % 3] as Project;
    return { ...tpl, id: crypto.randomUUID(), title: `Project ${i}`, key: `P${i}` };
  });
  const { stages, priorities, statuses } = defaults();
  const from: IssuesFrom = {
    ...{ tab: "list", projects, choice: new Set(), filters: noFilters, sort: firstSort },
    ...{ steps: false, today: new Date(now).toISOString().slice(0, 10), now, most: () => 5 },
    ...{ doing: new Map(), placing: new Map(), asks: new Map() },
    prefs: { stages, priorities, statuses },
  };
  // What each project has is worked out once and kept until somebody writes there.
  const t = performance.now();
  issuesView(from);
  const coldMs = performance.now() - t;
  const everything = { ...noFilters, type: "all", status: "any" };
  const find = (words: string) =>
    issuesView({ ...from, filters: { ...everything, words } }) as { list: IssueList };
  const t1 = performance.now();
  const found = find("happen");
  const firstFindMs = performance.now() - t1;
  const took = {
    listMs: median(() => issuesView({ ...from, filters: everything }), 21),
    titleMs: median(() => find("issue 7"), 21),
    textMs: median(() => find("happen"), 21),
    noneMs: median(() => find("nowhere"), 21),
    boardMs: median(() => issuesView({ ...from, tab: "board" }), 21),
    backlogMs: median(() => issuesView({ ...from, tab: "backlog" }), 21),
  };
  console.log({ coldMs, firstFindMs, ...took });
  const all = issuesView({ ...from, filters: everything });
  expect(all.tab === "list" && all.list.count).toBe(50 * 41);
  expect(found.list.rows.filter((row) => row.inText)).toHaveLength(50 * 40);
  expect(firstFindMs).toBeLessThan(100);
  for (const ms of Object.values(took)) expect(ms).toBeLessThan(100);
}, 120000);

/** What ADR 0091 allows a project of 50,000 entries, in a process of its own that has just started. */
const allowed = { openAndLoadMs: 1000, claimMs: 500, searchMs: 2000, peakMB: 400 };
test("a project of 50,000 entries opens and takes a claim within the limits (B160, PH-66)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-long-"));
  try {
    const path = join(dir, "catalog.sqlite");
    const start = performance.now();
    const id = await longCatalog(path, 50_000);
    console.log({ madeMs: performance.now() - start, fileMB: statSync(path).size / 1e6 });
    const script = join(dir, "open.mjs");
    const bundled = { bundle: true, platform: "node", format: "esm" } as const;
    buildSync({ ...bundled, entryPoints: ["tests/fixtures/openLong.ts"], outfile: script });
    const took = JSON.parse(execFileSync(process.execPath, [script, path, id]).toString());
    console.log(took);
    expect(took).toMatchObject({ entries: 50_000, ok: [true, true, true, true] });
    for (const [what, most] of Object.entries(allowed)) expect(took[what], what).toBeLessThan(most);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);
