import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import { workSaid } from "../packages/core/activity";
import { stints } from "../packages/core/assignments";
import { historySince } from "../packages/core/clients";
import { workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { restoreBackup } from "../packages/sqlite/recovery";
import { at, bench, iso, type Reply, refusal, setClock, uuid } from "./timed";

/* Timed assignments (PH-3). */
setClock();

test("an assignment waits unclaimed, apart from who claims it (PH-3)", async () => {
  const { store, p, ask, issue, start, assign, seen, row, item } = await bench();
  const id = issue("Check");
  const next = issue("Integrate");
  const session = start(240);
  assign(id, session, { checkpoint: 25, followUp: next });
  // Dispatched to Builder and claimed by nobody. Its time has not started.
  expect(row(id)).toMatchObject({
    stage: "To do",
    holder: null,
    claimedUntil: null,
    assignment: {
      state: "scheduled",
      for: { kind: "Agent", name: "Builder" },
      started: null,
      cutoff: null,
      minutesLeft: { session: 240, assignment: 120, claim: null },
      checkpoint: { every: 25, last: null, next: null, overdue: false },
    },
  });
  // The list gives no free text, which a read-only grant would see.
  expect(JSON.stringify(row(id).assignment)).not.toContain("parser");
  expect(seen(id)).toMatchObject({
    session,
    objective: "Check the parser",
    verification: "The parser tests pass",
    minutes: 120,
    followUp: { key: "DE-2", ready: true },
    workers: [],
  });
  expect(ask(p, "Builder/one", "queue").items).toMatchObject([
    { id, assignment: { state: "scheduled" } },
  ]);
  // Somebody else takes it: the dispatch and the claim are both shown.
  at(10);
  expect(ask(p, "Other/two", "claim", { id })).toMatchObject({
    ok: true,
    assignment: { state: "working", objective: "Check the parser", cutoff: iso(130) },
  });
  expect(row(id)).toMatchObject({
    holder: { name: "Other", session: "two" },
    assignment: { for: { name: "Builder" }, started: iso(10) },
  });
  expect(item(id)?.assignee).toEqual({ kind: "Agent", name: "Builder" });
  store.close();
});

test("the cutoff is the earlier limit, and session, assignment and claim time run apart (PH-3)", async () => {
  const { store, p, ask, issue, start, assign, seen, write } = await bench();
  // Two hours for a check and three for an integration are only numbers in a write.
  const check = issue("Check");
  const join = issue("Integrate");
  const session = start(240);
  assign(check, session, { minutes: 120 });
  assign(join, session, { minutes: 180 });
  ask(p, "Builder/one", "claim", { id: check });
  at(90);
  ask(p, "Builder/two", "claim", { id: join });
  expect(seen(check)).toMatchObject({
    cutoff: iso(120),
    cutoffBy: "assignment",
    minutesLeft: { session: 150, assignment: 30, claim: 0 },
  });
  // Three hours from here would run past the session, which ends first.
  expect(seen(join)).toMatchObject({
    cutoff: iso(240),
    cutoffBy: "session",
    minutesLeft: { session: 150, assignment: 180, claim: 30 },
  });
  // The owner adds time to the session: the assignment gets no more than its own.
  write(p, {
    type: "session",
    action: { type: "extend", id: session, was: iso(240), end: iso(600) },
  });
  expect(seen(join)).toMatchObject({ cutoff: iso(270), cutoffBy: "assignment" });
  expect(seen(check)).toMatchObject({ cutoff: iso(120) });
  // Finishing early ends every assignment's time.
  at(100);
  write(p, { type: "session", action: { type: "finish", id: session } });
  expect(seen(join)).toMatchObject({
    cutoff: iso(100),
    cutoffBy: "session",
    minutesLeft: { session: 0 },
  });
  store.close();
});

test("renewing, releasing, replacing a worker or assigning again adds no time (PH-3)", async () => {
  const { store, p, get, ask, issue, start, assign, seen } = await bench();
  const id = issue("Check");
  const session = start(480);
  assign(id, session);
  const cutoff = { started: iso(0), cutoff: iso(120) };
  expect(ask(p, "Builder/one", "claim", { id }).assignment).toMatchObject(cutoff);
  at(20);
  expect(ask(p, "Builder/one", "progress", { id, note: "Half" })).toMatchObject({
    ok: true,
    claimedUntil: iso(50),
    assignment: { ...cutoff, minutesLeft: { session: 460, assignment: 100, claim: 30 } },
  });
  ask(p, "Builder/one", "release", { id, note: "Lunch" });
  at(40);
  ask(p, "Builder/two", "claim", { id });
  expect(seen(id)).toMatchObject(cutoff);
  ask(p, "Builder/two", "handoff", { id, kind: "Agent", recipient: "Other", note: "Yours" });
  at(60);
  ask(p, "Other/one", "claim", { id });
  expect(seen(id)).toMatchObject(cutoff);
  // The same terms again, for someone else, keep the start too.
  assign(id, session, {}, { was: 120, to: "Other" });
  expect(seen(id)).toMatchObject(cutoff);

  // More time is a write of its own, on the number that was read, and it is recorded.
  expect(refusal(() => assign(id, session, { minutes: 180 }))).toMatchObject({
    reason: "mismatch",
  });
  // A session that has held it cannot give itself more, also after it let go.
  for (const who of ["Other/one", "Builder/one", "Builder/two"])
    expect(refusal(() => assign(id, session, { minutes: 180 }, { was: 120, who }))).toMatchObject({
      reason: "forbidden",
      why: expect.stringContaining("own time"),
    });
  // Less, or the same, it can.
  assign(id, session, { minutes: 110 }, { was: 120, who: "Other/one" });
  // Another session of the same name is another worker, and the owner always may.
  assign(id, session, { minutes: 150 }, { was: 110, who: "Builder/three" });
  assign(id, session, { minutes: 180 }, { was: 150, who: "", note: "Harder than it looked" });
  expect(seen(id)).toMatchObject({ started: iso(0), cutoff: iso(180) });
  const { history } = historySince(get(p), get(p).revision - 1, store.notes);
  expect(history).toMatchObject([
    { type: "assign", note: "Harder than it looked", assigned: { from: 150, to: 180 } },
  ]);
  // Taking it away and giving it back would start the time again.
  expect(refusal(() => assign(id, session, {}, { was: 180, who: "", terms: null }))).toMatchObject({
    reason: "started",
  });
  store.close();
});

test("checkpoints fall due 20 to 25 minutes after a report, and four hours call for a reassessment (PH-3)", async () => {
  const { store, p, write, ask, issue, start, assign, seen, row } = await bench();
  const id = issue("Overnight");
  const session = start(600);
  assign(id, session, { minutes: 480, checkpoint: 20, reassess: 240 });
  ask(p, "Builder/one", "claim", { id, note: "Starting" });
  at(19);
  expect(seen(id).checkpoint).toMatchObject({
    every: 20,
    last: { at: iso(0), type: "claim", by: "Builder (agent, one)" },
    next: iso(20),
    overdue: false,
  });
  at(20);
  expect(row(id).assignment.checkpoint).toMatchObject({ next: iso(20), overdue: true });
  at(22);
  expect(ask(p, "Builder/one", "progress", { id, note: "Parsed" }).assignment).toMatchObject({
    checkpoint: { last: { at: iso(22), type: "progress" }, next: iso(42), overdue: false },
  });
  // The coordinator sets another interval, which counts from the last report.
  at(30);
  assign(id, session, { minutes: 480, checkpoint: 25, reassess: 240 }, { was: 480 });
  expect(seen(id).checkpoint).toMatchObject({ every: 25, next: iso(47), overdue: false });
  // A write on the worker's own task is a report as well; another agent's note is not.
  at(40);
  const task = ask(p, "Builder/one", "task", { parent: id, title: "Step" }).id;
  ask(p, "Builder/one", "claim", { id: task });
  at(41);
  ask(p, "Lead/one", "issue", { title: "Seen", scope: "s", acceptance: "a", dependencies: [] });
  // Nor is its work on another item, or the owner taking over one of its steps.
  const spare = ask(p, "Builder/one", "task", { parent: id, title: "Spare" }).id;
  write(p, { type: "claim", id: spare, worker: { kind: "Human", name: "Alex" } });
  ask(p, "Builder/one", "claim", { id: issue("Elsewhere") });
  expect(seen(id).checkpoint).toMatchObject({ last: { at: iso(40) }, next: iso(65) });

  // Reassessment is due four hours after the assignment was last made.
  at(269);
  expect(seen(id).reassess).toEqual({ every: 240, at: iso(270), due: false });
  at(270);
  expect(row(id).assignment.reassess).toEqual({ every: 240, at: iso(270), due: true });
  assign(id, session, { minutes: 480, checkpoint: 25, reassess: 240 }, { was: 480 });
  expect(seen(id)).toMatchObject({
    reassess: { at: iso(510), due: false },
    cutoff: iso(480),
  });
  // Close to the cutoff the next checkpoint is the cutoff itself.
  at(470);
  ask(p, "Builder/one", "claim", { id });
  expect(seen(id).checkpoint).toMatchObject({ next: iso(480) });
  store.close();
});

test("a release while blocked, a lapsed claim and a handoff read apart, with everyone who held it (PH-3)", async () => {
  const { store, p, write, ask, issue, start, assign, seen, row } = await bench();
  const id = issue("Check");
  const session = start(480);
  assign(id, session, { minutes: 400, checkpoint: 25 });
  ask(p, "Builder/one", "claim", { id });
  at(10);
  ask(p, "Builder/one", "decide", { id, question: "Knots?", default: "Yes", blocks: true });
  ask(p, "Builder/one", "release", { id, note: "Waiting for the unit" });
  at(60);
  // Stopped on purpose: no checkpoint is due, and what blocks it is beside it.
  expect(row(id)).toMatchObject({
    hold: expect.stringContaining("Knots?"),
    expired: false,
    assignment: {
      state: "released",
      stopped: { how: "released", at: iso(10), by: "Builder", session: "one" },
      checkpoint: { next: null, overdue: false, last: { at: iso(10), type: "release" } },
    },
  });
  expect(seen(id).stopped).toMatchObject({ note: "Waiting for the unit" });
  // A note is free text, so the list, which a read-only grant sees, leaves it out.
  expect(JSON.stringify(row(id).assignment)).not.toContain("Waiting");
  write(p, { type: "unhold", id });
  ask(p, "Builder/two", "claim", { id });
  at(100);
  // Nobody said anything: the claim ran out at minute 90.
  const lapsed = {
    state: "lapsed",
    stopped: { how: "lapsed", at: iso(90), by: "Builder", session: "two" },
    checkpoint: { overdue: true, next: iso(85) },
  };
  expect(row(id)).toMatchObject({ expired: true, assignment: lapsed });
  // A later note clears the lapsed lease from the item, and it still reads as lapsed.
  write(p, { type: "comment", id, note: "Where is Builder?" });
  expect(row(id)).toMatchObject({ claimedUntil: null, assignment: lapsed });
  ask(p, "Other/one", "claim", { id });
  at(110);
  ask(p, "Other/one", "handoff", { id, kind: "Agent", recipient: "Closer", note: "Nearly there" });
  expect(seen(id)).toMatchObject({
    state: "handedOff",
    stopped: { how: "handedOff", to: "Closer", note: "Nearly there" },
  });
  ask(p, "Closer/one", "claim", { id });
  at(120);
  const report = { note: "Done", evidence: "Commit", verification: "Tests", remaining: "None" };
  ask(p, "Closer/one", "review", { id, ...report, release: true, candidate: "abc1234" });
  expect(seen(id)).toMatchObject({
    state: "review",
    checkpoint: { next: null, overdue: false },
    workers: [
      { name: "Builder", session: "one", from: iso(0), ended: { how: "released", at: iso(10) } },
      { name: "Builder", session: "two", from: iso(60), ended: { how: "lapsed", at: iso(90) } },
      {
        name: "Other",
        session: "one",
        from: iso(100),
        ended: { how: "handedOff", at: iso(110), to: "Closer" },
      },
      { name: "Closer", session: "one", from: iso(110), ended: { how: "reviewed", at: iso(120) } },
    ],
  });
  write(p, { type: "return", id, note: "Wrong unit" });
  expect(row(id).assignment).toMatchObject({ state: "returned", checkpoint: { next: null } });
  ask(p, "Closer/one", "claim", { id });
  expect(seen(id)).toMatchObject({ state: "working", started: iso(0), cutoff: iso(400) });
  // Never the grant behind a worker.
  expect(JSON.stringify(seen(id))).not.toContain("g-");
  store.close();
});

test("work that was reviewed and sent back never reads as abandoned (PH-3)", async () => {
  const { store, p, write, ask, issue, start, assign, seen } = await bench();
  const session = start(480);
  const report = { note: "Done", evidence: "Commit", verification: "Tests", remaining: "None" };
  // The claim outlives the review and then runs out, or is released in a write of its own.
  for (const release of [false, true]) {
    const id = issue(release ? "Released later" : "Left to run out", { resources: [] });
    assign(id, session, { checkpoint: 25 });
    ask(p, "Builder/one", "claim", { id });
    ask(p, "Builder/one", "review", { id, ...report });
    if (release) ask(p, "Builder/one", "release", { id });
    at(release ? 90 : 45);
    expect(seen(id)).toMatchObject({ state: "review", checkpoint: { next: null } });
    write(p, { type: "return", id, note: "Wrong unit" });
    expect(seen(id)).toMatchObject({
      state: "returned",
      checkpoint: { next: null, overdue: false },
      workers: [{ ended: { how: "reviewed" } }],
    });
  }
  store.close();
});

test("the owner's history names who an assignment is for and its minutes (PH-3)", async () => {
  const { store, p, get, write, issue, start, assign } = await bench();
  const id = issue("Check");
  assign(id, start(240));
  const line = () => {
    const now = get(p);
    return workSaid(now.history.at(-1) as Project["history"][number], workspace(now).items);
  };
  expect(line()).toBe("Lead gave “Check” out in a work session, to Builder for 120 minutes");
  write(p, { type: "assign", id, to: null, was: 120, terms: null });
  expect(line()).toBe("You took “Check” out of the work session");
  store.close();
});

test("assigning changes no stage, claim, reservation, hold or prerequisite, and none is skipped (PH-3)", async () => {
  const { store, p, get, write, ask, issue, start, assign, item } = await bench();
  const first = issue("First", { resources: ["src/a.ts"] });
  const second = issue("Second", { dependencies: [first], resources: [] });
  const same = issue("Same file", { resources: ["src"] });
  const retest = issue("Retest", {
    dependencies: [first],
    retests: [{ dependency: first, candidate: "abc1234" }],
    resources: [],
  });
  const held = issue("Held", { resources: [] });
  write(p, { type: "hold", id: held, reason: "After the show" });
  const session = start(480);
  ask(p, "Builder/one", "claim", { id: first });
  for (const id of [first, second, same, retest, held]) {
    const { assignment: _a, assignee: _b, revision: _c, ...before } = item(id) as Reply;
    assign(id, session);
    const { assignment, assignee: _d, revision: _e, ...after } = item(id) as Reply;
    expect(assignment).toMatchObject({ session, minutes: 120 });
    expect(after).toEqual(before);
  }
  const claim = (id: string) => ask(p, "Other/one", "claim", { id });
  expect(claim(first)).toMatchObject({ reason: "claimed" });
  expect(claim(second)).toMatchObject({ reason: "blocked", blockedBy: [{ key: "DE-1" }] });
  expect(claim(same)).toMatchObject({ reason: "reserved", reservedBy: [{ key: "DE-1" }] });
  expect(claim(held)).toMatchObject({ reason: "held", hold: "After the show" });
  const report = { note: "Done", evidence: "Commit", verification: "Tests", remaining: "None" };
  ask(p, "Builder/one", "review", { id: first, ...report, candidate: "fff9999" });
  // The retest names another candidate than was delivered.
  expect(claim(retest)).toMatchObject({ reason: "blocked", blockedBy: [{ delivered: "fff9999" }] });
  // None of the refusals started an assignment's time, and an edit keeps the assignment.
  for (const id of [second, same, retest, held]) expect(item(id)?.assignment?.started).toBeNull();
  const kept = item(second)?.assignment;
  write(p, { type: "edit", id: second, fields: { kind: "Issue", title: "Renamed" } });
  expect(item(second)).toMatchObject({ title: "Renamed", assignment: kept });
  expect(get(p).revision).toBe(get(p).history.length);
  store.close();
});

test("only open work in the open session can be assigned, and by whom (PH-3)", async () => {
  const { store, p, get, write, ask, issue, start, assign, item, seen } = await bench();
  const id = issue("Check");
  const other = issue("Other");
  const epic = write(p, { type: "create", fields: { kind: "Epic", title: "Area" } });
  const no = (run: () => unknown) => refusal(run)?.reason;
  expect(no(() => assign(id, uuid()))).toBe("over");
  const session = start(60);
  expect(no(() => assign(epic, session))).toBe("invalid");
  expect(no(() => assign(id, session, { followUp: id }))).toBe("invalid");
  expect(no(() => assign(id, session, { followUp: uuid() }))).toBe("invalid");
  expect(no(() => assign(id, session, { followUp: epic }))).toBe("invalid");
  // A report due after the time is up would never fall due.
  expect(no(() => assign(id, session, { minutes: 20, checkpoint: 25 }))).toBe("invalid");
  for (const terms of [{ minutes: 0 }, { minutes: 1.5 }, { minutes: 10081 }, { objective: " " }])
    expect(() => assign(id, session, terms)).toThrow();
  const idea = ask(p, "Builder/one", "idea", { title: "Maybe" }).id;
  expect(no(() => assign(idea, session))).toBe("invalid");
  expect(no(() => assign(id, session, { followUp: idea }))).toBe("invalid");
  // An agent's own step is not assigned: the work above it is.
  ask(p, "Builder/one", "claim", { id: other });
  const task = ask(p, "Builder/one", "task", { parent: other, title: "Step" }).id;
  expect(no(() => assign(task, session))).toBe("invalid");
  // Assigned while already claimed: the time starts now, not when it was claimed.
  at(5);
  assign(other, session, { minutes: 30 });
  expect(seen(other)).toMatchObject({ state: "working", started: iso(5), cutoff: iso(35) });

  // One that has not started can be taken away again.
  const request = assign(id, session, {}, { to: null });
  expect(item(id)).toMatchObject({ assignee: null, assignment: { id: request, started: null } });
  write(p, { type: "assign", id, to: null, was: 120, terms: null }, "Lead/one");
  expect(item(id)).not.toHaveProperty("assignment");
  expect(no(() => write(p, { type: "assign", id, to: null, was: null, terms: null }))).toBe(
    "invalid",
  );
  // The same request again is the same write.
  const requestId = uuid();
  const action = {
    type: "assign",
    id,
    to: null,
    was: null,
    terms: { session, objective: "o", verification: "v", minutes: 30 },
  };
  const command = { projectId: p, requestId, expectedRevision: get(p).revision, action };
  store.work(command, "g-Lead/one", "Lead");
  const { revision } = get(p);
  store.work(command, "g-Lead/one", "Lead");
  expect(get(p).revision).toBe(revision);

  // After the deadline nothing more is assigned in it. A new session is a new assignment.
  ask(p, "Builder/two", "claim", { id });
  at(60);
  expect(no(() => assign(id, session, {}, { was: 30 }))).toBe("over");
  expect(seen(id)).toMatchObject({ cutoff: iso(35), minutesLeft: { session: 0, assignment: 0 } });
  // Never claimed, it has no limit of its own and ends with its session.
  const missed = issue("Missed");
  const later = start(60);
  assign(missed, later, { minutes: 45 });
  at(125);
  expect(ask(p, "Other/one", "claim", { id: missed })).toMatchObject({ reason: "over" });
  expect(seen(missed)).toMatchObject({
    state: "scheduled",
    started: null,
    cutoff: iso(120),
    cutoffBy: "session",
    minutesLeft: { session: 0 },
  });
  at(119);
  assign(id, later, { minutes: 45 }, { was: 30, who: "Builder/two" });
  expect(seen(id)).toMatchObject({ session: later, state: "scheduled", started: null });
  // Work in Review or Done is not assigned.
  const report = { note: "Done", evidence: "Commit", verification: "Tests", remaining: "None" };
  ask(p, "Builder/two", "claim", { id });
  ask(p, "Builder/two", "review", { id, ...report });
  expect(no(() => assign(id, later, {}, { was: 45 }))).toBe("invalid");
  store.close();
});

test("the feed says who an assignment waits for, and an ordinary item has none (PH-3)", async () => {
  const { store, p, ask, issue, start, assign, row, seen } = await bench();
  const id = issue("Check");
  issue("Untimed");
  const session = start(240);
  assign(id, session);
  assign(id, session, {}, { was: 120, to: "Other" });
  const feed = () => ask(p, "Lead/one", "feed", { waiting: true });
  expect(feed().events).toMatchObject([
    { type: "assign", kind: "handoff", to: "Other", state: "waiting" },
  ]);
  ask(p, "Other/one", "claim", { id });
  expect(feed().events).toEqual([]);
  // New terms for work somebody already holds are routine.
  assign(id, session, { checkpoint: 20 }, { was: 120, to: "Other" });
  expect(feed().events).toEqual([]);
  const plain = ask(p, "Lead/one", "list").items[1];
  expect(plain).not.toHaveProperty("assignment");
  expect(seen(plain.id)).toBeUndefined();
  expect(row(id)).toHaveProperty("assignment");
  expect(ask(p, "Lead/one", "claim", { id: plain.id })).not.toHaveProperty("assignment");
  store.close();
});

test("a v28 catalog upgrades after a backup, and assignments survive a restart (PH-3)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-assign-"));
  const path = join(dir, "catalog.sqlite");
  const version = (file: string) => {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      return db.prepare("PRAGMA user_version").get()?.user_version;
    } finally {
      db.close();
    }
  };
  try {
    const a = await bench(path);
    const id = a.issue("Check");
    const before = a.get(a.p);
    a.store.close();
    const old = new DatabaseSync(path);
    old.exec("PRAGMA user_version=28");
    old.close();
    const store = await openCatalog(path);
    expect(store.get(a.p)).toEqual(before);
    store.close();
    expect(version(path)).toBe(44);
    const backups = readdirSync(`${path}.backups`).filter((n) => n.includes("-migration-"));
    expect(backups).toHaveLength(1);
    restoreBackup(join(`${path}.backups`, backups[0] as string), join(dir, "back"));
    expect(version(join(dir, "back", "catalog.sqlite"))).toBe(28);

    const b = await bench(join(dir, "other.sqlite"));
    const one = b.issue("Check");
    b.assign(one, b.start(240), { checkpoint: 25 });
    b.ask(b.p, "Builder/one", "claim", { id: one });
    const held = b.item(one)?.assignment;
    b.store.close();
    at(50);
    const again = await openCatalog(join(dir, "other.sqlite"));
    expect(workspace(again.get(b.p) as Project).items.get(one)?.assignment).toEqual(held);
    again.close();
    expect(id).toBeTruthy();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("work the owner takes back leaves the agent's queue with its steps, and nobody says that the agent gave it back (B151)", async () => {
  const { p, get, write, ask, issue, start, assign, row, item } = await bench();
  const [builder, tester] = [
    { kind: "Agent", name: "Builder" },
    { kind: "Agent", name: "Tester" },
  ];
  const offered = (who: string) =>
    ask(p, who, "queue").items.map((one: { id: string }) => one.id) as string[];
  const id = issue("Import", { assignee: builder });
  expect(offered("Builder/a")).toEqual([id]);
  const claim = { requestId: uuid(), expectedRevision: get(p).revision };
  const again = () =>
    ask(p, "Builder/a", "claim", { id, expectedRevision: claim.expectedRevision }, claim);
  expect(again().ok).toBe(true);
  const [held, free] = ["Parse", "Write"].map(
    (title) => ask(p, "Builder/a", "task", { parent: id, title }).requestId as string,
  ) as [string, string];
  ask(p, "Builder/a", "claim", { id: held });

  write(p, { type: "release", id });
  expect(item(id)).toMatchObject({ worker: null, assignee: null, lease: null });
  expect(item(held)).toMatchObject({ worker: null, lease: null });
  expect(offered("Builder/a")).toEqual([]);
  const told = { ok: false, reason: "expired", why: expect.stringMatching(/^The owner took this/) };
  const report = { note: "Done", evidence: "Commit", verification: "Tests", remaining: "None" };
  expect(ask(p, "Builder/a", "progress", { id, note: "Half" })).toMatchObject(told);
  expect(ask(p, "Builder/a", "progress", { id: held, note: "Half" })).toMatchObject(told);
  expect(ask(p, "Builder/a", "review", { id: free, ...report })).toMatchObject(told);
  expect(ask(p, "Builder/a", "task", { parent: id, title: "More" })).toMatchObject(told);
  // A claim sent once more doesn't invite it to claim again either.
  expect(again()).toMatchObject(told);

  // Given to somebody else, it's in their queue, and the steps are theirs to go on with.
  ask(p, "Builder/a", "claim", { id });
  ask(p, "Builder/a", "claim", { id: held });
  write(p, { type: "handoff", id, worker: tester, note: "Go on here" });
  expect(item(id)).toMatchObject({ worker: tester, assignee: tester, lease: null });
  expect([offered("Builder/a"), offered("Tester/a")]).toEqual([[], [id]]);
  expect(ask(p, "Tester/a", "claim", { id }).ok).toBe(true);
  expect(ask(p, "Tester/a", "claim", { id: held }).ok).toBe(true);
  expect(ask(p, "Builder/a", "progress", { id: held, note: "Half" })).toMatchObject({
    reason: "claimed",
  });

  // What another agent does under the work goes on, and so does an own subtask of the owner's.
  const other = issue("Export");
  const part = write(p, {
    type: "create",
    fields: { kind: "Subtask", title: "Zip", parent: other },
  });
  ask(p, "Builder/a", "claim", { id: other });
  ask(p, "Builder/a", "claim", { id: part });
  write(p, { type: "release", id: other });
  expect(item(part)?.lease).not.toBeNull();

  // In a work session it reads as taken, with the agent's own last word.
  const timed = issue("Timed");
  assign(timed, start(120), { minutes: 45 });
  ask(p, "Builder/a", "claim", { id: timed });
  at(5);
  write(p, { type: "release", id: timed });
  expect(row(timed).assignment.state).toBe("stopped");
  expect(stints(get(p), timed, new Date()).at(-1)).toMatchObject({
    ended: { how: "ended" },
    last: { type: "claim" },
  });
});
