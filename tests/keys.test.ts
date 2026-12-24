import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { type Project, project } from "../packages/contracts";
import { indexPortfolio, list } from "../packages/core";
import { dispatch } from "../packages/core/clients";
import {
  assignPrefixes,
  branchName,
  itemKeys,
  itemNumbers,
  namesIn,
  PrefixTaken,
  parseKey,
  suggestPrefix,
} from "../packages/core/keys";
import { openCatalog } from "../packages/sqlite";
import { restoreBackup } from "../packages/sqlite/recovery";

type Catalog = Awaited<ReturnType<typeof openCatalog>>;
function create(db: Catalog, title: string, key?: string) {
  return db.save({
    version: 2,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    fields: { title, ...(key ? { key } : {}) },
  });
}
function rename(db: Catalog, p: Project, key: string) {
  return db.save({
    version: 2,
    requestId: crypto.randomUUID(),
    id: p.id,
    expectedRevision: p.revision,
    fields: { title: p.title, key },
  });
}
function addIssue(db: Catalog, p: Project, title: string) {
  return db.work(
    {
      projectId: p.id,
      requestId: crypto.randomUUID(),
      expectedRevision: db.get(p.id)?.revision,
      action: { type: "create", fields: { kind: "Issue", title } },
    },
    "owner",
  );
}
async function withCatalog(run: (db: Catalog) => Promise<void> | void) {
  const dir = mkdtempSync(join(tmpdir(), "hub-keys-"));
  const path = join(dir, "catalog.sqlite");
  const db = await openCatalog(path);
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("prefixes come from initials and add letters until free", () => {
  const none = () => false;
  expect(suggestPrefix("Pocket Synth", none)).toBe("PS");
  expect(suggestPrefix("Pocket Synth", (k) => k === "PS")).toBe("PSO");
  expect(suggestPrefix("Ödön's Radio", none)).toBe("OSR");
  expect(suggestPrefix("Synth", none)).toBe("SY");
  expect(suggestPrefix("3D printer", none)).toBe("DP");
  expect(suggestPrefix("!!!", none)).toBe("PR");
  // Ten thousand look-alike titles still each get a distinct valid prefix (ADR 0005 benchmark).
  const taken = new Set<string>();
  for (let i = 0; i < 10000; i++) taken.add(suggestPrefix(`Prototype ${i}`, (k) => taken.has(k)));
  expect(taken.size).toBe(10000);
  expect([...taken].every((k) => project.shape.key.safeParse(k).success)).toBe(true);
  expect(parseKey(" ps-12 ")).toEqual({ prefix: "PS", number: 12 });
  expect(parseKey("PS-0")).toBeNull();
  expect(parseKey("1S-2")).toBeNull();
  expect(branchName("PS-12", "Filter sweep: résonance!")).toBe("ps-12-filter-sweep-resonance");
  expect(project.shape.key.parse(" ab3 ")).toBe("AB3");
  expect(project.shape.key.safeParse("A").success).toBe(false);
});

test("numbers follow create events, skip documents and survive a snapshot round trip", async () => {
  await withCatalog((db) => {
    let p = create(db, "Pocket Synth");
    p = addIssue(db, p, "Filter");
    p = db.work(
      {
        projectId: p.id,
        requestId: crypto.randomUUID(),
        expectedRevision: p.revision,
        action: {
          type: "document",
          fields: { kind: "Decision", title: "Note", body: "Use pots", source: 1 },
        },
      },
      "owner",
    );
    p = addIssue(db, p, "Case");
    const [filter, kase] = [...itemNumbers(p).keys()];
    p = db.work(
      {
        projectId: p.id,
        requestId: crypto.randomUUID(),
        expectedRevision: p.revision,
        action: {
          type: "edit",
          id: filter as string,
          fields: { kind: "Issue", title: "Filter 2" },
        },
      },
      "owner",
    );
    const keys = itemKeys(p);
    expect(keys.get(filter as string)).toBe("PS-1");
    expect(keys.get(kase as string)).toBe("PS-2");
    const copy = project.parse(JSON.parse(JSON.stringify(p)));
    expect(itemKeys(copy)).toEqual(keys);
    expect(itemKeys({ ...p, key: undefined }).get(filter as string)).toBe(
      (filter as string).slice(0, 8),
    );
  });
});

test("prefixes are unique without case, and renamed prefixes stay as aliases", async () => {
  await withCatalog((db) => {
    const a = create(db, "Pocket Synth");
    const b = create(db, "Pocket Speaker");
    expect([a.key, b.key]).toEqual(["PS", "PSO"]);
    expect(() => rename(db, b, "ps")).toThrow(PrefixTaken);
    const renamed = rename(db, a, "synth");
    expect(renamed.key).toBe("SYNTH");
    expect(renamed.history.at(-1)?.before?.key).toBe("PS");
    expect(db.keyOwner("PS")).toBe(a.id);
    expect(() => create(db, "Other", "PS")).toThrow(PrefixTaken);
    expect(db.prefixes()).toEqual(
      expect.arrayContaining([
        { key: "SYNTH", projectId: a.id, current: true },
        { key: "PS", projectId: a.id, current: false },
      ]),
    );
    expect(rename(db, renamed, "PS").key).toBe("PS");
    expect(db.keyOwner("SYNTH")).toBe(a.id);
  });
});

test("schema 15 snapshots first, assigns prefixes in creation order and restores v14", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-keys-"));
  const path = join(dir, "catalog.sqlite");
  try {
    const db = await openCatalog(path);
    create(db, "Pocket Synth");
    create(db, "Pocket Speaker");
    db.close();
    const old = new DatabaseSync(path);
    old.exec("DROP TABLE project_key; PRAGMA user_version=14");
    old.close();
    const upgraded = await openCatalog(path);
    try {
      expect(list(upgraded).projects.map((p) => [p.title, p.key])).toEqual([
        ["Pocket Speaker", "PSO"],
        ["Pocket Synth", "PS"],
      ]);
    } finally {
      upgraded.close();
    }
    const check = new DatabaseSync(path);
    expect(check.prepare("PRAGMA user_version").get()?.user_version).toBe(37);
    check.close();
    const backups = readdirSync(`${path}.backups`).filter((n) => n.includes("-migration-"));
    expect(backups).toHaveLength(1);
    const restored = join(dir, "restored");
    restoreBackup(join(`${path}.backups`, backups[0] as string), restored);
    const v14 = new DatabaseSync(join(restored, "catalog.sqlite"));
    expect(v14.prepare("PRAGMA user_version").get()?.user_version).toBe(14);
    v14.close();
    const reopened = await openCatalog(join(restored, "catalog.sqlite"));
    try {
      expect(list(reopened).projects.map((p) => p.key)).toEqual(["PSO", "PS"]);
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a catalog from before project_key gets its keys, from every older schema (B60)", async () => {
  // The tables each of these versions had not added yet; none had project_key.
  const added = [
    [4, "project_location"],
    [7, "inference_usage"],
    [8, "planning"],
    [10, "operations"],
    [13, "definitions"],
  ] as const;
  for (const version of [2, 3, 6, 7, 9, 12, 13, 14]) {
    const dir = mkdtempSync(join(tmpdir(), "hub-keys-"));
    const path = join(dir, "catalog.sqlite");
    try {
      const db = await openCatalog(path);
      const synth = addIssue(db, create(db, "Pocket Synth"), "Filter");
      create(db, "Pocket Speaker");
      db.close();
      const old = new DatabaseSync(path);
      old.exec("DROP TABLE project_key");
      for (const [since, table] of added) if (version < since) old.exec(`DROP TABLE ${table}`);
      if (version < 3) old.exec("ALTER TABLE project DROP COLUMN cover");
      old.exec(`PRAGMA user_version=${version}`);
      old.close();

      const upgraded = await openCatalog(path);
      try {
        const keys = list(upgraded).projects.map((p) => [p.title, p.key]);
        expect({ version, keys }).toEqual({
          version,
          keys: [
            ["Pocket Speaker", "PSO"],
            ["Pocket Synth", "PS"],
          ],
        });
        // The keys work: they name items, and a request can be raised by one.
        expect(upgraded.keyOwner("PS")).toBe(synth.id);
        const reply = dispatch(
          upgraded,
          { client: "agent", projectId: synth.id, write: true },
          {
            schemaVersion: 1,
            requestId: crypto.randomUUID(),
            operation: "decide",
            payload: {
              id: "PS-1",
              expectedRevision: upgraded.get(synth.id)?.revision,
              question: "Which filter?",
              default: "Low pass",
            },
          },
        );
        expect(reply).toMatchObject({ ok: true, key: "PS-1" });
      } finally {
        upgraded.close();
      }
      const check = new DatabaseSync(path);
      expect(check.prepare("PRAGMA user_version").get()?.user_version).toBe(37);
      check.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}, 30_000);

test("CLI and MCP keys resolve only inside the grant and look like unknown items outside", async () => {
  await withCatalog((db) => {
    let a = create(db, "Pocket Synth");
    const b = addIssue(db, create(db, "Bench Lamp"), "Shade");
    a = addIssue(db, a, "Filter");
    a = rename(db, a, "SYN");
    const grant = { client: "agent", projectId: a.id, write: true };
    const call = (operation: string, payload: Record<string, unknown>) =>
      dispatch(db, grant, {
        schemaVersion: 1,
        requestId: crypto.randomUUID(),
        operation,
        payload,
      });
    const [filter] = itemNumbers(a).keys();
    expect(call("inspect", { id: "syn-1" })).toMatchObject({ ok: true, id: filter, key: "SYN-1" });
    expect(call("inspect", { id: "PS-1" })).toMatchObject({ ok: true, id: filter });
    const outside = call("inspect", { id: `${b.key}-1` });
    const unknown = call("inspect", { id: "SYN-9" });
    const nobody = call("inspect", { id: "ZZ-1" });
    expect(outside).toMatchObject({ ok: false, reason: "unavailable" });
    expect({ ...unknown, requestId: 0 }).toEqual({ ...outside, requestId: 0 });
    expect({ ...nobody, requestId: 0 }).toEqual({ ...outside, requestId: 0 });
    expect(call("list", {})).toMatchObject({ items: [{ id: filter, key: "SYN-1" }] });
    expect(call("claim", { id: "SYN-1", expectedRevision: a.revision })).toMatchObject({
      ok: true,
      id: filter,
      key: "SYN-1",
    });
    const issue = call("issue", {
      expectedRevision: (db.get(a.id) as Project).revision,
      title: "Jack",
      scope: "Output",
      acceptance: "Fits",
      dependencies: ["SYN-1"],
    });
    expect(issue).toMatchObject({ ok: true, key: "SYN-2" });
    expect(call("claim", { id: `${b.key}-1`, expectedRevision: 1 })).toMatchObject({
      reason: "unavailable",
    });
    expect(db.get(b.id)?.revision).toBe(b.revision);
  });
});

test("a text names every key and ID that stands in it, however it is written (B65)", () => {
  const id = "3f2b8c1e-9d4a-4b6f-8e21-5a7c9d0e1f23";
  const found = (text: string) =>
    [...namesIn(text)].map((n) => (typeof n === "string" ? n : `${n.prefix}-${n.number}`));
  expect(found("When PS-2 is done, do ps-13 (not XPS-4) before the show.")).toEqual([
    ...["PS-2", "PS-13", "XPS-4"],
  ]);
  expect(found("branch:ps-12-filter-sweep, PS-7-after.png, PS-1/PS-3")).toEqual([
    ...["PS-12", "PS-7", "PS-1", "PS-3"],
  ]);
  expect(found("PS\u20112 and PS\u20103")).toEqual(["PS-2", "PS-3"]);
  expect(found(`See ${id}, or [this](hub:${id})`)).toEqual([id, id]);
  expect(found(`See ${id.toUpperCase()}`)).toEqual([id]);
  // A list and a range name all that is in them, also with one prefix for all.
  for (const list of [
    "PS-2, 3 and 4",
    "PS-2/3/4",
    "PS-2, 3, or 4",
    "PS-2 to 4",
    "PS-2\u20134",
    "ps-2-4",
    "ps-2..4",
  ])
    expect(found(`Do ${list} first.`), list).toEqual(["PS-2", "PS-3", "PS-4"]);
  expect(found("PS-2 to PS-4, PS-7, 8 and PS-10")).toEqual([
    ...["PS-2", "PS-3", "PS-4", "PS-7", "PS-8", "PS-10"],
  ]);
  expect(found("PS-2, 3.5 mm, and PS-3 for 4 hours")).toEqual(["PS-2", "PS-3"]);
  expect(found("PS-2 \u2013 PS-4.")).toEqual(["PS-2", "PS-3", "PS-4"]);
  // A dash that goes on with a sentence, a branch or a file name makes no range.
  for (const one of [
    "PS-2 - 40 tests pass",
    "PS-2 \u2014 40 tests pass",
    "branch ps-2-40-steps",
    "PS-2-2026-12-23.png",
    "PS-2-4.png",
    "PS-2-4_after",
  ])
    expect(found(one), one).toEqual(["PS-2"]);
  expect(found("PS-1 to 999999")).toEqual(["PS-1", "PS-999999"]);
  // Not what only looks like one.
  expect(found("PS-02 PS-2a PS-0 P-2 PS 2 PS-1234567 TOOLONG-2 2026-12-23")).toEqual([]);
  // The time it takes grows with the text and no faster, whatever that is.
  const time = (text: string) => {
    const from = performance.now();
    found(text);
    return performance.now() - from;
  };
  for (const part of [
    "a",
    "ab-",
    "PS-1",
    "0f3a9b1c-",
    "- ",
    "PS-1, ",
    "PS-1, 2, ",
    ", 2",
    "PS-1-2",
    "-2",
  ])
    expect(time(part.repeat(400_000 / part.length))).toBeLessThan(1000);
});

test("search finds a project by a full key, current or retired", () => {
  const base = { title: "Pocket Synth" };
  const p = project.parse({
    ...base,
    id: "p",
    revision: 1,
    key: "SYN",
    history: [
      { revision: 1, at: "2026-01-01T00:00:00.000Z", actor: "Owner", before: null, after: base },
    ],
  });
  const projects = assignPrefixes([p]);
  const withItem = project.parse({
    ...projects[0],
    revision: 2,
    history: [
      ...p.history,
      {
        revision: 2,
        at: "2026-01-02T00:00:00.000Z",
        actor: "Owner",
        before: { ...base, key: "PS" },
        after: { ...base, key: "SYN" },
        work: {
          type: "create",
          item: {
            id: crypto.randomUUID(),
            revision: 2,
            lease: null,
            kind: "Issue",
            title: "Filter",
            description: "",
            parent: null,
            milestone: null,
            dependencies: [],
            lane: "Now",
            stage: "To do",
            start: null,
            due: null,
            assignee: null,
            worker: null,
            reviewer: null,
          },
        },
      },
    ],
  });
  const index = indexPortfolio([withItem]);
  expect(index.search("syn-1")).toHaveLength(1);
  expect(index.search("ps-1")).toHaveLength(1);
  expect(index.search("syn-2")).toHaveLength(0);
});
