import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { Sessions } from "../apps/desktop/agents";
import type { Project } from "../packages/contracts";
import { readyToDispatch, refusalText } from "../packages/core/control";
import { reserved } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { at, bench, iso, type Reply, refusal, setClock, uuid } from "./timed";

/* Timed work stops at its cutoff, and its worker can always stop safely (PH-4). */
setClock();
const report = { note: "Done", evidence: "Commit", verification: "Tests", remaining: "None" };
type Bench = Awaited<ReturnType<typeof bench>>;
const sessionAct = ({ write, p }: Bench, id: string, type: string, more: object = {}) =>
  write(p, { type: "session", action: { type, id, ...more } });

test("a ready claim is taken just before the deadline and refused at it (PH-4)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign, row, item, get } = b;
  const [early, late, waiting] = [issue("Early"), issue("Late"), issue("Waiting")];
  const session = start(60);
  for (const id of [early, late, waiting]) assign(id, session, { minutes: 45 });
  at(60 - 1 / 60_000);
  // The lease runs on past the deadline: it is the holder's time to wind down.
  expect(ask(p, "Builder/one", "claim", { id: early })).toMatchObject({
    ok: true,
    claimedUntil: new Date(Date.parse(iso(90)) - 1).toISOString(),
    assignment: { cutoff: iso(60), cutoffBy: "session" },
  });
  expect(row(late)).not.toHaveProperty("timeGate");
  at(60);
  const { revision } = get(p);
  const gate = { reason: "over", cutoff: iso(60), cutoffBy: "session" };
  expect(ask(p, "Builder/two", "claim", { id: late })).toMatchObject({
    ok: false,
    reason: "over",
    why: expect.stringContaining(iso(60)),
    timeGate: gate,
  });
  expect(get(p).revision).toBe(revision);
  expect(item(late)).toMatchObject({ stage: "To do", lease: null, assignment: { started: null } });
  expect(row(late)).toMatchObject({ timeGate: gate });
  expect(ask(p, "Builder/two", "queue").items).toMatchObject([
    { id: early, timeGate: gate },
    { id: late, timeGate: gate },
    { id: waiting, timeGate: gate },
  ]);
  // Nor is work whose time is over offered to be dispatched. Other work is.
  const ready = () => readyToDispatch([get(p)], () => 0).map((r) => r.item.id);
  assign(issue("Another", { lane: "Now" }), start(30), {}, { to: null });
  const another = ready();
  expect(another).toHaveLength(1);
  at(90);
  expect(ready()).toEqual([]);
  b.store.close();
});

test("an assignment's own cutoff stops that work and no other (PH-4)", async () => {
  const b = await bench();
  const { p, write, ask, issue, start, assign, row, seen } = b;
  const [short, long, plain] = [issue("Short"), issue("Long"), issue("Untimed")];
  const session = start(240);
  assign(short, session, { minutes: 30, followUp: long });
  assign(long, session, { minutes: 120 });
  ask(p, "Builder/one", "claim", { id: short });
  at(20);
  expect(seen(short).followUp).toMatchObject({ ready: true });
  ask(p, "Builder/one", "release", { id: short, note: "Stuck" });
  at(30);
  expect(ask(p, "Builder/two", "claim", { id: short })).toMatchObject({
    reason: "over",
    timeGate: { reason: "over", cutoff: iso(30), cutoffBy: "assignment" },
  });
  for (const id of [long, plain])
    expect(ask(p, "Builder/two", "claim", { id })).toMatchObject({ ok: true });
  // The coordinator gives more, on the number it read.
  assign(short, session, { minutes: 60, followUp: long }, { was: 30 });
  expect(row(short)).not.toHaveProperty("timeGate");
  expect(ask(p, "Builder/two", "claim", { id: short })).toMatchObject({
    ok: true,
    assignment: { started: iso(0), cutoff: iso(60) },
  });
  // Less time closes it at once: this is how a coordinator stops one worker.
  at(40);
  assign(short, session, { minutes: 35, followUp: long }, { was: 60 });
  expect(row(short)).toMatchObject({ timeGate: { cutoff: iso(35), cutoffBy: "assignment" } });
  // A follow-up nobody has started is ready while its time lasts.
  const then = issue("Then");
  assign(then, session, { minutes: 30 });
  assign(short, session, { minutes: 35, followUp: then }, { was: 35 });
  expect(seen(short).followUp).toMatchObject({ ready: true });
  sessionAct(b, session, "finish");
  expect(seen(short).followUp).toMatchObject({ stage: "To do", ready: false });
  // Another project has a clock of its own, or none.
  const other = b.store.save({
    version: 2,
    requestId: uuid(),
    expectedRevision: 0,
    fields: { title: "Elsewhere", key: "EL" },
  }).id;
  const there = write(other, { type: "create", fields: { kind: "Issue", title: "There" } });
  expect(ask(other, "Builder/two", "claim", { id: there })).toMatchObject({ ok: true });
  b.store.close();
});

test("a pause blocks starts and renewals until it is resumed, and untimed work goes on (PH-4)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign, row, seen, item } = b;
  const [mine, next, plain] = [issue("Mine"), issue("Next"), issue("Untimed")];
  const session = start(240);
  assign(mine, session, { minutes: 120, checkpoint: 20 });
  assign(next, session, { minutes: 60 });
  ask(p, "Builder/one", "claim", { id: mine });
  ask(p, "Builder/two", "claim", { id: plain });
  at(10);
  sessionAct(b, session, "pause");
  const gate = { reason: "sessionPaused", cutoff: iso(120), cutoffBy: "assignment" };
  expect(row(mine)).toMatchObject({ timeGate: gate });
  // Work that has not started has only the session's deadline.
  expect(ask(p, "Builder/two", "claim", { id: next })).toMatchObject({
    reason: "sessionPaused",
    why: expect.stringContaining("paused"),
    timeGate: { reason: "sessionPaused", cutoff: iso(240), cutoffBy: "session" },
  });
  // The note is kept and the claim is not renewed.
  expect(ask(p, "Builder/one", "progress", { id: mine, note: "Stopped here" })).toMatchObject({
    ok: true,
    claimedUntil: iso(30),
    timeGate: gate,
  });
  expect(ask(p, "Builder/two", "progress", { id: plain, note: "Going on" })).toMatchObject({
    ok: true,
    claimedUntil: iso(40),
  });
  at(35);
  // Nothing is due while the owner has paused the work.
  expect(seen(mine).checkpoint).toMatchObject({ next: null, overdue: false });
  sessionAct(b, session, "resume");
  // The pause ran out the claim, not the assignment: the worker claims again.
  expect(ask(p, "Builder/one", "progress", { id: mine, note: "Back" })).toMatchObject({
    reason: "expired",
  });
  expect(ask(p, "Builder/one", "claim", { id: mine })).toMatchObject({
    ok: true,
    claimedUntil: iso(65),
    assignment: { started: iso(0), cutoff: iso(120) },
  });
  expect(item(mine)?.lease?.until).toBe(iso(65));
  // Time that is up is over, also in a pause: resuming would not bring it back.
  sessionAct(b, session, "pause");
  at(120);
  expect(row(mine)).toMatchObject({ timeGate: { reason: "over", cutoffBy: "assignment" } });
  expect(row(next)).toMatchObject({ timeGate: { reason: "sessionPaused" } });
  at(240);
  expect(row(next)).toMatchObject({ timeGate: { reason: "over", cutoffBy: "session" } });
  b.store.close();
});

test("after the cutoff the holder can report, deliver and let go, with no more time (PH-4)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign, item, seen } = b;
  const ids = ["Release", "Review", "Handoff", "Delivered"].map((title) =>
    issue(title, { resources: [`src/${title}`] }),
  );
  const [release, review, handoff, delivered] = ids as [string, string, string, string];
  const session = start(240);
  for (const id of ids) {
    assign(id, session, { minutes: 60, checkpoint: 25 });
    ask(p, "Builder/one", "claim", { id });
  }
  at(25);
  for (const id of ids) ask(p, "Builder/one", "progress", { id, note: "Half" });
  at(50);
  for (const id of ids) ask(p, "Builder/one", "progress", { id, note: "Nearly" });
  ask(p, "Builder/one", "review", { id: delivered, ...report, candidate: "abc1234" });
  at(61);
  const kept = { ok: true, claimedUntil: iso(80), timeGate: { reason: "over", cutoff: iso(60) } };
  for (const id of ids)
    expect(ask(p, "Builder/one", "progress", { id, note: "Last word" })).toMatchObject(kept);
  // The last word settles the checkpoint, and a note does not pull work back out of Review.
  expect(seen(release).checkpoint).toMatchObject({
    last: { at: iso(61) },
    next: null,
    overdue: false,
  });
  expect(item(delivered)).toMatchObject({ stage: "Review", candidate: "abc1234" });
  expect(item(delivered)?.check).toBeTruthy();
  // Nobody else gets in while the holder winds down, nor after it.
  expect(ask(p, "Other/one", "release", { id: release })).toMatchObject({ reason: "claimed" });
  expect(ask(p, "Other/one", "claim", { id: release })).toMatchObject({ reason: "claimed" });
  expect(ask(p, "Builder/one", "release", { id: release, note: "Out of time" })).toMatchObject({
    ok: true,
    claimedUntil: null,
  });
  expect(ask(p, "Other/one", "claim", { id: release })).toMatchObject({ reason: "over" });
  expect(ask(p, "Builder/one", "review", { id: review, ...report })).toMatchObject({
    ...kept,
    stage: "Review",
    request: { kind: "verify" },
  });
  const pass = { kind: "Agent", recipient: "Closer", note: "Yours" };
  expect(ask(p, "Builder/one", "handoff", { id: handoff, ...pass })).toMatchObject({ ok: true });
  expect(ask(p, "Closer/one", "claim", { id: handoff })).toMatchObject({ reason: "over" });
  // Every reservation stands.
  for (const id of ids) expect(reserved(item(id) as never)).toHaveLength(1);
  b.store.close();
});

test("a worker whose claim ran out can still leave its evidence once time is up (PH-4)", async () => {
  const b = await bench();
  const { p, write, ask, issue, start, assign, item, seen } = b;
  const titles = ["Release", "Review", "Handoff", "Taken", "Edited", "Returned", "Shelved"];
  const ids = titles.map((title) => issue(title, { resources: [`src/${title}`] }));
  const [release, review, handoff, taken, edited, sentBack, shelved] = ids as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  const session = start(240);
  for (const id of ids) {
    assign(id, session, { minutes: 60, checkpoint: 25 });
    ask(p, "Builder/one", "claim", { id });
  }
  at(20);
  ask(p, "Builder/one", "review", { id: sentBack, ...report, release: true });
  write(p, { type: "return", id: sentBack, note: "Wrong unit" });
  at(40);
  const note = (id: string, who = "Builder/one") =>
    ask(p, who, "progress", { id, note: "Tests pass, docs are missing" });
  // With time left the rule is the old one: claim again.
  expect(note(release)).toMatchObject({ reason: "expired" });
  ask(p, "Other/one", "claim", { id: taken });
  write(p, {
    type: "edit",
    id: edited,
    fields: {
      kind: "Issue",
      title: "Edited",
      stage: "Doing",
      worker: { kind: "Agent", name: "Other" },
    },
  });
  for (const stage of ["To do", "Doing"])
    write(p, { type: "edit", id: shelved, fields: { kind: "Issue", title: "Shelved", stage } });
  at(75);
  expect(ask(p, "Builder/one", "claim", { id: release })).toMatchObject({ reason: "over" });
  // A comment clears the lapsed lease from the item, and does not shut the worker out.
  write(p, { type: "comment", id: release, note: "Where is Builder?" });
  expect(note(release, "Builder/two")).toMatchObject({ reason: "expired" });
  expect(note(release)).toMatchObject({
    ok: true,
    stage: "Doing",
    claimedUntil: null,
    timeGate: { reason: "over" },
  });
  expect(item(release)?.lease).toBeNull();
  expect(seen(release)).toMatchObject({
    state: "lapsed",
    stopped: { how: "lapsed", at: iso(30) },
    checkpoint: { last: { at: iso(75) }, next: null, overdue: false },
  });
  // Letting go says that it stopped on purpose, once.
  expect(ask(p, "Builder/one", "release", { id: release, note: "Out of time" })).toMatchObject({
    ok: true,
  });
  expect(seen(release)).toMatchObject({
    state: "released",
    stopped: { how: "released", at: iso(75), by: "Builder", note: "Out of time" },
    workers: [{ session: "one", ended: { how: "released", at: iso(75) } }],
  });
  expect(ask(p, "Builder/one", "release", { id: release })).toMatchObject({ reason: "expired" });
  expect(ask(p, "Builder/one", "review", { id: review, ...report })).toMatchObject({
    ok: true,
    stage: "Review",
    claimedUntil: null,
    request: { kind: "verify" },
  });
  expect(seen(review)).toMatchObject({ workers: [{ ended: { how: "reviewed" } }] });
  expect(note(review)).toMatchObject({ reason: "expired" });
  const pass = { kind: "Agent", recipient: "Closer", note: "Yours" };
  expect(ask(p, "Builder/one", "handoff", { id: handoff, ...pass })).toMatchObject({ ok: true });
  expect(seen(handoff)).toMatchObject({ state: "handedOff", stopped: { to: "Closer" } });
  // Whoever took over, by a claim or by the owner's hand, is not overridden.
  expect(note(taken)).toMatchObject({ reason: "expired" });
  expect(note(taken, "Other/one")).toMatchObject({ ok: true });
  for (const id of [edited, sentBack, shelved])
    expect(note(id)).toMatchObject({ reason: "expired" });
  for (const id of [release, review, handoff, taken])
    expect(reserved(item(id) as never)).toHaveLength(1);
  b.store.close();
});

test("an agent's task stops with the owner's work it belongs to (PH-4)", async () => {
  const b = await bench();
  const { p, write, ask, issue, start, assign, item, row } = b;
  const id = issue("Import", { resources: [] });
  const session = start(240);
  assign(id, session, { minutes: 60 });
  ask(p, "Builder/one", "claim", { id });
  const task = (title: string) => ask(p, "Builder/one", "task", { parent: id, title }).id as string;
  const [own, later, spare, given] = [task("Own"), task("Later"), task("Spare"), task("Given")];
  const part = write(p, {
    type: "create",
    fields: { kind: "Subtask", title: "The owner's own", parent: id },
  });
  for (const minutes of [25, 50]) {
    at(minutes);
    ask(p, "Builder/one", "progress", { id, note: "Nearly" });
  }
  ask(p, "Builder/one", "claim", { id: own });
  at(65);
  expect(row(later)).toMatchObject({ timeGate: { reason: "over", cutoff: iso(60) } });
  expect(ask(p, "Builder/one", "claim", { id: later })).toMatchObject({
    reason: "over",
    timeGate: { cutoff: iso(60) },
  });
  // The owner's own subtask has no assignment, so it is untimed.
  expect(row(part)).not.toHaveProperty("timeGate");
  expect(ask(p, "Builder/two", "claim", { id: part })).toMatchObject({ ok: true });
  expect(ask(p, "Builder/one", "progress", { id: own, note: "So far" })).toMatchObject({
    ok: true,
    claimedUntil: iso(80),
  });
  // What was finished is recorded, and what remains can be written down as a step.
  expect(ask(p, "Builder/one", "review", { id: own, ...report })).toMatchObject({ stage: "Done" });
  expect(ask(p, "Builder/one", "review", { id: spare, ...report })).toMatchObject({
    stage: "Done",
  });
  const rest = ask(p, "Builder/one", "task", { parent: id, title: "Left over" });
  expect(rest).toMatchObject({ ok: true });
  // Not started by hand either, through the work method.
  const doing = (extra: object = {}) => ({
    kind: "Subtask",
    title: "By hand",
    parent: id,
    stage: "Doing",
    ...extra,
  });
  expect(
    refusal(() =>
      write(
        p,
        { type: "create", fields: doing(), creator: { kind: "Agent", name: "Lead" } },
        "Lead/one",
      ),
    ),
  ).toMatchObject({ reason: "over" });
  expect(
    refusal(() => write(p, { type: "edit", id: later, fields: doing() }, "Lead/one")),
  ).toMatchObject({ reason: "over" });
  // A task whose claim ran out, under work that somebody else has taken since.
  assign(id, session, { minutes: 200 }, { was: 60 });
  ask(p, "Builder/one", "claim", { id: given });
  ask(p, "Builder/one", "release", { id });
  at(100);
  ask(p, "Other/one", "claim", { id });
  assign(id, session, { minutes: 90 }, { was: 200 });
  expect(ask(p, "Builder/one", "progress", { id: given, note: "Mine" })).toMatchObject({
    reason: "claimed",
  });
  expect(ask(p, "Other/one", "release", { id })).toMatchObject({ ok: true });
  expect(ask(p, "Builder/one", "progress", { id: given, note: "Mine" })).toMatchObject({
    ok: true,
  });
  expect(item(given)?.lease).toBeNull();
  b.store.close();
});

test("the owner and the work method meet the same gate, in their own words (PH-4)", async () => {
  const b = await bench();
  const { p, get, write, issue, start, assign, item } = b;
  const id = issue("Check", { resources: [] });
  const session = start(60);
  assign(id, session, { minutes: 45 });
  const claim = { type: "claim", id, worker: { kind: "Human", name: "Owner" } };
  const move = (stage: string) => ({
    type: "edit",
    id,
    fields: { kind: "Issue", title: "Check", stage },
  });
  sessionAct(b, session, "pause");
  const paused = { reason: "sessionPaused", why: expect.stringContaining("paused") };
  expect(refusal(() => write(p, claim))).toMatchObject(paused);
  expect(refusal(() => write(p, claim, "Lead/one"))).toMatchObject(paused);
  expect(refusal(() => write(p, move("Doing")))).toMatchObject(paused);
  expect(refusalText(get(p), id, "sessionPaused")).toBe(
    "Nothing was saved, because DE-1 belongs to a work session you paused. Resume the session first.",
  );
  at(60);
  for (const stage of ["Doing", "Review"])
    expect(refusal(() => write(p, move(stage)))).toMatchObject({ reason: "over" });
  expect(refusalText(get(p), id, "over")).toBe(
    "Nothing was saved. The time for DE-1 ran out on December 21 at 3:00 PM (UTC). It needs more time before anybody can work on it again.",
  );
  // Other fields can be changed, and work done elsewhere can be marked Done.
  write(p, move("To do"));
  write(p, move("Done"));
  expect(item(id)).toMatchObject({ stage: "Done" });
  b.store.close();
});

test("an ended assignment can be taken away once its session is over, but not by its worker (PH-4)", async () => {
  const b = await bench();
  const { p, write, ask, issue, start, assign, item, row } = b;
  const id = issue("Check");
  const session = start(60);
  assign(id, session, { minutes: 30 });
  ask(p, "Lead/worker", "claim", { id });
  at(45);
  const away = { type: "assign", id, to: null, was: 30, terms: null };
  // The session is open, so more time is the way on.
  expect(refusal(() => write(p, away))).toMatchObject({ reason: "started" });
  sessionAct(b, session, "finish");
  expect(refusal(() => write(p, away, "Lead/worker"))).toMatchObject({ reason: "forbidden" });
  write(p, away, "Lead/one");
  expect(item(id)).not.toHaveProperty("assignment");
  expect(row(id)).not.toHaveProperty("timeGate");
  expect(ask(p, "Builder/two", "claim", { id })).toMatchObject({ ok: true });
  b.store.close();
});

test("a pause, an extension, a claim and the clock race to one outcome, also after a restart (PH-4)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-gate-"));
  const path = join(dir, "catalog.sqlite");
  try {
    const b = await bench(path);
    const { p, get, issue, start, assign, write } = b;
    const [first, second, third] = [issue("First"), issue("Second"), issue("Third")];
    const session = start(60);
    for (const id of [first, second, third]) assign(id, session, { minutes: 120 });
    const worker = { kind: "Agent", name: "Builder" };
    const send = (
      store: Bench["store"],
      action: object,
      expectedRevision: number,
      requestId = uuid(),
      agent = true,
    ) =>
      store.work(
        { projectId: p, requestId, expectedRevision, action },
        agent ? "g-Builder/one" : "owner",
        agent ? "Builder" : undefined,
      );
    // Both read the same revision. Whichever lands first, the other looks again.
    const seen = get(p).revision;
    const pause = { type: "session", action: { type: "pause", id: session } };
    write(p, pause);
    expect(() => send(b.store, { type: "claim", id: first, worker }, seen)).toThrow();
    expect(
      refusal(() => send(b.store, { type: "claim", id: first, worker }, get(p).revision))?.reason,
    ).toBe("sessionPaused");
    sessionAct(b, session, "resume");
    at(50);
    const before = get(p).revision;
    const accepted = uuid();
    send(b.store, { type: "claim", id: first, worker }, before, accepted);
    expect(() => send(b.store, pause, before, uuid(), false)).toThrow();
    // The deadline passes. A second worker's claim was refused and is sent again as it was.
    at(60);
    const refused = uuid();
    const again = () =>
      send(b.store, { type: "claim", id: second, worker }, get(p).revision, refused);
    expect(refusal(again)?.reason).toBe("over");
    // Too late to extend: this session stays over, before and after a restart.
    const extend = { type: "extend", id: session, was: iso(60), end: iso(180) };
    expect(refusal(() => write(p, { type: "session", action: extend }))?.reason).toBe("over");
    b.store.close();
    const store = await openCatalog(path);
    const now = () => store.get(p) as Project;
    expect(
      refusal(() => send(store, { type: "claim", id: second, worker }, now().revision, refused))
        ?.reason,
    ).toBe("over");
    // The claim taken in time gives its first reply again and writes nothing.
    const { revision } = now();
    expect(send(store, { type: "claim", id: first, worker }, before, accepted).revision).toBe(
      before + 1,
    );
    expect(now().revision).toBe(revision);
    // Still the holder after the restart, with nothing added to its claim.
    const note = send(store, { type: "progress", id: first, note: "Bye" }, revision);
    expect(note.history.at(-1)?.work).toMatchObject({ item: { lease: { until: iso(80) } } });
    store.close();
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  rmSync(dir, { recursive: true, force: true });
});

test("an extension made in time opens the gate for a claim that was refused (PH-4)", async () => {
  const b = await bench();
  const { p, get, ask, issue, start, assign, write } = b;
  const id = issue("Check");
  const session = start(60);
  assign(id, session, { minutes: 20 });
  ask(p, "Builder/one", "claim", { id });
  ask(p, "Builder/one", "release", { id });
  at(20);
  const command = {
    projectId: p,
    requestId: uuid(),
    action: { type: "claim", id, worker: { kind: "Agent", name: "Builder" } },
  };
  const again = () =>
    b.store.work({ ...command, expectedRevision: get(p).revision }, "g-Builder/two", "Builder");
  expect(refusal(again)?.reason).toBe("over");
  // A longer session gives the assignment no more than its own allowance.
  write(p, {
    type: "session",
    action: { type: "extend", id: session, was: iso(60), end: iso(180) },
  });
  expect(refusal(again)?.reason).toBe("over");
  assign(id, session, { minutes: 90 }, { was: 20 });
  expect(again().revision).toBe(get(p).revision);
  b.store.close();
});

test("an older connector meets the same rule, and its renewal adds nothing (PH-4)", async () => {
  const b = await bench();
  const { p, get, issue, start, assign, item } = b;
  const id = issue("Check");
  const next = issue("Next");
  const session = start(60);
  assign(id, session, { minutes: 20 });
  assign(next, session, { minutes: 20 });
  const agents = new Sessions(b.store as never, async () => ({}), Date.now);
  const { id: grant } = await agents.open({ type: "session", name: "Builder" } as never);
  const info = { id: grant, name: "Builder", started: Date.now() };
  // What a connector of tools level 6 sends: no assignment, no gate, an old level.
  const old = (operation: string, payload: object) =>
    (agents as unknown as { route(...a: unknown[]): Promise<Reply> }).route(
      info,
      {
        schemaVersion: 1,
        requestId: uuid(),
        operation,
        session: "one",
        client: { version: "0.19.0", tools: 6 },
        payload: { projectId: p, expectedRevision: get(p).revision, ...payload },
      },
      () => {},
    );
  try {
    expect(await old("claim", { id })).toMatchObject({ ok: true, outdated: true });
    at(25);
    expect(await old("progress", { id, note: "Renew" })).toMatchObject({
      ok: true,
      claimedUntil: iso(30),
    });
    expect(item(id)?.lease?.until).toBe(iso(30));
    sessionAct(b, session, "finish");
    expect(await old("claim", { id: next })).toMatchObject({ ok: false, reason: "over" });
  } finally {
    agents.close();
    b.store.close();
  }
});

test("a step can't start before the work above it, whose time it goes by (PH-4)", async () => {
  const b = await bench();
  const { p, write, ask, issue, start, assign, seen } = b;
  const id = issue("Import", { resources: [] });
  const claim = (one: string, who = "Builder/one") => ask(p, who, "claim", { id: one });
  const first = start(60);
  assign(id, first, { minutes: 30 });
  claim(id);
  const step = ask(p, "Builder/one", "task", { parent: id, title: "Left over" }).id as string;
  ask(p, "Builder/one", "release", { id, note: "Later" });
  sessionAct(b, first, "finish");
  at(10);
  const again = start(240);
  assign(id, again, { minutes: 30 }, { was: 30 });
  expect(seen(id)).toMatchObject({ state: "scheduled", started: null });
  // The step alone would run without a limit, and nobody would seem to work on it.
  const early = { ok: false, reason: "forbidden", why: expect.stringContaining("Claim it first") };
  expect(claim(step)).toMatchObject(early);
  expect(
    refusal(() =>
      write(
        p,
        {
          type: "create",
          fields: { kind: "Subtask", title: "By hand", parent: id, stage: "Doing" },
        },
        "Builder/one",
      ),
    ),
  ).toMatchObject({ reason: "forbidden" });
  expect(claim(id)).toMatchObject({ ok: true });
  expect(claim(step)).toMatchObject({ ok: true });
  expect(seen(id)).toMatchObject({ started: iso(10), cutoff: iso(40) });
  at(41);
  expect(claim(step)).toMatchObject({ reason: "over", timeGate: { cutoff: iso(40) } });
});

test("the time runs when a step is already under way as the work is assigned (PH-4)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign, seen } = b;
  const id = issue("Import", { resources: [] });
  ask(p, "Builder/one", "claim", { id });
  const step = ask(p, "Builder/one", "task", { parent: id, title: "Parse" }).id as string;
  ask(p, "Builder/one", "claim", { id: step });
  ask(p, "Builder/one", "release", { id, note: "Only the step for now" });
  at(5);
  assign(id, start(240), { minutes: 30 });
  expect(seen(id)).toMatchObject({ started: iso(5), cutoff: iso(35) });
});

test("work given to another worker is out of the first one's hands, also at the end (PH-4)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign } = b;
  const id = issue("Import", { resources: [] });
  const session = start(240);
  assign(id, session, { minutes: 120 });
  ask(p, "Builder/one", "claim", { id });
  at(40);
  sessionAct(b, session, "pause");
  // Nobody else has it yet, so its worker may still say where it stands.
  expect(ask(p, "Builder/one", "progress", { id, note: "Half" })).toMatchObject({ ok: true });
  assign(id, session, { minutes: 120 }, { to: "Tester", was: 120 });
  expect(ask(p, "Builder/one", "review", { id, ...report })).toMatchObject({ ok: false });
  expect(ask(p, "Builder/one", "release", { id, note: "Mine" })).toMatchObject({ ok: false });
});

test("who let go before the time began may give the worker more of it (PH-4)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign, seen } = b;
  const id = issue("Import", { resources: [] });
  const session = start(240);
  ask(p, "Lead/one", "claim", { id });
  at(2);
  ask(p, "Lead/one", "release", { id, note: "For Builder" });
  assign(id, session, { minutes: 60 });
  at(5);
  ask(p, "Builder/one", "claim", { id });
  at(20);
  const more = (who: string) =>
    refusal(() => assign(id, session, { minutes: 90 }, { was: 60, who }));
  // The worker's own session still can't.
  expect(more("Builder/one")).toMatchObject({ reason: "forbidden" });
  expect(more("Lead/one")).toBeNull();
  expect(seen(id)).toMatchObject({ cutoff: iso(95) });
});
