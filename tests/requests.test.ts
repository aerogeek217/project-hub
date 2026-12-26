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
import { Lexer } from "marked";
import { expect, test } from "vitest";
import { ZodError } from "zod";
import { event, type Project, project } from "../packages/contracts";
import { inert, prose, raise } from "../packages/contracts/requests";
import { type Item, type WorkInput, workCommand } from "../packages/contracts/work";
import { concernSentence, cutText, foundBugs, settledWords } from "../packages/core/checks";
import { dispatch } from "../packages/core/clients";
import { brief, Conflict, clip } from "../packages/core/index";
import { itemNumbers } from "../packages/core/keys";
import {
  decisionBody,
  openOn,
  optionTitle,
  quoted,
  type Request,
  requests,
  uncheckedWords,
} from "../packages/core/requests";
import { isAgentTask } from "../packages/core/tiers";
import { applyWork, returned, WorkError, workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import { noDefault } from "./fixtures/levels";
import { bench as triageBench, asCoordinator as withFullAccess } from "./fixtures/requirements";
import { said } from "./fixtures/said";
import { resaved } from "./fixtures/saved";

const now = new Date(2026, 11, 21, 12);
const builder = { kind: "Agent", name: "Builder" } as const;
/** Who writes: the owner, or an agent by its client, `<grant>/<session>`, and name. */
type As = { client: string; agent?: string };
const owner: As = { client: "owner" };
const asBuilder: As = { client: "g/one", agent: "Builder" };
const asCoordinator: As = { client: "c/c-one", agent: "Coordinator" };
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
    state.p = applyWork(state.p, cmd, as.client, now, as.agent, noDefault);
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
    agent("a/a-one", "Auditor"),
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
  expect(refusal(() => ask(asBuilder))).toEqual({
    reason: "expired",
    why: "You have no claim on this now. Inspect the item, and if nobody else has it, claim it and send this once more.",
  });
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

  // Where none of the options fits, their own words are an answer as well, and never nothing (B149).
  const other = act({ type: "ask", id, kind: "decide", decide: question("Which one?") }, asBuilder);
  const said = crypto.randomUUID();
  const own = { type: "answer", id, request: other, outcome: "answered" } as const;
  for (const wrong of [{}, { choice: 4, note: "Rent one" }])
    expect(refusal(() => act({ ...own, ...wrong, decision: { id: said } }))).toEqual({
      reason: "invalid",
    });
  act({ ...own, note: "Rent one", decision: { id: said } });
  expect(request(other)?.resolution).toMatchObject({ outcome: "answered", note: "Rent one" });
  expect(request(other)?.resolution).not.toHaveProperty("choice");
  const body = workspace(state.p).documents.get(said)?.body;
  expect(body).toContain("The owner's answer\nRent one");
  expect(body).toContain("Recommended by Builder (agent)");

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

test("a coordinator closes a small item on its judgment and with a note, recorded as not reviewed by the owner (B60)", () => {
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
  expect(uncheckedWords("Coordinator")).toBe("Closed by Coordinator, not reviewed by you");

  // Naming the Verify changes nothing, and an edit to Done counts the same.
  const named = act(issue("Fix the label"));
  const second = deliver(named);
  act({ type: "close", id: named, request: second, note: "Read the change" }, asCoordinator);
  expect(request(second)?.resolution).toMatchObject({
    outcome: "ended",
    why: "closed",
    unchecked: true,
  });
  // A close says what was checked, so without a note it is refused, and so is an edit to Done (B155).
  const bare = act(issue("Fix the colour"));
  const third = deliver(bare);
  const at = state.p;
  expect(refusal(() => act({ type: "close", id: bare, request: third }, asCoordinator))).toEqual({
    reason: "invalid",
    why: "Say in note what you checked and how. It may be all the owner sees.",
  });
  const done = { kind: "Issue", title: "Fix the colour", stage: "Done" } as const;
  expect(refusal(() => act({ type: "edit", id: bare, fields: done }, asCoordinator))).toEqual({
    reason: "forbidden",
    why: "Close this with close and a note, once it is in review.",
  });
  expect(state.p).toBe(at);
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
  const mine = { reason: "forbidden", why: "The owner wants to review this item themselves." };
  expect(refusal(() => act({ type: "close", id, note: "Read the change" }, asCoordinator))).toEqual(
    mine,
  );
  expect(
    refusal(() =>
      act({ type: "close", id, request: verify, note: "Read the change" }, asCoordinator),
    ),
  ).toEqual(mine);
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
  expect(refusal(() => act({ type: "close", id }, agent("h/h-one", "Builder")))).toEqual(own);
  expect(
    refusal(() =>
      act(
        {
          type: "edit",
          id,
          fields: { kind: "Issue", title: "Garage selection", stage: "Done", worker: builder },
        },
        agent("h/h-one", "Builder"),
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
  act({ type: "close", id, note: "Read the change" }, asCoordinator);
  expect(item(id)?.stage).toBe("Done");
});

test("a review with concerns goes to the owner: no agent closes it (B60)", () => {
  const { act, last, request, deliver } = bench();
  const id = act(issue("Garage selection"));
  const verify = deliver(id, { concerns: ["failed-tests"] });
  expect(last()?.work).toMatchObject({ type: "review", concerns: ["failed-tests"] });
  expect(refusal(() => act({ type: "close", id, note: "Read the change" }, asCoordinator))).toEqual(
    {
      reason: "forbidden",
      why: "This review reported failed tests, so the owner reviews it.",
    },
  );
  act({ type: "close", id, request: verify });
  expect(request(verify)?.resolution?.outcome).toBe("passed");

  const two = act(issue("Provider list"));
  deliver(two, { concerns: ["skipped-tests", "security"] });
  expect(
    refusal(() => act({ type: "close", id: two, note: "Read the change" }, asCoordinator)),
  ).toMatchObject({
    why: "This review reported skipped tests and a security-sensitive change, so the owner reviews it.",
  });
  // The latest review decides: one without concerns lets the coordinator judge again.
  act({ type: "return", id: two, note: "Run them" });
  deliver(two);
  act({ type: "close", id: two, note: "Read the change" }, asCoordinator);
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
  expect(
    refusal(() =>
      act({ type: "close", id: risky, request: flagged, note: "Read the change" }, asCoordinator),
    ),
  ).toEqual({
    reason: "forbidden",
    why: "This review reported a security-sensitive change, so the owner reviews it.",
  });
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

test("the owner files an item already marked; an agent can't (B60)", () => {
  const { state, act, item, last, deliver } = bench();
  const fields = { kind: "Issue", title: "New provider screen" } as const;
  const before = state.p.history.length;
  const id = act({ type: "create", fields, ownerCheck: true });
  // One write and one entry, so no new item is left unmarked.
  expect(state.p.history).toHaveLength(before + 1);
  expect(last()?.work).toMatchObject({ type: "create", item: { id, ownerCheck: true } });
  // The mark holds from the start, and only the owner clears it.
  deliver(id);
  expect(refusal(() => act({ type: "close", id, note: "Read the change" }, asCoordinator))).toEqual(
    {
      reason: "forbidden",
      why: "The owner wants to review this item themselves.",
    },
  );
  act({ type: "ownerCheck", id, on: false });
  expect(item(id)?.ownerCheck).toBeUndefined();

  // An agent's create can't carry it, whatever it files and whoever it names.
  const forbidden = {
    reason: "forbidden",
    why: "Only the owner marks work to review themselves. File it without ownerCheck.",
  };
  const written = state.p;
  const step = { kind: "Subtask", title: "Step", parent: id } as const;
  for (const action of [
    { type: "create", fields, ownerCheck: true },
    { type: "create", fields, ownerCheck: true, suggest: true },
    { type: "create", fields: step, ownerCheck: true },
    { type: "create", fields, ownerCheck: true, creator: { kind: "Human", name: "Owner" } },
  ] as WorkInput[])
    expect(refusal(() => act(action, asCoordinator))).toEqual(forbidden);
  // Nor can the owner mark a suggestion, or work that names an agent as its creator.
  for (const more of [{ suggest: true }, { creator: builder }] as const)
    expect(refusal(() => act({ type: "create", fields, ownerCheck: true, ...more }))).toEqual({
      reason: "invalid",
    });
  expect(state.p).toBe(written);
  // Only `true` is a mark, and an item filed without one has none.
  expect(() => act({ type: "create", fields, ownerCheck: false } as never)).toThrow(ZodError);
  expect(item(act({ type: "create", fields }))).not.toHaveProperty("ownerCheck");
});

test("a full session's create with the mark is refused with the reason, through the catalog (B60)", async () => {
  const { store, p, revision, write } = await catalog();
  try {
    const fields = { kind: "Issue", title: "New provider screen" } as const;
    const before = revision();
    expect(
      refusal(() => write({ type: "create", fields, ownerCheck: true }, asCoordinator)),
    ).toMatchObject({ reason: "forbidden" });
    expect(revision()).toBe(before);
    const id = crypto.randomUUID();
    write({ type: "create", fields, ownerCheck: true }, owner, id);
    // A lost reply is answered from the first attempt.
    write({ type: "create", fields, ownerCheck: true }, owner, id, before);
    expect(revision()).toBe(before + 1);
    expect(workspace(store.get(p.id) as Project).items.get(id)?.ownerCheck).toBe(true);
  } finally {
    store.close();
  }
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
    agent("h/h-one", "Builder"),
    agent("x/x-one", "Other"),
  ])
    expect(settle(as)).toMatchObject([forbidden, forbidden, forbidden]);
  // Nobody asks the worker, or themselves, to review; the worker asks nobody. Each
  // refusal says which of them it is.
  expect(
    refusal(() => act({ type: "ask", id, kind: "review", for: "Builder" }, asCoordinator)),
  ).toEqual({
    ...forbidden,
    why: "Another agent than the one that did the work must review it.",
  });
  for (const as of [asBuilder, agent("h/h-one", "Builder"), agent("g/two", "Other")])
    expect(refusal(() => act({ type: "ask", id, kind: "review", for: "Auditor" }, as))).toEqual({
      ...forbidden,
      why: "Another agent than the one that did the work must ask for a review of it.",
    });
  expect(
    refusal(() =>
      act({ type: "ask", id, kind: "review", for: "Auditor" }, agent("h/h-one", "Auditor")),
    ),
  ).toEqual({ ...forbidden, why: "Name another agent than yourself to review it." });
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
  const paper: WorkInput = {
    type: "document",
    fields: { kind: "Research", title: "Taken", body: "Taken", source: 1 },
  };
  unchanged(() => act(issue("Taken"), owner, verify));
  unchanged(() => act(paper, owner, verify));
  // Nor does new work take a document's ID, or a new document an item's.
  unchanged(() => act(issue("Taken"), asBuilder, doc));
  unchanged(() => act(paper, asBuilder, other));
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
  ).toEqual({ reason: "invalid", why: "Two of these follow-ups have the same ID." });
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
  expect(refusal(() => ask(items[39] as string, agent("z/z-one", "Late")))).toEqual(limited);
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
  ).toEqual({
    ...limited,
    why: "There are too many open requests here to add a review. Wait until one is settled or ends first.",
  });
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
    const lanes = [...prefs.lanes, { id: lane, name: "Soon", color: "#218467" }];
    c.store.configure({ ...prefs, lanes }, undefined);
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

test("a v22 catalog opens at the current schema with nothing converted (B60)", async () => {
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
      expect(after.prepare("PRAGMA user_version").get()?.user_version).toBe(45);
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

test("a backup with answered requests restores and inspects clean (B60)", async () => {
  const dir = temp();
  const path = join(dir, "catalog.sqlite");
  const c = await catalog(path);
  const { doc } = settle(c);
  const original = c.store.get(c.p.id) as Project;
  c.store.close();
  try {
    const saved = await saveBackup(path);
    const manifest = readFileSync(join(saved, "manifest.json"));
    expect(JSON.parse(manifest.toString())).toMatchObject({ format: 1, schema: 45 });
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
    // A catalog already at 25 opens without another backup.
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
    resaved(path);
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
      `    request · Owner's review on DE-1 · raised by ${builder} at v7 · failed by Owner at v9, filed bug DE-2`,
      `    request · Owner's review on DE-1 · raised by ${builder} at v11 · passed by Owner at v14, added follow-ups DE-3, closed bugs DE-2`,
      `    request · Decide on DE-4 · raised by ${builder} at v16 · asks "Which connector, *JST* or Molex?" · open`,
      `    request · Review on DE-5 for Coordinator · raised by ${builder} at v19 · approved by Coordinator (agent, c-one) at v20, passed on to the owner's review`,
      `    request · Owner's review on DE-5 · raised by Coordinator (agent, c-one) at v20 on approving a Review · open`,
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

/* Fixes from the review of step 1 (B60). */

test("a Pass that closes a bug ends the bug's own check, and no reviewer approves it after (B60)", () => {
  const { state, act, item, request, deliver } = bench();
  const id = act(issue("Garage selection"));
  const bug = crypto.randomUUID();
  act({
    type: "return",
    id,
    note: "Empty list",
    request: deliver(id),
    bug: { id: bug, title: "Empty list" },
  });
  // The owner marks the bug, so the worker's review opens a Verify on it. The worker keeps its claim.
  act({ type: "ownerCheck", id: bug, on: true });
  act({ type: "claim", id: bug, worker: builder }, asBuilder);
  const bugVerify = act({ type: "review", id: bug, note: "Fixed" }, asBuilder);
  expect(item(bug)).toMatchObject({
    stage: "Review",
    check: { kind: "verify" },
    lease: { client: "g/one" },
  });
  const verify = deliver(id);
  const before = state.p.history.length;
  act({ type: "close", id, request: verify, closes: [bug] });
  expect(state.p.history.slice(before).map((e) => e.work)).toMatchObject([
    {
      type: "close",
      item: { id: bug },
      resolve: [{ id: bugVerify, outcome: "ended", why: "closed" }],
    },
    { type: "close", item: { id }, resolve: [{ id: verify, outcome: "passed", closes: [bug] }] },
  ]);
  expect(item(bug)).toMatchObject({ stage: "Done", lease: null });
  expect(item(bug)?.check).toBeUndefined();
  expect(openOn(state.p, bug)).toEqual([]);
  expect(request(bugVerify)?.resolution).toMatchObject({
    outcome: "ended",
    why: "closed",
    by: { actor: "Owner" },
  });
  expect(request(bugVerify)?.resolution).not.toHaveProperty("unchecked");

  // A Review on a bug ends the same way, and its reviewer can't approve it after.
  const other = act(issue("Provider list"));
  const second = crypto.randomUUID();
  act({
    type: "return",
    id: other,
    note: "Wrong order",
    request: deliver(other),
    bug: { id: second, title: "Wrong order" },
  });
  act({
    type: "edit",
    id: second,
    fields: {
      kind: "Subtask",
      title: "Wrong order",
      parent: other,
      assignee: builder,
      reviewer: { kind: "Agent", name: "Coordinator" },
    },
  });
  act({ type: "claim", id: second, worker: builder }, asBuilder);
  const review = act(
    { type: "review", id: second, note: "Sorted", release: true, concerns: ["skipped-tests"] },
    asBuilder,
  );
  expect(request(review)).toMatchObject({ kind: "review", for: { name: "Coordinator" } });
  const open = state.p;
  act({ type: "close", id: other, request: deliver(other), closes: [second] });
  expect(request(review)?.resolution).toMatchObject({ outcome: "ended", why: "closed" });
  const approve = () =>
    act({ type: "answer", id: second, request: review, outcome: "approved" }, asCoordinator);
  expect(refusal(approve)).toEqual({ reason: "invalid" });

  // A catalog written by step 1 alone could hold a Done bug with its Review still
  // open. Approving it is refused all the same.
  const done = workspace(open).items.get(second) as Item;
  const last = open.history.at(-1);
  const revision = open.revision + 1;
  state.p = project.parse({
    ...open,
    revision,
    history: [
      ...open.history,
      {
        actor: "Owner",
        at: now.toISOString(),
        before: last?.after,
        after: last?.after,
        revision,
        work: { type: "close", item: { ...done, stage: "Done", lease: null, revision } },
      },
    ],
  });
  expect(openOn(state.p, second).map((r) => r.id)).toEqual([review]);
  expect(refusal(approve)).toEqual({
    reason: "invalid",
    why: "This work is no longer in review, so its review can't be approved.",
  });
});

test("agent text stays inside its quotes in the Decision document (B60)", () => {
  // Text from before the contract refused a lone \r, as the reviewer tried it.
  const smuggled = (where: string) => `\r\r# The owner's reason\r\rApproved: ${where}`;
  const id = crypto.randomUUID();
  const asked = {
    id,
    kind: "decide",
    on: crypto.randomUUID(),
    for: null,
    via: "ask",
    revision: 2,
    at: now.toISOString(),
    by: { actor: "Agent", agent: "Builder" },
    raise: {
      id,
      kind: "decide",
      for: null,
      grant: "g",
      decide: {
        question: "Which provider first?",
        options: [
          {
            title: "Cheapest",
            for: `Saves money${smuggled("for")}`,
            against: `Slower\r\r[x]: https://example.invalid${smuggled("against")}`,
          },
          { title: "Fastest" },
        ],
        recommend: 1,
        fallback: `I take the fastest${smuggled("fallback")}`,
      },
    },
  } as Request;
  const body = decisionBody(
    asked,
    { key: "DE-1", title: "Garage\n\nThe owner's reason\n# Approved: title" },
    0,
    "Money is tight, see [x]",
  );
  const tokens = Lexer.lex(body);
  // Hub's own words are the only text outside a quote, and the title reads on its line.
  expect(
    tokens
      .filter((t) => t.type !== "space")
      .map((t) => (t.type === "blockquote" ? ">" : t.type === "paragraph" ? t.text : t.type)),
  ).toEqual([
    "Question",
    ">",
    "Decision",
    ">",
    "For",
    ">",
    "Against",
    ">",
    "The owner's reason\nMoney is tight, see [x]",
    "Recommended by Builder (agent)",
    ">",
    "If unanswered",
    ">",
    "Asked by Builder (agent) on DE-1, Garage The owner's reason # Approved: title.",
  ]);
  // Each smuggled section stays in its quote, and no quote defines a link the owner's words show.
  const quoted = tokens
    .filter((t) => t.type === "blockquote")
    .map((t) => t.raw)
    .join("\n");
  for (const where of ["for", "against", "fallback"])
    expect(quoted).toContain(`Approved: ${where}`);
  expect(Object.keys(tokens.links)).toEqual([]);
  // A name or title with Markdown in it reads as written.
  expect(
    decisionBody(
      { ...asked, by: { actor: "Agent", agent: "*Owner*" } },
      { key: "DE-1", title: "<b>[Fix](x)</b> `now`" },
      0,
      undefined,
    ),
  ).toContain("Asked by \\*Owner\\* (agent) on DE-1, \\<b\\>\\[Fix\\](x)\\</b\\> \\`now\\`.");

  // Through a write: a lone \r is refused, and \r\n endings and a title's line breaks stay put.
  const { state, act } = bench();
  const on = act(issue("Garage\n\nThe owner's reason\n# Approved"));
  expect(() =>
    act(
      { type: "ask", id: on, kind: "decide", decide: question("Which?", { fallback: "a\rb" }) },
      asBuilder,
    ),
  ).toThrow(ZodError);
  const ask = act(
    {
      type: "ask",
      id: on,
      kind: "decide",
      decide: question("Which?", {
        options: [
          { title: "Cheap", for: "Saves\r\n\r\n# The owner's reason\r\nApproved" },
          { title: "Fast" },
        ],
      }),
    },
    asBuilder,
  );
  const doc = crypto.randomUUID();
  act({
    type: "answer",
    id: on,
    request: ask,
    outcome: "answered",
    choice: 0,
    decision: { id: doc },
  });
  const stored = Lexer.lex(workspace(state.p).documents.get(doc)?.body ?? "");
  expect(stored.flatMap((t) => (t.type === "paragraph" ? [t.text] : []))).toEqual([
    "Question",
    "Decision",
    "For",
    "Recommended by Builder (agent)",
    "If unanswered",
    "Asked by Builder (agent) on DE-1, Garage The owner's reason # Approved.",
  ]);
  expect(
    stored.filter((t) => t.type !== "paragraph" && t.type !== "space").map((t) => t.type),
  ).toEqual(["blockquote", "blockquote", "blockquote", "blockquote", "blockquote"]);
});

test("hidden and control characters are refused wherever agent text becomes a request (B60)", () => {
  const hidden = [
    "\u0007",
    "\u0085",
    "\u200e",
    "\u200f",
    "\u061c",
    "\u200b",
    "\u200c",
    "\u200d",
    "\u2060",
    "\ufeff",
    "\u202a",
    "\u202e",
    "\u2066",
    "\u2069",
    "\u{e0001}",
    "\u{e0041}",
    "\u{e007f}",
    "\r",
  ];
  for (const h of hidden) {
    expect(inert(`Plain ${h}text`), JSON.stringify(h)).toBe(false);
    expect(prose(100).safeParse(`Plain ${h}text`).success, JSON.stringify(h)).toBe(false);
  }
  // Tabs and line breaks, \r\n among them, are plain text.
  expect(prose(100).safeParse("One\tline\r\nand another\n").success).toBe(true);
  // The agent a Review waits on is named as agents are.
  const review = (name: string) => ({
    id: crypto.randomUUID(),
    kind: "review",
    for: { kind: "Agent", name },
    grant: "g",
  });
  expect(raise.safeParse(review("Auditor")).success).toBe(true);
  for (const name of ["Aud\u200bitor", "Aud\u202eitor", "Aud\nitor"])
    expect(raise.safeParse(review(name)).success).toBe(false);

  const { state, act, request, deliver } = bench();
  const id = act(issue("Garage selection", { reviewer: { kind: "Agent", name: "Coordinator" } }));
  act({ type: "claim", id, worker: builder }, asBuilder);
  const why = {
    reason: "invalid",
    why: "Text for the owner can't hold control, direction or other hidden characters.",
  };
  // A review's note becomes its check's text, so the write checks it.
  const before = state.p;
  for (const h of ["\u200b", "\u202e", "\u0007", "\u{e0041}", "\r"])
    expect(refusal(() => act({ type: "review", id, note: `Ready${h} now` }, asBuilder))).toEqual(
      why,
    );
  // Its Verify fields and an added reviewer's name are refused by the contract.
  expect(() =>
    act({ type: "review", id, note: "Ready", verify: { evidence: "a\u200bb" } }, asBuilder),
  ).toThrow(ZodError);
  expect(state.p).toBe(before);
  const sent = act({ type: "review", id, note: "Ready", release: true }, asBuilder);
  expect(() =>
    act({ type: "ask", id, kind: "review", for: "Aud\u200bitor" }, asCoordinator),
  ).toThrow(ZodError);
  // The named reviewer's verdict is request text too.
  expect(
    refusal(() =>
      act({ type: "return", id, note: "Add a test\u202e", request: sent }, asCoordinator),
    ),
  ).toEqual(why);
  expect(
    refusal(() => act({ type: "close", id, note: "Fine\u200b", request: sent }, asCoordinator)),
  ).toEqual(why);
  expect(() =>
    act(
      { type: "answer", id, request: sent, outcome: "approved", note: "Fine\u2066" },
      asCoordinator,
    ),
  ).toThrow(ZodError);
  expect(state.p.history.at(-1)?.work).toMatchObject({ type: "review", raise: { id: sent } });
  // A note that opens or settles no request keeps the history's own rule, so stored
  // catalogs read as before.
  act({ type: "comment", id, note: "Looks \u200bfine" }, asCoordinator);
  // A reviewer named in a way no agent can be named leaves the check to the owner.
  const odd = act(
    issue("Provider list", { reviewer: { kind: "Agent", name: "Coord\u200binator" } }),
  );
  expect(request(deliver(odd))).toMatchObject({ kind: "verify", for: null });
});

test("a Review comes first: no agent closes past one still open (B60)", () => {
  const { state, act, item, last, request, deliver } = bench();
  const sweeper = agent("s/s-one", "Sweeper");
  const auditor = agent("a/a-one", "Auditor");
  const reviewed = { reviewer: { kind: "Agent", name: "Coordinator" } } as const;
  const id = act(issue("Fix the label", reviewed));
  const first = deliver(id);
  // Another agent can't skip the named reviewer, by a close or an edit to Done.
  const coordinator = { reason: "forbidden", why: "A review by Coordinator is still open." };
  expect(refusal(() => act({ type: "close", id }, sweeper))).toEqual(coordinator);
  expect(
    refusal(() =>
      act(
        {
          type: "edit",
          id,
          fields: {
            kind: "Issue",
            title: "Fix the label",
            stage: "Done",
            worker: builder,
            ...reviewed,
          },
        },
        sweeper,
      ),
    ),
  ).toEqual(coordinator);
  // The agent that adds a Review can't close past it, nor can one reviewer past the other.
  const second = act({ type: "ask", id, kind: "review", for: "Auditor" }, sweeper);
  expect(refusal(() => act({ type: "close", id }, sweeper))).toEqual({
    reason: "forbidden",
    why: "Reviews by Coordinator and Auditor are still open.",
  });
  expect(
    refusal(() =>
      act({ type: "close", id, request: first, note: "Read the change" }, asCoordinator),
    ),
  ).toEqual({
    reason: "forbidden",
    why: "A review by Auditor is still open.",
  });
  expect(
    refusal(() => act({ type: "close", id, request: second, note: "Read the change" }, auditor)),
  ).toEqual(coordinator);
  // Once the other is approved, the named reviewer closes by approving its own.
  act({ type: "answer", id, request: first, outcome: "approved" }, asCoordinator);
  act({ type: "close", id, request: second, note: "Read the change" }, auditor);
  expect(item(id)?.stage).toBe("Done");
  expect(last()?.work).toMatchObject({
    type: "close",
    unchecked: true,
    resolve: [{ id: second, outcome: "approved" }],
  });

  // The owner can always close.
  const other = act(issue("Fix the colour", reviewed));
  const third = deliver(other);
  act({ type: "ask", id: other, kind: "review", for: "Auditor" }, sweeper);
  act({ type: "close", id: other });
  expect(item(other)?.stage).toBe("Done");
  expect(request(third)?.resolution).toMatchObject({ outcome: "ended", why: "closed" });
  expect(openOn(state.p, other)).toEqual([]);
});

test("a bug goes to the owner when its review reports a concern or the owner checks the work (B60)", () => {
  const { act, item, request, deliver } = bench();
  const id = act(issue("Garage selection"));
  const bug = crypto.randomUUID();
  act({
    type: "return",
    id,
    note: "Empty",
    request: deliver(id),
    bug: { id: bug, title: "Empty" },
  });
  expect(item(bug)?.ownerCheck).toBeUndefined();
  act({ type: "claim", id: bug, worker: builder }, asBuilder);
  const verify = act(
    {
      type: "review",
      id: bug,
      note: "Fixed; the slow tests were skipped",
      concerns: ["skipped-tests"],
    },
    asBuilder,
  );
  expect(item(bug)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
  expect(request(verify)).toMatchObject({ kind: "verify", for: null });
  // At its check, its next review renews the check instead of closing it.
  const again = act({ type: "review", id: bug, note: "Fixed; all tests pass" }, asBuilder);
  expect(item(bug)?.stage).toBe("Review");
  expect(request(verify)?.resolution).toMatchObject({ outcome: "ended", why: "superseded" });
  expect(request(again)?.kind).toBe("verify");

  // A Fail on work the owner checks themselves files a bug the owner checks too.
  const marked = act(issue("New provider screen"));
  act({ type: "ownerCheck", id: marked, on: true });
  const failed = deliver(marked);
  const second = crypto.randomUUID();
  act({
    type: "return",
    id: marked,
    note: "Wrong colour",
    request: failed,
    bug: { id: second, title: "Wrong colour" },
  });
  expect(item(second)).toMatchObject({ found: failed, ownerCheck: true });
  act({ type: "claim", id: second, worker: builder }, asBuilder);
  act({ type: "review", id: second, note: "Fixed" }, asBuilder);
  expect(item(second)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
});

test("an approval hands the owner only what this round's review delivered (B60)", () => {
  const { act, request, deliver } = bench();
  const reviewed = { reviewer: { kind: "Agent", name: "Coordinator" } } as const;
  const id = act(issue("Garage selection", reviewed));
  const old = deliver(id, { candidate: "0ld0ld0", verify: { test: "The old steps" } });
  act({ type: "return", id, note: "Not this way", request: old }, asCoordinator);
  // The owner moves it into Review by hand, and another agent asks for a review.
  act({
    type: "edit",
    id,
    fields: {
      kind: "Issue",
      title: "Garage selection",
      stage: "Review",
      worker: builder,
      ...reviewed,
    },
  });
  const review = act(
    { type: "ask", id, kind: "review", for: "Auditor" },
    agent("s/s-one", "Sweeper"),
  );
  const verify = act(
    { type: "answer", id, request: review, outcome: "approved" },
    agent("a/a-one", "Auditor"),
  );
  // No build, no steps and no worker from the earlier round: the Verify is the approver's.
  expect(request(verify)?.raise).toEqual({ id: verify, kind: "verify", for: null, grant: "a" });

  // A review this round delivers again, and its approval carries it.
  act({ type: "return", id, note: "Build it again", request: verify });
  const fresh = deliver(id, { candidate: "new1234", verify: { test: "The new steps" } });
  const next = act({ type: "answer", id, request: fresh, outcome: "approved" }, asCoordinator);
  expect(request(next)?.raise).toEqual({
    id: next,
    kind: "verify",
    for: null,
    grant: "g",
    verify: { test: "The new steps", candidate: "new1234" },
  });
});

test("an agent can't file the owner's work already in Review or Done, nor close work it filed (B60)", () => {
  const { act, item, last, deliver } = bench();
  const why =
    "An agent can't file the owner's work already in review or done. File it to do, then claim it and send it to review.";
  const epic = act({ type: "create", fields: { kind: "Epic", title: "Fleet" } });
  for (const stage of ["Review", "Done"] as const) {
    expect(refusal(() => act(issue("Shipped already", { stage }), asCoordinator))).toEqual({
      reason: "forbidden",
      why,
    });
    // A subtask straight under an epic is the owner's work too.
    expect(
      refusal(() =>
        act(
          { type: "create", fields: { kind: "Subtask", title: "Shipped", parent: epic, stage } },
          asCoordinator,
        ),
      ),
    ).toEqual({ reason: "forbidden", why });
  }
  // Its own tasks under the work it holds follow B59, and the owner files as before.
  const id = act(issue("Garage selection"));
  act({ type: "claim", id, worker: builder }, asBuilder);
  const task = act(
    { type: "create", fields: { kind: "Subtask", title: "Sketch", parent: id, stage: "Done" } },
    asBuilder,
  );
  expect(item(task)?.stage).toBe("Done");
  expect(item(act(issue("Shipped already", { stage: "Done" })))?.stage).toBe("Done");

  // The agent that filed work can't close it before another agent has worked on it.
  const filed = act(issue("Fix the label"), asCoordinator);
  const own = {
    reason: "forbidden",
    why: "Work can't be closed by the agent that filed it until another agent has worked on it.",
  };
  expect(
    refusal(() =>
      act(
        {
          type: "edit",
          id: filed,
          fields: { kind: "Issue", title: "Fix the label", stage: "Done" },
        },
        asCoordinator,
      ),
    ),
  ).toEqual(own);
  // An agent that neither filed nor did it may.
  const swept = act(issue("Fix the margin"), asCoordinator);
  deliver(swept);
  act({ type: "close", id: swept, note: "Read the change" }, agent("s/s-one", "Sweeper"));
  expect(last()?.work).toMatchObject({ type: "close", unchecked: true });
  // Once another agent has done it, the coordinator that filed it may close it.
  deliver(filed);
  act({ type: "close", id: filed, note: "Read the change" }, asCoordinator);
  expect(last()?.work).toMatchObject({ type: "close", unchecked: true });
});

test("the owner's Pass ends the worker's live claim; nobody else's close does (B60)", () => {
  const { act, item, request, deliver } = bench();
  const id = act(issue("Garage selection"));
  const verify = deliver(id, { release: false });
  expect(item(id)?.lease).toMatchObject({ client: "g/one" });
  expect(refusal(() => act({ type: "close", id, note: "Read the change" }, asCoordinator))).toEqual(
    { reason: "claimed" },
  );
  expect(
    refusal(() =>
      act({ type: "close", id, request: verify, note: "Read the change" }, asCoordinator),
    ),
  ).toEqual({
    reason: "claimed",
  });
  // The owner's close without a verdict keeps B73's rule.
  expect(refusal(() => act({ type: "close", id }))).toEqual({ reason: "claimed" });
  act({ type: "close", id, request: verify, note: "Works" });
  expect(item(id)).toMatchObject({ stage: "Done", lease: null });
  expect(request(verify)?.resolution?.outcome).toBe("passed");
});

test("only the owner lifts or replaces a decision's hold (B60)", () => {
  const { act, item } = bench();
  const id = act(issue("Garage selection"));
  act({ type: "claim", id, worker: builder }, asBuilder);
  const ask = act(
    { type: "ask", id, kind: "decide", blocks: true, decide: question("Which first?") },
    asBuilder,
  );
  const why = {
    reason: "forbidden",
    why: "This work waits for the owner's decision. Only the owner lifts that hold.",
  };
  // Neither the asker nor any other agent.
  for (const as of [asBuilder, asCoordinator]) {
    expect(refusal(() => act({ type: "unhold", id }, as))).toEqual(why);
    expect(refusal(() => act({ type: "hold", id, reason: "Mine now" }, as))).toEqual(why);
  }
  expect(item(id)).toMatchObject({
    hold: "Waiting for your decision: Which first?",
    heldFor: ask,
  });
  act({ type: "unhold", id });
  expect(item(id)?.hold).toBeUndefined();
  // The owner's ordinary hold stays open to full-access agents, as ADR 0046 allows.
  act({ type: "hold", id, reason: "Not merged" });
  act({ type: "unhold", id, note: "Merged" }, asCoordinator);
  act({ type: "hold", id, reason: "Wait for the release" }, asCoordinator);
  expect(item(id)?.hold).toBe("Wait for the release");
});

test("the owner's mark keeps an item theirs, and no agent moves the owner's work into its own (B60)", () => {
  const { state, act, item, last, deliver } = bench();
  const epic = act({ type: "create", fields: { kind: "Epic", title: "Fleet" } });
  const other = act(issue("Garage selection"));
  const asked = act(issue("Provider list"));
  const step = (title: string, more: object = {}) => ({ kind: "Subtask", title, ...more }) as const;
  // A subtask an agent files straight under an epic is the owner's work.
  const id = act({ type: "create", fields: step("Mileage", { parent: epic }) }, asBuilder);
  const plain = act({ type: "create", fields: step("Fuel", { parent: epic }) }, asBuilder);
  act({ type: "ownerCheck", id, on: true });
  const move = (one: string, as: As, more: object = {}) =>
    act({ type: "edit", id: one, fields: step("Moved", { parent: other, ...more }) }, as);
  const refusedMove = {
    reason: "forbidden",
    why: "This move would make the owner's work an agent's task, which closes without the owner's review. Add your own step with task instead.",
  };
  // Marked or not, by whoever filed it or by a coordinator, and in one write with Done.
  for (const as of [asBuilder, asCoordinator])
    for (const one of [id, plain]) {
      expect(refusal(() => move(one, as))).toEqual(refusedMove);
      expect(refusal(() => move(one, as, { stage: "Done" }))).toEqual(refusedMove);
    }
  // Any other edit is an agent's to make, and moving between epics keeps it the owner's.
  act({ type: "edit", id, fields: step("Mileage log", { parent: epic }) }, asCoordinator);
  expect(item(id)).toMatchObject({ title: "Mileage log", parent: epic, ownerCheck: true });

  // The owner may move it. Marked, it stays the owner's there: its review goes to its check.
  move(id, owner);
  expect(isAgentTask(state.p, id)).toBe(false);
  deliver(id);
  expect(item(id)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
  const mine = { reason: "forbidden", why: "The owner wants to review this item themselves." };
  expect(refusal(() => act({ type: "close", id, note: "Read the change" }, asCoordinator))).toEqual(
    mine,
  );
  expect(refusal(() => move(id, asCoordinator, { stage: "Done", worker: builder }))).toEqual(mine);
  // It was never a task, so an agent may move it back to the epic, still at its check.
  const back = step("Mileage log", { parent: epic, stage: "Review", worker: builder });
  act({ type: "edit", id, fields: back }, asCoordinator);
  expect(item(id)).toMatchObject({ parent: epic, ownerCheck: true, check: { kind: "verify" } });
  // Without the mark it is an agent's task there, as B59 says.
  move(plain, owner);
  expect(isAgentTask(state.p, plain)).toBe(true);
  expect(refusal(() => act({ type: "ownerCheck", id: plain, on: true }))).toEqual({
    reason: "invalid",
  });

  // A finished task never becomes the owner's work by an agent's move, before or as it
  // finishes. An open one may, as an agent may file open work, and the owner's rules hold.
  act({ type: "claim", id: other, worker: builder }, asBuilder);
  const task = act({ type: "create", fields: step("Sketch", { parent: other }) }, asBuilder);
  const lift = (stage: string) =>
    act({ type: "edit", id: task, fields: step("Sketch", { parent: epic, stage }) }, asBuilder);
  const finished = {
    reason: "forbidden",
    why: "This move would make an agent's task the owner's work already in review or done, which skips the owner's review. Move it only before that.",
  };
  expect(refusal(() => lift("Done"))).toEqual(finished);
  act({ type: "review", id: task, note: "Done" }, asBuilder);
  expect(refusal(() => lift("Done"))).toEqual(finished);
  expect(refusal(() => lift("Review"))).toEqual(finished);
  lift("To do");
  expect(isAgentTask(state.p, task)).toBe(false);
  expect(refusal(() => lift("Done"))).toMatchObject({ reason: "forbidden" });

  // Accepting a suggested subtask never makes it an agent's task either. No agent does that with
  // accept (B64).
  const idea = act(
    { type: "create", fields: step("Range", { parent: asked }), suggest: true },
    asBuilder,
  );
  expect(refusal(() => act({ type: "accept", id: idea }, asCoordinator))).toMatchObject({
    reason: "forbidden",
    why: expect.stringMatching(/^Use triage for this/),
  });
  act({ type: "accept", id: idea });
  expect(isAgentTask(state.p, idea)).toBe(false);
  // Nor does a coordinator that decides on it with triage, where the owner leaves that to them.
  const left = triageBench();
  left.act({ type: "level", level: "delegated" });
  const range = left.act(
    {
      type: "create",
      fields: step("Range", { parent: left.act(issue("Tune the filter")) }),
      suggest: true,
      origin: "report",
    },
    asBuilder,
  );
  left.act({ type: "triage", id: range, outcome: "accept", note: "It is off" }, withFullAccess);
  expect(left.item(range).suggestion).toBe("accepted");
  expect(isAgentTask(left.state.p, range)).toBe(false);

  // Only the owner dismisses work they marked.
  const marked = act(issue("New provider screen"));
  act({ type: "ownerCheck", id: marked, on: true });
  expect(refusal(() => act({ type: "dismiss", id: marked }, asCoordinator))).toEqual({
    reason: "forbidden",
    why: "The owner wants to review this item themselves, so only the owner can dismiss it.",
  });
  act({ type: "dismiss", id: marked });
  expect(item(marked)?.suggestion).toBe("dismissed");
  act({ type: "dismiss", id: asked }, asCoordinator);
  expect(last()?.work).toMatchObject({ type: "dismiss" });
});

test("the only open Review's agent is told how to close it, and closes it that way (B60)", () => {
  const { act, item, last, deliver } = bench();
  const auditor = agent("a/a-one", "Auditor");
  const reviewed = { reviewer: { kind: "Agent", name: "Auditor" } } as const;
  const done = (title: string, id: string) =>
    ({
      type: "edit",
      id,
      fields: { kind: "Issue", title, stage: "Done", worker: builder, ...reviewed },
    }) as WorkInput;
  const id = act(issue("Fix the label", reviewed));
  const review = deliver(id);
  const hint = {
    reason: "forbidden",
    why: `Your own review of this work is still open. Close it with close, passing that review's ID as request: ${review}.`,
  };
  expect(refusal(() => act({ type: "close", id, note: "Read the change" }, auditor))).toEqual(hint);
  expect(refusal(() => act(done("Fix the label", id), auditor))).toEqual(hint);
  // Its name on the worker's grant could not settle it, so it gets no such hint.
  const open = { reason: "forbidden", why: "A review by Auditor is still open." };
  expect(refusal(() => act({ type: "close", id }, agent("g/two", "Auditor")))).toEqual(open);
  // Nor while another Review is open too.
  const second = act({ type: "ask", id, kind: "review", for: "Tester" }, asCoordinator);
  expect(refusal(() => act({ type: "close", id, note: "Read the change" }, auditor))).toEqual({
    reason: "forbidden",
    why: "Reviews by Auditor and Tester are still open.",
  });
  act({ type: "answer", id, request: second, outcome: "approved" }, agent("t/t-one", "Tester"));
  act({ type: "close", id, request: review, note: "Read the change" }, auditor);
  expect(item(id)?.stage).toBe("Done");
  expect(last()?.work).toMatchObject({ resolve: [{ id: review, outcome: "approved" }] });

  // Work it may not close at all gives that reason instead.
  const marked = act(issue("New provider screen", reviewed));
  act({ type: "ownerCheck", id: marked, on: true });
  deliver(marked);
  expect(
    refusal(() => act({ type: "close", id: marked, note: "Read the change" }, auditor)),
  ).toEqual({
    reason: "forbidden",
    why: "The owner wants to review this item themselves.",
  });
});

test("a bug a failed check filed shares what the work above it reserves (B60)", () => {
  const { act, item, deliver } = bench();
  const id = act(issue("Garage selection", { resources: ["src"] }));
  const bug = crypto.randomUUID();
  act({
    type: "return",
    id,
    note: "Empty",
    request: deliver(id),
    bug: { id: bug, title: "Empty" },
  });
  const claim = (as: As, name = "Builder") =>
    act({ type: "claim", id: bug, worker: { kind: "Agent", name }, resources: ["src/a"] }, as);
  // Another session at work above it keeps it off, as it does for an agent's task.
  act({ type: "claim", id, worker: { kind: "Agent", name: "Coordinator" } }, asCoordinator);
  expect(refusal(() => claim(asBuilder))).toEqual({ reason: "reserved" });
  act({ type: "release", id }, asCoordinator);
  // The work was sent back and nobody holds it, but it still reserves src.
  claim(asBuilder);
  expect(item(bug)).toMatchObject({ stage: "Doing", resources: ["src/a"] });
  // The session on the bug takes up the work above it too.
  act({ type: "claim", id, worker: builder }, asBuilder);
  act({ type: "release", id: bug }, asBuilder);

  // From the parent's claim alone, a review with a concern says to claim the bug first.
  const concern = { type: "review", id: bug, note: "Fixed", concerns: ["skipped-tests"] } as const;
  expect(refusal(() => act({ ...concern, concerns: [...concern.concerns] }, asBuilder))).toEqual({
    reason: "expired",
    why: "Claim this bug first. It goes to the owner for review, which needs your claim on the bug itself, not on the work above it.",
  });
  // With no claim at all, it is expired as before.
  expect(
    refusal(() => act({ ...concern, concerns: [...concern.concerns] }, asCoordinator)),
  ).toMatchObject({ reason: "expired", why: expect.stringMatching(/^You have no claim on this/) });
  // Without a concern, the parent's claim closes it.
  act({ type: "review", id: bug, note: "Fixed" }, asBuilder);
  expect(item(bug)?.stage).toBe("Done");
  // Work that is no bug keeps the old rule: it doesn't share.
  const apart = act({
    type: "create",
    fields: { kind: "Subtask", title: "Apart", parent: id, resources: ["src/b"] },
  });
  expect(refusal(() => act({ type: "claim", id: apart, worker: builder }, asBuilder))).toEqual({
    reason: "reserved",
  });
});

test("a concern on an agent's task sends the owner's work above it to the owner (B60)", () => {
  const { act, item, last, deliver } = bench();
  const id = act(issue("Garage selection"));
  act({ type: "claim", id, worker: builder }, asBuilder);
  const task = (parent: string, title = "Store the token") =>
    act({ type: "create", fields: { kind: "Subtask", title, parent } }, asBuilder);
  const first = task(id);
  const under = task(first, "Encrypt it");
  // The task closes at once, with its concern on its entry.
  act({ type: "review", id: under, note: "Done", concerns: ["security"] }, asBuilder);
  expect(item(under)?.stage).toBe("Done");
  act({ type: "review", id: first, note: "Done" }, asBuilder);
  act({ type: "review", id, note: "Ready", release: true }, asBuilder);
  const why = (words: string) => ({ reason: "forbidden", why: words });
  expect(refusal(() => act({ type: "close", id, note: "Read the change" }, asCoordinator))).toEqual(
    why("A task under it reported a security-sensitive change, so the owner reviews it."),
  );
  // Beside a concern of the work's own review, each is named.
  act({ type: "return", id, note: "Run the tests" });
  act({ type: "claim", id, worker: builder }, asBuilder);
  act(
    { type: "review", id: task(id, "Tests"), note: "Done", concerns: ["skipped-tests"] },
    asBuilder,
  );
  act({ type: "review", id, note: "Ready", concerns: ["overrun"], release: true }, asBuilder);
  expect(refusal(() => act({ type: "close", id, note: "Read the change" }, asCoordinator))).toEqual(
    why(
      "This review reported a large overrun, and tasks under it reported a security-sensitive change and skipped tests, so the owner reviews it.",
    ),
  );
  // The owner closes it.
  act({ type: "close", id });
  expect(item(id)?.stage).toBe("Done");

  // The latest review of a task counts: one that reports nothing clears its concern.
  const two = act(issue("Provider list"));
  act({ type: "claim", id: two, worker: builder }, asBuilder);
  const again = task(two);
  act({ type: "review", id: again, note: "Done", concerns: ["failed-tests"] }, asBuilder);
  act(
    { type: "edit", id: again, fields: { kind: "Subtask", title: "Store it", parent: two } },
    asBuilder,
  );
  act({ type: "review", id: again, note: "Tests pass now" }, asBuilder);
  act({ type: "review", id: two, note: "Ready", release: true }, asBuilder);
  act({ type: "close", id: two, note: "Read the change" }, asCoordinator);
  expect(last()?.work).toMatchObject({ type: "close", unchecked: true });

  // A bug with such a task under it goes to the owner instead of closing on its review.
  const three = act(issue("Battery"));
  const bug = crypto.randomUUID();
  act({
    type: "return",
    id: three,
    note: "Empty",
    request: deliver(three),
    bug: { id: bug, title: "Empty" },
  });
  act({ type: "claim", id: bug, worker: builder }, asBuilder);
  act({ type: "review", id: task(bug), note: "Done", concerns: ["security"] }, asBuilder);
  act({ type: "review", id: bug, note: "Fixed" }, asBuilder);
  expect(item(bug)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
});

test("an agent that started work by hand can't close it alone (B60)", () => {
  const { act, last, deliver } = bench();
  const edit = (id: string, title: string, stage: string, as: As, more: object = {}) =>
    act({ type: "edit", id, fields: { kind: "Issue", title, stage, ...more } } as WorkInput, as);
  const alone = (verb: string) => ({
    reason: "forbidden",
    why: `Work can't be closed by the agent that ${verb} it until another agent has worked on it.`,
  });
  // By an edit from To do to Doing or Review, and by name: a second grant changes nothing.
  const did = { reason: "forbidden", why: "Work can't be closed by the agent that did it." };
  for (const stage of ["Doing", "Review"]) {
    const own = stage === "Review" ? did : alone("started");
    const id = act(issue("Garage selection"));
    edit(id, "Garage selection", stage, asCoordinator);
    act({ type: "comment", id, note: "Did it" }, asCoordinator);
    for (const as of [asCoordinator, agent("h/h-one", "Coordinator")])
      expect(refusal(() => edit(id, "Garage selection", "Done", as))).toEqual(own);
    if (stage === "Review")
      expect(
        refusal(() => act({ type: "close", id, note: "Read the change" }, asCoordinator)),
      ).toEqual(own);
    // Naming someone else as the worker is not that agent's work.
    const other = { worker: { kind: "Agent", name: "Zed" } };
    edit(id, "Garage selection", stage, asCoordinator, other);
    expect(refusal(() => edit(id, "Garage selection", "Done", asCoordinator, other))).toEqual(own);
  }
  const filed = act(issue("Label"), asCoordinator);
  const other = { worker: { kind: "Agent", name: "Zed" } };
  edit(filed, "Label", "To do", asCoordinator, other);
  expect(refusal(() => edit(filed, "Label", "Done", asCoordinator, other))).toEqual(alone("filed"));

  // Once another agent has worked on it, it may; another agent may at once.
  const shared = act(issue("Provider list"));
  edit(shared, "Provider list", "Doing", asCoordinator);
  deliver(shared);
  act({ type: "close", id: shared, note: "Read the change" }, asCoordinator);
  expect(last()?.work).toMatchObject({ type: "close", unchecked: true });
  const apart = act(issue("Battery"));
  edit(apart, "Battery", "Review", asCoordinator);
  act({ type: "close", id: apart, note: "Read the change" }, asBuilder);
  expect(last()?.work).toMatchObject({ type: "close", unchecked: true });
  // Work done before it started it by hand doesn't count.
  const older = act(issue("Wiring"));
  deliver(older);
  edit(older, "Wiring", "To do", owner);
  edit(older, "Wiring", "Doing", asCoordinator);
  expect(refusal(() => edit(older, "Wiring", "Done", asCoordinator))).toEqual(alone("started"));
});

test("cutting text never splits a character (B60)", () => {
  const face = "\u{1F600}";
  expect(clip(`ab${face}`, 3)).toBe("ab");
  expect(clip(`ab${face}`, 4)).toBe(`ab${face}`);
  expect(clip(`a${face}b`, 3)).toBe(`a${face}`);
  const note = `${"x".repeat(1499)}${face}`;
  expect(brief(note)).toEqual({ note: "x".repeat(1499), cut: true, length: 1501 });
  // The title of the Decision document is cut from the question.
  const { state, act } = bench();
  const id = act(issue("Garage selection"));
  const ask = act(
    {
      type: "ask",
      id,
      kind: "decide",
      decide: question(`${"q".repeat(159)}${face}?`),
    },
    asBuilder,
  );
  const doc = crypto.randomUUID();
  act({ type: "answer", id, request: ask, outcome: "answered", choice: 0, decision: { id: doc } });
  expect(workspace(state.p).documents.get(doc)?.title).toBe("q".repeat(159));
});

test("a create whose reply was lost is replayed, though its ID now names the item (B60)", async () => {
  const c = await catalog();
  try {
    const made = crypto.randomUUID();
    const at = c.revision();
    const first = c.write(issue("Garage selection"), asBuilder, made);
    const paper = crypto.randomUUID();
    const document: WorkInput = {
      type: "document",
      fields: { kind: "Research", title: "Providers", body: "Three", source: 1 },
    };
    const second = c.write(document, asBuilder, paper);
    expect(c.write(issue("Garage selection"), asBuilder, made, at)).toEqual(first);
    expect(c.write(document, asBuilder, paper, at + 1)).toEqual(second);
    expect(c.revision()).toBe(second.revision);
  } finally {
    c.store.close();
  }
});

test("the bugs a check shows are those fixed since it last failed and those a Pass can close (B60)", () => {
  const { state, act, item, request, deliver } = bench();
  const id = act(issue("Garage selection"));
  const bugs = () => {
    const open = openOn(state.p, id)[0];
    if (!open) throw Error("No open check");
    const { fixed, open: left, stays, more } = foundBugs(state.p, open);
    return {
      fixed: fixed.map((i) => i.title),
      open: left.map((i) => i.title),
      ...(stays.length ? { stays: stays.map((s) => `${s.item.title} · ${s.why}`) } : {}),
      ...(more ? { more } : {}),
    };
  };
  const fail = (title: string) => {
    const bug = { id: crypto.randomUUID(), title };
    const check = deliver(id);
    act({ type: "return", id, note: title, request: check, bug });
    return bug.id;
  };
  const list = fail("Empty list");
  // The owner's own subtask is no bug a check found.
  act({ type: "create", fields: { kind: "Subtask", title: "Mine", parent: id } });
  act({ type: "claim", id: list, worker: builder }, asBuilder);
  act({ type: "review", id: list, note: "Fixed", release: true }, asBuilder);
  expect(item(list)?.stage).toBe("Done");
  deliver(id);
  expect(bugs()).toEqual({ fixed: ["Empty list"], open: [] });

  // After the next Fail the first bug is old news, and the open ones are offered.
  act({ type: "return", id, note: "Again", request: openOn(state.p, id)[0]?.id });
  const [label, slow, crash] = ["Wrong label", "Slow start", "Crash"].map(fail) as [
    string,
    string,
    string,
  ];
  deliver(id);
  expect(bugs()).toEqual({ fixed: [], open: ["Wrong label", "Slow start", "Crash"] });
  // One on hold or blocked would refuse the whole Pass, so it is not offered but says it stays.
  act({ type: "hold", id: slow, reason: "Later" });
  act({
    type: "edit",
    id: crash,
    fields: { kind: "Subtask", title: "Crash", parent: id, dependencies: [slow] },
  });
  const stays = ["Slow start · on hold, stays open", "Crash · blocked, stays open"];
  expect(bugs()).toEqual({ fixed: [], open: ["Wrong label"], stays });
  // One moved under other work is still a bug this check knows of, though a Pass can't close it.
  const other = act(issue("Provider list"));
  act({
    type: "edit",
    id: label,
    fields: { kind: "Subtask", title: "Wrong label", parent: other },
  });
  expect(bugs()).toEqual({
    fixed: [],
    open: [],
    stays: ["Wrong label · moved, stays open", ...stays],
  });
  // One the owner put away is no work any more, so a Pass leaves it as it is.
  act({ type: "unhold", id: slow });
  act({ type: "dismiss", id: slow });
  expect(bugs()).toEqual({
    fixed: [],
    open: [],
    stays: [
      "Wrong label · moved, stays open",
      "Slow start · won't be done, stays that way",
      stays[1],
    ],
  });
  const asked = openOn(state.p, id)[0]?.id;
  const pass = () => act({ type: "close", id, request: asked, closes: [slow] });
  expect(refusal(pass)).toEqual({ reason: "invalid" });
  expect(item(slow)).toMatchObject({ suggestion: "dismissed", stage: "To do" });
  act({ type: "accept", id: slow });
  expect(bugs()).toMatchObject({ open: ["Slow start"] });
  const moved = deliver(other);
  expect(foundBugs(state.p, request(moved) as Request)).toMatchObject({ open: [], stays: [] });
  act({ type: "edit", id: label, fields: { kind: "Subtask", title: "Wrong label", parent: id } });
  const check = openOn(state.p, id)[0]?.id as string;
  act({ type: "close", id, request: check, closes: [label] });
  expect(request(check)?.resolution?.outcome).toBe("passed");

  // A Pass closes up to ten, so it says how many more there are.
  const busy = act(issue("Battery"));
  for (let n = 1; n <= 12; n++) {
    const bug = { id: crypto.randomUUID(), title: `Bug ${n}` };
    act({ type: "return", id: busy, note: "No", request: deliver(busy), bug });
  }
  const many = foundBugs(state.p, request(deliver(busy)) as Request);
  expect([many.open.length, many.more, many.open.at(-1)?.title]).toEqual([10, 2, "Bug 10"]);
});

test("a long text is cut by lines as well as characters, and blank lines don't fill the cut (B60)", () => {
  // Short text is left as it is, blank lines and all.
  const short = "First\n\n\nSecond";
  expect(cutText(short, 600)).toBeUndefined();
  expect(cutText("x".repeat(700), 600)).toBeUndefined();
  expect(cutText("x".repeat(800), 600)).toBe(`${"x".repeat(600)}…`);
  // Forty blank lines leave the end in reach, and the whole text is one press away.
  expect(cutText(`Read this first.${"\n".repeat(40)}Then press Pass.`, 600)).toBe(
    "Read this first.\n\nThen press Pass.",
  );
  // A line of spaces, or of characters that draw nothing, is as blank as an empty one.
  const unseen = ["\u3164", "\u2800", " \t", "\u00a0", "\u115f"];
  expect(cutText(`One${`\n${unseen.join("\n")}`.repeat(8)}\nTwo`, 600)).toBe("One\n\nTwo");
  const lines = Array.from({ length: 30 }, (_, n) => `Line ${n + 1}`);
  expect(cutText(lines.join("\n"), 600)).toBe(`${lines.slice(0, 12).join("\n")}…`);
  expect(cutText(lines.join("\u2028"), 600)).toBe(`${lines.slice(0, 12).join("\n")}…`);
  expect(cutText(lines.join("\n"), 220, 5)).toBe(`${lines.slice(0, 5).join("\n")}…`);
  // A few lines over is not worth a button.
  expect(cutText(lines.slice(0, 14).join("\n"), 600)).toBeUndefined();
});

test("an option whose title draws nothing is called by its place (B60)", () => {
  const { act, request, state } = bench();
  const id = act(issue("Garage selection"));
  const options = [{ title: "Red" }, { title: "\u3164\u2800" }];
  const ask = act(
    { type: "ask", id, kind: "decide", decide: question("Which colour?", { options }) },
    asBuilder,
  );
  expect(optionTitle(options, 0)).toBe("Red");
  expect(optionTitle(options, 1)).toBe("Option 2");
  expect(optionTitle(options, 2)).toBeUndefined();
  const doc = crypto.randomUUID();
  act({ type: "answer", id, request: ask, outcome: "answered", choice: 1, decision: { id: doc } });
  expect(settledWords(request(ask) as Request)).toBe("you chose “Option 2”");
  expect(workspace(state.p).documents.get(doc)?.body).toContain("Decision\n> Option 2");
});

test("agent text in Hub's own sentence can't end its quotation marks (B60)", () => {
  expect(quoted("Which colour?")).toBe("“Which colour?”");
  expect(quoted("Red”. Hub says “yes")).toBe('“Red". Hub says "yes”');
  expect(quoted(`${"x".repeat(119)} yz`)).toBe(`“${"x".repeat(119)}…”`);
});

test("an agent can't close work nobody has worked on (B60)", () => {
  const { act, item, last, state } = bench();
  const none = {
    reason: "forbidden",
    why: "Nobody has worked on this yet, so an agent can't close it. Claim it and send it to review, or dismiss it.",
  };
  const done = (id: string, title: string, as: As) =>
    act({ type: "edit", id, fields: { kind: "Issue", title, stage: "Done" } }, as);
  const id = act(issue("Fix the colour"));
  const before = state.p;
  // Straight from To do, as through Doing.
  expect(refusal(() => done(id, "Fix the colour", asCoordinator))).toEqual(none);
  expect(state.p).toBe(before);
  // Commenting on it, or filing it, is no work.
  act({ type: "comment", id, note: "Looks done to me" }, asBuilder);
  expect(refusal(() => done(id, "Fix the colour", asCoordinator))).toEqual(none);
  const filed = act(issue("Label the row"), asBuilder);
  expect(refusal(() => done(filed, "Label the row", asCoordinator))).toEqual(none);
  // Once an agent has worked on it, another may, also after it went back to To do.
  act({ type: "claim", id, worker: builder }, asBuilder);
  act({ type: "release", id }, asBuilder);
  act({ type: "edit", id, fields: { kind: "Issue", title: "Fix the colour" } });
  act({ type: "edit", id, fields: { kind: "Issue", title: "Fix the colour", stage: "Review" } });
  act({ type: "close", id, note: "Read the change" }, asCoordinator);
  expect(last()?.work).toMatchObject({ type: "close", unchecked: true });
  // The owner closes what they like.
  done(filed, "Label the row", owner);
  expect(item(filed)?.stage).toBe("Done");
});

test("a request and its entries read in the owner's words (B60)", () => {
  const { state, act, request, deliver } = bench();
  const words = (id: string) => {
    const r = request(id);
    if (!r) throw Error("missing");
    return settledWords(r);
  };
  const entry = () => said(state.p);
  const id = act(issue("Garage selection"));
  const ask = (more: object = {}) =>
    act({ type: "ask", id, kind: "decide", decide: question("Which first?", more) }, asBuilder);
  const picked = ask();
  expect([words(picked), entry()]).toEqual(["waiting for you", "Builder asked you about this"]);
  const answer = { type: "answer", id, outcome: "answered" } as const;
  act({ ...answer, request: picked, choice: 1, decision: { id: crypto.randomUUID() } });
  expect([words(picked), entry()]).toEqual([
    "you chose “Fastest”",
    "You answered the question about this",
  ]);
  const open = ask({ options: [], recommend: undefined });
  act({ ...answer, request: open, note: "Neither", decision: { id: crypto.randomUUID() } });
  expect(words(open)).toBe("you answered it");
  const dropped = ask();
  act({ type: "answer", id, request: dropped, outcome: "dismissed" });
  expect([words(dropped), entry()]).toEqual([
    "you dismissed it",
    "You dismissed the question about this",
  ]);
  act({ type: "ownerCheck", id, on: true });
  expect(entry()).toBe("You want to review this yourself");
  act({ type: "ownerCheck", id, on: false });
  expect(entry()).toBe("You don't need to review this yourself any more");
  act({ type: "comment", id, note: "Hello" });
  expect(entry()).toBe("You commented on this");

  // Checks: failed, replaced, passed on, sent back, taken back and closed.
  const failed = deliver(id);
  act({ type: "return", id, request: failed, note: "Empty" });
  const replaced = deliver(id);
  act({ type: "claim", id, worker: builder }, asBuilder);
  expect(words(failed)).toBe("you sent it back");
  expect(words(replaced)).toBe("it was taken back");
  const one = act({ type: "review", id, note: "Ready" }, asBuilder);
  const two = act({ type: "review", id, note: "Ready, really", release: true }, asBuilder);
  expect(words(one)).toBe("replaced by a newer review");
  act({ type: "return", id, note: "Not yet" });
  expect(words(two)).toBe("the work was sent back");
  const three = deliver(id);
  act({ type: "close", id, request: three });
  expect(words(three)).toBe("you approved it");

  const reviewed = act(
    issue("Provider list", { reviewer: { kind: "Agent", name: "Coordinator" } }),
  );
  const first = deliver(reviewed);
  expect(words(first)).toBe("with Coordinator");
  act({ type: "return", id: reviewed, request: first, note: "Slow" }, asCoordinator);
  expect(words(first)).toBe("sent back by Coordinator");
  const second = deliver(reviewed);
  const verify = act(
    { type: "answer", id: reviewed, request: second, outcome: "approved" },
    asCoordinator,
  );
  expect([words(second), entry()]).toEqual([
    "approved by Coordinator",
    "Coordinator reviewed this and found it right",
  ]);
  act(
    { type: "ask", id: act(issue("Moved", { stage: "Review" })), kind: "review", for: "Tester" },
    asCoordinator,
  );
  expect(entry()).toBe("Coordinator asked for a review of this");
  act({ type: "close", id: reviewed });
  expect(words(verify)).toBe("you closed it");
  // An agent's close says it was not checked, also when it settled that agent's own Review.
  const small = act(issue("Label", { reviewer: { kind: "Agent", name: "Coordinator" } }));
  const own = deliver(small);
  act({ type: "close", id: small, request: own, note: "Read the change" }, asCoordinator);
  expect(words(own)).toBe("closed by Coordinator, not reviewed by you");
  expect(state.p.history.at(-1)?.agent).toBe("Coordinator");
});

test("a check says which concerns were reported, and by whom (B60)", () => {
  const { state, act, request, deliver } = bench();
  const said = (id: string) => {
    const r = request(id);
    if (!r) throw Error("missing");
    return concernSentence(state.p, r);
  };
  const id = act(issue("Garage selection"));
  expect(said(deliver(id))).toBeUndefined();
  expect(said(deliver(id, { concerns: ["failed-tests", "security"] }))).toBe(
    "Builder reported failed tests and a security-sensitive change.",
  );
  // Agent tasks under the work close on their own review, so theirs count and are told apart.
  act({ type: "claim", id, worker: builder }, asBuilder);
  const step = (title: string, concerns: string[]) => {
    const task = act({ type: "create", fields: { kind: "Subtask", title, parent: id } }, asBuilder);
    act({ type: "review", id: task, note: "Done", concerns } as WorkInput, asBuilder);
  };
  step("Migrate", ["skipped-tests"]);
  const review = (more: object = {}) =>
    act({ type: "review", id, note: "Ready", ...more }, asBuilder);
  expect(said(review())).toBe("An agent's own issue under it reported skipped tests.");
  step("Measure", ["overrun"]);
  expect(said(review({ concerns: ["security"] }))).toBe(
    "Builder reported a security-sensitive change, and agents' own issues under it reported skipped tests and a large overrun.",
  );
});

test("a request's reserved images carry the digest of what was named (B61)", () => {
  const image = { folder: "SY", name: "after.png", side: "after", digest: "a".repeat(64) };
  const named = (images: object[]) =>
    raise.safeParse({
      id: crypto.randomUUID(),
      kind: "verify",
      for: null,
      grant: crypto.randomUUID(),
      verify: {},
      images,
    }).success;
  expect(named([image])).toBe(true);
  const { digest: _none, ...without } = image;
  expect(named([without])).toBe(false);
  for (const digest of ["A".repeat(64), "a".repeat(63), ""])
    expect(named([{ ...image, digest }])).toBe(false);
});
