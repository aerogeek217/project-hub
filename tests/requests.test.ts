import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { ZodError } from "zod";
import { event, type Project, project } from "../packages/contracts";
import { type WorkInput, workCommand } from "../packages/contracts/work";
import { dispatch } from "../packages/core/clients";
import { Conflict } from "../packages/core/index";
import { itemNumbers } from "../packages/core/keys";
import { openOn, requests, uncheckedWords } from "../packages/core/requests";
import { isAgentTask } from "../packages/core/tiers";
import { applyWork, returned, WorkError, workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";

const now = new Date(2026, 11, 21, 12);
const builder = { kind: "Agent", name: "Builder" } as const;
/** Who writes: the owner, or an agent by its client, `<grant>/<session>`, and name. */
type As = { client: string; agent?: string };
const owner: As = { client: "owner" };
const asBuilder: As = { client: "g/one", agent: "Builder" };
const asCoordinator: As = { client: "c/one", agent: "Coordinator" };
const agent = (client: string, name: string): As => ({ client, agent: name });

function fixture() {
  const fields = { title: "Demo", key: "DE" };
  return project.parse({
    ...fields,
    id: "sample",
    revision: 1,
    history: [{ before: null, after: fields, revision: 1, actor: "Owner", at: now.toISOString() }],
  });
}
function bench() {
  const state = { p: fixture() };
  const act = (action: WorkInput, as: As = owner, requestId: string = crypto.randomUUID()) => {
    const cmd = workCommand.parse({
      projectId: state.p.id,
      requestId,
      expectedRevision: state.p.revision,
      action,
    });
    state.p = applyWork(state.p, cmd, as.client, now, as.agent);
    return cmd.requestId;
  };
  const item = (id: string) => workspace(state.p).items.get(id);
  const last = () => state.p.history.at(-1);
  const request = (id: string) => requests(state.p).get(id);
  /** Builder claims the item and sends it to review, which opens a check: its ID. */
  const deliver = (id: string, more: object = {}, as: As = asBuilder) => {
    act({ type: "claim", id, worker: builder }, as);
    return act({ type: "review", id, note: "Ready at 8c1941c", release: true, ...more }, as);
  };
  return { state, act, item, last, request, deliver };
}
const issue = (title: string, more: object = {}) =>
  ({ type: "create", fields: { kind: "Issue", title, ...more } }) as WorkInput;
const question = (text: string, more: object = {}) => ({
  question: text,
  options: [{ title: "Cheapest" }, { title: "Fastest" }],
  recommend: 1,
  fallback: "I take the fastest",
  ...more,
});
/* Store tests use synthetic projects in temporary catalogs only (B60). */
const temp = () => mkdtempSync(join(tmpdir(), "hub-requests-"));
/** A catalog with the Demo project, written to as the desktop and agents write. */
async function catalog(path = ":memory:") {
  const store = await openCatalog(path);
  const p = store.save({
    version: 2,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    fields: { title: "Demo", key: "DE" },
  });
  const revision = () => store.get(p.id)?.revision as number;
  const write = (
    action: WorkInput,
    as: As = owner,
    requestId: string = crypto.randomUUID(),
    expectedRevision = revision(),
  ) => store.work({ projectId: p.id, requestId, expectedRevision, action }, as.client, as.agent);
  return { store, p, revision, write };
}
/**
 * The owner answers Builder's Decide, fails its first Verify with a bug, and
 * passes the second with a follow-up and the bug closed: three composed writes,
 * each with the entries it should store.
 */
function settle(c: Awaited<ReturnType<typeof catalog>>) {
  const ids = {
    id: crypto.randomUUID(),
    ask: crypto.randomUUID(),
    doc: crypto.randomUUID(),
    first: crypto.randomUUID(),
    bug: crypto.randomUUID(),
    second: crypto.randomUUID(),
    followUp: crypto.randomUUID(),
  };
  const composed: {
    requestId: string;
    at: number;
    action: WorkInput;
    types: string[];
    result: Project;
  }[] = [];
  const compose = (action: WorkInput, types: string[]) => {
    const requestId = crypto.randomUUID();
    const at = c.revision();
    composed.push({ requestId, at, action, types, result: c.write(action, owner, requestId) });
  };
  const { id } = ids;
  c.write(issue("Garage selection"), owner, id);
  c.write({ type: "claim", id, worker: builder }, asBuilder);
  c.write(
    { type: "ask", id, kind: "decide", decide: question("Which provider first?") },
    asBuilder,
    ids.ask,
  );
  compose(
    {
      type: "answer",
      id,
      request: ids.ask,
      outcome: "answered",
      choice: 1,
      note: "Speed matters more",
      decision: { id: ids.doc },
    },
    ["document", "answer"],
  );
  c.write({ type: "review", id, note: "Ready", release: true }, asBuilder, ids.first);
  compose(
    {
      type: "return",
      id,
      note: "Empty on a clean profile",
      request: ids.first,
      bug: { id: ids.bug, title: "Empty provider list" },
    },
    ["create", "return"],
  );
  c.write({ type: "claim", id, worker: builder }, asBuilder);
  c.write({ type: "review", id, note: "Fixed", release: true }, asBuilder, ids.second);
  compose(
    {
      type: "close",
      id,
      note: "Works",
      request: ids.second,
      followUps: [{ id: ids.followUp, title: "Cache the provider list" }],
      closes: [ids.bug],
    },
    ["create", "close", "close"],
  );
  return { ...ids, composed };
}
/** Every row of every table, to show that opening a catalog wrote nothing. */
function dump(db: DatabaseSync) {
  return Object.fromEntries(
    db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name")
      .all()
      .map(({ name }) => [String(name), db.prepare(`SELECT * FROM "${String(name)}"`).all()]),
  );
}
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

test("an agent's review of the owner's work opens the owner's Verify in the same entry (B60)", () => {
  const { state, act, item, last, request } = bench();
  const id = act(issue("Garage selection"));
  act({ type: "claim", id, worker: builder }, asBuilder);
  const before = state.p.history.length;
  const verify = act(
    {
      type: "review",
      id,
      note: "Garage picks a provider",
      release: true,
      candidate: "8c1941c",
      verify: { test: "Open Garage", expected: "Three providers", build: "branch dev/garage" },
    },
    asBuilder,
  );
  expect(state.p.history).toHaveLength(before + 1);
  expect(last()).toMatchObject({
    actor: "Agent",
    agent: "Builder",
    session: "one",
    work: {
      type: "review",
      note: "Garage picks a provider",
      raise: {
        id: verify,
        kind: "verify",
        for: null,
        grant: "g",
        verify: {
          test: "Open Garage",
          expected: "Three providers",
          build: "branch dev/garage",
          candidate: "8c1941c",
        },
      },
    },
  });
  expect(item(id)).toMatchObject({ stage: "Review", lease: null, check: { kind: "verify" } });
  expect(openOn(state.p, id)).toEqual([request(verify)]);
  expect(request(verify)).toMatchObject({ on: id, for: null, note: "Garage picks a provider" });
});

test("an agent reviewer reviews first, and the last approval opens the owner's Verify (B60)", () => {
  const { state, act, item, last, request, deliver } = bench();
  const id = act(issue("Garage selection", { reviewer: { kind: "Agent", name: "Coordinator" } }));
  const first = deliver(id, { candidate: "8c1941c", verify: { test: "Open Garage" } });
  expect(request(first)).toMatchObject({
    kind: "review",
    for: { kind: "Agent", name: "Coordinator" },
    raise: { review: { candidate: "8c1941c" }, verify: { test: "Open Garage" } },
  });
  expect(item(id)?.check).toEqual({ kind: "review", for: ["Coordinator"] });

  // A full-access agent other than the worker adds a second reviewer.
  const second = act({ type: "ask", id, kind: "review", for: "Auditor" }, asCoordinator);
  expect(item(id)?.check).toEqual({ kind: "review", for: ["Coordinator", "Auditor"] });

  // One approval of two hands nothing to the owner yet.
  act(
    { type: "answer", id, request: first, outcome: "approved", note: "Reads well" },
    asCoordinator,
  );
  expect(last()?.work).toMatchObject({ resolve: [{ id: first, outcome: "approved" }] });
  expect(last()?.work).not.toHaveProperty("raise");
  expect(item(id)?.check).toEqual({ kind: "review", for: ["Auditor"] });

  // The last one opens the owner's Verify in the same entry, carrying the worker's fields.
  const before = state.p.history.length;
  const verify = act(
    { type: "answer", id, request: second, outcome: "approved" },
    agent("a/one", "Auditor"),
  );
  expect(state.p.history).toHaveLength(before + 1);
  expect(last()?.work).toMatchObject({
    type: "answer",
    resolve: [{ id: second, outcome: "approved", next: verify }],
    raise: {
      id: verify,
      kind: "verify",
      for: null,
      grant: "g",
      verify: { test: "Open Garage", candidate: "8c1941c" },
    },
  });
  expect(item(id)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
  expect(request(verify)?.from).toBe(second);
  expect(request(first)?.resolution).toMatchObject({
    outcome: "approved",
    by: { actor: "Agent", agent: "Coordinator" },
    note: "Reads well",
  });
});

test("the worker named as reviewer goes straight to the owner (B60)", () => {
  const { act, item, request, deliver } = bench();
  const id = act(issue("Garage selection", { reviewer: { kind: "Agent", name: "Builder" } }));
  const verify = deliver(id);
  expect(request(verify)).toMatchObject({ kind: "verify", for: null });
  expect(item(id)?.check).toEqual({ kind: "verify" });
});

test("a blocking Decide holds the work with its question, and the answer lifts it in one entry (B60)", () => {
  const { state, act, item, last } = bench();
  const id = act(issue("Garage selection"));
  act({ type: "claim", id, worker: builder }, asBuilder);
  let before = state.p.history.length;
  const ask = act(
    { type: "ask", id, kind: "decide", blocks: true, decide: question("Which provider first?") },
    asBuilder,
  );
  expect(state.p.history).toHaveLength(before + 1);
  expect(last()?.work).toMatchObject({
    type: "ask",
    raise: { id: ask, kind: "decide", for: null, grant: "g", blocks: true },
  });
  expect(item(id)).toMatchObject({
    stage: "Doing",
    hold: "Waiting for your decision: Which provider first?",
    heldFor: ask,
    lease: { client: "g/one" },
  });
  // The asker's own live claim carries on; every other hold rule applies.
  act({ type: "progress", id, note: "Carrying on with the list" }, asBuilder);
  act({ type: "release", id }, asBuilder);
  expect(refusal(() => act({ type: "claim", id, worker: builder }, asBuilder))).toEqual({
    reason: "held",
  });

  before = state.p.history.length;
  const doc = crypto.randomUUID();
  act({ type: "answer", id, request: ask, outcome: "answered", choice: 1, decision: { id: doc } });
  expect(state.p.history).toHaveLength(before + 2);
  expect(last()?.work).toMatchObject({
    type: "answer",
    resolve: [{ id: ask, outcome: "answered", choice: 1, decision: doc }],
  });
  expect(item(id)?.hold).toBeUndefined();
  expect(item(id)?.heldFor).toBeUndefined();
  act({ type: "claim", id, worker: builder }, asBuilder);
});

test("a Decide blocks only from a live claim, and an existing hold stays the owner's (B60)", () => {
  const { act, item, request } = bench();
  const id = act(issue("Garage selection"));
  const ask = (as: As) =>
    act({ type: "ask", id, kind: "decide", blocks: true, decide: question("Which first?") }, as);
  expect(refusal(() => ask(asBuilder))).toEqual({ reason: "expired" });
  act({ type: "claim", id, worker: builder }, asBuilder);
  expect(refusal(() => ask(agent("g/two", "Builder")))).toEqual({ reason: "claimed" });
  // Asking without blocking needs no claim.
  const free = act(
    { type: "ask", id, kind: "decide", decide: question("Which colour?") },
    agent("g/two", "Builder"),
  );
  expect(request(free)?.raise.blocks).toBeUndefined();
  expect(item(id)?.hold).toBeUndefined();

  // The owner's hold stays, and the question does not block.
  act({ type: "hold", id, reason: "Not merged yet" });
  const held = ask(asBuilder);
  expect(item(id)).toMatchObject({ hold: "Not merged yet" });
  expect(item(id)?.heldFor).toBeUndefined();
  expect(request(held)?.raise.blocks).toBeUndefined();
  act({ type: "answer", id, request: held, outcome: "dismissed" });
  expect(item(id)?.hold).toBe("Not merged yet");

  // Done work takes no question.
  const done = act(issue("Shipped", { stage: "Done" }));
  expect(
    refusal(() =>
      act({ type: "ask", id: done, kind: "decide", decide: question("Why?") }, asBuilder),
    ),
  ).toEqual({ reason: "invalid" });
});

test("the owner's Unhold lifts a decision's hold and leaves its question open (B60)", () => {
  const { state, act, item, request } = bench();
  const id = act(issue("Garage selection"));
  act({ type: "claim", id, worker: builder }, asBuilder);
  const first = act(
    { type: "ask", id, kind: "decide", blocks: true, decide: question("Which first?") },
    asBuilder,
  );
  act({ type: "unhold", id, note: "Go ahead with either" });
  expect(item(id)?.hold).toBeUndefined();
  expect(item(id)?.heldFor).toBeUndefined();
  expect(openOn(state.p, id).map((r) => r.id)).toEqual([first]);
  // Answering it later puts no hold back.
  act({ type: "answer", id, request: first, outcome: "dismissed", note: "Either is fine" });
  expect(item(id)?.hold).toBeUndefined();
  expect(request(first)?.resolution).toMatchObject({
    outcome: "dismissed",
    note: "Either is fine",
  });

  // The owner's Hold replaces a decision's hold, and its answer leaves the owner's.
  const second = act(
    { type: "ask", id, kind: "decide", blocks: true, decide: question("Which colour?") },
    asBuilder,
  );
  act({ type: "hold", id, reason: "Wait for the release" });
  expect(item(id)).toMatchObject({ hold: "Wait for the release" });
  expect(item(id)?.heldFor).toBeUndefined();
  act({
    type: "answer",
    id,
    request: second,
    outcome: "answered",
    choice: 0,
    decision: { id: crypto.randomUUID() },
  });
  expect(item(id)?.hold).toBe("Wait for the release");
});

test("an answer saves a Decision document naming the question, choice and who asked (B60)", () => {
  const { state, act, item, request } = bench();
  const id = act(issue("Garage selection"));
  const ask = act(
    {
      type: "ask",
      id,
      kind: "decide",
      decide: {
        question: "Which provider should Garage try first?",
        why: "Both work; they differ in cost",
        options: [
          { title: "Cheapest", for: "Saves money", against: "Slower", effort: "A day" },
          { title: "Fastest" },
        ],
        recommend: 1,
        fallback: "I take the fastest",
      },
    },
    asBuilder,
  );
  const raised = state.p.revision;
  const doc = crypto.randomUUID();
  act({
    type: "answer",
    id,
    request: ask,
    outcome: "answered",
    choice: 0,
    note: "Money is tight this quarter",
    decision: { id: doc },
  });
  // The document comes first, then the answer, each the owner's, with consecutive revisions.
  expect(state.p.history.slice(-2).map((e) => [e.revision, e.actor, e.work?.type])).toEqual([
    [raised + 1, "Owner", "document"],
    [raised + 2, "Owner", "answer"],
  ]);
  const written = workspace(state.p).documents.get(doc);
  expect(written).toMatchObject({
    kind: "Decision",
    title: "Which provider should Garage try first?",
    source: raised,
    revision: raised + 1,
  });
  expect(written?.body).toBe(
    [
      "Question",
      "> Which provider should Garage try first?",
      "",
      "Decision",
      "> Cheapest",
      "",
      "For",
      "> Saves money",
      "",
      "Against",
      "> Slower",
      "",
      "Effort",
      "> A day",
      "",
      "The owner's reason",
      "Money is tight this quarter",
      "",
      "Recommended by Builder (agent)",
      "> Fastest",
      "",
      "If unanswered",
      "> I take the fastest",
      "",
      "Asked by Builder (agent) on DE-1, Garage selection.",
    ].join("\n"),
  );
  expect(request(ask)?.resolution).toMatchObject({
    outcome: "answered",
    choice: 0,
    decision: doc,
    note: "Money is tight this quarter",
    by: { actor: "Owner" },
  });
  // No agent rewrites it; the owner may.
  const edit = {
    kind: "Decision" as const,
    title: "Fastest after all",
    body: "Changed",
    source: raised,
  };
  expect(refusal(() => act({ type: "document", id: doc, fields: edit }, asCoordinator))).toEqual({
    reason: "forbidden",
  });
  act({ type: "document", id: doc, fields: edit });

  // A dismissal writes no document, and an open question is answered in the note.
  const docs = workspace(state.p).documents.size;
  const dismissed = act(
    { type: "ask", id, kind: "decide", decide: question("Rename it?") },
    asBuilder,
  );
  act({ type: "answer", id, request: dismissed, outcome: "dismissed", note: "Not now" });
  expect(workspace(state.p).documents.size).toBe(docs);
  const open = act(
    {
      type: "ask",
      id,
      kind: "decide",
      decide: { question: "What should it be called?", fallback: "Garage" },
    },
    asBuilder,
  );
  expect(
    refusal(() =>
      act({
        type: "answer",
        id,
        request: open,
        outcome: "answered",
        decision: { id: crypto.randomUUID() },
      }),
    ),
  ).toEqual({ reason: "invalid" });
  const named = crypto.randomUUID();
  act({
    type: "answer",
    id,
    request: open,
    outcome: "answered",
    note: "Depot",
    decision: { id: named },
  });
  expect(workspace(state.p).documents.get(named)?.body).toContain("The owner's answer\nDepot");

  // The largest request the contract allows still fits a document.
  const lines = (n: number) => "a\n".repeat(n).trim();
  const big = act(
    {
      type: "ask",
      id: act(issue("x".repeat(160))),
      kind: "decide",
      decide: {
        question: "q".repeat(300),
        why: lines(2000),
        options: Array.from({ length: 6 }, () => ({
          title: "t".repeat(120),
          for: lines(500),
          against: lines(500),
          effort: "e".repeat(120),
        })),
        recommend: 5,
        fallback: lines(250),
      },
    },
    asBuilder,
  );
  const on = request(big)?.on as string;
  act({
    type: "answer",
    id: on,
    request: big,
    outcome: "answered",
    choice: 0,
    note: "n".repeat(4000),
    decision: { id: crypto.randomUUID() },
  });
  expect(item(on)).toBeDefined();
});

test("a Fail sends the work back and files a bug under it in one write (B60)", () => {
  const { state, act, item, last, request, deliver } = bench();
  const id = act(issue("Garage selection", { lane: "Next" }));
  const verify = deliver(id);
  const bug = crypto.randomUUID();
  const before = state.p.history.length;
  act({
    type: "return",
    id,
    note: "The list is empty on a clean profile",
    request: verify,
    bug: { id: bug, title: "Empty provider list" },
  });
  expect(state.p.history.slice(before).map((e) => [e.actor, e.work?.type])).toEqual([
    ["Owner", "create"],
    ["Owner", "return"],
  ]);
  expect(item(bug)).toMatchObject({
    kind: "Subtask",
    title: "Empty provider list",
    description: "The list is empty on a clean profile",
    parent: id,
    stage: "To do",
    lane: "Next",
    assignee: builder,
    found: verify,
  });
  expect(itemNumbers(state.p).get(bug)).toBe(2);
  expect(item(id)).toMatchObject({ stage: "Doing", lease: null });
  expect(item(id)?.check).toBeUndefined();
  expect(request(verify)?.resolution).toMatchObject({
    outcome: "failed",
    bug,
    note: "The list is empty on a clean profile",
  });
  expect(returned(state.p).get(id)?.to.worker).toBe("Builder");
  // The bug is the owner's, not an agent's task, yet the agent closes it with its review.
  expect(isAgentTask(state.p, bug)).toBe(false);
  act({ type: "claim", id, worker: builder }, asBuilder);
  act({ type: "review", id: bug, note: "Fixed: the list loads on a clean profile" }, asBuilder);
  expect(item(bug)?.stage).toBe("Done");
  expect(last()?.work).not.toHaveProperty("raise");
  expect(last()?.work).not.toHaveProperty("unchecked");
});

test("a Pass closes the work, adds follow-ups and closes open bugs in one write (B60)", () => {
  const { state, act, item, request, deliver } = bench();
  const epic = act({ type: "create", fields: { kind: "Epic", title: "Fleet" } });
  const id = act(issue("Garage selection", { parent: epic, lane: "Next" }));
  const fail = (verify: string, title: string) => {
    const bug = crypto.randomUUID();
    act({ type: "return", id, note: title, request: verify, bug: { id: bug, title } });
    return bug;
  };
  const open = fail(deliver(id), "Empty list");
  const fixed = fail(deliver(id), "Wrong order");
  act({ type: "claim", id, worker: builder }, asBuilder);
  act({ type: "review", id: fixed, note: "Sorted by price" }, asBuilder);
  act({ type: "release", id }, asBuilder);
  const verify = deliver(id);

  // Only open bugs this work's checks filed, and never without the Verify.
  expect(refusal(() => act({ type: "close", id, request: verify, closes: [fixed] }))).toEqual({
    reason: "invalid",
  });
  expect(() => act({ type: "close", id, closes: [open] })).toThrow(ZodError);

  const a = crypto.randomUUID();
  const b = crypto.randomUUID();
  const before = state.p.history.length;
  act({
    type: "close",
    id,
    note: "Works on a clean profile",
    request: verify,
    followUps: [
      { id: a, title: "Add a sort order" },
      { id: b, title: "Cache the provider list" },
    ],
    closes: [open],
  });
  expect(state.p.history.slice(before).map((e) => [e.revision, e.work?.type])).toEqual([
    [before + 1, "create"],
    [before + 2, "create"],
    [before + 3, "close"],
    [before + 4, "close"],
  ]);
  expect(item(id)).toMatchObject({ stage: "Done", lease: null });
  expect(item(open)?.stage).toBe("Done");
  expect(item(a)).toMatchObject({
    kind: "Issue",
    title: "Add a sort order",
    parent: epic,
    lane: "Next",
    stage: "To do",
  });
  expect(request(verify)?.resolution).toMatchObject({
    outcome: "passed",
    followUps: [a, b],
    closes: [open],
    note: "Works on a clean profile",
  });
  expect(state.p.history.at(-1)?.work).not.toHaveProperty("unchecked");
});

test("a second review supersedes the open check, and leaving Review ends it without a verdict (B60)", () => {
  const { state, act, item, last } = bench();
  const id = act(issue("Garage selection"));
  act({ type: "claim", id, worker: builder }, asBuilder);
  const first = act({ type: "review", id, note: "Ready" }, asBuilder);
  const second = act({ type: "review", id, note: "Ready, with the fix" }, asBuilder);
  expect(last()?.work).toMatchObject({
    resolve: [{ id: first, outcome: "ended", why: "superseded" }],
    raise: { id: second, kind: "verify" },
  });
  expect(openOn(state.p, id).map((r) => r.id)).toEqual([second]);

  const ends = (move: () => unknown, why: string) => {
    const open = openOn(state.p, id)[0]?.id;
    move();
    expect(last()?.work).toMatchObject({ resolve: [{ id: open, outcome: "ended", why }] });
    expect(item(id)?.check).toBeUndefined();
    expect(openOn(state.p, id)).toEqual([]);
  };
  // The holder reports progress, which moves it back to Doing.
  ends(() => act({ type: "progress", id, note: "One more fix" }, asBuilder), "moved");
  act({ type: "review", id, note: "Ready again", release: true }, asBuilder);
  ends(() => act({ type: "return", id, note: "Not this one" }), "returned");
  act({ type: "claim", id, worker: builder }, asBuilder);
  act({ type: "review", id, note: "Ready again", release: true }, asBuilder);
  ends(() => act({ type: "claim", id, worker: builder }, asBuilder), "moved");
  act({ type: "review", id, note: "Ready again", release: true }, asBuilder);
  ends(
    () =>
      act({
        type: "edit",
        id,
        fields: { kind: "Issue", title: "Garage selection", stage: "To do", worker: builder },
      }),
    "moved",
  );
  act({ type: "claim", id, worker: builder }, asBuilder);
  act({ type: "review", id, note: "Ready again", release: true }, asBuilder);
  ends(() => act({ type: "close", id }), "closed");
  // The owner's own close is the owner's check.
  expect(last()?.work).not.toHaveProperty("unchecked");
});

test("a coordinator closes a small item on its judgment, recorded as not checked by the owner (B60)", () => {
  const { state, act, item, last, request, deliver } = bench();
  const id = act(issue("Fix the typo in the Garage title"));
  const verify = deliver(id);
  const before = state.p.history.length;
  act({ type: "close", id, note: "One-word fix; tests pass at 8c1941c" }, asCoordinator);
  expect(state.p.history).toHaveLength(before + 1);
  expect(last()).toMatchObject({
    actor: "Agent",
    agent: "Coordinator",
    work: {
      type: "close",
      unchecked: true,
      resolve: [{ id: verify, outcome: "ended", why: "closed" }],
    },
  });
  expect(item(id)?.stage).toBe("Done");
  // The owner's Verify ends with the same record, never as a pass.
  expect(request(verify)?.resolution).toMatchObject({
    outcome: "ended",
    why: "closed",
    unchecked: true,
    by: { agent: "Coordinator" },
  });
  expect(uncheckedWords("Coordinator")).toBe("Closed by Coordinator, not checked by the owner");

  // Naming the Verify changes nothing, and an edit to Done counts the same.
  const named = act(issue("Fix the label"));
  const second = deliver(named);
  act({ type: "close", id: named, request: second }, asCoordinator);
  expect(request(second)?.resolution).toMatchObject({
    outcome: "ended",
    why: "closed",
    unchecked: true,
  });
  const edited = act(issue("Fix the colour"));
  act(
    { type: "edit", id: edited, fields: { kind: "Issue", title: "Fix the colour", stage: "Done" } },
    asCoordinator,
  );
  expect(last()?.work).toMatchObject({ type: "edit", unchecked: true });
});

test("the owner's mark refuses an agent's close (B60)", () => {
  const { act, item, request, deliver } = bench();
  const id = act(issue("New provider screen"));
  act({ type: "ownerCheck", id, on: true });
  expect(item(id)?.ownerCheck).toBe(true);
  const verify = deliver(id);
  // An edit keeps the mark, like a hold.
  act({
    type: "edit",
    id,
    fields: { kind: "Issue", title: "New provider screen", stage: "Review", worker: builder },
  });
  expect(item(id)?.ownerCheck).toBe(true);
  const mine = { reason: "forbidden", why: "The owner wants to check this item themselves." };
  expect(refusal(() => act({ type: "close", id }, asCoordinator))).toEqual(mine);
  expect(refusal(() => act({ type: "close", id, request: verify }, asCoordinator))).toEqual(mine);
  expect(
    refusal(() =>
      act(
        {
          type: "edit",
          id,
          fields: { kind: "Issue", title: "New provider screen", stage: "Done", worker: builder },
        },
        asCoordinator,
      ),
    ),
  ).toEqual(mine);
  // The owner still decides.
  act({ type: "close", id, request: verify });
  expect(request(verify)?.resolution?.outcome).toBe("passed");

  // A marked bug goes to the owner's Verify instead of closing on its review.
  const other = act(issue("Garage selection"));
  const bug = crypto.randomUUID();
  act({
    type: "return",
    id: other,
    note: "Empty",
    request: deliver(other),
    bug: { id: bug, title: "Empty" },
  });
  act({ type: "ownerCheck", id: bug, on: true });
  act({ type: "claim", id: bug, worker: builder }, asBuilder);
  act({ type: "review", id: bug, note: "Fixed" }, asBuilder);
  expect(item(bug)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
});

test("the worker can't close its own work, by grant or by name (B60)", () => {
  const { act, item, deliver } = bench();
  const id = act(issue("Garage selection"));
  deliver(id);
  const own = { reason: "forbidden", why: "Work can't be closed by the agent that did it." };
  // Another name on the worker's grant, then the worker's name on another grant.
  expect(refusal(() => act({ type: "close", id }, agent("g/two", "Coordinator")))).toEqual(own);
  expect(refusal(() => act({ type: "close", id }, agent("h/one", "Builder")))).toEqual(own);
  expect(
    refusal(() =>
      act(
        {
          type: "edit",
          id,
          fields: { kind: "Issue", title: "Garage selection", stage: "Done", worker: builder },
        },
        agent("h/one", "Builder"),
      ),
    ),
  ).toEqual(own);
  // Whoever holds the claim counts too, here closing by an edit from its own claim.
  const held = act(issue("Provider list"));
  const coordinator = { kind: "Agent", name: "Coordinator" } as const;
  act({ type: "claim", id: held, worker: coordinator }, asCoordinator);
  expect(
    refusal(() =>
      act(
        {
          type: "edit",
          id: held,
          fields: { kind: "Issue", title: "Provider list", stage: "Done", worker: coordinator },
        },
        asCoordinator,
      ),
    ),
  ).toEqual(own);
  // An agent that did none of it may.
  act({ type: "close", id }, asCoordinator);
  expect(item(id)?.stage).toBe("Done");
});

test("a review with concerns goes to the owner: no agent closes it (B60)", () => {
  const { act, last, request, deliver } = bench();
  const id = act(issue("Garage selection"));
  const verify = deliver(id, { concerns: ["failed-tests"] });
  expect(last()?.work).toMatchObject({ type: "review", concerns: ["failed-tests"] });
  expect(refusal(() => act({ type: "close", id }, asCoordinator))).toEqual({
    reason: "forbidden",
    why: "This review reported failed tests, so the owner checks it.",
  });
  act({ type: "close", id, request: verify });
  expect(request(verify)?.resolution?.outcome).toBe("passed");

  const two = act(issue("Provider list"));
  deliver(two, { concerns: ["skipped-tests", "security"] });
  expect(refusal(() => act({ type: "close", id: two }, asCoordinator))).toMatchObject({
    why: "This review reported skipped tests and a security-sensitive change, so the owner checks it.",
  });
  // The latest review decides: one without concerns lets the coordinator judge again.
  act({ type: "return", id: two, note: "Run them" });
  deliver(two);
  act({ type: "close", id: two }, asCoordinator);
  expect(last()?.work).toMatchObject({ type: "close", unchecked: true });
});

test("an agent reviewer passes the work on to the owner's Verify, or closes it (B60)", () => {
  const { act, item, last, request, deliver } = bench();
  const reviewed = { reviewer: { kind: "Agent", name: "Coordinator" } };
  const on = act(issue("New provider screen", reviewed));
  const passed = deliver(on);
  const verify = act(
    { type: "answer", id: on, request: passed, outcome: "approved" },
    asCoordinator,
  );
  expect(request(verify)).toMatchObject({ kind: "verify", for: null });

  const small = act(issue("Fix the label", reviewed));
  const review = deliver(small);
  act({ type: "close", id: small, request: review, note: "Reviewed: one-line fix" }, asCoordinator);
  expect(item(small)?.stage).toBe("Done");
  expect(last()?.work).toMatchObject({
    type: "close",
    unchecked: true,
    resolve: [{ id: review, outcome: "approved" }],
  });
  expect(request(review)?.resolution).not.toHaveProperty("next");

  // With a concern, the reviewer can only pass it on.
  const risky = act(issue("Store the token", reviewed));
  const flagged = deliver(risky, { concerns: ["security"] });
  expect(refusal(() => act({ type: "close", id: risky, request: flagged }, asCoordinator))).toEqual(
    {
      reason: "forbidden",
      why: "This review reported a security-sensitive change, so the owner checks it.",
    },
  );
  act({ type: "answer", id: risky, request: flagged, outcome: "approved" }, asCoordinator);
  expect(item(risky)?.check).toEqual({ kind: "verify" });
});

test("only the owner sets or clears the mark (B60)", () => {
  const { act, item } = bench();
  const id = act(issue("Garage selection"));
  expect(refusal(() => act({ type: "ownerCheck", id, on: true }, asCoordinator))).toEqual({
    reason: "forbidden",
  });
  act({ type: "ownerCheck", id, on: true });
  expect(refusal(() => act({ type: "ownerCheck", id, on: false }, asCoordinator))).toEqual({
    reason: "forbidden",
  });
  expect(refusal(() => act({ type: "ownerCheck", id, on: true }))).toEqual({ reason: "invalid" });
  act({ type: "ownerCheck", id, on: false });
  expect(item(id)?.ownerCheck).toBeUndefined();
  // An agent's own task is not the owner's to mark.
  act({ type: "claim", id, worker: builder }, asBuilder);
  const task = act(
    { type: "create", fields: { kind: "Subtask", title: "Step", parent: id } },
    asBuilder,
  );
  expect(refusal(() => act({ type: "ownerCheck", id: task, on: true }))).toEqual({
    reason: "invalid",
  });
});

test("no agent answers a Decide, or passes or fails a Verify, even with full access (B60)", () => {
  const { act, deliver } = bench();
  const id = act(issue("Garage selection"));
  const ask = act({ type: "ask", id, kind: "decide", decide: question("Which first?") }, asBuilder);
  const forbidden = { reason: "forbidden" };
  for (const outcome of ["answered", "dismissed"] as const)
    expect(
      refusal(() =>
        act(
          {
            type: "answer",
            id,
            request: ask,
            outcome,
            choice: 0,
            decision: { id: crypto.randomUUID() },
          },
          asCoordinator,
        ),
      ),
    ).toEqual(forbidden);
  const verify = deliver(id);
  expect(
    refusal(() => act({ type: "answer", id, request: verify, outcome: "approved" }, asCoordinator)),
  ).toEqual(forbidden);
  expect(
    refusal(() =>
      act(
        {
          type: "return",
          id,
          note: "Fails",
          request: verify,
          bug: { id: crypto.randomUUID(), title: "Bug" },
        },
        asCoordinator,
      ),
    ),
  ).toEqual(forbidden);
  expect(
    refusal(() =>
      act(
        {
          type: "close",
          id,
          request: verify,
          followUps: [{ id: crypto.randomUUID(), title: "More" }],
        },
        asCoordinator,
      ),
    ),
  ).toEqual(forbidden);
  // The owner raises nothing.
  expect(refusal(() => act({ type: "ask", id, kind: "decide", decide: question("Why?") }))).toEqual(
    forbidden,
  );
  expect(refusal(() => act({ type: "ask", id, kind: "review", for: "Coordinator" }))).toEqual(
    forbidden,
  );
});

test("an agent never answers its own request, by grant or by name (B60)", () => {
  const { act, item, deliver } = bench();
  const id = act(issue("Garage selection", { reviewer: { kind: "Agent", name: "Coordinator" } }));
  const review = deliver(id);
  const forbidden = { reason: "forbidden" };
  const settle = (as: As) => [
    refusal(() => act({ type: "answer", id, request: review, outcome: "approved" }, as)),
    refusal(() => act({ type: "return", id, note: "Changes", request: review }, as)),
    refusal(() => act({ type: "close", id, request: review }, as)),
  ];
  // The named reviewer on the raiser's grant, the raiser's name on another grant, and anyone else.
  for (const as of [
    agent("g/two", "Coordinator"),
    agent("h/one", "Builder"),
    agent("x/one", "Other"),
  ])
    expect(settle(as)).toEqual([forbidden, forbidden, forbidden]);
  // Nobody asks the worker, or themselves, to review; the worker asks nobody.
  expect(
    refusal(() => act({ type: "ask", id, kind: "review", for: "Builder" }, asCoordinator)),
  ).toEqual(forbidden);
  expect(
    refusal(() => act({ type: "ask", id, kind: "review", for: "Auditor" }, asBuilder)),
  ).toEqual(forbidden);
  expect(
    refusal(() =>
      act({ type: "ask", id, kind: "review", for: "Auditor" }, agent("h/one", "Auditor")),
    ),
  ).toEqual(forbidden);
  // A Decide is never the asker's to answer.
  const ask = act({ type: "ask", id, kind: "decide", decide: question("Which first?") }, asBuilder);
  expect(
    refusal(() => act({ type: "answer", id, request: ask, outcome: "dismissed" }, asBuilder)),
  ).toEqual(forbidden);
  // The named reviewer on its own grant may.
  act({ type: "return", id, note: "Add a test", request: review }, asCoordinator);
  expect(item(id)?.stage).toBe("Doing");
});

test("a request, bug, follow-up or decision ID that names existing work is refused (B60)", () => {
  const { state, act, deliver } = bench();
  const id = act(issue("Garage selection"));
  const other = act(issue("Provider list"));
  const doc = act({
    type: "document",
    fields: { kind: "Research", title: "Providers", body: "Three", source: 1 },
  });
  const replayed = { conflict: "replayed" };
  const unchanged = (write: () => unknown) => {
    const before = state.p;
    expect(refusal(write)).toEqual(replayed);
    expect(state.p).toBe(before);
  };
  act({ type: "claim", id, worker: builder }, asBuilder);
  // A review's request ID that names an item or a document.
  unchanged(() => act({ type: "review", id, note: "Ready" }, asBuilder, other));
  unchanged(() => act({ type: "review", id, note: "Ready" }, asBuilder, doc));
  const verify = act({ type: "review", id, note: "Ready", release: true }, asBuilder);
  // A question whose ID names a request, and a create that would take one.
  unchanged(() =>
    act({ type: "ask", id, kind: "decide", decide: question("Which?") }, asBuilder, verify),
  );
  unchanged(() => act(issue("Taken"), owner, verify));
  unchanged(() =>
    act(
      { type: "document", fields: { kind: "Research", title: "Taken", body: "Taken", source: 1 } },
      owner,
      verify,
    ),
  );
  // A bug, a follow-up or a Decision document that names existing work.
  unchanged(() =>
    act({ type: "return", id, note: "Fails", request: verify, bug: { id: other, title: "Bug" } }),
  );
  unchanged(() =>
    act({ type: "return", id, note: "Fails", request: verify, bug: { id: verify, title: "Bug" } }),
  );
  unchanged(() =>
    act({ type: "close", id, request: verify, followUps: [{ id: doc, title: "More" }] }),
  );
  const ask = act({ type: "ask", id, kind: "decide", decide: question("Which?") }, asBuilder);
  unchanged(() =>
    act({
      type: "answer",
      id,
      request: ask,
      outcome: "answered",
      choice: 0,
      decision: { id: doc },
    }),
  );
  unchanged(() =>
    act({
      type: "answer",
      id,
      request: ask,
      outcome: "answered",
      choice: 0,
      decision: { id: other },
    }),
  );
  // The same new ID twice in one write.
  const twice = crypto.randomUUID();
  expect(
    refusal(() =>
      act({
        type: "close",
        id,
        request: verify,
        followUps: [
          { id: twice, title: "One" },
          { id: twice, title: "Two" },
        ],
      }),
    ),
  ).toEqual({ reason: "invalid" });
  deliver(other);
});

test("open-request caps refuse a flood as limited, but never a review (B60)", () => {
  const { state, act, deliver } = bench();
  const ask = (id: string, as: As) =>
    act({ type: "ask", id, kind: "decide", decide: question("Which?") }, as);
  const limited = { reason: "limited" };
  // Three open Decides on one item.
  const one = act(issue("One"));
  for (let i = 0; i < 3; i++) ask(one, asBuilder);
  expect(refusal(() => ask(one, asCoordinator))).toEqual(limited);
  // Ten open Decides from one agent in a project.
  const items = Array.from({ length: 40 }, (_, i) => act(issue(`Item ${i}`)));
  for (let i = 0; i < 7; i++) ask(items[i] as string, asBuilder);
  expect(refusal(() => ask(items[7] as string, asBuilder))).toEqual(limited);
  ask(items[7] as string, asCoordinator);
  // A hundred open requests in a project.
  let open = 11;
  for (let n = 0; open < 100; n++) {
    const who = agent(`a${n}/one`, `Agent ${n}`);
    for (let k = 0; k < 10 && open < 100; k++, open++)
      ask(items[8 + Math.floor((open - 11) / 3)] as string, who);
  }
  expect([...requests(state.p).values()].filter((r) => !r.resolution)).toHaveLength(100);
  expect(refusal(() => ask(items[39] as string, agent("z/one", "Late")))).toEqual(limited);
  // A review still opens its Verify.
  deliver(items[39] as string);
  expect([...requests(state.p).values()].filter((r) => !r.resolution)).toHaveLength(101);

  // Four open Reviews on one item.
  const { act: run, deliver: send } = bench();
  const reviewed = run(issue("Reviewed", { reviewer: { kind: "Agent", name: "R1" } }));
  send(reviewed);
  for (const name of ["R2", "R3", "R4"])
    run({ type: "ask", id: reviewed, kind: "review", for: name }, asCoordinator);
  expect(
    refusal(() => run({ type: "ask", id: reviewed, kind: "review", for: "R5" }, asCoordinator)),
  ).toEqual(limited);
});

test("over-long or hidden agent text is refused before anything is written (B60)", () => {
  const { state, act, deliver, item } = bench();
  const id = act(issue("Garage selection"));
  // Builder keeps its claim, so the same writes with plain text would succeed.
  const verify = deliver(id, { release: false });
  const before = state.p;
  const asks = [
    question("q".repeat(301)),
    question("Two\nlines"),
    question("Hidden \u202e direction"),
    question("Which?", { why: "w".repeat(4001) }),
    question("Which?", {
      options: Array.from({ length: 7 }, (_, i) => ({ title: `Option ${i}` })),
    }),
    question("Which?", { options: [{ title: "t".repeat(121) }] }),
    question("Which?", { options: [{ title: "Cheap", for: "f".repeat(1001) }] }),
    question("Which?", { fallback: "f".repeat(501) }),
    question("Which?", { recommend: 2 }),
  ];
  for (const decide of asks)
    expect(() => act({ type: "ask", id, kind: "decide", decide } as WorkInput, asBuilder)).toThrow(
      ZodError,
    );
  act({ type: "claim", id: act(issue("Other")), worker: builder }, asBuilder);
  const after = state.p;
  const other = workspace(after).items.size;
  for (const verifyFields of [
    { build: "two\nlines" },
    { build: "b".repeat(501) },
    { expected: "e".repeat(2001) },
    { test: "t".repeat(4001) },
    { evidence: "Bell \u0007" },
  ])
    expect(() =>
      act({ type: "review", id, note: "Ready", verify: verifyFields } as WorkInput, asBuilder),
    ).toThrow(ZodError);
  // The owner's note on a verdict is capped too.
  expect(() => act({ type: "return", id, note: "n".repeat(4001), request: verify })).toThrow(
    ZodError,
  );
  expect(state.p).toBe(after);
  expect(workspace(state.p).items.size).toBe(other);
  expect(before.history.length).toBe(after.history.length - 2);
  // The longest text allowed goes through.
  act({ type: "ask", id, kind: "decide", decide: question("q".repeat(300)) }, asBuilder);
  act(
    {
      type: "review",
      id,
      note: "Ready",
      verify: { build: "b".repeat(500), expected: "e".repeat(2000) },
    },
    asBuilder,
  );
  act({ type: "return", id, note: "n".repeat(4000), request: openOn(state.p, id)[1]?.id });
  expect(item(id)?.stage).toBe("Doing");
});

test("nobody raises a Verify or an Approve by asking (B60)", () => {
  const { act } = bench();
  const id = act(issue("Garage selection"));
  for (const kind of ["verify", "approve"])
    expect(() =>
      act({ type: "ask", id, kind, decide: question("Which?") } as unknown as WorkInput, asBuilder),
    ).toThrow(ZodError);
  // A decide that names a reviewer, or a Review with a question, is malformed.
  expect(() =>
    act(
      { type: "ask", id, kind: "decide", decide: question("Which?"), for: "Coordinator" },
      asBuilder,
    ),
  ).toThrow(ZodError);
  expect(() =>
    act(
      { type: "ask", id, kind: "review", for: "Coordinator", decide: question("Which?") },
      asCoordinator,
    ),
  ).toThrow(ZodError);
});

test("a scoped agent can't add a Review; its review still opens the owner's Verify (B60)", async () => {
  const store = await openCatalog(":memory:");
  try {
    const p = store.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Demo", key: "DE" },
    });
    const revision = () => store.get(p.id)?.revision as number;
    const scoped = { client: "g/one", projectId: p.id, write: true, name: "Builder" };
    const send = (operation: string, payload: object) =>
      dispatch(store, scoped, {
        schemaVersion: 1,
        requestId: crypto.randomUUID(),
        operation,
        payload: { expectedRevision: revision(), ...payload },
      });
    const id = crypto.randomUUID();
    store.work(
      {
        projectId: p.id,
        requestId: id,
        expectedRevision: revision(),
        action: issue("Garage selection"),
      },
      "owner",
    );
    expect(send("claim", { id: "DE-1" })).toMatchObject({ ok: true });
    // No operation asks, and `review` takes no reviewer.
    expect(send("ask", { id: "DE-1", kind: "review", for: "Auditor" })).toMatchObject({
      ok: false,
      reason: "invalid",
    });
    const review = {
      id: "DE-1",
      note: "Ready",
      evidence: "8c1941c",
      verification: "Tests pass",
      remaining: "None",
    };
    expect(send("review", { ...review, for: "Auditor" })).toMatchObject({
      ok: false,
      reason: "invalid",
    });
    expect(send("review", review)).toMatchObject({ ok: true, stage: "Review" });
    const after = store.get(p.id);
    expect(after && openOn(after, id).map((r) => [r.kind, r.for])).toEqual([["verify", null]]);
  } finally {
    store.close();
  }
});

test("the catalog stores a composed write whole, and a retry replays all of it (B60)", async () => {
  const dir = temp();
  const path = join(dir, "catalog.sqlite");
  const c = await catalog(path);
  try {
    const { composed } = settle(c);
    for (const { requestId, at, action, types, result } of composed) {
      // Every entry is stored, each the owner's, on consecutive revisions.
      expect(result.revision).toBe(at + types.length);
      expect(result.history.slice(at).map((e) => [e.revision, e.actor, e.work?.type])).toEqual(
        types.map((type, i) => [at + 1 + i, "Owner", type]),
      );
      // A retry, at the revision it was sent at or the current one, replays the whole write.
      for (const expectedRevision of [at, c.revision()])
        expect(c.write(action, owner, requestId, expectedRevision)).toEqual(result);
    }
    expect(c.store.get(c.p.id)).toEqual(composed.at(-1)?.result);
    // One history row per entry, with the request and its command on the last row only.
    const sql = new DatabaseSync(path, { readOnly: true });
    try {
      const row = sql.prepare(
        "SELECT requestId, command IS NOT NULL AS command FROM history WHERE projectId=? AND revision=?",
      );
      for (const { requestId, at, types } of composed)
        expect(types.map((_, i) => ({ ...row.get(c.p.id, at + 1 + i) }))).toEqual(
          types.map((_, i) =>
            i === types.length - 1 ? { requestId, command: 1 } : { requestId: null, command: 0 },
          ),
        );
    } finally {
      sql.close();
    }
  } finally {
    c.store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a Fail is one transaction: a dropped reply and a retry leave one bug and one return (B60)", async () => {
  const dir = temp();
  const path = join(dir, "catalog.sqlite");
  const c = await catalog(path);
  try {
    const id = crypto.randomUUID();
    c.write(issue("Garage selection"), owner, id);
    c.write({ type: "claim", id, worker: builder }, asBuilder);
    const verify = crypto.randomUUID();
    c.write({ type: "review", id, note: "Ready", release: true }, asBuilder, verify);
    const at = c.revision();
    const bug = crypto.randomUUID();
    const fail: WorkInput = {
      type: "return",
      id,
      note: "The list is empty on a clean profile",
      request: verify,
      bug: { id: bug, title: "Empty provider list" },
    };
    const requestId = crypto.randomUUID();
    // The write commits, then the reply is lost: the owner's window cannot tell it landed.
    c.write(fail, owner, requestId);
    // The same Fail again, at the revision it was sent at and at the current one.
    for (const expectedRevision of [at, at + 2])
      expect(c.write(fail, owner, requestId, expectedRevision).revision).toBe(at + 2);
    const p = c.store.get(c.p.id) as Project;
    expect(p.revision).toBe(at + 2);
    expect(
      p.history.filter((e) => e.work && "item" in e.work && e.work.item.id === bug),
    ).toHaveLength(1);
    expect(p.history.filter((e) => e.work?.type === "return")).toHaveLength(1);
    expect(itemNumbers(p).get(bug)).toBe(2);
    expect(workspace(p).items.get(id)).toMatchObject({ stage: "Doing", lease: null });
    expect(requests(p).get(verify)?.resolution).toMatchObject({
      outcome: "failed",
      bug,
      revision: at + 2,
    });
    // Another Fail under the same request ID is refused, and changes nothing.
    expect(
      refusal(() =>
        c.write({ ...fail, bug: { id: crypto.randomUUID(), title: "Other" } }, owner, requestId),
      ),
    ).toEqual({ conflict: "replayed" });
    expect(c.store.get(c.p.id)).toEqual(p);
    // On disk: the bug's row, then the return's, which carries the request.
    const sql = new DatabaseSync(path, { readOnly: true });
    try {
      expect(
        sql
          .prepare(
            "SELECT revision, json_extract(record,'$.work.type') type, requestId FROM history WHERE projectId=? AND revision>? ORDER BY revision",
          )
          .all(c.p.id, at)
          .map((r) => ({ ...r })),
      ).toEqual([
        { revision: at + 1, type: "create", requestId: null },
        { revision: at + 2, type: "return", requestId },
      ]);
    } finally {
      sql.close();
    }
  } finally {
    c.store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a refused part of a composed write leaves nothing behind (B60)", async () => {
  const dir = temp();
  const path = join(dir, "catalog.sqlite");
  const c = await catalog(path);
  const sql = new DatabaseSync(path);
  try {
    // The work sits in a lane the owner added, which its bug takes on.
    const prefs = c.store.preferences();
    const lane = crypto.randomUUID();
    c.store.configure({
      ...prefs,
      lanes: [...prefs.lanes, { id: lane, name: "Soon", color: "#218467" }],
    });
    const id = crypto.randomUUID();
    c.write(issue("Garage selection", { lane }), owner, id);
    c.write({ type: "claim", id, worker: builder }, asBuilder);
    const verify = crypto.randomUUID();
    c.write({ type: "review", id, note: "Ready", release: true }, asBuilder, verify);
    const before = c.store.get(c.p.id) as Project;
    const rows = () =>
      sql.prepare("SELECT count(*) n FROM history WHERE projectId=?").get(c.p.id)?.n;
    const bug = crypto.randomUUID();
    const fail: WorkInput = {
      type: "return",
      id,
      note: "The list is empty on a clean profile",
      request: verify,
      bug: { id: bug, title: "Empty provider list" },
    };
    const requestId = crypto.randomUUID();

    // The definitions lose that lane behind the app's back. The bug is checked
    // against them like any create, and the return goes with it.
    const saved = String(sql.prepare("SELECT record FROM definitions").get()?.record);
    sql
      .prepare("UPDATE definitions SET record=?")
      .run(JSON.stringify({ ...JSON.parse(saved), lanes: prefs.lanes }));
    expect(() => c.write(fail, owner, requestId)).toThrow(Conflict);
    expect(c.store.get(c.p.id)).toEqual(before);
    expect(rows()).toBe(before.revision);

    // The bug's row is written, then the return's is refused: neither stays.
    sql.prepare("UPDATE definitions SET record=?").run(saved);
    sql.exec(`CREATE TRIGGER refuse BEFORE INSERT ON history
      WHEN json_extract(new.record,'$.work.type')='return' BEGIN SELECT RAISE(ABORT,'refused'); END;`);
    expect(() => c.write(fail, owner, requestId)).toThrow("refused");
    expect(c.store.get(c.p.id)).toEqual(before);
    expect(rows()).toBe(before.revision);
    expect(openOn(before, id).map((r) => r.id)).toEqual([verify]);

    // Nothing used the request ID: the same Fail now goes through whole.
    sql.exec("DROP TRIGGER refuse");
    const after = c.write(fail, owner, requestId);
    expect(after.history.slice(before.revision).map((e) => e.work?.type)).toEqual([
      "create",
      "return",
    ]);
    expect(workspace(after).items.get(bug)).toMatchObject({ lane, parent: id, found: verify });
  } finally {
    sql.close();
    c.store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a v22 catalog opens at 23 with nothing converted (B60)", async () => {
  const dir = temp();
  const path = join(dir, "catalog.sqlite");
  const c = await catalog(path);
  const worker = { kind: "Human", name: "Owner" } as const;
  // Work from before requests, on the owner's own path: a review waiting on a
  // named agent reviewer, a review sent back, and a hold.
  const reviewed = crypto.randomUUID();
  c.write(
    issue("Garage selection", { reviewer: { kind: "Agent", name: "Coordinator" } }),
    owner,
    reviewed,
  );
  c.write({ type: "claim", id: reviewed, worker });
  c.write({ type: "review", id: reviewed, note: "Ready", candidate: "8c1941c", release: true });
  const sent = crypto.randomUUID();
  c.write(issue("Battery"), owner, sent);
  c.write({ type: "claim", id: sent, worker });
  c.write({ type: "review", id: sent, note: "Ready", release: true });
  c.write({ type: "return", id: sent, note: "Add a test" });
  const held = crypto.randomUUID();
  c.write(issue("Wiring"), owner, held);
  c.write({ type: "hold", id: held, reason: "Waiting for parts" });
  const original = c.store.get(c.p.id) as Project;
  c.store.close();
  try {
    const old = new DatabaseSync(path);
    old.exec("PRAGMA user_version=22");
    const before = dump(old);
    old.close();
    expect(JSON.stringify(before)).not.toMatch(/raise|resolve|heldFor|"check"/);

    const upgraded = await openCatalog(path);
    try {
      const p = upgraded.get(c.p.id) as Project;
      expect(p).toEqual(original);
      expect(requests(p).size).toBe(0);
      const items = workspace(p).items;
      expect(items.get(reviewed)).toMatchObject({ stage: "Review", candidate: "8c1941c" });
      expect(items.get(reviewed)?.check).toBeUndefined();
      expect(returned(p).get(sent)).toMatchObject({ by: "Owner" });
      expect(items.get(held)).toMatchObject({ hold: "Waiting for parts" });
      expect(items.get(held)?.heldFor).toBeUndefined();
    } finally {
      upgraded.close();
    }
    // Only the version moved. The v22 catalog was saved first.
    const after = new DatabaseSync(path, { readOnly: true });
    try {
      expect(after.prepare("PRAGMA user_version").get()?.user_version).toBe(23);
      expect(dump(after)).toEqual(before);
    } finally {
      after.close();
    }
    const backups = readdirSync(`${path}.backups`).filter((n) => n.includes("-migration-"));
    expect(backups).toHaveLength(1);
    const manifest = readFileSync(join(`${path}.backups`, backups[0] as string, "manifest.json"));
    expect(JSON.parse(manifest.toString())).toMatchObject({ schema: 22 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a v23 backup with answered requests restores and inspects clean (B60)", async () => {
  const dir = temp();
  const path = join(dir, "catalog.sqlite");
  const c = await catalog(path);
  const { doc } = settle(c);
  const original = c.store.get(c.p.id) as Project;
  c.store.close();
  try {
    const saved = await saveBackup(path);
    const manifest = readFileSync(join(saved, "manifest.json"));
    expect(JSON.parse(manifest.toString())).toMatchObject({ format: 1, schema: 23 });
    // Restoring inspects the copy: its schema, integrity and every artifact it names.
    const restored = join(dir, "restored");
    restoreBackup(saved, restored);
    const reopened = await openCatalog(join(restored, "catalog.sqlite"));
    try {
      const p = reopened.get(c.p.id) as Project;
      expect(p).toEqual(original);
      expect([...requests(p).values()].map((r) => [r.kind, r.resolution?.outcome])).toEqual([
        ["decide", "answered"],
        ["verify", "failed"],
        ["verify", "passed"],
      ]);
      expect(workspace(p).documents.get(doc)).toMatchObject({ kind: "Decision" });
    } finally {
      reopened.close();
    }
    // A catalog already at 23 opens without another backup.
    expect(existsSync(join(restored, "catalog.sqlite.backups"))).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("inspect flags a missing kept artifact (B60)", async () => {
  const dir = temp();
  const path = join(dir, "catalog.sqlite");
  const c = await catalog(path);
  const id = crypto.randomUUID();
  c.write(issue("Garage selection"), owner, id);
  const p = c.store.get(c.p.id) as Project;
  const item = workspace(p).items.get(id);
  c.store.close();
  const sql = new DatabaseSync(path);
  try {
    const image = (content: string) => {
      const bytes = Buffer.from(content);
      return { bytes, key: createHash("sha256").update(bytes).digest("hex") };
    };
    /** Appends an entry as B61 will write it: the contract already reserves its shape. */
    const append = (work: object) => {
      const revision =
        Number(sql.prepare("SELECT revision FROM project WHERE id=?").get(p.id)?.revision) + 1;
      const after = p.history.at(-1)?.after;
      const record = event.parse({
        actor: "Owner",
        at: now.toISOString(),
        before: after,
        after,
        revision,
        work: { ...work, item: { ...item, revision } },
      });
      sql
        .prepare("INSERT INTO history VALUES(?,?,?,NULL,NULL)")
        .run(p.id, revision, JSON.stringify(record));
      sql.prepare("UPDATE project SET revision=? WHERE id=?").run(revision, p.id);
    };
    const artifacts = join(dir, "artifacts");
    mkdirSync(artifacts);

    // An image the owner kept from a request.
    const kept = image("synthetic after");
    append({
      type: "keep",
      kept: {
        request: crypto.randomUUID(),
        folder: "DE",
        name: "after.png",
        artifact: kept.key,
        type: "png",
      },
    });
    await expect(saveBackup(path)).rejects.toThrow("Missing image artifact");
    writeFileSync(join(artifacts, kept.key), kept.bytes);
    await saveBackup(path);

    // Images a resolution names.
    const shown = image("synthetic before");
    append({
      type: "comment",
      note: "Seen",
      resolve: [
        {
          id: crypto.randomUUID(),
          outcome: "answered",
          artifacts: [{ key: shown.key, type: "png" }],
        },
      ],
    });
    await expect(saveBackup(path)).rejects.toThrow("Missing image artifact");
    writeFileSync(join(artifacts, shown.key), shown.bytes);
    restoreBackup(await saveBackup(path), join(dir, "restored"));
    sql.close();
    // The catalog reads both entries.
    const store = await openCatalog(path);
    try {
      expect(
        store
          .get(p.id)
          ?.history.slice(-2)
          .map((e) => e.work?.type),
      ).toEqual(["keep", "comment"]);
    } finally {
      store.close();
    }
  } finally {
    if (sql.isOpen) sql.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the export lists each request in plain words (B60)", async () => {
  const dir = temp();
  const c = await catalog(join(dir, "catalog.sqlite"));
  settle(c);
  // An open question, and a review a named agent approved on to the owner.
  const wiring = crypto.randomUUID();
  c.write(issue("Wiring"), owner, wiring);
  c.write(
    {
      type: "ask",
      id: wiring,
      kind: "decide",
      decide: question("Which connector, *JST* or Molex?"),
    },
    asBuilder,
  );
  const audited = crypto.randomUUID();
  c.write(issue("Firmware", { reviewer: { kind: "Agent", name: "Coordinator" } }), owner, audited);
  c.write({ type: "claim", id: audited, worker: builder }, asBuilder);
  const review = crypto.randomUUID();
  c.write({ type: "review", id: audited, note: "Ready", release: true }, asBuilder, review);
  c.write({ type: "answer", id: audited, request: review, outcome: "approved" }, asCoordinator);
  c.store.close();
  try {
    await exportCatalog(dir, join(dir, "export"));
    const lines = readFileSync(join(dir, "export", "projects.md"), "utf8")
      .split("\n")
      .filter((line) => line.startsWith("    request · "));
    const builder = "Builder (agent, one)";
    expect(lines).toEqual([
      `    request · Decide on DE-1 · raised by ${builder} at v4 · asks "Which provider first?" · answered by Owner at v6, chose "Fastest"`,
      `    request · Verify on DE-1 · raised by ${builder} at v7 · failed by Owner at v9, filed bug DE-2`,
      `    request · Verify on DE-1 · raised by ${builder} at v11 · passed by Owner at v14, added follow-ups DE-3, closed bugs DE-2`,
      `    request · Decide on DE-4 · raised by ${builder} at v16 · asks "Which connector, *JST* or Molex?" · open`,
      `    request · Review on DE-5 for Coordinator · raised by ${builder} at v19 · approved by Coordinator (agent, one) at v20, passed on to the owner's Verify`,
      `    request · Verify on DE-5 · raised by Coordinator (agent, one) at v20 on approving a Review · open`,
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("answering twice, or an ended request, is refused (B60)", () => {
  const { act, deliver } = bench();
  const id = act(issue("Garage selection", { reviewer: { kind: "Agent", name: "Coordinator" } }));
  const ask = act({ type: "ask", id, kind: "decide", decide: question("Which?") }, asBuilder);
  act({ type: "answer", id, request: ask, outcome: "dismissed" });
  const invalid = { reason: "invalid" };
  expect(refusal(() => act({ type: "answer", id, request: ask, outcome: "dismissed" }))).toEqual(
    invalid,
  );
  const review = deliver(id);
  act({ type: "return", id, note: "Not yet" });
  expect(
    refusal(() => act({ type: "answer", id, request: review, outcome: "approved" }, asCoordinator)),
  ).toEqual(invalid);
  // A request on another item, a Verify answered with `answer`, or a Decide with `close`.
  const plain = act(issue("Provider list"));
  const verify = deliver(plain);
  expect(
    refusal(() => act({ type: "answer", id: plain, request: verify, outcome: "approved" })),
  ).toEqual(invalid);
  expect(refusal(() => act({ type: "answer", id, request: verify, outcome: "approved" }))).toEqual(
    invalid,
  );
  const later = act(
    { type: "ask", id: plain, kind: "decide", decide: question("Which?") },
    asBuilder,
  );
  expect(refusal(() => act({ type: "close", id: plain, request: later }))).toEqual(invalid);
  act({ type: "close", id: plain, request: verify });
  expect(refusal(() => act({ type: "close", id: plain, request: verify }))).toEqual(invalid);
});

test("a Decide raised on an agent's task lands on the owner's work above it (B60)", () => {
  const { act, item, last, request } = bench();
  const id = act(issue("Garage selection"));
  act({ type: "claim", id, worker: builder }, asBuilder);
  const task = act(
    { type: "create", fields: { kind: "Subtask", title: "Step", parent: id } },
    asBuilder,
  );
  const ask = act(
    { type: "ask", id: task, kind: "decide", blocks: true, decide: question("Which first?") },
    asBuilder,
  );
  expect(last()?.work).toMatchObject({
    type: "ask",
    item: { id },
    raise: { about: task, blocks: true },
  });
  expect(request(ask)?.on).toBe(id);
  expect(item(id)?.heldFor).toBe(ask);
  expect(item(task)?.hold).toBeUndefined();
});

test("legacy reviews, holds and returns read as before (B60)", () => {
  const { state, act, item, last, request } = bench();
  // Work moved into Review by hand, or reviewed on the owner's own path, opens nothing.
  const manual = act(issue("Manual"));
  act({ type: "edit", id: manual, fields: { kind: "Issue", title: "Manual", stage: "Review" } });
  const owned = act(issue("Owned"));
  act({ type: "claim", id: owned, worker: { kind: "Human", name: "Owner" } });
  act({ type: "review", id: owned, note: "Done it myself" });
  expect(last()?.work).not.toHaveProperty("raise");
  for (const id of [manual, owned]) {
    expect(openOn(state.p, id)).toEqual([]);
    expect(item(id)?.check).toBeUndefined();
  }
  // An owner's hold has no question behind it, and a plain return reads as B73.
  act({ type: "hold", id: manual, reason: "Not merged" });
  expect(item(manual)?.heldFor).toBeUndefined();
  act({ type: "unhold", id: manual });
  act({ type: "return", id: manual, note: "Changes requested: add a test" });
  expect(last()?.work).not.toHaveProperty("resolve");
  expect(returned(state.p).get(manual)).toMatchObject({ by: "Owner" });
  act({ type: "close", id: owned });
  expect(last()?.work).not.toHaveProperty("unchecked");
  // An agent's own task closes on its review with no request (B59).
  const work = act(issue("Garage selection"));
  act({ type: "claim", id: work, worker: builder }, asBuilder);
  const task = act(
    { type: "create", fields: { kind: "Subtask", title: "Step", parent: work } },
    asBuilder,
  );
  act({ type: "review", id: task, note: "Done" }, asBuilder);
  expect(item(task)?.stage).toBe("Done");
  expect(last()?.work).not.toHaveProperty("raise");
  // A legacy review's next review opens a Verify.
  act({ type: "claim", id: manual, worker: builder }, asBuilder);
  const verify = act({ type: "review", id: manual, note: "Ready" }, asBuilder);
  expect(request(verify)?.kind).toBe("verify");
});
