import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test, vi } from "vitest";
import { samples } from "../apps/web/fixtures";
import { filterProjects, type Inference, list } from "../packages/core";
import { openCatalog } from "../packages/sqlite";

test("catalog rejects unexpected fields including local paths", () => {
  expect(() => list({ all: () => [{ ...samples[0], path: "private" }] })).toThrow();
});
test("status and trimmed search intersect", () => {
  expect(filterProjects(samples, "Active", "  FiLTeR ")).toEqual([samples[0]]);
  expect(filterProjects(samples, "Paused", "filter")).toEqual([]);
});
test("catalog requires no inference", () => {
  const fake: Inference = { complete: vi.fn().mockRejectedValue(Error("offline")) };
  expect(list({ all: () => samples }).projects).toEqual(samples);
  expect(fake.complete).not.toHaveBeenCalled();
});
test("reopen, index changes and reject future schema", () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-"));
  try {
    const path = join(dir, "test.sqlite");
    openCatalog(path).close();
    const db = new DatabaseSync(path);
    try {
      db.exec("INSERT INTO project VALUES('p','Radio','Hardware','Active','antenna')");
      const matches = () =>
        db.prepare("SELECT rowid FROM project_search WHERE project_search MATCH ?").all("antenna");
      expect(matches()).toHaveLength(1);
      const reopened = openCatalog(path);
      try {
        expect(list(reopened).projects[0]?.title).toBe("Radio");
      } finally {
        reopened.close();
      }
      db.exec("UPDATE project SET brief='battery'");
      expect(matches()).toHaveLength(0);
      db.exec("DELETE FROM project; PRAGMA user_version=2");
      expect(() => openCatalog(path)).toThrow("Unsupported catalog version");
      expect(db.prepare("PRAGMA user_version").get()?.user_version).toBe(2);
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
