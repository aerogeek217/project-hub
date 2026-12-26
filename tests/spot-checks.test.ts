import * as crypto_ from "node:crypto";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { agentName, Sessions, workFailure } from "../apps/desktop/agents";
import { type Project, project } from "../packages/contracts";
import { requestLimits } from "../packages/contracts/requests";
import {
  type ReviewLevel,
  type WorkInput,
  workCommand,
  workEvent,
} from "../packages/contracts/work";
import { closedUnchecked } from "../packages/core/agentsPage";
import { ownerRows } from "../packages/core/attention";
import {
  agentReviews,
  checksOf,
  checkText,
  deliveryOf,
  foundBugs,
  sentBy,
  settledWords,
  spotChecks,
  wentWords,
} from "../packages/core/checks";
import { dispatch } from "../packages/core/clients";
import { queueFor } from "../packages/core/control";
import { imageReferences, picturesGo } from "../packages/core/images";
import { reopenAsks } from "../packages/core/issuesBoard";
import { openOn, requests, spotOn } from "../packages/core/requests";
import { piecesDone } from "../packages/core/wholeCheck";
import { workspace } from "../packages/core/work";
import { callOwner } from "../packages/platform/channel";
import { drawn, openCatalog } from "../packages/sqlite";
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
import { said } from "./fixtures/said";

/*
 * The closes Hub picks for the owner to look at where agents check each other (B63).
 * Synthetic projects, in memory or in temporary catalogs only.
 */

vi.mock("node:crypto", async (load) => {
  const real = await load<typeof import("node:crypto")>();
  return { ...real, randomInt: vi.fn(real.randomInt) };
});
/** What the store draws from now on: 0 picks a close. */
const draws = (n: number) =>
  vi.mocked(crypto_.randomInt as (max: number) => number).mockReturnValue(n);
const real = vi.mocked(crypto_.randomInt).getMockImplementation();
afterEach(() => {
  vi.mocked(crypto_.randomInt).mockReset();
  if (real) vi.mocked(crypto_.randomInt).mockImplementation(real);
});

type Bench = ReturnType<typeof bench>;
const day = 86_400_000;
const third: As = { client: "d/one", agent: "Third" };
const no = (why: string) => ({ reason: "forbidden", why });
const words = {
  note: "Say in note what you checked and how. It may be all the owner sees.",
  spot: "Only the owner answers a spot check.",
  putAway: "Hub picked this work for the owner to look at, so only they put it away.",
};
const level = (level: ReviewLevel | null, capability?: string): WorkInput => ({
  type: "level",
  level,
  ...(capability ? { capability } : {}),
});
const epic = (title: string, more: object = {}) =>
  ({ type: "create", fields: { kind: "Epic", title, ...more } }) as WorkInput;
const step = (title: string, parent: string) =>
  ({ type: "create", fields: { kind: "Subtask", title, parent } }) as WorkInput;
/** A project left to agents, where every close that may be picked is. */
function free() {
  const b = bench();
  b.act(level("delegated"));
  b.state.pick = true;
  return b;
}
const tried = "Played it for an hour; tests pass";
const close = (b: Bench, id: string, as = asCoordinator, more: object = {}) =>
  b.act({ type: "close", id, note: tried, ...more }, as);
/** The owner's work, done by one agent, closed by another and picked. */
function picked(b: Bench, more: object = {}, extra: object = {}) {
  const id = b.act(issue("Trim the oscillator", more, extra));
  b.deliver(id);
  return { id, spot: close(b, id) };
}
const pass = (b: Bench, id: string, request: string, more: object = {}, as = owner) =>
  b.act({ type: "close", id, request, ...more } as WorkInput, as);
function fail(b: Bench, id: string, request: string, title = "Drifts") {
  const bug = crypto.randomUUID();
  b.act({ type: "return", id, request, note: title, bug: { id: bug, title } });
  return bug;
}
const reopen = (b: Bench, id: string, as: As, stage = "Doing") => b.move(id, { stage }, as);
const last = (p: Project) => p.history.at(-1)?.work;
const names = (rows: { item?: { title: string } }[]) => rows.map((r) => r.item?.title);

/* Which closes are picked */

test("one part left to agents puts the draw on the whole project, and every close needs a note", () => {
  type Set = (b: Bench, here: string, there: string) => void;
  /** Where the work is, by who set what: `here` is its area and `there` another. */
  const drawnAt: [string, Set][] = [
    ["the project", (b) => b.act(level("delegated"))],
    [
      "the default",
      (b) => {
        b.state.standard = { level: "delegated" };
      },
    ],
    ["its area", (b, here) => b.act(level("delegated", here))],
    ["another area", (b, _here, there) => b.act(level("delegated", there))],
    [
      "the project, over the area's Checkpoints",
      (b, here) => {
        b.act(level("delegated"));
        b.act(level("checkpoints", here));
      },
    ],
  ];
  const asBefore: [string, Set][] = [
    ["nobody", () => {}],
    ["Checkpoints", (b) => b.act(level("checkpoints"))],
    ["Hands-on elsewhere", (b, _here, there) => b.act(level("hands-on", there))],
    [
      "a project over the default",
      (b) => {
        b.state.standard = { level: "delegated" };
        b.act(level("checkpoints"));
      },
    ],
    [
      "a level taken away again",
      (b, _here, there) => {
        for (const one of ["delegated", null] as const) b.act(level(one, there));
      },
    ],
  ];
  for (const [cases, picks] of [
    [drawnAt, true],
    [asBefore, false],
  ] as const)
    for (const [where, set] of cases) {
      const b = bench();
      const [here, there] = [b.act(epic("Audio")), b.act(epic("Video"))];
      set(b, here, there);
      for (const kind of [issue("Trim", { parent: here }), step("Label", here)])
        for (const pick of [true, false]) {
          b.state.pick = pick;
          const id = b.act(kind);
          b.deliver(id);
          // Everywhere a close needs a note, and only there it may be picked (B155).
          const bare = () => b.act({ type: "close", id }, asCoordinator);
          expect(refusal(bare), where).toEqual({ reason: "invalid", why: words.note });
          const request = close(b, id);
          expect(spotOn(b.state.p, id)?.id, where).toBe(picks && pick ? request : undefined);
          const made = workspace(b.state.p).items.size - 2;
          if (!picks) expect(requests(b.state.p).size, where).toBe(made);
          expect(last(b.state.p), where).toMatchObject({ unchecked: true });
        }
    }
});

test("moving work first gains nothing", () => {
  const b = bench();
  const [docs, video] = [b.act(epic("Docs")), b.act(epic("Video"))];
  b.act(level("delegated", docs));
  const id = b.act(issue("Write the manual", { parent: docs }));
  b.deliver(id);
  b.move(id, { parent: video }, asCoordinator);
  const bare = () => b.act({ type: "close", id }, asCoordinator);
  expect(refusal(bare)).toEqual({ reason: "invalid", why: words.note });
  b.state.pick = true;
  close(b, id);
  expect(spotOn(b.state.p, id)).toBeDefined();
});

test("only an agent's close of the owner's issues and subtasks is picked", () => {
  const b = free();
  // An epic and a milestone, an agent's own task, and what the owner closes.
  const group = b.act(epic("Audio"));
  const release = b.act({
    type: "create",
    fields: { kind: "Milestone", title: "1.0" },
  } as WorkInput);
  for (const id of [group, release]) {
    reopen(b, id, asBuilder);
    b.move(id, { stage: "Done" }, asCoordinator);
  }
  const id = b.act(issue("Trim the oscillator"));
  b.act({ type: "claim", id, worker: builder }, asBuilder);
  const task = b.act(step("Measure it", id), asBuilder);
  b.deliver(task);
  b.act({ type: "review", id, note: "Ready", release: true }, asBuilder);
  const [check] = openOn(b.state.p, id);
  pass(b, id, check?.id ?? "");
  // A bug a failed check found closes by its own review.
  const bug = (() => {
    const other = b.act(issue("Label the pots"));
    return fail(b, other, b.deliver(other));
  })();
  b.deliver(bug);
  const done = [group, release, task, id, bug];
  expect(done.map((one) => b.item(one).stage)).toEqual(done.map(() => "Done"));
  expect([...requests(b.state.p).values()].filter((r) => r.raise.spot)).toEqual([]);
});

test("a refusal and a reply say nothing of the draw", async () => {
  const b = free();
  const id = b.act(issue("Trim the oscillator"));
  const request = b.deliver(id);
  const attempts: [object, As, string?][] = [
    [{}, asBuilder],
    [{ note: "\u200b" }, asCoordinator],
    [{ note: tried, request: crypto.randomUUID() }, asCoordinator],
    // An ID that is taken, which only a request would use: it can't be a way to keep from being picked.
    [{ note: tried }, asCoordinator, id],
    [{ note: tried }, asCoordinator, request],
  ];
  for (const [more, as, reused] of attempts) {
    const tries = [true, false].map((pick) => {
      b.state.pick = pick;
      return refusal(() => b.act({ type: "close", id, ...more } as WorkInput, as, reused));
    });
    expect(tries[0], JSON.stringify(more)).toEqual(tries[1]);
  }
  // Through the desktop's own reply, by a session with full access.
  const c = await catalog();
  const sessions = new Sessions(c.store, async (ctx, _method, input) => {
    try {
      const cmd = workCommand.parse(input);
      return { ok: true, project: c.store.work(cmd, ctx.holder ?? "", agentName(ctx)) };
    } catch (e) {
      return workFailure(e);
    }
  });
  try {
    c.act(level("delegated"));
    const agent = await sessions.open({ type: "session", name: "Coordinator" });
    const reply = async (draw: number) => {
      const work = c.act(issue("Trim the oscillator"));
      c.deliver(work);
      draws(draw);
      const input = {
        projectId: c.id,
        requestId: crypto.randomUUID(),
        expectedRevision: c.get().revision,
        action: { type: "close", id: work, note: tried },
      };
      const said = await callOwner(agent.secret, {
        schemaVersion: 1,
        requestId: crypto.randomUUID(),
        operation: "desktop",
        payload: { method: "work", input },
      });
      expect(!!spotOn(c.get(), work)).toBe(draw === 0);
      return said as { result?: object };
    };
    const [one, two] = [await reply(0), await reply(1)];
    /** Every key in it, however deep: what it says, but for the values that differ from work to work. */
    const keys = (value: unknown): unknown =>
      value && typeof value === "object"
        ? Object.entries(value).map(([key, inside]) => [key, keys(inside)])
        : typeof value;
    expect(keys(one)).toEqual(keys(two));
    expect(JSON.stringify(one)).toContain('"unchecked":true');
    expect(JSON.stringify(one)).not.toMatch(/spot|verify/i);
  } finally {
    sessions.close();
    c.store.close();
  }
});

/* What it is */

test("a spot check shows what the worker sent and what the closer says", () => {
  const b = free();
  const id = b.act(issue("Trim the oscillator"));
  b.act({ type: "claim", id, worker: builder }, asBuilder);
  const verify = { expected: "It holds A4 for an hour" };
  const images = [{ folder: "PS", name: "PS-1-scope.png", digest: "a".repeat(64) }];
  const sent = b.act(
    {
      type: "review",
      id,
      note: "Trimmed by ear",
      release: true,
      candidate: "8c1941c",
      verify,
      images,
    } as WorkInput,
    asBuilder,
  );
  const spot = close(b, id);
  const r = b.request(spot);
  expect(r).toMatchObject({
    kind: "verify",
    for: null,
    on: id,
    note: tried,
    by: { actor: "Agent", agent: "Coordinator" },
    raise: { grant: "g", verify: { ...verify, candidate: "8c1941c" }, images, spot: true },
  });
  expect(last(b.state.p)).toMatchObject({
    type: "close",
    unchecked: true,
    item: { stage: "Done" },
    // The check that was open ended with the close, as before.
    resolve: [{ id: sent, outcome: "ended", why: "closed" }],
  });
  expect(b.item(id).check).toBeUndefined();
  expect(workEvent.safeParse(last(b.state.p)).success).toBe(true);
  const text = () => checkText(b.state.p, b.request(spot));
  const shown = text();
  expect(shown).toMatchObject({
    changed: "Trimmed by ear",
    closed: { by: "Coordinator", note: tried },
  });
  expect(sentBy(b.state.p, r)).toBe("Builder");
  // It stays about the work as it was closed, whatever is sent after it.
  reopen(b, id, asBuilder);
  b.act({ type: "claim", id, worker: { kind: "Agent", name: "Third" } }, third);
  b.act({ type: "review", id, note: "Trimmed by a meter", release: true }, third);
  expect(text()).toEqual(shown);
  expect(deliveryOf(b.state.p, b.request(spot))?.id).toBe(sent);
  // Moved into Review by hand, the work comes with nothing the worker said, only their name.
  const other = b.act(issue("Label the pots"));
  b.deliver(other);
  reopen(b, other, owner, "Doing");
  reopen(b, other, owner, "Review");
  const bare = b.request(close(b, other));
  expect(bare.raise).toEqual({ id: bare.id, kind: "verify", for: null, grant: "c", spot: true });
  expect(sentBy(b.state.p, bare)).toBe("Builder");
  // Where no name was given, the closer isn't taken for whoever did the work.
  const byHand = b.act(issue("Tune the filter"));
  for (const stage of ["Doing", "Review"]) reopen(b, byHand, asBuilder, stage);
  expect(sentBy(b.state.p, b.request(close(b, byHand)))).toBeNull();
});

test("a named reviewer's close can be picked like any other", () => {
  const b = free();
  const id = b.act(
    issue("Trim the oscillator", { reviewer: { kind: "Agent", name: "Coordinator" } }),
  );
  const request = b.deliver(id);
  const spot = close(b, id, asCoordinator, { request });
  expect(b.request(request).resolution).toMatchObject({ outcome: "approved" });
  // The approval didn't pass the work on to the owner: it closed it.
  expect(b.request(request).resolution).not.toHaveProperty("next");
  expect(spotOn(b.state.p, id)?.id).toBe(spot);
});

/* The owner's answer */

test("a Pass leaves the work Done, and a Fail reopens it without taking its files", () => {
  const b = free();
  const files = { resources: ["src/osc"] };
  const one = picked(b, files);
  const bug = b.act(issue("Pops", { parent: one.id }));
  const row = () => closedUnchecked([b.state.p], now.getTime()).find((r) => r.item.id === one.id);
  expect(row()).toMatchObject({ unchecked: "Coordinator", spot: one.spot });
  const follow = { id: crypto.randomUUID(), title: "Trim the filter too" };
  pass(b, one.id, one.spot, { followUps: [follow] });
  expect(b.item(one.id).stage).toBe("Done");
  expect(b.item(follow.id).title).toBe(follow.title);
  expect(b.item(bug).stage).toBe("To do");
  expect(b.request(one.spot).resolution).toMatchObject({
    outcome: "passed",
    by: { actor: "Owner" },
  });
  expect(last(b.state.p)).not.toHaveProperty("unchecked");
  expect(spotOn(b.state.p, one.id)).toBeUndefined();
  // The owner has looked at it since the agent closed it, and that is said before it is reopened.
  expect(row()).toBeUndefined();
  expect(reopenAsks(b.state.p, one.id)).toBe(
    "You reviewed this after Coordinator closed it, and that won't count any more. Open it again?",
  );

  const two = picked(b, files);
  const other = b.act(issue("Tune the oscillator", files));
  b.act({ type: "claim", id: other, worker: { kind: "Agent", name: "Third" } }, third);
  const found = fail(b, two.id, two.spot);
  expect(b.item(two.id)).toMatchObject({ stage: "Doing", lease: null, unreserved: true });
  expect(b.item(found)).toMatchObject({ parent: two.id, found: two.spot });
  expect(b.request(two.spot).resolution).toMatchObject({ outcome: "failed", bug: found });
  // It holds nothing: whoever took the files since goes on with them, and can take them up again.
  b.act({ type: "release", id: other, note: "Later" } as WorkInput, third);
  b.act({ type: "claim", id: other, worker: { kind: "Agent", name: "Third" } }, third);
  expect(b.item(other).lease?.client).toBe(third.client);
  const again = () => b.act({ type: "claim", id: two.id, worker: builder }, asBuilder);
  expect(refusal(again)).toMatchObject({ reason: "reserved" });
  // Without naming it, the owner can't send back or close what is Done, as before.
  const three = picked(b);
  for (const type of ["close", "return"] as const)
    expect(refusal(() => b.act({ type, id: three.id, note: "Hm" }))).toEqual({ reason: "invalid" });
  // Nor answer it on other work, or twice.
  expect(refusal(() => pass(b, two.id, three.spot))).toEqual({ reason: "invalid" });
  expect(refusal(() => pass(b, one.id, one.spot))).toEqual({ reason: "invalid" });
});

test("an ignored spot check blocks nothing and lets its pictures go", () => {
  const b = free();
  const id = b.act(issue("Trim the oscillator"));
  const images = [{ folder: "PS", name: "PS-1-scope.png", digest: "a".repeat(64) }];
  b.act({ type: "claim", id, worker: builder }, asBuilder);
  b.act({ type: "review", id, note: "Ready", release: true, images } as WorkInput, asBuilder);
  const spot = close(b, id);
  const after = b.act(issue("Tune the filter", { dependencies: [id] }));
  const at = now.getTime();
  const list = (ms: number) => spotChecks([b.state.p], ms).map((r) => r.request.id);
  // It is no check: nothing waits, and nobody is asked.
  expect(openOn(b.state.p, id)).toEqual([]);
  expect(checksOf(b.state.p)).toEqual([]);
  expect(agentReviews([b.state.p])).toEqual([]);
  expect(ownerRows([b.state.p], now)).toEqual([]);
  b.act({ type: "claim", id: after, worker: builder }, asBuilder);
  expect(b.item(after).stage).toBe("Doing");
  // It is in a list of its own for two weeks, by the time it is read at. Nothing is written.
  const p = b.state.p;
  expect(spotChecks([p], at)).toMatchObject([
    {
      item: { id },
      key: "PS-1",
      closer: "Coordinator",
      requester: "Builder",
      since: now.toISOString(),
    },
  ]);
  expect(list(at + 14 * day - 1)).toEqual([spot]);
  expect(list(at + 14 * day)).toEqual([]);
  expect(settledWords(b.request(spot))).toBe("worth a look");
  expect(wentWords(p, b.request(spot)).text).toBe(
    "PS-1 left this list after 14 days. You can still review it on its own page.",
  );
  // The pictures stay that long, and then a week as after any answer.
  const gone = () => imageReferences([b.state.p]).map((r) => r.resolvedAt);
  expect(gone()).toEqual([at + 14 * day, at + 14 * day]);
  expect(picturesGo(b.request(spot))).toBe(
    "Hub deletes these 7 days after you answer, or 21 days after the work was closed, unless you keep them.",
  );
  // However late, the owner can still answer.
  pass(b, id, spot);
  expect(gone()).toEqual([at, at]);
  expect(picturesGo(b.request(spot))).toBe(
    "Hub deletes these 7 days after the answer, unless you keep them.",
  );
});

test("the picked closes come oldest first in their list, and before the others agents closed", () => {
  // Each history as if written that many minutes later, one entry a second.
  const later = (p: Project, minutes: number): Project => ({
    ...p,
    id: crypto.randomUUID(),
    history: p.history.map((e, i) => ({
      ...e,
      at: new Date(now.getTime() + minutes * 60_000 + i * 1000).toISOString(),
    })),
  });
  const b = free();
  const { id } = picked(b);
  b.state.pick = false;
  // Closed after it, and not picked.
  const other = b.deliver(b.act(issue("Tune the filter")));
  b.act({ type: "close", id: b.request(other).on, note: "Tried it" }, asCoordinator);
  const [early, late] = [later(b.state.p, 0), later(b.state.p, 60)];
  const at = now.getTime() + 2 * 3_600_000;
  expect(spotChecks([late, early], at).map((r) => r.project.id)).toEqual([early.id, late.id]);
  const rows = closedUnchecked([early, late], at);
  expect(rows.map((r) => [r.project.id, r.item.id === id, !!r.spot])).toEqual([
    [late.id, true, true],
    [early.id, true, true],
    [late.id, false, false],
    [early.id, false, false],
  ]);
});

test("ignored spot checks leave agents room to ask", () => {
  const b = free();
  const id = b.act(issue("Trim the oscillator"));
  // As many as a project may have open requests, put into the history as copies of one, since
  // that many writes take seconds.
  const from = b.state.p.history.length;
  const one = picked(b);
  const entries = JSON.stringify(b.state.p.history.slice(from));
  const { history } = b.state.p;
  const copies = Array.from({ length: requestLimits.open - 1 }, () => {
    let text = entries;
    for (const [name] of entries.matchAll(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g))
      if (text.includes(name)) text = text.replaceAll(name, crypto.randomUUID());
    return JSON.parse(text);
  }).flat();
  const all = [...history, ...copies].map((entry, i) => {
    const { work } = entry;
    const revision = i + 1;
    return {
      ...entry,
      revision,
      work: work?.item ? { ...work, item: { ...work.item, revision } } : work,
    };
  });
  b.state.p = project.parse({ ...b.state.p, revision: all.length, history: all });
  expect(spotOn(b.state.p, one.id)?.id).toBe(one.spot);
  expect(spotChecks([b.state.p], now.getTime())).toHaveLength(requestLimits.open);
  const decide = {
    question: "Which op-amp?",
    options: [{ title: "Old" }, { title: "New" }],
    fallback: "Old",
  };
  b.act({ type: "ask", id, kind: "decide", decide } as WorkInput, asBuilder);
  expect(ownerRows([b.state.p], now)).toHaveLength(1);
});

test("work filed again as an epic or a milestone closes with neither a draw nor a note", () => {
  // SECURITY says so under what can still go wrong, so it hears of it when this changes.
  const b = free();
  const { id } = picked(b);
  reopen(b, id, asBuilder);
  for (const kind of ["Epic", "Milestone"]) {
    const again = b.act({ type: "create", fields: { kind, title: "Trim it" } } as WorkInput, third);
    b.move(again, { stage: "Doing" }, asBuilder);
    b.deliver(again);
    b.act({ type: "close", id: again, note: "Read the change" }, asCoordinator);
    expect(last(b.state.p)).toMatchObject({ type: "close", unchecked: true });
    expect(spotOn(b.state.p, again)).toBeUndefined();
  }
});

/* What agents can do about one */

test("an agent can't settle or shake off a spot check", () => {
  const b = free();
  const { id, spot } = picked(b);
  const before = b.state.p;
  const tries = () =>
    [asBuilder, asCoordinator, third].flatMap((as) =>
      [
        { type: "close", id, request: spot, note: tried },
        { type: "return", id, request: spot, note: "Again" },
        {
          type: "return",
          id,
          request: spot,
          note: "Again",
          bug: { id: crypto.randomUUID(), title: "Pops" },
        },
        { type: "answer", id, request: spot, outcome: "approved" },
        { type: "answer", id, request: spot, outcome: "dismissed" },
      ].map((action) => refusal(() => b.act(action as WorkInput, as))),
    );
  for (const answer of tries()) expect(answer).toEqual(no(words.spot));
  // Not by another name for the same thing either.
  for (const type of ["close", "return"] as const)
    expect(refusal(() => b.act({ type, id, note: tried }, asCoordinator))).toEqual({
      reason: "invalid",
    });
  expect(refusal(() => b.act({ type: "dismiss", id }, asCoordinator))).toEqual({
    reason: "invalid",
  });
  expect(b.state.p).toBe(before);
  // Moving, noting and renaming it change nothing.
  const area = b.act(epic("Audio"));
  b.move(id, { parent: area, title: "Trim it" }, asCoordinator);
  b.act({ type: "comment", id, note: "Fine by me" }, asCoordinator);
  expect(spotOn(b.state.p, id)?.id).toBe(spot);
  // Reopened, it ends without an answer, and says by whom.
  for (const stage of ["Doing", "To do", "Review"]) {
    const one = picked(b);
    reopen(b, one.id, third, stage);
    const r = b.request(one.spot);
    expect(r.resolution).toMatchObject({ outcome: "ended", why: "moved", by: { agent: "Third" } });
    expect(settledWords(r)).toBe("Third reopened it");
    expect(wentWords(b.state.p, r).text).toMatch(/^Third reopened PS-\d+\.$/);
    // Settled or not, an agent is told the same.
    expect(
      refusal(() => b.act({ type: "return", id: one.id, request: one.spot, note: "x" }, third)),
    ).toEqual(no(words.spot));
  }
  // Then no agent puts it away: the owner was to see it.
  const one = picked(b);
  reopen(b, one.id, third, "To do");
  for (const as of [asBuilder, asCoordinator, third])
    expect(refusal(() => b.act({ type: "dismiss", id: one.id }, as))).toEqual(no(words.putAway));
  // It comes to them on the next close, whatever is drawn, also once they have changed the level.
  b.state.pick = false;
  b.act({ type: "dismiss", id: one.id });
  expect(b.item(one.id).suggestion).toBe("dismissed");
});

test("failed work and an unanswered spot check are picked for certain", () => {
  const b = free();
  const undrawn = (id: string) => {
    b.state.pick = false;
    b.deliver(id);
    close(b, id);
    return spotOn(b.state.p, id)?.id;
  };
  // Not drawn, not picked, also after an agent took it back.
  const plain = b.act(issue("Label the pots"));
  expect(undrawn(plain)).toBeUndefined();
  reopen(b, plain, asBuilder);
  expect(undrawn(plain)).toBeUndefined();

  // Unanswered: reopened by an agent, once and again.
  b.state.pick = true;
  const { id } = picked(b);
  for (let round = 0; round < 2; round++) {
    reopen(b, id, asBuilder);
    expect(undrawn(id), `round ${round}`).toBeDefined();
  }
  // The owner passes it, and it is like any other again.
  pass(b, id, spotOn(b.state.p, id)?.id ?? "");
  reopen(b, id, asBuilder);
  expect(undrawn(id)).toBeUndefined();

  // Sent back by the owner: from a spot check, from an ordinary check, and with no check named.
  const ways: ((id: string) => void)[] = [
    // Moved back by hand, or taken over, with a check open or with none.
    ...["Doing", "To do"].map((stage) => (one: string) => {
      b.deliver(one);
      b.move(one, { stage });
    }),
    (one) => {
      b.move(one, { stage: "Review" }, asBuilder);
      b.move(one, { stage: "Doing" });
    },
    (one) => {
      b.deliver(one);
      b.act({ type: "claim", id: one, worker: { kind: "Human", name: "Owner" } });
      b.act({ type: "release", id: one, note: "Not like this" });
    },
    (one) => {
      b.state.pick = true;
      b.deliver(one);
      fail(b, one, close(b, one));
    },
    (one) => fail(b, one, b.deliver(one)),
    (one) => {
      b.deliver(one);
      b.act({ type: "return", id: one, note: "Not yet" });
    },
    // Closed unpicked, and the owner reopens it themselves.
    (one) => {
      b.state.pick = false;
      b.deliver(one);
      close(b, one);
      reopen(b, one, owner);
    },
  ];
  for (const [i, sendBack] of ways.entries()) {
    const one = b.act(issue("Trim the filter"));
    sendBack(one);
    expect(undrawn(one), `way ${i}`).toBeDefined();
    // Another round keeps it owed, until the owner is content.
    reopen(b, one, asBuilder);
    expect(undrawn(one), `way ${i}, again`).toBeDefined();
    reopen(b, one, asBuilder);
    pass(b, one, b.deliver(one));
    reopen(b, one, asBuilder);
    expect(undrawn(one), `way ${i}, passed`).toBeUndefined();
  }
  // Moving it on to Review, or changing it there, sends nothing back.
  const kept = b.act(issue("Label the case"));
  b.move(kept, { stage: "Doing" });
  b.move(kept, { stage: "Review" });
  b.move(kept, { title: "Label the lid" });
  b.state.pick = false;
  b.act({ type: "claim", id: kept, worker: builder }, asBuilder);
  expect(b.item(kept).stage).toBe("Doing");
  b.act({ type: "review", id: kept, note: "Ready", release: true }, asBuilder);
  close(b, kept);
  expect(spotOn(b.state.p, kept)).toBeUndefined();
  // An agent's own return owes the owner nothing.
  const back = b.act(issue("Trim the envelope"));
  b.deliver(back);
  b.act({ type: "return", id: back, note: "Not yet" }, asCoordinator);
  expect(undrawn(back)).toBeUndefined();
  // Reopened by the owner, an agent may put it away, as before: they have seen it.
  reopen(b, back, owner, "To do");
  b.act({ type: "dismiss", id: back }, asCoordinator);
  expect(b.item(back).suggestion).toBe("dismissed");
});

test("nothing is owed once no part of the project is left to agents", () => {
  const b = free();
  const { id } = picked(b);
  reopen(b, id, asBuilder);
  b.act(level(null));
  b.deliver(id);
  b.act({ type: "close", id, note: "Read the change" }, asCoordinator);
  expect(b.item(id).stage).toBe("Done");
  expect(spotOn(b.state.p, id)).toBeUndefined();
});

test("a bug the owner was owed a look at closes itself again once nothing is left to agents", () => {
  for (const lower of [level(null), level("checkpoints")]) {
    const b = free();
    const { id, spot } = picked(b);
    const bug = fail(b, id, spot);
    // The owner reopens the fix, so they are owed a look at it.
    b.deliver(bug);
    reopen(b, bug, owner);
    b.deliver(bug);
    expect(b.item(bug)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
    b.act(lower);
    b.deliver(bug);
    // It was with the owner, and stays with them until they answer, at any level.
    expect(b.item(bug)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
    const request = openOn(b.state.p, bug)[0]?.id;
    b.act({ type: "return", id: bug, request, note: "It hums" } as WorkInput);
    b.deliver(bug);
    // Where no close is picked nothing can be owed, so then it is a bug like any other.
    expect(b.item(bug).stage).toBe("Done");
    expect(spotOn(b.state.p, bug)).toBeUndefined();
  }
});

test("a picked close takes in no answer of the owner's, as any close", () => {
  const queued = [true, false].map((pick) => {
    const b = free();
    b.state.pick = pick;
    const id = b.act(issue("Trim the oscillator"));
    const decide = { question: "Which op-amp?", options: [], fallback: "Old" };
    const request = b.act({ type: "ask", id, kind: "decide", decide } as WorkInput, asCoordinator);
    const decision = { id: crypto.randomUUID() };
    b.act({ type: "answer", id, request, outcome: "answered", note: "The new one", decision });
    b.deliver(id);
    close(b, id);
    expect(!!spotOn(b.state.p, id)).toBe(pick);
    reopen(b, id, owner);
    const rows = queueFor([b.state.p], "Coordinator", "c/lead", undefined, now.getTime(), {
      write: true,
      full: true,
    });
    return rows.map((row) => row.answered?.map((one) => one.note));
  });
  expect(queued).toEqual([[["The new one"]], [["The new one"]]]);
});

/* What else goes on around one */

test("a bug a spot check found closes as any does, and never past an owed look", () => {
  const b = free();
  const { id, spot } = picked(b);
  const bug = fail(b, id, spot);
  b.deliver(bug);
  // By its own review, since the work it was found in comes past the owner again.
  expect(b.item(bug).stage).toBe("Done");
  b.state.pick = false;
  b.deliver(id);
  close(b, id);
  const again = spotOn(b.state.p, id);
  expect(again && foundBugs(b.state.p, again).fixed.map((i) => i.id)).toEqual([bug]);
  // One that had a check of its own, which an agent closed and Hub picked, can't be reopened to
  // close by its review instead.
  const other = picked(b);
  const next = fail(b, id, again?.id ?? "", "Drifts more");
  expect(spotOn(b.state.p, other.id)).toBeUndefined();
  b.act({ type: "claim", id: next, worker: builder }, asBuilder);
  b.act(
    { type: "review", id: next, note: "Ready", release: true, concerns: ["security"] } as WorkInput,
    asBuilder,
  );
  pass(b, next, openOn(b.state.p, next)[0]?.id ?? "");
  reopen(b, next, owner);
  b.deliver(next);
  expect(b.item(next)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
  close(b, next);
  expect(spotOn(b.state.p, next)).toBeDefined();
  reopen(b, next, asBuilder);
  b.deliver(next);
  expect(b.item(next)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
});

test("a spot check neither holds up the check of its requirement nor counts for it", () => {
  const b = free();
  const need = b.need("Stay in tune");
  const two = b.act(issue("Tune the filter", {}, { cites: [need] }));
  const one = picked(b, {}, { cites: [need] });
  const view = () => b.view(need);
  expect(piecesDone(b.state.p, view())).toBe(1);
  const sent = b.deliver(two);
  // The last piece is the owner's to check, spot check or not. That check is of the piece that waits.
  expect(checksOf(b.state.p)).toMatchObject([
    { requests: [{ id: sent }], requirements: [{ record: { id: need } }] },
  ]);
  expect(piecesDone(b.state.p, view())).toBe(2);
  const named = refusal(() => b.verify([need], [sent, one.spot]));
  expect(named.reason).toBe("invalid");
  expect(refusal(() => b.verify([need], [sent, crypto.randomUUID()]))).toEqual(named);
  // Passed as a whole, the spot check is where it was: about one piece, and unanswered.
  b.verify([need], [sent]);
  expect(b.status(need)).toBe("verified");
  expect(spotOn(b.state.p, one.id)?.id).toBe(one.spot);
  // An ordinary check is on work that was never Done, so its Fail leaves Verified as it is.
  const later = b.act(issue("Tune the mixer", {}, { cites: [need] }));
  fail(b, later, b.deliver(later));
  expect(b.status(need)).toBe("verified");
  // Its Fail reopens the work and with it the requirement, and the bug serves it too.
  const reopened = (() => {
    const was = b.state.p;
    reopen(b, one.id, owner);
    const status = b.status(need);
    b.state.p = was;
    return status;
  })();
  const bug = fail(b, one.id, one.spot);
  expect(b.status(need)).toBe(reopened);
  expect(b.status(need)).toBe("inWork");
  expect(b.item(bug).cites).toEqual([need]);
  expect(piecesDone(b.state.p, view())).toBe(1);
});

test("a Pass on a spot check says nothing about its requirement", () => {
  const b = free();
  const need = b.need("Survive a cold start", { for: "technical" });
  const one = picked(b, {}, { cites: [need] });
  const before = b.status(need);
  pass(b, one.id, one.spot);
  expect(b.status(need)).toBe(before);
  expect(b.view(need).checked).toBeUndefined();
  // Linked after it was closed, work counts as done, and its spot check still asks for nothing.
  const other = b.need("Stay in tune");
  const two = picked(b);
  b.cite(two.id, [other]);
  expect(piecesDone(b.state.p, b.view(other))).toBe(1);
  expect(checksOf(b.state.p)).toEqual([]);
  expect(spotOn(b.state.p, two.id)?.id).toBe(two.spot);
});

test("work that moves keeps its spot check, and an agent's task shows none", () => {
  const b = free();
  const [audio, video] = [b.act(epic("Audio")), b.act(epic("Video"))];
  const parent = b.act(issue("Trim the oscillator"));
  // Filed by an agent among the owner's work, and done by another.
  const id = b.act(step("Measure it", audio), third);
  b.deliver(id);
  const spot = close(b, id);
  const list = () => names(spotChecks([b.state.p], now.getTime()));
  b.act(level("hands-on", video));
  b.move(id, { parent: video });
  expect(list()).toEqual(["Measure it"]);
  // The owner hands it to agents as a step of other work, and takes it back.
  b.move(id, { parent });
  expect(list()).toEqual([]);
  b.move(id, { parent: audio });
  expect(list()).toEqual(["Measure it"]);
  pass(b, id, spot);
  expect(list()).toEqual([]);
});

/* In the catalog */

test("the store passes the default and the draw to every agent write", async () => {
  const c = await catalog();
  const drew = () => vi.mocked(crypto_.randomInt).mock.calls;
  const setting = (level?: ReviewLevel) => {
    const { review: _was, ...prefs } = c.store.preferences();
    c.store.configure({ ...prefs, ...(level ? { review: { level } } : {}) }, undefined);
  };
  try {
    draws(0);
    setting("delegated");
    const id = c.act(issue("Trim the oscillator"));
    // The owner's writes draw nothing. An agent's all do, one in five, whatever they are.
    expect(drew()).toEqual([]);
    c.deliver(id);
    expect(drew()).toEqual([[5], [5]]);
    c.act({ type: "close", id, note: tried }, asCoordinator);
    expect(drew()).toHaveLength(3);
    expect(spotOn(c.get(), id)).toBeDefined();
    // Any other number picks nothing.
    for (const n of [1, 2, 3, 4]) {
      draws(n);
      const other = c.act(issue("Label the pots"));
      c.deliver(other);
      c.act({ type: "close", id: other, note: tried }, asCoordinator);
      expect(spotOn(c.get(), other), `draw ${n}`).toBeUndefined();
    }
    // Picked in Delegated only, as the default says at the time.
    draws(0);
    setting();
    const plain = c.act(issue("Tune the filter"));
    c.deliver(plain);
    c.act({ type: "close", id: plain, note: "Read the change" }, asCoordinator);
    expect(spotOn(c.get(), plain)).toBeUndefined();
  } finally {
    c.store.close();
  }
});

test("a retried close keeps its first draw", async () => {
  const c = await catalog();
  try {
    c.act(level("delegated"));
    for (const [first, then] of [
      [0, 1],
      [1, 0],
    ] as const) {
      const id = c.act(issue("Trim the oscillator"));
      c.deliver(id);
      const { revision } = c.get();
      const requestId = crypto.randomUUID();
      const send = () =>
        c.send({ type: "close", id, note: tried }, asCoordinator, requestId, revision);
      draws(first);
      const written = send();
      const count = vi.mocked(crypto_.randomInt).mock.calls.length;
      draws(then);
      for (let again = 0; again < 3; again++) expect(send()).toEqual(written);
      expect(vi.mocked(crypto_.randomInt).mock.calls).toHaveLength(count);
      expect(!!spotOn(c.get(), id)).toBe(first === 0);
      expect(c.get()).toEqual(written);
    }
  } finally {
    c.store.close();
  }
});

test("about one write in five is drawn, by chance alone", () => {
  let hits = 0;
  for (let n = 0; n < 10_000; n++) if (drawn()) hits++;
  // 2,000 give or take 40: bounds ten times that wide don't fail by chance.
  expect(hits).toBeGreaterThan(1600);
  expect(hits).toBeLessThan(2400);
});

test("agents read a spot check after what is open, by name", async () => {
  const c = await catalog();
  const grant: Parameters<typeof dispatch>[1] = {
    client: "g/build",
    projectId: c.id,
    write: true,
    name: "Builder",
  };
  const send = (operation: string, payload: object = {}) =>
    dispatch(c.store, grant, {
      schemaVersion: 1,
      requestId: crypto.randomUUID(),
      operation,
      payload,
    }) as { open?: number; requests?: Record<string, unknown>[]; unchecked?: object } & object;
  try {
    c.act(level("delegated"));
    draws(0);
    const make = (title: string) => {
      const id = c.act(issue(title));
      return { id, sent: c.deliver(id) };
    };
    const early = make("Trim the oscillator");
    const spot = c.act({ type: "close", id: early.id, note: tried }, asCoordinator);
    const waiting = make("Tune the filter");
    const settled = make("Label the pots");
    c.act({ type: "close", id: settled.id, request: settled.sent });
    const listed = () => {
      const { open, requests: rows } = send("requests");
      return { open, rows: rows?.map((r) => [r.id, r.status, r.spotCheck ?? false]) };
    };
    expect(listed()).toEqual({
      open: 1,
      rows: [
        [waiting.sent, "open", false],
        [settled.sent, "passed", false],
        [early.sent, "ended", false],
        [spot, "open", true],
      ],
    });
    const inspect = () => send("inspect", { id: early.id }) as Record<string, unknown>;
    expect(inspect()).toMatchObject({
      unchecked: { by: "Coordinator (agent, lead)" },
      requests: [{ id: early.sent }, { id: spot, spotCheck: true }],
    });
    // It never waits as a check does: the work is done, and so is what comes before other work.
    const text = JSON.stringify(send("queue"));
    expect(text).not.toContain(early.id);
    // Once the owner has passed it, nobody says that it wasn't checked.
    c.act({ type: "close", id: early.id, request: spot });
    expect(inspect()).not.toHaveProperty("unchecked");
    expect(listed()).toMatchObject({
      open: 1,
      rows: [[waiting.sent], [spot, "passed"], [], []].map((r) =>
        r.length ? expect.arrayContaining(r) : expect.anything(),
      ),
    });
  } finally {
    c.store.close();
  }
});

test("a backup, a restore and an export keep every spot check", async () => {
  const dir = temp();
  const home = join(dir, "home");
  mkdirSync(home);
  const path = join(home, "catalog.sqlite");
  const c = await catalog(path);
  c.act(level("delegated"));
  draws(0);
  const make = (title: string) => {
    const id = c.act(issue(title));
    c.deliver(id);
    return { id, spot: c.act({ type: "close", id, note: tried }, asCoordinator) };
  };
  const [waits, passed, reopened] = [make("Trim"), make("Tune"), make("Label")];
  c.act({ type: "close", id: passed.id, request: passed.spot });
  c.move(reopened.id, { stage: "Doing" }, asBuilder);
  const original = c.get();
  c.store.close();
  try {
    const restored = join(dir, "restored");
    restoreBackup(await saveBackup(path), restored);
    const again = await openCatalog(join(restored, "catalog.sqlite"));
    try {
      const p = again.get(c.id) as Project;
      expect(p).toEqual(original);
      // Read anew it is the same one, and what is owed is still owed.
      const copy = { ...p, id: crypto.randomUUID() };
      expect(spotOn(copy, waits.id)?.id).toBe(waits.spot);
      draws(1);
      const write = (action: WorkInput, as: As) => {
        const requestId = crypto.randomUUID();
        const expectedRevision = again.get(c.id)?.revision ?? 0;
        again.work({ projectId: c.id, requestId, expectedRevision, action }, as.client, as.agent);
        return requestId;
      };
      write({ type: "claim", id: reopened.id, worker: builder }, asBuilder);
      write({ type: "review", id: reopened.id, note: "Ready", release: true }, asBuilder);
      const next = write({ type: "close", id: reopened.id, note: tried }, asCoordinator);
      expect(spotOn(again.get(c.id) as Project, reopened.id)?.id).toBe(next);
    } finally {
      again.close();
    }
    await exportCatalog(home, join(dir, "export"));
    const lines = readFileSync(join(dir, "export", "projects.md"), "utf8")
      .split("\n")
      .filter((line) => line.includes("Worth a look"));
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("not answered, waits on nobody");
    expect(lines[1]).toContain("passed");
    expect(lines[2]).toContain("the work was reopened");
    for (const line of lines) expect(line).not.toMatch(/left review| · open/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the history says what happened to a spot check in the owner's words", () => {
  const b = free();
  const { id, spot } = picked(b);
  expect(said(b.state.p)).toBe("Coordinator closed this without your review");
  pass(b, id, spot);
  expect(settledWords(b.request(spot))).toBe("you approved it");
  expect(wentWords(b.state.p, b.request(spot)).text).toBe("PS-1 was already reviewed.");
});
