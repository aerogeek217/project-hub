import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { reads } from "../packages/contracts/clients";
import { closingHandoff, masked } from "../packages/core/closing";
import { at, bench, iso, type Reply, setClock, uuid } from "./timed";

/* What a work session leaves behind, worked out from its history (PH-9). */
setClock();
const report = { note: "Done", evidence: "Commit abc1234", verification: "Tests pass" };
type Bench = Awaited<ReturnType<typeof bench>>;
const lead = "Lead/one";
function reader({ ask, p, write }: Bench) {
  const closing = (payload: object = {}, who = lead, more: Reply = {}) =>
    ask(p, who, "closing", payload, more);
  const of = (id: string, payload: object = {}) =>
    closing(payload).items.find((i: Reply) => i.id === id) as Reply;
  const change = (id: string, type: string, more: object = {}) =>
    write(p, { type: "session", action: { type, id, ...more } });
  return { closing, of, change };
}
/** An evening's work: one of each way an item can be left. */
async function evening(path?: string) {
  const b = await bench(path);
  const { p, ask, issue, start, assign, write } = b;
  const ids = {
    accepted: issue("Accepted"),
    delivered: issue("Delivered"),
    silent: issue("Silent"),
    asked: issue("Asked"),
    passed: issue("Passed on"),
    unstarted: issue("Unstarted"),
    follows: issue("Follows"),
  };
  const session = start(120);
  for (const [name, id] of Object.entries(ids))
    if (name !== "follows")
      assign(id, session, {
        minutes: 100,
        checkpoint: 20,
        followUp: name === "accepted" ? ids.follows : null,
      });
  const by = (n: number) => `Builder/${n}`;
  for (const [n, id] of [ids.accepted, ids.delivered, ids.silent, ids.asked, ids.passed].entries())
    ask(p, by(n), "claim", { id });
  at(10);
  const deliver = (n: number, id: string, candidate: string, more: object = {}) =>
    ask(p, by(n), "review", {
      id,
      ...report,
      remaining: "Nothing",
      candidate,
      release: true,
      ...more,
    });
  deliver(0, ids.accepted, "aaa1111");
  deliver(1, ids.delivered, "bbb2222", { concerns: ["skipped-tests"], remaining: "Windows" });
  ask(p, by(2), "progress", { id: ids.silent, note: "Half way" });
  ask(p, by(3), "decide", {
    id: ids.asked,
    question: "Knots or metres?",
    why: "The two instruments differ",
    default: "Knots",
    blocks: true,
  });
  ask(p, by(3), "release", { id: ids.asked, note: "Waiting for the unit" });
  ask(p, by(4), "handoff", {
    id: ids.passed,
    note: "Yours",
    recipient: "Alex",
    kind: "Human",
  });
  at(15);
  write(p, { type: "close", id: ids.accepted });
  return { b, ids, session, ...reader(b) };
}

test("a finished session tells delivered, accepted, passed on and silent work apart (PH-9)", async () => {
  const { b, ids, session, closing, of, change } = await evening();
  const { p, write } = b;
  // While it is open there is nothing to close.
  expect(closing()).toMatchObject({ ok: false, reason: "unavailable" });
  expect(closing({ session })).toMatchObject({
    ok: false,
    reason: "open",
    why: expect.stringContaining("still open"),
  });
  at(25);
  // Written just before the finish, on the same tick of the clock: not late.
  write(p, { type: "comment", id: ids.unstarted, note: "Not tonight" });
  change(session, "finish");
  const reply = closing();
  expect(reply).toMatchObject({
    ok: true,
    workSession: {
      id: session,
      state: "finished",
      start: iso(0),
      end: iso(120),
      ended: iso(25),
      objectives: ["Ship the importer"],
      coordinator: null,
    },
    counts: {
      accepted: 1,
      closed: 0,
      delivered: 1,
      returned: 0,
      released: 1,
      handedOff: 1,
      stopped: 0,
      unconfirmed: 1,
      notStarted: 1,
    },
    // Hub has no entry for a merge or a release, and says so.
    publication: "notRecorded",
    updated: { type: "comment", at: iso(25), late: false },
    nextOffset: null,
  });
  expect(reply.items).toHaveLength(6);
  expect(of(ids.accepted)).toMatchObject({
    key: "DE-1",
    outcome: "accepted",
    assignment: { for: "Builder", objective: "Check the parser", minutes: 100, started: iso(0) },
    delivered: {
      candidate: "aaa1111",
      by: "Builder (agent, 0)",
      evidence: "Commit abc1234",
      checks: "Tests pass",
      remaining: "Nothing",
      late: false,
    },
    accepted: { by: "Owner", at: iso(15), late: false },
    worker: { name: "Builder", confirmed: true, ended: { how: "reviewed" } },
  });
  // Its check was settled when the owner closed it.
  expect(of(ids.accepted)).not.toHaveProperty("waits");
  // Delivered is not accepted, and what the worker left out is said.
  expect(of(ids.delivered)).toMatchObject({
    outcome: "delivered",
    delivered: { candidate: "bbb2222", concerns: ["skipped-tests"], remaining: "Windows" },
    waits: [{ kind: "verify", for: "owner" }],
  });
  expect(of(ids.delivered)).not.toHaveProperty("accepted");
  // Nobody heard that this one stopped.
  expect(of(ids.silent)).toMatchObject({
    outcome: "unconfirmed",
    worker: { confirmed: false, ended: null, last: { at: iso(10), type: "progress" } },
    owed: iso(25),
  });
  expect(of(ids.asked)).toMatchObject({
    outcome: "released",
    note: "Waiting for the unit",
    hold: expect.stringContaining("Knots or metres?"),
    waits: [{ kind: "decide", for: "owner", question: "Knots or metres?" }],
    worker: { confirmed: true, ended: { how: "released", at: iso(10) } },
  });
  expect(of(ids.asked)).not.toHaveProperty("owed");
  expect(of(ids.passed)).toMatchObject({
    outcome: "handedOff",
    note: "Yours",
    worker: { name: "Builder", ended: { how: "handedOff", to: "Alex" } },
  });
  expect(of(ids.unstarted)).toMatchObject({ outcome: "notStarted" });
  expect(of(ids.unstarted)).not.toHaveProperty("worker");
  // Long after its claim ran out it is still not known to have stopped.
  at(2000);
  expect(of(ids.silent)).toMatchObject({
    outcome: "unconfirmed",
    worker: { confirmed: false, ended: { how: "lapsed" } },
    owed: iso(25),
  });
  b.store.close();
});

test("what comes late stays with its session until the work is taken up again (PH-9)", async () => {
  const { b, ids, closing, of } = await evening();
  const { p, ask, write, start, assign, get } = b;
  // The deadline passes and nothing is written for it.
  at(130);
  expect(closing().workSession).toMatchObject({ state: "over", ended: iso(120) });
  const before = closing();
  expect(before.items.every((i: Reply) => !i.late)).toBe(true);
  // The silent worker reports at last, and the owner checks it the next morning.
  at(140);
  ask(p, "Builder/2", "review", {
    id: ids.silent,
    ...report,
    remaining: "Nothing",
    candidate: "ccc3333",
  });
  const revision = get(p).revision;
  expect(of(ids.silent)).toMatchObject({
    outcome: "delivered",
    delivered: { candidate: "ccc3333", late: true },
    worker: { confirmed: true },
    late: [{ event: revision, type: "review", by: "Builder (agent, 2)", at: iso(140) }],
  });
  expect(of(ids.silent)).not.toHaveProperty("owed");
  expect(closing()).toMatchObject({
    counts: { delivered: 2, unconfirmed: 0 },
    updated: { event: revision, late: true },
  });
  at(900);
  write(p, { type: "close", id: ids.silent });
  write(p, { type: "close", id: ids.delivered });
  expect(of(ids.silent)).toMatchObject({ outcome: "accepted", accepted: { late: true } });
  expect(closing().counts).toMatchObject({ accepted: 3, delivered: 0 });

  // Another session takes up work this one left. The first handoff keeps what it left.
  const next = start(60);
  assign(ids.unstarted, next, { minutes: 60 }, { was: 100 });
  ask(p, "Builder/8", "claim", { id: ids.unstarted });
  write(p, {
    type: "edit",
    id: ids.silent,
    fields: { kind: "Issue", title: "Silent", stage: "To do" },
  });
  const first = before.workSession.id;
  expect(of(ids.unstarted, { session: first })).toMatchObject({
    outcome: "notStarted",
    movedOn: { type: "assign", late: true },
  });
  expect(of(ids.silent, { session: first })).toMatchObject({
    outcome: "accepted",
    movedOn: { type: "edit" },
  });
  at(905);
  ask(p, "Builder/8", "review", {
    id: ids.unstarted,
    ...report,
    remaining: "Nothing",
    candidate: "ddd4444",
    release: true,
  });
  expect(of(ids.unstarted, { session: first })).toMatchObject({ outcome: "notStarted" });
  // The open session is not the last one that ended.
  expect(closing().workSession.id).toBe(first);
  at(1000);
  const second = closing();
  expect(second.workSession.id).toBe(next);
  expect(second.items).toMatchObject([
    { id: ids.unstarted, outcome: "delivered", delivered: { candidate: "ddd4444" } },
  ]);
  expect(closing({ session: first }).workSession.id).toBe(first);
  b.store.close();
});

test("the handoff is the same after a restart and leaves nothing behind (PH-9)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-closing-"));
  const path = join(dir, "catalog.sqlite");
  try {
    const { b, session, closing } = await evening(path);
    at(200);
    const plain = ({ requestId: _, ...reply }: Reply) => reply;
    const before = plain(closing());
    expect(before.workSession.id).toBe(session);
    const { revision } = b.get(b.p);
    b.store.close();
    const again = await bench(path);
    const { closing: read } = reader(again);
    expect(plain(read())).toEqual(before);
    expect(plain(read())).toEqual(before);
    expect(again.get(b.p).revision).toBe(revision);
    again.store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the next session starts from it, with a new assignment and every check made again (PH-9)", async () => {
  const { b, ids, closing } = await evening();
  const { p, ask, start, assign, write } = b;
  at(130);
  const next = () =>
    Object.fromEntries(closing({ session: first }).next.map((n: Reply) => [n.id, n]));
  const first = closing().workSession.id;
  // Accepted and delivered work is not a next step. Its follow-up is.
  expect(Object.keys(next()).sort()).toEqual(
    [ids.silent, ids.asked, ids.passed, ids.unstarted, ids.follows].sort(),
  );
  expect(next()[ids.follows]).toMatchObject({ key: "DE-7", stage: "To do", ready: true });
  // Its time is over, so reading this gives nobody the right to go on.
  expect(next()[ids.unstarted]).toMatchObject({ ready: false, timeGate: { reason: "over" } });
  expect(ask(p, "Lead/two", "claim", { id: ids.unstarted })).toMatchObject({ reason: "over" });
  const session = start(60);
  assign(ids.unstarted, session, {}, { was: 100 });
  // Taken up again, so it is not this handoff's to go on with.
  expect(next()).not.toHaveProperty(ids.unstarted);
  // What stands in the way now is said, not what stood there then.
  expect(next()[ids.asked]).toMatchObject({ ready: false, hold: expect.any(String) });
  write(p, { type: "hold", id: ids.follows, reason: "After the show" });
  expect(next()[ids.follows]).toMatchObject({ ready: false, hold: "After the show" });
  write(p, { type: "unhold", id: ids.follows });
  ask(p, "Builder/9", "claim", { id: ids.follows });
  expect(next()[ids.follows]).toMatchObject({ ready: false, holder: { name: "Builder" } });
  b.store.close();
});

test("untimed work of the session counts, steps and other work do not (PH-9)", async () => {
  const b = await bench();
  const { p, ask, issue, start, write } = b;
  const { closing, of } = reader(b);
  const [early, side, idle, back] = ["Early", "Side", "Idle", "Back"].map((t) => issue(t)) as [
    string,
    string,
    string,
    string,
  ];
  ask(p, "Builder/1", "claim", { id: early });
  ask(p, "Builder/1", "review", { id: early, ...report, remaining: "None", release: true });
  at(5);
  start(60);
  // The owner closes work that was delivered before: it belongs to no work of this session.
  write(p, { type: "close", id: early });
  ask(p, "Builder/1", "claim", { id: side });
  const step = ask(p, "Builder/1", "task", { parent: side, title: "Parse" }).id;
  ask(p, "Builder/1", "claim", { id: step });
  ask(p, "Builder/1", "review", { id: step, ...report, remaining: "None" });
  ask(p, "Builder/1", "review", { id: side, ...report, remaining: "None", release: true });
  // Another agent may close it, which is not the owner's check.
  ask(p, "Lead/one", "claim", { id: back });
  ask(p, "Lead/one", "review", { id: back, ...report, remaining: "None", release: true });
  write(p, { type: "return", id: back, note: "Wrong unit" });
  const found = ask(p, "Builder/1", "issue", {
    title: "Leak",
    scope: "The importer",
    acceptance: "No leak",
    dependencies: [],
  }).id;
  write(p, { type: "close", id: side, note: "Read the change" }, "Lead/one");
  at(65);
  const reply = closing();
  expect(reply.items.map((i: Reply) => [i.id, i.outcome])).toEqual([
    [side, "closed"],
    [back, "returned"],
  ]);
  expect(of(side)).not.toHaveProperty("assignment");
  expect(of(back)).toMatchObject({ note: "Wrong unit", delivered: { type: "review" } });
  expect(reply.triage).toMatchObject([{ id: found, title: "Leak" }]);
  expect(JSON.stringify(reply)).not.toContain(idle);
  write(p, { type: "dismiss", id: found });
  expect(closing().triage).toEqual([]);
  b.store.close();
});

test("the handoff shows what a grant can read, and no grant, secret or discussion (PH-9)", async () => {
  const b = await bench();
  const { p, ask, issue, start, store, write } = b;
  const { closing } = reader(b);
  const key = `sk-ant-${"a1B2".repeat(8)}`;
  const one = issue("Check");
  const two = issue("Give up");
  start(60);
  ask(p, "Builder/1", "claim", { id: one });
  ask(p, "Builder/1", "review", {
    id: one,
    note: `Private aside ${key}`,
    evidence: `Run with ${key}`,
    verification: "password: hunter2000",
    remaining: "None",
    release: true,
  });
  ask(p, "Builder/2", "claim", { id: two });
  ask(p, "Builder/2", "release", { id: two, note: `Token ghp_${"x9".repeat(18)} was refused` });
  store.discuss(
    {
      projectId: p,
      requestId: uuid(),
      discussion: null,
      action: {
        type: "start",
        kind: "question",
        subject: "Between us",
        body: "Secret plans",
        to: null,
        audience: "project",
      },
    },
    "desktop-owner",
    { kind: "Owner" },
  );
  at(70);
  const text = JSON.stringify(closing());
  expect(closing().items[0].delivered).toMatchObject({
    evidence: "Run with [hidden]",
    checks: "password: [hidden]",
  });
  expect(closing().items[1].note).toBe("Token [hidden] was refused");
  for (const private_ of [key, "hunter2000", "ghp_", "Private aside", "Secret plans", "g-Builder"])
    expect(text).not.toContain(private_);

  // A work grant reads it like inspect. A read-only grant and other projects do not.
  expect(closing({}, lead, { full: false })).toMatchObject({ ok: true });
  expect(closing({}, lead, { full: false, write: false })).toMatchObject({ reason: "forbidden" });
  const other = store.save({
    version: 2,
    requestId: uuid(),
    expectedRevision: 0,
    fields: { title: "Other", key: "OT" },
  }).id;
  const session = closing().workSession.id;
  expect(ask(other, lead, "closing")).toMatchObject({
    reason: "unavailable",
    why: expect.stringContaining("No work session has ended"),
  });
  expect(ask(other, lead, "closing", { session })).toMatchObject({ reason: "unavailable" });
  expect(reads.has("closing")).toBe(true);

  // Pages, for a long night.
  start(60);
  const many = Array.from({ length: 27 }, (_, i) => issue(`Part ${i}`));
  for (const id of many) ask(p, "Builder/3", "claim", { id });
  at(200);
  const page = closing();
  expect(page.items).toHaveLength(25);
  expect(page).toMatchObject({ nextOffset: 25, counts: { unconfirmed: 27 } });
  expect(closing({ offset: 25 }).items.map((i: Reply) => i.id)).toEqual(many.slice(25));
  expect(write(p, { type: "comment", id: one, note: "Seen" })).toBeTruthy();
  store.close();
});

test("text that looks like a credential is hidden, and ordinary text is not (PH-9)", () => {
  for (const [text, clean] of [
    [`key sk-${"a".repeat(24)}.`, "key [hidden]."],
    [`github_pat_${"A1".repeat(12)}`, "[hidden]"],
    ["AKIAABCDEFGHIJKLMNOP", "[hidden]"],
    ["Authorization: Bearer abcdefghijklmnop", "Authorization: Bearer [hidden]"],
    ["https://me:pa55word@example.com/x", "https://me:[hidden]@example.com/x"],
    ["api_key=abcd1234", "api_key=[hidden]"],
    ["-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY----- end", "[hidden] end"],
  ] as const)
    expect(masked(text)).toBe(clean);
  for (const text of [
    "Commit 9ca1a3566d0f9729891729719cc4627199740b4d on dev/ph-4-time-gate",
    "The password field is empty, and the token expired",
    "Tests: 624 passed. See https://example.com/run/12",
  ])
    expect(masked(text)).toBe(text);
});

test("each holder's work is told for its own session only (PH-9)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign, write } = b;
  const { closing, of } = reader(b);
  const [taken, plain, moved, waits, reopened, again, steps] = [
    "Taken",
    "Plain",
    "Moved",
    "Waits",
    "Reopened",
    "Again",
    "Steps",
  ].map((t) => issue(t)) as [string, string, string, string, string, string, string];
  const deliver = (id: string, who: string, more: object = {}) =>
    ask(p, who, "review", { id, ...report, remaining: "None", release: true, ...more });
  // Someone had this one before the session, and filed a finding.
  ask(p, "Early/1", "claim", { id: waits });
  ask(p, "Early/1", "issue", { title: "Old", scope: "x", acceptance: "y", dependencies: [] });
  ask(p, "Early/1", "release", { id: waits });
  at(1);
  const first = start(60);
  assign(taken, first, { minutes: 50 });
  assign(waits, first, { minutes: 50 });
  ask(p, "Builder/1", "claim", { id: taken });
  for (const id of [plain, moved, steps]) ask(p, "Builder/2", "claim", { id });
  ask(p, "Builder/2", "release", { id: plain, note: "Stuck" });
  ask(p, "Builder/2", "release", { id: moved, note: "Stuck too" });
  // Accepted, opened again and left there.
  ask(p, "Builder/3", "claim", { id: reopened });
  deliver(reopened, "Builder/3");
  write(p, { type: "close", id: reopened });
  write(p, {
    type: "edit",
    id: reopened,
    fields: { kind: "Issue", title: "Reopened", stage: "To do" },
  });
  // Let go of with a note, then done after all.
  ask(p, "Builder/4", "claim", { id: again });
  ask(p, "Builder/4", "release", { id: again, note: "Not today" });
  ask(p, "Builder/4", "claim", { id: again });
  deliver(again, "Builder/4");
  at(6);
  const step = ask(p, "Builder/2", "task", { parent: steps, title: "Parse" }).id;
  ask(p, "Builder/2", "claim", { id: step });
  at(9);
  ask(p, "Builder/2", "progress", { id: step, note: "Half" });
  at(62);
  // No checkpoint was asked for, so the last word was due at the cutoff.
  expect(of(taken)).toMatchObject({ outcome: "unconfirmed", owed: iso(51) });
  // What the earlier holder did is not this session's.
  expect(of(waits)).toMatchObject({ outcome: "notStarted" });
  expect(of(waits)).not.toHaveProperty("worker");
  expect(closing().triage).toEqual([]);
  expect(of(reopened)).not.toHaveProperty("accepted");
  expect(of(again)).toMatchObject({ outcome: "delivered" });
  expect(of(again)).not.toHaveProperty("note");
  // A report on a step is word of the work above it.
  expect(of(steps)).toMatchObject({ worker: { last: { at: iso(9), type: "progress" } } });

  // Taken up again: by a claim, by hand, or by an assignment in a second session.
  at(70);
  ask(p, "Other/1", "claim", { id: plain });
  write(p, {
    type: "edit",
    id: reopened,
    fields: { kind: "Issue", title: "Reopened", stage: "Doing" },
  });
  expect(of(plain)).toMatchObject({
    outcome: "released",
    note: "Stuck",
    worker: { name: "Builder" },
    movedOn: { type: "claim", by: "Other (agent, 1)" },
  });
  expect(of(reopened)).toMatchObject({ movedOn: { type: "edit" } });
  const second = start(60);
  assign(taken, second, { minutes: 50 }, { was: 50 });
  ask(p, "Other/2", "claim", { id: taken });
  ask(p, "Other/2", "decide", {
    id: taken,
    question: "Which port?",
    why: "Two are free",
    default: "3000",
    blocks: false,
  });
  // The first session's holder is still the one that never said they stopped.
  const left = of(taken, { session: first });
  expect(left).toMatchObject({
    outcome: "unconfirmed",
    worker: { name: "Builder", session: "1", confirmed: false },
    movedOn: { type: "assign" },
  });
  expect(left).not.toHaveProperty("waits");
  b.store.close();
});

test("long texts are cut after secrets are hidden, wherever they stand (PH-9)", async () => {
  const b = await bench();
  const { p, ask, issue, assign, write } = b;
  const { closing, of } = reader(b);
  const key = `sk-ant-${"a1B2".repeat(8)}`;
  const [one, two] = [issue("Check"), issue("Choose")] as [string, string];
  const session = write(p, {
    type: "session",
    action: {
      type: "start",
      objectives: [`Try ${key}`],
      coordinator: null,
      timeZone: "UTC",
      length: { type: "minutes", minutes: 60 },
    },
  });
  assign(one, session, { objective: `Use ${key}`, verification: `Log in with ${key}` });
  ask(p, "Builder/1", "claim", { id: one });
  const filler = "word ".repeat(197);
  ask(p, "Builder/1", "review", {
    id: one,
    note: "Done",
    evidence: `${filler}${key} and more after it`,
    verification: "Fine",
    remaining: "None",
    release: true,
  });
  ask(p, "Builder/2", "claim", { id: two });
  ask(p, "Builder/2", "decide", {
    id: two,
    question: `Keep ${key}?`,
    why: "It is old",
    default: "Yes",
    blocks: true,
  });
  at(70);
  expect(JSON.stringify(closing())).not.toContain("sk-ant");
  expect(closing().workSession.objectives).toEqual(["Try [hidden]"]);
  expect(of(one).assignment).toMatchObject({
    objective: "Use [hidden]",
    verification: "Log in with [hidden]",
  });
  const { evidence } = of(one).delivered;
  expect(evidence.length).toBeLessThanOrEqual(1001);
  expect(evidence.startsWith(filler.trim())).toBe(true);
  expect(of(two)).toMatchObject({
    hold: expect.stringContaining("[hidden]"),
    waits: [{ question: "Keep [hidden]?" }],
  });
  b.store.close();
});

test("a review's parts are read from its note once, however it is written (PH-9)", async () => {
  const { p, ask, issue, start, assign, get, write } = await bench();
  const id = issue("Parser");
  const session = start(60);
  assign(id, session);
  ask(p, "Builder/one", "claim", { id });
  const words = "\nEvidence · a\nVerification · b".repeat(400);
  write(p, { type: "review", id, note: `Done${words}` }, "Builder/one");
  write(p, { type: "session", action: { type: "finish", id: session } });
  const before = performance.now();
  for (let n = 0; n < 200; n++) closingHandoff({ ...get(p), id: `${p}${n}` }, session, new Date());
  // A hundredth of a second each at most, where the old pattern took over a tenth.
  expect(performance.now() - before).toBeLessThan(2000);
});
