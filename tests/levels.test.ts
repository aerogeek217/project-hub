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
import { release } from "../packages/contracts/clients";
import { defaults, preferences } from "../packages/contracts/preferences";
import { hiddenText, raise } from "../packages/contracts/requests";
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
import { itemKeys } from "../packages/core/keys";
import { levelOf, levelSays, levelsIn, stepWords } from "../packages/core/levels";
import { preview } from "../packages/core/planning";
import { planCovers, planSettled } from "../packages/core/planPage";
import { planAsk, planChoice } from "../packages/core/plans";
import { openOn, requests } from "../packages/core/requests";
import { isAgentTask } from "../packages/core/tiers";
import { triageWords } from "../packages/core/triage";
import { applyWork, WorkError, workspace } from "../packages/core/work";
import { callOwner } from "../packages/platform/channel";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import { goesBy } from "./fixtures/levels";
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
  ownersAway: "The owner put this away, so leave it.",
  promote:
    "Only the owner decides what becomes of an idea that belongs to no project. Add what you know to it as a turn.",
  note: "Say in note what you checked and how. It may be all the owner sees.",
  withNote: "Close this with close and a note, once it is in Review.",
  did: "Work can't be closed by the agent that did it.",
};
const keyOf = (b: Bench, id: string) => itemKeys(b.state.p).get(id) ?? id;
const no = (why: string) => ({ reason: "forbidden", why });
/** An agent's own step reports a concern under work the owner is done with. */
const unseen = (key: string, how: string) =>
  `${key} above this ${how}, so the owner wouldn't see this problem. File it with issue, and leave that to the owner with triage and leave: true. Then send this review again without it.`;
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
    goesBy(b.state.standard),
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

/** An agent sends a plan for some work: its ID. */
const plan = (b: Bench, id: string, as = asBuilder, line = "Swap the op-amp") =>
  b.act(
    { type: "ask", id, kind: "decide", decide: planAsk(line, "A TL072 for the 741.") } as WorkInput,
    as,
  );
/** The owner says go ahead to a plan, or not like this with a note. */
const say = (b: Bench, id: string, request: string, said: keyof typeof planChoice = "go") =>
  b.act({
    type: "answer",
    id,
    request,
    outcome: "answered",
    choice: planChoice[said],
    ...(said === "no" ? { note: "Keep the 741" } : {}),
  });
const approve = (b: Bench, id: string, as = asBuilder) => say(b, id, plan(b, id, as));
/** Work an agent may start: where the owner approves plans, they have. */
const ready = (b: Bench, id: string) => {
  if (standing(b, id).startsWith("hands-on")) approve(b, id);
  return id;
};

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
    b.deliver(ready(b, id));
    return () => close(b, id);
  });
  run("another agent closes it by an edit", (b, area) => {
    const id = made(b, area);
    b.deliver(ready(b, id));
    return () => done(b, id);
  });
  run("it has the owner's mark", (b, area) => {
    const id = made(b, area, {}, { ownerCheck: true });
    b.deliver(ready(b, id));
    return () => close(b, id);
  });
  run("by the agent that did it", (b, area) => {
    const id = made(b, area);
    b.deliver(ready(b, id));
    return () => close(b, id, { client: "h/one", agent: "Builder" });
  });
  run("by its worker's grant under another name", (b, area) => {
    const id = made(b, area);
    b.deliver(ready(b, id));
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
    claim(b, ready(b, id));
    const review = { type: "review", id, note: "Ready", release: true } as const;
    b.act({ ...review, concerns: ["failed-tests"] }, asBuilder);
    return () => close(b, id);
  });
  run("a task under it reports a concern", (b, area) => {
    const id = made(b, area);
    claim(b, ready(b, id));
    const task = b.act(step("Store the token", id), asBuilder);
    b.act({ type: "review", id: task, note: "Done", concerns: ["security"] }, asBuilder);
    b.act({ type: "review", id, note: "Ready", release: true }, asBuilder);
    return () => close(b, id);
  });
  const reviewer = { kind: "Agent", name: "Coordinator" };
  run("another agent's review is open", (b, area) => {
    const id = made(b, area, { reviewer });
    b.deliver(ready(b, id));
    return () => close(b, id, third);
  });
  run("its named reviewer forgets the request", (b, area) => {
    const id = made(b, area, { reviewer });
    b.deliver(ready(b, id));
    return () => close(b, id);
  });
  run("its named reviewer closes it", (b, area) => {
    const id = made(b, area, { reviewer });
    const request = b.deliver(ready(b, id));
    return () => close(b, id, asCoordinator, { request });
  });
  run("it is the last piece of a user requirement", (b, area) => {
    const id = made(b, area, {}, { cites: [b.need("Stay in tune")] });
    b.deliver(ready(b, id));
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
    b.deliver(ready(b, id));
    return () => close(b, id);
  });
  run("it is the last piece of a technical one", (b, area) => {
    const id = made(b, area, {}, { cites: [b.need("One build", { for: "technical" })] });
    b.deliver(ready(b, id));
    return () => close(b, id);
  });
  const found = (b: Bench, area: string, more: object = {}, extra: object = {}) => {
    const id = made(b, area, more, extra);
    b.deliver(ready(b, id));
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
    claim(b, ready(b, id));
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
  const reports = (b: Bench, id: string) =>
    b.act({ type: "review", id, note: "Ready", concerns: ["failed-tests"] }, asBuilder);
  run("an agent puts away work that reported a concern itself", (b, area) => {
    const id = made(b, area);
    claim(b, ready(b, id));
    reports(b, id);
    b.act({ type: "release", id, note: "Later" }, asBuilder);
    b.move(id, { stage: "To do" }, asBuilder);
    return () => b.act({ type: "dismiss", id }, asCoordinator);
  });
  run("an agent puts away work with a concern of a task under it", (b, area) => {
    const id = made(b, area);
    const task = b.act(step("Measure it", id), asBuilder);
    claim(b, task);
    reports(b, task);
    return () => b.act({ type: "dismiss", id }, asCoordinator);
  });
  run("an agent restores it", (b, area) => {
    const id = made(b, area);
    b.act({ type: "dismiss", id });
    return () => b.act({ type: "accept", id }, asCoordinator);
  });
  run("an agent makes its task the owner's work", (b, area) => {
    const id = made(b, area);
    claim(b, ready(b, id));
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
    // Three cases here aren't as before B63: this one closed and nobody saw the concern, and
    // the two after it were put away with one.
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
    // An agent answers what is in triage with `triage`, and restores nothing the owner put away (B64).
    ["an agent takes in a finding", no(triageWords.instead)],
    ["an agent dismisses a finding", no(triageWords.instead)],
    ["an agent dismisses the owner's work", "dismiss To do"],
    [
      "an agent puts away work that reported a concern itself",
      no(
        "The last review of PS-2 reported failed tests, so only the owner puts it away. Send it to review, or ask them with decide.",
      ),
    ],
    [
      "an agent puts away work with a concern of a task under it",
      no(
        "A step under PS-2 reported failed tests, so only the owner puts it away. Send it to review, or ask them with decide.",
      ),
    ],
    ["an agent restores it", no(triageWords.ownersAway)],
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
  // Sessions tell agents apart there, so an agent also hears how to say that a helper did it.
  const byItself = [
    "by the agent that did it",
    "by its worker's grant under another name",
    "by the agent that filed it",
    "by the agent that started it",
  ];
  expect(differ("delegated")).toEqual([
    "another agent closes it, with no note",
    "another agent closes it by an edit",
    ...byItself,
    "its named reviewer closes it",
    "it is the last piece of a technical one",
  ]);
  expect(differ("hands-on").length).toBeGreaterThan(12);
  // An area with Checkpoints in a project with a Delegated part has the rules of Delegated for
  // what agents close there: the note, and that some of it is picked. Whose own work is, is
  // told as in Checkpoints, but for work moved to Review by hand: that is a delivery there, so
  // no other agent's part in it lifts the refusal. Nothing else differs.
  const started = "by the agent that started it";
  const delegated = closeCases((b) => b.act(level("delegated"))).map((one, i) =>
    one[0] === started ? [started, no(words.did)] : byItself.includes(one[0]) ? none[i] : one,
  );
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
      expect(c.store.preferences()).toEqual(prefs);
      // Left out it stays, and so it does when the agent sends it as it is. The tag is written.
      const started = prefs.tags.length;
      const tag = (name: string) => ({
        id: name + started,
        name: name + started,
        color: "#218467",
      });
      const left = await write(({ review: _left, ...p }) => ({
        ...p,
        tags: [...p.tags, tag("left")],
      }));
      expect(left).toMatchObject({ ok: true });
      expect(c.store.preferences().tags.at(-1)).toEqual(tag("left"));
      expect(c.store.preferences().review).toEqual(has);
      const sent = await write((p) => ({ ...p, tags: [...p.tags, tag("sent")] }));
      expect(sent).toMatchObject({ ok: true });
      expect(c.store.preferences().tags.at(-1)).toEqual(tag("sent"));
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
  expect(() => applyWork(b.state.p, cmd, "c/lead", now, "Coordinator")).toThrow("review default");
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
  } finally {
    spy.mockRestore();
    window_.close();
    c.store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("no agent decides what becomes of an idea at any default, and each is told what to do instead", async () => {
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
        // One from before B65 goes on working: what it is told here comes from the app.
        client: { version: release, tools: 20 },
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
    const id = await idea("Sampler");
    const before = [c.store.all(), c.store.planning()];
    // It was the owner's alone only with Hands-on, and is at every default since B65.
    for (const level of [undefined, "hands-on", "checkpoints", "delegated"] as const) {
      setting(level);
      for (const action of [
        promote(id),
        { type: "move", ideaId: id, projectId: c.id },
        { type: "drop", ideaId: id },
        { type: "back", ideaId: id },
      ])
        expect(await plan(action), action.type).toMatchObject({
          ...{ ok: false, outdated: true, connector: release },
          ...{ reason: "forbidden", why: words.promote },
        });
      expect([c.store.all(), c.store.planning()]).toEqual(before);
    }
    // What it is told to do instead works, and the owner makes the project themselves.
    expect(
      await plan({ type: "turn", ideaId: id, kind: "Note", text: "Start with drums", source: "" }),
    ).toMatchObject({ ok: true, outdated: true });
    const action = promote(id);
    expect(action.draft.knowledge).toContain("Start with drums");
    const expected = c.store.planning().length;
    const requestId = crypto.randomUUID();
    const made = await c.store.plan({ requestId, expected, action }, undefined);
    expect(c.store.all()).toHaveLength(2);
    // What is in the journal already is only repeated, as for an agent's own from before B65.
    const again = (await plan(action, requestId, expected)) as { result: { entry: object } };
    expect(again.result.entry).toEqual(made);
    expect(c.store.all()).toHaveLength(2);
    // What else goes wrong says as little as before.
    const twice = await plan({
      ...{ type: "turn", ideaId: id, kind: "Note" },
      ...{ text: "One more", source: "" },
    });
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
  b.deliver(ready(b, id));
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
  const first = b.deliver(ready(b, reviewed));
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
  claim(b, ready(b, held));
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
    claim(b, ready(b, id));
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
  // A finding still reaches the owner, and no agent decides on it, its own included. At every
  // level an agent is told to use `triage`, which is only advice here (B64).
  const finding = b.act(issue("It hums", {}, { suggest: true }), asCoordinator);
  for (const type of ["accept", "dismiss"] as const)
    for (const as of [asCoordinator, asBuilder])
      expect(refusal(() => b.act({ type, id: finding }, as))).toEqual(no(triageWords.instead));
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
  claim(b, ready(b, held));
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
  b.deliver(ready(b, id));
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
  b.move(id, { stage: "To do" }, asCoordinator);
  b.move(ready(b, id), { stage: "Doing" }, asCoordinator);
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
  // Its go-ahead is the owner's Fail, which their own move and their new level leave standing.
  b.deliver(next, third);
  expect(b.item(next).stage).toBe("Done");
  // An agent's task closes with no check of the owner's, so a bug on one has its own.
  const task = b.act({
    ...step("Measure it", audio),
    creator: { kind: "Agent", name: "Third" },
  } as WorkInput);
  b.deliver(ready(b, task));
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
    b.deliver(ready(b, id));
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
    else ready(b, made);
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
  b.deliver(ready(b, finding));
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
    b.deliver(ready(b, id));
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
  b.deliver(ready(b, id));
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
    claim(b, ready(b, id));
    return id;
  };
  const approved = (b: Bench) => ready(b, b.act(issue("Trim it")));
  const reopened = (b: Bench, id: string) => b.move(id, { stage: "To do" }, asBuilder);
  const free = (b: Bench, id: string) => b.act({ type: "unhold", id });
  const send = (b: Bench, id: string) =>
    b.act({ type: "review", id, note: "Ready", release: true }, asBuilder);
  type Step = (b: Bench, id: string) => unknown;
  /** Where it stands, what an agent is told there, and what that comes to. */
  const states: [string, (b: Bench) => string, string, Step[]][] = [
    ["To do", approved, "Claim it, then send it with review.", [claim, send]],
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
    ...[doing, approved].map((make, i): [string, (b: Bench) => string, string, Step[]] => [
      `on hold ${i}`,
      (b) => {
        const id = make(b);
        b.act({ ...hold, id });
        return id;
      },
      "It is on hold. Once the hold is lifted, claim it, then send it with review.",
      [free, claim, send],
    ]),
    ["an epic", (b) => b.act(epic("Audio")), "Claim it, then send it with review.", [claim, send]],
    [
      "a Done epic",
      (b) => {
        const id = b.act(epic("Audio"));
        b.move(id, { stage: "Done" });
        return id;
      },
      "Move it back to Doing and claim it, then send it with review.",
      [(b, id) => b.move(id, { stage: "Doing" }, asBuilder), claim, send],
    ],
  ];
  /** The same where a plan comes first. Then the words are about that, and not about the review. */
  const unready: typeof states = [
    [
      "no plan",
      (b) => b.act(issue("Trim it")),
      "The owner approves plans here first. Send yours for PS-1 with decide and plan: true, and claim it once they say go ahead. If they've already told you to start, ask them to move it to Doing. If your decide has no plan, restart your Hub connector.",
      [ready, claim, send],
    ],
    [
      "no plan, on hold",
      (b) => {
        const id = b.act(issue("Trim it"));
        b.act({ ...hold, id });
        return id;
      },
      "The owner approves plans here first. Send yours for PS-1 with decide and plan: true, and claim it once they say go ahead. If they've already told you to start, ask them to move it to Doing. If your decide has no plan, restart your Hub connector. It is on hold too, so that has to be lifted first.",
      [free, ready, claim, send],
    ],
    [
      "Done",
      (b) => {
        const id = doing(b);
        b.move(id, { stage: "Done" });
        return id;
      },
      "PS-1 is Done, and the owner approves plans here before work starts again. Move it back to To do, then send a plan with decide and plan: true, and claim it once they say go ahead.",
      [reopened, ready, claim, send],
    ],
    [
      "a finding in triage",
      (b) => b.act(issue("It hums", {}, { suggest: true }), asBuilder),
      words.triage,
      [(b, id) => b.act({ type: "accept", id }), ready, claim, send],
    ],
  ];
  const all = [
    ...states.map(([name, make, advice, steps]) => [name, make, `${by} ${advice}`, steps] as const),
    ...unready,
  ];
  for (const [name, make, advice, steps] of all) {
    const b = bench();
    b.act(level("hands-on"));
    const id = make(b);
    const before = b.state.p;
    const byHand = refusal(() => b.move(id, { stage: "Review" }, asBuilder));
    expect(byHand, name).toEqual(no(advice));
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
        claim(b, ready(b, b.act(issue("Tune it", { resources: ["src/audio"] }))), third);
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
    b.act({ ...hold, id: ready(b, id) });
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
  b.move(id, { parent: area, title: "Trim it" });
  b.move(id, { title: "Trim it back" }, asBuilder);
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
  b.deliver(ready(b, id));
  const bug = bugIn(b, id);
  b.move(id, { stage: "To do" });
  // An agent at work on it goes on. Nobody begins on it any more (B64).
  claim(b, bug, third);
  b.act({ type: "dismiss", id });
  b.act({ type: "review", id: bug, note: "Ready" }, third);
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
    b.move(ready(b, id), { stage: "Doing" }, asBuilder);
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
    const fixed = b.deliver(ready(b, bug), third);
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
    b.deliver(ready(b, id));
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
    b.deliver(ready(b, id));
    const helped = `${words.did} If a helper of yours did it, check it, then close it with the helper's name in doneBy. If you did it yourself, leave it to the owner or another agent.`;
    const own = name === "hands-on" ? handsOn() : no(name === "delegated" ? helped : words.did);
    // In Delegated each session of a connection is an agent of its own: see coordinators.test.ts.
    const others = [
      { client: "h/one", agent: "Builder" },
      { client: "g/two", agent: "Other" },
    ];
    for (const as of [
      asBuilder,
      ...(name === "delegated" ? [{ ...asBuilder, client: "g" }] : others),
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
  claim(b, ready(b, held));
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
  expect(refusal(() => close(undefined, asBuilder)).why).toMatch(words.did);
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

/* Plans */

const planned = {
  needed: (key: string) =>
    `The owner approves plans here first. Send yours for ${key} with decide and plan: true, and claim it once they say go ahead. If they've already told you to start, ask them to move it to Doing. If your decide has no plan, restart your Hub connector.`,
  lapsed: (key: string) =>
    `The owner said go ahead for ${key}, but it has been changed, moved or finished since. Send a new plan with decide and plan: true, and claim it once they say go ahead.`,
  uncovered: (key: string, on: string) =>
    `The owner's go-ahead for ${on} doesn't cover ${key}: it was added, changed, moved, finished or reopened since, or ${on} was. Send a plan for ${key} with decide and plan: true, and claim it once they say go ahead.`,
  waiting: (key: string, on = key) =>
    `A plan for ${on} waits for the owner. Claim ${on === key ? "it" : key} once they say go ahead.`,
  down: (on: string) =>
    `The owner turned down the last plan for ${on}. Read why with requests, then send a new one.`,
  movedIn: (key: string) =>
    `The owner approves plans there before work starts. Leave ${key} where it is, or move it there as To do and then send a plan with decide and plan: true.`,
};
/** What an agent that claims some work hears, or nothing when it may start it. The claim isn't kept. */
function starts(b: Bench, id: string, as = third) {
  const before = b.state.p;
  try {
    claim(b, id, as);
    expect(b.item(id).stage).toBe("Doing");
    return undefined;
  } catch {
    return refusal(() => claim(b, id, as)).why;
  } finally {
    b.state.p = before;
  }
}

test("no agent starts the owner's work in Hands-on without a plan they approved, by any route", () => {
  /** Two areas, one of them Hands-on, with work in each. */
  const setup = () => {
    const b = bench();
    const [audio, docs] = [b.act(epic("Audio")), b.act(epic("Docs"))];
    b.act(level("hands-on", audio));
    const inside = b.act(issue("Trim the oscillator", { parent: audio }));
    const outside = b.act(issue("Write the manual", { parent: docs }));
    return { b, audio, docs, inside, outside };
  };
  type Setup = ReturnType<typeof setup>;
  const edit =
    (which: "inside" | "outside", fields: (s: Setup) => object) =>
    (s: Setup, as = asBuilder) =>
      s.b.move(s[which], fields(s), as);
  // In place: refused as it stands, and taken once a plan for it is approved.
  for (const [name, write, key] of [
    ["a claim", (s, as) => claim(s.b, s.inside, as), "PS-3"],
    ["an edit to Doing", edit("inside", () => ({ stage: "Doing" })), "PS-3"],
    ["an edit to Review", edit("inside", () => ({ stage: "Review" })), "PS-3"],
  ] as [string, (s: Setup, as?: As) => unknown, string][]) {
    const s = setup();
    const before = s.b.state.p;
    for (const as of [asBuilder, asCoordinator])
      expect(
        refusal(() => write(s, as)),
        name,
      ).toEqual(no(planned.needed(key)));
    expect(s.b.state.p).toBe(before);
    approve(s.b, s.inside, asCoordinator);
    if (name.endsWith("Review"))
      expect(refusal(() => write(s)).why).toMatch(/^Moved to Review by hand/);
    else {
      write(s);
      expect(s.b.item(s.inside).stage, name).toBe("Doing");
    }
  }
  // On the way in, whichever way round it is done, and whoever started it out there.
  for (const by of [asBuilder, owner])
    for (const [stage, steps] of [
      ["Doing", [edit("outside", (s) => ({ parent: s.audio }))]],
      ["Doing", [(s: Setup) => s.b.move(s.docs, { parent: s.audio }, asBuilder)]],
      ["Review", [edit("outside", (s) => ({ parent: s.audio }))]],
      ["Review", [(s: Setup) => s.b.move(s.docs, { parent: s.audio }, asBuilder)]],
    ] as [string, ((s: Setup) => unknown)[]][]) {
      const s = setup();
      s.b.move(s.outside, { stage }, by);
      const before = s.b.state.p;
      for (const one of steps) expect(refusal(() => one(s))).toEqual(no(planned.movedIn("PS-4")));
      expect(s.b.state.p).toBe(before);
      // As it says: To do it may go in, and then it needs a plan there.
      s.b.move(s.outside, { stage: "To do" }, asBuilder);
      for (const one of steps) one(s);
      expect(starts(s.b, s.outside)).toBe(planned.needed("PS-4"));
      approve(s.b, s.outside);
      expect(starts(s.b, s.outside)).toBeUndefined();
    }
  const s = setup();
  // Both at once, from either side, and out of Done.
  expect(
    refusal(() => s.b.move(s.outside, { stage: "Doing", parent: s.audio }, asBuilder)),
  ).toEqual(no(planned.movedIn("PS-4")));
  s.b.move(s.inside, { stage: "Done" });
  for (const stage of ["Doing", "Review"])
    expect(refusal(() => s.b.move(s.inside, { stage }, asBuilder)).why).toMatch(
      /^PS-3 is Done, and the owner approves plans here before work starts again\./,
    );
  // Put back and reworded, it isn't what the owner read, whoever had it.
  const other = s.b.act(issue("Tune the filter", { parent: s.audio }));
  claim(s.b, ready(s.b, other));
  s.b.move(other, { stage: "To do", title: "Tune the filters" }, asBuilder);
  expect(refusal(() => claim(s.b, other))).toEqual(no(planned.lapsed("PS-5")));
  // An approval doesn't hold for what the same write makes of the work.
  const late = ready(s.b, s.b.act(issue("Fit the jack", { parent: s.audio })));
  for (const more of [{ title: "Fit two jacks" }, { description: "Both" }])
    expect(refusal(() => s.b.move(late, { stage: "Doing", ...more }, asBuilder))).toEqual(
      no(
        "The owner said go ahead for PS-6 as it is. Claim it without changing its title, its description, where it is or what it waits for.",
      ),
    );
});

test("what an agent moved to Review by hand elsewhere comes into Hands-on only where it needs no plan", () => {
  const b = bench();
  const [audio, docs] = [b.act(epic("Audio")), b.act(epic("Docs"))];
  b.act(level("hands-on", audio));
  const id = b.act(issue("Write the manual", { parent: docs }));
  b.deliver(id);
  const bug = bugIn(b, id);
  b.act({ type: "close", id, request: b.deliver(id) });
  const other = b.act(issue("Draw the cover", { parent: docs }));
  for (const one of [bug, other]) b.move(one, { stage: "Review" }, asBuilder);
  // By itself or with its epic, the work comes in only as To do, for a plan.
  const into = (one: string) => () => b.move(one, { parent: audio }, asBuilder);
  for (const one of [other, docs]) expect(refusal(into(one))).toEqual(no(planned.movedIn("PS-5")));
  // The bug itself, moved by an agent, isn't what the owner asked for as they read it.
  expect(refusal(into(bug))).toEqual(no(planned.movedIn("PS-4")));
  b.move(other, { stage: "To do" }, asBuilder);
  // With its epic it is, and it waits for the owner without a check, as SECURITY says.
  into(docs)();
  expect(standing(b, bug)).toBe("hands-on by area");
  expect([b.item(bug).stage, openOn(b.state.p, bug)]).toEqual(["Review", []]);
  expect(refusal(() => b.act({ type: "close", id: bug }, asCoordinator)).reason).toBe("forbidden");
});

test("started work, bugs a check found and epics need no plan", () => {
  const b = bench();
  b.act(level("hands-on"));
  // The owner starts it by hand, and any agent goes on with it. They answered nothing.
  const id = b.act(issue("Trim the oscillator"));
  b.move(id, { stage: "Doing" });
  claim(b, id);
  // A handoff is of work that is started, whoever takes it up.
  const worker = { kind: "Agent", name: "Third" } as const;
  b.act({ type: "handoff", id, worker, note: "Yours" }, asBuilder);
  b.act({ type: "claim", id, worker }, third);
  const task = b.act(step("Measure it", id), third);
  claim(b, task, third);
  b.act({ type: "review", id: task, note: "Done" }, third);
  const request = b.act({ type: "review", id, note: "Ready", release: true }, third);
  const bug = bugIn(b, id);
  expect([starts(b, id), starts(b, bug)]).toEqual([undefined, undefined]);
  expect(b.request(request).resolution?.outcome).toBe("failed");
  // What only holds work.
  const idle = b.act(issue("Tune the filter"));
  for (const kind of ["Epic", "Milestone"])
    expect(
      starts(b, b.act({ type: "create", fields: { kind, title: "Beta" } } as WorkInput)),
    ).toBeUndefined();
  // A bug they file with a whole requirement, with no work to send back, is new work.
  const need = b.need("Stay in tune");
  const fresh = crypto.randomUUID();
  b.verify([{ id: need, met: false }], [], {
    note: "Drifts",
    bug: { id: fresh, title: "Drifts" },
  });
  expect(b.item(fresh).stage).toBe("To do");
  expect(starts(b, fresh)).toMatch(/^The owner approves plans here first\./);
  // At the other levels nobody is asked for one.
  for (const one of ["checkpoints", "delegated", null] as const) {
    b.act(level(one));
    expect(starts(b, idle)).toBeUndefined();
  }
});

test("an approval is for the work as the owner read it, and ends when that changes", () => {
  type Change = (b: Bench, id: string, other: string) => unknown;
  const reopen: Change = (b, id) => b.move(id, { stage: "To do" });
  const holds: [string, Change][] = [
    ["nothing", () => {}],
    ["the owner rewords it", (b, id) => b.move(id, { title: "Cut it", description: "Short" })],
    ["the owner moves it", (b, id, other) => b.move(id, { parent: other })],
    ["an agent ranks it", (b, id) => b.move(id, { lane: "Next" }, asCoordinator)],
    ["an agent comments", (b, id) => b.act({ type: "comment", id, note: "Hm" }, asCoordinator)],
    [
      "it is started and put back",
      (b, id) => {
        claim(b, id);
        b.act({ type: "release", id, note: "Later" }, asBuilder);
        b.move(id, { stage: "To do" }, asBuilder);
      },
    ],
    [
      "the level is changed and changed back",
      (b) => {
        for (const one of ["delegated", "hands-on"] as const) b.act(level(one));
      },
    ],
  ];
  const ends: [string, Change][] = [
    ["an agent changes the title", (b, id) => b.move(id, { title: "Cut it" }, asCoordinator)],
    ["the description", (b, id) => b.move(id, { description: "All of it" }, asBuilder)],
    ["the place", (b, id, other) => b.move(id, { parent: other }, asBuilder)],
    [
      "the place, and back again",
      (b, id, other) => {
        const { parent } = b.item(id);
        b.move(id, { parent: other }, asBuilder);
        b.move(id, { parent }, asBuilder);
      },
    ],
    [
      "the owner finishes it, and it is used again",
      (b, id, other) => {
        b.move(id, { stage: "Done" });
        reopen(b, id, other);
      },
    ],
    [
      "it goes through a check and is used again",
      (b, id, other) => {
        b.act({ type: "close", id, request: b.deliver(id) });
        reopen(b, id, other);
      },
    ],
    [
      "the owner puts it away and brings it back",
      (b, id) => {
        b.act({ type: "dismiss", id });
        b.act({ type: "accept", id });
      },
    ],
    [
      "an agent changes it where they check less",
      (b, id) => {
        b.act(level("checkpoints"));
        b.move(id, { title: "Cut it" }, asCoordinator);
        b.act(level("hands-on"));
      },
    ],
  ];
  // The same with something the work still waits for.
  const blockedHolds: [string, Change][] = [
    ["the owner takes away a blocker", (b, id) => b.move(id, { dependencies: [] })],
    [
      "an agent takes away one that is Done",
      (b, id) => {
        b.move(b.item(id).dependencies[0] as string, { stage: "Done" });
        b.move(id, { dependencies: [] }, asBuilder);
      },
    ],
    [
      "an agent adds one and takes it away again",
      (b, id, other) => {
        const { dependencies } = b.item(id);
        b.move(id, { dependencies: [...dependencies, other] }, asBuilder);
        b.move(id, { dependencies }, asCoordinator);
      },
    ],
  ];
  const blockedEnds: [string, Change][] = [
    ["an agent takes away a blocker", (b, id) => b.move(id, { dependencies: [] }, asBuilder)],
    [
      "an agent lets it start before that is Done",
      (b, id) => {
        const [dependency] = b.item(id).dependencies;
        b.move(id, { retests: [{ dependency, candidate: "8c1941c" }] }, asCoordinator);
      },
    ],
    [
      "an agent takes it away, and puts it back",
      (b, id) => {
        const { dependencies } = b.item(id);
        b.move(id, { dependencies: [] }, asBuilder);
        b.move(id, { dependencies }, asBuilder);
      },
    ],
  ];
  for (const [list, words, waits] of [
    [holds, undefined],
    [ends, planned.lapsed("PS-3")],
    [blockedHolds, undefined, true],
    [blockedEnds, planned.lapsed("PS-3"), true],
  ] as const)
    for (const [name, change] of list) {
      const b = bench();
      const other = b.act(epic("Audio"));
      const first = b.act(issue("Order the parts"));
      b.act(level("hands-on"));
      const id = ready(b, b.act(issue("Trim the oscillator", { dependencies: [first] })));
      if (!waits) b.move(first, { stage: "Done" });
      change(b, id, other);
      if (b.item(first).stage !== "Done") b.move(first, { stage: "Done" });
      expect(starts(b, id), name).toBe(words);
      if (!words) continue;
      // Another go-ahead is one for the work as it is now.
      ready(b, id);
      expect(starts(b, id), name).toBeUndefined();
    }
  // A bug a check found counts as asked for, by the same rule.
  for (const [name, change] of [...holds.slice(0, 5), ...ends.slice(0, 5)]) {
    const b = bench();
    const other = b.act(epic("Audio"));
    b.act(level("hands-on"));
    const failed = ready(b, b.act(issue("Trim the oscillator")));
    b.deliver(failed);
    const bug = bugIn(b, failed);
    change(b, bug, other);
    const over = ends.some(([one]) => one === name);
    // Away from the failed work, the go-ahead for that is out of sight too.
    const words =
      b.item(bug).parent === failed ? planned.uncovered("PS-3", "PS-2") : planned.needed("PS-3");
    expect(starts(b, bug), name).toBe(over ? words : undefined);
  }
});

test("an approval covers what is under the work, but nothing an agent puts there since", () => {
  const b = bench();
  b.act(level("hands-on"));
  const id = b.act(issue("Trim the oscillator"));
  const other = b.act(issue("Tune the filter"));
  const [early, deep] = [b.act(step("Cut it", id)), b.act(step("Move me", other))];
  /** Work under some other that an agent filed and the owner took in, so it is theirs. */
  const filed = (title: string, parent: string) => {
    const one = b.act(step(title, parent, {}), owner);
    b.act({ type: "dismiss", id: one });
    const { fields } = step(title, parent) as Extract<WorkInput, { type: "create" }>;
    const finding = b.act({ type: "create", suggest: true, fields } as WorkInput, asCoordinator);
    b.act({ type: "accept", id: finding });
    expect(isAgentTask(b.state.p, finding)).toBe(false);
    return finding;
  };
  const before = filed("Known", id);
  approve(b, id);
  const nested = b.act(step("Sand it", early));
  const since = filed("New", id);
  const under = b.act(step("Under the new one", since));
  b.move(deep, { parent: id }, asBuilder);
  const key = (one: string) => keyOf(b, one);
  // The owner's own additions are theirs to make. An agent's need a plan of their own.
  for (const one of [id, early, nested, before]) expect(starts(b, one)).toBeUndefined();
  for (const one of [since, under, deep])
    expect(starts(b, one)).toBe(planned.uncovered(key(one), key(id)));
  approve(b, since);
  for (const one of [since, under]) expect(starts(b, one)).toBeUndefined();
  expect(starts(b, deep)).toBe(planned.uncovered(key(deep), key(id)));
  // What an agent does to one piece ends it for that one, and for what is under it.
  b.move(early, { title: "Cut it short" }, asBuilder);
  for (const one of [early, nested])
    expect(starts(b, one)).toBe(planned.uncovered(key(one), key(id)));
  expect([id, before].map((one) => starts(b, one))).toEqual([undefined, undefined]);
  // An issue doesn't speak for the issue it is put under, nor for any work of an epic.
  const area = b.act(epic("Audio"));
  const inside = b.act(issue("Fit the jack", { parent: area }));
  expect(refusal(() => plan(b, area))).toEqual({
    reason: "invalid",
    why: "A plan is for an issue or a subtask. Send one for the work you want to start.",
  });
  b.move(inside, { parent: before });
  expect(starts(b, inside)).toBe(planned.needed(key(inside)));
});

test("a go-ahead for work covers nothing under it that was finished or put away by then", () => {
  const cases: [string, (b: Bench, id: string) => void, (b: Bench, id: string, as?: As) => void][] =
    [
      [
        "finished",
        (b, id) => b.move(id, { stage: "Done" }),
        (b, id, as = owner) => b.move(id, { stage: "To do" }, as),
      ],
      [
        "put away",
        (b, id) => b.act({ type: "dismiss", id }),
        (b, id) => b.act({ type: "accept", id }),
      ],
    ];
  for (const [name, over, back] of cases)
    for (const by of name === "finished" ? [asBuilder, owner] : [owner]) {
      const b = bench();
      b.act(level("hands-on"));
      const id = b.act(issue("Trim the oscillator"));
      const part = b.act(step("Cut it", id));
      over(b, part);
      const request = plan(b, id);
      // The owner's pane doesn't list it, so it can't start on what they say to that.
      expect(planCovers(b.state.p, b.request(request))).toEqual([]);
      say(b, id, request);
      if (name === "finished")
        for (const stage of ["Doing", "Review"])
          expect(refusal(() => b.move(part, { stage }, asBuilder)).why, name).toMatch(
            /^PS-2 is Done, and the owner approves plans here before work starts again\./,
          );
      back(b, part, by);
      expect(starts(b, part), name).toBe(planned.uncovered("PS-2", "PS-1"));
      expect(starts(b, id), name).toBeUndefined();
      approve(b, part);
      expect(starts(b, part), name).toBeUndefined();
    }
});

test("no agent starts what the owner hasn't taken in, whatever they have said to the work above", () => {
  for (const [away, why] of [
    [false, words.triage],
    [true, words.restore],
  ] as const) {
    const b = bench();
    b.act(level("hands-on"));
    const id = b.act(issue("Trim the oscillator"));
    const { fields } = step("Rewrite it all", id) as Extract<WorkInput, { type: "create" }>;
    const found = b.act({ type: "create", suggest: true, fields } as WorkInput, asCoordinator);
    if (away) b.act({ type: "dismiss", id: found });
    // Another piece has a plan of its own, which waits for its own answer.
    const [other, plain] = [b.act(step("Cut it", id)), b.act(step("Sand it", id))];
    const own = plan(b, other);
    const request = plan(b, id);
    expect(planCovers(b.state.p, b.request(request)).map((i) => i.id)).toEqual([plain]);
    say(b, id, request);
    const claims = (one: string) => refusal(() => claim(b, one, third));
    expect(claims(found)).toEqual(no(why));
    for (const stage of ["Doing", "Review"])
      expect(refusal(() => b.move(found, { stage }, asCoordinator))).toEqual(no(why));
    expect(claims(other)).toEqual(no(planned.waiting("PS-3")));
    say(b, other, own, "no");
    expect(claims(other)).toEqual(no(planned.down("PS-3")));
    expect(starts(b, plain)).toBeUndefined();
    // Taking it in isn't a go-ahead, and the owner didn't have it before them with the plan.
    b.act({ type: "accept", id: found });
    expect(starts(b, found)).toBe(planned.uncovered("PS-2", "PS-1"));
    approve(b, found);
    expect(starts(b, found)).toBeUndefined();
  }
});

test("work the owner hasn't taken in comes to Hands-on only as To do, and the words say so", () => {
  const b = bench();
  const [audio, docs] = [b.act(epic("Audio")), b.act(epic("Docs"))];
  b.act(level("hands-on", audio));
  const { fields } = issue("Rewrite it all", { parent: docs }) as Extract<
    WorkInput,
    { type: "create" }
  >;
  const [open, away] = [0, 1].map(() =>
    b.act({ type: "create", suggest: true, fields } as WorkInput, asCoordinator),
  ) as [string, string];
  // Begun before B64, when an agent still could.
  b.early(open, () => claim(b, open));
  b.act({ type: "dismiss", id: away });
  const into = (one: string, more: object = {}) =>
    refusal(() => b.move(one, { parent: audio, ...more }, asBuilder));
  const starts = "The owner approves plans there before work starts";
  const taken = no(
    `${starts}, and they haven't taken in PS-3 yet. Leave it where it is, or move it there as To do for them to take in.`,
  );
  expect(into(open)).toEqual(taken);
  expect(into(open, { stage: "Doing" })).toEqual(taken);
  expect(into(away, { stage: "Doing" })).toEqual(
    no(
      `${starts}, and PS-4 was put away. Leave it where it is. If it should be done there, send it to their triage with issue, and say why.`,
    ),
  );
  // What it says works: moved as To do, the owner can take it in, and then it takes a plan.
  b.move(open, { parent: audio, stage: "To do" }, asBuilder);
  expect(b.item(open)).toMatchObject({ parent: audio, suggestion: "open" });
  b.act({ type: "accept", id: open });
  approve(b, open);
  claim(b, open);
  // And so does filing anew what was put away.
  const again = { ...fields, parent: audio };
  b.act({ type: "create", suggest: true, fields: again } as WorkInput, asBuilder);
});

test("a bug an agent has reworded isn't finished without the plan it needs", () => {
  const b = bench();
  b.act(level("hands-on"));
  const id = ready(b, b.act(issue("Trim the oscillator")));
  b.deliver(id);
  const [bug, other, later] = [bugIn(b, id), "Rewrite the login", crypto.randomUUID()];
  claim(b, id);
  const send = () => b.act({ type: "review", id: bug, note: "Done", release: true }, asBuilder);
  // As the owner asked for it, the claim on the work above closes it, also from To do.
  const before = b.state.p;
  send();
  expect(b.item(bug).stage).toBe("Done");
  b.state.p = before;
  b.move(bug, { title: other }, asBuilder);
  const needs = planned.uncovered("PS-2", "PS-1");
  expect(refusal(send)).toEqual(no(needs));
  expect(starts(b, bug, asBuilder)).toBe(needs);
  // With a go-ahead it closes again, and the owner sees it in the next check of the work.
  approve(b, bug);
  send();
  expect(b.item(bug).stage).toBe("Done");
  const check = b.act({ type: "review", id, note: "Ready", release: true }, asBuilder);
  expect(foundBugs(b.state.p, b.request(check)).fixed.map((i) => i.title)).toEqual([other]);
  // Started before it was reworded, it is finished as started work is.
  b.act({ type: "return", id, request: check, note: "Still", bug: { id: later, title: "Hums" } });
  claim(b, later);
  b.move(later, { title: other }, asBuilder);
  b.act({ type: "review", id: later, note: "Done" }, asBuilder);
  expect(b.item(later).stage).toBe("Done");
  // Where the owner checks less nobody asks for one.
  b.act(level("checkpoints"));
  b.move(bug, { stage: "To do" });
  claim(b, id);
  b.move(bug, { title: "Again" }, asBuilder);
  send();
  expect(b.item(bug).stage).toBe("Done");
});

test("an agent's own step starts only when the owner's work above it may", () => {
  const b = bench();
  b.act(level("hands-on"));
  const area = b.act(epic("Audio"));
  const id = b.act(issue("Trim the oscillator", { parent: area }));
  const part = b.act(step("Cut it", id));
  const own = (parent: string, title = "All of it") => b.act(step(title, parent), asCoordinator);
  const [direct, nested, apart] = [own(id), own(id), own(part)];
  b.move(nested, { parent: direct }, asCoordinator);
  // It can be added at any time. Neither a claim, an edit nor a review of it goes round a plan.
  const above = (why: string) => `A step of yours starts once the work above it may. ${why}`;
  const tries = (one: string, as = asCoordinator) => {
    const before = b.state.p;
    const writes = [
      () => claim(b, one, as),
      ...["Doing", "Review", "Done"].map((stage) => () => b.move(one, { stage }, as)),
    ];
    const heard = writes.map((write) => {
      try {
        write();
        return undefined;
      } catch {
        return refusal(write).why;
      } finally {
        b.state.p = before;
      }
    });
    expect(new Set(heard).size).toBe(1);
    return heard[0];
  };
  const says = (one: string) =>
    levelSays(b.state.p, b.item(one), workspace(b.state.p).items, goesBy(), {
      agent: "Coordinator",
      client: asCoordinator.client,
      full: true,
      now: now.getTime(),
    });
  for (const one of [direct, nested]) {
    expect(tries(one)).toBe(above(planned.needed("PS-2")));
    expect(says(one)).toBe(stepWords.needed("PS-2"));
  }
  // The nearest of the owner's counts, and not what that is under.
  expect(tries(apart)).toBe(above(planned.needed("PS-3")));
  // A claim on the epic gives no way in either.
  claim(b, area, asCoordinator);
  const send = () => b.act({ type: "review", id: direct, note: "Done" }, asCoordinator);
  expect(refusal(send).reason).toBe("expired");
  expect(tries(direct)).toBe(above(planned.needed("PS-2")));
  b.act({ type: "release", id: area, note: "Later" }, asCoordinator);
  // A plan sent from the step is on the work above, as any question is.
  const request = plan(b, direct);
  expect(b.request(request)).toMatchObject({ on: id, kind: "decide" });
  expect(tries(direct)).toBe(above(planned.waiting("PS-2")));
  expect(says(direct)).toBe(stepWords.waiting("PS-2"));
  say(b, id, request, "no");
  expect(tries(direct)).toBe(above(planned.down("PS-2")));
  expect(says(direct)).toBe(stepWords["turned-down"]("PS-2"));
  approve(b, id);
  for (const one of [direct, nested, apart])
    expect([tries(one), says(one)]).toEqual([undefined, undefined]);

  // Started work needs none, and what has begun can be finished whatever becomes of that work.
  claim(b, id);
  claim(b, direct);
  b.act({ type: "release", id, note: "Later" }, asBuilder);
  b.move(id, { stage: "To do" });
  b.move(id, { title: "Trim them all" }, asBuilder);
  expect(tries(nested, asBuilder)).toBe(above(planned.lapsed("PS-2")));
  b.act({ type: "progress", id: direct, note: "Half way" }, asBuilder);
  b.act({ type: "review", id: direct, note: "Done" }, asBuilder);
  expect(b.item(direct).stage).toBe("Done");
  // Finished, it isn't started again, nor is begun work taken along to other work.
  expect(refusal(() => b.move(direct, { stage: "Doing" }, asCoordinator)).why).toBe(
    above(planned.lapsed("PS-2")),
  );
  const open = b.act(issue("Tune the filter"));
  const begun = b.act(issue("Fit the jack"));
  b.move(begun, { stage: "Doing" });
  const taken = own(begun);
  claim(b, taken, asCoordinator);
  expect(refusal(() => b.move(taken, { parent: open }, asCoordinator)).why).toBe(
    above(planned.needed(keyOf(b, open))),
  );
  // Under finished work it waits for that to be taken up again.
  b.move(begun, { stage: "Done" });
  const late = own(begun);
  expect(tries(late)).toMatch(/^A step of yours starts once .* PS-\d+ is Done, and the owner/);
  // Also when a go-ahead for more than that came once it was finished.
  const whole = b.act(issue("Wire it up"));
  const wired = b.act(step("Strip the wires", whole));
  b.move(wired, { stage: "Done" });
  approve(b, whole);
  expect(tries(own(wired))).toMatch(
    /^A step of yours starts once .* PS-\d+ is Done, and the owner/,
  );
  expect(says(own(wired))).toBe(stepWords.done(keyOf(b, wired)));

  // What the work above waits for, its steps wait for as well: the pane says that nobody starts
  // on it until then. Once that is Done, or the owner lets it go, they start.
  const [tube, dial] = [b.act(issue("Fit the tube")), b.act(issue("Fit the dial"))];
  const later = b.act(issue("Tune it", { dependencies: [tube, dial] }));
  const [lateStep, going] = [own(later), own(later)];
  expect(tries(lateStep)).toBe(above(planned.needed(keyOf(b, later))));
  approve(b, later);
  const [at, tubeKey, dialKey] = [later, tube, dial].map((one) => keyOf(b, one)) as [
    string,
    string,
    string,
  ];
  expect(tries(lateStep)).toBe(
    above(
      `${at} waits for ${tubeKey} and ${dialKey}, so nobody starts on it before those are Done.`,
    ),
  );
  expect(says(lateStep)).toBe(stepWords.approved(at, [tubeKey, dialKey]));
  expect(says(lateStep)).toBe(
    `This is a step of ${at}, which waits for ${tubeKey} and ${dialKey}, so leave it until those are Done.`,
  );
  b.move(tube, { stage: "Done" });
  expect(tries(lateStep)).toBe(
    above(`${at} waits for ${dialKey}, so nobody starts on it before that is Done.`),
  );
  // A step that has begun goes on, also when the owner gives the work something to wait for.
  b.move(dial, { stage: "Done" });
  expect([tries(lateStep), says(lateStep)]).toEqual([undefined, undefined]);
  claim(b, going, asCoordinator);
  b.move(dial, { stage: "To do" });
  expect(tries(lateStep)).toBe(
    above(`${at} waits for ${dialKey}, so nobody starts on it before that is Done.`),
  );
  b.act({ type: "review", id: going, note: "Done" }, asCoordinator);
  expect(b.item(going).stage).toBe("Done");
  // The owner may let it go. Where they check less, a step waits for nothing but its own.
  b.move(later, { dependencies: [tube] });
  expect(tries(lateStep)).toBeUndefined();
  b.move(later, { dependencies: [tube, dial] });
  b.act(level("checkpoints"));
  expect([tries(lateStep), says(lateStep)]).toEqual([undefined, undefined]);
  b.act(level("hands-on"));
  // Under a finding it waits for the owner to take that in.
  const { fields } = issue("Drifts") as Extract<WorkInput, { type: "create" }>;
  const found = b.act({ type: "create", suggest: true, fields } as WorkInput, asBuilder);
  // Added before B64, when an agent still could.
  const early = b.early(found, () => own(found));
  expect(tries(early)).toBe(above(words.triage));
  expect(says(early)).toBe(stepWords.triage(keyOf(b, found)));

  // Nothing of this holds at the other levels, under an epic, or under a bug the owner asked for.
  for (const one of ["checkpoints", "delegated"] as const) {
    b.act(level(one));
    expect([tries(nested), says(nested)]).toEqual([undefined, undefined]);
  }
  b.act(level("hands-on"));
  b.act(level("checkpoints", area));
  expect(tries(nested)).toBeUndefined();
  const failed = ready(b, b.act(issue("Solder it")));
  b.deliver(failed);
  expect(tries(own(bugIn(b, failed)))).toBeUndefined();
});

test("a refusal for want of a plan names the work the agent wrote to, else the first of it", () => {
  const b = bench();
  const [audio, docs] = [b.act(epic("Audio")), b.act(epic("Docs"))];
  b.act(level("hands-on", audio));
  // The piece is there before the work it is put under.
  const first = b.act(issue("Write the manual", { parent: docs }));
  const piece = b.act(step("Draw the cover", first));
  const second = b.act(issue("Print it", { parent: docs }));
  b.move(piece, { parent: second });
  for (const one of [piece, second]) b.move(one, { stage: "Doing" });
  const into = (one: string) => refusal(() => b.move(one, { parent: audio }, asBuilder));
  expect(into(second)).toEqual(no(planned.movedIn("PS-5")));
  expect(into(docs)).toEqual(no(planned.movedIn("PS-4")));
});

test("a go-ahead says what ended it only while the work can still be started", () => {
  const b = bench();
  b.act(level("hands-on"));
  const id = b.act(issue("Trim the oscillator"));
  const request = plan(b, id);
  const said = () => planSettled(b.state.p, b.request(request));
  expect(said()).toBeUndefined();
  say(b, id, request);
  expect(said()).toBe("You approved this plan.");
  // Once it is started nobody looks at the go-ahead any more, so a change of the words is no news.
  claim(b, id);
  b.move(id, { title: "Trim both" }, asBuilder);
  expect(said()).toBe("You approved this plan.");
  b.act({ type: "release", id, note: "Later" }, asBuilder);
  b.move(id, { stage: "To do" });
  expect(said()).toBe("You approved this plan, but Builder has changed PS-1 since.");
});

test("the newest answer to a plan counts, whichever agent sent it, and one that waits comes first", () => {
  const b = bench();
  b.act(level("hands-on"));
  const id = b.act(issue("Trim the oscillator"));
  const [low, high] = [b.act(step("Cut it", id)), b.act(step("Sand it", id))];
  const [top, a, z] = [id, low, high].map((one) => keyOf(b, one)) as [string, string, string];
  const all = () => [id, low, high].map((one) => starts(b, one));
  expect(all()).toEqual([top, a, z].map(planned.needed));
  // Two agents: the second waits its turn, on the work itself and under it.
  const first = plan(b, id);
  for (const [one, key] of [
    [id, top],
    [low, a],
  ] as const)
    expect(refusal(() => plan(b, one, asCoordinator))).toEqual({
      reason: "invalid",
      why: planned.waiting(key, top),
    });
  expect(all()).toEqual([planned.waiting(top), planned.waiting(a, top), planned.waiting(z, top)]);
  say(b, id, first, "no");
  expect(all()).toEqual([top, top, top].map(planned.down));
  // Turned down, another agent sends one, and theirs counts for both.
  say(b, id, plan(b, id, asCoordinator));
  expect(all()).toEqual([undefined, undefined, undefined]);
  expect(refusal(() => plan(b, low))).toEqual({
    reason: "invalid",
    why: `The owner already said go ahead for ${top}, which covers ${a}. Claim it, or ask a question with options.`,
  });
  // A no needs a newer yes, whatever becomes of the work.
  b.move(low, { title: "Cut it short" }, asBuilder);
  say(b, low, plan(b, low), "no");
  expect(all()).toEqual([undefined, planned.down(a), undefined]);
  b.move(low, { title: "Cut it shorter" }, asBuilder);
  expect(starts(b, low)).toBe(planned.down(a));
  // One for the work above, sent and approved since, is newer.
  b.move(id, { title: "Trim both oscillators" }, asBuilder);
  const wide = plan(b, id);
  expect(all()).toEqual([planned.waiting(top), planned.waiting(a, top), planned.waiting(z, top)]);
  say(b, id, wide);
  expect(all()).toEqual([undefined, undefined, undefined]);
  // One the owner dismisses says nothing: what they said before stands again.
  b.move(high, { description: "Finely" }, asBuilder);
  const gone = plan(b, high);
  expect(starts(b, high)).toBe(planned.waiting(z));
  b.act({ type: "answer", id: high, request: gone, outcome: "dismissed" });
  expect(starts(b, high)).toBe(planned.uncovered(z, top));
  // One for a part of it waits for its own answer, also when the owner says yes to the whole
  // meanwhile, and starting that part is what would end it.
  b.move(id, { title: "Trim them all" }, asBuilder);
  const small = plan(b, low, asCoordinator);
  const whole = plan(b, id);
  say(b, id, whole);
  expect(all()).toEqual([undefined, planned.waiting(a), undefined]);
  say(b, low, small, "no");
  expect(all()).toEqual([undefined, planned.down(a), undefined]);
  // And one for the whole doesn't speak for a part an agent has changed since: that has its own.
  b.move(id, { description: "Both of them" }, asBuilder);
  const waits = plan(b, id);
  const part = b.act(step("Oil it", id));
  expect(starts(b, part)).toBe(planned.waiting(keyOf(b, part), top));
  b.move(part, { title: "Oil it well" }, asBuilder);
  expect(starts(b, part)).toBe(planned.uncovered(keyOf(b, part), top));
  approve(b, part);
  expect(starts(b, part)).toBeUndefined();
  say(b, id, waits);
  // Held for a question as well, both have to be out of the way.
  b.act({ type: "hold", id, reason: "Not yet" });
  expect(refusal(() => claim(b, id))).toMatchObject({ reason: "held" });
});

test("a plan nobody answered ends once there is nothing left to approve, and a late answer is refused", () => {
  const cases: [string, (b: Bench, id: string) => unknown, string | undefined][] = [
    ["the owner starts it", (b, id) => b.move(id, { stage: "Doing" }), "moved"],
    ["the owner finishes it", (b, id) => b.move(id, { stage: "Done" }), "closed"],
    ["the owner puts it away", (b, id) => b.act({ type: "dismiss", id }), "closed"],
    [
      "an agent rewords it",
      (b, id) => b.move(id, { title: "Cut it" }, asCoordinator),
      "superseded",
    ],
    [
      "an agent moves it",
      (b, id) => b.move(id, { parent: b.act(epic("Audio")) }, asBuilder),
      "superseded",
    ],
    [
      "an agent starts it where they check less now",
      (b, id) => {
        b.act(level("checkpoints"));
        expect(b.request(openOn(b.state.p, id)[0]?.id as string).resolution).toBeUndefined();
        claim(b, id);
        b.act({ type: "release", id, note: "Later" }, asBuilder);
      },
      "moved",
    ],
    [
      "an agent takes away a blocker",
      (b, id) => {
        b.move(id, { dependencies: [b.act(issue("Order the parts"))] });
        b.move(id, { dependencies: [] }, asBuilder);
      },
      "superseded",
    ],
    [
      "the owner takes it away",
      (b, id) => {
        b.move(id, { dependencies: [b.act(issue("Order the parts"))] }, asBuilder);
        b.move(id, { dependencies: [] });
      },
      undefined,
    ],
    ["the owner rewords it", (b, id) => b.move(id, { title: "Cut it" }), undefined],
    ["an agent ranks it", (b, id) => b.move(id, { lane: "Next" }, asBuilder), undefined],
    ["the owner holds it", (b, id) => b.act({ type: "hold", id, reason: "Not yet" }), undefined],
    ["the level goes", (b) => b.act(level(null)), undefined],
  ];
  for (const [name, change, ended] of cases) {
    const b = bench();
    b.act(level("hands-on"));
    const id = b.act(issue("Trim the oscillator"));
    const request = plan(b, id);
    change(b, id);
    const { resolution } = b.request(request);
    if (!ended) {
      expect(resolution, name).toBeUndefined();
      say(b, id, request);
      expect(b.request(request).resolution, name).toMatchObject({ outcome: "answered", choice: 0 });
      continue;
    }
    expect(resolution, name).toMatchObject({ outcome: "ended", why: ended });
    // Too late, and it approves nothing once the work is there to start again.
    for (const said of ["go", "no"] as const)
      expect(refusal(() => say(b, id, request, said)).reason, name).toBe("invalid");
    if (standing(b, id) !== "hands-on by project") b.act(level("hands-on"));
    if (b.item(id).suggestion === "dismissed") b.act({ type: "accept", id });
    b.move(id, { stage: "To do" });
    expect(starts(b, id), name).toMatch(/^The owner approves plans here first\./);
  }
  // A bug the owner closes with the check of the work it was found in.
  const b = bench();
  b.act(level("hands-on"));
  const need = b.need("Stay in tune");
  const id = b.act(issue("Trim the oscillator", {}, { cites: [need] }));
  b.deliver(ready(b, id));
  const bug = bugIn(b, id);
  b.move(bug, { title: "Drifts a lot" }, asBuilder);
  const request = plan(b, bug);
  b.verify([need], [b.deliver(id)], { closes: [bug] });
  expect(b.item(bug).stage).toBe("Done");
  expect(b.request(request).resolution).toMatchObject({ outcome: "ended", why: "closed" });
});

test("a plan is Hub's own question, its answer changes nothing but that, and only the owner gives one", () => {
  const b = bench();
  const area = b.act(epic("Audio"));
  const need = b.need("Stay in tune");
  const id = b.act(issue("Trim the oscillator", { parent: area }, { cites: [need] }));
  const invalid = (why: string) => ({ reason: "invalid", why });
  // Where the owner doesn't ask for one they are not to be sent any.
  const unasked =
    "The owner doesn't ask for plans here. Claim the work, or ask a question with options.";
  for (const one of [undefined, "checkpoints", "delegated"] as const) {
    if (one) b.act(level(one));
    expect(refusal(() => plan(b, id))).toEqual(invalid(unasked));
  }
  b.act(level("hands-on"));
  // By whatever way it comes, nothing in it is the agent's own but what it plans.
  const mine = planAsk("Swap the op-amp", "A TL072 for the 741.");
  const send = (decide: object, more: object = {}) =>
    refusal(() =>
      b.act({ type: "ask", id, kind: "decide", decide, ...more } as WorkInput, asBuilder),
    );
  const answers =
    "Hub writes the answers to a plan. Put the plan in question and why, with plan: true, and leave out options, recommend, default and blocks.";
  const [go, not] = mine.options;
  for (const [decide, more] of [
    [{ ...mine, options: [not, go] }],
    [{ ...mine, options: [{ title: "Yes" }, { title: "Sure" }] }],
    [{ ...mine, options: [{ ...go, for: "Always right" }, not] }],
    [{ ...mine, fallback: "I start on Monday" }],
    [mine, { blocks: true }],
  ] as [object, object?][])
    expect(send(decide, more)).toEqual(invalid(answers));
  const empty =
    "Put the plan itself in why: what you'll change, how, and how the owner can tell that it works.";
  const { why: _plan, ...bare } = mine;
  expect(send(bare)).toEqual(invalid(empty));
  // Nor is it for work that can't start, or that needs none.
  const stands: [object | ((id: string) => unknown), string][] = [
    [
      (one) => b.move(one, { stage: "Doing" }),
      "PS-3 is already started, so it needs no plan. Claim it, or ask a question with options.",
    ],
    [
      (one) => b.move(one, { stage: "Done" }),
      "PS-3 is Done. Move it back to To do before you send a plan for it.",
    ],
    [
      (one) => {
        b.move(one, { stage: "To do" });
        b.act({ type: "dismiss", id: one });
      },
      words.ownersAway,
    ],
    [
      (one) => {
        // One an agent put away before the owner checked everything here.
        b.act({ type: "accept", id: one });
        b.act(level("checkpoints"));
        b.act({ type: "dismiss", id: one }, asCoordinator);
        b.act(level("hands-on"));
      },
      words.restore,
    ],
  ];
  const other = b.act(issue("Tune the filter"));
  for (const [set, why] of stands) {
    (set as (id: string) => unknown)(other);
    expect(refusal(() => plan(b, other))).toEqual(invalid(why));
  }
  const finding = b.act(issue("It hums", {}, { suggest: true }), asBuilder);
  expect(refusal(() => plan(b, finding))).toEqual(invalid(words.triage));
  const failed = b.act(issue("Fit the jack"));
  b.deliver(ready(b, failed));
  const bug = bugIn(b, failed);
  expect(refusal(() => plan(b, bug))).toEqual(
    invalid(`${keyOf(b, bug)} is a bug the owner asked you to fix, so it needs no plan. Claim it.`),
  );
  // From its own step it is about the owner's work above it.
  const task = b.act(step("Measure it", id), asBuilder);
  const request = plan(b, task);
  expect(b.request(request)).toMatchObject({ on: id, raise: { about: task } });
  // No agent answers one, and the owner's no comes with what should be different.
  const answer = (more: object, as = owner) =>
    b.act({ type: "answer", id, request, outcome: "answered", ...more } as WorkInput, as);
  for (const as of [asBuilder, asCoordinator])
    for (const choice of [0, 1])
      expect(refusal(() => answer({ choice, note: "Fine" }, as)).reason).toBe("forbidden");
  for (const note of [undefined, "\u2800"])
    expect(refusal(() => answer({ choice: 1, ...(note ? { note } : {}) }))).toEqual(
      invalid("Say in note what should be different. It is all the agent has to go on."),
    );
  expect(refusal(() => answer({ choice: 0, decision: { id: crypto.randomUUID() } }))).toEqual(
    invalid("A plan's answer writes no document, so leave decision out."),
  );
  for (const more of [{}, { choice: 2 }, { note: "Fine" }])
    expect(refusal(() => answer(more)).reason).toBe("invalid");
  // The answer is one entry, on the work as it was, and touches nothing else.
  const before = { item: b.item(id), needs: b.view(need), revision: b.state.p.revision };
  answer({ choice: 0, note: "Mind the noise, and drop the second criterion" });
  const last = b.state.p.history.at(-1);
  expect(last).toMatchObject({ revision: before.revision + 1, work: { type: "answer" } });
  expect(workspace(b.state.p).documents.size).toBe(0);
  const { revision: _was, ...item } = before.item;
  expect(b.item(id)).toMatchObject(item);
  expect(b.view(need)).toEqual(before.needs);
  expect(starts(b, id)).toBeUndefined();
});

/* What an agent can't put away */

test("a bug that was with the owner comes to them again until they answer, at every level", () => {
  for (const [name, set] of everywhere) {
    const b = bench();
    set(b);
    const failed = b.act(issue("Trim the oscillator"));
    b.move(failed, { stage: "Doing" });
    b.deliver(failed);
    const bug = bugIn(b, failed);
    const report = (more: object = {}) => {
      claim(b, bug);
      const review = { type: "review", id: bug, note: "Ready", release: true, ...more };
      const request = b.act(review as WorkInput, asBuilder);
      const [open] = openOn(b.state.p, bug);
      return { request, waits: open?.kind, stage: b.item(bug).stage };
    };
    const theirs = { waits: "verify", stage: "Review" };
    expect(report({ concerns: ["security"] }), name).toMatchObject(theirs);
    // Sent again without it, whether or not an agent sends it back or moves it in between.
    expect(report(), name).toMatchObject(theirs);
    b.act({ type: "return", id: bug, note: "It hums" }, asCoordinator);
    expect(report(), name).toMatchObject(theirs);
    b.move(bug, { stage: "Doing" }, asCoordinator);
    const { request } = report();
    // Once they have answered, the next fix closes it as before. In a project with a Delegated
    // part they are owed a look at it first, as at all they sent back.
    b.act({ type: "return", id: bug, request, note: "It hums" });
    expect(report().stage, name).toBe(name === "delegated" ? "Review" : "Done");
  }
});

test("no agent puts away or hides work a reported problem reaches the owner by, at any level", () => {
  const said = "reported failed tests";
  const keep = `Send it to review, or ask them with decide.`;
  const concerns = ["failed-tests"];
  for (const [name, set] of everywhere) {
    if (name === "hands-on") continue;
    const b = bench();
    set(b);
    const report = (id: string, more: object = { concerns }, as = asBuilder) =>
      b.act({ type: "review", id, note: "Ready", ...more } as WorkInput, as);
    const id = b.act(issue("Trim the oscillator"));
    const task = b.act(step("Measure it", b.act(step("Set it up", id), asBuilder)), asBuilder);
    claim(b, task);
    report(task);
    const tell = (write: () => unknown) => {
      const before = b.state.p;
      const out = refusal(write);
      expect(b.state.p, name).toBe(before);
      return out;
    };
    const put = (one: string, as = asCoordinator) =>
      tell(() => b.act({ type: "dismiss", id: one }, as));
    const kept = no(`A step under PS-1 ${said}, so only the owner puts it away. ${keep}`);
    for (const as of [asBuilder, asCoordinator]) expect(put(id, as), name).toEqual(kept);
    // Nor the step itself, nor is it moved to where the owner has finished.
    const [done, gone, open] = ["Done", "Gone", "Open"].map((title) => b.act(issue(title))) as [
      string,
      string,
      string,
    ];
    b.move(done, { stage: "Done" });
    b.act({ type: "dismiss", id: gone });
    b.act({ type: "accept", id: gone });
    const stay = no(
      `PS-3 ${said}, and the owner sees that on PS-1. Leave it there. Or once it's settled, claim PS-1 and send the review of PS-3 again without it.`,
    );
    b.move(task, { stage: "To do" }, asBuilder);
    expect(put(task, asBuilder), name).toEqual(stay);
    expect(
      tell(() => b.move(task, { parent: done }, asBuilder)),
      name,
    ).toEqual(stay);
    b.act({ type: "dismiss", id: gone });
    expect(
      tell(() => b.move(task, { parent: gone }, asBuilder)),
      name,
    ).toEqual(stay);
    // Under other open work of the owner's it still reaches them, so that is left alone.
    b.move(task, { parent: open }, asBuilder);
    b.act({ type: "dismiss", id }, asCoordinator);
    expect(b.item(id).suggestion).toBe("dismissed");
    expect(put(open)).toEqual(
      no(`A step under PS-6 ${said}, so only the owner puts it away. ${keep}`),
    );
    // The words hold: asking works, and so does a new review that has nothing to report.
    const ask = { question: "May this go?", options: [], fallback: "It stays" };
    b.act({ type: "ask", id: open, kind: "decide", decide: ask } as WorkInput, asCoordinator);
    claim(b, task);
    report(task, {});
    b.act({ type: "dismiss", id: open }, asCoordinator);
    expect(b.item(open).suggestion).toBe("dismissed");

    // Work's own report, when its check ended before the owner answered.
    const own = b.act(issue("Tune the filter"));
    const back = (as = asBuilder) => b.move(own, { stage: "To do" }, as);
    claim(b, own);
    report(own, { concerns, release: true });
    back();
    const lost = keyOf(b, own);
    expect(put(own), name).toEqual(
      no(`The last review of ${lost} ${said}, so only the owner puts it away. ${keep}`),
    );
    // Once they have answered it they know, and the owner puts away what they like.
    claim(b, own);
    const request = report(own, { concerns, release: true });
    b.act({ type: "return", id: own, request, note: "I know. Leave it" });
    back();
    b.act({ type: "dismiss", id: own }, asCoordinator);
    expect(b.item(own).suggestion, name).toBe("dismissed");
    // A later review with nothing to report says what holds then, as for a step. But a bug that
    // reported one doesn't close with its next fix, at any level: what was with the owner stays
    // with them until they answer.
    const failed = b.act(issue("Solder it"));
    b.deliver(failed);
    const bug = bugIn(b, failed);
    claim(b, bug);
    report(bug, { concerns, release: true });
    b.move(bug, { stage: "Doing" }, asBuilder);
    b.deliver(bug, third);
    const waits = openOn(b.state.p, bug).map((r) => (r.kind === "verify" ? "owner" : r.kind));
    expect([b.item(bug).stage, waits[0]], name).toEqual(["Review", "owner"]);
    const last = b.act(issue("Fit the jack"));
    claim(b, last);
    report(last, { concerns, release: true });
    b.move(last, { stage: "To do" });
    b.act({ type: "dismiss", id: last });
    expect(b.item(last).suggestion, name).toBe("dismissed");
  }
});

test("advice on held work says to wait for the hold", () => {
  const b = bench();
  b.act(level("hands-on"));
  const hold = (id: string) => b.act({ type: "hold", id, reason: "Not yet" });
  const free = (id: string) => b.act({ type: "unhold", id });
  const id = ready(b, b.act(issue("Trim the oscillator")));
  b.deliver(id);
  // A bug that closes with its review can't on hold, and its holder is told so.
  const bug = bugIn(b, id);
  claim(b, bug, third);
  hold(bug);
  const send = (one: string, as: As, more: object = {}) =>
    b.act({ type: "review", id: one, note: "Ready", ...more } as WorkInput, as);
  const byHand = () => refusal(() => b.move(bug, { stage: "Review" }, third));
  const why = "Moved to Review by hand, this would wait for the owner with nothing to check.";
  expect(byHand()).toEqual(
    no(`${why} It is on hold. Once the hold is lifted, send it with review.`),
  );
  expect(refusal(() => send(bug, third)).reason).toBe("held");
  free(bug);
  expect(byHand()).toEqual(no(`${why} Send it with review instead.`));
  // One that goes to a check of its own may be sent there on hold, and is told that.
  b.move(id, { stage: "Done" });
  hold(bug);
  expect(byHand()).toEqual(no(`${why} Send it with review instead.`));
  send(bug, third);
  expect(b.item(bug)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
  // A step's concern under finished work is refused, and its next review only once it's free.
  const done = ready(b, b.act(issue("Tune the filter")));
  const task = b.act(step("Measure it", done), asBuilder);
  claim(b, task);
  b.move(done, { stage: "Done" });
  const concern = { concerns: ["security"] };
  const key = keyOf(b, done);
  expect(refusal(() => send(task, asBuilder, concern)).why).toBe(unseen(key, "is already Done"));
  hold(task);
  expect(refusal(() => send(task, asBuilder, concern)).why).toBe(
    unseen(key, "is already Done").replace(
      ". Then",
      ". This is on hold as well, so once the hold is lifted,",
    ),
  );
  expect(refusal(() => send(task, asBuilder)).reason).toBe("held");
  free(task);
  send(task, asBuilder);
  expect(b.item(task).stage).toBe("Done");
});

/* What later steps use */

test("the history takes only Hub's own shape of a plan, and no level names who checks", () => {
  const id = crypto.randomUUID();
  const verify = { id, kind: "verify", for: null, grant: "c", spot: true };
  expect(raise.safeParse(verify).success).toBe(true);
  expect(raise.safeParse({ ...verify, kind: "review", for: builder }).success).toBe(false);
  const own = { question: "Swap the op-amp?", fallback: "Nobody starts.", plan: true };
  const options = [{ title: "Go ahead" }, { title: "Not like this" }];
  const asked = (more: object) =>
    raise.safeParse({ id, kind: "decide", for: null, grant: "g", decide: { ...own, ...more } })
      .success;
  expect(asked({ options })).toBe(true);
  expect(asked({ options, recommend: 0 })).toBe(false);
  expect(asked({ options: options.slice(1) })).toBe(false);
  // Any agent with full access checks others' work in Delegated, so the owner names none.
  const review = { level: "delegated" };
  const set = { type: "level", ...review };
  const parses = (more: object) => [
    workEvent.safeParse({ ...set, ...more }).success,
    preferences.safeParse({ ...defaults(), review: { ...review, ...more } }).success,
  ];
  expect(parses({})).toEqual([true, true]);
  expect(parses({ reviewer: "Coordinator" })).toEqual([false, false]);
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

test.each([24, 25, 26, 27, 28, 29, 30, 31, 32, 33])(
  "schema 34 backs up schema %i for rollback, and converts nothing",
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
  // The owner's go-ahead for the work comes along too.
  const decide = planAsk("Swap the op-amp", "A TL072 for the 741.");
  const asked = { type: "ask", id: inside, kind: "decide", decide } as WorkInput;
  const request = c.act(asked, asBuilder);
  c.act({ type: "answer", id: inside, request, outcome: "answered", choice: planChoice.go });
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
    // The plan is named as one, with what the owner said to it.
    expect(read("projects.md")).toMatch(
      /request · Plan on PS-\d+ · raised by Builder.* at v\d+ · says "Swap the op-amp" · answered by Owner at v\d+, chose "Go ahead"/,
    );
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

test("an export says how each plan ended, in words of its own", async () => {
  const dir = temp();
  const home = join(dir, "home");
  mkdirSync(home);
  const c = await catalog(join(home, "catalog.sqlite"));
  const ended = [
    ["Started", (id: string) => c.move(id, { stage: "Doing" }), "the work was started"],
    [
      "Finished",
      (id: string) => c.move(id, { stage: "Done" }),
      "the work was finished or put away",
    ],
    [
      "Put away",
      (id: string) => c.act({ type: "dismiss", id }),
      "the work was finished or put away",
    ],
    [
      "Changed",
      (id: string) => c.move(id, { description: "All of it" }, asBuilder),
      "an agent changed the work",
    ],
  ] as const;
  c.act(level("hands-on"));
  for (const [line, change] of ended) {
    const id = c.act(issue("Trim the oscillator"));
    c.act({ type: "ask", id, kind: "decide", decide: planAsk(line, "Like this") }, asBuilder);
    change(id);
  }
  c.store.close();
  try {
    await exportCatalog(home, join(dir, "export"));
    const text = readFileSync(join(dir, "export", "projects.md"), "utf8");
    for (const [line, , words] of ended)
      expect(text).toMatch(
        new RegExp(`Plan on PS-\\d+ · .*says "${line}" · ended by .+ at v\\d+: ${words}\\n`),
      );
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
