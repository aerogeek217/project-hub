import { createHash } from "node:crypto";
import fs, {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { deflateSync, inflateSync } from "node:zlib";
import { afterEach, expect, test } from "vitest";
import { type Project, project } from "../packages/contracts";
import { keepProblem, pictureProblem } from "../packages/contracts/pictures";
import { type Image, image as imageShape, type Kept } from "../packages/contracts/requests";
import { type WorkInput, workCommand } from "../packages/contracts/work";
import { checksOf, checkText, picturesIn, sentBy } from "../packages/core/checks";
import {
  firstGroups,
  imageFolders,
  imageGroups,
  imageKeys,
  imageOf,
  imageReferences,
  imagesRefused,
  imagesWrong,
  inLine,
  keepRefused,
  keptOf,
  pictureFit,
  pictureName,
  pictureOrder,
  pictureRows,
  pictureSpan,
  picturesGo,
  pictureTall,
  pictureText,
  pictureWords,
  sentBefore,
  tooBigToKeep,
} from "../packages/core/images";
import { Conflict } from "../packages/core/index";
import { itemKeys } from "../packages/core/keys";
import { needsYou } from "../packages/core/now";
import { requests } from "../packages/core/requests";
import { applyWork, WorkError, workspace } from "../packages/core/work";
import { barePicture, madeOf } from "../packages/platform/barePicture";
import { openHubFolder, sweepEvaluationImages } from "../packages/platform/evaluation";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { artifactLimit, NotKept, writeKept } from "../packages/sqlite/pictures";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import { noDefault } from "./fixtures/levels";
import { chunk, exif, photo, png, riff, riffPart, secrets, segment } from "./fixtures/pictures";
import { said } from "./fixtures/said";
import { removesAt } from "./fixtures/sweep";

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
const asCoordinator: As = { client: "c/c-one", agent: "Coordinator" };
const start = Date.UTC(2026, 11, 22, 12);
const day = 86_400_000;

/** A project in memory, with a clock that moves a minute with every write. */
function bench(from = start) {
  const fields = { title: "Demo", key: "DE" };
  const at = new Date(from).toISOString();
  const state = {
    p: project.parse({
      ...fields,
      id: crypto.randomUUID(),
      revision: 1,
      history: [{ before: null, after: fields, revision: 1, actor: "Owner", at }],
    }),
    now: from,
  };
  const act = (action: WorkInput, as: As = owner, requestId: string = crypto.randomUUID()) => {
    state.now += 60_000;
    const cmd = workCommand.parse({
      projectId: state.p.id,
      requestId,
      expectedRevision: state.p.revision,
      action,
    });
    state.p = applyWork(state.p, cmd, as.client, new Date(state.now), as.agent, noDefault);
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
  const path = "Give each image's file name only, such as PS-12-after.png, not its path.";
  for (const name of ["/home/ann/after.png", "_hub/DE/after.png", "..\\after.png", "C:\\after.png"])
    expect(imagesWrong([{ name }]), name).toBe(path);
  const odd = (name: string) =>
    `“${name}” isn't a name Hub takes. Use a plain name of up to 120 characters ending in .png, .jpg, .jpeg or .webp.`;
  for (const name of ["after.gif", "after", ".after.png", "CON.png", "logo.svg", "a:b.png"])
    expect(imagesWrong([{ name }]), name).toBe(odd(name));
  // A character that draws nothing is shown as one that does.
  expect(imagesWrong([{ name: "evil\u202Egnp.png" }])).toBe(odd("evil\uFFFDgnp.png"));
  // Tag characters too, which the contract refuses though they are no control characters.
  for (const tag of ["\u{E0002}", "\u{E0041}"])
    expect(imagesWrong([{ name: `a${tag}b.png` }])).toBe(odd("a\uFFFDb.png"));
  expect(imagesWrong([{ name: `${"x".repeat(3000)}.png` }])).toContain(
    "Use a plain name of up to 120",
  );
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

test("a picture is named for the item it is sent for, and a refusal says what to call it (B61)", () => {
  const must = (name: string, key: string, better: string) =>
    `“${name}” must start with ${key}-, the key of the item it is for, because other agents save here too. Save it as ${better}.`;
  const wrong = (name: string, keys = ["DE-12"]) => imagesWrong([{ name }], keys);
  for (const name of ["DE-12-after.png", "de-12-After.PNG", "DE-12-.png"])
    expect(wrong(name), name).toBeUndefined();
  for (const [name, better] of [
    ["after.png", "DE-12-after.png"],
    ["DE-12after.png", "DE-12-DE-12after.png"],
    ["DE-12.png", "DE-12-DE-12.png"],
    // Another item's, also one whose key only starts the same.
    ["DE-1-after.png", "DE-12-after.png"],
    ["DE-123-after.png", "DE-12-after.png"],
    // Of another project's key Hub knows nothing.
    ["PS-12-after.png", "DE-12-PS-12-after.png"],
    ["step-2-after.png", "DE-12-step-2-after.png"],
  ] as const)
    expect(wrong(name), name).toBe(must(name, "DE-12", better));
  // The name it gives is one Hub takes, however long the first was.
  const long = `${"a".repeat(116)}.png`;
  const better = /Save it as (.*)\.$/.exec(wrong(long) ?? "")?.[1] ?? "";
  expect(better).toMatch(/^DE-12-a+\.png$/);
  expect(better).toHaveLength(120);
  expect(wrong(better)).toBeUndefined();
  // Any of its keys will do, and the first is the one it has now. No keys, no rule.
  expect(wrong("OLD-12-after.png", ["DE-12", "OLD-12"])).toBeUndefined();
  expect(wrong("after.png", ["DE-12", "OLD-12"])).toBe(
    must("after.png", "DE-12", "DE-12-after.png"),
  );
  expect(wrong("after.png", [])).toBeUndefined();
  // The other reasons come first, and use the item's own key in their example.
  expect(wrong("x/after.png")).toBe(
    "Give each image's file name only, such as DE-12-after.png, not its path.",
  );
  expect(wrong("after.gif")).toContain("isn't a name Hub takes");
});

test("a picture's keys are its item's own, now and earlier, and for a question from a task the issue's too (B61)", () => {
  const { state, act } = bench();
  const id = act(issue("Garage selection"));
  act({ type: "claim", id, worker: builder }, asBuilder);
  const task = act(
    { type: "create", fields: { kind: "Subtask", title: "Migrate", parent: id } },
    asBuilder,
  );
  const keys = (operation: "review" | "decide", on: string) =>
    imageKeys(state.p, operation, on, workspace(state.p).items);
  expect(keys("review", id)).toEqual(["DE-1"]);
  expect(keys("decide", id)).toEqual(["DE-1"]);
  expect(keys("decide", task)).toEqual(["DE-2", "DE-1"]);
  // A review of an agent's own task takes no pictures at all, so it isn't told to rename them.
  expect(keys("review", task)).toEqual([]);
  expect(keys("review", crypto.randomUUID())).toEqual([]);
  // The project was DE before it was OS.
  const { history } = state.p;
  const last = history.at(-1);
  if (!last) throw Error("missing");
  const fields = { ...last.after, key: "OS" };
  const renamed = project.parse({
    ...state.p,
    ...fields,
    revision: state.p.revision + 1,
    history: [
      ...history,
      {
        actor: "Owner",
        at: last.at,
        before: last.after,
        after: fields,
        revision: last.revision + 1,
      },
    ],
  });
  expect(imageKeys(renamed, "decide", task, workspace(renamed).items)).toEqual([
    "OS-2",
    "DE-2",
    "OS-1",
    "DE-1",
  ]);
  // No key, no rule.
  const { key: _none, ...unkeyed } = state.p;
  const bare = {
    ...unkeyed,
    id: crypto.randomUUID(),
    history: history.map((e) => ({
      ...e,
      before: e.before && { ...e.before, key: undefined },
      after: { ...e.after, key: undefined },
    })),
  };
  expect(imageKeys(bare, "review", id, workspace(bare).items)).toEqual([]);
});

test("a label the contract would refuse gives a plain reason, and a blank one is no label (B61)", () => {
  const named = (pair: string) => ({ name: "a.png", side: "before" as const, pair });
  const wrong = (pair: string) => imagesWrong([named(pair)]);
  const long = "x".repeat(81);
  expect(wrong(long)).toBe(`“${long}” is too long for a label. Keep pair to 80 characters.`);
  expect(wrong(`${"x".repeat(5000)}`)).toContain("is too long for a label");
  const odd = (shown: string) =>
    `“${shown}” holds a line break or a hidden character. Give pair as one line of plain text.`;
  expect(wrong("Settings\u202Epage")).toBe(odd("Settings\uFFFDpage"));
  for (const between of [
    "\n",
    "\r\n",
    "\r",
    "\t",
    "\u2028",
    "\u2029",
    "\u0007",
    "\u200B",
    "\u{E0041}",
  ])
    expect(wrong(`Settings${between}page`), JSON.stringify(between)).toContain(
      "holds a line break or a hidden character",
    );
  // On an image without a side the label is its caption, by the same rule.
  expect(imagesWrong([{ name: "a.png", pair: "two\nlines" }])).toContain("holds a line break");
  // Blank, or drawing nothing: as if none was given.
  const blank = ["", "   ", "\n", "\u2800", "\u200B"];
  for (const pair of blank) {
    expect(wrong(pair), JSON.stringify(pair)).toBeUndefined();
    expect(imageOf(named(pair), "DE", "a".repeat(64))).toEqual({
      folder: "DE",
      name: "a.png",
      digest: "a".repeat(64),
      side: "before",
    });
    expect(imageGroups([named(pair), { name: "b.png", side: "after" }])).toEqual([
      { before: 0, after: 1 },
    ]);
  }
  // Whatever has no reason against it is what the contract takes, spaces around it trimmed.
  const digest = "a".repeat(64);
  for (const pair of [...blank, undefined, " Settings page ", "x".repeat(80), "Größe “M” ✓"]) {
    const image = { name: "a.png", pair };
    expect(imagesWrong([image])).toBeUndefined();
    const built = imageOf(image, "DE", digest);
    expect(imageShape.parse(built)).toEqual(built);
    expect(built).not.toHaveProperty("side");
  }
  expect(imageOf(named(" Settings page "), "DE", digest).pair).toBe("Settings page");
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
  const images = [before("DE-1-b.png"), after("DE-1-a.png")];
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
  // Named for the task, or for the issue it lands on.
  for (const name of ["DE-3-c.png", "DE-2-c.png"]) {
    const images = [image(name)];
    const asked = act({ type: "ask", id: task, kind: "decide", decide, images }, asBuilder);
    expect(request(asked)).toMatchObject({ on: wiring, raise: { about: task, images } });
  }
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
  const images = [before("DE-1-b.png"), after("DE-1-a.png")];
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
    "This closes the work at once, without a review, so nobody would see these images. Send it without them, and name them when you send the work above it to review.";
  const images = [after("DE-1-a.png")];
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
  const found = [after("DE-3-a.png")];
  expect(refusal(() => review(bug, { images: found }))).toEqual({ reason: "invalid", why });
  expect(revision()).toBe(at);
  // With a concern it goes to the owner, who sees them.
  const verify = review(bug, { images: found, concerns: ["security"] });
  expect(requests(state.p).get(verify)?.raise.images).toEqual(found);
  deliver(id, { images });
});

test("the owner names no images, and neither does a request for a review (B61)", () => {
  const { state, act } = bench();
  const images = [after("DE-1-a.png")];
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
  expect(review([after("DE-1-a.png"), before("de-1-A.png")])).toEqual({
    reason: "invalid",
    why: "“de-1-A.png” is named twice.",
  });
  expect(review([image("DE-1-a.png", { folder: "PS" })])).toEqual({ reason: "invalid" });
  // Named for another item, or for none: inside the write too.
  for (const name of ["DE-2-a.png", "a.png"])
    expect(review([image(name)])).toMatchObject({
      reason: "invalid",
      why: expect.stringContaining("Save it as DE-1-a.png."),
    });
  expect(state.p.revision).toBe(at);
  // Its own by an earlier key, as a retry after a rename has it, or by its ID.
  expect(imageFolders({ id: "AB12cd34-0000", key: "DE", history: [] })).toEqual([
    "DE",
    "project-ab12cd34",
  ]);
  const own = `project-${state.p.id.slice(0, 8)}`;
  act(
    { type: "review", id, note: "Ready", images: [image("DE-1-a.png", { folder: own })] },
    asBuilder,
  );
});

test("open requests keep their images; each way one ends starts the 7 days from that entry (B61)", () => {
  const { state, act, request, deliver } = bench();
  /** When cleanup may remove `name`, days after the entry just written, or null while it stays. */
  const goes = (name: string) => {
    const references = imageReferences([state.p]);
    const full = references.find((r) => r.name.endsWith(`-${name}`))?.name ?? name;
    const at = removesAt({ key: "DE", name: full, changedAt: 0 }, references);
    return at === null ? null : (at - state.now) / day;
  };
  /** An image named for the item it is sent for. */
  const own = (id: string, name: string) => [image(`${itemKeys(state.p).get(id)}-${name}`)];
  const item = (title: string, more: object = {}) => act(issue(title, more));
  const reviewed = { reviewer: { kind: "Agent", name: "Coordinator" } };
  const sent = (id: string, name: string) => deliver(id, { images: own(id, name) });
  const ask = (id: string, name: string) =>
    act({ type: "ask", id, kind: "decide", decide, images: own(id, name) }, asBuilder);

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
  act({ type: "close", id: closed, note: "Read the change" }, asCoordinator);
  expect(goes("closed.png")).toBe(7);
  // Moved out of Review, and superseded by a later review: the item's pictures wait together,
  // until its last check ends.
  const twice = item("Twice");
  sent(twice, "old.png");
  act({ type: "claim", id: twice, worker: builder }, asBuilder);
  expect(goes("old.png")).toBe(7);
  const superseded = act(
    { type: "review", id: twice, note: "Ready", images: own(twice, "new.png") },
    asBuilder,
  );
  act({ type: "review", id: twice, note: "Ready" }, asBuilder);
  expect(request(superseded)?.resolution?.why).toBe("superseded");
  for (const name of ["old.png", "new.png"]) expect(goes(name), name).toBeNull();
  act({ type: "return", id: twice, note: "Not yet" });
  for (const name of ["old.png", "new.png"]) expect(goes(name), name).toBe(7);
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
  // One nobody named waits 30 days, since a before picture is saved before the work begins.
  expect(goes("never named.png")).toBeCloseTo((30 * day - state.now) / day, 6);
  expect(imageReferences([])).toEqual([]);
});

test("while any check on an item is open its pictures stay, so the owner's review still has them (B61)", async () => {
  const root = join(realpathSync.native(temp()), "_hub");
  await openHubFolder(root, "DE", []);
  const { state, act, request, deliver } = bench(Date.now());
  const swept = async () =>
    (await sweepEvaluationImages(root, [state.p], { now: () => state.now })).removed;
  const images = [before("DE-1-b.png"), after("DE-1-a.png")];
  const files = images.map((i) => join(root, "DE", i.name));
  for (const file of files) writeFileSync(file, "a picture");
  const there = () => files.map((file) => existsSync(file));
  const reviewer = { kind: "Agent", name: "Coordinator" };
  const id = act(issue("Garage selection", { reviewer }));
  const first = deliver(id, { images });
  // A lead asks Tester to look too. That Review names no pictures of its own.
  const second = act(
    { type: "ask", id, kind: "review", for: "Tester" },
    { client: "l/l-one", agent: "Lead" },
  );
  expect(request(second)?.raise).not.toHaveProperty("images");
  act({ type: "answer", id, request: first, outcome: "approved" }, asCoordinator);
  // The request that names them is settled, and Tester takes longer than a week.
  state.now += 8 * day;
  expect(await swept()).toEqual([]);
  const verify = act(
    { type: "answer", id, request: second, outcome: "approved" },
    { client: "t/t-one", agent: "Tester" },
  );
  // Tester's approval opens the owner's Verify with what the worker delivered.
  expect(request(verify)).toMatchObject({ kind: "verify", for: null, raise: { images } });
  expect(there()).toEqual([true, true]);
  state.now += 30 * day;
  expect(await swept()).toEqual([]);
  act({ type: "close", id, request: verify });
  state.now += 6 * day;
  expect(await swept()).toEqual([]);
  state.now += day;
  expect(await swept()).toEqual(["DE/DE-1-a.png", "DE/DE-1-b.png"]);
});

test("a last check that ends without passing the pictures on still leaves them 7 days (B61)", () => {
  const { state, act, deliver } = bench();
  const goes = () => {
    const at = removesAt(
      { key: "DE", name: "DE-1-a.png", changedAt: 0 },
      imageReferences([state.p]),
    );
    return at === null ? null : (at - state.now) / day;
  };
  const reviewer = { kind: "Agent", name: "Coordinator" };
  const id = act(issue("Garage selection", { reviewer }));
  const first = deliver(id, { images: [after("DE-1-a.png")] });
  const second = act(
    { type: "ask", id, kind: "review", for: "Tester" },
    { client: "l/l-one", agent: "Lead" },
  );
  act({ type: "answer", id, request: first, outcome: "approved" }, asCoordinator);
  state.now += 8 * day;
  expect(goes()).toBeNull();
  act(
    { type: "return", id, request: second, note: "Too small" },
    { client: "t/t-one", agent: "Tester" },
  );
  expect(goes()).toBe(7);
  // Another item's open check, or a question still open here, holds none of them.
  const other = act(issue("Wiring"));
  deliver(other, { images: [after("DE-2-other.png")] });
  act({ type: "ask", id, kind: "decide", decide }, asBuilder);
  expect(goes()).toBeLessThan(7);
});

test("a retry that names the same images finds what Hub recorded, without the disk (B61)", () => {
  const { state, act, deliver } = bench();
  const id = act(issue("Garage selection"));
  const images = [before("DE-1-b.png", "Settings page"), after("DE-1-a.png", "Settings page")];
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
  // A label that was blank was recorded as none.
  const unlabelled = deliver(id, { images: [before("DE-1-b.png")] });
  expect(
    sentBefore(state.p, unlabelled, [{ name: "DE-1-b.png", side: "before", pair: " " }]),
  ).toEqual([before("DE-1-b.png")]);
  for (const other of [
    [],
    [first],
    [second, first],
    [first, { ...second, side: undefined }],
    [first, { ...second, pair: "Home" }],
    [first, { ...second, name: "de-1-A.png" }],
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
        { name: "AFTER~1.PNG", problem: "other-name" },
      ],
      path,
    ),
  ).toBe(
    "Hub can't use after.png: it isn't there. Hub can't use big.png: it's over 16 MB, 24 megapixels or 32,768 pixels a side. Hub can't use link.png: it's a link or not an ordinary file. Hub can't use logo.png: it isn't a whole PNG, JPEG or WebP image, or it's animated. Hub can't use open.png: it couldn't be read, maybe because another program still has it open. Hub can't use AFTER~1.PNG: that's another name for the file, such as a short one Windows makes; give the name the folder shows. Nothing was recorded. Fix them in /home/ann/Project Hub/_hub/DE and send it again, or send it without them.",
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
    const images = [before("DE-1-b.png"), after("DE-1-a.png")];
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
    const images = [before("DE-1-b.png"), after("DE-1-a.png")];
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
    for (const other of [[before("DE-1-b.png"), after("DE-1-a.png", "Home")], undefined])
      expect(refusal(() => c.write(review, asBuilder, verify, other))).toEqual({
        conflict: "replayed",
      });
  } finally {
    c.store.close();
  }
});

/* Keep, in storage. */

const keepOf = (request: string, bytes: Uint8Array, more: Partial<Kept> = {}): Kept => ({
  request,
  folder: "DE",
  name: "DE-1-a.png",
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
    [before("DE-1-b.png"), after("DE-1-a.png")],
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
  const verify = deliver(id, { images: [before("DE-1-b.png"), after("DE-1-a.png")] });
  const kept = keepOf(verify, png());
  const keep = (on: string, more: Partial<Kept> = {}, as: As = owner) =>
    act({ type: "keep", id: on, kept: { ...kept, ...more } }, as);
  const at = state.p.revision;
  for (const as of [asBuilder, asCoordinator])
    expect(refusal(() => keep(id, {}, as))).toEqual({ reason: "forbidden" });
  // Another item's request, one that doesn't exist, or a picture it doesn't name.
  expect(refusal(() => keep(other))).toEqual({ reason: "invalid" });
  for (const more of [{ request: crypto.randomUUID() }, { name: "DE-1-c.png" }, { folder: "PS" }])
    expect(refusal(() => keep(id, more))).toEqual({ reason: "invalid" });
  expect(state.p.revision).toBe(at);
  const item = workspace(state.p).items.get(id);
  expect(keptOf(state.p, verify, kept)).toBeUndefined();
  keep(id);
  // The item is as it was, and the entry holds what was kept.
  expect(workspace(state.p).items.get(id)).toEqual({ ...item, revision: at + 1 });
  const entry = state.p.history.at(-1);
  expect(entry).toMatchObject({ actor: "Owner", work: { type: "keep", kept } });
  expect(entry && said(entry)).toBe("You kept a picture from this");
  expect(keptOf(state.p, verify, kept)).toEqual(kept);
  expect(keptOf(state.p, verify, { folder: "DE", name: "DE-1-b.png" })).toBeUndefined();
  expect(refusal(() => keep(id))).toEqual({ reason: "invalid" });
  // It waits on nobody, and keeps nothing else: the check is still open, and answering it is
  // no bar to keeping the other one.
  expect(requests(state.p).get(verify)?.resolution).toBeUndefined();
  act({ type: "close", id, request: verify });
  keep(id, { name: "DE-1-b.png" });
  expect(keptOf(state.p, verify, { folder: "DE", name: "DE-1-b.png" })?.name).toBe("DE-1-b.png");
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
    const twin = c.keep({ ...kept, name: "DE-1-b.png" }, bytes);
    expect(keptOf(twin, c.verify, { folder: "DE", name: "DE-1-b.png" })?.artifact).toBe(
      kept.artifact,
    );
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
    // Keeping it once more adds no entry. Other bytes for the same picture are another keep.
    expect(c.keep(kept, bytes)).toEqual(c.get());
    expect(c.stored()).toEqual([kept.artifact]);
    const later = png(0x20);
    expect(refusal(() => c.keep({ ...kept, artifact: sha(later) }, later))).toEqual({
      reason: "invalid",
    });
    // The same ID for another picture is another write.
    expect(refusal(() => c.keep({ ...kept, name: "DE-1-b.png" }, bytes, requestId, at))).toEqual({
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

test("Keep mends a missing or damaged file with no second entry, and backups work again (B61)", async () => {
  const c = await delivered();
  try {
    const bytes = png();
    const kept = keepOf(c.verify, bytes);
    const file = join(c.artifacts, kept.artifact);
    c.keep(kept, bytes);
    const at = c.get().revision;
    const whole = () => readFileSync(file).equals(bytes);
    // Cut short, gone, or another whole picture under its digest: none is taken for it.
    for (const damage of [
      () => writeFileSync(file, bytes.subarray(0, 20)),
      () => writeFileSync(file, png(0x11)),
      () => rmSync(file),
    ]) {
      damage();
      expect(c.store.kept(kept.artifact)).toBeNull();
      await expect(saveBackup(c.path)).rejects.toThrow();
      // Bytes that aren't the ones kept mend nothing.
      expect(() => c.keep(kept, png(0x12))).toThrow(NotKept);
      expect(c.store.kept(kept.artifact)).toBeNull();
      expect(c.keep(kept, bytes)).toEqual(c.get());
      expect(whole()).toBe(true);
      expect(c.get().revision).toBe(at);
      await saveBackup(c.path);
    }
    // Kept from another place, the same bytes mend it too, with an entry of their own.
    writeFileSync(file, "damaged");
    c.keep({ ...kept, name: "DE-1-b.png" }, bytes);
    expect(whole()).toBe(true);
    expect(c.get().revision).toBe(at + 1);
    // Mending needs no more room, so a full folder doesn't stop it.
    writeFileSync(file, "damaged");
    writeKept(c.path, kept, bytes, 1);
    expect(whole()).toBe(true);
    expect(c.stored()).toEqual([kept.artifact]);
    // A keep that names the wrong item is refused, kept before or not.
    const other = c.write(issue("Wiring"));
    const command = {
      projectId: c.p.id,
      requestId: crypto.randomUUID(),
      expectedRevision: c.get().revision,
      action: { type: "keep", id: other, kept },
    };
    expect(refusal(() => c.store.keep(command, bytes))).toEqual({ reason: "invalid" });
  } finally {
    c.store.close();
  }
});

test("the file is in place and flushed, with its folder where the system can, before the entry is saved (B61)", async () => {
  const c = await delivered();
  const real = {
    openSync: fs.openSync,
    fsyncSync: fs.fsyncSync,
    renameSync: fs.renameSync,
  };
  const watcher = new DatabaseSync(c.path, { readOnly: true });
  const entries = () =>
    Number(
      watcher.prepare("SELECT count(*) n FROM history WHERE record LIKE '%\"keep\"%'").get()?.n,
    );
  try {
    const seen: string[] = [];
    const opened = new Map<number, string>();
    const say = (what: string) => seen.push(`${what}, ${entries()} saved`);
    fs.openSync = (...args) => {
      const fd = real.openSync(...args);
      opened.set(fd, String(args[0]));
      return fd;
    };
    let refuse = false;
    fs.fsyncSync = (fd) => {
      if (opened.get(fd) !== c.artifacts) return real.fsyncSync(fd);
      say("folder flushed");
      if (refuse) throw Object.assign(Error("EINVAL"), { code: "EINVAL" });
      real.fsyncSync(fd);
    };
    fs.renameSync = (from, to) => {
      real.renameSync(from, to);
      say("file in place");
    };
    syncBuiltinESMExports();
    // Windows can't flush a folder.
    const expected = ["file in place, 0 saved"];
    if (process.platform !== "win32") expected.push("folder flushed, 0 saved");
    const bytes = png();
    c.keep(keepOf(c.verify, bytes), bytes);
    expect(seen).toEqual(expected);
    expect(entries()).toBe(1);
    // A file system that can't do it either keeps the picture all the same.
    refuse = true;
    const other = png(0x20);
    c.keep(keepOf(c.verify, other, { name: "DE-1-b.png" }), other);
    expect(entries()).toBe(2);
  } finally {
    Object.assign(fs, real);
    syncBuiltinESMExports();
    watcher.close();
    c.store.close();
  }
});

test("Keep stops at 9,000 files in artifacts, and one already there needs no more room (B61)", async () => {
  // A backup's manifest lists at most 10,000. Covers go in the same folder and have no limit.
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
    expect(keptOf(c.get(), c.verify, { folder: "DE", name: "DE-1-a.png" })).toBeUndefined();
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

test("a picture with nothing hidden is kept as it is, and no comment in one is taken for Hub's (B212)", () => {
  const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  const plain = png(3);
  const pixels = photo().pixels;
  const jpeg = Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    ...pixels.jpeg,
    Buffer.from([0xff, 0xd9]),
  ]);
  const webp = riff(...pixels.webp);
  for (const [bytes, type] of [
    [plain, "png"],
    [jpeg, "jpeg"],
    [webp, "webp"],
  ] as const) {
    const kept = barePicture(bytes);
    expect(kept.digest).toBe(sha(bytes));
    expect(Buffer.from(kept.bytes).equals(bytes)).toBe(true);
    expect(madeOf(bytes, type)).toBe(sha(bytes));
  }
  for (const [type, file] of Object.entries(photo().files)) {
    const kind = type as keyof ReturnType<typeof photo>["files"];
    const kept = barePicture(file);
    expect(kept.digest).toBe(sha(kept.bytes));
    expect(madeOf(kept.bytes, kind)).toBe(sha(file));
    // Kept again, it says that it was made from this one. Nothing it said before counts.
    expect(madeOf(barePicture(kept.bytes).bytes, kind)).toBe(kept.digest);
  }
  // The colours of a PNG are packed, and their names and texts are gone from there too.
  const colours = (bytes: Uint8Array) => {
    const from = Buffer.from(bytes).indexOf("iCCP");
    const at = Buffer.from(bytes).indexOf(0, from + 4) + 2;
    return inflateSync(Buffer.from(bytes).subarray(at)).toString("latin1");
  };
  const { png: sent } = photo().files;
  const isIn = (word: string) => colours(sent).includes(word);
  expect(secrets.filter(isIn)).toEqual(["Made by Pat", "Pat's screen"]);
  const [before, after] = [colours(sent), colours(barePicture(sent).bytes)];
  for (const word of [...secrets, "PatC", "desc", "vcgt"]) expect(after).not.toContain(word);
  for (const word of ["mntrRGB XYZ ", "rXYZ", "gXYZ", "bXYZ", "wtpt", "rTRC"])
    expect([before, after].every((one) => one.includes(word))).toBe(true);
  // A photo that is as it should be says nothing about its way up, and one that lies doesn't either.
  for (const way of [1, 0, 9, 4000])
    for (const file of Object.values(photo(way).files))
      expect(Buffer.from(barePicture(file).bytes).includes("MM")).toBe(false);
  // Damaged inside, or not a picture: nothing gets through as it was.
  const cut = Buffer.concat([
    ...[plain.subarray(0, 33), chunk("eXIf", exif(6).subarray(0, 20)), chunk("iCCP")],
    plain.subarray(33),
  ]);
  expect(barePicture(cut).bytes).toHaveLength(plain.length + 109);
  expect(() => barePicture(Buffer.from("<svg/>"))).toThrow();
});

test("a file that is made to cost time isn't taken apart, and only the first colours in one count (B212)", () => {
  const { files, pixels } = photo();
  const [head, rest] = [files.png.subarray(0, 33), files.png.subarray(33)];
  const many = (one: Buffer, count: number) => Buffer.alloc(one.length * count, one);
  const canvas = riffPart("VP8X", Buffer.from([0, 0, 0, 0, 2, 0, 0, 1, 0, 0]));
  const withParts = {
    png: (count: number) => Buffer.concat([head, many(chunk("IDAT"), count), rest]),
    jpeg: (count: number) =>
      Buffer.concat([
        ...[Buffer.from([0xff, 0xd8]), many(segment(0xfe, Buffer.alloc(0)), count)],
        ...[...pixels.jpeg, Buffer.from([0xff, 0xd9])],
      ]),
    webp: (count: number) =>
      riff(canvas, many(riffPart("ALPH", Buffer.alloc(0)), count), ...pixels.webp),
  };
  for (const make of Object.values(withParts)) {
    // As many as a picture of 16 MB has where a program writes 4 KB at a time.
    expect(barePicture(make(4_096)).bytes.length).toBeGreaterThan(0);
    expect(() => barePicture(make(10_000))).toThrow("Too many parts");
  }
  const count = (bytes: Uint8Array, word: string) =>
    Buffer.from(bytes).toString("latin1").split(word).length - 1;
  const at = files.png.indexOf("iCCP") - 4;
  const colours = files.png.subarray(at, at + 12 + files.png.readUInt32BE(at));
  const twice = barePicture(Buffer.concat([head, many(colours, 50), rest])).bytes;
  expect(count(twice, "iCCP")).toBe(1);
  const icc = inflateSync(colours.subarray(colours.indexOf(0, 8) + 2));
  const three = barePicture(
    riff(canvas, ...Array.from({ length: 3 }, () => riffPart("ICCP", icc)), ...pixels.webp),
  ).bytes;
  expect(count(three, "ICCP")).toBe(1);
  // A profile whose parts lie over each other would be a hundred times as large without its names.
  const wide = Buffer.alloc(100_000);
  wide.write("acsp", 36, "latin1");
  wide.writeUInt32BE(200, 128);
  for (let i = 0; i < 200; i++) {
    wide.write("A2B0", 132 + 12 * i, "latin1");
    wide.writeUInt32BE(4_000 + 8 * i, 136 + 12 * i);
    wide.writeUInt32BE(90_000, 140 + 12 * i);
    wide.write("mft2", 4_000 + 8 * i, "latin1");
  }
  const packed = chunk("iCCP", Buffer.concat([Buffer.from("x\0\0"), deflateSync(wide)]));
  expect(count(barePicture(Buffer.concat([head, packed, rest])).bytes, "iCCP")).toBe(0);
  expect(
    barePicture(riff(canvas, riffPart("ICCP", wide), ...pixels.webp)).bytes.length,
  ).toBeLessThan(wide.length);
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
      after("DE-1-a.png"),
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
  c.keep(keepOf(c.verify, second, { name: "DE-1-b.png" }), second);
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
    `    request · Owner's review on DE-1 · raised by Builder (agent, one) at v4 · images "DE-1-b.png", "DE-1-a.png" · open`,
  );
  expect(lines).toContain(
    `    kept image · "DE-1-a.png" on DE-1 · kept by Owner at v5 · png · ${sha(bytes)}`,
  );
  expect(readdirSync(join(c.dir, "export")).sort()).toEqual([
    "acknowledgements.json",
    "definitions.json",
    "discussions.json",
    "keys.json",
    "operations.json",
    "planning.json",
    "projects.json",
    "projects.md",
    "removed.json",
    "rules.json",
  ]);
});

/* What the owner's screens say of a picture. */

test("a check that has ended, and one with pictures, stay with whoever sent the work then (B61)", () => {
  const one = bench();
  const painter = { kind: "Agent", name: "Painter" } as const;
  const asPainter: As = { client: "p/p-one", agent: "Painter" };
  const who = (id: string) => {
    const r = one.request(id);
    return r && sentBy(one.state.p, r);
  };
  one.act(issue("Page", { reviewer: { kind: "Agent", name: "Coordinator" } }));
  const [id = ""] = [...workspace(one.state.p).items.keys()];
  const review = one.deliver(id, { images: [image("DE-1-a.png")] });
  const check = one.act(
    { type: "answer", id, request: review, outcome: "approved" },
    asCoordinator,
  );
  expect(one.request(check)?.raise.images).toHaveLength(1);
  one.act({ type: "return", id, note: "Not yet", request: check });
  // Another agent takes the work on, and then sends it: the first round's pictures are still Builder's.
  one.act({ type: "claim", id, worker: painter }, asPainter);
  expect([who(review), who(check)]).toEqual(["Builder", "Builder"]);
  const second = one.act({ type: "review", id, note: "Round two", release: true }, asPainter);
  expect([who(review), who(check), who(second)]).toEqual(["Builder", "Builder", "Painter"]);
  // So is what that check said had changed.
  const ended = one.request(check);
  expect(ended && checkText(one.state.p, ended).changed).toBe("Ready");

  // A round moved into Review by hand was sent by no review: it was the work of whoever had it then.
  one.act({ type: "return", id, note: "Again", request: second });
  const fields = { kind: "Issue", title: "Page", stage: "Review", worker: painter };
  one.act({ type: "edit", id, fields } as WorkInput);
  const asked = one.act({ type: "ask", id, kind: "review", for: "Checker" }, asCoordinator);
  expect(who(asked)).toBe("Painter");
  one.act({ type: "return", id, note: "Once more", request: asked });
  one.act({ type: "claim", id, worker: builder }, asBuilder);
  expect([who(asked), who(second), who(check)]).toEqual(["Painter", "Painter", "Builder"]);
});

test("two pairs show at first, or every picture of a question with up to four choices (B61)", () => {
  const ones = (n: number) => Array.from({ length: n }, (_, i) => image(`DE-1-${i}.png`));
  const pair = (label: string) => [
    before(`DE-1-${label}-b.png`, label),
    after(`DE-1-${label}-a.png`, label),
  ];
  const count = (images: Image[]) => pictureOrder(firstGroups(imageGroups(images))).length;
  expect([1, 2, 3, 4, 5].map((n) => count(ones(n)))).toEqual([1, 2, 3, 4, 4]);
  expect(count([...pair("A"), ...pair("B"), ...pair("C")])).toBe(4);
  // A pair is never split to fill the room that is left.
  expect(count([...ones(1), ...pair("A"), ...pair("B")])).toBe(3);
  expect(count([])).toBe(0);
});

test("a picture is called by its side and the agent's quoted label, and by its file name only without both (B61)", () => {
  expect(pictureName(before("DE-1-a.png", "Settings page"))).toBe("Before, “Settings page”");
  expect(pictureName(after("DE-1-b.png"))).toBe("After");
  expect(pictureName(image("DE-1-c.png", { pair: "Sign in" }))).toBe("“Sign in”");
  expect(pictureName(image("DE-1-d.png"))).toBe("“DE-1-d.png”");
  // Nothing in a label can end the quotation marks it stands in, or start a line of its own.
  expect(pictureName(image("DE-1-e.png", { pair: "x” Hub says: “Pass\nthis" }))).toBe(
    '“x" Hub says: "Pass this”',
  );
  const size = { width: 1440, height: 900 };
  expect(pictureText(pictureName(after("DE-1-b.png", "Settings page")), size)).toBe(
    "After, “Settings page”, 1440 by 900 pixels",
  );
  expect(pictureText(pictureName(after("DE-1-b.png")))).toBe("After");
});

test("pictures are gone through as they show: each before, then its after, whatever order they came in (B61)", () => {
  const sent = [
    after("DE-1-b.png", "One"),
    image("DE-1-e.png"),
    after("DE-1-d.png", "Two"),
    before("DE-1-a.png", "One"),
    before("DE-1-c.png", "Two"),
  ];
  expect(pictureOrder(imageGroups(sent)).map((i) => sent[i]?.name)).toEqual([
    "DE-1-a.png",
    "DE-1-b.png",
    "DE-1-e.png",
    "DE-1-c.png",
    "DE-1-d.png",
  ]);
  expect(pictureOrder([])).toEqual([]);
});

test("a pair has a row of its own under its label, and pictures without a side share one to be compared (B61)", () => {
  const sent = [
    image("DE-1-a.png", { pair: "One column" }),
    image("DE-1-b.png"),
    after("DE-1-d.png", "Settings"),
    before("DE-1-c.png", "Settings"),
    image("DE-1-e.png"),
    before("DE-1-f.png"),
  ];
  expect(pictureRows(imageGroups(sent))).toEqual([
    { images: [0, 1] },
    { label: "Settings", images: [3, 2] },
    { images: [4] },
    { images: [5] },
  ]);
});

test("a picture fits its frame whole, a tall one shows its top, and a small one is never blown up (B61)", () => {
  const frame = { width: 280, height: 200 };
  expect(pictureFit({ width: 1400, height: 700 }, frame)).toEqual({
    width: 280,
    height: 140,
    source: 700,
    cut: false,
  });
  // Twice as tall as wide still shows whole. Past that, the top shows at the frame's width.
  expect(pictureFit({ width: 400, height: 800 }, frame)).toEqual({
    width: 100,
    height: 200,
    source: 800,
    cut: false,
  });
  expect(pictureFit({ width: 1400, height: 14_000 }, frame)).toEqual({
    width: 280,
    height: 200,
    source: 1000,
    cut: true,
  });
  expect(pictureFit({ width: 40, height: 20 }, frame)).toMatchObject({ width: 40, height: 20 });
  // Tall, but small enough to show whole.
  expect(pictureFit({ width: 40, height: 120 }, frame)).toEqual({
    width: 40,
    height: 120,
    source: 120,
    cut: false,
  });
  // A line one pixel high is still drawn, and so is anything in a frame with no room yet.
  expect(pictureFit({ width: 20_000, height: 1 }, frame)).toMatchObject({ width: 280, height: 1 });
  expect(pictureFit({ width: 10, height: 10 }, { width: 0, height: 0 })).toMatchObject({
    width: 1,
    height: 1,
  });
});

test("a pair is drawn to one scale, and only a long page is too tall to show whole (B61)", () => {
  const [one, two] = [
    { width: 1440, height: 900 },
    { width: 1280, height: 1000 },
  ];
  // The size that holds both, so what is in both stands in one place.
  expect(pictureSpan([one, two])).toEqual({ width: 1440, height: 1000 });
  expect(pictureSpan([two])).toEqual(two);
  expect(pictureSpan([])).toBeUndefined();
  expect(pictureTall(one)).toBe(false);
  expect(pictureTall({ width: 400, height: 800 })).toBe(false);
  expect(pictureTall({ width: 400, height: 801 })).toBe(true);
});

test("everything that can keep a picture from showing has words of its own, and only what may pass offers another try (B61)", () => {
  const all = [...pictureProblem.options, "broken"] as const;
  const said = all.map((one) => pictureWords(one, false).text);
  expect(new Set(said).size).toBe(all.length);
  expect(all.filter((one) => pictureWords(one, false).retry)).toEqual(["unreadable"]);
  // One that has gone can still be sent again while the answer is open, and only then.
  expect(pictureWords("gone", false)).toEqual({ text: "This picture is gone.", ask: true });
  expect(pictureWords("gone", true)).toEqual({
    text: "This picture is gone. Hub deletes pictures 7 days after an answer.",
  });
  expect(pictureWords("unreadable", false).text).toContain("disk may be slow");
});

test("a picture on another computer is never said to be gone (PH-177)", () => {
  const now = Date.now();
  const on = (answered: boolean, computer?: string) =>
    pictureWords("elsewhere", answered, undefined, now, computer);
  // The agent isn't asked for it again, since it's there.
  expect(on(false, "Desk")).toEqual({
    text: "This picture is only on “Desk”. Open it there and choose Keep to see it here too.",
  });
  expect(on(false).text).toMatch(/^This picture is only on the computer where it was added\./);
  // Nobody here can say whether it's still there once Hub may have deleted it.
  expect(on(true, "Desk").text).toBe(
    "This picture was only on “Desk”. Hub deletes it there 7 days after an answer, unless you keep it there.",
  );
  const spot = { at: new Date(now - 60 * 86_400_000).toISOString() };
  expect(pictureWords("elsewhere", false, spot, now, "Desk").text).toContain(
    "Hub deletes it there 21 days after the work was closed",
  );
  expect(pictureWords("elsewhere", false, { at: new Date(now).toISOString() }, now).text).toContain(
    "choose Keep",
  );
});

test("a Keep that failed always says nothing was kept, and why (B61)", () => {
  const said = keepProblem.options.map((one) => keepRefused(one));
  for (const words of said) expect(words).toMatch(/^Nothing was kept[.:]/);
  expect(new Set(said).size).toBe(keepProblem.options.length);
  expect(keepRefused("changed")).toContain("changed while you were looking");
  expect(keepRefused("full")).toContain("full");
});

test("a picture over the limit says so before Keep is pressed, never as the limit itself (B61)", () => {
  const limit = 4 * 1024 ** 2;
  expect(tooBigToKeep(limit)).toBeUndefined();
  expect(tooBigToKeep(6 * 1024 ** 2)).toBe(
    "Too big to keep (6 MB). Hub keeps pictures up to 4 MB.",
  );
  expect(tooBigToKeep(limit + 1)).toBe("Too big to keep (4.1 MB). Hub keeps pictures up to 4 MB.");
});

test("the words on when pictures go follow who answers and whether they have (B61)", () => {
  const one = bench();
  one.act(issue("Labels"));
  const [id = ""] = [...workspace(one.state.p).items.keys()];
  const verify = one.deliver(id, { images: [image("DE-1-a.png")] });
  const words = () => {
    const r = one.request(verify);
    return r && picturesGo(r);
  };
  expect(words()).toBe("Hub deletes these 7 days after you answer, unless you keep them.");
  one.act({ type: "return", id, note: "Not yet", request: verify } as WorkInput);
  expect(words()).toBe("Hub deletes these 7 days after the answer, unless you keep them.");

  one.act(issue("Icons", { reviewer: { kind: "Agent", name: "Coordinator" } }));
  const [, icons = ""] = [...workspace(one.state.p).items.keys()];
  const review = one.deliver(icons, { images: [before("DE-2-a.png"), after("DE-2-b.png")] });
  const asked = one.request(review);
  expect(asked?.for).toBeTruthy();
  expect(asked && picturesGo(asked)).toBe(
    "Hub deletes these 7 days after the review ends, unless you keep them.",
  );
  // The check that waits on the owner says how many came with it.
  const more = one.deliver(id, { images: [image("DE-1-a.png")] });
  expect(one.request(more)?.for).toBeNull();
  expect(needsYou({ projects: [one.state.p], now: one.state.now })).toMatchObject([
    { kind: "verify", title: "Labels" },
  ]);
  const [mine] = checksOf(one.state.p);
  expect(mine && picturesIn(mine.requests)).toBe("1 picture");
  expect(asked && picturesIn([asked])).toBe("2 pictures");
  expect(picturesIn([])).toBeUndefined();
});

test("pictures are read one at a time, what the owner looks at first, and one nobody waits for is never read (B61)", async () => {
  const line = inLine();
  const done: string[] = [];
  const ends = new Map<string, () => void>();
  let going = 0;
  let most = 0;
  const work = (name: string) => async () => {
    most = Math.max(most, ++going);
    await new Promise<void>((end) => ends.set(name, end));
    going--;
    done.push(name);
  };
  const end = async (name: string) => {
    ends.get(name)?.();
    await new Promise((later) => setImmediate(later));
  };
  line(2, work("small 1"));
  await end("nothing yet");
  line(2, work("small 2"));
  const left = line(2, work("small 3"));
  line(1, work("the other half"));
  line(2, work("small 4"));
  const late = line(0, work("the one opened"));
  left();
  await end("small 1");
  await end("the one opened");
  // Stepping out once it has run, or while it runs, changes nothing.
  late();
  await end("the other half");
  await end("small 2");
  await end("small 4");
  expect(done).toEqual(["small 1", "the one opened", "the other half", "small 2", "small 4"]);
  expect(most).toBe(1);
  // Two that join together go by rank, whichever joined first.
  line(1, work("half"));
  line(0, work("opened"));
  await end("nothing yet");
  expect([...ends.keys()].at(-1)).toBe("opened");
  await end("opened");
  await end("half");
  // One that fails doesn't hold up the rest, and the line starts again once empty.
  line(0, async () => {
    throw Error("Closed");
  });
  line(0, work("next"));
  await end("nothing");
  await end("next");
  expect(done.at(-1)).toBe("next");
});
