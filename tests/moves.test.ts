import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { moveSession } from "../apps/desktop/moves";
import { inspectLocation } from "../packages/platform/locations";
import { openCatalog } from "../packages/sqlite";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const clean of cleanup.splice(0).reverse()) clean();
});
async function fixture() {
  const root = mkdtempSync(join(tmpdir(), "hub-moves-"));
  cleanup.push(() => rmSync(root, { force: true, recursive: true }));
  const db = await openCatalog(":memory:");
  cleanup.push(() => db.close());
  const profile = join(root, "Profile"),
    source = join(root, "Working", "Radio"),
    target = join(root, "Archive"),
    dest = join(target, "Radio");
  for (const path of [profile, join(source, "Design"), target])
    mkdirSync(path, { recursive: true });
  writeFileSync(join(source, "Design", "file.txt"), "version one");
  const [project] = db.importBatch([
    { title: "Radio", location: await inspectLocation(source, "folder"), status: "Active" },
  ]);
  const loc = project?.locations[0];
  if (!project || !loc) throw Error();
  const prompts = { authorize() {}, choose: async () => target, confirm: async () => true };
  const call = moveSession(db, profile);
  const added = await call({ action: "add", name: "Backup", statuses: ["Completed"] }, prompts);
  if (added.kind !== "places" || !added.places[0]) throw Error("No location");
  const id = added.places[0].location.id;
  const move = {
    action: "move",
    id,
    projectId: project.id,
    locationId: loc.id,
    expectedRevision: project.revision,
  };
  return { db, profile, source, target, dest, move, project, loc, prompts, call };
}
test("move only on native consent and preserve the existing link and history", async () => {
  const { db, source, dest, move, loc, prompts, call } = await fixture();
  expect(await call({ ...move, path: dest }, prompts)).toMatchObject({ reason: "invalid" });
  expect(await call(move, { ...prompts, confirm: async () => false })).toMatchObject({
    reason: "cancelled",
  });
  expect(existsSync(dest)).toBe(false);
  const moved = await call(move, prompts);
  expect(moved).toMatchObject({
    kind: "moved",
    project: { locations: [{ id: loc.id, path: dest }] },
  });
  expect(db.get(move.projectId)?.history.at(-1)?.location?.before?.path).toBe(source);
  expect(existsSync(source)).toBe(false);
  expect(readFileSync(join(dest, "Design", "file.txt"), "utf8")).toBe("version one");
  expect(await call(move, prompts)).toMatchObject({ reason: "changed" });
});

import { copyAcross, moveFolder } from "../packages/platform/moves";

test("destination preferences survive restart and forgetting a location keeps its files", async () => {
  const { db, profile, source, target, move, call, prompts } = await fixture();
  const again = moveSession(db, profile);
  expect(await again({ action: "list" }, prompts)).toMatchObject({
    places: [{ name: "Backup", statuses: ["Completed"] }],
  });
  expect(
    await again(
      { action: "edit", id: move.id, name: "SSD", statuses: ["Active", "Paused"] },
      prompts,
    ),
  ).toMatchObject({ places: [{ name: "SSD", statuses: ["Active", "Paused"] }] });
  expect(await call({ action: "remove", id: move.id }, prompts)).toMatchObject({ places: [] });
  expect(await call(move, prompts)).toMatchObject({ reason: "changed" });
  expect(existsSync(source) && existsSync(target)).toBe(true);
});

test("a collision during consent, a nested project and a junction each stop the move", async () => {
  const { db, source, dest, target, call, move, prompts } = await fixture();
  expect(
    await call(move, {
      ...prompts,
      confirm: async () => {
        mkdirSync(dest);
        return true;
      },
    }),
  ).toMatchObject({ reason: "collision" });
  rmSync(dest, { recursive: true });
  symlinkSync(target, join(source, "alias"), "junction");
  expect(await call(move, prompts)).toMatchObject({ reason: "unsafe" });
  db.importBatch([
    { title: "Design", location: await inspectLocation(join(source, "Design"), "folder") },
  ]);
  expect(await call(move, prompts)).toMatchObject({ reason: "overlap" });
  expect(existsSync(dest)).toBe(false);
  expect(existsSync(source)).toBe(true);
});
test("the question says when a project that was removed has a folder there too (B145)", async () => {
  const { db, source, call, move, prompts } = await fixture();
  const [inside] = db.importBatch([
    { title: "Design", location: await inspectLocation(join(source, "Design"), "folder") },
  ]);
  const asked: string[] = [];
  const no = async (_message: string, detail: string) => {
    asked.push(detail);
    return false;
  };
  expect(await call(move, { ...prompts, confirm: no })).toMatchObject({ reason: "overlap" });
  db.remove(inside?.id ?? "");
  // It's out of the way of the owner's move, whose question names it. An agent that asked for the
  // move hears only that the owner said no.
  const refused = await call(move, { ...prompts, confirm: no });
  expect(refused).toEqual({ kind: "error", reason: "cancelled" });
  expect(asked).toEqual([
    expect.stringContaining("“Design”, which you removed from Hub, has a folder there too."),
  ]);
  expect(await call(move, prompts)).toMatchObject({ kind: "moved" });
  // The other one is as it was, with the folder it had.
  expect(db.putBack(inside?.id ?? "")).toEqual(inside);
});
test("a revision change while confirming cannot move files", async () => {
  const { db, source, dest, call, move, prompts } = await fixture();
  expect(
    await call(move, {
      ...prompts,
      confirm: async () => {
        db.setLocation(
          {
            action: "detach",
            projectId: move.projectId,
            expectedRevision: move.expectedRevision,
            locationId: move.locationId,
          },
          null,
        );
        return true;
      },
    }),
  ).toMatchObject({ reason: "changed" });
  expect(existsSync(source) && !existsSync(dest)).toBe(true);
});
test("rename rolls back if the catalog transaction fails", async () => {
  const { loc, source, target, dest } = await fixture();
  await expect(
    moveFolder(loc, await inspectLocation(target, "folder"), {
      begin() {},
      commit() {
        throw Error("catalog");
      },
      finish() {},
    }),
  ).rejects.toThrow("catalog");
  expect(existsSync(source) && !existsSync(dest)).toBe(true);
});
test("cross-volume transfer verifies the copy before relinking and preserves new files", async () => {
  const { db, loc, source, target, dest, move } = await fixture();
  let finished = false;
  await expect(
    copyAcross(loc, await inspectLocation(target, "folder"), {
      begin() {},
      commit(next) {
        expect(readFileSync(join(dest, "Design", "file.txt"), "utf8")).toBe("version one");
        expect(existsSync(source)).toBe(true);
        db.setLocation(
          {
            action: "relink",
            projectId: move.projectId,
            expectedRevision: move.expectedRevision,
            locationId: loc.id,
          },
          next,
        );
        writeFileSync(join(source, "new.txt"), "concurrent");
      },
      finish() {
        finished = true;
      },
    }),
  ).rejects.toThrow();
  expect(db.get(move.projectId)?.locations[0]?.path).toBe(dest);
  expect(finished).toBe(false);
  expect(readFileSync(join(source, "new.txt"), "utf8")).toBe("concurrent");
});
test("cross-volume copy removes the original only after commit", async () => {
  const { loc, source, target, dest } = await fixture();
  let finished = false;
  await copyAcross(loc, await inspectLocation(target, "folder"), {
    begin() {},
    commit() {
      expect(existsSync(source)).toBe(true);
    },
    finish() {
      finished = true;
    },
  });
  expect(finished).toBe(true);
  expect(existsSync(source)).toBe(false);
  expect(readFileSync(join(dest, "Design", "file.txt"), "utf8")).toBe("version one");
});
test("failed cross-volume commit retains the source and the copy", async () => {
  const { loc, source, target, dest } = await fixture();
  await expect(
    copyAcross(loc, await inspectLocation(target, "folder"), {
      begin() {},
      commit() {
        throw Error("interrupted");
      },
      finish() {},
    }),
  ).rejects.toThrow("interrupted");
  for (const folder of [source, dest])
    expect(readFileSync(join(folder, "Design", "file.txt"), "utf8")).toBe("version one");
});
test("startup reports interrupted moves without resuming deletion", async () => {
  const { profile, db, source, dest, move, prompts } = await fixture();
  const note = { id: crypto.randomUUID(), source, destination: dest };
  writeFileSync(join(profile, "pending-move-v1.json"), JSON.stringify(note));
  const again = moveSession(db, profile);
  expect(await again({ action: "list" }, prompts)).toMatchObject({ notice: note });
  expect(await again(move, prompts)).toMatchObject({ reason: "recovery" });
  expect(await again({ action: "dismiss", id: note.id }, prompts)).toMatchObject({
    kind: "places",
  });
  expect(existsSync(source) && !existsSync(dest)).toBe(true);
});

test("a destination replaced after approval never receives files", async () => {
  const { target, source, dest, move, call, prompts } = await fixture();
  const { renameSync } = await import("node:fs");
  const result = await call(move, {
    ...prompts,
    confirm: async () => {
      renameSync(target, target + "-old");
      mkdirSync(target);
      return true;
    },
  });
  expect(result).toMatchObject({ reason: "changed" });
  expect(existsSync(source) && !existsSync(dest)).toBe(true);
});
test("a changed verified copy leaves the corresponding source intact", async () => {
  const { loc, source, target, dest } = await fixture();
  await expect(
    copyAcross(loc, await inspectLocation(target, "folder"), {
      begin() {},
      commit() {
        writeFileSync(join(dest, "Design", "file.txt"), "damaged");
      },
      finish() {},
    }),
  ).rejects.toThrow("changed");
  expect(readFileSync(join(source, "Design", "file.txt"), "utf8")).toBe("version one");
});
