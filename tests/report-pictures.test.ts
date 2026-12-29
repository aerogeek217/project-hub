import { createHash } from "node:crypto";
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { agentName, Sessions, workFailure } from "../apps/desktop/agents";
import { answerMs, evaluationRoot, pictureDesk } from "../apps/desktop/evaluation";
import type { Project } from "../packages/contracts";
import { release, toolsLevel } from "../packages/contracts/clients";
import { evaluationLimits } from "../packages/contracts/evaluation";
import { pictureResult, reportProblem } from "../packages/contracts/pictures";
import { image as imageShape } from "../packages/contracts/requests";
import { type Item, type WorkInput, workCommand } from "../packages/contracts/work";
import { refusalWords } from "../packages/core/clients";
import { imageNameRule } from "../packages/core/evaluation";
import {
  imageReferences,
  imagesWrong,
  keptOf,
  namedByHub,
  picturesOn,
  reportPictures,
  reportRefused,
} from "../packages/core/images";
import { Conflict } from "../packages/core/index";
import { folderKey } from "../packages/core/keys";
import { applyWork, WorkError, workspace } from "../packages/core/work";
import { callOwner } from "../packages/platform/channel";
import {
  openHubFolder,
  readEvaluationImage,
  saveHubImages,
  sweepEvaluationImages,
} from "../packages/platform/evaluation";
import { openCatalog } from "../packages/sqlite";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import { noDefault } from "./fixtures/levels";
import { chunk, png } from "./fixtures/pictures";
import {
  asBuilder,
  asCoordinator,
  bench,
  builder,
  fixture,
  issue,
  now,
} from "./fixtures/requirements";
import { removesAt } from "./fixtures/sweep";

/*
 * The pictures the owner adds to a bug they report (B64, step 3), from the window's channel to
 * the disk and the catalog. A synthetic home folder and catalog under the system temp folder only.
 */
const day = 86_400_000;
const undo: (() => unknown)[] = [];
afterEach(async () => {
  for (const step of undo.splice(0).reverse()) await step();
});
function temp() {
  const r = realpathSync.native(mkdtempSync(join(tmpdir(), "hub-report-")));
  undo.push(() => rmSync(r, { recursive: true, force: true }));
  return r;
}
/** A real JPEG and a real WebP of 3 × 2 pixels. */
const jpeg = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/wAALCAACAAMBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAABf/EABsQAAMAAgMAAAAAAAAAAAAAAAECAwQFADFR/9oACAEBAAA/ACN1auLt8qGNV4xShCTmxVVHgA65/9k=",
  "base64",
);
const webp = Buffer.from(
  "UklGRjQAAABXRUJQVlA4TCgAAAAvAkAAAC8gEEjaH3qN+RcQFPk/2vwHH0QCg0K2EeDQvQSncBH9j2MF",
  "base64",
);
/** A PNG whose header says another size than it has. */
function claims(width: number, height: number) {
  const bytes = png();
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}
/** A PNG that takes exactly this many bytes. */
const sized = (bytes: number) => png(0x80, bytes - png().length - 12);

/** A home folder, a catalog on disk with two projects, and the desk the window's channel asks. */
async function hub() {
  const home = temp();
  const profile = join(home, "profile");
  mkdirSync(profile);
  const root = evaluationRoot(home, "Project Hub");
  const path = join(profile, "catalog.sqlite");
  const store = await openCatalog(path);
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
  undo.push(async () => {
    desk.stop();
    await desk.place("missing", () => {});
    store.close();
  });
  const get = (id = p.id) => store.get(id) as Project;
  const owner = (action: WorkInput, requestId: string = crypto.randomUUID()) => {
    const cmd = { projectId: p.id, requestId, expectedRevision: get().revision, action };
    store.work(cmd, "desktop-owner");
    return requestId;
  };
  const folder = join(root, "DE");
  const bug = (id: string = crypto.randomUUID(), more: object = {}) => ({
    type: "report",
    id,
    projectId: p.id,
    title: "It hums at 50 Hz",
    description: "## Steps\n\nPlug it in.",
    pictures: [png()],
    ...more,
  });
  /** Reports a bug as the window does. Bytes come out of the bridge as plain arrays. */
  const report = (input: unknown, authorize?: () => void) => desk.request(input, authorize);
  const files = () => (existsSync(folder) ? readdirSync(folder).sort() : []);
  const item = (id: string) => workspace(get()).items.get(id) as Item;
  return {
    ...{ home, profile, path, root, folder, store, p, other, clock, desk },
    ...{ get, owner, bug, report, files, item },
  };
}
type Hub = Awaited<ReturnType<typeof hub>>;
/** A project from before each had a key. The catalog gives every new one a key. */
function unkeyed(): Project {
  const p = fixture();
  const { key: _key, ...fields } = p;
  const after = { title: p.title };
  return { ...fields, history: p.history.map((e) => ({ ...e, after })) } as Project;
}
/** The item in another state, as an answer in triage leaves it: past the rules of the write. */
function put(p: Project, id: string, more: Partial<Item>, at: Date): Project {
  const last = p.history.at(-1);
  const revision = p.revision + 1;
  const item = { ...(workspace(p).items.get(id) as Item), ...more, revision };
  const work = { type: "triage", item, triage: { outcome: "park" } };
  const entry = { ...last, revision, at: at.toISOString(), before: last?.after, work } as never;
  return { ...p, revision, history: [...p.history, entry] };
}
/** What the first eight characters of an ID make of a picture's name. */
const named = (id: string, n: number, end = "png") => `DE-report-${id.slice(0, 8)}-${n}.${end}`;
const refusedAs = (write: () => unknown) => {
  try {
    write();
  } catch (e) {
    if (e instanceof WorkError) return { reason: e.reason, ...(e.why ? { why: e.why } : {}) };
    if (e instanceof Conflict) return { conflict: e.why };
    throw e;
  }
  throw Error("Not refused");
};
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
/** Something to wait for, and what ends the wait. */
function gate() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
type Open = typeof fsp.open;
/** Does something before Hub makes its `n`th new file, or to the file it gets. */
function making(
  n: number,
  act: (path: string) => unknown,
  then?: (file: Awaited<ReturnType<Open>>) => void,
): Partial<typeof fsp> {
  const { open } = fsp;
  let made = 0;
  return {
    open: (async (path: string, flags: number, mode: number) => {
      const mine = mode !== undefined && ++made === n;
      if (mine) await act(path);
      const file = await open(path, flags, mode);
      if (mine) then?.(file);
      return file;
    }) as Open,
  };
}
/** Every call to the disk fails, to show that nothing asks it. */
const noDisk = () =>
  Object.fromEntries(
    ["lstat", "realpath", "mkdir", "open", "opendir", "lutimes"].map((name) => [
      name,
      () => Promise.reject(Error("the disk")),
    ]),
  ) as Partial<typeof fsp>;

test("a bug and its pictures are saved together, in the folder agents already use (B64)", async () => {
  const h = await hub();
  const id = crypto.randomUUID();
  const pictures = [png(1), jpeg, png(3), png(4)];
  const result = await h.report(h.bug(id, { pictures }));
  expect(pictureResult.parse(result)).toEqual(result);
  expect(result).toEqual({ type: "report", project: h.get() });
  const names = [named(id, 1), named(id, 2, "jpg"), named(id, 3), named(id, 4)];
  expect(h.files()).toEqual([...names].sort());
  // The bytes as they came, for the owner only where the system allows it.
  names.forEach((name, at) => {
    expect(readFileSync(join(h.folder, name)).equals(pictures[at] as Buffer), name).toBe(true);
    if (process.platform !== "win32")
      expect(statSync(join(h.folder, name)).mode & 0o777, name).toBe(0o600);
  });
  // It waits in triage as the owner's own report.
  expect(h.item(id)).toMatchObject({
    kind: "Issue",
    title: "It hums at 50 Hz",
    description: "## Steps\n\nPlug it in.",
    suggestion: "open",
    origin: "report",
    lane: "Later",
    stage: "To do",
  });
  expect(h.item(id)).not.toHaveProperty("creator");
  // The pictures are on the entry that made it, never on the item, and say nothing of where they are.
  const entry = h.get().history.at(-1);
  expect(entry).toMatchObject({ actor: "Owner", work: { type: "create" } });
  const images = entry?.work && "images" in entry.work ? entry.work.images : undefined;
  expect(images?.map(({ folder, name }) => [folder, name])).toEqual(names.map((n) => ["DE", n]));
  expect(h.item(id)).not.toHaveProperty("images");
  expect(JSON.stringify(result)).not.toContain(JSON.stringify(h.home).slice(1, -1));
  // Nothing else appeared, there or beside it.
  expect(readdirSync(h.root)).toEqual(["DE"]);
  expect(readdirSync(join(h.home, "Project Hub"))).toEqual(["_hub"]);
});

test("the window sees the owner's pictures by the bug's own ID, and is told when one has changed (B64)", async () => {
  const h = await hub();
  const id = crypto.randomUUID();
  await h.report(h.bug(id, { pictures: [png(1), jpeg] }));
  const read = (image: number, more: object = {}) =>
    h.desk.request({ type: "read", projectId: h.p.id, request: id, image, ...more });
  const second = await read(1);
  expect(second).toMatchObject({ picture: { type: "jpeg", width: 3, height: 2, changed: false } });
  if (!("picture" in second)) throw Error("No picture");
  expect(Buffer.from(second.picture.bytes).equals(jpeg)).toBe(true);
  // An agent, or anything else running as the owner, can write there.
  writeFileSync(join(h.folder, named(id, 1)), png(9));
  expect(await read(0)).toMatchObject({ picture: { changed: true, kept: "no" } });
  await expect(read(2)).rejects.toThrow(/^Unknown picture$/);
  await expect(read(0, { projectId: h.other.id })).rejects.toThrow(/^Unknown picture$/);
});

test("the channel takes a bug's text and bytes, and nothing that names a file or a place (B64)", async () => {
  const h = await hub();
  const good = h.bug();
  const five = [1, 2, 3, 4, 5].map((n) => png(n));
  for (const bad of [
    { pictures: five },
    { pictures: [] },
    { pictures: undefined },
    { pictures: png() },
    { pictures: [png().toString("base64")] },
    { pictures: [[...png()]] },
    { pictures: [png().buffer] },
    { pictures: [{ bytes: png(), name: "a.png" }] },
    { name: "a.png" },
    { path: h.home },
    { folder: "DE" },
    { digest: "a".repeat(64) },
    { images: [{ folder: "DE", name: "a.png", digest: "a".repeat(64) }] },
    { action: { type: "create" } },
    { kind: "Epic" },
    { id: "../../a" },
    { id: undefined },
    { title: "" },
    { title: "x".repeat(161) },
    { description: "x".repeat(8001) },
    { projectId: "" },
  ])
    await expect(h.report({ ...good, ...bad }), Object.keys(bad)[0]).rejects.toThrow(
      /^Invalid request$/,
    );
  await expect(h.report({ ...good, projectId: "missing" })).rejects.toThrow(/^Unknown project$/);
  // Not even an empty folder is made for any of them.
  expect(existsSync(join(h.home, "Project Hub"))).toBe(false);
  expect(h.get().revision).toBe(1);
  expect(await h.report(good)).toMatchObject({ project: { revision: 2 } });
});

const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');
test.each([
  ["an SVG", svg, "not-image"],
  ["a page", Buffer.from("<!doctype html><p>Hello"), "not-image"],
  ["a GIF", Buffer.from("GIF89a\x01\0\x01\0\0\0\0;", "latin1"), "not-image"],
  ["nothing", Buffer.alloc(0), "not-image"],
  ["a WebP, which the window saves anew first", webp, "not-image"],
  ["a PNG that ends early", png().subarray(0, -1), "not-image"],
  ["a PNG with something after its end", Buffer.concat([png(), svg]), "not-image"],
  ["a JPEG with something after its end", Buffer.concat([jpeg, svg]), "not-image"],
  [
    "an animated PNG",
    Buffer.concat([png().subarray(0, 33), chunk("acTL", Buffer.alloc(8)), png().subarray(33)]),
    "not-image",
  ],
  ["a PNG that says it is empty", claims(0, 1), "not-image"],
  ["one that says it is far too wide", claims(32_769, 1), "too-large"],
  ["one that says it has too many pixels", claims(6_000, 4_001), "too-large"],
  ["one over 4 MiB", sized(evaluationLimits.keepBytes + 1), "too-large"],
] as const)(
  "Hub refuses %s, says which one it was and saves nothing (B64)",
  async (_what, bytes, problem) => {
    const h = await hub();
    const good = png(7);
    expect(await h.report(h.bug(undefined, { pictures: [good, bytes] }))).toEqual({
      type: "report",
      problem,
      image: 1,
    });
    expect(existsSync(join(h.home, "Project Hub"))).toBe(false);
    expect(h.get().revision).toBe(1);
  },
);

test("a picture of exactly 4 MiB is taken, and can be kept (B64)", async () => {
  const h = await hub();
  const id = crypto.randomUUID();
  const bytes = sized(evaluationLimits.keepBytes);
  expect(bytes.length).toBe(4 * 1024 * 1024);
  expect(await h.report(h.bug(id, { pictures: [bytes] }))).toHaveProperty("project");
  const at = { projectId: h.p.id, request: id, image: 0 };
  const shown = await h.desk.request({ type: "read", ...at });
  if (!("picture" in shown)) throw Error("No picture");
  const { digest } = shown.picture;
  const keep = { type: "keep", id: crypto.randomUUID(), ...at, digest };
  expect(await h.desk.request(keep)).toHaveProperty("project");
});

test("no agent can add pictures, whatever it calls (B64)", async () => {
  const h = await hub();
  const sessions = new Sessions(
    h.store,
    async (ctx, method, input) => {
      if (method !== "work") throw Error("unexpected");
      try {
        const cmd = workCommand.parse(input);
        return { ok: true, project: h.store.work(cmd, ctx.holder ?? "owner", agentName(ctx)) };
      } catch (e) {
        return workFailure(e);
      }
    },
    Date.now,
    undefined,
    undefined,
    h.desk,
  );
  undo.push(() => sessions.close());
  const { secret } = await sessions.open({ type: "session", name: "Builder" });
  const call = (operation: string, payload: object) =>
    callOwner(secret, {
      schemaVersion: 1,
      requestId: crypto.randomUUID(),
      operation,
      payload,
      client: { version: release, tools: toolsLevel },
    }) as Promise<{ ok: boolean; why?: string }>;
  const id = crypto.randomUUID();
  // As good as Hub's own, down to the name.
  const images = reportPictures(h.p, id, [{ type: "png", digest: "a".repeat(64) }]);
  const action = { ...issue("Hum", {}, { suggest: true, origin: "report" }), images };
  const input = { projectId: h.p.id, requestId: id, expectedRevision: 1, action };
  expect(await call("desktop", { method: "work", input })).toMatchObject({
    ok: false,
    why: refusalWords.imagesInWork,
  });
  const text = { projectId: h.p.id, title: "Hum", scope: "x", acceptance: "y" };
  for (const operation of ["issue", "idea"])
    expect(
      await call(operation, { ...text, images: [{ name: "a.png" }] }),
      operation,
    ).toMatchObject({ ok: false, why: refusalWords.imagesElsewhere });
  // The window's channel isn't a method of the desktop, and `images` only gives the folder.
  const bug = JSON.parse(JSON.stringify(h.bug()));
  for (const [operation, payload] of [
    ["desktop", { method: "images", input: bug }],
    ["images", bug],
    ["report", bug],
  ] as const)
    expect(await call(operation, payload), operation).toMatchObject({ ok: false });
  expect(h.get().revision).toBe(1);
  // Nor does core take them from one, should Hub ever pass them on.
  const { images: _none, ...plain } = action;
  const cmd = { ...input, action: plain } as unknown;
  expect(refusedAs(() => h.store.work(cmd, "g/one", "Builder", undefined, images))).toEqual({
    reason: "forbidden",
    why: "Only the owner adds pictures to a bug. Describe what you saw in words.",
  });
  // The owner's own `work` takes none either: they come only from the desk that wrote them.
  expect(refusedAs(() => h.store.work({ ...input, action }, "desktop-owner"))).toEqual({
    reason: "invalid",
    why: "Only Hub names images in a write, from the files it read.",
  });
  expect(h.get().revision).toBe(1);
  expect(h.files()).toEqual([]);
});

test("core takes pictures only with the owner's bug, and only under the names Hub gives them (B64)", () => {
  const b = bench();
  const id = crypto.randomUUID();
  const digest = "a".repeat(64);
  const png = { type: "png", digest } as const;
  const images = reportPictures(b.state.p, id, [png, { type: "jpeg", digest }]);
  expect(images.map((i) => i.name)).toEqual([
    `PS-report-${id.slice(0, 8)}-1.png`,
    `PS-report-${id.slice(0, 8)}-2.jpg`,
  ]);
  const [first, second] = images as [(typeof images)[0], (typeof images)[0]];
  const report = { suggest: true, origin: "report", images };
  const write = (extra: object, more: object = {}) => {
    b.act(issue("Hum", more, { ...report, ...extra }), undefined, id);
  };
  const at = b.state.p.revision;
  for (const [what, extra, more] of [
    ["planned work", { origin: undefined, suggest: undefined }, {}],
    ["work nobody says is a report", { origin: undefined }, {}],
    ["an idea", { origin: "idea" }, {}],
    ["an epic", { suggest: undefined }, { kind: "Epic" }],
    ["an agent's report", { creator: builder }, {}],
    ["another bug's", { images: reportPictures(b.state.p, crypto.randomUUID(), [png]) }, {}],
    ["another project's", { images: [{ ...first, folder: "DE" }] }, {}],
    ["one in another place", { images: [second] }, {}],
    ["one an agent would name", { images: [{ ...first, name: "PS-1-after.png" }] }, {}],
    ["a side", { images: [{ ...first, side: "before" }] }, {}],
    ["a label", { images: [{ ...first, pair: "Hum" }] }, {}],
  ] as const)
    expect(
      refusedAs(() => write(extra, more)),
      what,
    ).toEqual({ reason: "invalid" });
  expect(b.state.p.revision).toBe(at);
  write({});
  expect(picturesOn(b.state.p, id)).toEqual({ on: id, images });
  // Without pictures nothing else is asked of what the owner adds, and the item says what it is.
  const idea = b.act(issue("A second voice", {}, { suggest: true, origin: "idea" }));
  expect(b.item(idea).origin).toBe("idea");
  expect(b.item(b.act(issue("Trim it")))).not.toHaveProperty("origin");
});

test("a link where the folder belongs is refused, and nothing is written behind it (B64)", async () => {
  const h = await hub();
  const outside = temp();
  const refused = { type: "report", problem: "refused" };
  mkdirSync(join(h.home, "Project Hub"));
  symlinkSync(outside, h.root, "junction");
  expect(await h.report(h.bug())).toEqual(refused);
  unlinkSync(h.root);
  mkdirSync(h.root);
  symlinkSync(outside, h.folder, "junction");
  expect(await h.report(h.bug())).toEqual(refused);
  // A link to nothing, and a file.
  unlinkSync(h.folder);
  symlinkSync(join(outside, "nowhere"), h.folder, "junction");
  expect(await h.report(h.bug())).toEqual(refused);
  unlinkSync(h.folder);
  writeFileSync(h.folder, "a file where the folder belongs");
  expect(await h.report(h.bug())).toEqual(refused);
  expect(readdirSync(outside)).toEqual([]);
  expect(h.get().revision).toBe(1);
  // The writer looks for itself, whoever made the folder.
  unlinkSync(h.folder);
  symlinkSync(outside, h.folder, "junction");
  const files = [{ name: "DE-report-1a2b3c4d-1.png", bytes: png() }];
  expect(await saveHubImages(h.root, "DE", files)).toEqual({ problem: "refused" });
  expect(readdirSync(outside)).toEqual([]);
  // And takes only what Hub itself would give it.
  for (const [root, key, name] of [
    [h.home, "DE", "a.png"],
    [h.root, "../DE", "a.png"],
    [h.root, "DE", "../a.png"],
    [h.root, "DE", "a.txt"],
    [h.root, "DE", ".a.png"],
    [h.root, "DE", "a:b.png"],
    [h.root, "DE", "CON.png"],
  ] as const)
    await expect(
      saveHubImages(root, key, [{ name, bytes: png() }]),
      `${key}/${name}`,
    ).rejects.toThrow();
});

test("a folder swapped for a link while Hub writes gets no picture (B64)", async () => {
  const h = await hub();
  const outside = temp();
  const aside = join(h.root, "aside");
  // Checked a moment ago, and a link by the time the second file is made. What was made there is
  // empty: Hub finds that it isn't in its folder before a picture goes in.
  const swap = making(2, () => {
    renameSync(h.folder, aside);
    symlinkSync(outside, h.folder, "junction");
  });
  const id = crypto.randomUUID();
  const bug = h.bug(id, { pictures: [png(1), png(2)] });
  expect(await during(swap, () => h.report(bug))).toEqual({ type: "report", problem: "refused" });
  for (const name of readdirSync(outside)) expect(statSync(join(outside, name)).size).toBe(0);
  expect(h.get().revision).toBe(1);
  // Nor did it delete anything by a path that leads elsewhere now.
  expect(readdirSync(aside)).toEqual([named(id, 1)]);
});

test("a folder or a file that something moves or links while Hub fills it gives no bug (B64)", async () => {
  const h = await hub();
  const outside = temp();
  const unwritable = { type: "report", problem: "unwritable" };
  /** Does something once Hub has looked at the empty file, and before the bytes are in. */
  const filling = (act: () => void) =>
    making(
      1,
      () => {},
      (file) => {
        const write = file.writeFile.bind(file);
        file.writeFile = async (...args: Parameters<typeof write>) => {
          act();
          await write(...args);
        };
      },
    );
  // A second name elsewhere: the cleanup leaves such a file alone for as long as it has two.
  const linked = h.bug();
  const [path, second] = [join(h.folder, named(linked.id, 1)), join(outside, "second.png")];
  const link = filling(() => linkSync(path, second));
  expect(await during(link, () => h.report(linked))).toEqual(unwritable);
  h.clock.now += 40 * day;
  const file = { path: `DE/${named(linked.id, 1)}`, reason: "not-plain" };
  expect(await h.desk.sweep()).toMatchObject({ removed: [], left: [file] });
  rmSync(second);
  expect(await h.desk.sweep()).toMatchObject({ removed: [`DE/${named(linked.id, 1)}`] });
  // The folder moved away takes the open file along. Windows doesn't let anybody move it then.
  if (process.platform !== "win32") {
    const moved = h.bug();
    const away = join(outside, "DE");
    const move = filling(() => renameSync(h.folder, away));
    expect(await during(move, () => h.report(moved))).toEqual(unwritable);
    expect(readFileSync(join(away, named(moved.id, 1))).equals(png())).toBe(true);
    expect(h.files()).toEqual([]);
  }
  expect(h.get().revision).toBe(1);
}, 30_000);

test("no picture goes into a file that something else has taken hold of (B64)", async () => {
  const h = await hub();
  const outside = temp();
  const problem = { type: "report", problem: "refused" };
  // Given a second name elsewhere, or replaced, before a byte is in it.
  const second = join(outside, "second.png");
  const linked = h.bug();
  const link = making(
    1,
    () => {},
    () => linkSync(join(h.folder, named(linked.id, 1)), second),
  );
  expect(await during(link, () => h.report(linked))).toEqual(problem);
  expect(statSync(second).size).toBe(0);
  const moved = h.bug();
  const path = join(h.folder, named(moved.id, 1));
  const replace = making(
    1,
    () => {},
    () => {
      renameSync(path, join(outside, "moved.png"));
      writeFileSync(path, "someone's file");
    },
  );
  // Windows lets nobody move a file that is open this way.
  if (process.platform !== "win32") {
    expect(await during(replace, () => h.report(moved))).toEqual(problem);
    expect(statSync(join(outside, "moved.png")).size).toBe(0);
    expect(readFileSync(path, "utf8")).toBe("someone's file");
  }
  // A folder on another device isn't the one Hub made.
  const { lstat } = fsp;
  const elsewhere = (async (at: string, options: { bigint: true }) => {
    const info = await lstat(at, options);
    if (at === h.folder) info.dev += 1n;
    return info;
  }) as unknown as typeof lstat;
  const before = h.files();
  const files = [{ name: "DE-report-1a2b3c4d-1.png", bytes: png() }];
  expect(await during({ lstat: elsewhere }, () => saveHubImages(h.root, "DE", files))).toEqual({
    problem: "refused",
  });
  expect(h.files()).toEqual(before);
  expect(h.get().revision).toBe(1);
});

test("Hub never writes over a file or through a link that has the name (B64)", async () => {
  const h = await hub();
  const taken = { type: "report", problem: "taken" };
  const outside = join(temp(), "elsewhere.png");
  await h.report(h.bug());
  const before = h.files();
  const revision = h.get().revision;
  const stands = async (put: (path: string) => void, still: (path: string) => void) => {
    const id = crypto.randomUUID();
    const path = join(h.folder, named(id, 2));
    const bug = h.bug(id, { pictures: [png(1), png(2)] });
    // There before Hub looks, and made between its look and its write.
    for (const early of [true, false]) {
      if (early) put(path);
      let tried = false;
      const meanwhile = making(2, () => {
        tried = true;
        if (!early) put(path);
      });
      expect(await during(meanwhile, () => h.report(bug))).toEqual(taken);
      // It doesn't even try where it sees one, since Windows could follow a link to nothing.
      expect(tried).toBe(!early);
      still(path);
      // The first picture was already there, and is gone again.
      expect(existsSync(join(h.folder, named(id, 1)))).toBe(false);
      rmSync(path, { recursive: true });
    }
    expect(existsSync(outside)).toBe(false);
    expect(h.files()).toEqual(before);
    expect(h.get().revision).toBe(revision);
    // The name is free now, and the same bug goes in.
    return bug;
  };
  const bug = await stands(
    (path) => writeFileSync(path, "someone's file"),
    (path) => expect(readFileSync(path, "utf8")).toBe("someone's file"),
  );
  await stands(
    (path) => mkdirSync(path),
    (path) => expect(readdirSync(path)).toEqual([]),
  );
  // Making a file link takes a right on Windows that not every owner has.
  if (process.platform !== "win32")
    await stands(
      (path) => symlinkSync(outside, path),
      (path) => expect(lstatSync(path).isSymbolicLink()).toBe(true),
    );
  expect(await h.report(bug)).toHaveProperty("project");
}, 30_000);

test("when the catalog refuses, Hub takes back what it wrote and nothing else (B64)", async () => {
  const h = await hub();
  await h.report(h.bug());
  writeFileSync(join(h.folder, "DE-1-before.png"), png(5));
  const before = h.files();
  const id = crypto.randomUUID();
  const bug = h.bug(id, { pictures: [png(1), png(2)] });
  const written: string[][] = [];
  const work = vi.spyOn(h.store, "work").mockImplementation(() => {
    written.push(h.files());
    throw Error("disk full");
  });
  expect(await h.report(bug)).toEqual({ type: "report", problem: "storage" });
  // They were all there by then, since the catalog comes last.
  expect(written).toEqual([[...before, named(id, 1), named(id, 2)].sort()]);
  expect(h.files()).toEqual(before);
  work.mockRestore();
  // The owner gives the project another key at that moment. Its pictures belong in another
  // folder from then on, so core refuses these.
  const { id: project, revision: expectedRevision } = h.get();
  const rekey = making(2, () =>
    h.store.save({
      version: 2,
      id: project,
      requestId: crypto.randomUUID(),
      expectedRevision,
      fields: { title: "Demo", key: "OS" },
    }),
  );
  expect(await during(rekey, () => h.report(bug))).toEqual({ type: "report", problem: "storage" });
  expect(h.get()).toMatchObject({ key: "OS", revision: expectedRevision + 1 });
  expect(h.files()).toEqual(before);
  // Once the catalog takes it, the same request goes through.
  expect(await h.report(bug)).toHaveProperty("project");
  expect(readdirSync(join(h.root, "OS"))).toEqual([
    `OS-report-${id.slice(0, 8)}-1.png`,
    `OS-report-${id.slice(0, 8)}-2.png`,
  ]);
}, 30_000);

test("while a file that Hub couldn't take back stays, only a new ID goes through (B64)", async () => {
  const h = await hub();
  const pictures = [png(1), png(2)];
  const bug = h.bug(undefined, { pictures });
  const work = vi.spyOn(h.store, "work").mockImplementation(() => {
    throw Error("disk full");
  });
  const { execPath } = process;
  try {
    // The process that deletes can't start.
    process.execPath = join(h.home, "none", "node");
    expect(await h.report(bug)).toEqual({ type: "report", problem: "storage" });
  } finally {
    process.execPath = execPath;
  }
  work.mockRestore();
  const left = [named(bug.id, 1), named(bug.id, 2)];
  expect(h.files()).toEqual(left);
  const taken = { type: "report", problem: "taken" };
  expect(await h.report(bug)).toEqual(taken);
  expect(h.files()).toEqual(left);
  // Under a new ID it goes in, once, since the first was never saved.
  const again = h.bug(undefined, { pictures });
  expect(await h.report(again)).toHaveProperty("project");
  expect([...workspace(h.get()).items.keys()]).toEqual([again.id]);
  expect(await h.report(bug)).toEqual(taken);
  // The cleanup takes what no bug names, and the old ID is free again.
  h.clock.now += 31 * day;
  expect(await h.desk.sweep()).toMatchObject({ removed: left.map((name) => `DE/${name}`) });
  expect(h.files()).toEqual([named(again.id, 1), named(again.id, 2)]);
  expect(await h.report(bug)).toHaveProperty("project");
}, 30_000);

test("a page that has gone while Hub wrote leaves no bug and no file (B64)", async () => {
  const h = await hub();
  for (const last of [0, 1]) {
    let asked = 0;
    const gone = () => {
      if (asked++ === last) throw Error("Invalid caller");
    };
    await expect(h.report(h.bug(), gone), String(last)).rejects.toThrow("Invalid caller");
    expect(asked).toBe(last + 1);
    expect(h.files()).toEqual([]);
  }
  expect(h.get().revision).toBe(1);
});

test("a write that fails halfway leaves no picture, whole or cut off (B64)", async () => {
  const h = await hub();
  const full = making(
    2,
    () => {},
    (file) => {
      file.writeFile = async () => {
        await file.write(png().subarray(0, 9));
        throw Object.assign(Error("no space"), { code: "ENOSPC" });
      };
    },
  );
  const bug = h.bug(undefined, { pictures: [png(1), png(2), png(3)] });
  const unwritable = { type: "report", problem: "unwritable" };
  expect(await during(full, () => h.report(bug))).toEqual(unwritable);
  expect(h.files()).toEqual([]);
  // What is on the disk isn't what Hub wrote: read back, it says so, and the bug isn't saved.
  // The file someone changed isn't Hub's to delete now. The cleanup takes it in time.
  const id = crypto.randomUUID();
  const { readFile } = fsp;
  const { lstat } = fsp;
  let changed = false;
  const path = join(h.folder, named(id, 2));
  const swapped = await during(
    {
      lstat: (async (...args: Parameters<typeof lstat>) => {
        // The first look at the first file once both are there: Hub reads them back.
        if (!changed && String(args[0]).endsWith(named(id, 1)) && existsSync(path)) {
          changed = true;
          // Hub knows its own file by its times, and on Windows those move in steps of up to 16 ms.
          const { mtimeNs } = lstatSync(path, { bigint: true });
          do writeFileSync(path, png(9));
          while (lstatSync(path, { bigint: true }).mtimeNs === mtimeNs);
        }
        return lstat(...args);
      }) as typeof lstat,
    },
    () => h.report(h.bug(id, { pictures: [png(1), png(2)] })),
  );
  expect(changed).toBe(true);
  expect(swapped).toEqual(unwritable);
  expect(h.files()).toEqual([named(id, 2)]);
  expect((await readFile(path)).equals(png(9))).toBe(true);
  expect(h.get().revision).toBe(1);
  h.clock.now += 29 * day;
  expect(await h.desk.sweep()).toMatchObject({ removed: [] });
  h.clock.now += 2 * day;
  expect(await h.desk.sweep()).toMatchObject({ removed: [`DE/${named(id, 2)}`] });
}, 30_000);

test("the same request again gives the first result, without the disk (B64)", async () => {
  const h = await hub();
  const id = crypto.randomUUID();
  const bug = h.bug(id, { pictures: [png(1), png(2)] });
  // Pressed twice: the second waits for the first, and there is one bug.
  const [first, twice] = await Promise.all([h.report(bug), h.report(bug)]);
  expect(first).toHaveProperty("project");
  expect(twice).toEqual(first);
  h.owner({ type: "comment", id, note: "Also on battery" });
  const revision = h.get().revision;
  const again = () => during(noDisk(), () => h.report(bug));
  expect(await again()).toEqual(first);
  // Also once the files have gone, which it doesn't put back.
  rmSync(h.folder, { recursive: true });
  expect(await again()).toEqual(first);
  // With other words or pictures it is another bug, which this ID can't be.
  for (const more of [
    { title: "It hums at 60 Hz" },
    { description: "" },
    { pictures: [png(2), png(1)] },
    { pictures: [png(1)] },
    { pictures: [png(1), png(2), png(3)] },
  ])
    expect(
      await during(noDisk(), () => h.report({ ...bug, ...more })),
      Object.keys(more)[0],
    ).toEqual({ type: "report", problem: "repeated" });
  // Nor can the ID of something that came in without pictures.
  const planned = h.owner(issue("Trim it"));
  expect(await h.report(h.bug(planned))).toEqual({ type: "report", problem: "repeated" });
  expect(h.files()).toEqual([]);
  expect(h.get().revision).toBe(revision + 1);
  expect([...workspace(h.get()).items.keys()]).toEqual([id, planned]);
});

test("each picture is flushed, and then the folder that names them (B64)", async () => {
  const h = await hub();
  const { open } = fsp;
  const flushed: string[] = [];
  let refuses = false;
  const watched = (async (path: string, flags: number, mode: number) => {
    const file = await open(path, flags, mode);
    const sync = file.sync.bind(file);
    file.sync = async () => {
      flushed.push(path);
      if (refuses && path === h.folder) throw Object.assign(Error("no"), { code: "EINVAL" });
      return sync();
    };
    return file;
  }) as Open;
  // A file system that can't do it for a folder is no reason to refuse the bug.
  for (refuses of [false, true]) {
    flushed.length = 0;
    const id = crypto.randomUUID();
    const bug = h.bug(id, { pictures: [png(1), png(2)] });
    expect(await during({ open: watched }, () => h.report(bug))).toHaveProperty("project");
    const files = [1, 2].map((n) => join(h.folder, named(id, n)));
    // Windows can't flush a folder, and Hub doesn't ask it to.
    expect(flushed).toEqual(process.platform === "win32" ? files : [...files, h.folder]);
  }
});

test.each([
  // Where it hangs, how many files there are by then, and how many got their bytes.
  ["making the first of two files", "make", 1, 0],
  ["writing the first of two files", "write", 1, 1],
  ["reading one back", "read", 2, 2],
] as const)(
  "a disk that hangs %s is given up on, does nothing more, and what it did is taken back (B64)",
  async (_what, where, files, full) => {
    const h = await hub();
    const { open } = fsp;
    const [waits, there] = [gate(), gate()];
    const [made, filled]: [string[], string[]] = [[], []];
    let hung = false;
    /** The disk does it, and its first answer takes too long. */
    const slowly = async (at: typeof where) => {
      if (hung || at !== where) return;
      hung = true;
      there.resolve();
      await waits.promise;
    };
    const slow = (async (path: string, flags: number, mode: number) => {
      const file = await open(path, flags, mode);
      if (path === h.folder) return file;
      if (mode === undefined) {
        await slowly("read");
        return file;
      }
      made.push(path);
      const write = file.writeFile.bind(file);
      file.writeFile = async (...args: Parameters<typeof write>) => {
        await write(...args);
        filled.push(path);
        await slowly("write");
      };
      await slowly("make");
      return file;
    }) as Open;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    undo.push(() => vi.useRealTimers());
    const bug = h.bug(undefined, { pictures: [png(1), png(2)] });
    await during({ open: slow }, async () => {
      const answer = h.report(bug);
      await there.promise;
      vi.advanceTimersByTime(answerMs);
      expect(await answer).toEqual({ type: "report", problem: "late" });
      expect(h.files()).toHaveLength(files);
      vi.useRealTimers();
      waits.resolve();
      await vi.waitFor(() => expect(h.files()).toEqual([]), { timeout: 15_000 });
    });
    // The owner has had their answer, so it neither made another file nor filled one.
    expect([made.length, filled.length]).toEqual([files, full]);
    expect(h.get().revision).toBe(1);
    expect(await h.report(bug)).toHaveProperty("project");
  },
  30_000,
);

test("a report waits for a cleanup that may still be deleting (B64)", async () => {
  const h = await hub();
  const saved = h.bug();
  const first = await h.report(saved);
  const { opendir } = fsp;
  const waits = gate();
  const slow = (async (...args: Parameters<typeof opendir>) => {
    await waits.promise;
    return opendir(...args);
  }) as typeof opendir;
  await during({ opendir: slow }, async () => {
    const cleaning = h.desk.sweep();
    const asked = h.report(h.bug());
    // One that went in before needs nothing of the disk, so it doesn't wait.
    expect(await h.report(saved)).toEqual(first);
    await new Promise((resolve) => setImmediate(resolve));
    expect(h.files()).toHaveLength(1);
    waits.resolve();
    expect(await cleaning).toMatchObject({ state: "swept" });
    expect(await asked).toHaveProperty("project");
  });
  expect(h.files()).toHaveLength(2);
});

test("when Hub's folder can't be used the owner can still report the bug without pictures (B64)", async () => {
  const h = await hub();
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
  const problem = "inside-project";
  expect(await h.report(h.bug())).toEqual({ type: "report", problem });
  expect(reportRefused(problem)).toBe(
    "Hub can't save pictures right now, because its picture folder lies inside a project's folder. You can still report the bug without pictures.",
  );
  expect(existsSync(join(h.home, "Project Hub"))).toBe(false);
  const id = h.owner(issue("Hum", {}, { suggest: true, origin: "report" }));
  expect(h.item(id)).toMatchObject({ suggestion: "open", origin: "report" });
});

test("a project without a key has its pictures under its own folder's name (B64)", async () => {
  const home = temp();
  const root = evaluationRoot(home, "Project Hub");
  let p = unkeyed();
  const catalog = {
    all: () => [p],
    get: (id: string) => (id === p.id ? p : null),
    work: (input: unknown, client: string, agent?: string, _check?: unknown, images?: object[]) => {
      const cmd = workCommand.parse(input);
      const action = { ...cmd.action, ...(images ? { images } : {}) };
      const full = workCommand.parse({ ...cmd, action });
      p = applyWork(p, full, client, new Date(), agent, noDefault);
      return p;
    },
    keep: () => p,
    kept: () => null,
  };
  const desk = pictureDesk({ root, catalog: catalog as never });
  const id = crypto.randomUUID();
  const bug = { type: "report", id, projectId: p.id, title: "Hum", pictures: [png()] };
  expect(await desk.request(bug)).toHaveProperty("project");
  const folder = `project-${p.id.slice(0, 8)}`;
  const name = `${folder}-report-${id.slice(0, 8)}-1.png`;
  expect(readdirSync(join(root, folder))).toEqual([name]);
  expect(
    await desk.request({ type: "read", projectId: p.id, request: id, image: 0 }),
  ).toMatchObject({ picture: { changed: false } });
  // No item has a key here, so an agent may call its own pictures what it likes, but not this.
  const why = `“${name}” is a name Hub gives the owner's own pictures. Save yours under another one.`;
  for (const one of [name, `${folder}-report-1.png`]) {
    expect(imagesWrong([{ name: one }]), one).toBe(why.replace(name, one));
    expect(imagesWrong([{ name: one.toUpperCase() }]), one).toContain("the owner's own pictures");
  }
  expect(imagesWrong([{ name: "after.png" }, { name: `${folder}-after.png` }])).toBeUndefined();
  const work = catalog.work(
    { projectId: p.id, requestId: crypto.randomUUID(), expectedRevision: 2, action: issue("Fix") },
    "o",
  );
  const on = [...workspace(work).items.keys()].at(-1) as string;
  const worker = { kind: "Agent", name: "Builder" };
  const act = (action: object, images?: object[]) =>
    catalog.work(
      { projectId: p.id, requestId: crypto.randomUUID(), expectedRevision: p.revision, action },
      "g/one",
      "Builder",
      undefined,
      images,
    );
  act({ type: "claim", id: on, worker });
  const review = { type: "review", id: on, note: "Ready" };
  const digest = "a".repeat(64);
  expect(refusedAs(() => act(review, [{ folder, name, digest }]))).toEqual({
    reason: "invalid",
    why,
  });
  act(review, [{ folder, name: "after.png", digest }]);
  // With a key the rule on names already keeps agents from these, and one that only looks alike is fine.
  expect(imagesWrong([{ name: named(id, 1) }], ["DE-1"])).toContain("must start with DE-1-");
  expect(imagesWrong([{ name: `DE-1-${named(id, 1)}` }], ["DE-1"])).toBeUndefined();
  expect(imagesWrong([{ name: "PROJECT-1-report-1.png" }], ["PROJECT-1"])).toBeUndefined();
});

test("every name Hub gives follows the rules for names, those of Windows too, and is one it reads and the cleanup knows (B64)", async () => {
  const root = evaluationRoot(temp(), "Project Hub");
  const pictures = [png(1), jpeg, png(3), png(4)];
  const checked = pictures.map((bytes, at) => ({
    type: at === 1 ? ("jpeg" as const) : ("png" as const),
    digest: createHash("sha256").update(bytes).digest("hex"),
  }));
  const before: Project[] = [];
  const after: Project[] = [];
  const all: string[] = [];
  // The longest key, ones Windows has as devices, and projects with only an ID.
  for (const [id, key] of [
    ["a", "ABCDEF"],
    ["b", "CON"],
    ["c", "COM1"],
    [crypto.randomUUID(), undefined],
    ["demo", undefined],
    ["-", undefined],
  ] as const) {
    const p = { ...(key ? fixture(key) : unkeyed()), id };
    const bug = crypto.randomUUID();
    const images = reportPictures(p, bug, checked);
    expect(new Set(images.map((i) => i.name)).size).toBe(4);
    expect(namedByHub(p, bug, images)).toBe(true);
    for (const image of images) {
      expect(imageNameRule(image.name), image.name).toBe(true);
      expect(imageShape.parse(image)).toEqual(image);
    }
    // Windows has no folder with the name of a device, so that project has none there.
    const folder = folderKey(p);
    if (process.platform === "win32" && ["CON", "COM1"].includes(folder)) continue;
    expect(await openHubFolder(root, folder, [])).toHaveProperty("path");
    const files = images.map(({ name }, at) => ({ name, bytes: pictures[at] as Buffer }));
    expect(await saveHubImages(root, folder, files)).toHaveProperty("undo");
    for (const [at, { name }] of images.entries())
      expect(await readEvaluationImage(root, folder, name), name).toMatchObject({
        type: checked[at]?.type,
      });
    all.push(...images.map(({ name }) => `${folder}/${name}`));
    const action = issue("Hum", {}, { suggest: true, origin: "report", images });
    const cmd = { projectId: id, requestId: bug, expectedRevision: p.revision, action };
    before.push(p);
    after.push(applyWork(p, workCommand.parse(cmd), "desktop-owner", new Date()));
  }
  const later = { now: () => Date.now() + 40 * day };
  // The cleanup knows them all as pictures of a bug, and takes them all when no bug names them.
  expect(await sweepEvaluationImages(root, after, later)).toMatchObject({ removed: [], left: [] });
  const swept = await sweepEvaluationImages(root, before, later);
  expect(swept.left).toEqual([]);
  expect(swept.removed.sort()).toEqual(all.sort());
}, 30_000);

test("the cleanup keeps a bug's pictures while it waits, is parked or is planned, and for a week after it has ended (B64)", async () => {
  const start = Date.UTC(2026, 11, 22, 12);
  const state = { p: fixture(), now: start };
  const write = (action: WorkInput, images?: object[], id: string = crypto.randomUUID()) => {
    state.now += 60_000;
    const cmd = workCommand.parse({
      projectId: state.p.id,
      requestId: id,
      expectedRevision: state.p.revision,
      action: images ? { ...action, images } : action,
    });
    state.p = applyWork(state.p, cmd, "desktop-owner", new Date(state.now));
    return id;
  };
  const answer = (id: string, more: Partial<Item>) => {
    state.now += 60_000;
    state.p = put(state.p, id, more, new Date(state.now));
  };
  const report = () => {
    const id = crypto.randomUUID();
    const images = reportPictures(state.p, id, [{ type: "png", digest: "a".repeat(64) }]);
    return write(issue("Hum", {}, { suggest: true, origin: "report" }), images, id);
  };
  /** Days from now until a bug's picture goes, or null while it stays. */
  const goes = (id: string) => {
    const name = `PS-report-${id.slice(0, 8)}-1.png`;
    const at = removesAt({ key: "PS", name, changedAt: start }, imageReferences([state.p]));
    return at === null ? null : (at - state.now) / day;
  };
  const edit = (id: string, stage: string) => {
    const {
      id: _id,
      revision: _r,
      lease: _l,
      suggestion: _s,
      origin: _o,
      ...fields
    } = workspace(state.p).items.get(id) as Item;
    write({ type: "edit", id, fields: { ...fields, stage } } as WorkInput);
  };
  const waits = report();
  state.now += 60 * day;
  expect(goes(waits)).toBeNull();
  // Before Hub had rules for triage, one moved to Done went on waiting: nobody had said what
  // becomes of it.
  answer(waits, { stage: "Done" });
  expect(workspace(state.p).items.get(waits)).toMatchObject({ stage: "Done", suggestion: "open" });
  expect(goes(waits)).toBeNull();
  answer(waits, { suggestion: "parked" });
  expect(goes(waits)).toBeNull();
  answer(waits, { suggestion: "open" });
  // Accepted as it is, it is over from then on.
  const done = report();
  answer(done, { stage: "Done" });
  state.now += 60 * day;
  write({ type: "accept", id: done });
  expect(workspace(state.p).items.get(done)?.stage).toBe("Done");
  expect(goes(done)).toBe(7);
  // Now the owner's move to Done accepts it in the same write.
  const moved = report();
  edit(moved, "Done");
  expect(workspace(state.p).items.get(moved)).toMatchObject({
    stage: "Done",
    suggestion: "accepted",
  });
  expect(goes(moved)).toBe(7);

  // Dropped, brought back, and planned.
  const bug = report();
  write({ type: "dismiss", id: bug });
  expect(goes(bug)).toBe(7);
  state.now += 2 * day;
  write({ type: "comment", id: bug, note: "Still put away" });
  expect(goes(bug)).toBeLessThan(5);
  write({ type: "accept", id: bug });
  expect(goes(bug)).toBeNull();
  state.now += 60 * day;
  expect(goes(bug)).toBeNull();
  // Done, and open again.
  edit(bug, "Doing");
  expect(goes(bug)).toBeNull();
  edit(bug, "Done");
  expect(goes(bug)).toBe(7);
  edit(bug, "To do");
  expect(goes(bug)).toBeNull();
  // Parked for later, for as long as it takes.
  answer(bug, { suggestion: "parked", lane: "Later" });
  state.now += 300 * day;
  expect(goes(bug)).toBeNull();

  // Merged into work, and that into other work: they stay for as long as the last of them goes on.
  const [target, last] = [write(issue("Quiet the supply")), write(issue("New supply"))] as const;
  const into = (id: string) => ({ suggestion: "dismissed", into: { type: "item", id } }) as const;
  answer(bug, into(target));
  expect(goes(bug)).toBeNull();
  answer(target, into(last));
  state.now += 60 * day;
  expect(goes(bug)).toBeNull();
  edit(last, "Done");
  expect(goes(bug)).toBe(7);
  edit(last, "To do");
  expect(goes(bug)).toBeNull();
  // Nothing says that a circle has ended.
  answer(last, into(bug));
  expect(goes(bug)).toBeNull();
  // One that became a requirement is put away as any other.
  answer(last, { suggestion: undefined, into: undefined });
  answer(bug, { suggestion: "dismissed", into: { type: "requirement", id: crypto.randomUUID() } });
  answer(waits, { suggestion: "dismissed" });
  for (const id of [bug, waits]) expect(goes(id)).toBeLessThanOrEqual(7);
  // Of another project's bugs, or with none, nothing changes.
  expect(imageReferences([fixture()])).toEqual([]);
});

test("a bug's pictures wait for a check of the work it is, and for a spot check of it (B64)", () => {
  const b = bench();
  b.state.coordinator = true;
  b.act({ type: "level", level: "delegated" });
  const id = crypto.randomUUID();
  const images = reportPictures(b.state.p, id, [{ type: "png", digest: "a".repeat(64) }]);
  b.act(issue("Hum", {}, { suggest: true, origin: "report", images }), undefined, id);
  b.act({ type: "accept", id });
  const goes = () => imageReferences([b.state.p])[0]?.resolvedAt;
  b.act({ type: "claim", id, worker: builder }, asBuilder);
  const request = b.act({ type: "review", id, note: "Ready", release: true }, asBuilder);
  expect(goes()).toBeUndefined();
  // Closed by an agent and picked for the owner to look at: for as long as it is on their list.
  b.state.pick = true;
  b.act({ type: "close", id, request, note: "Played it" }, asCoordinator);
  const closed = Date.parse(b.state.p.history.at(-1)?.at ?? "");
  expect(goes()).toBe(closed + 14 * day);
});

test("a merged bug's pictures wait for the checks of the work it went into (B64)", () => {
  const b = bench();
  b.state.coordinator = true;
  b.act({ type: "level", level: "delegated" });
  const id = crypto.randomUUID();
  const images = reportPictures(b.state.p, id, [{ type: "png", digest: "a".repeat(64) }]);
  b.act(issue("Hum", {}, { suggest: true, origin: "report", images }), undefined, id);
  const target = b.act(issue("Quiet the supply"));
  const into = { type: "item", id: target } as const;
  b.state.p = put(b.state.p, id, { suggestion: "dismissed", into }, now);
  const goes = () => imageReferences([b.state.p])[0]?.resolvedAt;
  b.act({ type: "claim", id: target, worker: builder }, asBuilder);
  const request = b.act({ type: "review", id: target, note: "Ready", release: true }, asBuilder);
  expect(goes()).toBeUndefined();
  // The spot check is on that work, and the bug itself never had a check.
  b.state.pick = true;
  b.act({ type: "close", id: target, request, note: "Played it" }, asCoordinator);
  const closed = Date.parse(b.state.p.history.at(-1)?.at ?? "");
  expect(goes()).toBe(closed + 14 * day);
});

test("the cleanup leaves a bug's files, and takes them a week after it was dropped (B64)", async () => {
  const h = await hub();
  const id = crypto.randomUUID();
  await h.report(h.bug(id, { pictures: [png(1), png(2)] }));
  // One that nobody names goes after thirty days, and these are older by then.
  writeFileSync(join(h.folder, "DE-9-before.png"), png(3));
  h.clock.now += 40 * day;
  expect(await h.desk.sweep()).toMatchObject({ removed: ["DE/DE-9-before.png"] });
  expect(h.files()).toEqual([named(id, 1), named(id, 2)]);
  h.owner({ type: "dismiss", id });
  h.clock.now = Date.now() + 6 * day;
  expect(await h.desk.sweep()).toMatchObject({ removed: [] });
  h.clock.now = Date.now() + 8 * day;
  expect(await h.desk.sweep()).toMatchObject({
    removed: [`DE/${named(id, 1)}`, `DE/${named(id, 2)}`],
  });
  expect(await h.desk.request({ type: "read", projectId: h.p.id, request: id, image: 0 })).toEqual({
    type: "read",
    problem: "gone",
  });
}, 30_000);

/** The owner's picture of a bug, shown and kept over the window's channel. */
async function keepFirst(h: Hub, request: string) {
  const at = { projectId: h.p.id, request, image: 0 };
  const shown = await h.desk.request({ type: "read", ...at });
  if (!("picture" in shown)) throw Error("No picture");
  const { digest } = shown.picture;
  const keep = { type: "keep", id: crypto.randomUUID(), ...at, digest };
  return { digest, result: await h.desk.request(keep), again: () => h.desk.request(keep) };
}

test("the owner keeps a picture of their bug, and a backup and a restore have it (B64)", async () => {
  const h = await hub();
  const id = crypto.randomUUID();
  await h.report(h.bug(id, { pictures: [png(1), png(2)] }));
  // Until then a backup has their names alone.
  const before = await saveBackup(h.path);
  const listed = (dir: string) =>
    JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")).artifacts;
  expect(listed(before)).toEqual([]);
  const { digest, result, again } = await keepFirst(h, id);
  expect(result).toHaveProperty("project");
  const image = { folder: "DE", name: named(id, 1) };
  expect(keptOf(h.get(), id, image)).toMatchObject({ request: id, artifact: digest, type: "png" });
  const revision = h.get().revision;
  // Sent again, or kept twice, it is one entry. The one kept still shows when the file has gone.
  expect(await again()).toHaveProperty("project");
  expect((await keepFirst(h, id)).result).toHaveProperty("project");
  expect(h.get().revision).toBe(revision);
  rmSync(h.folder, { recursive: true });
  expect((await keepFirst(h, id)).digest).toBe(digest);
  const saved = await saveBackup(h.path);
  expect(listed(saved)).toEqual([digest]);
  const restored = join(temp(), "restored");
  restoreBackup(saved, restored);
  const copy = await openCatalog(join(restored, "catalog.sqlite"));
  try {
    expect(copy.get(h.p.id)).toEqual(h.get());
    expect(Buffer.from(copy.kept(digest)?.bytes ?? []).equals(png(1))).toBe(true);
  } finally {
    copy.close();
  }
});

test("only the owner keeps one, and only one the bug itself came with (B64)", async () => {
  const h = await hub();
  const [bug, other] = [crypto.randomUUID(), crypto.randomUUID()] as const;
  await h.report(h.bug(bug, { pictures: [png(1)] }));
  await h.report(h.bug(other, { pictures: [png(2)] }));
  const plain = h.owner(issue("Trim it"));
  const picture = { folder: "DE", name: named(bug, 1), type: "png" } as const;
  const artifact = (await keepFirstDigest(h, bug)) as string;
  const kept = { request: bug, ...picture, artifact };
  const keep = (id: string, more: object = {}, as: { client: string; agent?: string } = asOwner) =>
    refusedAs(() =>
      applyWork(
        h.get(),
        workCommand.parse({
          projectId: h.p.id,
          requestId: crypto.randomUUID(),
          expectedRevision: h.get().revision,
          action: { type: "keep", id, kept: { ...kept, ...more } },
        }),
        as.client,
        new Date(),
        as.agent,
        noDefault,
      ),
    );
  for (const as of [asBuilder, asCoordinator])
    expect(keep(bug, {}, as)).toEqual({ reason: "forbidden" });
  // Of another item's `create`, by that item's ID or beside it, and one it didn't come with.
  const invalid = { reason: "invalid" };
  expect(keep(other)).toEqual(invalid);
  expect(keep(plain)).toEqual(invalid);
  expect(keep(plain, { request: plain })).toEqual(invalid);
  expect(keep(bug, { request: other })).toEqual(invalid);
  expect(keep(bug, { request: other, name: named(other, 1) })).toEqual(invalid);
  expect(keep(bug, { name: named(bug, 2) })).toEqual(invalid);
  expect(keep(bug, { folder: "WI" })).toEqual(invalid);
  // And the store the same, with the right bytes in hand.
  const cmd = (id: string) => ({
    projectId: h.p.id,
    requestId: crypto.randomUUID(),
    expectedRevision: h.get().revision,
    action: { type: "keep", id, kept },
  });
  expect(refusedAs(() => h.store.keep(cmd(other), png(1)))).toEqual(invalid);
  h.store.keep(cmd(bug), png(1));
  expect(refusedAs(() => h.store.keep(cmd(other), png(1)))).toEqual(invalid);
  // A request's pictures on the same item are kept by the request, as before.
  h.owner({ type: "accept", id: bug });
  const write = (action: object, images?: object[]) => {
    const requestId = crypto.randomUUID();
    const now = { projectId: h.p.id, requestId, expectedRevision: h.get().revision, action };
    h.store.work(now, "g/one", "Builder", undefined, images as never);
    return requestId;
  };
  write({ type: "claim", id: bug, worker: builder });
  const name = "DE-1-after.png";
  writeFileSync(join(h.folder, name), png(3));
  const read = await readEvaluationImage(h.root, "DE", name);
  if ("problem" in read) throw Error(read.problem);
  const digest = "a".repeat(64);
  const review = write({ type: "review", id: bug, note: "Ready" }, [
    { folder: "DE", name, digest },
  ]);
  expect(keep(bug, { name })).toEqual(invalid);
  expect((await keepFirst(h, review)).result).toHaveProperty("project");
  expect(keptOf(h.get(), review, { folder: "DE", name })?.request).toBe(review);
});
const asOwner = { client: "desktop-owner" };
const keepFirstDigest = async (h: Hub, request: string) => {
  const shown = await h.desk.request({ type: "read", projectId: h.p.id, request, image: 0 });
  return "picture" in shown ? shown.picture.digest : undefined;
};

test("everything that can go wrong has words, which say what is left to do and never where (B64)", () => {
  const said = reportProblem.options.map((problem) => reportRefused(problem));
  expect(new Set(said).size).toBe(said.length);
  for (const words of said) {
    expect(words).toMatch(/^Hub .*\.$/);
    expect(words).not.toMatch(/_hub|undefined|NaN/);
  }
  expect(reportRefused("too-large")).toBe(
    "Hub can't use this picture: it's over 4 MB, 24 megapixels or 32,768 pixels a side.",
  );
});
