import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import type { Item, WorkInput } from "../packages/contracts/work";
import { Conflict } from "../packages/core";
import { workSaid } from "../packages/core/activity";
import { alertsOf } from "../packages/core/alerts";
import { checksOf } from "../packages/core/checks";
import { feedEvents } from "../packages/core/feed";
import { issueRows } from "../packages/core/issuesPage";
import { itemKeys } from "../packages/core/keys";
import { nextWork, plannedWork, rankBy } from "../packages/core/next";
import { marks, planAsk } from "../packages/core/plans";
import { openOn, requests, spotOn } from "../packages/core/requests";
import { type RequirementView, requirements } from "../packages/core/requirements";
import { agentReturns } from "../packages/core/returns";
import { roundOf, stepsDone } from "../packages/core/rounds";
import { trails } from "../packages/core/trail";
import { type Answer, answerAt, endedBy, lastAnswerOn, undoable } from "../packages/core/undo";
import { undoSays } from "../packages/core/undoNews";
import { nextUpOrder, returned, WorkError, workspace } from "../packages/core/work";
import { type As, asBuilder, asCoordinator, bench, issue, texts } from "./fixtures/requirements";

/*
 * Random projects in which the owner gives one answer and takes it back (B166), the same ones every
 * time. Taken back at once, everything is as it was, but for what the answer made, which is put
 * away. After an agent has built on it, it stays. Synthetic, and in memory only.
 */

type Bench = ReturnType<typeof bench>;
/** The same numbers for the same seed. */
function dice(seed: number) {
  let at = seed;
  const next = () => {
    at = (at * 48271) % 2147483647;
    return at / 2147483647;
  };
  for (let i = 0; i < 5; i++) next();
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)] as T;
  return { chance: (of: number) => next() < of, upTo: (n: number) => Math.floor(next() * n), pick };
}
const rank = rankBy([{ id: "High" }, { id: "Normal" }, { id: "Low" }]);
const priority = (p: string) => rank(p);

/** What everyone reads of a project, but for what an answer made and put away. */
function reading(p: Project, made: ReadonlySet<string>, now: number, until: number) {
  const { items, documents } = workspace(p);
  const known = [...items.keys()].filter((id) => !made.has(id));
  const only = <T>(all: ReadonlyMap<string, T>) =>
    Object.fromEntries([...all].filter(([id]) => !made.has(id)));
  /** A bug that a check filed is put away, and still among the work the requirement names. */
  const counted = (view: RequirementView) => ({
    ...view,
    others: view.others.filter((one) => !made.has(one)),
  });
  const row = (id: string) => {
    const { project: _p, ...rest } = issueRows(p).get(id) ?? { project: undefined };
    return rest;
  };
  return {
    items: only(items),
    documents: only(documents),
    requests: Object.fromEntries(requests(p)),
    requirements: Object.fromEntries(
      Object.entries(only(requirements(p))).map(([id, one]) => [id, counted(one)]),
    ),
    trails: only(trails(p)),
    order: nextUpOrder(p),
    next: nextWork(p, priority, now),
    backlog: plannedWork(p, priority, now).map(({ id }) => id),
    checks: checksOf(p).map((one) => ({ ...one, requirements: one.requirements.map(counted) })),
    alerts: alertsOf(p, new Date(now), undefined),
    returned: only(returned(p)),
    keys: only(itemKeys(p)),
    returns: known.map((id) => agentReturns(p, id)),
    rounds: known.map((id) => roundOf(p, id)),
    plans: Object.values(marks(p)).map((one) => only(one as ReadonlyMap<string, unknown>)),
    rows: Object.fromEntries(known.map((id) => [id, row(id)])),
    day: p.revisitDate,
    feed: feedEvents(p).filter(({ event }) => event <= until),
  };
}

const agent = (as: As) => ({ kind: "Agent" as const, name: as.agent ?? "" });
const minute = 60_000;

/** A project after a random while, and what can happen in it next. */
function world(seed: number) {
  const { chance, upTo, pick } = dice(seed);
  const b = bench();
  b.state.coordinator = true;
  b.state.standard = { level: pick(["checkpoints", "hands-on", "delegated"] as const) };
  const step = () => {
    b.state.now = new Date(b.state.now.getTime() + minute * (1 + upTo(9)));
  };
  const all = () => [...workspace(b.state.p).items.values()];
  const work = () => all().filter(({ kind }) => kind === "Issue" || kind === "Subtask");
  /** What happens next is about these more often than not. */
  const near = new Set<string>();
  const some = (is: (i: Item) => boolean) => {
    const close = chance(0.7) ? work().filter((i) => is(i) && near.has(i.id)) : [];
    const those = close.length ? close : work().filter(is);
    return pick(those.length ? those : work())?.id ?? "";
  };
  const epics = () => all().filter(({ kind }) => kind === "Epic");
  const needs = () => [...requirements(b.state.p).values()];
  /** Tries something, and says whether the rules let it. */
  const attempt = (run: () => unknown) => {
    const was = b.state.p;
    step();
    try {
      run();
      return b.state.p !== was;
    } catch (e) {
      if (!(e instanceof WorkError || e instanceof Conflict || e instanceof Error)) throw e;
      if (!(e instanceof WorkError || e instanceof Conflict || e.name === "ZodError")) throw e;
      b.state.p = was;
      return false;
    }
  };
  let turn = 0;
  const pieces = () => ({
    ...(chance(0.4) && epics().length ? { parent: pick(epics()).id } : {}),
    ...(chance(0.3) && work().length ? { dependencies: [pick(work()).id] } : {}),
    ...(chance(0.3) ? { resources: [pick(["src/a", "src/a/b", "src/c"])] } : {}),
    priority: pick(["High", "Normal", "Low"]),
  });
  /** Something an agent does. */
  const agents = (as = pick([asBuilder, asBuilder, asCoordinator])): [string, () => unknown] => {
    turn++;
    const doing = some((i) => i.stage === "Doing");
    return pick<[string, () => unknown]>([
      [
        "claim",
        () => b.act({ type: "claim", id: some((i) => i.stage === "To do"), worker: agent(as) }, as),
      ],
      ["claim again", () => b.act({ type: "claim", id: doing, worker: agent(as) }, as)],
      ["progress", () => b.act({ type: "progress", id: doing, note: `Step ${turn}` }, as)],
      [
        "review",
        () => b.act({ type: "review", id: doing, note: `Done ${turn}`, release: chance(0.5) }, as),
      ],
      [
        "deliver",
        () =>
          b.deliver(
            some((i) => i.stage === "To do"),
            as,
          ),
      ],
      ["release", () => b.act({ type: "release", id: doing }, as)],
      ["comment", () => b.act({ type: "comment", id: some(() => true), note: "Hm" }, as)],
      [
        "ask",
        () =>
          b.act(
            {
              ...{ type: "ask", id: some((i) => i.stage !== "Done"), kind: "decide" },
              ...(chance(0.4) ? { blocks: true } : {}),
              decide: {
                question: `Which ${turn}?`,
                options: [{ title: "A" }, { title: "B" }],
                fallback: "A",
              },
            } as WorkInput,
            as,
          ),
      ],
      [
        "plan",
        () =>
          b.act(
            {
              ...{ type: "ask", id: some((i) => i.stage === "To do"), kind: "decide" },
              decide: { ...planAsk(`Plan ${turn}`, "Like this"), plan: true },
            } as WorkInput,
            as,
          ),
      ],
      [
        "suggest",
        () =>
          b.act(issue(`Idea ${turn}`, {}, { suggest: true, origin: pick(["report", "idea"]) }), as),
      ],
      ["file", () => b.act(issue(`Issue ${turn}`, pieces()), as)],
      [
        "step",
        () =>
          b.act(
            {
              type: "create",
              fields: { kind: "Subtask", title: `Step ${turn}`, parent: doing },
            } as WorkInput,
            as,
          ),
      ],
      [
        "triage",
        () =>
          b.act(
            {
              ...{ type: "triage", id: some((i) => i.suggestion === "open"), note: "I think so" },
              outcome: pick(["accept", "park", "drop"]),
            } as WorkInput,
            as,
          ),
      ],
      [
        "close",
        () => b.act({ type: "close", id: some((i) => i.stage === "Review"), note: "Fine" }, as),
      ],
      [
        "return",
        () => b.act({ type: "return", id: some((i) => i.stage === "Review"), note: "No" }, as),
      ],
      [
        "propose",
        () => b.propose({ title: `Need ${turn}`, criteria: texts("Works") }, undefined, as),
      ],
      [
        "propose a change",
        () => b.propose({ title: `Better ${turn}` }, pick(needs())?.record.id ?? "", as),
      ],
      [
        "link",
        () =>
          b.cite(
            some(() => true),
            [pick(needs())?.record.id ?? ""],
            as,
          ),
      ],
    ]);
  };
  /** Something the owner does that is no answer. */
  const owners = (): [string, () => unknown] => {
    turn++;
    const id = some(() => true);
    return pick<[string, () => unknown]>([
      ["add", () => b.act(issue(`Work ${turn}`, pieces()))],
      ["epic", () => b.act(issue(`Epic ${turn}`, { kind: "Epic" }))],
      ["need", () => b.need(`Promise ${turn}`, { criteria: texts("One", "Two") })],
      ["link", () => b.cite(id, [pick(needs())?.record.id ?? ""])],
      ["hold", () => b.act({ type: "hold", id, reason: "Wait" })],
      ["unhold", () => b.act({ type: "unhold", id })],
      ["mark", () => b.act({ type: "ownerCheck", id, on: chance(0.7) })],
      ["rename", () => b.move(id, { title: `Name ${turn}` })],
      ["move", () => b.move(id, { parent: epics().length ? pick(epics()).id : null })],
      [
        "order",
        () => {
          const ids = plannedWork(b.state.p, priority, b.state.now.getTime()).map((i) => i.id);
          return b.act({ type: "order", ids: ids.sort(() => (chance(0.5) ? 1 : -1)).slice(0, 5) });
        },
      ],
      ["idea", () => b.act(issue(`Later ${turn}`, {}, { suggest: "park", origin: "idea" }))],
    ]);
  };
  /** An answer of the owner's. */
  const answers = (): [string, () => unknown] => {
    turn++;
    const { p } = b.state;
    const open = work().flatMap((i) => [...openOn(p, i), spotOn(p, i.id) ?? []].flat());
    const asked = (is: (r: (typeof open)[number]) => boolean) => pick(open.filter(is));
    const question = asked((r) => r.kind === "decide");
    const check = asked((r) => r.kind !== "decide");
    const entry = some((i) => i.suggestion === "open" || i.suggestion === "parked");
    const proposed = pick(needs().filter((v) => v.proposal))?.record.id ?? "";
    const plan = !!question?.raise.decide?.plan;
    return pick<[string, () => unknown]>([
      [
        plan ? "plan" : "answer",
        () =>
          question &&
          b.act({
            ...{ type: "answer", id: question.on, request: question.id, outcome: "answered" },
            choice: upTo(2),
            ...(plan ? {} : { decision: { id: crypto.randomUUID() } }),
            note: "Like this",
          } as WorkInput),
      ],
      [
        "dismiss the question",
        () =>
          question &&
          b.act({ type: "answer", id: question.on, request: question.id, outcome: "dismissed" }),
      ],
      [
        "pass",
        () =>
          check &&
          b.act({
            ...{ type: "close", id: check.on, request: check.id },
            ...(chance(0.4) ? { followUps: [{ id: crypto.randomUUID(), title: "More" }] } : {}),
          } as WorkInput),
      ],
      [
        "fail",
        () =>
          check &&
          b.act({
            ...{ type: "return", id: check.on, request: check.id, note: "It hums" },
            ...(chance(0.5) ? { bug: { id: crypto.randomUUID(), title: "Hum" } } : {}),
          } as WorkInput),
      ],
      [
        "approve",
        () =>
          check && b.act({ type: "answer", id: check.on, request: check.id, outcome: "approved" }),
      ],
      ["close", () => b.act({ type: "close", id: some((i) => i.stage === "Review") })],
      [
        "send back",
        () => b.act({ type: "return", id: some((i) => i.stage === "Review"), note: "No" }),
      ],
      [
        "add to the plan",
        () =>
          b.act({
            ...{ type: "triage", id: entry, outcome: "accept" },
            ...(chance(0.3) ? { kind: pick(["Epic", "Issue"]) } : {}),
          } as WorkInput),
      ],
      ["bring back", () => b.act({ type: "accept", id: entry })],
      [
        "merge",
        () => b.act({ type: "triage", id: entry, outcome: "merge", into: some(() => true) }),
      ],
      ["keep for later", () => b.act({ type: "triage", id: entry, outcome: "park" })],
      [
        "won't do",
        () =>
          b.act({
            type: chance(0.5) ? "dismiss" : "triage",
            id: entry,
            outcome: "drop",
          } as WorkInput),
      ],
      [
        "put back",
        () => b.act({ type: "triage", id: some((i) => !!i.suggestion), outcome: "back" }),
      ],
      ["drop planned", () => b.act({ type: "dismiss", id: some((i) => i.stage === "To do") })],
      [
        "make a requirement",
        () =>
          b.act({
            ...{ type: "requirement", from: { type: "item", id: entry } },
            fields: { title: `From ${turn}` },
          } as WorkInput),
      ],
      ["approve a requirement", () => b.settle(proposed, "accept")],
      ["drop a requirement", () => b.settle(proposed, "drop")],
      ["keep the text", () => b.settle(proposed, "keep")],
      [
        "defer",
        () => b.set(pick(needs())?.record.id ?? "", pick(["deferred", "dropped", "accepted"])),
      ],
      [
        "check it whole",
        () => {
          const whole = pick(checksOf(p).filter((one) => one.requirements.length));
          if (!whole) return;
          const met = chance(0.6);
          const [first] = whole.requests;
          b.verify(
            whole.requirements.map(({ record }, i) =>
              met || i
                ? record.id
                : { id: record.id, met: false, unmet: record.criteria.slice(0, 1).map((c) => c.n) },
            ),
            whole.requests.map((r) => r.id),
            met
              ? chance(0.4)
                ? { followUps: [{ id: crypto.randomUUID(), title: "And this" }] }
                : {}
              : {
                  note: "No",
                  ...(first ? { back: [first.id] } : {}),
                  ...(chance(0.5) ? { bug: { id: crypto.randomUUID(), title: "Bug" } } : {}),
                },
          );
        },
      ],
      ["remind me later", () => b.act({ type: "snooze", date: "2027-01-05" })],
      [
        "close the epic",
        () => {
          const epic = pick(epics());
          if (epic) b.move(epic.id, { stage: "Done" });
        },
      ],
    ]);
  };
  const log: string[] = [];
  const go = ([name, run]: [string, () => unknown]) => {
    const did = attempt(run);
    if (did) log.push(name);
    return did && name;
  };
  for (let i = 0; i < 5; i++) go(["add", () => b.act(issue(`Work ${i}`, pieces()))]);
  go(["epic", () => b.act(issue("Epic", { kind: "Epic" }))]);
  go(["need", () => b.need("Promise", { criteria: texts("One") })]);
  for (let i = 0; i < 25 + upTo(30); i++)
    go(chance(0.65) ? agents() : chance(0.5) ? owners() : answers());
  // Work for a requirement of its own that waits for a check, so that some are checked whole.
  if (chance(0.3)) {
    const { id: free } = pick(work().filter((i) => i.stage === "To do" && !i.suggestion)) ?? {};
    const promise = `Whole ${turn}`;
    go(["need", () => b.need(promise, { criteria: texts("Works", "Lasts") })]);
    const need = needs().find(({ record }) => record.title === promise)?.record.id ?? "";
    go(["link", () => b.cite(free ?? "", [need])]);
    go(["deliver", () => b.deliver(free ?? "", asBuilder)]);
  }
  // And some that waits for whatever is to be checked, or that changes the same files.
  for (const { id, resources } of work()
    .filter((i) => i.stage === "Review")
    .slice(0, 3))
    go([
      "wait",
      () =>
        b.act(
          issue(
            `After ${turn++}`,
            chance(0.7) ? { dependencies: [id] } : { resources: resources ?? [] },
          ),
        ),
    ]);
  /** Something that can only begin now that the answer was given, or that has to do with it. */
  const next = (about: ReadonlySet<string>): [string, () => unknown] => {
    const open = work().filter((i) => i.stage === "To do" && !i.suggestion);
    const files = work().flatMap((i) => (about.has(i.id) ? (i.resources ?? []) : []));
    const after = open.filter(
      (i) =>
        i.dependencies.some((id) => about.has(id)) ||
        files.some((one) => i.resources?.includes(one)),
    );
    const id = pick(after.length ? after : open)?.id ?? "";
    return ["go on", () => b.act({ type: "claim", id, worker: agent(asBuilder) }, asBuilder)];
  };
  return { next, b, chance, pick, log, near, go, agents, owners, answers, step };
}
const undo = (b: Bench, event: number) => b.act({ type: "undo", event } as WorkInput);
/** Gives a random answer, and says which entries it wrote. */
function answered({ b, go, answers }: ReturnType<typeof world>) {
  for (let i = 0; i < 60; i++) {
    const was = b.state.p;
    const name = go(answers());
    if (name) return { was, name, answer: answerAt(b.state.p, b.state.p.revision) as Answer };
  }
  return undefined;
}
const seeds = Array.from({ length: 320 }, (_, i) => i * 7919 + 13);

test("taken back at once, everything is as it was before the answer (B166)", () => {
  const seen = new Map<string, number>();
  let again = 0;
  for (const seed of seeds) {
    const w = world(seed);
    const { b } = w;
    const given = answered(w);
    if (!given) continue;
    const { was, name, answer } = given;
    seen.set(name, (seen.get(name) ?? 0) + 1);
    const now = b.state.now.getTime();
    expect(undoable(b.state.p, answer.event), `${seed} ${name}`).toHaveProperty("answer");
    const first = b.state.p;
    undo(b, was.revision + 1);
    const what = `${seed} ${name} after ${w.log.join(", ")}`;
    const read = (at: Project) => reading(at, answer.made, now, was.revision);
    expect(read(b.state.p), what).toEqual(read(was));
    for (const id of answer.made) {
      const item = workspace(b.state.p).items.get(id);
      if (item) expect(item.suggestion, what).toBe("dismissed");
      else if (requirements(b.state.p).has(id)) expect(b.status(id), what).toBe("dropped");
    }
    // Nothing is deleted, and it can't be taken back twice.
    expect(b.state.p.history.slice(0, answer.event)).toHaveLength(answer.event);
    expect(undoable(b.state.p, answer.event), what).toEqual({
      why: "You've taken that back already.",
    });
    for (const id of answer.items.keys())
      expect(lastAnswerOn(b.state.p, id)?.answer.event, what).not.toBe(answer.event);
    // The feed and the page of the project name it, each in a sentence.
    const { p } = b.state;
    const last = p.history.at(-1) as Project["history"][number];
    expect(undoSays(p, last), what).toMatch(/^The owner took back that they .+, so .+\.$/);
    expect(workSaid(last, workspace(p).items, p), what).toMatch(/^You took back that you /);
    // The same answer can be given again, and counts once.
    const { action } = b.state.sent.at(-2) ?? {};
    if (!action || answer.made.size) continue;
    const counted = (at: Project) =>
      [...workspace(at).items.keys()].map((id) => [agentReturns(at, id), stepsDone(at, id).length]);
    b.act(action);
    expect(unnumbered(b.state.p, answer.made), what).toEqual(unnumbered(first, answer.made));
    expect(counted(b.state.p), what).toEqual(counted(first));
    again++;
  }
  expect([...seen.keys()].sort()).toEqual([
    ...["add to the plan", "answer", "approve", "approve a requirement", "bring back"],
    ...["check it whole", "close", "close the epic", "defer", "dismiss the question"],
    ...["drop a requirement", "drop planned", "fail", "keep for later", "keep the text"],
    ...["make a requirement", "merge", "pass", "plan", "put back", "remind me later"],
    ...["send back", "won't do"],
  ]);
  expect(again).toBeGreaterThan(100);
}, 60_000);

/** The items as they are, whatever number their last entries have. */
const unnumbered = (p: Project, made: ReadonlySet<string>) =>
  Object.fromEntries(
    [...workspace(p).items]
      .filter(([id]) => !made.has(id))
      .map(([id, { revision: _r, check: _c, ...item }]) => [id, item]),
  );

test("what others did since either has no part in it, or ends it (B166)", () => {
  const ends = new Map<string, number>();
  let [undone, refused] = [0, 0];
  for (const seed of seeds) {
    const w = world(seed);
    const { b, go, next, agents, owners, chance, near } = w;
    const given = answered(w);
    if (!given) continue;
    const { was, name, answer } = given;
    const from = b.state.p.revision;
    const sent = b.state.sent.length;
    for (const id of [...answer.items.keys(), ...answer.made]) near.add(id);
    if (chance(0.5)) go(next(near));
    else for (let i = 0; i < 1 + (seed % 4); i++) go(chance(0.8) ? agents() : owners());
    const { p } = b.state;
    const what = `${seed} ${name} after ${w.log.join(", ")}`;
    const later = p.history.slice(from);
    const ended = endedBy(p, answer);
    const touched = (e: Project["history"][number]) =>
      !!e.work &&
      "item" in e.work &&
      (answer.items.has(e.work.item.id) || answer.made.has(e.work.item.id));
    if (later.some(touched)) expect(ended, what).toBeDefined();
    if (ended) {
      refused++;
      const said = ended.text.replace(/"[^"]*"|PS-R?\d+/g, "PS-1");
      ends.set(said, (ends.get(said) ?? 0) + 1);
      expect(ended.text, what).toMatch(/^(Builder|Coordinator) has .+\.$|^You've .+\.$/);
      const writes = b.state.p;
      expect(() => undo(b, answer.event), what).toThrow(WorkError);
      expect(b.state.p).toBe(writes);
      continue;
    }
    undone++;
    undo(b, answer.event);
    // The same writes without the answer go through as well, and come to the same.
    const other = bench();
    Object.assign(other.state, { ...b.state, p: was, sent: [] });
    for (const { action, as, requestId, now } of b.state.sent.slice(sent, -1)) {
      other.state.now = now;
      // An order that names what the answer made has nothing to say of it here.
      if (action.type === "order") action.ids = action.ids.filter((id) => !answer.made.has(id));
      expect(() => other.act(action, as, requestId), `${what}: ${action.type}`).not.toThrow();
    }
    expect(unnumbered(b.state.p, answer.made), what).toEqual(
      unnumbered(other.state.p, answer.made),
    );
  }
  expect([...ends.keys()]).toEqual(
    expect.arrayContaining([
      "Builder has already started on PS-1.",
      "Builder has already started on PS-1, which was waiting for PS-1.",
      "Builder has written about PS-1 since.",
      "You've changed PS-1 since.",
      "You've changed PS-1 since, which had the same answer.",
    ]),
  );
  expect({ undone: undone > 30, refused: refused > 30 }).toEqual({ undone: true, refused: true });
}, 60_000);
