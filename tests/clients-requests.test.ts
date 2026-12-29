import { expect, test } from "vitest";
import { agentName, Sessions, workFailure } from "../apps/desktop/agents";
import { release } from "../packages/contracts/clients";
import { type WorkInput, workCommand } from "../packages/contracts/work";
import { dispatch, refusalWords } from "../packages/core/clients";
import { queueFor } from "../packages/core/control";
import { closedSays } from "../packages/core/coordinators";
import { requests } from "../packages/core/requests";
import { workspace } from "../packages/core/work";
import { callOwner } from "../packages/platform/channel";
import { openCatalog } from "../packages/sqlite";

/* Synthetic projects in temporary in-memory catalogs only (B60). */
type Row = Record<string, unknown>;
type Reply = Row & {
  ok: boolean;
  reason?: string;
  why?: string;
  request?: Row & { id: string };
  requests?: (Row & { id: string })[];
  items?: Row[];
  result?: Row;
};
const issue = (title: string, more: object = {}) =>
  ({ type: "create", fields: { kind: "Issue", title, ...more } }) as WorkInput;
const question = {
  question: "Which provider first?",
  why: "Both are half done",
  options: [{ title: "Cheapest", for: "Saves money" }, { title: "Fastest" }],
  recommend: 1,
  default: "I take the fastest",
};

async function catalog() {
  const store = await openCatalog(":memory:");
  const project = (title: string, key: string) =>
    store.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title, key },
    });
  const p = project("Demo", "DE");
  const revision = (id = p.id) => store.get(id)?.revision as number;
  /** The owner writes from the owner's own path. */
  const owner = (action: WorkInput, requestId = crypto.randomUUID(), projectId = p.id) =>
    store.work({ projectId, requestId, expectedRevision: revision(projectId), action }, "owner");
  /** A project grant, as the issue tools get it. */
  const grant = (client = "g/one", name = "Builder", write = true) => ({
    client,
    projectId: p.id,
    write,
    name,
  });
  const send = (
    g: ReturnType<typeof grant>,
    operation: string,
    payload: object = {},
    requestId = crypto.randomUUID(),
  ) =>
    dispatch(store, g, {
      schemaVersion: 1,
      requestId,
      operation,
      payload: { ...payload },
    }) as Reply;
  const write = (
    g: ReturnType<typeof grant>,
    operation: string,
    payload: object,
    requestId = crypto.randomUUID(),
  ) => send(g, operation, { expectedRevision: revision(), ...payload }, requestId);
  const item = (id: string) => workspace(store.get(p.id) as never).items.get(id);
  return { store, p, project, revision, owner, grant, send, write, item };
}
/**
 * Agents through Hub's channel, with a desktop `work` handler like the one in
 * main.ts: the caller's name is the actor, and a refusal says why.
 */
function bridge(store: Awaited<ReturnType<typeof catalog>>["store"]) {
  return new Sessions(store, async (ctx, method, input) => {
    if (method !== "work") throw Error("unexpected");
    const cmd = workCommand.safeParse(input);
    if (!cmd.success) return { ok: false, reason: "invalid" };
    try {
      return {
        ok: true,
        project: store.work(cmd.data, ctx.holder ?? ctx.client ?? "desktop-owner", agentName(ctx)),
      };
    } catch (e) {
      return workFailure(e);
    }
  });
}
const call = (secret: string, operation: string, payload: object, more: object = {}) =>
  callOwner(secret, {
    schemaVersion: 1,
    requestId: crypto.randomUUID(),
    operation,
    payload,
    ...more,
  }) as Promise<Reply>;

test("decide raises a question the agent reads back with requests (B60)", async () => {
  const c = await catalog();
  try {
    const id = crypto.randomUUID();
    c.owner(issue("Garage selection"), id);
    const builder = c.grant();
    const ask = crypto.randomUUID();
    const raised = c.write(builder, "decide", { id: "DE-1", ...question }, ask);
    expect(raised).toMatchObject({
      ok: true,
      requestId: ask,
      id,
      key: "DE-1",
      stage: "To do",
      request: { id: ask, kind: "decide", for: "owner" },
    });
    // Not blocking: the work is not held.
    expect(raised).not.toHaveProperty("blocks");
    expect(raised).not.toHaveProperty("hold");

    // The project's requests, and the one request in full.
    expect(c.send(builder, "requests")).toMatchObject({
      ok: true,
      open: 1,
      next: null,
      requests: [
        {
          id: ask,
          kind: "decide",
          for: "owner",
          on: "DE-1",
          title: "Garage selection",
          by: "Builder (agent, one)",
          question: "Which provider first?",
          status: "open",
        },
      ],
    });
    const whole = c.send(builder, "requests", { id: ask });
    expect(whole).toMatchObject({
      ok: true,
      request: {
        id: ask,
        on: { id, key: "DE-1", stage: "To do" },
        question: "Which provider first?",
        why: "Both are half done",
        options: [{ title: "Cheapest", for: "Saves money" }, { title: "Fastest" }],
        recommend: 1,
        default: "I take the fastest",
        status: "open",
      },
    });
    // The grant behind a request never reaches an agent.
    expect(JSON.stringify(whole)).not.toContain("grant");
    expect(JSON.stringify(whole)).not.toContain('"g"');

    // The owner answers: the agent reads the choice, the note and the Decision document.
    const doc = crypto.randomUUID();
    c.owner({
      type: "answer",
      id,
      request: ask,
      outcome: "answered",
      choice: 0,
      note: "Money is tight",
      decision: { id: doc },
    });
    const answered = c.send(builder, "requests", { id: ask });
    expect(answered).toMatchObject({
      request: {
        status: "answered",
        settled: {
          outcome: "answered",
          by: "Owner",
          choice: "Cheapest",
          note: "Money is tight",
          decision: { id: doc, title: "Which provider first?" },
        },
      },
    });
    const { settled } = answered.request as unknown as { settled: { decision: { body: string } } };
    const body = settled.decision.body;
    expect(body).toContain("Which provider first?");
    expect(body).toContain("Cheapest");
    expect(c.send(builder, "requests")).toMatchObject({
      open: 0,
      requests: [{ id: ask, status: "answered", settled: { decision: { id: doc } } }],
    });

    // A recommendation must name one of the options; unknown requests are unavailable.
    expect(c.write(builder, "decide", { id: "DE-1", ...question, recommend: 2 })).toMatchObject({
      ok: false,
      reason: "invalid",
      why: expect.stringContaining("recommend"),
    });
    expect(c.send(builder, "requests", { id: crypto.randomUUID() })).toMatchObject({
      reason: "unavailable",
    });
    // Asked from one of its tasks, the question goes on the owner's work above.
    c.write(builder, "claim", { id: "DE-1" });
    const task = crypto.randomUUID();
    c.write(builder, "task", { parent: "DE-1", title: "Compare prices" }, task);
    expect(
      c.write(builder, "decide", { id: task, question: "Which shop?", default: "The nearest" }),
    ).toMatchObject({ ok: true, id, key: "DE-1", about: "DE-2", request: { kind: "decide" } });
    // An open question with no options is fine; the owner answers it in words.
    expect(
      c.write(builder, "decide", { id: "DE-1", question: "Anything else?", default: "Carry on" }),
    ).toMatchObject({ ok: true, request: { kind: "decide" } });
  } finally {
    c.store.close();
  }
});

test("decide with blocks needs a live claim and replies with the hold (B60)", async () => {
  const c = await catalog();
  try {
    const id = crypto.randomUUID();
    c.owner(issue("Garage selection"), id);
    const builder = c.grant();
    const other = c.grant("h/one", "Other");
    const blocking = { id: "DE-1", ...question, blocks: true };
    // Without a claim it can't hold the work; nor over another session's claim.
    expect(c.write(builder, "decide", blocking)).toMatchObject({ ok: false, reason: "expired" });
    expect(c.write(other, "claim", { id: "DE-1" })).toMatchObject({ ok: true });
    expect(c.write(builder, "decide", blocking)).toMatchObject({ ok: false, reason: "claimed" });
    expect(c.write(other, "release", { id: "DE-1" })).toMatchObject({ ok: true });

    expect(c.write(builder, "claim", { id: "DE-1" })).toMatchObject({ ok: true });
    const ask = crypto.randomUUID();
    const held = c.write(builder, "decide", blocking, ask);
    const hold = "Waiting for your decision: Which provider first?";
    expect(held).toMatchObject({
      ok: true,
      key: "DE-1",
      request: { id: ask, kind: "decide", for: "owner" },
      blocks: true,
      hold,
    });
    expect(c.item(id)).toMatchObject({ hold, heldFor: ask });
    // The row says which request holds it.
    expect(c.send(builder, "list").items?.[0]).toMatchObject({
      hold,
      request: { id: ask, kind: "decide", for: "owner" },
    });

    // Its own claim carries on; once released, a claim is refused as held, naming the request.
    expect(c.write(builder, "release", { id: "DE-1" })).toMatchObject({ ok: true });
    expect(c.write(other, "claim", { id: "DE-1" })).toMatchObject({
      ok: false,
      reason: "held",
      hold,
      request: { id: ask, kind: "decide", for: "owner" },
    });
    // A retry is answered from its first attempt, though the claim has ended.
    const before = c.revision();
    expect(c.write(builder, "decide", blocking, ask)).toMatchObject({ ok: true, blocks: true });
    expect(c.revision()).toBe(before);

    // Work the owner already holds keeps that hold, and the question does not block.
    const second = crypto.randomUUID();
    c.owner(issue("Paint"), second);
    expect(c.write(builder, "claim", { id: "DE-2" })).toMatchObject({ ok: true });
    c.owner({ type: "hold", id: second, reason: "Wait for the merge" });
    const kept = c.write(builder, "decide", { ...blocking, id: "DE-2" });
    expect(kept).toMatchObject({ ok: true, hold: "Wait for the merge" });
    expect(kept).not.toHaveProperty("blocks");
    expect(c.item(second)).not.toHaveProperty("heldFor");
  } finally {
    c.store.close();
  }
});

test("queue shows an answered Decide to the asker until it writes again (B60)", async () => {
  const c = await catalog();
  try {
    const id = crypto.randomUUID();
    c.owner(issue("Garage selection"), id);
    const builder = c.grant();
    c.write(builder, "claim", { id: "DE-1" });
    const ask = crypto.randomUUID();
    c.write(builder, "decide", { id: "DE-1", ...question, blocks: true }, ask);
    const dismissed = crypto.randomUUID();
    c.write(builder, "decide", { id: "DE-1", question: "Rename it?", default: "Keep" }, dismissed);
    // Nothing settled yet, and the item is not dispatched to it: no row.
    expect(c.send(builder, "queue").items).toEqual([]);

    const doc = crypto.randomUUID();
    c.owner({
      type: "answer",
      id,
      request: ask,
      outcome: "answered",
      choice: 1,
      note: "Speed matters more",
      decision: { id: doc },
    });
    c.owner({ type: "answer", id, request: dismissed, outcome: "dismissed", note: "Not now" });
    // The owner's own writes keep the row.
    c.owner({ type: "comment", id, note: "Thanks" });
    const answered = [
      {
        request: ask,
        question: "Which provider first?",
        outcome: "answered",
        choice: "Fastest",
        note: "Speed matters more",
        decision: doc,
      },
      { request: dismissed, question: "Rename it?", outcome: "dismissed", note: "Not now" },
    ];
    expect(c.send(builder, "queue").items).toMatchObject([{ key: "DE-1", answered }]);
    // By name, as a return is: a grant may expire and be renewed before the owner answers.
    expect(c.send(c.grant("g/two"), "queue").items).toMatchObject([{ key: "DE-1", answered }]);
    expect(c.send(c.grant("h/one"), "queue").items).toMatchObject([{ key: "DE-1", answered }]);
    expect(queueFor([c.store.get(c.p.id) as never], "Builder", "g", undefined)).toMatchObject([
      { key: "DE-1", answered },
    ]);
    // Another name sees nothing, nor does a grant that can't ask or read requests.
    expect(c.send(c.grant("g/one", "Other"), "queue").items).toEqual([]);
    expect(c.send(c.grant("h/one", "Builder", false), "queue").items).toEqual([]);

    // Its next report on the item takes the row away.
    expect(
      c.write(builder, "progress", { id: "DE-1", note: "Going with the fastest" }),
    ).toMatchObject({ ok: true });
    expect(c.send(builder, "queue").items).toEqual([]);
  } finally {
    c.store.close();
  }
});

test("review takes test, expected, build and concerns, and replies with its Verify (B60)", async () => {
  const c = await catalog();
  try {
    const id = crypto.randomUUID();
    c.owner(issue("Garage selection"), id);
    const builder = c.grant();
    c.write(builder, "claim", { id: "DE-1" });
    const review = {
      id: "DE-1",
      note: "Garage picker added",
      evidence: "8c1941c",
      verification: "Unit tests pass; the UI test was skipped",
      remaining: "None",
      test: "Open Settings, then Garage, and pick one",
      expected: "The picked garage shows a tick",
      build: "branch ps-12 at 8c1941c",
      concerns: ["skipped-tests"],
      release: true,
    };
    // Over-long or hidden text is refused before anything is written.
    const before = c.revision();
    expect(c.write(builder, "review", { ...review, expected: "x".repeat(2001) })).toMatchObject({
      reason: "invalid",
    });
    expect(c.write(builder, "review", { ...review, build: "one\ntwo" })).toMatchObject({
      reason: "invalid",
    });
    expect(c.write(builder, "review", { ...review, test: "Click \u202eHERE" })).toMatchObject({
      reason: "invalid",
    });
    expect(c.write(builder, "review", { ...review, concerns: ["nervous"] })).toMatchObject({
      reason: "invalid",
    });
    expect(c.revision()).toBe(before);

    const ask = crypto.randomUUID();
    const sent = c.write(builder, "review", review, ask);
    expect(sent).toMatchObject({
      ok: true,
      stage: "Review",
      claimedUntil: null,
      request: { id: ask, kind: "verify", for: "owner" },
    });
    expect(c.send(builder, "requests", { id: ask })).toMatchObject({
      request: {
        kind: "verify",
        verify: {
          changed: "Garage picker added",
          test: "Open Settings, then Garage, and pick one",
          expected: "The picked garage shows a tick",
          build: "branch ps-12 at 8c1941c",
          evidence: "8c1941c",
          checks: "Unit tests pass; the UI test was skipped",
          remaining: "None",
        },
        status: "open",
      },
    });
    // The note is written as before, and the concerns with it.
    const last = c.store.get(c.p.id)?.history.at(-1)?.work as Row;
    expect(last).toMatchObject({ type: "review", concerns: ["skipped-tests"] });
    expect(last.note).toContain("Evidence · 8c1941c");

    // Work that names an agent reviewer goes to that agent first.
    const { concerns: _none, ...clean } = review;
    const named = crypto.randomUUID();
    c.owner(issue("Paint", { reviewer: { kind: "Agent", name: "Auditor" } }), named);
    c.write(builder, "claim", { id: "DE-2" });
    const first = crypto.randomUUID();
    expect(c.write(builder, "review", { ...clean, id: "DE-2" }, first)).toMatchObject({
      ok: true,
      request: { id: first, kind: "review", for: "Auditor" },
    });

    // One of its own tasks closes at once and opens nothing.
    c.owner(issue("Wiring"));
    c.write(builder, "claim", { id: "DE-3" });
    const task = crypto.randomUUID();
    expect(c.write(builder, "task", { parent: "DE-3", title: "Solder" }, task)).toMatchObject({
      ok: true,
    });
    const closed = c.write(builder, "review", { ...clean, id: task, release: false });
    expect(closed).toMatchObject({ ok: true, stage: "Done" });
    expect(closed).not.toHaveProperty("request");
  } finally {
    c.store.close();
  }
});

test("list and inspect show open requests, verdicts and the owner's mark, cut past the limit (B60)", async () => {
  const c = await catalog();
  try {
    const id = crypto.randomUUID();
    c.owner(issue("Garage selection"), id);
    const builder = c.grant();
    const row = () => c.send(builder, "list").items?.[0] as Row;
    const look = () => c.send(builder, "inspect", { id: "DE-1" });
    expect(row()).not.toHaveProperty("request");
    expect(row()).not.toHaveProperty("ownerCheck");
    expect(look()).not.toHaveProperty("requests");

    // Eleven questions, each dismissed in turn: inspect keeps the latest ten.
    const asked: string[] = [];
    for (let i = 0; i < 11; i++) {
      const ask = crypto.randomUUID();
      asked.push(ask);
      c.write(builder, "decide", { id: "DE-1", question: `Question ${i}?`, default: "Skip" }, ask);
      expect(row()).toMatchObject({ request: { id: ask, kind: "decide", for: "owner" } });
      c.owner({ type: "answer", id, request: ask, outcome: "dismissed", note: `No ${i}` });
    }
    const listed = look().requests as Row[];
    expect(listed).toHaveLength(10);
    expect(listed.map((r) => r.id)).toEqual(asked.slice(1));
    expect(listed[0]).toMatchObject({
      kind: "decide",
      status: "dismissed",
      question: "Question 1?",
      settled: { outcome: "dismissed", by: "Owner", note: "No 1" },
    });

    // A long answer is cut in lists and reads whole by itself.
    const ask = crypto.randomUUID();
    c.write(builder, "decide", { id: "DE-1", ...question }, ask);
    const long = `${"Because. ".repeat(400)}END`;
    c.owner({
      type: "answer",
      id,
      request: ask,
      outcome: "answered",
      choice: 0,
      note: long,
      decision: { id: crypto.randomUUID() },
    });
    const settled = (look().requests as Row[]).at(-1)?.settled as Row;
    expect(settled).toMatchObject({ choice: "Cheapest", cut: true, length: long.length });
    expect(settled.note).toHaveLength(1500);
    expect(c.send(builder, "requests", { id: ask })).toMatchObject({
      request: { settled: { note: long } },
    });
    expect(c.send(builder, "requests").requests?.[0]).toMatchObject({
      id: ask,
      settled: { cut: true, length: long.length },
    });

    // The owner's mark shows on the row and in inspect, so a coordinator knows.
    c.owner({ type: "ownerCheck", id, on: true });
    expect(row()).toMatchObject({ ownerCheck: true });
    expect(look()).toMatchObject({ ownerCheck: true });

    // A Fail with a bug: the verdict, the open bug and the returned row naming it.
    c.write(builder, "claim", { id: "DE-1" });
    const check = crypto.randomUUID();
    c.write(
      builder,
      "review",
      { id: "DE-1", note: "Ready", evidence: "8c1941c", verification: "Pass", remaining: "None" },
      check,
    );
    expect(row()).toMatchObject({ request: { id: check, kind: "verify", for: "owner" } });
    const bug = crypto.randomUUID();
    c.owner({
      type: "return",
      id,
      note: "The tick is missing",
      request: check,
      bug: { id: bug, title: "Show the tick" },
    });
    const found = { id: bug, key: "DE-2", title: "Show the tick" };
    expect(row()).toMatchObject({ stage: "Doing", returned: { bug: found } });
    expect(row()).not.toHaveProperty("request");
    const after = look();
    expect(after).toMatchObject({
      returned: { bug: found },
      bugs: [{ ...found, stage: "To do" }],
    });
    expect((after.requests as Row[]).at(-1)).toMatchObject({
      id: check,
      kind: "verify",
      status: "failed",
      settled: { outcome: "failed", note: "The tick is missing", bug: found },
    });

    // Once the owner has put the bug away, or parked it, nothing calls it open (B91).
    const returned = () => [row(), look(), c.send(builder, "list").items?.[0] as Row];
    for (const away of [
      { type: "dismiss", id: bug },
      { type: "triage", id: bug, outcome: "park" },
    ] as const) {
      c.owner(away);
      for (const back of returned()) {
        expect(back, away.type).toHaveProperty("returned");
        expect(back.returned, away.type).not.toHaveProperty("bug");
      }
      expect(look(), away.type).not.toHaveProperty("bugs");
      c.owner({ type: "accept", id: bug });
      for (const back of returned()) expect(back.returned, away.type).toMatchObject({ bug: found });
    }
  } finally {
    c.store.close();
  }
});

test("a scoped grant reads requests only in projects it lists (B60)", async () => {
  const c = await catalog();
  const sessions = bridge(c.store);
  try {
    const other = c.project("Other", "OT");
    const id = crypto.randomUUID();
    c.owner(issue("Secret plan"), id, other.id);
    const ask = crypto.randomUUID();
    c.store.work(
      {
        projectId: other.id,
        requestId: ask,
        expectedRevision: c.revision(other.id),
        action: {
          type: "ask",
          id,
          kind: "decide",
          decide: { question: "Which?", options: [], fallback: "None" },
        },
      },
      "f/one",
      "Full",
    );
    const scoped = await sessions.open({
      type: "grant",
      name: "Scoped",
      projectId: c.p.id,
      write: true,
    });
    const reader = await sessions.open({
      type: "grant",
      name: "Reader",
      projectId: c.p.id,
      write: false,
    });
    const full = await sessions.open({ type: "session", name: "Full" });

    expect(await call(scoped.secret, "requests", {})).toMatchObject({ ok: true, requests: [] });
    expect(await call(scoped.secret, "requests", { projectId: other.id })).toMatchObject({
      ok: false,
      reason: "forbidden",
      why: refusalWords.otherProject,
    });
    expect(await call(scoped.secret, "requests", { id: ask })).toMatchObject({
      ok: false,
      reason: "unavailable",
    });
    // Like inspect, a read-only grant can't read requests, and is told so as a read.
    c.owner(issue("Garage selection"));
    for (const [operation, payload] of [
      ["requests", {}],
      ["inspect", { id: "DE-1" }],
    ] as const)
      expect(await call(reader.secret, operation, payload)).toMatchObject({
        ok: false,
        reason: "forbidden",
        why: refusalWords.readNeedsWrite,
      });
    expect(refusalWords.readNeedsWrite).not.toContain("not write");
    expect(
      await call(reader.secret, "claim", { id: "DE-1", expectedRevision: c.revision() }),
    ).toMatchObject({ reason: "forbidden", why: refusalWords.readOnly });
    // Full access reads any project it names.
    expect(await call(full.secret, "requests", { projectId: other.id, id: ask })).toMatchObject({
      ok: true,
      request: { id: ask, question: "Which?" },
    });
    expect(await call(full.secret, "requests", { id: ask })).toMatchObject({ reason: "invalid" });
  } finally {
    sessions.close();
    c.store.close();
  }
});

test("paused: requests answers, decide is refused (B60)", async () => {
  const c = await catalog();
  const sessions = bridge(c.store);
  try {
    c.owner(issue("Garage selection"));
    const agent = await sessions.open({ type: "session", name: "Builder" });
    const decide = () =>
      call(agent.secret, "decide", {
        projectId: c.p.id,
        id: "DE-1",
        expectedRevision: c.revision(),
        ...question,
      });
    sessions.pause(true);
    expect(await call(agent.secret, "requests", { projectId: c.p.id })).toMatchObject({
      ok: true,
      open: 0,
    });
    expect(await decide()).toMatchObject({ ok: false, reason: "paused" });
    expect(requests(c.store.get(c.p.id) as never).size).toBe(0);
    sessions.pause(false);
    expect(await decide()).toMatchObject({ ok: true, request: { kind: "decide" } });
    expect(await call(agent.secret, "requests", { projectId: c.p.id })).toMatchObject({ open: 1 });
  } finally {
    sessions.close();
    c.store.close();
  }
});

test("images in the wrong place, or with nobody to read them, are refused with what to do (B61)", async () => {
  const c = await catalog();
  const sessions = bridge(c.store);
  try {
    const id = crypto.randomUUID();
    c.owner(issue("Garage selection"), id);
    const builder = c.grant();
    c.write(builder, "claim", { id: "DE-1" });
    const before = c.revision();
    const image = { name: "after.png" };
    // No desk reads pictures for these sessions.
    const refused = { ok: false, reason: "invalid", why: refusalWords.images };
    expect(c.write(builder, "decide", { id: "DE-1", ...question, images: [image] })).toMatchObject(
      refused,
    );
    expect(
      c.write(builder, "review", {
        id: "DE-1",
        note: "Ready",
        evidence: "8c1941c",
        verification: "Pass",
        remaining: "None",
        images: [image],
      }),
    ).toMatchObject(refused);
    // Nested in an option, and through the desktop work method.
    expect(
      c.write(builder, "decide", {
        id: "DE-1",
        ...question,
        options: [{ title: "This", image }],
      }),
    ).toMatchObject({ ...refused, why: refusalWords.imagesInOption });
    const agent = await sessions.open({ type: "session", name: "Builder" });
    expect(
      await call(agent.secret, "desktop", {
        method: "work",
        input: {
          requestId: crypto.randomUUID(),
          projectId: c.p.id,
          expectedRevision: before,
          action: {
            type: "ask",
            id,
            kind: "decide",
            decide: { question: "Which?", fallback: "x" },
            images: [image],
          },
        },
      }),
    ).toMatchObject({ ...refused, why: refusalWords.imagesInWork });
    expect(c.revision()).toBe(before);
  } finally {
    sessions.close();
    c.store.close();
  }
});

test("full access can't send a keep, or an image's folder and digest, through desktop (B61)", async () => {
  const c = await catalog();
  const sessions = bridge(c.store);
  try {
    const id = crypto.randomUUID();
    c.owner(issue("Garage selection"), id);
    // Another agent's review, with the image Hub read for it.
    c.write(c.grant(), "claim", { id: "DE-1" });
    const image = { folder: "DE", name: "DE-1-after.png", digest: "a".repeat(64) };
    const verify = crypto.randomUUID();
    c.store.work(
      {
        requestId: verify,
        projectId: c.p.id,
        expectedRevision: c.revision(),
        action: { type: "review", id, note: "Ready" },
      },
      "g/one",
      "Builder",
      undefined,
      [image],
    );
    const before = c.revision();
    const agent = await sessions.open({ type: "session", name: "Coordinator" });
    const work = (action: object) =>
      call(agent.secret, "desktop", {
        method: "work",
        input: {
          requestId: crypto.randomUUID(),
          projectId: c.p.id,
          expectedRevision: before,
          action,
        },
      });
    const { digest: artifact, ...file } = image;
    expect(
      await work({ type: "keep", id, kept: { request: verify, ...file, artifact, type: "png" } }),
    ).toMatchObject({ ok: false, reason: "forbidden", why: refusalWords.forbidden });
    // Whole and valid, as Hub itself records it.
    for (const action of [
      { type: "review", id, note: "Ready", images: [image] },
      {
        type: "ask",
        id,
        kind: "decide",
        decide: { question: "Which?", fallback: "x" },
        images: [],
      },
    ])
      expect(await work(action)).toMatchObject({ ok: false, reason: "invalid" });
    // Nor by hiding it where another write would carry it.
    for (const action of [
      { type: "comment", id, note: "Hello", kept: { request: verify } },
      { type: "answer", id, request: verify, outcome: "approved", artifacts: [{ key: artifact }] },
    ])
      expect(await work(action)).toMatchObject({ ok: false, reason: "invalid" });
    expect(c.revision()).toBe(before);
  } finally {
    sessions.close();
    c.store.close();
  }
});

test("an outdated connector is warned and its review still opens a Verify (B60)", async () => {
  const c = await catalog();
  const sessions = bridge(c.store);
  try {
    c.owner(issue("Garage selection"));
    const agent = await sessions.open({ type: "session", name: "Builder" });
    // A level-5 connector knows nothing of decide, requests or the new review fields.
    const old = { client: { version: "0.19.0", tools: 5 } };
    const write = (operation: string, payload: object) =>
      call(
        agent.secret,
        operation,
        { projectId: c.p.id, id: "DE-1", expectedRevision: c.revision(), ...payload },
        old,
      );
    expect(await write("claim", {})).toMatchObject({ ok: true, outdated: true, hub: release });
    const sent = await write("review", {
      note: "Ready",
      evidence: "8c1941c",
      verification: "Pass",
      remaining: "None",
    });
    expect(sent).toMatchObject({
      ok: true,
      outdated: true,
      connector: "0.19.0",
      stage: "Review",
      request: { kind: "verify", for: "owner" },
    });
  } finally {
    sessions.close();
    c.store.close();
  }
});

test("the forbidden and limited refusals reach the agent with their plain reasons (B60)", async () => {
  const c = await catalog();
  const sessions = bridge(c.store);
  try {
    const id = crypto.randomUUID();
    c.owner(issue("Fix the typo"), id);
    const builder = await sessions.open({ type: "session", name: "Builder" });
    const coordinator = await sessions.open({ type: "session", name: "Coordinator" });
    const tool = (secret: string, operation: string, payload: object) =>
      call(secret, operation, { projectId: c.p.id, expectedRevision: c.revision(), ...payload });
    const work = (secret: string, action: object) =>
      call(secret, "desktop", {
        method: "work",
        input: {
          requestId: crypto.randomUUID(),
          projectId: c.p.id,
          expectedRevision: c.revision(),
          action,
        },
      });
    expect(await tool(builder.secret, "claim", { id: "DE-1" })).toMatchObject({ ok: true });

    // No agent answers a question, even with full access.
    const ask = (await tool(builder.secret, "decide", { id: "DE-1", ...question })).request?.id;
    expect(
      await work(coordinator.secret, {
        type: "answer",
        id,
        request: ask,
        outcome: "answered",
        choice: 0,
        decision: { id: crypto.randomUUID() },
      }),
    ).toMatchObject({ ok: false, reason: "forbidden", why: refusalWords.forbidden });

    // The worker can't close its own work.
    const check = (
      await tool(builder.secret, "review", {
        id: "DE-1",
        note: "Typo fixed",
        evidence: "8c1941c",
        verification: "Spelling test passes",
        remaining: "None",
        release: true,
      })
    ).request?.id;
    expect(await work(builder.secret, { type: "close", id, note: "Done" })).toMatchObject({
      ok: false,
      reason: "forbidden",
      why: "Work can't be closed by the agent that did it.",
    });
    // Nor anyone, once the owner marks it to check themselves.
    c.owner({ type: "ownerCheck", id, on: true });
    expect(await work(coordinator.secret, { type: "close", id, note: "Done" })).toMatchObject({
      ok: false,
      reason: "forbidden",
      why: "The owner wants to review this item themselves.",
    });
    // Without the mark, a coordinator closes the small fix, recorded as not checked.
    c.owner({ type: "ownerCheck", id, on: false });
    const closed = await work(coordinator.secret, { type: "close", id, note: "Checked the diff" });
    expect(closed).toMatchObject({
      ok: true,
      result: { item: { key: "DE-1", stage: "Done" }, unchecked: true, says: closedSays },
    });
    const done = c.store.get(c.p.id);
    expect(done?.history.at(-1)?.work).toMatchObject({ type: "close", unchecked: true });
    expect(requests(done as never).get(check as string)?.resolution).toMatchObject({
      outcome: "ended",
      why: "closed",
      unchecked: true,
    });
    expect(
      await call(coordinator.secret, "inspect", { projectId: c.p.id, id: "DE-1" }),
    ).toMatchObject({
      stage: "Done",
      unchecked: { by: expect.stringContaining("Coordinator") },
    });

    // Too many questions on one item are refused as limited.
    c.owner(issue("Paint"));
    for (let i = 0; i < 3; i++)
      expect(
        await tool(builder.secret, "decide", {
          id: "DE-2",
          question: `Colour ${i}?`,
          default: "Grey",
        }),
      ).toMatchObject({ ok: true });
    expect(
      await tool(builder.secret, "decide", { id: "DE-2", question: "Colour 3?", default: "Grey" }),
    ).toMatchObject({ ok: false, reason: "limited", why: refusalWords.limited });
  } finally {
    sessions.close();
    c.store.close();
  }
});

const evidence = { note: "Ready", evidence: "8c1941c", verification: "Pass", remaining: "None" };

test("an answered Decide leaves queue when the agent takes the work up, not on a comment (B60)", async () => {
  type Bench = Awaited<ReturnType<typeof catalog>>;
  /** Builder asks from the issue or its task, holding the issue if `held`; the owner answers. */
  const run = async (
    from: "issue" | "task",
    write: (c: Bench, ids: { id: string; task: string }) => unknown,
    held = true,
  ) => {
    const c = await catalog();
    try {
      const ids = { id: crypto.randomUUID(), task: crypto.randomUUID() };
      c.owner(issue("Garage selection"), ids.id);
      const asker = c.grant();
      if (held) {
        expect(c.write(asker, "claim", { id: ids.id })).toMatchObject({ ok: true });
        c.write(asker, "task", { parent: ids.id, title: "Compare prices" }, ids.task);
      }
      const ask = crypto.randomUUID();
      c.write(asker, "decide", { id: from === "task" ? ids.task : ids.id, ...question }, ask);
      c.owner({ type: "answer", id: ids.id, request: ask, outcome: "dismissed", note: "Later" });
      const answered = () =>
        (c.send(asker, "queue").items ?? []).flatMap((r) => (r.answered as Row[]) ?? []).length;
      expect(answered()).toBe(1);
      write(c, ids);
      return answered();
    } finally {
      c.store.close();
    }
  };
  const ok = (c: Bench, operation: string, payload: object, client = "g/one") =>
    expect(c.write(c.grant(client), operation, payload)).toMatchObject({ ok: true });
  const progress = { note: "Going with the fastest" };

  // Working on the item, stopping, or asking again there.
  expect(await run("issue", (c, { id }) => ok(c, "progress", { id, ...progress }))).toBe(0);
  expect(await run("issue", (c, { id }) => ok(c, "review", { id, ...evidence }))).toBe(0);
  expect(await run("issue", (c, { id }) => ok(c, "release", { id }))).toBe(0);
  expect(
    await run("issue", (c, { id }) =>
      ok(c, "handoff", { id, note: "Yours", kind: "Agent", recipient: "Zed" }),
    ),
  ).toBe(0);
  expect(await run("issue", (c, { id }) => ok(c, "decide", { id, ...question }))).toBe(0);
  // A claim by a renewed grant of that name.
  expect(await run("issue", (c, { id }) => ok(c, "claim", { id }, "h/one"), false)).toBe(0);
  // The task it was asked from counts too, also closed from the claim above it.
  expect(await run("task", (c, { task }) => ok(c, "claim", { id: task }))).toBe(0);
  expect(await run("task", (c, { task }) => ok(c, "review", { id: task, ...evidence }))).toBe(0);
  expect(await run("task", (c, { task }) => ok(c, "decide", { id: task, ...question }))).toBe(0);

  // A comment, another task or another agent's work clears nothing.
  const as = (c: Bench, action: WorkInput, client = "g/one", name = "Builder") =>
    c.store.work(
      {
        projectId: c.p.id,
        requestId: crypto.randomUUID(),
        expectedRevision: c.revision(),
        action,
      },
      client,
      name,
    );
  expect(await run("issue", (c, { id }) => as(c, { type: "comment", id, note: "Seen" }))).toBe(1);
  expect(await run("issue", (c, { id }) => ok(c, "task", { parent: id, title: "More" }))).toBe(1);
  expect(await run("issue", (c, { task }) => ok(c, "review", { id: task, ...evidence }))).toBe(1);
  expect(
    await run(
      "issue",
      (c, { id }) =>
        as(c, { type: "claim", id, worker: { kind: "Agent", name: "Other" } }, "o/one", "Other"),
      false,
    ),
  ).toBe(1);
});

test("queue shows a Review to the agent it names, until it is settled (B60)", async () => {
  const c = await catalog();
  const sessions = bridge(c.store);
  try {
    const reviewer = { reviewer: { kind: "Agent", name: "Auditor" } };
    const id = crypto.randomUUID();
    c.owner(issue("Garage selection", reviewer), id);
    const auditor = await sessions.open({ type: "session", name: "Auditor" });
    const builder = await sessions.open({ type: "session", name: "Builder" });
    const scoped = await sessions.open({
      type: "grant",
      name: "Auditor",
      projectId: c.p.id,
      write: true,
    });
    const queue = async (secret: string, payload: object = {}) =>
      (await call(secret, "queue", payload)).items;
    const tool = (secret: string, operation: string, payload: object) =>
      call(secret, operation, { projectId: c.p.id, expectedRevision: c.revision(), ...payload });
    const work = (secret: string, action: object) =>
      call(secret, "desktop", {
        method: "work",
        input: {
          requestId: crypto.randomUUID(),
          projectId: c.p.id,
          expectedRevision: c.revision(),
          action,
        },
      });
    const deliver = async (key: string) => {
      expect(await tool(builder.secret, "claim", { id: key })).toMatchObject({ ok: true });
      const sent = await tool(builder.secret, "review", { id: key, ...evidence, release: true });
      return sent.request?.id as string;
    };
    expect(await queue(auditor.secret)).toEqual([]);
    const review = await deliver("DE-1");
    const row = {
      key: "DE-1",
      stage: "Review",
      review: { request: review, by: "Builder (agent)" },
    };
    expect(await queue(auditor.secret)).toMatchObject([row]);
    expect(await queue(auditor.secret, { projectId: c.p.id })).toMatchObject([row]);
    // Not to the agent that did the work, nor to a session that can't settle it.
    expect(await queue(builder.secret)).toEqual([]);
    expect(await queue(scoped.secret)).toEqual([]);
    const project = c.store.get(c.p.id) as never;
    const at = Date.now();
    expect(queueFor([project], "Auditor", "a/one", undefined, at, { full: true })).toMatchObject([
      row,
    ]);
    expect(queueFor([project], "Auditor", "a/one", undefined, at, { full: false })).toEqual([]);
    const grants = sessions.status().grants.map((g) => g.id);
    const text = JSON.stringify(await queue(auditor.secret));
    for (const grant of grants) expect(text).not.toContain(grant);

    // Without the ID a close is refused, and the reason says how; with it, it closes.
    expect(await work(auditor.secret, { type: "close", id })).toMatchObject({
      ok: false,
      reason: "forbidden",
      why: expect.stringContaining(`as request: ${review}.`),
    });
    const checked = { type: "close", id, request: review, note: "Read the change" };
    expect(await work(auditor.secret, checked)).toMatchObject({
      ok: true,
      result: { item: { stage: "Done" }, unchecked: true },
    });
    expect(await queue(auditor.secret)).toEqual([]);

    // Approving it, and work taken back out of Review, end the row too.
    c.owner(issue("Paint", reviewer));
    const second = await deliver("DE-2");
    expect(await queue(auditor.secret)).toMatchObject([{ key: "DE-2" }]);
    const paint = [...workspace(c.store.get(c.p.id) as never).items.values()].find(
      (i) => i.title === "Paint",
    )?.id as string;
    expect(
      await work(auditor.secret, {
        type: "answer",
        id: paint,
        request: second,
        outcome: "approved",
      }),
    ).toMatchObject({ ok: true, result: { request: { kind: "verify" } } });
    expect(await queue(auditor.secret)).toEqual([]);
    c.owner(issue("Wiring", reviewer));
    await deliver("DE-3");
    expect(await queue(auditor.secret)).toMatchObject([{ key: "DE-3" }]);
    expect(await tool(builder.secret, "claim", { id: "DE-3" })).toMatchObject({ ok: true });
    expect(await queue(auditor.secret)).toEqual([]);

    // A Review another agent asked for still names who delivered the work.
    const lights = crypto.randomUUID();
    const worker = { kind: "Agent", name: "Builder" };
    c.owner(issue("Lights", { stage: "Review", worker }), lights);
    const coordinator = await sessions.open({ type: "session", name: "Coordinator" });
    expect(
      await work(coordinator.secret, {
        type: "ask",
        id: lights,
        kind: "review",
        for: "Auditor",
      }),
    ).toMatchObject({ ok: true });
    expect(await queue(auditor.secret)).toMatchObject([{ key: "DE-4", review: { by: "Builder" } }]);
    // Asking as the worker, or naming it, says another agent must.
    expect(
      await work(builder.secret, { type: "ask", id: lights, kind: "review", for: "Zed" }),
    ).toMatchObject({
      reason: "forbidden",
      why: "Another agent than the one that did the work must ask for a review of it.",
    });
  } finally {
    sessions.close();
    c.store.close();
  }
});

test("queue names the question holding work, and a fixed bug leaves its return (B60)", async () => {
  const c = await catalog();
  try {
    const id = crypto.randomUUID();
    c.owner(issue("Garage selection", { assignee: { kind: "Agent", name: "Builder" } }), id);
    const builder = c.grant();
    c.write(builder, "claim", { id });
    const row = () => c.send(builder, "queue").items?.find((i) => i.key === "DE-1") as Row;
    expect(row()).not.toHaveProperty("request");
    const ask = crypto.randomUUID();
    c.write(builder, "decide", { id, ...question, blocks: true }, ask);
    const held = {
      hold: "Waiting for your decision: Which provider first?",
      request: { id: ask, kind: "decide", for: "owner" },
    };
    expect(row()).toMatchObject(held);
    expect(c.send(builder, "list").items?.[0]).toMatchObject(held);
    // An ordinary hold names none.
    c.owner({ type: "hold", id, reason: "Wait for the merge" });
    expect(row()).toMatchObject({ hold: "Wait for the merge" });
    expect(row()).not.toHaveProperty("request");
    c.owner({ type: "unhold", id });

    const check = crypto.randomUUID();
    c.write(builder, "review", { id, ...evidence, release: true }, check);
    const bug = crypto.randomUUID();
    c.owner({
      type: "return",
      id,
      note: "The tick is missing",
      request: check,
      bug: { id: bug, title: "Show the tick" },
    });
    expect(row()).toMatchObject({ returned: { bug: { id: bug, key: "DE-2" } } });
    c.write(builder, "claim", { id: bug });
    expect(c.write(builder, "review", { id: bug, ...evidence })).toMatchObject({ stage: "Done" });
    for (const back of [row(), c.send(builder, "list").items?.[0] as Row]) {
      expect(back).toHaveProperty("returned");
      expect(back.returned).not.toHaveProperty("bug");
    }
  } finally {
    c.store.close();
  }
});

test("hidden characters are refused with the same reason in every field for the owner (B60)", async () => {
  const c = await catalog();
  const sessions = bridge(c.store);
  try {
    const id = crypto.randomUUID();
    c.owner(issue("Garage selection"), id);
    const builder = c.grant();
    c.write(builder, "claim", { id });
    const before = c.revision();
    const why = "Text for the owner can't hold control, direction or other hidden characters.";
    const refused = { ok: false, reason: "invalid", why };
    const family = "\u{1F468}\u200D\u{1F469}";
    for (const field of [
      { question: `Use ${family}?` },
      { why: "\u001b[32mgreen" },
      { default: "Zero\u200bwidth" },
      { options: [{ title: "\u202eThis" }] },
      { options: [{ title: "This", for: family }] },
      { options: [{ title: "This", effort: family }] },
    ])
      expect(c.write(builder, "decide", { id, ...question, ...field })).toMatchObject(refused);
    for (const field of [
      { test: family },
      { expected: "\u001b[32mgreen" },
      { build: "branch\u200b ps-12" },
      { note: family },
      { verification: "\u001b[32m388 passed\u001b[0m" },
    ])
      expect(c.write(builder, "review", { id, ...evidence, ...field })).toMatchObject(refused);
    // Two lines where one is wanted hides nothing, and says nothing of the kind.
    expect(c.write(builder, "decide", { id, ...question, question: "One\ntwo" })).toMatchObject({
      why: "question has to be on one line.",
    });
    expect(c.write(builder, "review", { id, ...evidence, build: "One\ntwo" })).toMatchObject({
      why: "build has to be on one line.",
    });
    // Through the desktop work method too.
    const agent = await sessions.open({ type: "session", name: "Builder" });
    expect(
      await call(agent.secret, "desktop", {
        method: "work",
        input: {
          requestId: crypto.randomUUID(),
          projectId: c.p.id,
          expectedRevision: before,
          action: { type: "ask", id, kind: "decide", decide: { question: family, fallback: "x" } },
        },
      }),
    ).toMatchObject(refused);
    expect(c.revision()).toBe(before);

    // One of its own tasks opens no check: terminal colours in its note don't stop it.
    const task = crypto.randomUUID();
    c.write(builder, "task", { parent: id, title: "Tests" }, task);
    expect(
      c.write(builder, "review", {
        id: task,
        ...evidence,
        verification: "\u001b[32m388 passed\u001b[0m",
      }),
    ).toMatchObject({ ok: true, stage: "Done" });
  } finally {
    sessions.close();
    c.store.close();
  }
});

test("a provider's rate limit is not explained as too many open requests (B60)", async () => {
  const c = await catalog();
  const sessions = new Sessions(c.store, async () => ({ kind: "error", reason: "limited" }));
  try {
    const agent = await sessions.open({ type: "session", name: "Builder" });
    const reply = await call(agent.secret, "desktop", {
      method: "discover",
      input: { action: "sync", projectId: c.p.id, revision: 1, repo: "demo/sample" },
    });
    expect(reply).toMatchObject({ ok: false, reason: "limited" });
    expect(reply).not.toHaveProperty("why");
  } finally {
    sessions.close();
    c.store.close();
  }
});

test("a bug that must go to its check is refused with what to claim first (B60)", async () => {
  const c = await catalog();
  try {
    const id = crypto.randomUUID();
    c.owner(issue("Garage selection", { resources: ["src"] }), id);
    c.owner({ type: "scope", required: true });
    const builder = c.grant();
    c.write(builder, "claim", { id });
    const check = crypto.randomUUID();
    c.write(builder, "review", { id, ...evidence, release: true }, check);
    const bug = crypto.randomUUID();
    c.owner({
      type: "return",
      id,
      note: "The tick is missing",
      request: check,
      bug: { id: bug, title: "Show the tick" },
    });
    expect(c.write(builder, "claim", { id })).toMatchObject({ ok: true });
    const concerned = { id: "DE-2", ...evidence, concerns: ["skipped-tests"] };
    expect(c.write(builder, "review", concerned)).toMatchObject({
      reason: "expired",
      why: expect.stringContaining("Claim this bug first."),
    });
    // The bug writes inside what the work above it reserves, and is claimed all the same.
    expect(c.write(builder, "claim", { id: "DE-2", resources: ["src/tick.ts"] })).toMatchObject({
      ok: true,
      stage: "Doing",
    });
    expect(c.write(builder, "review", concerned)).toMatchObject({
      ok: true,
      stage: "Review",
      request: { kind: "verify" },
    });
  } finally {
    c.store.close();
  }
});
