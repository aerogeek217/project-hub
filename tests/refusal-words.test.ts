import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { Sessions, workReply } from "../apps/desktop/agents";
import { release, toolsLevel } from "../packages/contracts/clients";
import type { WorkInput } from "../packages/contracts/work";
import { refusalWords } from "../packages/core/clients";
import { callOwner, listen } from "../packages/platform/channel";
import { openCatalog } from "../packages/sqlite";
import { connected } from "./fixtures/toolTexts";

/*
 * A refusal that names only its reason leaves an agent guessing, so each says what is so and what
 * to do now (B161, ADR 0083). Made-up projects only.
 */

type Reply = Record<string, unknown> & { ok: boolean; reason?: string; why?: string };
let store: Awaited<ReturnType<typeof openCatalog>>;
let sessions: Sessions;
let projectId = "";
let other = "";
const secrets = { builder: "", scout: "", lead: "" };
beforeAll(async () => {
  store = await openCatalog(":memory:");
  sessions = new Sessions(store, async (caller, method, ...args) =>
    method === "work" ? workReply(store, caller, ...args) : undefined,
  );
  const made = (title: string, key: string) =>
    store.save({
      ...{ version: 2, requestId: crypto.randomUUID(), expectedRevision: 0 },
      fields: { title, key },
    }).id;
  [projectId, other] = [made("Pocket Synth", "PS"), made("Lamp", "LA")];
  const grant = async (name: string) =>
    (await sessions.open({ type: "grant", name, projectId, write: true })).secret;
  [secrets.builder, secrets.scout] = [await grant("Builder"), await grant("Scout")];
  secrets.lead = (await sessions.open({ type: "session", name: "Lead" })).secret;
}, 30_000);
afterAll(() => {
  vi.useRealTimers();
  sessions.close();
  store.close();
});
beforeEach(() => {
  vi.useRealTimers();
});

const at = () => store.get(projectId)?.revision ?? 0;
const ask = async (by: keyof typeof secrets, operation: string, payload: object) =>
  (await callOwner(secrets[by], {
    ...{ schemaVersion: 1, requestId: crypto.randomUUID(), operation, payload, session: "one" },
    client: { version: release, tools: toolsLevel },
  })) as Reply;
/** The same for a write, on the project as it is. */
const write = (by: keyof typeof secrets, operation: string, payload: object) =>
  ask(by, operation, { expectedRevision: at(), ...payload });
const act = (action: object, project = projectId) =>
  store.work(
    {
      ...{ projectId: project, requestId: crypto.randomUUID() },
      expectedRevision: store.get(project)?.revision ?? 0,
      action: action as WorkInput,
    },
    "desktop-owner",
  );
let made = 0;
/** A new issue, by its key and ID. */
function issue(title: string, project = projectId) {
  const p = act({ type: "create", fields: { kind: "Issue", title } }, project);
  const work = p.history.at(-1)?.work;
  const id = work && "item" in work ? work.item.id : "";
  made += project === projectId ? 1 : 0;
  return { key: `PS-${made}`, id };
}
const options = [{ title: "Round" }, { title: "Square" }];
/** Every write that takes a claim. */
const writes = (id: string): [string, object][] => [
  ["progress", { id, note: "Halfway" }],
  ["review", { id, note: "Done", evidence: "abc", verification: "Ran it", remaining: "None" }],
  ["task", { parent: id, title: "Measure it" }],
  ["handoff", { id, note: "Yours", recipient: "Scout", kind: "Agent" }],
  ["release", { id, note: "Halfway" }],
  ["decide", { id, question: "Which knob?", options, default: "Round", blocks: true }],
];

test("a write without a claim says whether it ran out or was never there, and what to do", async () => {
  const { key } = issue("Tune the filter");
  const never =
    "You have no claim on this now. Inspect the item, and if nobody else has it, claim it and send this once more.";
  for (const [tool, payload] of writes(key))
    expect(await write("builder", tool, payload), tool).toMatchObject({
      ...{ ok: false, reason: "expired", why: never },
    });
  expect((await write("builder", "claim", { id: key })).ok).toBe(true);
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 31 * 60_000 });
  const ranOut =
    "Your claim has run out. Inspect the item, and if nobody else has it, claim it again and send this once more.";
  for (const [tool, payload] of writes(key)) {
    expect(await write("builder", tool, payload), tool).toMatchObject({
      ...{ ok: false, reason: "expired", why: ranOut },
    });
    // Whoever never had it isn't told that theirs ran out.
    expect(await write("scout", tool, payload), tool).toMatchObject({ why: never });
  }
  // And that is what helps.
  expect((await write("builder", "claim", { id: key })).ok).toBe(true);
  expect((await write("builder", "progress", { id: key, note: "Halfway" })).ok).toBe(true);
});

test("what somebody else has is theirs, and one's own is one's own", async () => {
  const { key, id } = issue("Fit a spring");
  expect((await write("builder", "claim", { id: key })).ok).toBe(true);
  const theirs = { ok: false, reason: "claimed", why: "Somebody else has this. Leave it to them." };
  for (const [tool, payload] of [...writes(key), ["claim", { id: key }] as const])
    expect(await write("scout", tool, payload), tool).toMatchObject(theirs);
  // Hub's own action for it says the same.
  const work = (by: "lead", action: object) =>
    ask(by, "desktop", {
      method: "work",
      input: { projectId, requestId: crypto.randomUUID(), expectedRevision: at(), action },
    });
  expect(await work("lead", { type: "release", id })).toMatchObject(theirs);
  expect(await write("builder", "claim", { id: key })).toMatchObject({
    ...{ ok: false, reason: "claimed" },
    why: "You have this already. progress renews your claim.",
  });
  // A step under it is theirs as well.
  const step = await write("builder", "task", { parent: key, title: "Measure it" });
  made++;
  expect(await write("scout", "claim", { id: step.key })).toMatchObject(theirs);
  // The owner took it back, which nothing else may hide.
  act({ type: "release", id });
  expect((await write("builder", "progress", { id: key, note: "Halfway" })).why).toMatch(
    /^The owner took this work back/,
  );
});

test("the holder hears why their own claim stands in the way", async () => {
  const { id } = issue("Draw the lid");
  const work = (action: object) =>
    ask("lead", "desktop", {
      method: "work",
      input: { projectId, requestId: crypto.randomUUID(), expectedRevision: at(), action },
    });
  const claim = { projectId, id, expectedRevision: at(), resources: ["src/lid", "src/box"] };
  expect((await ask("lead", "claim", claim)).ok).toBe(true);
  expect(await work({ type: "writes", id, resources: ["src/lid"], note: "Less" })).toMatchObject({
    reason: "claimed",
    why: expect.stringMatching(/^While you have a claim/),
  });
  expect((await work({ type: "release", id, note: "Halfway" })).ok).toBe(true);
});

test("the owner's window goes on using words of its own", async () => {
  const { id } = issue("Paint the panel");
  expect((await write("builder", "claim", { id })).ok).toBe(true);
  const action = { type: "claim", id, worker: { kind: "Human", name: "Owner" } };
  const input = { projectId, requestId: crypto.randomUUID(), expectedRevision: at(), action };
  expect(workReply(store, { authorize: () => {} }, input)).toEqual({
    ok: false,
    reason: "claimed",
  });
});

test("nothing there and a pause each have their words, and say nothing of another project", async () => {
  issue("Secret", other);
  const missing = { ok: false, reason: "unavailable", why: refusalWords.unavailable };
  // A key of another project is answered like one that nobody ever gave.
  for (const id of ["PS-99", "LA-1", "LA-99"]) {
    expect(await ask("builder", "inspect", { id }), id).toMatchObject(missing);
    expect(await write("builder", "claim", { id }), id).toMatchObject(missing);
  }
  const gone = crypto.randomUUID();
  expect(await ask("lead", "project", { projectId: gone })).toMatchObject(missing);
  expect(await ask("lead", "list", { projectId: gone })).toMatchObject(missing);
  sessions.pause(true);
  try {
    const paused = { ok: false, reason: "paused", why: refusalWords.paused };
    const { key, id } = { key: "PS-1", id: crypto.randomUUID() };
    expect(await write("builder", "progress", { id: key, note: "x" })).toMatchObject(paused);
    const input = { projectId, requestId: id, expectedRevision: at(), action: { type: "x" } };
    const action = { type: "release", id };
    expect(
      await ask("lead", "desktop", { method: "work", input: { ...input, action } }),
    ).toMatchObject(paused);
    expect((await ask("builder", "list", {})).ok).toBe(true);
  } finally {
    sessions.pause(false);
  }
});

test("the connector says when Hub gives no answer, and when it is older than what was asked", async () => {
  const calls = [
    { name: "progress", arguments: { id: "PS-1", note: "x", expectedRevision: 1, requestId: "x" } },
  ];
  const closed = await connected({ secret: "a".repeat(64), calls });
  expect(JSON.parse(closed.replies[0] ?? "")).toEqual({
    ...{ ok: false, reason: "unavailable" },
    why: "Hub didn't answer. It may be closed, or your access may have ended. What you sent may have gone through all the same.",
  });
  // As an app from before tools level 32 answers, which takes only an offset there.
  const older = await listen((input) => {
    const { operation, payload } = input as { operation: string; payload: object };
    const odd = Object.keys(payload).some((key) => key !== "offset" && key !== "projectId");
    if (operation === "inspect") return { ok: false, reason: "unavailable" };
    return operation === "list" && !odd ? { ok: true } : { ok: false, reason: "invalid" };
  });
  try {
    const { replies } = await connected({
      secret: older.secret,
      calls: [
        { name: "list", arguments: { stage: "Doing", short: true } },
        { name: "list", arguments: { offset: 25 } },
        { name: "list", arguments: { status: "Doing" } },
        { name: "inspect", arguments: { id: "PS-99" } },
        { name: "search", arguments: { words: "slider" } },
      ],
    });
    expect(replies.map((text) => JSON.parse(text))).toEqual([
      {
        ...{ ok: false, reason: "invalid" },
        why: "This Hub is older. Ask without stage, epic, who, ready and short.",
      },
      { ok: true },
      { ok: false, reason: "invalid" },
      // It did answer, so nothing is said of a Hub that doesn't.
      { ok: false, reason: "unavailable" },
      // One from before tools level 33 has no search (B162).
      {
        ...{ ok: false, reason: "invalid" },
        why: "This Hub is older and has no search. Look with list.",
      },
    ]);
  } finally {
    older.close();
  }
}, 30_000);
