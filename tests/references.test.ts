import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { manageLocation, type Prompts } from "../apps/desktop/locations";
import { details } from "../packages/core";
import { checkLocation, inspectLocation, validatePath } from "../packages/platform/locations";
import { openCatalog } from "../packages/sqlite";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";

test("reject traversal, device paths, network shares and alternate streams before any access", () => {
  for (const path of [
    "C:relative",
    "C:\\root\\..\\other",
    "\\\\server\\share",
    "\\\\?\\C:\\a",
    "C:\\work:stream",
    "C:\\alias.",
    "C:\\con",
    "C:/other",
    "C:\\file\\.\\sub",
  ])
    expect(() => validatePath(path, "win32")).toThrow();
  expect(() => validatePath("/work/../other", "linux")).toThrow();
  expect(() => validatePath("D:\\Project X", "win32")).not.toThrow();
});
test("a path replacement never silently takes over a reference", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-ref-"));
  try {
    const path = join(dir, "old");
    mkdirSync(path);
    const ref = await inspectLocation(path, "folder");
    expect(await checkLocation(ref)).toBe("available");
    renameSync(path, join(dir, "moved"));
    expect(await checkLocation(ref)).toBe("missing");
    mkdirSync(path);
    expect(await checkLocation(ref)).toBe("changed");
    const alias = join(dir, "alias");
    symlinkSync(path, alias, "junction");
    await expect(inspectLocation(alias, "folder")).rejects.toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function fixture(path: string, git = false) {
  mkdirSync(path);
  writeFileSync(join(path, "notes.txt"), "external");
  if (git) {
    const meta = join(path, ".git");
    mkdirSync(meta);
    for (const dir of ["objects", "refs"]) mkdirSync(join(meta, dir));
    writeFileSync(join(meta, "HEAD"), "ref: refs/heads/main\n");
    writeFileSync(join(meta, "config"), "untrusted content");
  }
}
function hashTree(path: string): string {
  const hash = createHash("sha256");
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const file = join(path, entry.name);
    hash.update(entry.name).update(entry.isDirectory() ? hashTree(file) : readFileSync(file));
  }
  return hash.digest("hex");
}
test("C02: two folders, two Git roots, offline move, confirmed relink and metadata-only detach", async () => {
  const root = mkdtempSync(join(tmpdir(), "references-"));
  const path = join(root, "catalog.sqlite");
  const external = join(root, "external");
  mkdirSync(external);
  const db = await openCatalog(path);
  try {
    const create = {
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Example" },
    };
    let current = db.save(create);
    const paths = ["Design", "Photos", "App", "Tools"].map((name) => join(external, name));
    for (const [i, p] of paths.entries()) fixture(p, i > 1);
    const original = hashTree(external);
    let selected: string | undefined;
    const prompts: Prompts = { choose: async () => selected, confirm: async () => true };
    const target = () => ({ projectId: current.id, expectedRevision: current.revision });
    for (const [i, p] of paths.entries()) {
      selected = p;
      const request = { ...target(), action: "attach", kind: i < 2 ? "folder" : "git" };
      const result = await manageLocation(db, request, prompts);
      if (!result.ok) throw Error(result.reason);
      current = result.project;
      expect(await manageLocation(db, request, prompts)).toMatchObject({ reason: "conflict" });
      expect(await manageLocation(db, { ...request, ...target() }, prompts)).toMatchObject({
        reason: "duplicate",
      });
    }
    expect(current.locations).toHaveLength(4);
    expect(hashTree(external)).toBe(original);
    const ref = current.locations[2];
    if (!ref) throw Error("Expected repository");
    selected = join(external, "Moved");
    const before = hashTree(ref.path);
    renameSync(ref.path, selected);
    expect(await checkLocation(ref)).toBe("missing");
    const relink = { ...target(), action: "relink", locationId: ref.id };
    expect(
      await manageLocation(db, relink, { ...prompts, confirm: async () => false }),
    ).toMatchObject({ reason: "cancelled" });
    expect(db.get(current.id)).toEqual(current);
    const moved = await manageLocation(db, relink, prompts);
    if (!moved.ok) throw Error(moved.reason);
    current = moved.project;
    expect(current.locations[2]).toMatchObject({ id: ref.id, path: selected, kind: "git" });
    current = db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      id: current.id,
      expectedRevision: current.revision,
      fields: { ...details(current), title: "Updated" },
    });
    expect(current.locations).toHaveLength(4);
    const snapshot = await saveBackup(path);
    expect(readdirSync(join(snapshot, "artifacts"))).toEqual([]);
    const recovered = join(root, "recovered");
    restoreBackup(snapshot, recovered);
    const restored = await openCatalog(join(recovered, "catalog.sqlite"));
    try {
      expect(restored.get(current.id)).toEqual(current);
    } finally {
      restored.close();
    }
    const detached = await manageLocation(
      db,
      { ...target(), action: "detach", locationId: ref.id },
      prompts,
    );
    if (!detached.ok) throw Error(detached.reason);
    expect(detached.project.locations).toHaveLength(3);
    expect(hashTree(selected)).toBe(before);
    renameSync(selected, ref.path);
    expect(hashTree(external)).toBe(original);
    expect(db.save(create).locations).toEqual([]);
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test("invalid repositories, forged requests and selection swaps cannot change the project", async () => {
  const root = mkdtempSync(join(tmpdir(), "hub-guard-"));
  const db = await openCatalog(":memory:");
  try {
    const path = join(root, "repo");
    fixture(path);
    const current = db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Test" },
    });
    const input = { action: "attach", projectId: current.id, kind: "git", expectedRevision: 1 };
    const prompts = { choose: async () => path, confirm: async () => true };
    expect(await manageLocation(db, { ...input, path }, prompts)).toMatchObject({
      reason: "invalid",
    });
    expect(await manageLocation(db, input, prompts)).toMatchObject({ reason: "invalid-git" });
    writeFileSync(join(path, ".git"), "gitdir: ../../other");
    expect(await manageLocation(db, input, prompts)).toMatchObject({ reason: "invalid-git" });
    const ref = await inspectLocation(path, "folder");
    expect(await checkLocation({ ...ref, rootDevice: "unknown" })).toBe("changed");
    expect(await checkLocation({ ...ref, platform: "unmounted" })).toBe("offline");
    expect(
      await manageLocation(
        db,
        { ...input, kind: "folder" },
        {
          ...prompts,
          confirm: async () => {
            renameSync(path, join(root, "backup"));
            fixture(path);
            return true;
          },
        },
      ),
    ).toMatchObject({ reason: "changed" });
    expect(db.get(current.id)).toEqual(current);
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test.runIf(process.platform === "win32" && process.env.GITHUB_ACTIONS === "true")(
  "Windows detects a disconnected drive and replacement at the same letter",
  async () => {
    const { execFileSync } = await import("node:child_process");
    const root = mkdtempSync(join(tmpdir(), "hub-drive-"));
    const drive = "W:";
    const subst = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "subst.exe");
    async function mounted(name: string, verify: () => Promise<void>) {
      const path = join(root, name);
      mkdirSync(join(path, "Project"), { recursive: true });
      // Only unmap after successful creation on the disposable Windows runner.
      execFileSync(subst, [drive, path]);
      try {
        await verify();
      } finally {
        execFileSync(subst, [drive, "/D"]);
      }
    }
    try {
      let original: Awaited<ReturnType<typeof inspectLocation>> | undefined;
      await mounted("first", async () => {
        original = await inspectLocation("W:\\Project", "folder");
        expect(await checkLocation(original)).toBe("available");
      });
      if (!original) throw Error("Missing drive fixture");
      const link = original;
      expect(await checkLocation(link)).toBe("offline");
      await mounted("replacement", async () => {
        expect(await checkLocation(link)).toBe("changed");
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
test("a stale confirmation cannot overwrite a concurrent edit and Git metadata is rechecked", async () => {
  const root = mkdtempSync(join(tmpdir(), "hub-stale-"));
  const store = await openCatalog(":memory:");
  try {
    const path = join(root, "source");
    fixture(path, true);
    const input = {
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "First" },
    };
    const item = store.save(input);
    const request = { action: "attach", kind: "git", projectId: item.id, expectedRevision: 1 };
    const result = await manageLocation(store, request, {
      choose: async () => path,
      confirm: async () => {
        store.save({
          ...input,
          id: item.id,
          expectedRevision: 1,
          requestId: crypto.randomUUID(),
          fields: { title: "Changed" },
        });
        return true;
      },
    });
    expect(result).toMatchObject({ reason: "conflict" });
    expect(store.get(item.id)).toMatchObject({ title: "Changed", locations: [] });
    const link = await inspectLocation(path, "git");
    renameSync(join(path, ".git"), join(path, "moved"));
    expect(await checkLocation(link)).toBe("invalid-git");
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test.each([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23])(
  "schema %i upgrades after backing up the unmodified catalog",
  async (version) => {
    const { DatabaseSync } = await import("node:sqlite");
    const root = mkdtempSync(join(tmpdir(), "hub-v3-"));
    const path = join(root, "catalog.sqlite");
    try {
      const db = await openCatalog(path);
      const created = db.save({
        version: 2,
        requestId: crypto.randomUUID(),
        fields: { title: "Existing" },
        expectedRevision: 0,
      });
      db.close();
      const legacy = new DatabaseSync(path);
      // Each table from the schema that added it on.
      for (const [since, table] of [
        [4, "project_location"],
        [7, "inference_usage"],
        [8, "planning"],
        [10, "operations"],
        [13, "definitions"],
      ] as const)
        if (version < since) legacy.exec(`DROP TABLE ${table}`);
      legacy.exec(`PRAGMA user_version=${version}`);
      legacy.close();
      const upgraded = await openCatalog(path);
      try {
        expect(upgraded.get(created.id)).toEqual(created);
      } finally {
        upgraded.close();
      }
      const backups = join(root, "catalog.sqlite.backups");
      const saved = new DatabaseSync(
        join(backups, readdirSync(backups)[0] ?? "", "catalog.sqlite"),
        {
          readOnly: true,
        },
      );
      try {
        expect(saved.prepare("PRAGMA user_version").get()?.user_version).toBe(version);
      } finally {
        saved.close();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
