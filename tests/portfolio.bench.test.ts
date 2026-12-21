import { expect, test } from "vitest";
import { indexPortfolio, list } from "../packages/core";
import { moving, needsYou, projectLines } from "../packages/core/now";
import { portfolioRow, viewRows } from "../packages/core/table";
import { openCatalog } from "../packages/sqlite";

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
    // B32: table rows and the Needs attention view over every project (ADR 0031).
    const now = new Date();
    const t1 = performance.now();
    const table = rows.map((p) => portfolioRow(p, { now, rank: () => 0 }));
    const rowsMs = performance.now() - t1;
    const t2 = performance.now();
    const attention = viewRows(table, "attention", now);
    const again = rows.map((p) => portfolioRow(p, { now, rank: () => 0 }));
    console.log({ rowsMs, cachedMs: performance.now() - t2 });
    expect(attention).toHaveLength(
      rows.filter((p) => p.status === "Active" && !p.nextAction).length,
    );
    expect(again).toHaveLength(10000);
    // B58: Now over every project, then again with each project's facts cached.
    const pass = () => {
      const needs = needsYou({ projects: rows, now: now.getTime() });
      const moves = moving(rows, now.getTime());
      return projectLines(rows, {
        now,
        rank: () => 0,
        completed: () => false,
        needs,
        moving: moves,
      });
    };
    const t3 = performance.now();
    const lines = pass();
    const nowMs = performance.now() - t3;
    const t4 = performance.now();
    pass();
    console.log({ nowMs, nowCachedMs: performance.now() - t4 });
    expect(lines).toHaveLength(10000);
  } finally {
    store.close();
  }
}, 120000);
