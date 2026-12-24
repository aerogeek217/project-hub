import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { discoverySession } from "../apps/desktop/discovery";
import { manageLocation } from "../apps/desktop/locations";
import { details } from "../packages/core";
import { cached } from "../packages/core/discovery";
import { openCatalog } from "../packages/sqlite";

/*
 * A question of Hub's own stays open for as long as the owner reads it, and agents write all the
 * time (B141). Only what the question is about can take back the answer.
 */
let root = "";
let db: Awaited<ReturnType<typeof openCatalog>>;
let id = "";
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "untouched-"));
  for (const name of ["one", "two"]) mkdirSync(join(root, name));
  db = await openCatalog(":memory:");
  const requestId = crypto.randomUUID();
  id = db.save({ version: 2, requestId, expectedRevision: 0, fields: { title: "Radio" } }).id;
});
afterEach(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});
const now = () => {
  const p = db.get(id);
  if (!p) throw Error("The project is gone");
  return p;
};
/** An agent reports something, which has nothing to do with folders or repositories. */
const reports = () =>
  db.work(
    {
      ...{ projectId: id, requestId: crypto.randomUUID(), expectedRevision: now().revision },
      action: { type: "create", fields: { kind: "Issue", title: `Hum ${now().revision}` } },
    },
    "desktop-owner",
  );
const renamed = () =>
  db.save({
    ...{ version: 2, id, requestId: crypto.randomUUID(), expectedRevision: now().revision },
    fields: { ...details(now()), title: `${now().title} 2` },
  });
const links = (name: string, confirm: () => unknown, revision = now().revision) =>
  manageLocation(
    db,
    { projectId: id, expectedRevision: revision, action: "attach", kind: "folder" },
    {
      choose: async () => {
        reports();
        return join(root, name);
      },
      confirm: async () => {
        await confirm();
        return true;
      },
    },
  );

test("a folder is linked whatever agents write about issues meanwhile", async () => {
  const before = now().revision;
  reports();
  expect(await links("one", reports, before)).toMatchObject({ ok: true });
  expect(now().locations).toHaveLength(1);
  // What they wrote is there as well.
  expect(now().history.filter((e) => e.work)).toHaveLength(3);

  const locationId = now().locations[0]?.id;
  const { revision } = now();
  reports();
  const gone = { projectId: id, expectedRevision: revision, action: "detach", locationId };
  const yes = { choose: async () => undefined, confirm: async () => !!reports() };
  expect(await manageLocation(db, gone, yes)).toMatchObject({ ok: true });
  expect(now().locations).toEqual([]);
});

test("a folder isn't linked when its project's folders or name changed meanwhile", async () => {
  const seen = now().revision;
  // Somebody else links one while the question is open.
  const late = await links("one", async () =>
    expect(await links("two", () => {})).toMatchObject({ ok: true }),
  );
  expect(late).toMatchObject({ ok: false, reason: "conflict" });
  expect(await links("one", () => {}, seen)).toMatchObject({ ok: false, reason: "conflict" });
  const had = now().locations;
  expect(await links("one", renamed)).toMatchObject({ ok: false, reason: "conflict" });
  expect(now().locations).toEqual(had);
});

test("a repository is linked or unlinked whatever agents write meanwhile", async () => {
  const reply = { full_name: "demo/radio", private: false, default_branch: "main" };
  let during = () => {};
  const call = discoverySession(db, undefined, async () => {
    during();
    return Response.json({ ...reply, open_issues_count: 3, stargazers_count: 7 });
  });
  const ask = { authorize() {}, choose: async () => undefined, confirm: async () => !!reports() };
  const sync = () => ({
    ...{ action: "sync", projectId: id, revision: now().revision, repo: "demo/radio" },
  });
  during = reports;
  const first = sync();
  reports();
  expect(await call(first, ask)).toMatchObject({ kind: "project" });
  expect(cached(now())).toMatchObject({ repo: "demo/radio", stars: 7 });
  // The one before says nothing of the repository there is now.
  expect(await call(first, ask)).toMatchObject({ kind: "error", reason: "changed" });
  during = () => db.recordRemote(id, now().revision, null);
  expect(await call(sync(), ask)).toMatchObject({ kind: "error", reason: "changed" });
  expect(cached(now())).toBeNull();
  during = () => {};
  expect(await call(sync(), ask)).toMatchObject({ kind: "project" });
  const unlink = { action: "unlink", projectId: id, revision: now().revision };
  expect(await call(unlink, ask)).toMatchObject({ kind: "project" });
  expect(cached(now())).toBeNull();
});
