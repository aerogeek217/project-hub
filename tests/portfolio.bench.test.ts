import { expect, test } from "vitest";
import { indexPortfolio, list } from "../packages/core";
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
  } finally {
    store.close();
  }
}, 30000);
