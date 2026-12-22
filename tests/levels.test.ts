import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test, vi } from "vitest";
import {
  agentName,
  definitionsReply,
  planReply,
  Sessions,
  workFailure,
} from "../apps/desktop/agents";
import { type Project, project } from "../packages/contracts";
import { defaults, preferences } from "../packages/contracts/preferences";
import { decide, hiddenText, raise } from "../packages/contracts/requests";
import {
  type ReviewLevel,
  type ReviewSetting,
  reviewLevels,
  type WorkInput,
  workCommand,
  workEvent,
} from "../packages/contracts/work";
import { details } from "../packages/core";
import { foundBugs } from "../packages/core/checks";
import { levelOf, levelsIn } from "../packages/core/levels";
import { preview } from "../packages/core/planning";
import { configure } from "../packages/core/preferences";
import { openOn, requests } from "../packages/core/requests";
import { isAgentTask } from "../packages/core/tiers";
import { applyWork, WorkError, workspace } from "../packages/core/work";
import { callOwner } from "../packages/platform/channel";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import {
  type As,
  asBuilder,
  asCoordinator,
  bench,
  builder,
  catalog,
  issue,
  now,
  owner,
  refusal,
  temp,
} from "./fixtures/requirements";

/* How much the owner checks (B63). Synthetic projects, in memory or in temporary catalogs only. */

type Bench = ReturnType<typeof bench>;
const third: As = { client: "d/one", agent: "Third" };
const words = {
  set: "Only the owner sets how much they check.",
  mark: "The owner wants to check this item themselves.",
  add: "Only the owner adds work here. Send it to their triage with issue.",
  triage: "Only the owner takes in or puts away work here. Leave it in their triage.",
  dismiss: "Only the owner puts away work here. If you think it should go, ask them with decide.",
  restore:
    "Only the owner brings back work that was put away here. Send it to their triage with issue, and say why.",
  promote:
    "The owner checks everything, so only they make a project of an idea. Add what you have to the idea as a turn, and leave the rest to them.",
  note: "Say in note what you checked and how. It may be all the owner sees.",
  withNote: "Close this with close and a note, once it is in Review.",
  did: "Work can't be closed by the agent that did it.",
};
const no = (why: string) => ({ reason: "forbidden", why });
/** An agent's own step reports a concern under work the owner is done with. */
const unseen = (key: string, how: string) =>
  `${key} above this ${how}, so the owner wouldn't see this problem. File it with issue, then send this review again without it.`;
/** An agent's close where the owner checks everything, and what to do instead. */
const handsOn = (instead = "It is already in Review for them.") =>
  no(`The owner checks everything here themselves, so no agent closes it. ${instead}`);
const looser = (key: string) =>
  no(`This would put ${key} where the owner checks less. Only the owner does that.`);
const epic = (title: string, more: object = {}) =>
  ({ type: "create", fields: { kind: "Epic", title, ...more } }) as WorkInput;
const step = (title: string, parent: string, more: object = {}) =>
  ({ type: "create", fields: { kind: "Subtask", title, parent, ...more } }) as WorkInput;
const level = (level: ReviewLevel | null, capability?: string): WorkInput => ({
  type: "level",
  level,
  ...(capability ? { capability } : {}),
});
const claim = (b: Bench, id: string, as = asBuilder) =>
  b.act({ type: "claim", id, worker: { kind: "Agent", name: as.agent ?? "" } }, as);
/** The level of an item as the next write would judge it, and whose setting it is. */
const standing = (b: Bench, id: string) => {
  const { level, from } = levelOf(
    b.state.p,
    b.item(id),
    workspace(b.state.p).items,
    b.state.standard,
  );
  return `${level} by ${from}`;
};
/** The owner sends work back with a bug: the bug's ID. */
function bugIn(b: Bench, id: string, title = "Drifts") {
  const bug = crypto.randomUUID();
  const request = openOn(b.state.p, id)[0]?.id as string;
  b.act({ type: "return", id, note: title, request, bug: { id: bug, title } });
  return bug;
}

/* Nothing changes until the owner chooses */

/**
 * What an agent's writes come to in every case B60 and B62 decide, in a project with
 * some level. The IDs in a refusal are blanked, since they differ from run to run.
 */
function closeCases(set: (b: Bench, area: string) => void) {
  const results: [string, unknown][] = [];
  const blank = (why: object) =>
    JSON.parse(JSON.stringify(why).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "ID"));
  const run = (title: string, play: (b: Bench, area: string) => () => unknown) => {
    const b = bench();
    const area = b.act(epic("Sound"));
    set(b, area);
    let last: () => unknown;
    try {
      last = play(b, area);
    } catch (e) {
      // Hands-on refuses some of what leads up to a case.
      if (!(e instanceof WorkError)) throw e;
      results.push([title, `never got there: ${e.why}`]);
      return;
    }
    const before = b.state.p;
    try {
      last();
    } catch {
      results.push([title, blank(refusal(last))]);
      expect(b.state.p).toBe(before);
      return;
    }
    const { work } = b.state.p.history.at(-1) ?? {};
    if (!work || !("item" in work)) throw Error("No item");
    const { stage, check } = work.item;
    const more = `${work.unchecked ? " unchecked" : ""}${check ? ` for ${check.kind}` : ""}`;
    results.push([title, `${work.type} ${stage}${more}`]);
  };
  const made = (b: Bench, parent: string, more: object = {}, extra: object = {}) =>
    b.act(issue("Trim the oscillator", { parent, ...more }, extra));
  const done = (b: Bench, id: string, as = asCoordinator) => b.move(id, { stage: "Done" }, as);
  const close = (b: Bench, id: string, as = asCoordinator, more: object = {}) =>
    b.act({ type: "close", id, ...more }, as);

  run("another agent closes it, with no note", (b, area) => {
    const id = made(b, area);
    b.deliver(id);
    return () => close(b, id);
  });
  run("another agent closes it by an edit", (b, area) => {
    const id = made(b, area);
    b.deliver(id);
    return () => done(b, id);
  });
  run("it has the owner's mark", (b, area) => {
    const id = made(b, area, {}, { ownerCheck: true });
    b.deliver(id);
    return () => close(b, id);
  });
  run("by the agent that did it", (b, area) => {
    const id = made(b, area);
    b.deliver(id);
    return () => close(b, id, { client: "h/one", agent: "Builder" });
  });
  run("by its worker's grant under another name", (b, area) => {
    const id = made(b, area);
    b.deliver(id);
    return () => done(b, id, { client: "g/two", agent: "Coordinator" });
  });
  run("by the agent that filed it", (b, area) => {
    const id = b.act(issue("Label the pots", { parent: area }), asCoordinator);
    return () => done(b, id);
  });
  run("by the agent that started it", (b, area) => {
    const id = made(b, area);
    b.move(id, { stage: "Review" }, asCoordinator);
    return () => close(b, id);
  });
  run("nobody has worked on it", (b, area) => {
    const id = made(b, area);
    return () => done(b, id);
  });
  run("its review reports a concern", (b, area) => {
    const id = made(b, area);
    claim(b, id);
    const review = { type: "review", id, note: "Ready", release: true } as const;
    b.act({ ...review, concerns: ["failed-tests"] }, asBuilder);
    return () => close(b, id);
  });
  run("a task under it reports a concern", (b, area) => {
    const id = made(b, area);
    claim(b, id);
    const task = b.act(step("Store the token", id), asBuilder);
    b.act({ type: "review", id: task, note: "Done", concerns: ["security"] }, asBuilder);
    b.act({ type: "review", id, note: "Ready", release: true }, asBuilder);
    return () => close(b, id);
  });
  const reviewer = { kind: "Agent", name: "Coordinator" };
  run("another agent's review is open", (b, area) => {
    const id = made(b, area, { reviewer });
    b.deliver(id);
    return () => close(b, id, third);
  });
  run("its named reviewer forgets the request", (b, area) => {
    const id = made(b, area, { reviewer });
    b.deliver(id);
    return () => close(b, id);
  });
  run("its named reviewer closes it", (b, area) => {
    const id = made(b, area, { reviewer });
    const request = b.deliver(id);
    return () => close(b, id, asCoordinator, { request });
  });
  run("it is the last piece of a user requirement", (b, area) => {
    const id = made(b, area, {}, { cites: [b.need("Stay in tune")] });
    b.deliver(id);
    return () => close(b, id);
  });
  run("it is that and has yet to be reviewed", (b, area) => {
    const id = made(b, area, {}, { cites: [b.need("Stay in tune")] });
    return () => done(b, id);
  });
  run("it is new work on a verified one", (b, area) => {
    const need = b.need("Stay in tune");
    b.verify([need]);
    const id = made(b, area, {}, { cites: [need] });
    b.deliver(id);
    return () => close(b, id);
  });
  run("it is the last piece of a technical one", (b, area) => {
    const id = made(b, area, {}, { cites: [b.need("One build", { for: "technical" })] });
    b.deliver(id);
    return () => close(b, id);
  });
  const found = (b: Bench, area: string, more: object = {}, extra: object = {}) => {
    const id = made(b, area, more, extra);
    b.deliver(id);
    return { id, bug: bugIn(b, id) };
  };
  run("a bug a check found is fixed", (b, area) => {
    const { bug } = found(b, area);
    return () => b.deliver(bug, third);
  });
  run("the same, with the failed work accepted meanwhile", (b, area) => {
    const { id, bug } = found(b, area);
    b.act({ type: "close", id, request: b.deliver(id) });
    return () => b.deliver(bug, third);
  });
  run("a bug on work with the owner's mark is fixed", (b, area) => {
    const { bug } = found(b, area, {}, { ownerCheck: true });
    return () => b.deliver(bug, third);
  });
  run("a bug that is a last piece is fixed", (b, area) => {
    const { id, bug } = found(b, area, {}, { cites: [b.need("Stay in tune")] });
    b.act({ type: "close", id, request: b.deliver(id) });
    return () => b.deliver(bug, third);
  });
  run("an agent's own task is done", (b, area) => {
    const id = made(b, area);
    claim(b, id);
    const task = b.act(step("Measure it", id), asBuilder);
    return () => b.act({ type: "review", id: task, note: "Done" }, asBuilder);
  });
  run("an agent's own task under finished work reports a concern", (b, area) => {
    const id = made(b, area);
    const task = b.act(step("Measure it", id), asBuilder);
    b.move(id, { stage: "Done" });
    claim(b, task);
    const review = { type: "review", id: task, note: "Done", concerns: ["security"] } as const;
    return () => b.act({ ...review, concerns: [...review.concerns] }, asBuilder);
  });
  run("an agent moves it to Review by hand", (b, area) => {
    const id = made(b, area);
    return () => b.move(id, { stage: "Review" }, asBuilder);
  });
  run("an agent finishes the area itself", (b, area) => {
    b.move(area, { stage: "Doing", worker: builder }, asBuilder);
    return () => done(b, area);
  });
  run("an agent adds the owner's work", (b, area) => () => {
    b.act(issue("Label the pots", { parent: area }), asCoordinator);
  });
  run("an agent adds it as done", (b, area) => () => {
    b.act(issue("Label the pots", { parent: area, stage: "Done" }), asCoordinator);
  });
  run("an agent takes in a finding", (b, area) => {
    const id = b.act(issue("It hums", { parent: area }, { suggest: true }), asBuilder);
    return () => b.act({ type: "accept", id }, asCoordinator);
  });
  run("an agent dismisses a finding", (b, area) => {
    const id = b.act(issue("It hums", { parent: area }, { suggest: true }), asBuilder);
    return () => b.act({ type: "dismiss", id }, asCoordinator);
  });
  run("an agent dismisses the owner's work", (b, area) => {
    const id = made(b, area);
    return () => b.act({ type: "dismiss", id }, asCoordinator);
  });
  run("an agent restores it", (b, area) => {
    const id = made(b, area);
    b.act({ type: "dismiss", id });
    return () => b.act({ type: "accept", id }, asCoordinator);
  });
  run("an agent makes its task the owner's work", (b, area) => {
    const id = made(b, area);
    claim(b, id);
    const task = b.act(step("Measure it", id), asBuilder);
    return () => b.move(task, { parent: area }, asBuilder);
  });
  run("an agent starts the owner's work", (b, area) => {
    const id = made(b, area);
    return () => claim(b, id);
  });
  return results;
}

test("a project without a level behaves as before", () => {
  const none = closeCases(() => {});
  const piece = "This may be the last piece of PS-R1, so the owner checks it.";
  expect(none).toEqual([
    ["another agent closes it, with no note", "close Done unchecked"],
    ["another agent closes it by an edit", "edit Done unchecked"],
    ["it has the owner's mark", no(words.mark)],
    ["by the agent that did it", no(words.did)],
    ["by its worker's grant under another name", no(words.did)],
    [
      "by the agent that filed it",
      no("Work can't be closed by the agent that filed it until another agent has worked on it."),
    ],
    [
      "by the agent that started it",
      no("Work can't be closed by the agent that started it until another agent has worked on it."),
    ],
    [
      "nobody has worked on it",
      no(
        "Nobody has worked on this yet, so an agent can't close it. Claim it and send it to review, or dismiss it.",
      ),
    ],
    [
      "its review reports a concern",
      no("This review reported failed tests, so the owner checks it."),
    ],
    [
      "a task under it reports a concern",
      no("A task under it reported a security-sensitive change, so the owner checks it."),
    ],
    ["another agent's review is open", no("A review by Coordinator is still open.")],
    [
      "its named reviewer forgets the request",
      no(
        "Your own review of this work is still open. Close it with close, passing that review's ID as request: ID.",
      ),
    ],
    ["its named reviewer closes it", "close Done unchecked"],
    [
      "it is the last piece of a user requirement",
      no(`${piece} It is already in Review for them.`),
    ],
    [
      "it is that and has yet to be reviewed",
      no(
        `${piece} Send it to review, and say in criteria whether each criterion is met and how you know.`,
      ),
    ],
    ["it is new work on a verified one", no(`${piece} It is already in Review for them.`)],
    ["it is the last piece of a technical one", "close Done unchecked"],
    ["a bug a check found is fixed", "review Done"],
    ["the same, with the failed work accepted meanwhile", "review Done"],
    ["a bug on work with the owner's mark is fixed", "review Review for verify"],
    ["a bug that is a last piece is fixed", "review Review for verify"],
    ["an agent's own task is done", "review Done"],
    // The one case here that isn't as before B63: it closed, and nobody saw the concern.
    [
      "an agent's own task under finished work reports a concern",
      { reason: "invalid", why: unseen("PS-2", "is already Done") },
    ],
    ["an agent moves it to Review by hand", "edit Review"],
    ["an agent finishes the area itself", "edit Done unchecked"],
    ["an agent adds the owner's work", "create To do"],
    [
      "an agent adds it as done",
      no(
        "An agent can't file the owner's work in Review or Done. File it to do, then claim it and send it to review.",
      ),
    ],
    ["an agent takes in a finding", "accept To do"],
    ["an agent dismisses a finding", "dismiss To do"],
    ["an agent dismisses the owner's work", "dismiss To do"],
    ["an agent restores it", "accept To do"],
    ["an agent makes its task the owner's work", "edit To do"],
    ["an agent starts the owner's work", "claim Doing"],
  ]);
  // Checkpoints is the same thing by name, wherever the owner says it, and over any default,
  // as long as no part of the project is Delegated.
  const said: Record<string, (b: Bench, area: string) => void> = {
    project: (b) => b.act(level("checkpoints")),
    area: (b, area) => b.act(level("checkpoints", area)),
    default: (b) => {
      b.state.standard = { level: "checkpoints" };
    },
    "project over a default": (b) => {
      b.state.standard = { level: "hands-on" };
      b.act(level("checkpoints"));
    },
    "area over a project": (b, area) => {
      b.act(level("hands-on"));
      b.act(level("checkpoints", area));
    },
    "a level taken away again": (b, area) => {
      for (const at of [undefined, area])
        for (const one of ["hands-on", null] as const) b.act(level(one, at));
    },
  };
  for (const [where, set] of Object.entries(said))
    expect([where, closeCases(set)]).toEqual([where, none]);
  // The cases do tell the levels apart.
  const differ = (one: ReviewLevel) =>
    closeCases((b) => b.act(level(one)))
      .filter(([, result], i) => JSON.stringify(result) !== JSON.stringify(none[i]?.[1]))
      .map(([title]) => title);
  expect(differ("checkpoints")).toEqual([]);
  expect(differ("delegated")).toEqual([
    "another agent closes it, with no note",
    "another agent closes it by an edit",
    "its named reviewer closes it",
    "it is the last piece of a technical one",
  ]);
  expect(differ("hands-on").length).toBeGreaterThan(12);
  // An area with Checkpoints in a project with a Delegated part has the rules of Delegated for
  // what agents close there: the note, and that some of it is picked. Nothing else differs.
  const delegated = closeCases((b) => b.act(level("delegated")));
  const beside = closeCases((b, area) => {
    b.act(level("delegated"));
    b.act(level("checkpoints", area));
  });
  expect(beside).toEqual(delegated);
});

/* Which level holds */

test("the nearest epic with a level decides, then the project, then the default", () => {
  const b = bench();
  const audio = b.act(epic("Audio"));
  const filter = b.act(epic("Filter", { parent: audio }));
  const inside = b.act(issue("Trim it", { parent: filter }));
  const under = b.act(step("Measure it", inside));
  const loose = b.act(issue("Write the manual"));
  const all = () => [audio, filter, inside, under, loose].map((id) => standing(b, id));
  const five = (what: string) => Array(5).fill(what);
  expect(all()).toEqual(five("checkpoints by hub"));
  b.state.standard = { level: "delegated" };
  expect(all()).toEqual(five("delegated by default"));
  b.act(level("checkpoints"));
  expect(all()).toEqual(five("checkpoints by project"));
  b.act(level("hands-on", audio));
  expect(all()).toEqual([...Array(4).fill("hands-on by area"), "checkpoints by project"]);
  // An area of its own put under another keeps its level: the nearest counts, not the topmost.
  const video = b.act(epic("Video"));
  const cut = b.act(issue("Cut it", { parent: video }));
  b.act(level("hands-on", video));
  b.act(level("delegated", audio));
  b.move(video, { parent: audio });
  expect(standing(b, cut)).toBe("hands-on by area");
  expect(standing(b, inside)).toBe("delegated by area");
  // `null` follows the level above again, also from an epic that is no longer an area.
  b.act(level(null, video));
  expect(standing(b, cut)).toBe("delegated by area");
  b.act(level(null, audio));
  b.act(level(null));
  expect(all()).toEqual(five("delegated by default"));
  b.state.standard = undefined;
  expect(all()).toEqual(five("checkpoints by hub"));
  // A dismissed area keeps its level for the work under it.
  b.act(level("hands-on", audio));
  b.act({ type: "dismiss", id: audio });
  expect(standing(b, inside)).toBe("hands-on by area");
});

test("the owner sets a level only on an area, and only when it changes something", () => {
  const b = bench();
  const [audio, story] = [b.act(epic("Audio")), b.act(issue("Trim it"))];
  const nested = b.act(epic("Filter", { parent: audio }));
  const idea = b.act({ ...epic("Lights"), suggest: true } as WorkInput, asBuilder);
  const area = {
    reason: "invalid",
    why: "Set how much you check for the project, or for one of its areas: a top-level epic you have taken in.",
  };
  for (const id of [story, nested, idea, crypto.randomUUID()])
    expect(refusal(() => b.act(level("hands-on", id)))).toEqual(area);
  const same = { reason: "invalid", why: "That changes nothing about how much you check here." };
  for (const action of [level(null), level(null, audio), level(null, story)])
    expect(refusal(() => b.act(action))).toEqual(same);
  b.act(level("hands-on"));
  b.act(level("hands-on", audio));
  expect(refusal(() => b.act(level("hands-on")))).toEqual(same);
  expect(refusal(() => b.act(level("hands-on", audio)))).toEqual(same);
  expect(b.state.p.history.at(-1)).toMatchObject({
    actor: "Owner",
    work: { type: "level", level: "hands-on", capability: audio },
  });
  expect(levelsIn(b.state.p)).toEqual({
    own: { level: "hands-on" },
    areas: new Map([[audio, { level: "hands-on" }]]),
  });
});

test("a changed default applies at once, with no write to the project", () => {
  const b = bench();
  const id = b.act(issue("Trim the oscillator"));
  b.deliver(id);
  const before = b.state.p;
  const close = (note?: string) =>
    b.act({ type: "close", id, ...(note ? { note } : {}) }, asCoordinator);
  b.state.standard = { level: "hands-on" };
  expect(refusal(close)).toEqual(handsOn());
  b.state.standard = { level: "delegated" };
  expect(refusal(close)).toEqual({ reason: "invalid", why: words.note });
  b.state.standard = { level: "hands-on" };
  expect(refusal(() => close("Tried it"))).toEqual(handsOn());
  expect(b.state.p).toBe(before);
  b.state.standard = undefined;
  close();
  expect(b.item(id).stage).toBe("Done");
});

/* Only the owner chooses */

test("only the owner sets a level, by any route", async () => {
  const c = await catalog();
  const sessions = new Sessions(c.store, async (ctx, method, input) => {
    // As the desktop's own handlers do it: `definitionsReply` is the one main.ts registers.
    if (method === "preferences") return definitionsReply(ctx, c.store, input);
    const cmd = workCommand.safeParse(input);
    if (!cmd.success) return { ok: false, reason: "invalid" };
    try {
      return { ok: true, project: c.store.work(cmd.data, ctx.holder ?? "", agentName(ctx)) };
    } catch (e) {
      return workFailure(e);
    }
  });
  try {
    const audio = c.act(epic("Audio"));
    c.act(level("hands-on", audio));
    const agent = await sessions.open({ type: "session", name: "Coordinator" });
    const desktop = (payload: object) =>
      callOwner(agent.secret, {
        schemaVersion: 1,
        requestId: crypto.randomUUID(),
        operation: "desktop",
        payload,
      });
    const refused = { ok: false, reason: "forbidden", why: words.set };
    const before = c.get();
    // By its own action: setting, loosening, taking away, and what the owner couldn't set either.
    for (const action of [
      ...reviewLevels.flatMap((one) => [level(one), level(one, audio)]),
      level(null),
      level(null, audio),
      level("delegated", crypto.randomUUID()),
      { ...level("delegated"), reviewer: "Coordinator" } as WorkInput,
    ]) {
      expect(refusal(() => c.act(action, asCoordinator))).toEqual(no(words.set));
      const input = {
        projectId: c.id,
        requestId: crypto.randomUUID(),
        expectedRevision: before.revision,
        action,
      };
      expect(await desktop({ method: "work", input })).toMatchObject(refused);
    }
    expect(c.get()).toEqual(before);
    // By the default, in a catalog that has none and in one that does.
    const write = async (change: (prefs: ReturnType<typeof defaults>) => object) =>
      desktop({ method: "preferences", input: change(c.store.preferences()) });
    for (const has of [undefined, { level: "hands-on" }] as (ReviewSetting | undefined)[]) {
      if (has) c.store.configure({ ...c.store.preferences(), review: has }, undefined);
      const prefs = c.store.preferences();
      for (const review of reviewLevels.filter((one) => one !== has?.level))
        expect(await write((p) => ({ ...p, review: { level: review } }))).toMatchObject(refused);
      const named = { level: "delegated", reviewer: "Coordinator" };
      expect(await write((p) => ({ ...p, review: named }))).toMatchObject(refused);
      expect(c.store.preferences()).toEqual(prefs);
      // Left out it stays, and so it does when the agent sends it as it is. The rest is written.
      const tags = (name: string) => [{ id: name, name, color: "#218467" }];
      const left = await write(({ review: _left, ...p }) => ({ ...p, tags: tags("left") }));
      expect(left).toMatchObject({ ok: true });
      expect(c.store.preferences()).toMatchObject({ tags: tags("left") });
      expect(c.store.preferences().review).toEqual(has);
      expect(await write((p) => ({ ...p, tags: tags("sent") }))).toMatchObject({ ok: true });
      expect(c.store.preferences()).toMatchObject({ tags: tags("sent") });
      expect(c.store.preferences().review).toEqual(has);
    }
    // Nor does a stale write get by, and what else can go wrong says as little as before.
    const { revision, ...rest } = c.store.preferences();
    expect(await desktop({ method: "preferences", input: { ...rest, revision: 0 } })).toMatchObject(
      {
        ok: false,
        reason: "unavailable",
      },
    );
    const call = { authorize: () => {} };
    const wrong = "Invalid or protected definitions";
    expect(() => definitionsReply(call, c.store, { ...rest, revision: 0 })).toThrow(wrong);
    // The owner takes the default away by leaving it out, or changes it.
    const { review: _none, ...cleared } = { ...rest, revision };
    expect(definitionsReply(call, c.store, cleared)).not.toHaveProperty("review");
    expect(c.store.preferences().review).toBeUndefined();
    const again = { ...c.store.preferences(), review: { level: "delegated" } };
    expect(definitionsReply(call, c.store, again)).toMatchObject({ review: again.review });
    expect(definitionsReply(call, c.store, undefined)).toEqual(c.store.preferences());
  } finally {
    sessions.close();
    c.store.close();
  }
});

test("a level in the history that isn't the owner's sets nothing", () => {
  const b = bench();
  const audio = b.act(epic("Audio"));
  b.act(level("hands-on", audio));
  const was = levelsIn(b.state.p);
  // No write makes one, so it is put there as it stands.
  for (const work of [level("delegated"), level("delegated", audio), level(null, audio)]) {
    const revision = b.state.p.revision + 1;
    const [after, at] = [details(b.state.p), now.toISOString()];
    const entry = {
      revision,
      at,
      actor: "Agent",
      agent: "Coordinator",
      before: after,
      after,
      work,
    };
    b.state.p = project.parse({ ...b.state.p, revision, history: [...b.state.p.history, entry] });
    expect(levelsIn(b.state.p)).toEqual(was);
  }
});

test("an agent's write is never judged without saying what the default is", () => {
  const b = bench();
  const id = b.act(issue("Trim the oscillator"));
  const cmd = workCommand.parse({
    projectId: b.state.p.id,
    requestId: crypto.randomUUID(),
    expectedRevision: b.state.p.revision,
    action: { type: "comment", id, note: "Looks right" },
  });
  // @ts-expect-error An agent named without the default and the draw doesn't compile.
  expect(() => applyWork(b.state.p, cmd, "c/one", now, "Coordinator")).toThrow("review default");
  expect(applyWork(b.state.p, cmd, "desktop-owner", now).revision).toBe(b.state.p.revision + 1);
});

test("the store passes the default to every agent write", async () => {
  const c = await catalog();
  const setting = (review?: ReviewSetting) => {
    const { review: _was, ...prefs } = c.store.preferences();
    c.store.configure({ ...prefs, ...(review ? { review } : {}) }, undefined);
  };
  try {
    const id = c.act(issue("Trim the oscillator"));
    c.deliver(id);
    const before = c.get();
    const close = { type: "close", id } as const;
    setting({ level: "hands-on" });
    expect(refusal(() => c.act(close, asCoordinator))).toEqual(handsOn());
    expect(refusal(() => c.act(issue("Label the pots"), asCoordinator))).toEqual(no(words.add));
    setting({ level: "delegated" });
    expect(refusal(() => c.act(close, asCoordinator))).toEqual({
      reason: "invalid",
      why: words.note,
    });
    expect(c.get()).toEqual(before);
    setting();
    c.act(close, asCoordinator);
    expect(c.item(id).stage).toBe("Done");
    // The owner's own writes don't ask.
    setting({ level: "hands-on" });
    c.act(issue("Label the pots"));
  } finally {
    c.store.close();
  }
});

test("the default is read in the write's own transaction", async () => {
  const dir = temp();
  const path = join(dir, "catalog.sqlite");
  const c = await catalog(path);
  const window_ = await openCatalog(path);
  const setting = (level?: ReviewLevel) => {
    const { review: _was, ...prefs } = window_.preferences();
    window_.configure({ ...prefs, ...(level ? { review: { level } } : {}) }, undefined);
  };
  const exec = DatabaseSync.prototype.exec;
  const spy = vi.spyOn(DatabaseSync.prototype, "exec");
  /** Makes a write, and changes the default in another window just before it takes the lock. */
  const between = async (level: ReviewLevel | undefined, write: () => unknown) => {
    let waits = true;
    spy.mockImplementation(function (this: DatabaseSync, sql: string) {
      if (waits && sql.startsWith("BEGIN")) {
        waits = false;
        setting(level);
      }
      exec.call(this, sql);
    });
    try {
      return await write();
    } finally {
      expect(waits).toBe(false);
      spy.mockImplementation(exec);
    }
  };
  /** What a write came to: the words it was refused with, or that it went through. */
  const came = async (level: ReviewLevel | undefined, write: () => unknown) => {
    try {
      await between(level, write);
      return "written";
    } catch (e) {
      if (e instanceof WorkError) return e.why;
      throw e;
    }
  };
  try {
    const id = c.act(issue("Trim the oscillator"));
    c.deliver(id);
    const close = () => c.act({ type: "close", id }, asCoordinator);
    expect(await came("hands-on", close)).toBe(handsOn().why);
    expect(await came("delegated", close)).toBe(words.note);
    expect(await came(undefined, close)).toBe("written");
    const ideaId = crypto.randomUUID();
    const plan = (action: object, expected: number, requestId = crypto.randomUUID()) =>
      c.store.plan({ requestId, expected, action }, "Coordinator");
    await plan(
      { type: "idea", title: "Sampler", category: "Software", prompt: "", text: "Do it" },
      0,
      ideaId,
    );
    const draft = preview(c.store.planning(), ideaId);
    const promote = () => plan({ type: "promote", ideaId, draft }, 1);
    expect(await came("hands-on", promote)).toBe(words.promote);
    expect(await came("checkpoints", promote)).toBe("written");
  } finally {
    spy.mockRestore();
    window_.close();
    c.store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an agent makes no project of an idea while the owner checks everything", async () => {
  const c = await catalog();
  const sessions = new Sessions(c.store, async (ctx, method, input) =>
    // `planReply` is what main.ts registers.
    method === "plan" ? planReply(ctx, c.store, input) : c.store.planning(),
  );
  const setting = (level?: ReviewLevel) => {
    const { review: _was, ...prefs } = c.store.preferences();
    c.store.configure({ ...prefs, ...(level ? { review: { level } } : {}) }, undefined);
  };
  try {
    const agent = await sessions.open({ type: "session", name: "Coordinator" });
    const plan = (action: object, requestId: string = crypto.randomUUID(), expected?: number) =>
      callOwner(agent.secret, {
        schemaVersion: 1,
        requestId: crypto.randomUUID(),
        operation: "desktop",
        payload: {
          method: "plan",
          input: { requestId, expected: expected ?? c.store.planning().length, action },
        },
      });
    const idea = async (title: string) => {
      const id = crypto.randomUUID();
      const text = "Slice what was played";
      const said = { type: "idea", title, category: "Software", prompt: "", text };
      expect(await plan(said, id)).toMatchObject({ ok: true });
      return id;
    };
    const promote = (ideaId: string) => ({
      type: "promote",
      ideaId,
      draft: preview(c.store.planning(), ideaId),
    });
    setting("hands-on");
    const id = await idea("Sampler");
    const before = [c.store.all(), c.store.planning()];
    expect(await plan(promote(id))).toMatchObject({
      ok: false,
      reason: "forbidden",
      why: words.promote,
    });
    expect([c.store.all(), c.store.planning()]).toEqual(before);
    // What it is told to do instead works, and the owner makes the project themselves.
    expect(
      await plan({ type: "turn", ideaId: id, kind: "Note", text: "Start with drums", source: "" }),
    ).toMatchObject({ ok: true });
    const action = promote(id);
    expect(action.draft.knowledge).toContain("Start with drums");
    const expected = c.store.planning().length;
    await c.store.plan({ requestId: crypto.randomUUID(), expected, action }, undefined);
    expect(c.store.all()).toHaveLength(2);
    // At every other default it may, as before, and a retry gets that result whatever holds by then.
    for (const level of [undefined, "checkpoints", "delegated"] as const) {
      setting(level);
      const next = promote(await idea(`Looper ${level}`));
      const at = c.store.planning().length;
      const requestId = crypto.randomUUID();
      const made = (await plan(next, requestId, at)) as { result: { entry: object } };
      expect(made).toMatchObject({ ok: true });
      setting("hands-on");
      const again = (await plan(next, requestId, at)) as typeof made;
      expect(again.result.entry).toEqual(made.result.entry);
    }
    // What else goes wrong says as little as before.
    const twice = await plan(action);
    expect(twice).toMatchObject({ ok: false, reason: "conflict" });
    expect(twice).not.toHaveProperty("why");
    expect(await plan({ type: "promote", ideaId: id })).toMatchObject({ reason: "invalid" });
  } finally {
    sessions.close();
    c.store.close();
  }
});

/* Hands-on */

test("no agent closes the owner's work in Hands-on", () => {
  const b = bench();
  const audio = b.act(epic("Audio"));
  b.act(level("hands-on", audio));
  const make = (more: object = {}) =>
    b.act(issue("Trim the oscillator", { parent: audio, ...more }));
  const closes = (id: string, as = asCoordinator) => [
    () => b.act({ type: "close", id, note: "Tried it" }, as),
    () => b.move(id, { stage: "Done" }, as),
  ];
  // Whoever did it, and before the reasons that are about this agent.
  const id = make();
  b.deliver(id);
  for (const as of [asCoordinator, asBuilder])
    for (const write of closes(id, as)) expect(refusal(write)).toEqual(handsOn());
  const request = openOn(b.state.p, id)[0]?.id;
  expect(refusal(() => b.act({ type: "close", id, request }, asCoordinator))).toEqual(handsOn());
  // Work nobody has sent to review is told to go there, and what is linked is told more.
  expect(refusal(closes(make())[1] as () => void)).toEqual(handsOn("Send it to review."));
  const tech = b.need("One build", { for: "technical" });
  const linked = b.act(issue("Merge the scripts", { parent: audio }, { cites: [tech] }));
  expect(refusal(closes(linked)[1] as () => void)).toEqual(
    handsOn(
      "Send it to review, and say in criteria whether each criterion is met and how you know.",
    ),
  );
  // Epics and milestones as well.
  const stone = b.act({
    type: "create",
    fields: { kind: "Milestone", title: "Beta", parent: audio },
  });
  for (const one of [audio, stone]) {
    b.move(one, { stage: "Doing" }, asBuilder);
    expect(refusal(() => b.move(one, { stage: "Done" }, asCoordinator))).toEqual(
      handsOn("Send it to review."),
    );
  }
  // A named reviewer passes it on or sends it back, and doesn't close it.
  const reviewed = make({ reviewer: { kind: "Agent", name: "Coordinator" } });
  const first = b.deliver(reviewed);
  const settle = handsOn(
    "If it's right, settle your review with answer and approved, which hands it to them.",
  );
  for (const more of [{}, { request: first }])
    expect(refusal(() => b.act({ type: "close", id: reviewed, ...more }, asCoordinator))).toEqual(
      settle,
    );
  b.act({ type: "return", id: reviewed, request: first, note: "Not yet" }, asCoordinator);
  const second = b.deliver(reviewed);
  b.act({ type: "answer", id: reviewed, request: second, outcome: "approved" }, asCoordinator);
  expect(b.item(reviewed)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
  // An agent's own task closes as everywhere.
  const held = make();
  claim(b, held);
  const task = b.act(step("Measure it", held), asBuilder);
  b.act({ type: "review", id: task, note: "Done" }, asBuilder);
  expect(b.item(task).stage).toBe("Done");
  // Outside the area nothing changes, and moving in while closing is no way round it.
  const other = b.act(issue("Write the manual"));
  b.deliver(other);
  expect(refusal(() => b.move(other, { parent: audio, stage: "Done" }, asCoordinator))).toEqual(
    handsOn(),
  );
  // Nor is moving out: it is told about the close, which holds wherever the work ends up.
  expect(refusal(() => b.move(id, { parent: null, stage: "Done" }, asCoordinator))).toEqual(
    handsOn(),
  );
  b.act({ type: "close", id: other }, asCoordinator);
  // The owner closes what they like.
  b.act({ type: "close", id, request });
  expect(b.item(id).stage).toBe("Done");
});

test("an agent that can't close work on hold is told what to do once it can", () => {
  const b = bench();
  b.act(level("hands-on"));
  const plain = b.act(issue("Trim the oscillator"));
  // At every level the last piece of a requirement is the owner's, so the words are too.
  const linked = b.act(issue("Tune it", {}, { cites: [b.need("Stay in tune")] }));
  const everything = "The owner checks everything here themselves, so no agent closes it.";
  const piece = "This may be the last piece of PS-R1, so the owner checks it.";
  const criteria = ", and say in criteria whether each criterion is met and how you know.";
  for (const [id, reason, rest] of [
    [plain, everything, "."],
    [linked, piece, criteria],
  ] as const) {
    const close = (as: As) => refusal(() => b.move(id, { stage: "Done" }, as));
    expect(close(asCoordinator)).toEqual(no(`${reason} Send it to review${rest}`));
    b.act({ type: "hold", id, reason: "Not yet" });
    expect(close(asCoordinator)).toEqual(
      no(`${reason} It is on hold. Once the hold is lifted, send it to review${rest}`),
    );
    expect(refusal(() => b.deliver(id))).toMatchObject({ reason: "held" });
    b.act({ type: "unhold", id });
    // Whoever holds it already goes on under a hold, and is told to.
    claim(b, id);
    b.act({ type: "hold", id, reason: "Not yet" });
    expect(close(asBuilder)).toEqual(no(`${reason} Send it to review${rest}`));
    b.act({ type: "review", id, note: "Ready", release: true }, asBuilder);
    expect(b.item(id).check).toEqual({ kind: "verify" });
  }
});

test("only the owner takes in, puts away or adds work in Hands-on", () => {
  const b = bench();
  b.act(level("hands-on"));
  const work = b.act(issue("Trim the oscillator"));
  const triage = no(words.triage);
  // A finding still reaches the owner, and no agent decides on it, its own included.
  const finding = b.act(issue("It hums", {}, { suggest: true }), asCoordinator);
  for (const type of ["accept", "dismiss"] as const)
    for (const as of [asCoordinator, asBuilder])
      expect(refusal(() => b.act({ type, id: finding }, as))).toEqual(triage);
  // Planned work isn't in their triage, so an agent is told to ask, which it can.
  expect(refusal(() => b.act({ type: "dismiss", id: work }, asCoordinator))).toEqual(
    no(words.dismiss),
  );
  const ask = { question: "May this go?", options: [], fallback: "It stays" };
  b.act({ type: "ask", id: work, kind: "decide", decide: ask }, asCoordinator);
  expect(openOn(b.state.p, work)).toHaveLength(1);
  // Nor is work that was put away. An agent files it anew, as a finding.
  b.act({ type: "dismiss", id: work });
  expect(refusal(() => b.act({ type: "accept", id: work }, asCoordinator))).toEqual(
    no(words.restore),
  );
  const again = b.act(issue("Trim the oscillator", {}, { suggest: true }), asCoordinator);
  expect(b.item(again).suggestion).toBe("open");
  // What can't be put away anywhere says no more than it does anywhere.
  const begun = b.act(issue("Tune the filter", { stage: "Doing" }));
  for (const one of [begun, work])
    expect(refusal(() => b.act({ type: "dismiss", id: one }, asCoordinator))).toEqual({
      reason: "invalid",
    });
  b.act({ type: "accept", id: work });
  b.act({ type: "accept", id: finding });
  // Reasons that hold at every level keep their own words.
  b.act({ type: "ownerCheck", id: work, on: true });
  expect(refusal(() => b.act({ type: "dismiss", id: work }, asCoordinator)).why).toBe(
    "The owner wants to check this item themselves, so only the owner can dismiss it.",
  );
  const linked = b.act(issue("Tune it", {}, { cites: [b.need("Stay in tune")] }));
  expect(refusal(() => b.act({ type: "dismiss", id: linked }, asCoordinator)).why).toBe(
    "This work is linked to a requirement, so only the owner can dismiss it.",
  );
  b.act({ type: "dismiss", id: linked });
  expect(refusal(() => b.act({ type: "accept", id: linked }, asCoordinator)).why).toBe(
    "This work is linked to a requirement, so only the owner can take it in.",
  );
  // New work: any kind, wherever it goes, and whoever it says made it.
  const audio = b.act(epic("Audio"));
  const add = no(words.add);
  for (const action of [
    issue("Label the pots"),
    issue("Label the pots", { parent: audio, stage: "Done" }),
    issue("Label the pots", {}, { creator: { kind: "Human", name: "Owner" } }),
    epic("Video"),
    { type: "create", fields: { kind: "Milestone", title: "Beta" } } as WorkInput,
    step("Label the pots", audio),
  ])
    expect(refusal(() => b.act(action, asCoordinator))).toEqual(add);
  const marked = issue("Label the pots", {}, { ownerCheck: true });
  expect(refusal(() => b.act(marked, asCoordinator)).why).toBe(
    "Only the owner marks work to check themselves. File it without ownerCheck.",
  );
  // Its own step it adds and dismisses, but doesn't restore as the owner's work or move among it.
  const held = b.act(issue("Write the manual"));
  claim(b, held);
  const task = b.act(step("Draw it", held), asBuilder);
  expect(refusal(() => b.move(task, { parent: audio }, asBuilder))).toEqual(add);
  b.act({ type: "dismiss", id: task }, asBuilder);
  expect(b.item(task).suggestion).toBe("dismissed");
  expect(refusal(() => b.act({ type: "accept", id: task }, asBuilder))).toEqual(no(words.restore));
  // What an area allows, it allows in a Hands-on project too.
  b.act(level("checkpoints", audio));
  b.act(issue("Label the pots", { parent: audio }), asCoordinator);
});

test("a bug a check found closes itself only when the next check of the failed work shows it", () => {
  const b = bench();
  b.act(level("hands-on"));
  const id = b.act(issue("Trim the oscillator"));
  b.deliver(id);
  const [first, second, late, put] = ["Drifts", "Hums", "Clicks", "Pops"].map((title) => {
    const bug = bugIn(b, id, title);
    if (title !== "Pops") b.deliver(id);
    return bug;
  }) as [string, string, string, string];
  // The failed work is back with the agent, so its next check is still to come and lists them.
  b.deliver(first, third);
  b.deliver(second, third);
  expect([first, second].map((bug) => b.item(bug).stage)).toEqual(["Done", "Done"]);
  const fixed = foundBugs(b.state.p, b.request(b.deliver(id))).fixed.map((i) => i.id);
  expect(fixed).toEqual([first, second]);
  // Accepted with a bug still open, nobody would look at the fix.
  b.act({ type: "close", id, request: b.deliver(id) });
  // The claim on the work above doesn't do for a check of its own.
  const check = b.deliver(late, third);
  expect(b.item(late)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
  expect(b.request(check)).toMatchObject({ kind: "verify", on: late, for: null });
  expect(refusal(() => b.act({ type: "close", id: late }, asCoordinator))).toEqual(handsOn());
  b.act({ type: "close", id: late, request: check });
  // Nor does it help that an agent reopens the work: it need never send it to a check again.
  b.move(id, { stage: "Doing" }, asCoordinator);
  b.deliver(put, third);
  expect(b.item(put)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
  // One found since comes with a check that has to come, and is listed there.
  b.deliver(id);
  const later = bugIn(b, id, "Buzzes");
  b.deliver(later, third);
  expect(b.item(later).stage).toBe("Done");
  expect(foundBugs(b.state.p, b.request(b.deliver(id))).fixed.map((i) => i.id)).toEqual([later]);
  // Everywhere else it closes itself, the failed work accepted or not.
  for (const one of ["checkpoints", "delegated"] as const) {
    b.act(level(one));
    const work = b.act(issue("Write the manual"));
    b.deliver(work);
    const bug = bugIn(b, work);
    b.act({ type: "close", id: work, request: b.deliver(work) });
    b.deliver(bug, third);
    expect(b.item(bug).stage).toBe("Done");
  }
});

test("a bug closes itself in Hands-on only when the failed work is the owner's to check too", () => {
  const b = bench();
  const [audio, docs] = [b.act(epic("Audio")), b.act(epic("Docs"))];
  b.act(level("hands-on", audio));
  // The work is where an agent may close it, and the owner moves its bug where none may.
  const work = b.act(issue("Trim the oscillator", { parent: docs }));
  b.deliver(work);
  const bug = bugIn(b, work);
  b.move(bug, { parent: audio });
  b.deliver(bug, third);
  expect(b.item(bug)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
  b.deliver(work);
  b.act({ type: "close", id: work }, asCoordinator);
  // Once the work is in Hands-on too, however it got there, its check is sure to come.
  const other = b.act(issue("Tune the filter", { parent: docs }));
  b.deliver(other);
  const next = bugIn(b, other);
  b.move(next, { parent: audio });
  b.act(level("hands-on"));
  b.deliver(next, third);
  expect(b.item(next).stage).toBe("Done");
  // An agent's task closes with no check of the owner's, so a bug on one has its own.
  const task = b.act({
    ...step("Measure it", audio),
    creator: { kind: "Agent", name: "Third" },
  } as WorkInput);
  b.deliver(task);
  const found = bugIn(b, task);
  b.move(task, { parent: b.act(issue("Write the manual")) });
  expect(isAgentTask(b.state.p, task)).toBe(true);
  b.deliver(found, third);
  expect(b.item(found)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
});

test("a bug on a bug gets its own check in Hands-on, whatever is marked", () => {
  for (const marked of [false, true]) {
    const b = bench();
    b.act(level("hands-on"));
    const id = b.act(issue("Trim the oscillator", {}, marked ? { ownerCheck: true } : {}));
    b.deliver(id);
    const bug = bugIn(b, id);
    // Something in the fix sends it to the owner, who finds a bug in that.
    claim(b, bug, third);
    const review = { type: "review", id: bug, note: "Ready", release: true } as const;
    b.act({ ...review, concerns: ["security"] }, third);
    const next = bugIn(b, bug, "Hums");
    // The bug the owner marked closes itself once they clear the mark, and shows them nothing.
    if (marked) b.act({ type: "ownerCheck", id: next, on: false });
    const check = b.deliver(next, third);
    expect(b.item(next)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
    expect(b.request(check)).toMatchObject({ kind: "verify", on: next, for: null });
    if (marked) b.act({ type: "ownerCheck", id: bug, on: false });
    // The first closes itself as before: the check of the work lists it, and not the other.
    b.deliver(bug, third);
    expect(b.item(bug).stage).toBe("Done");
    expect(foundBugs(b.state.p, b.request(b.deliver(id))).fixed.map((i) => i.id)).toEqual([bug]);
  }
});

test("a bug on a step an agent made gets its own check in Hands-on, marked or not", () => {
  const b = bench();
  b.act(level("hands-on"));
  const id = b.act(issue("Trim the oscillator"));
  const area = b.act(epic("Audio"));
  const made = b.act({
    ...step("Measure it", area),
    creator: { kind: "Agent", name: "Third" },
  } as WorkInput);
  // The owner's own work here, by where it is, and by the mark under the issue.
  const bugs = [area, id].map((parent, i) => {
    if (i) b.act({ type: "ownerCheck", id: made, on: true });
    b.move(made, { parent });
    b.deliver(made);
    const bug = bugIn(b, made);
    if (i) b.act({ type: "ownerCheck", id: bug, on: false });
    expect(isAgentTask(b.state.p, made)).toBe(false);
    b.deliver(bug, third);
    return bug;
  });
  for (const bug of bugs)
    expect(b.item(bug)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
  // An issue an agent filed is no step, wherever it goes, so a bug on it closes itself.
  const finding = b.act(issue("It hums", {}, { suggest: true }), third);
  b.act({ type: "accept", id: finding });
  b.deliver(finding);
  const fix = bugIn(b, finding);
  b.deliver(fix, third);
  expect(b.item(fix).stage).toBe("Done");
  // With the mark gone it is a step again, and closes itself with no check of anybody's.
  b.act({ type: "ownerCheck", id: made, on: false });
  b.deliver(made);
  expect(b.item(made).stage).toBe("Done");
});

test("a fix never slips past an answer that is on its way", () => {
  // The owner read the check with the bug still open, and answers it after the fix.
  for (const verdict of ["close", "return"] as const) {
    const b = bench();
    b.act(level("hands-on"));
    const id = b.act(issue("Trim the oscillator"));
    b.deliver(id);
    const bug = bugIn(b, id);
    const request = b.deliver(id);
    expect(foundBugs(b.state.p, b.request(request)).open.map((i) => i.id)).toEqual([bug]);
    const own = b.deliver(bug, third);
    expect(b.item(bug)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
    b.act({ type: verdict, id, request, note: "Fine" });
    // Whatever they said of the work, the fix still waits for them.
    expect(b.request(own).resolution).toBeUndefined();
  }
  // Moved there by the owner's hand, the work may be accepted at any moment as well.
  const b = bench();
  b.act(level("hands-on"));
  const id = b.act(issue("Trim the oscillator"));
  b.deliver(id);
  const bug = bugIn(b, id);
  b.move(id, { stage: "Review" });
  b.deliver(bug, third);
  expect(b.item(bug)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
});

test("work gets to Review in Hands-on only with a review, and the words say how from anywhere", () => {
  const by = "Moved to Review by hand, this would wait for the owner with nothing to check.";
  const hold = { type: "hold", reason: "Not yet" } as const;
  const doing = (b: Bench, more: object = {}) => {
    const id = b.act(issue("Trim the oscillator", more));
    b.move(id, { stage: "Doing" });
    return id;
  };
  const claimed = (b: Bench) => {
    const id = b.act(issue("Trim the oscillator"));
    claim(b, id);
    return id;
  };
  const reopened = (b: Bench, id: string) => b.move(id, { stage: "Doing" }, asBuilder);
  const free = (b: Bench, id: string) => b.act({ type: "unhold", id });
  const send = (b: Bench, id: string) =>
    b.act({ type: "review", id, note: "Ready", release: true }, asBuilder);
  type Step = (b: Bench, id: string) => unknown;
  /** Where it stands, what an agent is told there, and what that comes to. */
  const states: [string, (b: Bench) => string, string, Step[]][] = [
    ["To do", (b) => b.act(issue("Trim it")), "Claim it, then send it with review.", [claim, send]],
    ["Doing", doing, "Claim it, then send it with review.", [claim, send]],
    ["claimed", claimed, "Send it with review instead.", [send]],
    [
      "claimed and on hold",
      (b) => {
        const id = claimed(b);
        b.act({ ...hold, id });
        return id;
      },
      "Send it with review instead.",
      [send],
    ],
    ...[doing, (b: Bench) => b.act(issue("Trim it"))].map(
      (make, i): [string, (b: Bench) => string, string, Step[]] => [
        `on hold ${i}`,
        (b) => {
          const id = make(b);
          b.act({ ...hold, id });
          return id;
        },
        "It is on hold. Once the hold is lifted, claim it, then send it with review.",
        [free, claim, send],
      ],
    ),
    [
      "Done",
      (b) => {
        const id = doing(b);
        b.move(id, { stage: "Done" });
        return id;
      },
      "Move it back to Doing and claim it, then send it with review.",
      [reopened, claim, send],
    ],
    ["an epic", (b) => b.act(epic("Audio")), "Claim it, then send it with review.", [claim, send]],
    [
      "a finding in triage",
      (b) => b.act(issue("It hums", {}, { suggest: true }), asBuilder),
      "Claim it, then send it with review.",
      [claim, send],
    ],
  ];
  for (const [name, make, advice, steps] of states) {
    const b = bench();
    b.act(level("hands-on"));
    const id = make(b);
    const before = b.state.p;
    const byHand = refusal(() => b.move(id, { stage: "Review" }, asBuilder));
    expect(byHand, name).toEqual(no(`${by} ${advice}`));
    expect(b.state.p).toBe(before);
    for (const one of steps) one(b, id);
    expect(b.item(id), name).toMatchObject({ stage: "Review", check: { kind: "verify" } });
    expect(openOn(b.state.p, id), name).toHaveLength(1);
  }
  // Where a claim would be refused too, the agent hears that at once, and not to claim it.
  const stuck: [string, (b: Bench) => string][] = [
    [
      "blocked",
      (b) => {
        const first = doing(b);
        b.move(first, { stage: "Done" });
        const id = doing(b, { dependencies: [first] });
        b.move(first, { stage: "Doing" });
        return id;
      },
    ],
    [
      "unscoped",
      (b) => {
        const id = doing(b);
        b.act({ type: "scope", required: true });
        return id;
      },
    ],
    [
      "reserved",
      (b) => {
        const id = doing(b, { resources: ["src/audio"] });
        b.act({ type: "unreserve", id, note: "Reconciled" });
        claim(b, b.act(issue("Tune it", { resources: ["src/audio"] })), third);
        return id;
      },
    ],
  ];
  for (const [reason, make] of stuck) {
    const b = bench();
    b.act(level("hands-on"));
    const id = make(b);
    expect(refusal(() => b.move(id, { stage: "Review" }, asBuilder)).reason).toBe(reason);
    expect(refusal(() => claim(b, id)).reason).toBe(reason);
  }
  // The same on hold: once that is lifted, the claim it is told to make is taken.
  {
    const b = bench();
    b.act(level("hands-on"));
    const first = b.act(issue("Fit the jack"));
    const id = b.act(issue("Trim it", { dependencies: [first] }));
    b.act({ ...hold, id });
    const byHand = () => refusal(() => b.move(id, { stage: "Review" }, asBuilder));
    expect(byHand().reason).toBe("blocked");
    b.move(first, { stage: "Done" });
    expect(byHand().why).toContain("Once the hold is lifted, claim it");
    for (const one of [free, claim, send]) one(b, id);
    expect(openOn(b.state.p, id)).toHaveLength(1);
  }
  // On its way into Hands-on it is the same. The owner, an agent's own step and every other
  // level are as before, and an edit of work that is in Review already is no move there.
  const b = bench();
  const area = b.act(epic("Audio"));
  b.act(level("hands-on", area));
  const id = doing(b);
  expect(refusal(() => b.move(id, { stage: "Review", parent: area }, asBuilder))).toEqual(
    no(`${by} Claim it, then send it with review.`),
  );
  b.move(id, { stage: "Review" }, asBuilder);
  b.move(id, { parent: area, title: "Trim it" }, asBuilder);
  b.move(id, { stage: "Doing" });
  b.move(id, { stage: "Review" });
  const task = b.act(step("Measure it", id), asBuilder);
  b.move(task, { stage: "Review" }, asBuilder);
  expect([id, task].map((one) => b.item(one).stage)).toEqual(["Review", "Review"]);
});

test("a bug on put-away work gets its own check in Hands-on", () => {
  const b = bench();
  b.act(level("hands-on"));
  const id = b.act(issue("Trim the oscillator"));
  b.deliver(id);
  const bug = bugIn(b, id);
  b.move(id, { stage: "To do" });
  b.act({ type: "dismiss", id });
  b.deliver(bug, third);
  expect(b.item(bug)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
});

/* What holds at every level */

const everywhere: [string, (b: Bench) => void][] = [
  ["no level", () => {}],
  ...reviewLevels.map((one): [string, (b: Bench) => void] => [one, (b) => b.act(level(one))]),
];
test("the last piece of a user requirement comes to the owner at every level", () => {
  for (const [name, set] of everywhere) {
    const b = bench();
    set(b);
    const piece = (instead: string) => ({
      name,
      ...no(`This may be the last piece of PS-R1, so the owner checks it. ${instead}`),
    });
    const tune = b.need("Stay in tune");
    const id = b.act(issue("Trim the oscillator", {}, { cites: [tune] }));
    const tell = (write: () => unknown) => ({ name, ...refusal(write) });
    const report =
      "Send it to review, and say in criteria whether each criterion is met and how you know.";
    b.move(id, { stage: "Doing" }, asBuilder);
    expect(tell(() => b.move(id, { stage: "Done" }, asCoordinator))).toEqual(piece(report));
    const inReview = piece("It is already in Review for them.");
    b.deliver(id);
    const close = { type: "close", id, note: "Tried it" } as const;
    expect(tell(() => b.act(close, asCoordinator))).toEqual(inReview);
    // A bug fix on it too, once the owner has verified the requirement.
    const bug = bugIn(b, id);
    b.verify([tune], [b.deliver(id)], { closes: [bug] });
    expect(b.status(tune)).toBe("verified");
    b.move(bug, { stage: "To do" });
    const fixed = b.deliver(bug, third);
    expect({ name, ...b.item(bug) }).toMatchObject({
      name,
      stage: "Review",
      check: { kind: "verify" },
    });
    expect(tell(() => b.act({ type: "close", id: bug, note: "Tried it" }, asCoordinator))).toEqual(
      inReview,
    );
    b.act({ type: "close", id: bug, request: fixed });
  }
});

test("the owner's mark holds at every level", () => {
  for (const [name, set] of everywhere) {
    const b = bench();
    set(b);
    const id = b.act(issue("Trim the oscillator", {}, { ownerCheck: true }));
    b.deliver(id);
    const mine = { name, ...no(words.mark) };
    for (const write of [
      () => b.act({ type: "close", id, note: "Tried it" }, asCoordinator),
      () => b.move(id, { stage: "Done" }, asCoordinator),
      () => b.act({ type: "close", id, note: "Tried it" }, asBuilder),
    ])
      expect({ name, ...refusal(write) }).toEqual(mine);
    // A bug found in it is marked too, and goes to the owner.
    const bug = bugIn(b, id);
    b.deliver(bug, third);
    expect({ name, ...b.item(bug) }).toMatchObject({ name, stage: "Review", ownerCheck: true });
  }
});

test("an agent never closes work it did, at any level", () => {
  for (const [name, set] of everywhere) {
    const b = bench();
    set(b);
    const id = b.act(issue("Trim the oscillator"));
    b.deliver(id);
    const own = name === "hands-on" ? handsOn() : no(words.did);
    for (const as of [
      asBuilder,
      { client: "h/one", agent: "Builder" },
      { client: "g/two", agent: "Other" },
    ])
      for (const write of [
        () => b.act({ type: "close", id, note: "Tried it" }, as),
        () => b.move(id, { stage: "Done" }, as),
      ])
        expect({ name, ...refusal(write) }).toEqual({ name, ...own });
  }
});

/* Moving and changing */

test("an agent can't move work to a looser area", () => {
  const b = bench();
  const strict = b.act(epic("Audio"));
  const free = b.act(epic("Docs"));
  const plain = b.act(epic("Video"));
  b.act(level("hands-on", strict));
  b.act(level("delegated", free));
  const nested = b.act(epic("Filter", { parent: strict }));
  const id = b.act(issue("Trim the oscillator", { parent: strict }));
  const deep = b.act(issue("Tune the filter", { parent: nested }));
  const middle = b.act(issue("Cut it", { parent: plain }));
  const held = b.act(issue("Measure it", { parent: strict }));
  claim(b, held);
  const task = b.act(step("Draw it", held), asBuilder);
  b.act(step("Check the drawing", task));
  const before = b.state.p;
  const refused = (key: string, write: () => unknown) =>
    expect(refusal(write)).toEqual(looser(key));
  // Another area, no area, an epic with work under it, and one put under another.
  refused("PS-5", () => b.move(id, { parent: free }, asCoordinator));
  refused("PS-5", () => b.move(id, { parent: plain }, asCoordinator));
  refused("PS-5", () => b.move(id, { parent: null }, asCoordinator));
  refused("PS-7", () => b.move(middle, { parent: free }, asCoordinator));
  refused("PS-4", () => b.move(nested, { parent: null }, asCoordinator));
  refused("PS-4", () => b.move(nested, { parent: free }, asCoordinator));
  refused("PS-3", () => b.move(plain, { parent: free }, asCoordinator));
  // The owner's work under an agent's own task goes along with it.
  expect(isAgentTask(b.state.p, task)).toBe(true);
  refused("PS-10", () => b.move(task, { parent: middle }, asBuilder));
  expect(b.state.p).toBe(before);
  // Finished and put-away work too: it could be reopened or restored there.
  b.move(id, { stage: "Done" });
  refused("PS-5", () => b.move(id, { parent: plain }, asCoordinator));
  b.act({ type: "dismiss", id: deep });
  refused("PS-6", () => b.move(deep, { parent: plain }, asCoordinator));
  // A step of its own is no work of the owner's, so an agent moves it where it works.
  const plan = b.act(step("Order the parts", held), asBuilder);
  b.move(plan, { parent: middle }, asBuilder);
  expect(isAgentTask(b.state.p, plan)).toBe(true);
  // A stricter place, one as strict, and staying in place are fine.
  b.move(middle, { parent: strict }, asCoordinator);
  b.move(middle, { parent: nested, title: "Cut it short" }, asCoordinator);
  b.move(plain, { parent: strict }, asCoordinator);
  // An area keeps its own level wherever it is put, so nothing gets looser.
  b.move(strict, { parent: free }, asCoordinator);
  expect(standing(b, id)).toBe("hands-on by area");
  // The owner moves what they like.
  b.move(id, { parent: free });
  expect(standing(b, id)).toBe("delegated by area");
});

test("a refused move names what the agent moved, not what goes along with it", () => {
  const b = bench();
  // The work is older than the epic it ends up in, so it comes first in the project.
  const inside = b.act(issue("Trim the oscillator"));
  const [strict, plain] = [b.act(epic("Audio")), b.act(epic("Video"))];
  const moved = b.act(epic("Filter", { parent: strict }));
  b.move(inside, { parent: moved });
  b.act(level("hands-on", strict));
  expect(refusal(() => b.move(moved, { parent: plain }, asCoordinator))).toEqual(looser("PS-4"));
});

test("work moved out of a Delegated area still closes with a note", () => {
  const b = bench();
  const [free, plain] = [b.act(epic("Docs")), b.act(epic("Video"))];
  b.act(level("delegated", free));
  const id = b.act(issue("Write the manual", { parent: free }));
  b.deliver(id);
  const both = () => b.move(id, { parent: plain, stage: "Done" }, asCoordinator);
  expect(refusal(both)).toEqual(no(words.withNote));
  // In two steps it is the same: one Delegated area is enough for the whole project.
  b.move(id, { parent: plain }, asCoordinator);
  const close = (more: object = {}) => b.act({ type: "close", id, ...more }, asCoordinator);
  expect(refusal(close)).toEqual({ reason: "invalid", why: words.note });
  close({ note: "Read it through" });
  expect(b.item(id).stage).toBe("Done");
});

test("the project's and the default's level are where work without an area lands", () => {
  const b = bench();
  const area = b.act(epic("Audio"));
  b.act(level("checkpoints", area));
  const id = b.act(issue("Trim the oscillator", { parent: area }));
  const out = () => b.move(id, { parent: null }, asCoordinator);
  b.state.standard = { level: "delegated" };
  expect(refusal(out)).toEqual(looser("PS-2"));
  b.act(level("delegated"));
  b.state.standard = undefined;
  expect(refusal(out)).toEqual(looser("PS-2"));
  b.act(level("hands-on"));
  out();
  expect(standing(b, id)).toBe("hands-on by project");
});

test("a refused move leaves nothing behind for the next write", () => {
  const b = bench();
  const [strict, plain] = [b.act(epic("Audio")), b.act(epic("Video"))];
  b.act(level("hands-on", strict));
  const id = b.act(issue("Trim the oscillator", { parent: strict }));
  const task = b.act(issue("Cut it", { parent: plain }));
  expect(refusal(() => b.move(id, { parent: plain }, asCoordinator))).toEqual(looser("PS-3"));
  // Same revision, same moment: what is worked out of a project is kept by those.
  b.move(task, { title: "Cut it short" }, asCoordinator);
  expect(standing(b, id)).toBe("hands-on by area");
  expect(refusal(() => b.move(id, { parent: null }, asCoordinator))).toEqual(looser("PS-3"));
});

test("a level changed while a check is open leaves the check open", () => {
  const b = bench();
  const id = b.act(issue("Trim the oscillator"));
  const request = b.deliver(id);
  const reviewed = b.act(issue("Write the manual", { reviewer: { kind: "Agent", name: "Third" } }));
  const review = b.deliver(reviewed);
  const items = JSON.stringify([...workspace(b.state.p).items]);
  for (const one of [...reviewLevels, null]) {
    b.act(level(one));
    expect(b.request(request).resolution).toBeUndefined();
    expect(b.request(review).resolution).toBeUndefined();
    expect(JSON.stringify([...workspace(b.state.p).items])).toBe(items);
  }
  // Tightened, no agent closes it any more, the named reviewer included, and work goes on.
  b.act(level("hands-on"));
  const note = "Tried it";
  expect(refusal(() => b.act({ type: "close", id, note }, asCoordinator))).toEqual(handsOn());
  expect(
    refusal(() => b.act({ type: "close", id: reviewed, request: review, note }, third)),
  ).toEqual(
    handsOn("If it's right, settle your review with answer and approved, which hands it to them."),
  );
  // Loosened, another agent may close it first.
  b.act(level("delegated"));
  b.act({ type: "close", id, note }, asCoordinator);
  expect(b.request(request).resolution).toMatchObject({ outcome: "ended", why: "closed" });
  // The owner moving it changes the level, not the check.
  const area = b.act(epic("Audio"));
  b.act(level("hands-on", area));
  b.move(reviewed, { parent: area });
  expect(b.request(review).resolution).toBeUndefined();
  expect(b.item(reviewed).check).toEqual({ kind: "review", for: ["Third"] });
});

/* Delegated */

test("closing in Delegated needs a note", () => {
  const b = bench();
  b.act(level("delegated"));
  const id = b.act(issue("Trim the oscillator"));
  const close = (note?: string, as = asCoordinator) =>
    b.act({ type: "close", id, ...(note === undefined ? {} : { note }) }, as);
  const byEdit = () => b.move(id, { stage: "Done" }, asCoordinator);
  // Before it is in Review, and in it: an edit has nowhere to say what was checked.
  b.move(id, { stage: "Doing" }, asBuilder);
  expect(refusal(byEdit)).toEqual(no(words.withNote));
  b.deliver(id);
  expect(refusal(byEdit)).toEqual(no(words.withNote));
  expect(refusal(() => close())).toEqual({ reason: "invalid", why: words.note });
  // Characters that show nothing are no note, and hidden ones are refused as in a request.
  expect(refusal(() => close("\u200b\u2060"))).toEqual({ reason: "invalid", why: words.note });
  expect(refusal(() => close("Tried\u202e it"))).toEqual({ reason: "invalid", why: hiddenText });
  // A reason that holds for this agent or this work comes first.
  expect(refusal(() => close(undefined, asBuilder))).toEqual(no(words.did));
  // On hold, doing as either says would only be refused as `held`.
  b.act({ type: "hold", id, reason: "Not yet" });
  const held = "It is on hold. Once the hold is lifted, close it with";
  expect(refusal(() => close())).toEqual({
    reason: "invalid",
    why: `${held} a note that says what you checked and how. It may be all the owner sees.`,
  });
  expect(refusal(byEdit)).toEqual(no(`${held} close and a note, from Review.`));
  expect(refusal(() => close("Played it for an hour"))).toMatchObject({ reason: "held" });
  b.act({ type: "unhold", id });
  close("Played it for an hour at 30 °C; tests pass at 8c1941c");
  expect(b.state.p.history.at(-1)).toMatchObject({
    actor: "Agent",
    agent: "Coordinator",
    work: { type: "close", unchecked: true, item: { stage: "Done" } },
  });
  // The named reviewer says it too, on a subtask as well.
  const reviewed = b.act(
    step("Write the manual", b.act(epic("Docs")), {
      reviewer: { kind: "Agent", name: "Coordinator" },
    }),
  );
  const request = b.deliver(reviewed);
  const approve = { type: "close", id: reviewed, request } as const;
  expect(refusal(() => b.act(approve, asCoordinator))).toEqual({
    reason: "invalid",
    why: words.note,
  });
  b.act({ ...approve, note: "Read it through" }, asCoordinator);
  // An epic or a milestone closes as in Checkpoints, and the owner needs no note.
  const area = b.act(epic("Audio"));
  b.move(area, { stage: "Doing" }, asBuilder);
  b.move(area, { stage: "Done" }, asCoordinator);
  const other = b.act(issue("Label the pots"));
  b.deliver(other);
  b.act({ type: "close", id: other });
  expect([area, other].map((one) => b.item(one).stage)).toEqual(["Done", "Done"]);
});

/* What later steps use */

test("nothing writes a plan or the agent who checks yet", () => {
  // The history has room for both, and had it for a spot check, so the schema changes once.
  const id = crypto.randomUUID();
  const verify = { id, kind: "verify", for: null, grant: "c", spot: true };
  expect(raise.safeParse(verify).success).toBe(true);
  expect(raise.safeParse({ ...verify, kind: "review", for: builder }).success).toBe(false);
  const plan = { question: "Swap the op-amp?", fallback: "Nobody starts.", plan: true };
  const options = [{ title: "Go ahead" }, { title: "Not like this" }];
  const asked = (more: object) =>
    raise.safeParse({ id, kind: "decide", for: null, grant: "g", decide: { ...plan, ...more } })
      .success;
  expect(asked({ options })).toBe(true);
  expect(asked({ options, recommend: 0 })).toBe(false);
  expect(asked({ options: options.slice(1) })).toBe(false);
  const named = { type: "level", level: "delegated", reviewer: "Coordinator" };
  expect(workEvent.safeParse(named).success).toBe(true);
  for (const other of ["hands-on", "checkpoints", null])
    expect(workEvent.safeParse({ ...named, level: other }).success).toBe(false);
  const { type: _level, ...review } = named;
  expect(preferences.safeParse({ ...defaults(), review }).success).toBe(true);
  expect(
    preferences.safeParse({ ...defaults(), review: { ...review, level: "hands-on" } }).success,
  ).toBe(false);
  // Until its step is built a write that uses one is refused, and says why.
  const b = bench();
  const work = b.act(issue("Trim the oscillator"));
  const before = b.state.p;
  const later = "Hub can't send work to an agent you name to check it yet. Leave the agent out.";
  expect(refusal(() => b.act(named as WorkInput))).toEqual({ reason: "invalid", why: later });
  expect(
    refusal(() => configure(defaults(), { ...defaults(), review }, [], () => {}, undefined)),
  ).toEqual({ reason: "invalid", why: later });
  expect(
    refusal(() =>
      b.act({ type: "ask", id: work, kind: "decide", decide: decide.parse(plan) }, asBuilder),
    ),
  ).toEqual({
    reason: "invalid",
    why: "Hub doesn't take plans yet. Ask a question with options instead.",
  });
  expect(b.state.p).toBe(before);
  // Hands-on says nothing of plans and lets work start, as every level does.
  b.act(level("hands-on"));
  claim(b, work);
  expect(b.item(work).stage).toBe("Doing");
});

/* Storage */

/** Levels on a project and its areas, one of them taken away again, and a default. */
function setLevels(c: Awaited<ReturnType<typeof catalog>>) {
  const [audio, video, docs] = ["Audio", "Video", "Docs"].map((title) => c.act(epic(title)));
  const inside = c.act(issue("Trim the oscillator", { parent: audio }));
  c.act(level("delegated"));
  c.act(level("hands-on", audio));
  c.act(level("delegated", video));
  c.act(level("hands-on", docs));
  c.act(level(null, docs));
  c.store.configure({ ...c.store.preferences(), review: { level: "hands-on" } }, undefined);
  return { audio: audio as string, video: video as string, inside };
}

test.each([18, 19, 20, 21, 22, 23, 24])(
  "schema 25 backs up schema %i for rollback, and converts nothing",
  async (from) => {
    const dir = temp();
    const path = join(dir, "catalog.sqlite");
    const c = await catalog(path);
    const id = c.act(issue("Trim the oscillator"));
    c.act({ type: "comment", id, note: "Before levels" });
    const original = c.get();
    const prefs = c.store.preferences();
    c.store.close();
    try {
      const old = new DatabaseSync(path);
      old.exec(`PRAGMA user_version=${from}`);
      old.close();
      const upgraded = await openCatalog(path);
      try {
        // No level is written, so everything is Checkpoints, as it was.
        expect(upgraded.get(c.id)).toEqual(original);
        expect(upgraded.preferences()).toEqual(prefs);
        expect(prefs).not.toHaveProperty("review");
        expect(levelsIn(original)).toEqual({ own: undefined, areas: new Map() });
      } finally {
        upgraded.close();
      }
      const backups = readdirSync(`${path}.backups`).filter((n) => n.includes("-migration-"));
      expect(backups).toHaveLength(1);
      const backup = join(`${path}.backups`, backups[0] as string);
      const manifest = JSON.parse(readFileSync(join(backup, "manifest.json"), "utf8"));
      expect(manifest).toMatchObject({ schema: from });
      const restored = join(dir, "restored");
      restoreBackup(backup, restored);
      const previous = new DatabaseSync(join(restored, "catalog.sqlite"), { readOnly: true });
      expect(previous.prepare("PRAGMA user_version").get()?.user_version).toBe(from);
      previous.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test("an export and a restore keep every level", async () => {
  const dir = temp();
  const home = join(dir, "home");
  mkdirSync(home);
  const path = join(home, "catalog.sqlite");
  const c = await catalog(path);
  const { audio, video, inside } = setLevels(c);
  const original = c.get();
  const review = { level: "hands-on" };
  const levels = {
    own: { level: "delegated" },
    areas: new Map([
      [audio, { level: "hands-on" }],
      [video, { level: "delegated" }],
    ]),
  };
  expect(levelsIn(original)).toEqual(levels);
  c.store.close();
  try {
    const saved = await saveBackup(path);
    const restored = join(dir, "restored");
    restoreBackup(saved, restored);
    const again = await openCatalog(join(restored, "catalog.sqlite"));
    try {
      const p = again.get(c.id) as Project;
      expect(p).toEqual(original);
      expect(levelsIn(p)).toEqual(levels);
      expect(again.preferences().review).toEqual(review);
      // The level still refuses, in the restored catalog as in the first.
      const write = (action: WorkInput, as = asBuilder) => {
        const revision = again.get(c.id)?.revision;
        const requestId = crypto.randomUUID();
        const cmd = { projectId: c.id, requestId, expectedRevision: revision, action };
        return again.work(cmd, as.client, as.agent);
      };
      write({ type: "claim", id: inside, worker: builder });
      write({ type: "review", id: inside, note: "Ready", release: true });
      expect(refusal(() => write({ type: "close", id: inside }, asCoordinator))).toEqual(handsOn());
    } finally {
      again.close();
    }
    await exportCatalog(home, join(dir, "export"));
    const read = (name: string) => readFileSync(join(dir, "export", name), "utf8");
    expect(JSON.parse(read("projects.json")).projects).toEqual([original]);
    expect(JSON.parse(read("definitions.json")).review).toEqual(review);
    expect(
      read("projects.md")
        .split("\n")
        .filter((line) => line.includes("review level")),
    ).toEqual([
      '    review level · Delegated for the project · Hands-on for PS-1 "Audio" · Delegated for PS-2 "Video"',
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a project without a level says nothing about one in the export", async () => {
  const dir = temp();
  const c = await catalog(join(dir, "catalog.sqlite"));
  c.act(issue("Trim the oscillator"));
  c.store.close();
  try {
    await exportCatalog(dir, join(dir, "export"));
    expect(readFileSync(join(dir, "export", "projects.md"), "utf8")).not.toContain("review level");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a retried level is the first one, and a level is no request", async () => {
  const c = await catalog();
  try {
    const requestId = crypto.randomUUID();
    const first = c.send(level("hands-on"), owner, requestId, 1);
    c.act(level("delegated"));
    expect(c.send(level("hands-on"), owner, requestId, 1).revision).toBe(first.revision);
    expect(levelsIn(c.get()).own).toEqual({ level: "delegated" });
    expect(requests(c.get()).size).toBe(0);
  } finally {
    c.store.close();
  }
});
