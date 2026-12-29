import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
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
import { z } from "zod";
import { agentName, Sessions, workFailure } from "../apps/desktop/agents";
import {
  answerMs,
  cleanupTickMs,
  evaluationRoot,
  firstCleanupMs,
  hubHome,
  pictureDesk,
} from "../apps/desktop/evaluation";
import type { Project } from "../packages/contracts";
import { reads, release, toolsLevel } from "../packages/contracts/clients";
import { evaluationLimits } from "../packages/contracts/evaluation";
import { type PictureResult, pictureResult } from "../packages/contracts/pictures";
import { type WorkInput, workCommand } from "../packages/contracts/work";
import { dispatch, refusalWords } from "../packages/core/clients";
import { imageHeader } from "../packages/core/evaluation";
import { folderWords } from "../packages/core/images";
import { requests } from "../packages/core/requests";
import { workspace } from "../packages/core/work";
import { callOwner } from "../packages/platform/channel";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { NotKept } from "../packages/sqlite/pictures";
import { saveBackup } from "../packages/sqlite/recovery";
import { chunk, photo, png, secrets } from "./fixtures/pictures";

/* B61, steps 4 and 5: a synthetic home folder and catalog under the system temp folder only. */
const day = 86_400_000;
const undo: (() => unknown)[] = [];
/** Runs every step, also after one throws, so nothing a test made is left behind. */
async function tidy(steps: (() => unknown)[]) {
  const errors: unknown[] = [];
  for (const step of steps.splice(0).reverse())
    try {
      await step();
    } catch (error) {
      errors.push(error);
    }
  if (errors.length) throw errors[0];
}
afterEach(() => tidy(undo));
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
const allowed = () => {};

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
    await desk.place("missing", allowed);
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

test("a grant revoked while it waits or while Hub looks gets no folder, and none is made for it (B61)", async () => {
  const h = await hub();
  const revoked = () => {
    throw Error("Inactive grant");
  };
  // Revoked before its turn came: the desk never touches the disk.
  await expect(h.desk.place(h.p.id, revoked)).rejects.toThrow("Inactive grant");
  const naming = {
    projectId: h.p.id,
    requestId: crypto.randomUUID(),
    item: "x",
    keys: [],
    named: [],
  };
  const run = vi.fn();
  await expect(h.desk.naming(naming, revoked, run)).rejects.toThrow("Inactive grant");
  expect(existsSync(join(h.home, "Project Hub"))).toBe(false);
  // Revoked while Hub made the folder: the desk itself keeps the path back, whatever the channel does.
  let asked = 0;
  const later = () => {
    if (asked++) revoked();
  };
  await expect(h.desk.place(h.p.id, later)).rejects.toThrow("Inactive grant");
  expect(asked).toBe(2);
  expect(run).not.toHaveBeenCalled();
  // Through the channel, waiting behind another agent's call.
  const first = await h.agent("First");
  const second = await h.agent("Second", { write: true, projectId: h.other.id });
  const stuck = hang();
  const one = stuck.during(() => first.call("images"));
  await stuck.reached();
  const two = second.call("images");
  await vi.waitFor(() => expect(h.sessions.status().events).toHaveLength(2));
  h.sessions.close(second.id);
  expect(await two).toEqual({ ok: false, reason: "unavailable" });
  stuck.release();
  expect(await one).toMatchObject({ ok: true });
  await h.desk.place("missing", allowed);
  expect(existsSync(join(h.root, "WI"))).toBe(false);
});

test("asking for the folder counts as no change; sending a review does (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  const changes = h.sessions.status().changes;
  await builder.call("images");
  expect(h.sessions.status().changes).toBe(changes);
  h.save("DE-1-after.png");
  await builder.review(id, [{ name: "none.png" }]);
  expect(h.sessions.status().changes).toBe(changes);
  await builder.review(id, [{ name: "DE-1-after.png" }]);
  expect(h.sessions.status().changes).toBe(changes + 1);
});

test("two agents in one folder can't take each other's pictures (B61)", async () => {
  const h = await hub();
  const [one, two] = [h.issue("Settings page"), h.issue("Garage door")];
  const [alice, bob] = [await h.agent("Alice"), await h.agent("Bob")];
  await alice.claim(one);
  await bob.claim(two);
  const at = h.get().revision;
  h.save("after.png", png(1));
  const refused = async (agent: typeof alice, item: string, name: string, better: string) => {
    // Refused by the name alone, before Hub opens a file, and without the folder's path.
    const reply = await during(noDisk(), () => agent.review(item, [{ name }]));
    expect(reply).toMatchObject({ ok: false, reason: "invalid" });
    expect(reply.why).toContain(`Save it as ${better}. Nothing was recorded.`);
    expect(h.leaks(reply)).toBe(false);
  };
  await refused(alice, one, "after.png", "DE-1-after.png");
  await refused(bob, two, "after.png", "DE-2-after.png");
  await refused(bob, two, "DE-1-after.png", "DE-2-after.png");
  expect(h.get().revision).toBe(at);
  h.save("DE-1-after.png", png(1));
  h.save("de-2-after.png", png(2));
  const sent = [
    await alice.review(one, [{ name: "DE-1-after.png" }]),
    await bob.review(two, [{ name: "de-2-after.png" }]),
  ];
  for (const [i, reply] of sent.entries()) {
    const shown = await h.desk.request({
      type: "read",
      projectId: h.p.id,
      request: reply.request?.id,
      image: 0,
    });
    if (!("picture" in shown)) throw Error("missing");
    expect(Buffer.from(shown.picture.bytes).equals(png(i + 1))).toBe(true);
    expect(shown.picture.changed).toBe(false);
  }
  // A question from a task may name it, or the issue the question lands on; nothing else.
  await alice.claim(one);
  const { key } = (await alice.call("task", {
    parent: one,
    title: "Migrate",
    expectedRevision: h.get().revision,
  })) as unknown as { key: string };
  expect(key).toBe("DE-3");
  h.save("DE-3-a.png");
  const ask = (name: string) =>
    alice.call("decide", {
      id: key,
      expectedRevision: h.get().revision,
      question: "Which?",
      default: "x",
      images: [{ name }],
    });
  expect(await ask("DE-3-a.png")).toMatchObject({ ok: true });
  expect(await ask("DE-1-after.png")).toMatchObject({ ok: true });
  expect((await ask("de-2-after.png")).why).toContain("Save it as DE-3-after.png.");
});

/** Every call to the disk fails, to show that nothing asks it. */
function noDisk(): Partial<typeof fsp> {
  const refuse = () => Promise.reject(Error("the disk"));
  return Object.fromEntries(
    ["lstat", "realpath", "mkdir", "open", "opendir", "lutimes"].map((name) => [name, refuse]),
  );
}
/** Disk calls that don't come back until they are released, as on a disk that hangs. */
function hang(call: "lstat" | "opendir" | "open" = "lstat", times = 1) {
  const real = Reflect.get(fsp, call) as (...args: unknown[]) => Promise<unknown>;
  const waiting: (() => void)[] = [];
  let asked = 0;
  let open = false;
  const slow = (...args: unknown[]) =>
    open || asked >= times
      ? real(...args)
      : new Promise((resolve, reject) => {
          asked++;
          waiting.push(() => real(...args).then(resolve, reject));
        });
  const release = () => {
    open = true;
    for (const go of waiting.splice(0)) go();
  };
  undo.push(release);
  return {
    release,
    /** Once `n` calls hang. */
    async reached(n = 1) {
      while (asked < n) await new Promise((resolve) => setImmediate(resolve));
    },
    during: <T>(run: () => Promise<T>) => during({ [call]: slow }, run),
  };
}
/** Stops the clock the desk waits by, and gives a way to let its time run out. */
function stopClock() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  undo.push(() => vi.useRealTimers());
  return () => vi.advanceTimersByTime(answerMs);
}
const realTimeout = setTimeout;
/** Gives whatever a released call still does real time to come to its end, and the desk its threads back. */
async function settle(h: Hub) {
  do await new Promise((resolve) => realTimeout(resolve, 100));
  while (await h.desk.place("missing", allowed));
}
const late = "Hub couldn't get to its picture folder in time";

test("a disk that hangs holds an agent up for a moment, and nothing is written when it comes back (B61)", async () => {
  expect(answerMs).toBe(20_000);
  const h = await hub();
  const { id, builder } = await held(h);
  const other = await h.agent("Other", { write: true, projectId: h.other.id });
  h.save("DE-1-after.png");
  const images = [{ name: "DE-1-after.png" }];
  const requestId = crypto.randomUUID();
  const sentAt = h.get().revision;
  const again = () => builder.review(id, images, requestId, { expectedRevision: sentAt });
  const sent = await again();
  await builder.claim(id);
  const at = h.get().revision;
  const timeUp = stopClock();
  // At the last step, when all that is left is to read the picture and write.
  const stuck = hang("open");
  await stuck.during(async () => {
    const first = builder.review(id, images);
    await stuck.reached();
    // A retry of a write that went through waits for nothing.
    expect(await again()).toEqual(sent);
    // A question asked behind it is held up as long, and no longer.
    timeUp();
    const reply = await first;
    expect(reply).toMatchObject({ ok: false, reason: "unavailable" });
    expect(reply.why).toBe(
      "Hub couldn't get to its picture folder in time: the disk may be slow, or a cleanup is still running. Nothing was recorded. Send it again in a moment, or without images and with what to look at in words.",
    );
    expect(await other.call("images")).toMatchObject({ ok: true, folder: join(h.root, "WI") });
  });
  expect(h.get().revision).toBe(at);
  stuck.release();
  await settle(h);
  expect(h.get().revision).toBe(at);
  // The desk itself never gives a write its pictures after that, whatever the channel would refuse.
  const run = vi.fn((found: unknown) => found);
  const second = hang("open");
  await second.during(async () => {
    const call = { projectId: h.p.id, requestId: crypto.randomUUID(), keys: [], named: images };
    const asked = h.desk.naming(call, allowed, run);
    await second.reached();
    timeUp();
    expect(await asked).toMatchObject({ late: true });
  });
  second.release();
  await settle(h);
  expect(run).toHaveBeenCalledTimes(1);
  expect(await builder.review(id, images)).toMatchObject({ ok: true });
  // The folder alone, asked for on a disk that hangs.
  const alone = hang();
  const place = await alone.during(async () => {
    const asked = builder.call("images");
    await alone.reached();
    timeUp();
    return asked;
  });
  expect(place).toMatchObject({ ok: false, reason: "unavailable" });
  expect(place.why).toBe(
    "Hub couldn't get to its picture folder in time: the disk may be slow, or a cleanup is still running. Try again in a moment, or describe what to look at in words.",
  );
});

test("Hub makes nothing for a turn it gave up on, and stops asking a disk that keeps hanging (B61)", async () => {
  const h = await hub();
  const builder = await h.agent();
  const timeUp = stopClock();
  const stuck = hang("lstat", 3);
  await stuck.during(async () => {
    // Each call that hangs may hold one of the few threads all of Hub reads files with.
    for (const n of [1, 2]) {
      const asked = builder.call("images");
      await stuck.reached(n);
      timeUp();
      expect(await asked).toMatchObject({ reason: "unavailable" });
    }
    // The third is refused at once: the clock stands still, and the disk isn't asked.
    expect((await builder.call("images")).why).toContain(late);
  });
  stuck.release();
  await settle(h);
  expect(existsSync(join(h.home, "Project Hub"))).toBe(false);
  // The disk is back.
  expect(await builder.call("images")).toMatchObject({ ok: true });
});

test("naming never overtakes a cleanup that may still be deleting (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  h.save("DE-1-after.png");
  const at = h.get().revision;
  const review = () => builder.review(id, [{ name: "DE-1-after.png" }]);
  const timeUp = stopClock();
  const stuck = hang("opendir");
  let cleaning: Promise<unknown> = Promise.resolve();
  const { naming } = h.desk;
  const waiting = vi.fn();
  await stuck.during(async () => {
    cleaning = h.desk.sweep();
    await stuck.reached();
    // Every call gets its reason, also ones asked after the first gave up.
    for (const _ of [1, 2, 3]) {
      const before = vi.getTimerCount();
      const asked = review();
      while (vi.getTimerCount() === before) await new Promise((r) => setImmediate(r));
      timeUp();
      const reply = await asked;
      expect(reply).toMatchObject({ ok: false, reason: "unavailable" });
      expect(reply.why).toContain(late);
    }
    // Nor does it start later: a turn given up on never asks for the grant or the disk.
    const call = { projectId: h.p.id, requestId: crypto.randomUUID(), keys: [], named: [] };
    const asked = naming(call, waiting, (found) => found);
    timeUp();
    expect(await asked).toMatchObject({ late: true });
  });
  stuck.release();
  expect(await cleaning).toMatchObject({ state: "swept" });
  await settle(h);
  expect(waiting).not.toHaveBeenCalled();
  expect(h.get().revision).toBe(at);
  expect(await review()).toMatchObject({ ok: true });
});

test("the window is answered though the disk hangs, and nothing is kept after that (B61)", async () => {
  const h = await hub();
  const c = await checked(h);
  const { digest } = await c.shown();
  const at = h.get().revision;
  const timeUp = stopClock();
  const hung = async (ask: () => Promise<PictureResult>) => {
    const stuck = hang();
    const result = await stuck.during(async () => {
      const asked = ask();
      await stuck.reached();
      timeUp();
      return asked;
    });
    stuck.release();
    await settle(h);
    return result;
  };
  expect(await hung(() => c.read())).toEqual({ type: "read", problem: "unreadable" });
  expect(await hung(() => c.keep(digest))).toEqual({ type: "keep", problem: "unreadable" });
  expect(h.get().revision).toBe(at);
  expect(c.kept(await c.keep(digest))).toBe(true);
});

test("a review and a question carry the pictures Hub read, and a reviewer sees their names (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  h.save("DE-1-before.png", png(1));
  h.save("DE-1-after.png", png(2));
  const images = [
    { name: "DE-1-before.png", side: "before", pair: " Settings page " },
    { name: "DE-1-after.png", side: "after", pair: "Settings page" },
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
      { folder: "DE", name: "DE-1-before.png", side: "before", pair: "Settings page" },
      { folder: "DE", name: "DE-1-after.png", side: "after", pair: "Settings page" },
    ]);
    expect(new Set(named?.map((i) => i.digest)).size).toBe(2);
    // By name, side and label: no folder, digest or path.
    const whole = await builder.call("requests", { id: reply.request?.id });
    expect(whole.request).toMatchObject({
      images: [
        { name: "DE-1-before.png", side: "before", pair: "Settings page" },
        { name: "DE-1-after.png", side: "after", pair: "Settings page" },
      ],
    });
    expect(JSON.stringify(whole)).not.toContain("digest");
  }
});

test("one picture Hub can't use refuses the whole write, with a reason for each (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  h.save("DE-1-good.png");
  h.save("DE-1-logo.png", Buffer.from("<svg/>"));
  h.save("DE-1-twice.png");
  symlinkSync(join(h.folder, "DE-1-good.png"), join(h.folder, "DE-1-link.png"), "file");
  const at = h.get().revision;
  const review = async (images: Named[]) => {
    const reply = await builder.review(id, images);
    expect(reply).toMatchObject({ ok: false, reason: "invalid" });
    return reply.why;
  };
  expect(
    await review(
      ["DE-1-good.png", "DE-1-none.png", "DE-1-logo.png", "DE-1-link.png"].map((name) => ({
        name,
      })),
    ),
  ).toBe(
    `Hub can't use DE-1-none.png: it isn't there. Hub can't use DE-1-logo.png: it isn't a whole PNG, JPEG or WebP image, or it's animated. Hub can't use DE-1-link.png: it's a link or not an ordinary file. Nothing was recorded. Fix them in ${h.folder} and send it again, or send it without them.`,
  );
  const { realpath } = fsp;
  const short = (async (path: string) =>
    path.endsWith("DE-1-twice.png")
      ? join(h.folder, "another name.png")
      : realpath(path)) as typeof realpath;
  expect(await during({ realpath: short }, () => review([{ name: "DE-1-twice.png" }]))).toContain(
    "that's another name for the file, such as a short one Windows makes; give the name the folder shows",
  );
  // What is wrong with the names alone says so without the disk, and gives no path.
  const { lstat } = fsp;
  const untouched = { lstat: (() => Promise.reject(Error("the disk"))) as typeof lstat };
  const names = await during(untouched, () => review([{ name: "x/a.png" }, { name: "a.gif" }]));
  expect(names).toBe(
    "Give each image's file name only, such as DE-1-after.png, not its path. “a.gif” isn't a name Hub takes. Use a plain name of up to 120 characters ending in .png, .jpg, .jpeg or .webp. Nothing was recorded.",
  );
  expect(h.leaks(names)).toBe(false);
  expect(await review([{ name: "DE-1-good.png", pair: "two\nlines" }])).toContain(
    "holds a line break",
  );
  // However long, or with what no contract takes: its own reason, and never a bare failure.
  for (const name of [`DE-1-${"x".repeat(300)}.png`, "DE-1-a\u{E0002}b.png"])
    expect(await review([{ name }])).toContain("isn't a name Hub takes");
  expect(h.get().revision).toBe(at);
  // Without them, or fixed, the same review goes through.
  expect(await builder.review(id, [{ name: "DE-1-good.png" }])).toMatchObject({ ok: true });
});

test("each way of naming images wrongly says how to do it right (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  h.save("DE-1-a.png");
  const at = h.get().revision;
  const images = [{ name: "DE-1-a.png" }];
  const expectedRevision = at;
  const ask = { id, expectedRevision, question: "Which?", default: "x" };
  const why = async (operation: string, payload: object) => {
    const reply = await builder.call(operation, payload);
    expect(reply, operation).toMatchObject({ ok: false, reason: "invalid" });
    return reply.why;
  };
  for (const option of [
    { title: "This", image: "DE-1-a.png" },
    { title: "This", images },
  ])
    expect(await why("decide", { ...ask, options: [option] })).toBe(refusalWords.imagesInOption);
  for (const list of [
    "DE-1-a.png",
    ["DE-1-a.png"],
    [{ file: "DE-1-a.png" }],
    [{ name: "DE-1-a.png", side: "left" }],
    // A folder or a digest of its own.
    [{ name: "DE-1-a.png", folder: "WI" }],
    [{ name: "DE-1-a.png", digest: "a".repeat(64) }],
    Array.from({ length: 13 }, (_, i) => ({ name: `${i}.png` })),
  ])
    expect(await why("decide", { ...ask, images: list })).toBe(refusalWords.imageList);
  expect(await why("decide", { ...ask, image: "DE-1-a.png" })).toBe(refusalWords.imageList);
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
    const review = await builder.review(id, [{ name: "DE-1-a.png" }]);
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
  h.save("DE-1-after.png");
  const images = [{ name: "DE-1-after.png", side: "after" }];
  const requestId = crypto.randomUUID();
  const at = h.get().revision;
  const send = () => builder.review(id, images, requestId, { expectedRevision: at });
  const first = await send();
  expect(first).toMatchObject({ ok: true, revision: at + 1 });
  h.owner({ type: "comment", id, note: "Looking" });
  rmSync(join(h.home, "Project Hub"), { recursive: true });
  expect(await during(noDisk(), send)).toEqual(first);
  expect(existsSync(join(h.home, "Project Hub"))).toBe(false);
  expect(h.get().revision).toBe(at + 2);
  // The same ID for other pictures is another write.
  h.save("DE-1-other.png");
  expect(
    await builder.review(id, [{ name: "DE-1-other.png" }], requestId, { expectedRevision: at }),
  ).toMatchObject({ ok: false, reason: "conflict", cause: "replayed" });
  // Two at once are one write.
  const again = crypto.randomUUID();
  await builder.claim(id);
  const now = h.get().revision;
  const twice = await Promise.all(
    [1, 2].map(() =>
      builder.review(id, [{ name: "DE-1-other.png" }], again, { expectedRevision: now }),
    ),
  );
  expect(twice[0]).toMatchObject({ ok: true, revision: now + 1 });
  expect(twice[1]).toEqual(twice[0]);
  // Also when the file has gone by the time the second one's turn comes.
  await builder.claim(id);
  const file = h.save("DE-1-last.png");
  const last = crypto.randomUUID();
  const then = h.get().revision;
  const { open } = fsp;
  const taking = (async (...args: Parameters<typeof open>) => {
    const opened = await open(...args);
    if (args[0] === file) renameSync(file, join(h.home, "taken.png"));
    return opened;
  }) as typeof open;
  const both = await during({ open: taking }, () =>
    Promise.all(
      [1, 2].map(() =>
        builder.review(id, [{ name: "DE-1-last.png" }], last, { expectedRevision: then }),
      ),
    ),
  );
  expect(both[0]).toMatchObject({ ok: true, revision: then + 1 });
  expect(both[1]).toEqual(both[0]);
});

test("a grant revoked, or agents paused, while Hub reads writes nothing (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  h.save("DE-1-after.png");
  const at = h.get().revision;
  const review = () => builder.review(id, [{ name: "DE-1-after.png" }]);
  expect(
    await during(
      whileReading(() => h.sessions.pause(true)),
      review,
    ),
  ).toMatchObject({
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
  await h.desk.place("missing", allowed);
  expect(h.get().revision).toBe(at);
  const [last] = h.sessions.status().events;
  expect(last).toMatchObject({ action: "review", status: "Revoked" });
});

test("a project that changed while Hub read is a conflict, with its revision now (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  h.save("DE-1-after.png");
  const at = h.get().revision;
  const change = () => h.owner({ type: "comment", id, note: "One more thing" });
  expect(
    await during(whileReading(change), () => builder.review(id, [{ name: "DE-1-after.png" }])),
  ).toMatchObject({ ok: false, reason: "conflict", cause: "stale", revision: at + 1 });
  expect(workspace(h.get()).items.get(id)?.stage).toBe("Doing");
  expect(await builder.review(id, [{ name: "DE-1-after.png" }])).toMatchObject({ ok: true });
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
    images: [{ name: "DE-1-a.png" }],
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
  h.save("DE-1-after.png", png(3));
  expect(h.leaks(await builder.call("images"))).toBe(true);
  const sent = await builder.review(id, [{ name: "DE-1-after.png", side: "after" }]);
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
      outsider.review("DE-1", [{ name: "DE-1-none.png" }]),
    ])),
    h.sessions.status(),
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
async function checked(h: Hub, bytes = { before: png(1), after: png(2) }) {
  const { id, builder } = await held(h);
  h.save("DE-1-before.png", bytes.before);
  h.save("DE-1-after.png", bytes.after);
  const reply = await builder.review(id, [
    { name: "DE-1-before.png", side: "before" },
    { name: "DE-1-after.png", side: "after" },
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
  return {
    id,
    builder,
    bytes,
    at,
    read,
    shown,
    keep,
    kept,
    file: join(h.folder, "DE-1-after.png"),
  };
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
  symlinkSync(join(h.folder, "DE-1-before.png"), c.file, "file");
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
    { ...read, name: "DE-1-after.png" },
    { ...read, folder: "DE" },
    { ...read, path: c.file },
    { ...read, image: "DE-1-after.png" },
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
    kept: {
      request: c.at.request,
      folder: "DE",
      name: "DE-1-after.png",
      artifact: digest,
      type: "png",
    },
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

test.each(["png", "jpeg", "webp"] as const)(
  "a %s is kept without what doesn't show in it, and is still the one that was sent (B212)",
  async (type) => {
    const h = await hub();
    const c = await checked(h);
    const hides = (bytes: Uint8Array) =>
      secrets.filter((word) => Buffer.from(bytes).toString("latin1").includes(word));
    const { files, pixels } = photo();
    const [sent, other] = [files[type], photo(3).files[type]];
    // An agent writes a photo over the picture that it sent.
    writeFileSync(c.file, sent);
    const { digest } = await c.shown();
    expect(hides(sent)).toEqual(expect.arrayContaining(["52.5200 N", "PocketCam 9"]));
    const writeId = crypto.randomUUID();
    expect(c.kept(await c.keep(digest, writeId))).toBe(true);
    const at = h.get().revision;
    const { kept } = z
      .looseObject({ kept: z.looseObject({ artifact: z.string(), type: z.string() }) })
      .parse(h.get().history.at(-1)?.work);
    expect(kept.type).toBe(type);
    const stored = readFileSync(join(h.profile, "artifacts", kept.artifact));
    expect(hides(stored)).toEqual([]);
    for (const part of pixels[type]) expect(stored.includes(part)).toBe(true);
    // A photo that was on its side still says so, and nothing else about it.
    expect(imageHeader(stored)).toEqual(imageHeader(sent));
    expect(stored.toString("latin1")).toContain("\x01\x12\0\x03\0\0\0\x01\0\x06");
    expect(await c.shown()).toMatchObject({ digest: kept.artifact, kept: "yes", changed: true });
    // The same again is the same, also from a page that still shows the file.
    for (const again of [await c.keep(digest, writeId), await c.keep(digest), await c.keep()])
      expect(again).toEqual({ type: "keep", project: h.get() });
    // The file it came from mends it, and another one doesn't.
    const file = join(h.profile, "artifacts", kept.artifact);
    writeFileSync(file, "damaged");
    expect(await c.shown()).toMatchObject({ digest, kept: "damaged" });
    expect(c.kept(await c.keep(digest))).toBe(true);
    expect(readFileSync(file).equals(stored)).toBe(true);
    rmSync(file);
    writeFileSync(c.file, other);
    expect(await c.shown()).toMatchObject({ kept: "lost" });
    expect(await c.keep()).toEqual({ type: "keep", problem: "lost" });
    expect(h.get().revision).toBe(at);
  },
);

test("a kept photo that nobody changed doesn't say it was, and one that an earlier Hub kept stays (B212)", async () => {
  const h = await hub();
  const { jpeg, webp } = photo().files;
  const c = await checked(h, { after: jpeg, before: webp });
  const { digest } = await c.shown();
  expect(c.kept(await c.keep(digest))).toBe(true);
  rmSync(c.file);
  const shown = await c.shown();
  expect(shown).toMatchObject({ kept: "yes", changed: false, type: "jpeg" });
  expect(shown.digest).not.toBe(digest);
  // Kept as it was, before Hub took anything out.
  const old = await c.shown({ image: 0 });
  const project = h.get();
  const kept = { request: c.at.request, folder: "DE", name: "DE-1-before.png" };
  h.store.keep(
    {
      ...{ projectId: project.id, requestId: crypto.randomUUID() },
      ...{ expectedRevision: project.revision },
      action: { type: "keep", id: c.id, kept: { ...kept, artifact: old.digest, type: "webp" } },
    },
    webp,
  );
  const file = join(h.profile, "artifacts", old.digest);
  expect(readFileSync(file).equals(webp)).toBe(true);
  expect(await c.shown({ image: 0 })).toMatchObject({ digest: old.digest, changed: false });
  writeFileSync(file, "damaged");
  expect(await c.shown({ image: 0 })).toMatchObject({ kept: "damaged" });
  const mended = await c.keep(old.digest, crypto.randomUUID(), { image: 0 });
  expect(c.kept(mended)).toBe(true);
  expect(readFileSync(file).equals(webp)).toBe(true);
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
  // It can be one that Hub doesn't take apart as well.
  const [start, tiny] = [png().subarray(0, 33), chunk("IDAT")];
  writeFileSync(
    c.file,
    Buffer.concat([start, Buffer.alloc(tiny.length * 10_000, tiny), png().subarray(33)]),
  );
  expect(await c.shown()).toMatchObject({ kept: "lost", changed: true });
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
  const sent = (await c.shown()).digest;
  writeFileSync(c.file, png(2, evaluationLimits.keepBytes));
  const big = await c.shown();
  expect(big.bytes.length).toBeGreaterThan(evaluationLimits.keepBytes);
  expect(await c.keep(big.digest)).toEqual({ type: "keep", problem: "too-large" });
  // One that grew too big since is first of all another picture than the one shown.
  expect(await c.keep(sent)).toEqual({ type: "keep", problem: "changed" });
  // Its size comes first, and one that Hub doesn't take apart is said to be that.
  const [start, tiny] = [png().subarray(0, 33), chunk("IDAT")];
  const made = (size: number) =>
    Buffer.concat([
      start,
      Buffer.alloc(Math.ceil(size / tiny.length) * tiny.length, tiny),
      png().subarray(33),
    ]);
  for (const [size, why] of [
    [evaluationLimits.keepBytes, "too-large"],
    [200_000, "not-image"],
  ] as const) {
    writeFileSync(c.file, made(size));
    expect(await c.keep((await c.shown()).digest)).toEqual({ type: "keep", problem: why });
  }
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
  const old = h.save("DE-1-old.png");
  const unnamed = h.save("unnamed.png");
  // By this clock both changed 31 days ago, so a cleanup now would take them. Not 30 to the
  // millisecond: a file can get a time just after the one Date.now() gives.
  h.clock.now = Date.now() + 31 * day;
  let cleaning: Promise<unknown> = Promise.resolve();
  const reply = await during(
    // Asked for while Hub reads old.png, before the catalog names it.
    whileReading(() => {
      cleaning = h.desk.sweep();
    }),
    () => builder.review(id, [{ name: "DE-1-old.png" }]),
  );
  expect(reply).toMatchObject({ ok: true });
  expect(await cleaning).toMatchObject({ state: "swept", removed: ["DE/unnamed.png"] });
  expect([existsSync(old), existsSync(unnamed)]).toEqual([true, false]);
  // The other way round: the picture has gone by the time its turn comes, and the review says so.
  await builder.claim(id);
  const late = h.save("DE-1-late.png");
  h.clock.now = Date.now() + 31 * day;
  const [swept, refused] = await Promise.all([
    h.desk.sweep(),
    builder.review(id, [{ name: "DE-1-late.png" }]),
  ]);
  expect(swept).toMatchObject({ removed: expect.arrayContaining(["DE/DE-1-late.png"]) });
  expect(existsSync(late)).toBe(false);
  expect(refused.why).toContain("Hub can't use DE-1-late.png: it isn't there.");
});

test("an agent told the folder while a cleanup runs still finds it there (B61)", async () => {
  const h = await hub();
  const builder = await h.agent();
  await builder.call("images");
  h.clock.now = Date.now() + 31 * day;
  const [swept, told] = await Promise.all([h.desk.sweep(), builder.call("images")]);
  expect(swept?.folders).toEqual(["DE"]);
  expect(told).toMatchObject({ ok: true, folder: h.folder });
  expect(existsSync(h.folder)).toBe(true);
});

test("a cleanup reads the catalog when its turn starts, and one that can't be read deletes nothing (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  const file = h.save("DE-1-after.png");
  h.clock.now = Date.now() + 31 * day;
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
  const review = builder.review(id, [{ name: "DE-1-after.png" }]);
  await vi.waitFor(() => expect(requests(h.get()).size).toBe(1));
  expect(await review).toMatchObject({ ok: true });
  expect(await h.desk.sweep()).toMatchObject({ state: "swept", removed: [] });
  expect(existsSync(file)).toBe(true);
});

test("cleanup runs half a minute after the start, then a day after the last one that worked (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  const needed = h.save("DE-1-needed.png");
  await builder.review(id, [{ name: "DE-1-needed.png" }]);
  // Weeks away: everything due goes in the first run, and an open check keeps its own.
  h.clock.now = Date.now() + 31 * day;
  const old = h.save("DE-1-old.png");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  undo.push(() => vi.useRealTimers());
  const pass = (ms: number) => {
    h.clock.now += ms;
    vi.advanceTimersByTime(ms);
    // Whatever that started has ended once a later turn has.
    return h.desk.place("missing", allowed);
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
  // The clock set back a year: a look goes by the time that has passed either way.
  const { all: read } = h.store;
  const looks = vi.fn(read);
  Object.assign(h.store, { all: looks });
  h.clock.now -= 365 * day;
  await pass(cleanupTickMs);
  expect(looks).toHaveBeenCalledTimes(1);
  await pass(cleanupTickMs);
  expect(looks).toHaveBeenCalledTimes(1);
  h.clock.now += 365 * day;
  Object.assign(h.store, { all: read });
  await pass(cleanupTickMs);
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

test("cleanups never queue up behind one that waits or runs, and one that hit a limit goes again within the hour (B61)", async () => {
  const h = await hub();
  h.save("old.png");
  h.clock.now = Date.now() + 40 * day;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  undo.push(() => vi.useRealTimers());
  const { all } = h.store;
  const reads = vi.fn(all);
  Object.assign(h.store, { all: reads });
  const stuck = hang("opendir");
  await stuck.during(async () => {
    h.desk.start();
    vi.advanceTimersByTime(firstCleanupMs);
    await stuck.reached();
    for (let hour = 0; hour < 24; hour++) {
      h.clock.now += cleanupTickMs;
      vi.advanceTimersByTime(cleanupTickMs);
    }
    expect(h.desk.sweep()).toBe(h.desk.sweep());
    stuck.release();
    await h.desk.sweep();
  });
  expect(reads).toHaveBeenCalledTimes(1);
  expect(existsSync(join(h.folder, "old.png"))).toBe(false);
  // More pictures than one cleanup takes: the rest go at the next look, not the next day.
  for (let i = 0; i < 2005; i++) h.save(`shot ${i}.png`, new Uint8Array());
  h.clock.now += 40 * day;
  const pass = async () => {
    h.clock.now += cleanupTickMs;
    vi.advanceTimersByTime(cleanupTickMs);
    await h.desk.place("missing", allowed);
    return existsSync(h.folder) ? readdirSync(h.folder).length : 0;
  };
  expect(await pass()).toBe(5);
  expect(await pass()).toBe(0);
});

test("after a key change a reviewer is told which folder the pictures are in (B61)", async () => {
  const h = await hub();
  const { id, builder } = await held(h);
  h.save("DE-1-after.png");
  const sent = await builder.review(id, [{ name: "DE-1-after.png", side: "after" }]);
  const whole = async (request?: string) =>
    (await builder.call("requests", { id: request })).request as Record<string, unknown>;
  const before = await whole(sent.request?.id);
  expect(before.images).toEqual([{ name: "DE-1-after.png", side: "after" }]);
  expect(before).not.toHaveProperty("imagesNote");
  h.store.save({
    version: 2,
    id: h.p.id,
    requestId: crypto.randomUUID(),
    expectedRevision: h.get().revision,
    fields: { title: "Demo", key: "NEW" },
  });
  const after = await whole(sent.request?.id);
  expect(after.images).toEqual([{ name: "DE-1-after.png", side: "after", folder: "DE" }]);
  expect(after.imagesNote).toBe(
    "An image with a folder is in the folder of that name, beside the one the images tool gives: the project had another key then.",
  );
  expect(h.leaks(after)).toBe(false);
  // The earlier key still names the item, in the folder that is the project's now.
  expect(await builder.call("images")).toMatchObject({ folder: join(h.root, "NEW") });
  await builder.claim(id);
  writeFileSync(join(h.root, "NEW", "DE-1-later.png"), png(2));
  const next = await builder.review(id, [{ name: "DE-1-later.png" }]);
  expect(next).toMatchObject({ ok: true });
  expect((await whole(next.request?.id)).images).toEqual([{ name: "DE-1-later.png" }]);
  await builder.claim(id);
  expect((await builder.review(id, [{ name: "later.png" }])).why).toContain(
    "Save it as NEW-1-later.png.",
  );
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

test("a smoke run's home is a new temporary folder, and the owner's stays as it is (B61)", async () => {
  const own = temp();
  // The owner's: used as it is, and nothing is made by asking.
  expect(hubHome(own, false)).toBe(own);
  expect(readdirSync(own)).toEqual([]);
  const home = hubHome(own, true);
  undo.push(() => rmSync(home, { recursive: true, force: true }));
  expect(home).not.toBe(own);
  expect(home.startsWith(realpathSync.native(tmpdir()))).toBe(true);
  expect(readdirSync(home)).toEqual([]);
  const another = hubHome(own, true);
  undo.push(() => rmSync(another, { recursive: true, force: true }));
  expect(another).not.toBe(home);
  // A desk on that home makes and cleans its folders there, and none in the owner's.
  const store = await openCatalog(":memory:");
  undo.push(() => store.close());
  const p = store.save({
    version: 2,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    fields: { title: "Demo", key: "DE" },
  });
  const root = evaluationRoot(home, "Project Hub");
  const desk = pictureDesk({ root, catalog: store, now: () => Date.now() + 40 * day });
  expect(await desk.place(p.id, allowed)).toEqual({ folder: join(root, "DE") });
  expect(await desk.sweep()).toMatchObject({ folders: ["DE"] });
  expect(readdirSync(own)).toEqual([]);
  // Main has no other way to the owner's home, and starts no cleanup in a smoke run.
  const main = readFileSync("apps/desktop/main.ts", "utf8");
  expect(main.match(/getPath\("home"\)|homedir|USERPROFILE|env\.HOME/g)).toHaveLength(1);
  expect(main).toContain("const home = hubHome(ownHome, smoke);");
  expect(main.match(/evaluationRoot\(/g)).toHaveLength(1);
  expect(main).toContain("evaluationRoot(home, title)");
  expect(main).toContain("if (!smoke) pictures.start();");
});
