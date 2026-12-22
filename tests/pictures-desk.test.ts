import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { agentName, Sessions, workFailure } from "../apps/desktop/agents";
import {
  cleanupTickMs,
  evaluationRoot,
  firstCleanupMs,
  pictureDesk,
} from "../apps/desktop/evaluation";
import type { Project } from "../packages/contracts";
import { reads, release, toolsLevel } from "../packages/contracts/clients";
import { evaluationLimits } from "../packages/contracts/evaluation";
import { type PictureResult, pictureResult } from "../packages/contracts/pictures";
import { type WorkInput, workCommand } from "../packages/contracts/work";
import { list } from "../packages/core";
import { dispatch, refusalWords } from "../packages/core/clients";
import { contextPages } from "../packages/core/context";
import { folderWords } from "../packages/core/images";
import { requests } from "../packages/core/requests";
import { workspace } from "../packages/core/work";
import { callOwner } from "../packages/platform/channel";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { NotKept } from "../packages/sqlite/pictures";
import { saveBackup } from "../packages/sqlite/recovery";
import { png } from "./fixtures/pictures";

/* B61, steps 4 and 5: a synthetic home folder and catalog under the system temp folder only. */
const day = 86_400_000;
const undo: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of undo.splice(0).reverse()) await f();
});
function temp() {
  const r = realpathSync.native(mkdtempSync(join(tmpdir(), "hub-desk-")));
  undo.push(() => rmSync(r, { recursive: true, force: true }));
  return r;
}
type Reply = Record<string, unknown> & {
  ok: boolean;
  reason?: string;
  why?: string;
  request?: { id: string; kind: string };
};
type Named = { name: string; side?: string; pair?: string };

/** A home folder, a catalog on disk with two projects, the desk and agents through Hub's channel. */
async function hub() {
  const home = temp();
  const profile = join(home, "profile");
  mkdirSync(profile);
  const root = evaluationRoot(home, "Project Hub");
  const store = await openCatalog(join(profile, "catalog.sqlite"));
  const project = (title: string, key: string) =>
    store.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title, key },
    });
  const p = project("Demo", "DE");
  const other = project("Wiring", "WI");
  const clock = { now: Date.now() };
  const desk = pictureDesk({ root, catalog: store, now: () => clock.now });
  const sessions = new Sessions(
    store,
    async (ctx, method, input) => {
      if (method !== "work") throw Error("unexpected");
      const cmd = workCommand.safeParse(input);
      if (!cmd.success) return { ok: false, reason: "invalid" };
      try {
        return { ok: true, project: store.work(cmd.data, ctx.holder ?? "owner", agentName(ctx)) };
      } catch (e) {
        return workFailure(e);
      }
    },
    Date.now,
    undefined,
    undefined,
    desk,
  );
  undo.push(async () => {
    desk.stop();
    sessions.close();
    // A revoked agent's connection closes before its turn ends: wait for that, then tidy up.
    await desk.place("missing");
    store.close();
  });
  const get = (id = p.id) => store.get(id) as Project;
  const owner = (action: WorkInput, requestId: string = crypto.randomUUID()) => {
    store.work(
      { projectId: p.id, requestId, expectedRevision: get().revision, action },
      "desktop-owner",
    );
    return requestId;
  };
  const issue = (title: string, more: object = {}) =>
    owner({ type: "create", fields: { kind: "Issue", title, ...more } });
  /** An agent with full access, or a grant on one project. */
  const agent = async (name = "Builder", scope?: { projectId?: string; write: boolean }) => {
    const { id, secret } = await sessions.open(
      scope
        ? { type: "grant", name, projectId: scope.projectId ?? p.id, write: scope.write }
        : { type: "session", name },
    );
    const call = (
      operation: string,
      payload: object = {},
      requestId: string = crypto.randomUUID(),
      more: object = {},
    ) =>
      callOwner(secret, {
        schemaVersion: 1,
        requestId,
        operation,
        payload: scope ? payload : { projectId: p.id, ...payload },
        client: { version: release, tools: toolsLevel },
        ...more,
      }) as Promise<Reply>;
    const review = (item: string, images?: Named[], requestId?: string, more: object = {}) =>
      call(
        "review",
        {
          id: item,
          expectedRevision: get().revision,
          note: "Ready",
          evidence: "8c1941c",
          verification: "Pass",
          remaining: "None",
          ...(images ? { images } : {}),
          ...more,
        },
        requestId,
      );
    const claim = (item: string) => call("claim", { id: item, expectedRevision: get().revision });
    return { id, call, review, claim };
  };
  const folder = join(root, "DE");
  const save = (name: string, bytes: Uint8Array = png()) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, name), bytes);
    return join(folder, name);
  };
  /** Whether a value holds the home folder's path, as JSON writes it. */
  const leaks = (value: unknown) =>
    JSON.stringify(value).includes(JSON.stringify(home).slice(1, -1));
  return {
    ...{ home, profile, root, folder, store, p, other, clock, desk, sessions },
    ...{ get, owner, issue, agent, save, leaks },
  };
}
type Hub = Awaited<ReturnType<typeof hub>>;
/** An issue Builder holds, and Builder. */
async function held(h: Hub, title = "Garage selection") {
  const id = h.issue(title);
  const builder = await h.agent();
  expect(await builder.claim(id)).toMatchObject({ ok: true });
  return { id, builder };
}
/** Runs with some of node:fs/promises replaced, to stand in for something else at the same moment. */
async function during<T>(replaced: Partial<typeof fsp>, run: () => Promise<T>) {
  const real = Object.fromEntries(Object.keys(replaced).map((k) => [k, Reflect.get(fsp, k)]));
  Object.assign(fsp, replaced);
  syncBuiltinESMExports();
  try {
    return await run();
  } finally {
    Object.assign(fsp, real);
    syncBuiltinESMExports();
  }
}
/** Does something once, the first time Hub opens a file. */
function whileReading(act: () => unknown): Partial<typeof fsp> {
  const { open } = fsp;
  let done = false;
  return {
    open: (async (...args: Parameters<typeof open>) => {
      if (!done) {
        done = true;
        await act();
      }
      return open(...args);
    }) as typeof open,
  };
}

test("an agent that may write is told its project's folder and the limits, and Hub makes it (B61)", async () => {
  const h = await hub();
  const full = await h.agent();
  const writer = await h.agent("Writer", { write: true });
  const told = {
    ok: true,
    folder: h.folder,
    limits: {
      count: 12,
      bytes: 16 * 1024 * 1024,
      side: 32_768,
      pixels: 24_000_000,
      nameLength: 120,
      types: ["png", "jpeg", "webp"],
    },
  };
  expect(existsSync(join(h.home, "Project Hub"))).toBe(false);
  expect(await writer.call("images")).toMatchObject(told);
  expect(readdirSync(h.root)).toEqual(["DE"]);
  expect(await full.call("images")).toMatchObject(told);
  // Another project only with full access; its folder is its own.
  expect(await full.call("images", { projectId: h.other.id })).toMatchObject({
    ok: true,
    folder: join(h.root, "WI"),
  });
  const elsewhere = await writer.call("images", { projectId: h.other.id });
  expect(elsewhere).toEqual({ ok: false, reason: "forbidden", why: refusalWords.otherProject });
  expect(await full.call("images", { projectId: "missing" })).toMatchObject({
    ok: false,
    reason: "unavailable",
  });
  expect(await writer.call("images", { path: "/tmp" })).toMatchObject({ reason: "invalid" });
  // It changes nothing in the catalog, so a paused agent is still told.
  const at = h.get().revision;
  expect(reads.has("images")).toBe(true);
  h.sessions.pause(true);
  expect(await writer.call("images")).toMatchObject(told);
  expect(h.get().revision).toBe(at);
});

test("a read-only grant learns no path, and no folder is made (B61)", async () => {
  const h = await hub();
  const reader = await h.agent("Reader", { write: false });
  const refused = { ok: false, reason: "forbidden", why: refusalWords.readOnly };
  expect(await reader.call("images")).toMatchObject(refused);
  const reply = await reader.review("DE-1", [{ name: "/etc/after.png" }]);
  expect(reply).toMatchObject(refused);
  expect([reply].some(h.leaks)).toBe(false);
  expect(existsSync(join(h.home, "Project Hub"))).toBe(false);
});

test("a revoked grant is not told the folder, though Hub was asked before (B61)", async () => {
  const h = await hub();
  const builder = await h.agent();
  const { mkdir } = fsp;
  const revoking = (async (...args: Parameters<typeof mkdir>) => {
    h.sessions.close(builder.id);
    return mkdir(...args);
  }) as typeof mkdir;
  const reply = await during({ mkdir: revoking }, () => builder.call("images"));
  expect(reply).toEqual({ ok: false, reason: "unavailable" });
});

test("a review and a question carry the pictures Hub read, and a reviewer sees their names (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  h.save("before.png", png(1));
  h.save("after.png", png(2));
  const images = [
    { name: "before.png", side: "before", pair: " Settings page " },
    { name: "after.png", side: "after", pair: "Settings page" },
  ];
  const asked = await builder.call("decide", {
    id,
    expectedRevision: h.get().revision,
    question: "Which looks right?",
    default: "I keep the first",
    options: [{ title: "Settings page" }],
    images,
  });
  expect(asked).toMatchObject({ ok: true, request: { kind: "decide" } });
  const sent = await builder.review(id, images);
  expect(sent).toMatchObject({ ok: true, request: { kind: "verify" } });
  for (const reply of [asked, sent]) {
    const named = requests(h.get()).get(reply.request?.id ?? "")?.raise.images;
    expect(named).toMatchObject([
      { folder: "DE", name: "before.png", side: "before", pair: "Settings page" },
      { folder: "DE", name: "after.png", side: "after", pair: "Settings page" },
    ]);
    expect(new Set(named?.map((i) => i.digest)).size).toBe(2);
    // By name, side and label: no folder, digest or path.
    const whole = await builder.call("requests", { id: reply.request?.id });
    expect(whole.request).toMatchObject({
      images: [
        { name: "before.png", side: "before", pair: "Settings page" },
        { name: "after.png", side: "after", pair: "Settings page" },
      ],
    });
    expect(JSON.stringify(whole)).not.toContain("digest");
  }
});

test("one picture Hub can't use refuses the whole write, with a reason for each (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  h.save("good.png");
  h.save("logo.png", Buffer.from("<svg/>"));
  h.save("twice.png");
  symlinkSync(join(h.folder, "good.png"), join(h.folder, "link.png"), "file");
  const at = h.get().revision;
  const review = async (images: Named[]) => {
    const reply = await builder.review(id, images);
    expect(reply).toMatchObject({ ok: false, reason: "invalid" });
    return reply.why;
  };
  expect(
    await review(["good.png", "none.png", "logo.png", "link.png"].map((name) => ({ name }))),
  ).toBe(
    `Hub can't use none.png: it isn't there. Hub can't use logo.png: it isn't a whole PNG, JPEG or WebP image, or it's animated. Hub can't use link.png: it's a link or not an ordinary file. Nothing was recorded. Fix them in ${h.folder} and send it again, or send it without them.`,
  );
  const { realpath } = fsp;
  const short = (async (path: string) =>
    path.endsWith("twice.png")
      ? join(h.folder, "another name.png")
      : realpath(path)) as typeof realpath;
  expect(await during({ realpath: short }, () => review([{ name: "twice.png" }]))).toContain(
    "that's another name for the file, such as a short one Windows makes; give the name the folder shows",
  );
  // What is wrong with the names alone says so without the disk, and gives no path.
  const { lstat } = fsp;
  const untouched = { lstat: (() => Promise.reject(Error("the disk"))) as typeof lstat };
  const names = await during(untouched, () => review([{ name: "x/a.png" }, { name: "a.gif" }]));
  expect(names).toBe(
    "Give each image's file name only, such as after.png, not its path. “a.gif” isn't a name Hub takes. Use a plain name of up to 120 characters ending in .png, .jpg, .jpeg or .webp. Nothing was recorded.",
  );
  expect(h.leaks(names)).toBe(false);
  expect(await review([{ name: "good.png", pair: "two\nlines" }])).toContain("holds a line break");
  expect(h.get().revision).toBe(at);
  // Without them, or fixed, the same review goes through.
  expect(await builder.review(id, [{ name: "good.png" }])).toMatchObject({ ok: true });
});

test("each way of naming images wrongly says how to do it right (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  h.save("a.png");
  const at = h.get().revision;
  const images = [{ name: "a.png" }];
  const expectedRevision = at;
  const ask = { id, expectedRevision, question: "Which?", default: "x" };
  const why = async (operation: string, payload: object) => {
    const reply = await builder.call(operation, payload);
    expect(reply, operation).toMatchObject({ ok: false, reason: "invalid" });
    return reply.why;
  };
  for (const option of [
    { title: "This", image: "a.png" },
    { title: "This", images },
  ])
    expect(await why("decide", { ...ask, options: [option] })).toBe(refusalWords.imagesInOption);
  for (const list of [
    "a.png",
    ["a.png"],
    [{ file: "a.png" }],
    [{ name: "a.png", side: "left" }],
    // A folder or a digest of its own.
    [{ name: "a.png", folder: "WI" }],
    [{ name: "a.png", digest: "a".repeat(64) }],
    Array.from({ length: 13 }, (_, i) => ({ name: `${i}.png` })),
  ])
    expect(await why("decide", { ...ask, images: list })).toBe(refusalWords.imageList);
  expect(await why("decide", { ...ask, image: "a.png" })).toBe(refusalWords.imageList);
  expect(await why("progress", { id, expectedRevision, note: "Going", images })).toBe(
    refusalWords.imagesElsewhere,
  );
  expect(await why("images", { images })).toBe(refusalWords.imagesElsewhere);
  const input = {
    requestId: crypto.randomUUID(),
    projectId: h.p.id,
    expectedRevision,
    action: { type: "review", id, note: "Ready", images },
  };
  expect(await why("desktop", { method: "work", input, projectId: undefined })).toBe(
    refusalWords.imagesInWork,
  );
  expect(h.get().revision).toBe(at);
  // `schema` says so before the agent tries.
  const { schema } = await builder.call("schema", { method: "work", projectId: undefined });
  const text = JSON.stringify(schema);
  expect(text).toContain("Not through work: name images with the review or decide tool.");
  expect(text).toContain("Not through work: only the owner keeps an image, in Hub's window.");
});

test("a folder Hub can't use says why, without saying where it is (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  const nothing = "Nothing was recorded. Send it again without images.";
  const said = async (words: string) => {
    const place = await builder.call("images");
    expect(place).toEqual({
      ok: false,
      reason: "unavailable",
      requestId: place.requestId,
      why: words,
    });
    const review = await builder.review(id, [{ name: "a.png" }]);
    expect(review).toMatchObject({ ok: false, reason: "invalid", why: `${words} ${nothing}` });
    expect([place, review].some(h.leaks)).toBe(false);
  };
  // A link where `_hub` belongs.
  mkdirSync(join(h.home, "Project Hub"));
  symlinkSync(temp(), h.root, "dir");
  await said(folderWords.refused);
  unlinkSync(h.root);
  // The home folder linked to the other project.
  const location = {
    id: crypto.randomUUID(),
    kind: "folder" as const,
    path: h.home,
    platform: process.platform,
    rootDevice: "1",
    device: "1",
    fileId: "1",
  };
  h.store.setLocation(
    { action: "attach", projectId: h.other.id, expectedRevision: 1, kind: "folder" },
    location,
  );
  await said(folderWords["inside-project"]);
  expect(existsSync(h.root)).toBe(false);
});

test("a retry returns the first result and never touches the disk, though the pictures have gone (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  h.save("after.png");
  const images = [{ name: "after.png", side: "after" }];
  const requestId = crypto.randomUUID();
  const at = h.get().revision;
  const send = () => builder.review(id, images, requestId, { expectedRevision: at });
  const first = await send();
  expect(first).toMatchObject({ ok: true, revision: at + 1 });
  h.owner({ type: "comment", id, note: "Looking" });
  rmSync(join(h.home, "Project Hub"), { recursive: true });
  const refuse = () => Promise.reject(Error("the disk"));
  const { lstat, realpath, mkdir, open } = fsp;
  const disk = {
    lstat: refuse as typeof lstat,
    realpath: refuse as typeof realpath,
    mkdir: refuse as typeof mkdir,
    open: refuse as typeof open,
  };
  expect(await during(disk, send)).toEqual(first);
  expect(existsSync(join(h.home, "Project Hub"))).toBe(false);
  expect(h.get().revision).toBe(at + 2);
  // The same ID for other pictures is another write.
  h.save("other.png");
  expect(
    await builder.review(id, [{ name: "other.png" }], requestId, { expectedRevision: at }),
  ).toMatchObject({ ok: false, reason: "conflict", cause: "replayed" });
  // Two at once are one write.
  const again = crypto.randomUUID();
  await builder.claim(id);
  const now = h.get().revision;
  const twice = await Promise.all(
    [1, 2].map(() => builder.review(id, [{ name: "other.png" }], again, { expectedRevision: now })),
  );
  expect(twice[0]).toMatchObject({ ok: true, revision: now + 1 });
  expect(twice[1]).toEqual(twice[0]);
});

test("a grant revoked, or agents paused, while Hub reads writes nothing (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  h.save("after.png");
  const at = h.get().revision;
  const review = () => builder.review(id, [{ name: "after.png" }]);
  expect(
    await during(
      whileReading(() => h.sessions.pause(true)),
      review,
    ),
  ).toEqual({
    ok: false,
    reason: "paused",
  });
  expect(h.get().revision).toBe(at);
  h.sessions.pause(false);
  expect(
    await during(
      whileReading(() => h.sessions.close(builder.id)),
      review,
    ),
  ).toEqual({
    ok: false,
    reason: "unavailable",
  });
  // The connection closes at once, so wait until Hub has read the file and its turn has ended.
  await h.desk.place("missing");
  expect(h.get().revision).toBe(at);
  const [last] = h.sessions.status().events;
  expect(last).toMatchObject({ action: "review", status: "Revoked" });
});

test("a project that changed while Hub read is a conflict, with its revision now (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  h.save("after.png");
  const at = h.get().revision;
  const change = () => h.owner({ type: "comment", id, note: "One more thing" });
  expect(
    await during(whileReading(change), () => builder.review(id, [{ name: "after.png" }])),
  ).toMatchObject({ ok: false, reason: "conflict", cause: "stale", revision: at + 1 });
  expect(workspace(h.get()).items.get(id)?.stage).toBe("Doing");
  expect(await builder.review(id, [{ name: "after.png" }])).toMatchObject({ ok: true });
});

test("without a desk Hub takes no pictures, and never writes ones it didn't read (B61)", async () => {
  const h = await hub();
  const { id } = await held(h);
  const at = h.get().revision;
  const grant = { client: "g/one", projectId: h.p.id, write: true, name: "Builder" };
  const send = (operation: string, payload: object, found?: Parameters<typeof dispatch>[3]) =>
    dispatch(
      h.store,
      grant,
      { schemaVersion: 1, requestId: crypto.randomUUID(), operation, payload },
      found,
    ) as Reply;
  const ask = {
    id,
    expectedRevision: at,
    question: "Which?",
    default: "x",
    images: [{ name: "a.png" }],
  };
  expect(send("images", {})).toMatchObject({ reason: "unavailable", why: refusalWords.images });
  expect(send("decide", ask)).toMatchObject({ reason: "invalid", why: refusalWords.images });
  // Given the folder instead of the images it asked for.
  expect(send("decide", ask, { folder: h.folder })).toMatchObject({ reason: "invalid" });
  expect(send("decide", { ...ask, id: "DE-99" })).toMatchObject({ reason: "unavailable" });
  expect(h.get().revision).toBe(at);
});

test("the folder's path goes nowhere but to the agent that may use it (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  h.save("after.png", png(3));
  expect(h.leaks(await builder.call("images"))).toBe(true);
  const sent = await builder.review(id, [{ name: "after.png", side: "after" }]);
  const request = sent.request?.id ?? "";
  const shown = await h.desk.request({ type: "read", projectId: h.p.id, request, image: 0 });
  const kept = await h.desk.request({
    type: "keep",
    id: crypto.randomUUID(),
    projectId: h.p.id,
    request,
    image: 0,
    digest: "picture" in shown ? shown.picture.digest : "",
  });
  expect(kept).toMatchObject({ type: "keep", project: { id: h.p.id } });
  const reader = await h.agent("Reader", { write: false });
  const outsider = await h.agent("Outsider", { write: true, projectId: h.other.id });
  const replies = [
    sent,
    shown,
    kept,
    ...(await Promise.all([
      builder.call("list"),
      builder.call("inspect", { id }),
      builder.call("requests"),
      builder.call("requests", { id: request }),
      builder.call("queue"),
      builder.call("standard"),
      builder.call("project"),
      builder.call("project", { since: 1 }),
      builder.call("projects", { projectId: undefined }),
      reader.call("list"),
      reader.call("images"),
      outsider.call("inspect", { id: "DE-1" }),
      outsider.review("DE-1", [{ name: "none.png" }]),
    ])),
    h.sessions.status(),
    [...contextPages(list(h.store).projects, { now: new Date() }).values()],
  ];
  expect(replies.map((r, i) => (h.leaks(r) ? i : -1)).filter((i) => i >= 0)).toEqual([]);
  // Nor in the catalog, a backup's catalog or an export.
  await exportCatalog(h.profile, join(h.home, "export"));
  const backup = await saveBackup(join(h.profile, "catalog.sqlite"));
  const files = [
    join(h.profile, "catalog.sqlite"),
    join(backup, "catalog.sqlite"),
    ...readdirSync(join(h.home, "export")).map((name) => join(h.home, "export", name)),
  ];
  for (const file of files) expect(readFileSync(file).includes("_hub"), file).toBe(false);
  // The other project's writer is told only its own folder.
  expect(await outsider.call("images")).toMatchObject({ folder: join(h.root, "WI") });
});

/** A Verify naming before.png and after.png, and the window's requests about them. */
async function checked(h: Hub) {
  const { id, builder } = await held(h);
  const bytes = { before: png(1), after: png(2) };
  h.save("before.png", bytes.before);
  h.save("after.png", bytes.after);
  const reply = await builder.review(id, [
    { name: "before.png", side: "before" },
    { name: "after.png", side: "after" },
  ]);
  const at = { projectId: h.p.id, request: reply.request?.id ?? "", image: 1 };
  const read = (more: object = {}) => h.desk.request({ type: "read", ...at, ...more });
  const shown = async (more: object = {}) => {
    const result = await read(more);
    if (!("picture" in result)) throw Error(JSON.stringify(result));
    return result.picture;
  };
  const keep = async (digest?: string, writeId: string = crypto.randomUUID(), more: object = {}) =>
    h.desk.request({
      type: "keep",
      id: writeId,
      ...at,
      digest: digest ?? (await shown()).digest,
      ...more,
    });
  const kept = (result: PictureResult) => "project" in result;
  return { id, builder, bytes, at, read, shown, keep, kept, file: join(h.folder, "after.png") };
}

test("the window gets a picture's bytes by its place, and is told when it has changed (B61)", async () => {
  const h = await hub();
  const c = await checked(h);
  const result = await c.read();
  expect(pictureResult.parse(result)).toEqual(result);
  const picture = await c.shown();
  expect(picture).toMatchObject({ type: "png", width: 2, height: 1, changed: false, kept: "no" });
  expect(Buffer.from(picture.bytes).equals(c.bytes.after)).toBe(true);
  // Bytes in a buffer of their own: nothing else crosses with them.
  expect(picture.bytes.constructor).toBe(Uint8Array);
  expect(picture.bytes.buffer.byteLength).toBe(c.bytes.after.length);
  expect(Object.keys(picture).sort()).toEqual([
    "bytes",
    "changed",
    "digest",
    "height",
    "kept",
    "type",
    "width",
  ]);
  expect(Buffer.from((await c.shown({ image: 0 })).bytes).equals(c.bytes.before)).toBe(true);
  // Written over: shown, and marked. Only touched, or written over with the same bytes: not marked.
  writeFileSync(c.file, png(9));
  expect(await c.shown()).toMatchObject({ changed: true });
  writeFileSync(c.file, c.bytes.after);
  utimesSync(c.file, new Date(0), new Date(0));
  expect(await c.shown()).toMatchObject({ changed: false });
  // Each reason comes as one the window can word.
  writeFileSync(c.file, "<svg/>");
  expect(await c.read()).toEqual({ type: "read", problem: "not-image" });
  rmSync(c.file);
  expect(await c.read()).toEqual({ type: "read", problem: "gone" });
  symlinkSync(join(h.folder, "before.png"), c.file, "file");
  expect(await c.read()).toEqual({ type: "read", problem: "refused" });
});

test("a request for no picture, or one that names a file or a path, rejects and says nothing (B61)", async () => {
  const h = await hub();
  const c = await checked(h);
  const read = { type: "read", ...c.at };
  const keep = { type: "keep", id: crypto.randomUUID(), ...c.at, digest: "a".repeat(64) };
  for (const bad of [
    undefined,
    null,
    {},
    { ...read, name: "after.png" },
    { ...read, folder: "DE" },
    { ...read, path: c.file },
    { ...read, image: "after.png" },
    { ...read, image: -1 },
    { ...read, image: 12 },
    { ...read, image: undefined },
    { ...keep, digest: undefined },
    { ...keep, digest: "A".repeat(64) },
    { ...keep, type: "clean" },
  ])
    await expect(h.desk.request(bad), JSON.stringify(bad)).rejects.toThrow(/^Invalid request$/);
  for (const unknown of [
    { ...read, projectId: "missing" },
    // Another project's request, or one that doesn't exist.
    { ...read, projectId: h.other.id },
    { ...read, request: crypto.randomUUID() },
    { ...read, image: 2 },
    { ...keep, image: 2 },
  ])
    await expect(h.desk.request(unknown), JSON.stringify(unknown)).rejects.toThrow(
      /^Unknown picture$/,
    );
});

test("Keep stores what was shown, once, and shows it when the original has gone (B61)", async () => {
  const h = await hub();
  const c = await checked(h);
  const at = h.get().revision;
  const writeId = crypto.randomUUID();
  const { digest } = await c.shown();
  // Another file by then, or none, isn't what the owner saw.
  writeFileSync(c.file, png(9));
  expect(await c.keep(digest)).toEqual({ type: "keep", problem: "changed" });
  rmSync(c.file);
  expect(await c.keep(digest)).toEqual({ type: "keep", problem: "gone" });
  writeFileSync(c.file, c.bytes.after);
  expect(h.get().revision).toBe(at);
  const first = await c.keep(digest, writeId);
  expect(c.kept(first)).toBe(true);
  expect(h.get().revision).toBe(at + 1);
  expect(h.get().history.at(-1)?.work).toMatchObject({
    type: "keep",
    item: { id: c.id },
    kept: { request: c.at.request, folder: "DE", name: "after.png", artifact: digest, type: "png" },
  });
  expect(h.get().history.at(-1)).toMatchObject({ actor: "Owner" });
  // A lost reply, a second click and two clicks at once keep it once.
  for (const again of [
    await c.keep(digest, writeId),
    await c.keep(digest),
    ...(await Promise.all([c.keep(digest), c.keep(digest)])),
  ])
    expect(again).toEqual({ type: "keep", project: h.get() });
  rmSync(join(h.home, "Project Hub"), { recursive: true });
  expect(await c.keep(digest, writeId)).toMatchObject({ type: "keep", project: { id: h.p.id } });
  expect(h.get().revision).toBe(at + 1);
  expect(await c.shown()).toMatchObject({ kept: "yes", changed: false, digest });
  expect(Buffer.from((await c.shown()).bytes).equals(c.bytes.after)).toBe(true);
  // The one that wasn't kept has gone.
  expect(await c.read({ image: 0 })).toEqual({ type: "read", problem: "gone" });
  await saveBackup(join(h.profile, "catalog.sqlite"));
});

test("a changed picture is kept as the owner saw it, and still says it changed (B61)", async () => {
  const h = await hub();
  const c = await checked(h);
  writeFileSync(c.file, png(9));
  const seen = await c.shown();
  expect(c.kept(await c.keep(seen.digest))).toBe(true);
  writeFileSync(c.file, png(10));
  expect(await c.shown()).toMatchObject({ digest: seen.digest, changed: true, kept: "yes" });
  // A page that still shows another one isn't told that it was kept.
  expect(await c.keep("b".repeat(64))).toEqual({ type: "keep", problem: "changed" });
});

test("a damaged kept picture is mended from the original, or said to be lost (B61)", async () => {
  const h = await hub();
  const c = await checked(h);
  const { digest } = await c.shown();
  const writeId = crypto.randomUUID();
  await c.keep(digest, writeId);
  const stored = join(h.profile, "artifacts", digest);
  const at = h.get().revision;
  const path = join(h.profile, "catalog.sqlite");
  for (const damage of [() => writeFileSync(stored, "damaged"), () => rmSync(stored)]) {
    damage();
    await expect(saveBackup(path)).rejects.toThrow();
    // Shown from `_hub`, and said to be damaged. The first write's own ID mends it too.
    expect(await c.shown()).toMatchObject({ digest, kept: "damaged" });
    expect(c.kept(await c.keep(digest, writeId))).toBe(true);
    expect(await c.shown()).toMatchObject({ digest, kept: "yes" });
    await saveBackup(path);
  }
  // The original has changed: it's shown, but it can't mend the copy.
  writeFileSync(stored, "damaged");
  writeFileSync(c.file, png(9));
  const other = await c.shown();
  expect(other).toMatchObject({ kept: "lost", changed: true });
  expect(await c.keep(other.digest)).toEqual({ type: "keep", problem: "lost" });
  // Or it has gone.
  rmSync(c.file);
  expect(await c.read()).toEqual({ type: "read", problem: "lost" });
  expect(await c.keep(digest)).toEqual({ type: "keep", problem: "lost" });
  expect(h.get().revision).toBe(at);
});

test("too big to keep, no room, and a page that went away keep nothing (B61)", async () => {
  const h = await hub();
  const c = await checked(h);
  const at = h.get().revision;
  writeFileSync(c.file, png(2, evaluationLimits.keepBytes));
  const big = await c.shown();
  expect(big.bytes.length).toBeGreaterThan(evaluationLimits.keepBytes);
  expect(await c.keep(big.digest)).toEqual({ type: "keep", problem: "too-large" });
  writeFileSync(c.file, c.bytes.after);
  const { digest } = await c.shown();
  // The page is asked after Hub has read the file, just before the write.
  const gone = () => {
    throw Error("Invalid caller");
  };
  const cmd = { type: "keep", id: crypto.randomUUID(), ...c.at, digest };
  await expect(h.desk.request(cmd, gone)).rejects.toThrow("Invalid caller");
  // Storage says when there is no room, by a rule of its own (tests/pictures.test.ts).
  const { keep } = h.store;
  Object.assign(h.store, {
    keep: () => {
      throw new NotKept("full");
    },
  });
  expect(await c.keep(digest)).toEqual({ type: "keep", problem: "full" });
  Object.assign(h.store, { keep });
  const artifacts = join(h.profile, "artifacts");
  writeFileSync(artifacts, "a file where the folder belongs");
  expect(await c.keep(digest)).toEqual({ type: "keep", problem: "storage" });
  rmSync(artifacts);
  expect(h.get().revision).toBe(at);
  expect(c.kept(await c.keep(digest))).toBe(true);
});

test("naming and cleaning take turns, so a picture named while a cleanup waits is kept (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  const old = h.save("old.png");
  const unnamed = h.save("unnamed.png");
  // By this clock both changed 30 days ago, so a cleanup now would take them.
  h.clock.now = Date.now() + 30 * day;
  let cleaning: Promise<unknown> = Promise.resolve();
  const reply = await during(
    // Asked for while Hub reads old.png, before the catalog names it.
    whileReading(() => {
      cleaning = h.desk.sweep();
    }),
    () => builder.review(id, [{ name: "old.png" }]),
  );
  expect(reply).toMatchObject({ ok: true });
  expect(await cleaning).toMatchObject({ state: "swept", removed: ["DE/unnamed.png"] });
  expect([existsSync(old), existsSync(unnamed)]).toEqual([true, false]);
  // The other way round: the picture has gone by the time its turn comes, and the review says so.
  await builder.claim(id);
  const late = h.save("late.png");
  h.clock.now = Date.now() + 30 * day;
  const [swept, refused] = await Promise.all([
    h.desk.sweep(),
    builder.review(id, [{ name: "late.png" }]),
  ]);
  expect(swept).toMatchObject({ removed: expect.arrayContaining(["DE/late.png"]) });
  expect(existsSync(late)).toBe(false);
  expect(refused.why).toContain("Hub can't use late.png: it isn't there.");
});

test("an agent told the folder while a cleanup runs still finds it there (B61)", async () => {
  const h = await hub();
  const builder = await h.agent();
  await builder.call("images");
  h.clock.now = Date.now() + 30 * day;
  const [swept, told] = await Promise.all([h.desk.sweep(), builder.call("images")]);
  expect(swept?.folders).toEqual(["DE"]);
  expect(told).toMatchObject({ ok: true, folder: h.folder });
  expect(existsSync(h.folder)).toBe(true);
});

test("a cleanup reads the catalog when its turn starts, and one that can't be read deletes nothing (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  const file = h.save("after.png");
  h.clock.now = Date.now() + 30 * day;
  const broken = {
    all: (): never => {
      throw Error("database disk image is malformed");
    },
  };
  const { all } = h.store;
  Object.assign(h.store, broken);
  await expect(h.desk.sweep()).rejects.toThrow("malformed");
  // Whole, but one project can't be read: the same.
  Object.assign(h.store, {
    all: () => all().map((row, i) => (i ? { ...row, history: null } : row)),
  });
  await expect(h.desk.sweep()).rejects.toThrow();
  expect(existsSync(file)).toBe(true);
  Object.assign(h.store, { all });
  // Work waiting behind it goes on, and the next cleanup sees what was named since it was asked for.
  const review = builder.review(id, [{ name: "after.png" }]);
  await vi.waitFor(() => expect(requests(h.get()).size).toBe(1));
  expect(await review).toMatchObject({ ok: true });
  expect(await h.desk.sweep()).toMatchObject({ state: "swept", removed: [] });
  expect(existsSync(file)).toBe(true);
});

test("cleanup runs half a minute after the start, then a day after the last one that worked (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  const needed = h.save("needed.png");
  await builder.review(id, [{ name: "needed.png" }]);
  // Weeks away: everything due goes in the first run, and an open check keeps its own.
  h.clock.now = Date.now() + 30 * day;
  const old = h.save("old.png");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  undo.push(() => vi.useRealTimers());
  const pass = (ms: number) => {
    h.clock.now += ms;
    vi.advanceTimersByTime(ms);
    // Whatever that started has ended once a later turn has.
    return h.desk.place("missing");
  };
  h.desk.start();
  await pass(firstCleanupMs - 1);
  expect(existsSync(old)).toBe(true);
  await pass(1);
  expect([existsSync(old), existsSync(needed)]).toEqual([false, true]);
  // Not again for a day, at the hourly look that follows it.
  const next = h.save("next.png");
  for (let hour = 1; hour <= 23; hour++) await pass(cleanupTickMs);
  expect(existsSync(next)).toBe(true);
  // The catalog can't be read that time: nothing goes, and the next look tries again.
  const { all } = h.store;
  Object.assign(h.store, {
    all: () => {
      throw Error("unreadable");
    },
  });
  await pass(cleanupTickMs);
  await pass(cleanupTickMs);
  expect(existsSync(next)).toBe(true);
  Object.assign(h.store, { all });
  await pass(cleanupTickMs);
  expect(existsSync(next)).toBe(false);
  // Asleep for three days, one look later.
  const slept = h.save("slept.png");
  h.clock.now += 3 * day;
  await pass(cleanupTickMs);
  expect(existsSync(slept)).toBe(false);
  // Stopped, also for one already asked for.
  const last = h.save("last.png");
  h.clock.now += 3 * day;
  const asked = h.desk.sweep();
  expect(vi.getTimerCount()).toBeGreaterThan(0);
  h.desk.stop();
  expect(vi.getTimerCount()).toBe(0);
  expect(await asked).toBeUndefined();
  await pass(3 * day);
  expect([existsSync(last), existsSync(needed)]).toEqual([true, true]);
});

test("a level-6 connector still works and is told it is outdated (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  const old = { client: { version: release, tools: 6 } };
  const outdated = { ok: true, outdated: true, hub: release, connector: release };
  expect(await builder.call("list", {}, undefined, old)).toMatchObject(outdated);
  const review = {
    id,
    expectedRevision: h.get().revision,
    note: "Ready",
    evidence: "8c1941c",
    verification: "Pass",
    remaining: "None",
  };
  expect(await builder.call("review", review, undefined, old)).toMatchObject({
    ...outdated,
    request: { kind: "verify" },
  });
});

test("a smoke run can't reach the owner's folder: main asks for the home folder once, and gives a smoke another (B61)", () => {
  const main = readFileSync("apps/desktop/main.ts", "utf8");
  expect(main.match(/getPath\("home"\)/g)).toHaveLength(1);
  expect(main).toMatch(
    /const ownHome = app\.getPath\("home"\);\nconst home = smoke\n\s+\? realpathSync\.native\(mkdtempSync\(join\(tmpdir\(\), "[^"]+"\)\)\)\n\s+: ownHome;/,
  );
  // The desk's only root comes from it, and a smoke run starts no cleanup.
  expect(main.match(/evaluationRoot\(/g)).toHaveLength(1);
  expect(main).toContain("evaluationRoot(home, title)");
  expect(main).toContain("if (!smoke) pictures.start();");
  expect(main.match(/homedir|USERPROFILE|process\.env\.HOME/g)).toBeNull();
  // The owner's home is named again only to see that nothing appeared there.
  expect(main.match(/\bownHome\b/g)).toHaveLength(5);
});
