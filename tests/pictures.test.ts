import { createHash } from "node:crypto";
import fs, {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { afterEach, expect, test } from "vitest";
import { type Project, project } from "../packages/contracts";
import type { Image, Kept } from "../packages/contracts/requests";
import { type WorkInput, workCommand } from "../packages/contracts/work";
import { entryWords } from "../packages/core/checks";
import { removesAt } from "../packages/core/evaluation";
import {
  imageFolders,
  imageGroups,
  imageReferences,
  imagesRefused,
  imagesWrong,
  keptOf,
  sentBefore,
} from "../packages/core/images";
import { Conflict } from "../packages/core/index";
import { requests } from "../packages/core/requests";
import { applyWork, WorkError, workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { artifactLimit, NotKept, writeKept } from "../packages/sqlite/pictures";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";

/* B61: synthetic projects, pictures drawn here, and temporary folders only. */
const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});
function temp() {
  const r = mkdtempSync(join(tmpdir(), "hub-pictures-"));
  roots.push(r);
  return r;
}

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
/** An image as Hub records it. The digest follows the name unless one is given. */
const image = (name: string, more: Partial<Image> = {}): Image => ({
  folder: "DE",
  name,
  digest: sha(Buffer.from(name)),
  ...more,
});
const before = (name: string, pair?: string) =>
  image(name, { side: "before", ...(pair ? { pair } : {}) });
const after = (name: string, pair?: string) =>
  image(name, { side: "after", ...(pair ? { pair } : {}) });

const builder = { kind: "Agent", name: "Builder" } as const;
type As = { client: string; agent?: string };
const owner: As = { client: "owner" };
const asBuilder: As = { client: "g/one", agent: "Builder" };
const asCoordinator: As = { client: "c/one", agent: "Coordinator" };
const start = Date.UTC(2026, 11, 22, 12);

/** A project in memory, with a clock that moves a minute with every write. */
function bench() {
  const fields = { title: "Demo", key: "DE" };
  const at = new Date(start).toISOString();
  const state = {
    p: project.parse({
      ...fields,
      id: crypto.randomUUID(),
      revision: 1,
      history: [{ before: null, after: fields, revision: 1, actor: "Owner", at }],
    }),
    now: start,
  };
  const act = (action: WorkInput, as: As = owner, requestId: string = crypto.randomUUID()) => {
    state.now += 60_000;
    const cmd = workCommand.parse({
      projectId: state.p.id,
      requestId,
      expectedRevision: state.p.revision,
      action,
    });
    state.p = applyWork(state.p, cmd, as.client, new Date(state.now), as.agent);
    return requestId;
  };
  const request = (id: string) => requests(state.p).get(id);
  const deliver = (id: string, more: object = {}, as: As = asBuilder) => {
    act({ type: "claim", id, worker: builder }, as);
    return act({ type: "review", id, note: "Ready", release: true, ...more }, as);
  };
  return { state, act, request, deliver };
}
const issue = (title: string, more: object = {}) =>
  ({ type: "create", fields: { kind: "Issue", title, ...more } }) as WorkInput;
const decide = { question: "Which of these looks right?", fallback: "I keep the first" };
/** How a write was refused: a work reason with its words, or a conflict. */
function refusal(write: () => unknown) {
  try {
    write();
  } catch (e) {
    if (e instanceof WorkError) return { reason: e.reason, ...(e.why ? { why: e.why } : {}) };
    if (e instanceof Conflict) return { conflict: e.why };
    throw e;
  }
  throw Error("Not refused");
}

test("a path, an odd name, a name used twice and two befores in a pair each give their own reason (B61)", () => {
  const path = "Give each image's file name only, such as after.png, not its path.";
  for (const name of ["/home/ann/after.png", "_hub/DE/after.png", "..\\after.png", "C:\\after.png"])
    expect(imagesWrong([{ name }]), name).toBe(path);
  const odd = (name: string) =>
    `“${name}” isn't a name Hub takes. Use a plain name of up to 120 characters ending in .png, .jpg, .jpeg or .webp.`;
  for (const name of ["after.gif", "after", ".after.png", "CON.png", "logo.svg", "a:b.png"])
    expect(imagesWrong([{ name }]), name).toBe(odd(name));
  // A character that draws nothing is shown as one that does.
  expect(imagesWrong([{ name: "evil\u202Egnp.png" }])).toBe(odd("evil\uFFFDgnp.png"));
  expect(imagesWrong([{ name: `${"a".repeat(200)}.png` }])).toContain("isn't a name Hub takes");
  // The contract trims, so a space at either end would name another file.
  for (const name of ["after.png ", " after.png"])
    expect(imagesWrong([{ name }])).toBe(
      "“after.png” starts or ends with a space. Save it under a name without one.",
    );
  expect(imagesWrong([{ name: "after.png" }, { name: "After.PNG" }])).toBe(
    "“After.PNG” is named twice.",
  );
  expect(
    imagesWrong([
      { name: "a.png", side: "before", pair: "Settings page" },
      { name: "b.png", side: "before", pair: "settings page " },
    ]),
  ).toBe(
    "Two images are both the before of “settings page”. Give each pair its own label in pair.",
  );
  expect(
    imagesWrong([
      { name: "a.png", side: "after" },
      { name: "b.png", side: "after" },
    ]),
  ).toBe("Two images are both the after, with no label. Give each pair its own label in pair.");
  // The one too many is named, also when its other half follows.
  expect(
    imagesWrong([
      { name: "a.png", side: "after" },
      { name: "b.png", side: "after" },
      { name: "c.png", side: "before" },
    ]),
  ).toBe("Two images are both the after, with no label. Give each pair its own label in pair.");
  // Each reason once, all of them at once, so the agent can fix them in one go.
  expect(imagesWrong([{ name: "x/a.png" }, { name: "x/b.png" }, { name: "c.gif" }])).toBe(
    `${path} ${odd("c.gif")}`,
  );
  expect(
    imagesWrong([
      { name: "b.png", side: "before" },
      { name: "a.png", side: "after" },
      { name: "b2.png", side: "before", pair: "Dark" },
      { name: "Screen Shot 2026-12-22 at 10.00.00.png", pair: "Settings page" },
      { name: "menu.webp", pair: "Settings page" },
    ]),
  ).toBeUndefined();
  expect(imagesWrong([])).toBeUndefined();
});

test("one before and one after pair up without a label; several pairs go by label (B61)", () => {
  expect(imageGroups([after("a.png"), before("b.png")])).toEqual([{ after: 0, before: 1 }]);
  expect(
    imageGroups([
      before("1.png", "Settings page"),
      image("2.png", { pair: "The menu" }),
      after("3.png", "Home"),
      after("4.png", "settings page"),
      image("5.png"),
      before("6.png", "Home"),
      image("7.png", { pair: "The menu" }),
    ]),
  ).toEqual([
    { label: "Settings page", before: 0, after: 3 },
    { label: "The menu", one: 1 },
    { label: "Home", after: 2, before: 5 },
    { one: 4 },
    { label: "The menu", one: 6 },
  ]);
  // Never written, but nothing named is ever left out of the view.
  expect(imageGroups([before("1.png"), before("2.png"), after("3.png")])).toEqual([
    { before: 0 },
    { before: 1, after: 2 },
  ]);
  expect(imageGroups([])).toEqual([]);
});

test("an agent's review and its question carry their images to the owner (B61)", () => {
  const { state, act, request, deliver } = bench();
  const id = act(issue("Garage selection"));
  const images = [before("b.png"), after("a.png")];
  const verify = deliver(id, { images });
  expect(request(verify)).toMatchObject({ kind: "verify", for: null, raise: { images } });
  const ask = act({ type: "ask", id, kind: "decide", decide, images }, asBuilder);
  expect(request(ask)?.raise).toMatchObject({ kind: "decide", images });
  // Asked from the agent's own task, it lands on the owner's work with its images.
  const wiring = act(issue("Wiring"));
  act({ type: "claim", id: wiring, worker: builder }, asBuilder);
  const task = act(
    { type: "create", fields: { kind: "Subtask", title: "Migrate", parent: wiring } },
    asBuilder,
  );
  const asked = act({ type: "ask", id: task, kind: "decide", decide, images }, asBuilder);
  expect(request(asked)).toMatchObject({ on: wiring, raise: { about: task, images } });
  // None named, none recorded.
  const plain = act({ type: "ask", id, kind: "decide", decide, images: [] }, asBuilder);
  expect(request(plain)?.raise).not.toHaveProperty("images");
  // A B61 entry reads under the schema 23 contract.
  expect(project.parse(JSON.parse(JSON.stringify(state.p)))).toEqual(state.p);
});

test("an approval carries this round's pictures to the owner's Verify, and never an earlier round's (B61)", () => {
  const { act, request, deliver } = bench();
  const id = act(issue("Garage selection", { reviewer: { kind: "Agent", name: "Coordinator" } }));
  const approve = (review: string) =>
    act({ type: "answer", id, request: review, outcome: "approved" }, asCoordinator);
  const images = [before("b.png"), after("a.png")];
  const first = deliver(id, { images });
  expect(request(first)).toMatchObject({ kind: "review", raise: { images } });
  const verify = approve(first);
  expect(request(verify)).toMatchObject({ kind: "verify", from: first, raise: { images } });
  // The next round names none, so its Verify has none.
  act({ type: "return", id, request: verify, note: "Too small" });
  const second = approve(deliver(id));
  expect(request(second)?.kind).toBe("verify");
  expect(request(second)?.raise).not.toHaveProperty("images");
});

test("a review that closes a task or a found bug refuses pictures, and nothing is written (B61)", () => {
  const { state, act, deliver } = bench();
  const why =
    "This review closes the work without a check, so nobody would see these images. Send it without them, and name them when you send the work above it to review.";
  const images = [after("a.png")];
  const id = act(issue("Garage selection"));
  act({ type: "claim", id, worker: builder }, asBuilder);
  const task = act(
    { type: "create", fields: { kind: "Subtask", title: "Migrate", parent: id } },
    asBuilder,
  );
  const review = (item: string, more: object = {}) =>
    act({ type: "review", id: item, note: "Done", ...more }, asBuilder);
  const revision = () => state.p.revision;
  let at = revision();
  expect(refusal(() => review(task, { images }))).toEqual({ reason: "invalid", why });
  expect(revision()).toBe(at);
  review(task);
  expect(workspace(state.p).items.get(task)?.stage).toBe("Done");
  // A bug a failed check filed closes the same way.
  const bug = crypto.randomUUID();
  act({
    type: "return",
    id,
    request: review(id),
    note: "Empty",
    bug: { id: bug, title: "Empty provider list" },
  });
  act({ type: "claim", id: bug, worker: builder }, asBuilder);
  at = revision();
  expect(refusal(() => review(bug, { images }))).toEqual({ reason: "invalid", why });
  expect(revision()).toBe(at);
  // With a concern it goes to the owner, who sees them.
  const verify = review(bug, { images, concerns: ["security"] });
  expect(requests(state.p).get(verify)?.raise.images).toEqual(images);
  deliver(id, { images });
});

test("the owner names no images, and neither does a request for a review (B61)", () => {
  const { state, act } = bench();
  const images = [after("a.png")];
  const id = act(issue("Garage selection"));
  act({ type: "claim", id, worker: { kind: "Human", name: "Ann" } });
  const at = state.p.revision;
  expect(refusal(() => act({ type: "review", id, note: "Ready", images }))).toEqual({
    reason: "invalid",
  });
  const command = (action: object) =>
    workCommand.safeParse({
      projectId: "p",
      requestId: crypto.randomUUID(),
      expectedRevision: 1,
      action,
    }).success;
  const ask = { type: "ask", id, kind: "review", for: "Tester" };
  expect(command(ask)).toBe(true);
  expect(command({ ...ask, images })).toBe(false);
  expect(command({ type: "ask", id, kind: "decide", decide, images })).toBe(true);
  // At most twelve, and no other write has a place for them.
  const many = (n: number) => Array.from({ length: n }, (_, i) => image(`${i}.png`));
  const review = { type: "review", id, note: "Ready" };
  expect(command({ ...review, images: many(12) })).toBe(true);
  expect(command({ ...review, images: many(13) })).toBe(false);
  expect(command({ type: "progress", id, note: "Going", images })).toBe(false);
  expect(state.p.revision).toBe(at);
});

test("core refuses odd names and another project's folder, whoever calls it (B61)", () => {
  const { state, act } = bench();
  const id = act(issue("Garage selection"));
  act({ type: "claim", id, worker: builder }, asBuilder);
  const at = state.p.revision;
  const review = (images: Image[]) =>
    refusal(() => act({ type: "review", id, note: "Ready", images }, asBuilder));
  expect(review([after("a.png"), before("A.png")])).toEqual({
    reason: "invalid",
    why: "“A.png” is named twice.",
  });
  expect(review([image("a.png", { folder: "PS" })])).toEqual({ reason: "invalid" });
  expect(state.p.revision).toBe(at);
  // Its own by an earlier key, as a retry after a rename has it, or by its ID.
  expect(imageFolders({ id: "AB12cd34-0000", key: "DE", history: [] })).toEqual([
    "DE",
    "project-ab12cd34",
  ]);
  const own = `project-${state.p.id.slice(0, 8)}`;
  act({ type: "review", id, note: "Ready", images: [image("a.png", { folder: own })] }, asBuilder);
});

test("open requests keep their images; each way one ends starts the 7 days from that entry (B61)", () => {
  const { state, act, request, deliver } = bench();
  const day = 86_400_000;
  /** When cleanup may remove `name`, days after the entry just written, or null while it stays. */
  const goes = (name: string) => {
    const at = removesAt({ key: "DE", name, changedAt: 0 }, imageReferences([state.p]));
    return at === null ? null : (at - state.now) / day;
  };
  const item = (title: string, more: object = {}) => act(issue(title, more));
  const reviewed = { reviewer: { kind: "Agent", name: "Coordinator" } };
  const sent = (id: string, name: string) => deliver(id, { images: [image(name)] });
  const ask = (id: string, name: string) =>
    act({ type: "ask", id, kind: "decide", decide, images: [image(name)] }, asBuilder);

  // Passed, failed, sent back and closed unchecked.
  const passed = item("Passed");
  const check = sent(passed, "passed.png");
  expect(goes("passed.png")).toBeNull();
  act({ type: "close", id: passed, request: check });
  expect(goes("passed.png")).toBe(7);
  const failed = item("Failed");
  act({ type: "return", id: failed, request: sent(failed, "failed.png"), note: "Empty" });
  expect(goes("failed.png")).toBe(7);
  const back = item("Back");
  sent(back, "back.png");
  act({ type: "return", id: back, note: "Not yet" });
  expect(goes("back.png")).toBe(7);
  const closed = item("Closed");
  sent(closed, "closed.png");
  act({ type: "close", id: closed }, asCoordinator);
  expect(goes("closed.png")).toBe(7);
  // Superseded by a later review, and moved out of Review.
  const twice = item("Twice");
  sent(twice, "old.png");
  sent(twice, "new.png");
  // The claim before the second review took it out of Review a minute earlier.
  expect(goes("old.png")).toBeCloseTo(7, 2);
  expect(goes("new.png")).toBeNull();
  act({ type: "claim", id: twice, worker: builder }, asBuilder);
  const newest = act(
    { type: "review", id: twice, note: "Ready", images: [image("newest.png")] },
    asBuilder,
  );
  act({ type: "review", id: twice, note: "Ready" }, asBuilder);
  expect(request(newest)?.resolution?.why).toBe("superseded");
  expect(goes("newest.png")).toBe(7);
  // Answered and dismissed.
  const asked = item("Asked");
  const answered = ask(asked, "answered.png");
  act({
    type: "answer",
    id: asked,
    request: answered,
    outcome: "answered",
    note: "The first",
    decision: { id: crypto.randomUUID() },
  });
  expect(goes("answered.png")).toBe(7);
  const dismissed = ask(asked, "dismissed.png");
  expect(goes("dismissed.png")).toBeNull();
  act({ type: "answer", id: asked, request: dismissed, outcome: "dismissed" });
  expect(goes("dismissed.png")).toBe(7);
  // An approval passes them on, so they stay until the owner's Verify ends too.
  const passes = item("Passes", reviewed);
  const review = sent(passes, "passes.png");
  const verify = act(
    { type: "answer", id: passes, request: review, outcome: "approved" },
    asCoordinator,
  );
  expect(goes("passes.png")).toBeNull();
  act({ type: "close", id: passes, request: verify });
  expect(goes("passes.png")).toBe(7);
  // Held work keeps its open check, and another project's request protects nothing here.
  const held = item("Held");
  sent(held, "held.png");
  act({ type: "hold", id: held, reason: "Not yet" });
  expect(goes("held.png")).toBeNull();
  expect(goes("never named.png")).toBeCloseTo((7 * day - state.now) / day, 6);
  expect(imageReferences([])).toEqual([]);
});

test("a retry that names the same images finds what Hub recorded, without the disk (B61)", () => {
  const { state, act, deliver } = bench();
  const id = act(issue("Garage selection"));
  const images = [before("b.png", "Settings page"), after("a.png", "Settings page")];
  const named = images.map(({ name, side, pair }) => ({ name, side, pair }));
  const verify = deliver(id, { images });
  expect(sentBefore(state.p, verify, named)).toEqual(images);
  // The contract trims a label, so the retry's is trimmed too.
  const spaced = named.map((n) => ({ ...n, pair: " Settings page " }));
  expect(sentBefore(state.p, verify, spaced)).toEqual(images);
  // Another request, fewer images, another order, side or label: not the same write.
  const [first, second] = named;
  if (!first || !second) throw Error("missing");
  expect(sentBefore(state.p, crypto.randomUUID(), named)).toBeUndefined();
  for (const other of [
    [],
    [first],
    [second, first],
    [first, { ...second, side: undefined }],
    [first, { ...second, pair: "Home" }],
    [first, { ...second, name: "A.png" }],
  ])
    expect(sentBefore(state.p, verify, other)).toBeUndefined();
  // A request with no images has nothing to give back.
  const plain = deliver(id);
  expect(sentBefore(state.p, plain, [])).toBeUndefined();
});

test("a refusal says what is wrong with each image and where to fix it (B61)", () => {
  const path = "/home/ann/Project Hub/_hub/DE";
  expect(
    imagesRefused(
      [
        { name: "after.png", problem: "gone" },
        { name: "big.png", problem: "too-large" },
        { name: "link.png", problem: "refused" },
        { name: "logo.png", problem: "not-image" },
        { name: "open.png", problem: "unreadable" },
      ],
      path,
    ),
  ).toBe(
    "Hub can't use after.png: it isn't there. Hub can't use big.png: it's over 16 MB, 24 megapixels or 32,768 pixels a side. Hub can't use link.png: it's a link or not an ordinary file. Hub can't use logo.png: it isn't a whole PNG, JPEG or WebP image, or it's animated. Hub can't use open.png: it couldn't be read, maybe because another program still has it open. Nothing was recorded. Fix them in /home/ann/Project Hub/_hub/DE and send it again, or send it without them.",
  );
});

/** A catalog with the Demo project and one issue Builder holds. */
async function catalog(path = ":memory:") {
  const store = await openCatalog(path);
  const p = store.save({
    version: 2,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    fields: { title: "Demo", key: "DE" },
  });
  const get = () => store.get(p.id) as Project;
  /** A write, with the images Hub read passed beside it. */
  const write = (
    action: WorkInput,
    as: As = owner,
    requestId: string = crypto.randomUUID(),
    images?: Image[],
    expectedRevision = get().revision,
  ) => {
    store.work(
      { projectId: p.id, requestId, expectedRevision, action },
      as.client,
      as.agent,
      undefined,
      images,
    );
    return requestId;
  };
  const id = write(issue("Garage selection"));
  write({ type: "claim", id, worker: builder }, asBuilder);
  return { store, p, id, get, write };
}

test("no command can carry an image; Hub passes what it read beside it (B61)", async () => {
  const c = await catalog();
  try {
    const images = [before("b.png"), after("a.png")];
    const review = { type: "review", id: c.id, note: "Ready" } as const;
    const at = c.get().revision;
    const why = "Only Hub names images in a write, from the files it read.";
    // With a folder and a digest of its own making, from an agent or the owner, valid as they look.
    for (const as of [asBuilder, asCoordinator, owner])
      for (const action of [
        { ...review, images },
        { ...review, images: [] },
        { type: "ask", id: c.id, kind: "decide", decide, images } as const,
      ]) {
        expect(refusal(() => c.write(action, as))).toEqual({ reason: "invalid", why });
        // Nor beside Hub's own.
        expect(refusal(() => c.write(action, as, crypto.randomUUID(), images))).toEqual({
          reason: "invalid",
          why,
        });
      }
    // Beside a write that has no place for them.
    expect(
      refusal(() =>
        c.write({ type: "progress", id: c.id, note: "Going" }, asBuilder, undefined, images),
      ),
    ).toEqual({ reason: "invalid" });
    expect(c.get().revision).toBe(at);
    const verify = c.write(review, asBuilder, undefined, images);
    expect(requests(c.get()).get(verify)?.raise.images).toEqual(images);
  } finally {
    c.store.close();
  }
});

test("a retry after the file has gone returns the first result (B61)", async () => {
  const c = await catalog();
  try {
    const images = [before("b.png"), after("a.png")];
    const review = { type: "review", id: c.id, note: "Ready" } as const;
    const at = c.get().revision;
    // Whatever order their fields come in, the retry's are compared alike.
    const shuffled = images.map(({ side, digest, name, folder }) => ({
      digest,
      ...(side ? { side } : {}),
      name,
      folder,
    }));
    const verify = c.write(review, asBuilder, undefined, shuffled);
    const first = c.get();
    c.write({ type: "comment", id: c.id, note: "Looks good" });
    // The retry says only what the agent said: Hub finds the rest in the catalog.
    const named = images.map(({ name, side }) => ({ name, side }));
    const recorded = sentBefore(c.get(), verify, named);
    expect(recorded).toEqual(images);
    const replayed = c.store.work(
      { projectId: c.p.id, requestId: verify, expectedRevision: at, action: review },
      asBuilder.client,
      asBuilder.agent,
      undefined,
      recorded,
    );
    expect(replayed).toEqual(first);
    expect(c.get().revision).toBe(first.revision + 1);
    // The same ID with other images, or none, is another write.
    for (const other of [[before("b.png"), after("a.png", "Home")], undefined])
      expect(refusal(() => c.write(review, asBuilder, verify, other))).toEqual({
        conflict: "replayed",
      });
  } finally {
    c.store.close();
  }
});

/* Keep, in storage. */

/** A PNG chunk with its CRC. */
function chunk(type: string, data: Uint8Array = Buffer.alloc(0)) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}
/** A real grey PNG. `shade` makes another picture, and `extra` pads it with a chunk decoders skip. */
function png(shade = 0x80, extra = 0) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(2, 0);
  head.writeUInt32BE(1, 4);
  head[8] = 8;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", head),
    ...(extra ? [chunk("puTs", Buffer.alloc(extra))] : []),
    chunk("IDAT", deflateSync(Buffer.from([0, shade, shade]))),
    chunk("IEND"),
  ]);
}
const keepOf = (request: string, bytes: Uint8Array, more: Partial<Kept> = {}): Kept => ({
  request,
  folder: "DE",
  name: "a.png",
  artifact: sha(bytes),
  type: "png",
  ...more,
});
/** A catalog on disk whose issue has a Verify naming a.png and b.png. */
async function delivered() {
  const dir = temp();
  const path = join(dir, "catalog.sqlite");
  const c = await catalog(path);
  const verify = c.write(
    { type: "review", id: c.id, note: "Ready", release: true },
    asBuilder,
    undefined,
    [before("b.png"), after("a.png")],
  );
  const keep = (
    kept: Kept,
    bytes: Uint8Array,
    requestId: string = crypto.randomUUID(),
    expectedRevision = c.get().revision,
  ) =>
    c.store.keep(
      {
        projectId: c.p.id,
        requestId,
        expectedRevision,
        action: { type: "keep", id: c.id, kept },
      },
      bytes,
    );
  const artifacts = join(dir, "artifacts");
  const stored = () => (existsSync(artifacts) ? readdirSync(artifacts).sort() : []);
  return { ...c, dir, path, verify, keep, artifacts, stored };
}

test("only the owner keeps a picture, once, and only one its request names (B61)", () => {
  const { state, act, deliver } = bench();
  const id = act(issue("Garage selection"));
  const other = act(issue("Wiring"));
  const verify = deliver(id, { images: [before("b.png"), after("a.png")] });
  const kept = keepOf(verify, png());
  const keep = (on: string, more: Partial<Kept> = {}, as: As = owner) =>
    act({ type: "keep", id: on, kept: { ...kept, ...more } }, as);
  const at = state.p.revision;
  for (const as of [asBuilder, asCoordinator])
    expect(refusal(() => keep(id, {}, as))).toEqual({ reason: "forbidden" });
  // Another item's request, one that doesn't exist, or a picture it doesn't name.
  expect(refusal(() => keep(other))).toEqual({ reason: "invalid" });
  for (const more of [{ request: crypto.randomUUID() }, { name: "c.png" }, { folder: "PS" }])
    expect(refusal(() => keep(id, more))).toEqual({ reason: "invalid" });
  expect(state.p.revision).toBe(at);
  const item = workspace(state.p).items.get(id);
  expect(keptOf(state.p, verify, kept)).toBeUndefined();
  keep(id);
  // The item is as it was, and the entry holds what was kept.
  expect(workspace(state.p).items.get(id)).toEqual({ ...item, revision: at + 1 });
  const entry = state.p.history.at(-1);
  expect(entry).toMatchObject({ actor: "Owner", work: { type: "keep", kept } });
  expect(entry?.work && entryWords(entry.work)).toBe("Picture kept");
  expect(keptOf(state.p, verify, kept)).toEqual(kept);
  expect(keptOf(state.p, verify, { folder: "DE", name: "b.png" })).toBeUndefined();
  expect(refusal(() => keep(id))).toEqual({ reason: "invalid" });
  // It waits on nobody, and keeps nothing else: the check is still open, and answering it is
  // no bar to keeping the other one.
  expect(requests(state.p).get(verify)?.resolution).toBeUndefined();
  act({ type: "close", id, request: verify });
  keep(id, { name: "b.png" });
  expect(keptOf(state.p, verify, { folder: "DE", name: "b.png" })?.name).toBe("b.png");
});

test("Keep stores exactly the bytes given, with its entry in the same write (B61)", async () => {
  const c = await delivered();
  try {
    const bytes = png();
    const kept = keepOf(c.verify, bytes);
    const saved = c.keep(kept, bytes);
    expect(saved).toEqual(c.get());
    expect(keptOf(saved, c.verify, kept)).toEqual(kept);
    expect(c.stored()).toEqual([kept.artifact]);
    expect(readFileSync(join(c.artifacts, kept.artifact)).equals(bytes)).toBe(true);
    const read = c.store.kept(kept.artifact);
    expect(read).toMatchObject({ type: "png", width: 2, height: 1 });
    expect(Buffer.from(read?.bytes ?? []).equals(bytes)).toBe(true);
    // Its own memory, so nothing else from Node's shared pool goes along to the window.
    expect(read?.bytes.buffer.byteLength).toBe(bytes.length);
    // Nothing is left beside the catalog.
    expect(readdirSync(c.dir).filter((name) => name.startsWith("."))).toEqual([]);
    // The same bytes kept from another place are one file.
    const twin = c.keep({ ...kept, name: "b.png" }, bytes);
    expect(keptOf(twin, c.verify, { folder: "DE", name: "b.png" })?.artifact).toBe(kept.artifact);
    expect(c.stored()).toEqual([kept.artifact]);
  } finally {
    c.store.close();
  }
});

test("keeping twice writes once, and a retry returns the first result without its bytes (B61)", async () => {
  const c = await delivered();
  try {
    const bytes = png();
    const kept = keepOf(c.verify, bytes);
    const requestId = crypto.randomUUID();
    const at = c.get().revision;
    const first = c.keep(kept, bytes, requestId, at);
    c.write({ type: "comment", id: c.id, note: "Kept it" });
    const now = c.get().revision;
    // The reply was lost, and the picture has gone from _hub and from the profile since.
    rmSync(join(c.artifacts, kept.artifact));
    expect(c.keep(kept, new Uint8Array(), requestId, at)).toEqual(first);
    expect(c.stored()).toEqual([]);
    expect(refusal(() => c.keep(kept, bytes))).toEqual({ reason: "invalid" });
    // The same ID for another picture is another write.
    expect(refusal(() => c.keep({ ...kept, name: "b.png" }, bytes, requestId, at))).toEqual({
      conflict: "replayed",
    });
    expect(c.get().revision).toBe(now);
  } finally {
    c.store.close();
  }
});

test("bytes that aren't the ones named, aren't a picture or are over 4 MiB aren't kept, and leave no entry (B61)", async () => {
  const c = await delivered();
  try {
    const at = c.get().revision;
    const bytes = png();
    const kept = keepOf(c.verify, bytes);
    const why = (write: () => unknown) => {
      try {
        write();
      } catch (e) {
        return e instanceof NotKept ? e.reason : (e as Error).message;
      }
      return "kept";
    };
    expect(why(() => c.keep(kept, png(0x10)))).toBe("changed");
    const text = Buffer.from("<svg/>");
    expect(why(() => c.keep(keepOf(c.verify, text), text))).toBe("Not the image named");
    expect(why(() => c.keep({ ...kept, type: "webp" }, bytes))).toBe("Not the image named");
    const most = 4 * 1024 * 1024;
    const fits = png(0x80, most - png().length - 12);
    expect(fits.length).toBe(most);
    const big = png(0x80, most - png().length - 11);
    expect(why(() => c.keep(keepOf(c.verify, big), big))).toBe("too-large");
    // The folder can't be used: the entry goes with it.
    writeFileSync(c.artifacts, "a file where the folder belongs");
    expect(why(() => c.keep(kept, bytes))).toBe("Invalid artifact directory");
    rmSync(c.artifacts);
    // A damaged copy of the same picture isn't taken for it.
    mkdirSync(c.artifacts);
    writeFileSync(join(c.artifacts, kept.artifact), "damaged");
    expect(why(() => c.keep(kept, bytes))).toBe("Damaged existing image");
    expect(c.store.kept(kept.artifact)).toBeNull();
    rmSync(join(c.artifacts, kept.artifact));
    expect(c.get().revision).toBe(at);
    expect(c.stored()).toEqual([]);
    expect(readdirSync(c.dir).filter((name) => name.startsWith("."))).toEqual([]);
    c.keep(keepOf(c.verify, fits), fits);
    expect(c.stored()).toEqual([sha(fits)]);
    for (const key of ["", "../catalog.sqlite", "a".repeat(64)])
      expect(c.store.kept(key), key).toBeNull();
  } finally {
    c.store.close();
  }
});

test("a full artifacts folder keeps nothing more, so a backup can always list it (B61)", async () => {
  // A backup's manifest lists at most 10,000 files. Covers go in the same folder.
  expect(artifactLimit).toBe(9000);
  const c = await delivered();
  try {
    const [one, two, three] = [png(1), png(2), png(3)];
    const write = (bytes: Buffer) => writeKept(c.path, keepOf(c.verify, bytes), bytes, 2);
    write(one);
    write(two);
    expect(() => write(three)).toThrow(NotKept);
    expect(c.stored()).toEqual([sha(one), sha(two)].sort());
    // One that is already there needs no more room.
    write(one);
  } finally {
    c.store.close();
  }
});

test("a crash while a picture is being stored can't break a backup (B61)", async () => {
  const c = await delivered();
  try {
    const bytes = png();
    const { writeFileSync: write, rmSync: remove } = fs;
    const stopped = () => {
      throw Error("stopped");
    };
    // Half the bytes reach the disk, and nothing after that runs, not even the tidying up.
    fs.writeFileSync = ((file: string, data: Uint8Array) => {
      write(file, data.subarray(0, data.length / 2));
      stopped();
    }) as typeof write;
    fs.rmSync = stopped;
    syncBuiltinESMExports();
    try {
      expect(() => c.keep(keepOf(c.verify, bytes), bytes)).toThrow("stopped");
    } finally {
      fs.writeFileSync = write;
      fs.rmSync = remove;
      syncBuiltinESMExports();
    }
    expect(readdirSync(c.dir).filter((name) => name.startsWith("."))).toHaveLength(1);
    expect(c.stored()).toEqual([]);
    expect(keptOf(c.get(), c.verify, { folder: "DE", name: "a.png" })).toBeUndefined();
    await saveBackup(c.path);
    // Stopped after the file is in place and before the entry is: a whole file no entry names.
    mkdirSync(c.artifacts, { recursive: true });
    writeFileSync(join(c.artifacts, sha(bytes)), bytes);
    await saveBackup(c.path);
    // Trying again keeps it.
    c.keep(keepOf(c.verify, bytes), bytes);
    expect(c.stored()).toEqual([sha(bytes)]);
  } finally {
    c.store.close();
  }
});

test("the work method never takes a keep, from an agent or the owner (B61)", async () => {
  const c = await delivered();
  try {
    const bytes = png();
    const kept = keepOf(c.verify, bytes);
    const action = { type: "keep", id: c.id, kept } as const;
    const at = c.get().revision;
    expect(refusal(() => c.write(action, asBuilder))).toEqual({ reason: "forbidden" });
    expect(refusal(() => c.write(action, asCoordinator))).toEqual({ reason: "forbidden" });
    expect(refusal(() => c.write(action))).toEqual({ reason: "invalid" });
    expect(c.get().revision).toBe(at);
    // Nor as a retry of one the owner made.
    const requestId = crypto.randomUUID();
    c.keep(kept, bytes, requestId, at);
    expect(refusal(() => c.write(action, asBuilder, requestId, undefined, at))).toEqual({
      reason: "forbidden",
    });
    // And Keep takes nothing else.
    expect(
      refusal(() =>
        c.store.keep(
          {
            projectId: c.p.id,
            requestId: crypto.randomUUID(),
            expectedRevision: at + 1,
            action: { type: "comment", id: c.id, note: "Hello" },
          },
          bytes,
        ),
      ),
    ).toEqual({ reason: "invalid" });
    await saveBackup(c.path);
  } finally {
    c.store.close();
  }
});

test("a catalog in memory keeps nothing (B61)", async () => {
  const c = await catalog();
  try {
    const verify = c.write({ type: "review", id: c.id, note: "Ready" }, asBuilder, undefined, [
      after("a.png"),
    ]);
    const bytes = png();
    const at = c.get().revision;
    const command = {
      projectId: c.p.id,
      requestId: crypto.randomUUID(),
      expectedRevision: at,
      action: { type: "keep", id: c.id, kept: keepOf(verify, bytes) },
    };
    expect(() => c.store.keep(command, bytes)).toThrow("require a profile");
    expect(c.store.kept(sha(bytes))).toBeNull();
    expect(c.get().revision).toBe(at);
  } finally {
    c.store.close();
  }
});

test("a backup and restore after a Keep verify, and the picture is still there (B61)", async () => {
  const c = await delivered();
  const bytes = png();
  const kept = keepOf(c.verify, bytes);
  c.keep(kept, bytes);
  // A request that names pictures nobody kept needs no file, and one kept while a backup runs is
  // in it whole or not at all.
  const running = saveBackup(c.path);
  const second = png(0x20);
  c.keep(keepOf(c.verify, second, { name: "b.png" }), second);
  await running;
  const saved = await saveBackup(c.path);
  const original = c.get();
  c.store.close();
  const restored = join(c.dir, "restored");
  restoreBackup(saved, restored);
  const store = await openCatalog(join(restored, "catalog.sqlite"));
  try {
    expect(store.get(c.p.id)).toEqual(original);
    expect(Buffer.from(store.kept(kept.artifact)?.bytes ?? []).equals(bytes)).toBe(true);
  } finally {
    store.close();
  }
  // Without the file the backup would say so.
  rmSync(join(c.artifacts, kept.artifact));
  await expect(saveBackup(c.path)).rejects.toThrow("Missing image artifact");
});

test("the export names a request's images and what was kept, and holds no picture (B61)", async () => {
  const c = await delivered();
  const bytes = png();
  c.keep(keepOf(c.verify, bytes), bytes);
  c.store.close();
  await exportCatalog(c.dir, join(c.dir, "export"));
  const lines = readFileSync(join(c.dir, "export", "projects.md"), "utf8").split("\n");
  expect(lines).toContain(
    `    request · Verify on DE-1 · raised by Builder (agent, one) at v4 · images "b.png", "a.png" · open`,
  );
  expect(lines).toContain(
    `    kept image · "a.png" on DE-1 · kept by Owner at v5 · png · ${sha(bytes)}`,
  );
  expect(readdirSync(join(c.dir, "export")).sort()).toEqual([
    "definitions.json",
    "keys.json",
    "operations.json",
    "planning.json",
    "projects.json",
    "projects.md",
  ]);
});
