import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { Sessions } from "../apps/desktop/agents";
import { Paths } from "../packages/core/alerts";
import { overlap } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import { at, bench, iso, type Reply, setClock, uuid } from "./timed";

/* What a coordinator has to act on and no entry says, each shown until it is dealt with (PH-8). */
setClock();
const report = { note: "Done", evidence: "Commit", verification: "Tests", remaining: "None" };
type Bench = Awaited<ReturnType<typeof bench>>;
const lead = "Lead/one";
/** What an agent sees in the feed: the names of the alerts, or whole replies. */
function reader({ ask, p, get }: Bench, projectId = p) {
  const feed = (who = lead, payload: object = {}, more: Reply = {}) =>
    ask(projectId, who, "feed", payload, more);
  const alerts = (who = lead, payload: object = {}) => feed(who, payload).alerts as Reply[];
  const names = (who = lead, payload: object = {}) => alerts(who, payload).map((a) => a.event);
  const deal = (id: string, event: string | number, who = lead, more: Reply = {}) =>
    ask(projectId, who, "acknowledge", { id, event }, more);
  const revision = () => get(projectId).revision;
  return { feed, alerts, names, deal, revision };
}
const sessionAct = ({ write, p }: Bench, id: string, type: string, more: object = {}) =>
  write(p, { type: "session", action: { type, id, ...more } });

test("a late report is alerted once, and the next one is another alert (PH-8)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign, store } = b;
  const { feed, alerts, names, deal, revision } = reader(b);
  const id = issue("Check");
  const session = start(480);
  assign(id, session, { minutes: 400, checkpoint: 20 });
  ask(p, "Builder/one", "claim", { id });
  at(19);
  expect(names()).toEqual([]);
  at(20);
  const before = revision();
  const [late] = alerts();
  expect(late).toMatchObject({
    event: `late@${iso(20)}`,
    kind: "late",
    id,
    key: "DE-1",
    title: "Check",
    at: iso(20),
    to: "Builder",
    last: { at: iso(0), type: "claim", by: "Builder (agent, one)" },
  });
  // It is the same alert however often and however late it is read, and reading writes nothing.
  at(25);
  expect(names()).toEqual([`late@${iso(20)}`]);
  expect(feed(lead, { waiting: true }).alerts).toEqual(alerts());
  expect(feed(lead, { after: feed().cursor }).alerts).toHaveLength(1);
  expect(revision()).toBe(before);
  expect(store.alertAcknowledgements(p)).toEqual([]);
  // The worker finds it as its own.
  expect(names("Builder/one", { mine: true })).toEqual([`late@${iso(20)}`]);
  expect(names(lead, { mine: true })).toEqual([]);

  expect(deal(id, `late@${iso(20)}`)).toMatchObject({
    ok: true,
    id,
    key: "DE-1",
    event: `late@${iso(20)}`,
    state: "waiting",
    acknowledged: { by: "Lead", at: iso(25) },
  });
  expect(names()).toEqual([]);
  // It counts by name, so in a new session too. Another agent has a list of its own.
  expect(names("Lead/two")).toEqual([]);
  expect(alerts("Checker/one")).toMatchObject([
    { event: `late@${iso(20)}`, acknowledged: [{ by: "Lead", at: iso(25) }] },
  ]);
  expect(revision()).toBe(before);

  // The report comes: nothing is late, and routine progress makes no noise.
  ask(p, "Builder/one", "progress", { id, note: "Half" });
  expect(names("Checker/one")).toEqual([]);
  expect(feed(lead, { waiting: true })).toMatchObject({ events: [], alerts: [] });
  // Dealing with one that is over says so and keeps no record.
  expect(deal(id, `late@${iso(20)}`, "Checker/one")).toMatchObject({ ok: true, state: "settled" });
  expect(deal(id, `late@${iso(20)}`, "Checker/one")).not.toHaveProperty("acknowledged");
  expect(deal(id, `late@${iso(20)}`)).toMatchObject({
    state: "settled",
    acknowledged: { by: "Lead", at: iso(25) },
  });
  expect(store.alertAcknowledgements(p)).toHaveLength(1);
  at(45);
  expect(names()).toEqual([`late@${iso(45)}`]);
  // While the owner has paused the session no report is due.
  sessionAct(b, session, "pause");
  expect(names()).toEqual([]);
  sessionAct(b, session, "resume");
  // One request is one alert, also on the same item.
  const requestId = uuid();
  expect(deal(id, `late@${iso(45)}`, lead, { requestId })).toMatchObject({ ok: true });
  expect(deal(id, `late@${iso(20)}`, lead, { requestId })).toMatchObject({
    ok: false,
    reason: "conflict",
  });
  // Another interval is another time to report by.
  assign(id, session, { minutes: 400, checkpoint: 10 }, { was: 400 });
  expect(names()).toEqual([`late@${iso(35)}`]);
  store.close();
});

test("a near cutoff, the session's deadline and a reassessment each come up once (PH-8)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign, store } = b;
  const { alerts, names, deal } = reader(b);
  const [short, long, spare] = [issue("Short"), issue("Long"), issue("Never started")];
  const session = start(240);
  assign(short, session, { minutes: 60, checkpoint: 60 });
  assign(long, session, { minutes: 240, reassess: 100 });
  assign(spare, session, { minutes: 10 });
  for (const id of [short, long]) ask(p, "Builder/one", "claim", { id });
  at(44);
  expect(names()).toEqual([]);
  // How early is the reader's choice, and does not change the name.
  expect(names(lead, { lead: 16 })).toEqual([`cutoff@${iso(60)}`]);
  at(45);
  expect(alerts()).toMatchObject([
    {
      event: `cutoff@${iso(60)}`,
      kind: "cutoff",
      id: short,
      at: iso(60),
      to: "Builder",
      passed: false,
      cutoffBy: "assignment",
      // Its claim ran out at minute 30, with nobody saying why.
      work: "lapsed",
    },
  ]);
  // More time is another cutoff.
  assign(short, session, { minutes: 90, checkpoint: 60 }, { was: 60 });
  expect(names()).toEqual([]);
  at(75);
  expect(names()).toEqual([`late@${iso(60)}`, `cutoff@${iso(90)}`]);
  deal(short, `cutoff@${iso(90)}`);
  at(90);
  // The time is up and nobody said anything. That is one alert, already dealt with, and not a late report too.
  expect(names()).toEqual([]);
  expect(alerts("Checker/one")).toMatchObject([{ event: `cutoff@${iso(90)}`, passed: true }]);

  at(100);
  expect(alerts()).toMatchObject([
    { event: `reassess@${iso(100)}`, kind: "reassess", id: long, at: iso(100), to: null },
  ]);
  assign(long, session, { minutes: 240, reassess: 300 }, { was: 240 });
  expect(names()).toEqual([]);

  // The session ends the other item's time, so the warning is about the session, once.
  at(224);
  expect(names()).toEqual([]);
  at(225);
  expect(alerts()).toMatchObject([
    { event: `deadline@${iso(240)}`, kind: "deadline", id: session, key: null, at: iso(240) },
  ]);
  sessionAct(b, session, "extend", { was: iso(240), end: iso(300) });
  // With a longer session the item's own time is what ends first.
  expect(names()).toEqual([`cutoff@${iso(240)}`]);
  at(285);
  expect(names()).toEqual([`cutoff@${iso(240)}`, `deadline@${iso(300)}`]);
  expect(deal(session, `deadline@${iso(300)}`)).toMatchObject({ ok: true, key: null });
  deal(long, `cutoff@${iso(240)}`);
  at(300);
  // Over: nothing more about the session, and nothing about work that nobody started.
  expect(names()).toEqual([]);
  // Letting go of it is an event of its own, so the alert has done its work.
  ask(p, "Builder/one", "release", { id: long, note: "Out of time" });
  expect(names("Checker/one")).toEqual([`cutoff@${iso(90)}`]);
  store.close();
});

test("work in hand when the owner ends the session is alerted, and delivered work is not (PH-8)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign, store } = b;
  const { alerts } = reader(b);
  const [mine, given] = [issue("Mine"), issue("Given")];
  const session = start(240);
  for (const id of [mine, given]) {
    assign(id, session, { minutes: 120, reassess: 20 });
    ask(p, "Builder/one", "claim", { id });
  }
  ask(p, "Builder/one", "review", { id: given, ...report, candidate: "abc1234" });
  at(25);
  sessionAct(b, session, "finish");
  expect(alerts()).toMatchObject([
    { event: `cutoff@${iso(25)}`, id: mine, passed: true, cutoffBy: "session" },
  ]);
  expect(alerts()).toHaveLength(1);
  store.close();
});

test("work that something held back is alerted when it can start, once for each time (PH-8)", async () => {
  const b = await bench();
  const { p, get, write, ask, issue, store } = b;
  const { alerts, names, deal, revision } = reader(b);
  const now = { lane: "Now" };
  const first = issue("First", { ...now, resources: ["src/a.ts"] });
  const second = issue("Second", { ...now, dependencies: [first] });
  const same = issue("Same file", { ...now, resources: ["src"] });
  issue("Filed ready", now);
  // Filed ready to start is routine.
  expect(names()).toEqual([]);
  ask(p, "Builder/one", "claim", { id: first });
  ask(p, "Builder/one", "review", { id: first, ...report, candidate: "abc1234", release: true });
  expect(names()).toEqual([]);
  write(p, { type: "close", id: first });
  const closed = revision();
  expect(alerts()).toMatchObject([
    {
      event: `ready@${closed}`,
      kind: "ready",
      id: second,
      key: "DE-2",
      stage: "To do",
      at: iso(0),
      to: null,
      because: { event: closed, type: "close", id: first, key: "DE-1" },
    },
    { event: `ready@${closed}`, id: same, because: { key: "DE-1" } },
  ]);
  // Two items freed by one entry are dealt with one by one.
  deal(second, `ready@${closed}`);
  expect(alerts().map((a) => a.id)).toEqual([same]);
  ask(p, "Builder/one", "claim", { id: same });
  expect(names("Checker/one")).toEqual([`ready@${closed}`]);
  ask(p, "Builder/one", "review", { id: same, ...report, release: true });

  // A blocker that comes back and goes again is a change.
  write(p, { type: "hold", id: second, reason: "After the show" });
  expect(names("Checker/one")).toEqual([]);
  write(p, { type: "unhold", id: second });
  expect(alerts()).toMatchObject([
    { event: `ready@${revision()}`, id: second, because: { type: "unhold", key: "DE-2" } },
  ]);
  // Routine notes and edits on it change nothing.
  const name = names();
  write(p, { type: "comment", id: second, note: "Soon" });
  write(p, {
    type: "edit",
    id: second,
    fields: { ...now, kind: "Issue", title: "Renamed", dependencies: [first] },
  });
  expect(names()).toEqual(name);
  // Taken up, it is no longer waiting to start, also after its claim runs out.
  ask(p, "Builder/one", "claim", { id: second });
  expect(names()).toEqual([]);
  at(31);
  expect(names()).toEqual([]);

  // Released because it was held: free again when the hold goes, though it is in Doing.
  const third = issue("Third", now);
  ask(p, "Builder/one", "claim", { id: third });
  write(p, { type: "hold", id: third, reason: "Wait" });
  // Work somebody still holds is theirs to go on with.
  write(p, { type: "unhold", id: third });
  expect(names()).toEqual([]);
  write(p, { type: "hold", id: third, reason: "Wait" });
  ask(p, "Builder/one", "release", { id: third, note: "Held" });
  write(p, { type: "unhold", id: third });
  expect(alerts()).toMatchObject([{ id: third, stage: "Doing" }]);
  ask(p, "Builder/one", "claim", { id: third });

  // The owner takes an idea up, or moves an epic out of Later. An idea by itself is not work yet.
  const idea = ask(p, "Builder/one", "idea", { title: "Maybe" }).id;
  const epic = issue("Print the case", { kind: "Epic", lane: "Later" });
  const later = issue("Some day", { parent: epic });
  // Nor is a finding the owner has not accepted, whatever stops standing in its way.
  const need = issue("Needed", now);
  const found = ask(p, "Builder/one", "issue", {
    title: "Leak",
    scope: "The importer",
    acceptance: "No leak",
    dependencies: [need],
  });
  expect(found).toMatchObject({ ok: true });
  const done = (id: string, title: string) =>
    write(p, { type: "edit", id, fields: { ...now, kind: "Issue", title, stage: "Done" } });
  done(need, "Needed");
  write(p, { type: "edit", id: found.id, fields: { ...now, kind: "Issue", title: "Leak" } });
  expect(names()).toEqual([]);
  write(p, { type: "accept", id: idea });
  write(p, { type: "edit", id: epic, fields: { ...now, kind: "Epic", title: "Print the case" } });
  expect(alerts().map((a) => [a.id, a.because.type])).toEqual([
    [idea, "accept"],
    [later, "edit"],
  ]);
  // Closed by hand, there is nothing left to start.
  done(later, "Some day");
  expect(alerts().map((a) => a.id)).toEqual([idea]);
  expect(get(p).revision).toBe(get(p).history.length);
  store.close();
});

test("an answer is one notice, a new candidate frees its retest, and an agent's step is no news (PH-8)", async () => {
  const b = await bench();
  const { p, get, write, ask, issue, store } = b;
  const { feed, alerts, names } = reader(b);
  const id = issue("Check", { lane: "Now" });
  ask(p, "Builder/one", "claim", { id });
  const step = ask(p, "Builder/one", "task", { parent: id, title: "Parse" }).id;
  const after = ask(p, "Builder/one", "task", { parent: id, title: "Then", dependencies: [step] });
  ask(p, "Builder/one", "claim", { id: step });
  ask(p, "Builder/one", "review", { id: step, ...report });
  expect(after).toMatchObject({ ok: true });
  expect(names()).toEqual([]);
  const { request } = ask(p, "Builder/one", "decide", {
    id,
    question: "Knots?",
    default: "Yes",
    blocks: true,
  });
  ask(p, "Builder/one", "release", { id, note: "Waiting" });
  // A coordinator can put the question away for itself. It can't answer it.
  const asked = feed(lead, { waiting: true }).events[0];
  expect(asked).toMatchObject({ kind: "decision", to: "owner" });
  expect(ask(p, lead, "acknowledge", { id, event: asked.event })).toMatchObject({ ok: true });
  expect(
    ask(p, lead, "answer", { id, request: request.id, outcome: "answered", note: "Yes" }),
  ).toMatchObject({ ok: false });
  expect(ask(p, lead, "claim", { id })).toMatchObject({ reason: "held" });
  write(p, {
    type: "answer",
    id,
    request: request.id,
    outcome: "answered",
    note: "Yes",
    decision: { id: uuid() },
  });
  expect(feed(lead, { waiting: true })).toMatchObject({
    events: [{ type: "release" }, { type: "answer", to: "Builder" }],
    alerts: [],
  });

  const retest = issue("Retest", {
    lane: "Now",
    dependencies: [id],
    retests: [{ dependency: id, candidate: "abc1234" }],
    assignee: { kind: "Agent", name: "Checker" },
  });
  const deliver = (candidate: string) => {
    ask(p, "Builder/one", "claim", { id });
    ask(p, "Builder/one", "review", { id, ...report, candidate, release: true });
  };
  deliver("fff9999");
  expect(names()).toEqual([]);
  deliver("abc1234");
  const freed = names();
  expect(alerts()).toMatchObject([{ id: retest, to: "Checker", because: { type: "review" } }]);
  expect(names("Checker/one", { mine: true })).toEqual(freed);
  deliver("fff9999");
  expect(names()).toEqual([]);
  deliver("abc1234");
  expect(names()).not.toEqual(freed);
  // What is over waits for nobody, so nothing is said of its delivery.
  const past = feed().events.filter((e: Reply) => e.state !== "waiting");
  expect(past.length).toBeGreaterThan(0);
  for (const e of past) expect(e).not.toHaveProperty("delivery");
  // A failed check says so, beside the note that says what is wrong.
  const verify = feed(lead, { waiting: true }).events.at(-1).request;
  write(p, { type: "return", id, request: verify.id, note: "Wrong unit" });
  expect(feed(lead, { waiting: true }).events.at(-1)).toMatchObject({
    type: "return",
    outcome: "failed",
    note: "Wrong unit",
    to: "Builder",
  });
  deliver("abc1234");
  write(p, { type: "return", id, note: "Again" });
  expect(feed(lead, { waiting: true }).events.at(-1)).not.toHaveProperty("outcome");
  expect(get(p).revision).toBe(get(p).history.length);
  store.close();
});

test("the index of paths agrees with the rule for one pair (PH-8)", () => {
  const paths = ["src", "SRC/a.ts", "src/a.ts/b", "src/ab", "docs", "docs/x/y", "x", "branch:x"];
  const index = new Paths();
  for (const p of paths) index.set(p, [p]);
  const agree = (listed: string[]) => {
    for (const p of paths)
      expect([...index.touching([p])].sort(), p).toEqual(
        listed.filter((other) => overlap(p, other)).sort(),
      );
  };
  agree(paths);
  index.set("src", []);
  agree(paths.slice(1));
  index.set("docs", ["docs", "docs/x"]);
  index.set("docs", ["docs"]);
  agree(paths.slice(1));
  expect(index.touching([])).toEqual(new Set());
});

test("a step's reservation does not hold back the work above it (PH-8)", async () => {
  const b = await bench();
  const { p, write, ask, issue, store } = b;
  const { alerts } = reader(b);
  const files = { lane: "Now", resources: ["src/a.ts"] };
  const id = issue("Check", files);
  const other = issue("Same file", files);
  ask(p, "Builder/one", "claim", { id });
  const step = ask(p, "Builder/one", "task", { parent: id, title: "Parse" }).id;
  expect(ask(p, "Builder/one", "claim", { id: step, resources: ["src/a.ts"] }).ok).toBe(true);
  // Its holder stops, and the owner puts it back with nothing reserved, while the step goes on.
  ask(p, "Builder/one", "release", { id, note: "Stopped" });
  write(p, {
    type: "edit",
    id,
    fields: { ...files, kind: "Issue", title: "Check", stage: "To do" },
  });
  expect(alerts()).toEqual([]);
  ask(p, "Builder/one", "review", { id: step, ...report, release: true });
  expect(alerts()).toMatchObject([{ id: other, because: { id: step } }]);
  expect(alerts()).toHaveLength(1);
  store.close();
});

test("timed work outside its time is not ready, and is when its time comes back (PH-8)", async () => {
  const b = await bench();
  const { p, write, issue, start, assign, store } = b;
  const { names } = reader(b);
  const id = issue("Check", { lane: "Now" });
  write(p, { type: "hold", id, reason: "Wait" });
  const session = start(60);
  assign(id, session, { minutes: 30 });
  write(p, { type: "unhold", id });
  const free = names();
  expect(free).toHaveLength(1);
  sessionAct(b, session, "pause");
  expect(names()).toEqual([]);
  sessionAct(b, session, "resume");
  expect(names()).toEqual(free);
  at(60);
  expect(names()).toEqual([]);
  store.close();
});

test("a coordinator that comes back after an outage finds what is new, and nothing twice (PH-8)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-alerts-"));
  const path = join(dir, "catalog.sqlite");
  try {
    const a = await bench(path);
    const { p } = a;
    const one = reader(a);
    const [first, second, third] = ["First", "Second", "Third"].map((t) => a.issue(t)) as [
      string,
      string,
      string,
    ];
    const session = a.start(60);
    a.assign(first, session, { minutes: 60, checkpoint: 20 });
    a.assign(second, session, { minutes: 60 });
    a.ask(p, "Builder/one", "claim", { id: first });
    a.ask(p, "Builder/two", "claim", { id: second });
    a.ask(p, "Builder/two", "review", { id: second, ...report, release: true });
    at(20);
    const delivered = one.feed(lead, { waiting: true }).events[0].event;
    one.deal(second, delivered);
    // The reply to this one is lost with the connection.
    const requestId = uuid();
    const reply = one.deal(first, `late@${iso(20)}`, lead, { requestId });
    const revision = one.revision();
    a.store.close();

    // Hub was closed past the deadline. Nothing ran, and nothing was written.
    at(90);
    const b = await bench(path);
    const { store } = b;
    const again = reader(b);
    expect(again.deal(first, `late@${iso(20)}`, lead, { requestId })).toMatchObject({
      ok: true,
      acknowledged: reply.acknowledged,
    });
    const now = again.feed("Lead/later", { waiting: true });
    expect(now).toMatchObject({
      revision,
      workSession: { state: "over" },
      events: [],
      alerts: [{ event: `cutoff@${iso(60)}`, id: first, passed: true }],
    });
    // The same read gives the same, and the session is not started again by it.
    expect(again.feed("Lead/later", { waiting: true })).toEqual({
      ...now,
      requestId: expect.any(String),
    });
    for (const id of [first, third])
      expect(b.ask(p, "Lead/later", "claim", { id })).toMatchObject(
        id === first ? { ok: false, reason: "over" } : { ok: true },
      );
    again.deal(first, `cutoff@${iso(60)}`, "Lead/later");
    expect(again.names()).toEqual([]);
    expect(store.alertAcknowledgements(p)).toHaveLength(2);
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("alerts stay in their project and with those who may read them (PH-8)", async () => {
  const b = await bench();
  const { p, get, write, ask, store } = b;
  const here = reader(b);
  const other = store.save({
    version: 2,
    requestId: uuid(),
    expectedRevision: 0,
    fields: { title: "Other", key: "OT" },
  }).id;
  const free = (projectId: string) => {
    const id = write(projectId, {
      type: "create",
      fields: { kind: "Issue", title: "X", lane: "Now" },
    });
    write(projectId, { type: "hold", id, reason: "Wait" });
    write(projectId, { type: "unhold", id });
    return { id, event: `ready@${get(projectId).revision}` };
  };
  const mine = free(p);
  const theirs = free(other);
  expect(here.names()).toEqual([mine.event]);
  expect(reader(b, other).names()).toEqual([theirs.event]);
  // An item of another project can't be named, by ID or by key.
  for (const id of [theirs.id, "OT-1"])
    expect(here.deal(id, theirs.event)).toMatchObject({ ok: false, reason: "unavailable" });
  expect(reader(b, other).names()).toEqual([theirs.event]);
  // A work grant reads alerts as it reads the feed. A read-only grant does neither.
  expect(here.feed(lead, {}, { full: false }).alerts).toHaveLength(1);
  const readOnly = { full: false, write: false };
  expect(here.feed(lead, {}, readOnly)).toMatchObject({ ok: false, reason: "forbidden" });
  expect(here.deal(mine.id, mine.event, lead, readOnly)).toMatchObject({ reason: "forbidden" });
  expect(JSON.stringify(here.feed())).not.toContain("g-");
  // A name is a kind and a time or a revision, and nothing else.
  for (const event of [
    "",
    "ready",
    "ready@",
    "late@soon",
    "other@5",
    `x${mine.event}`,
    `${mine.event} `,
  ])
    expect(here.deal(mine.id, event)).toMatchObject({ ok: false, reason: "invalid" });
  for (const wrong of [0, 1441, 1.5])
    expect(here.feed(lead, { lead: wrong })).toMatchObject({ ok: false, reason: "invalid" });
  // One request ID is one write, here and in every other kind.
  const conflict = { ok: false, reason: "conflict", cause: "replayed" };
  const requestId = uuid();
  expect(here.deal(mine.id, mine.event, lead, { requestId })).toMatchObject({ ok: true });
  const next = free(p);
  expect(here.deal(next.id, next.event, lead, { requestId })).toMatchObject(conflict);
  expect(ask(p, lead, "idea", { title: "Y" }, { requestId })).toMatchObject(conflict);
  const release = write(p, { type: "hold", id: mine.id, reason: "Wait" });
  const hold = get(p).revision;
  expect(here.deal(mine.id, hold, lead, { requestId })).toMatchObject(conflict);
  expect(here.deal(next.id, next.event, lead, { requestId: release })).toMatchObject(conflict);
  const event = uuid();
  here.deal(mine.id, hold, lead, { requestId: event });
  expect(here.deal(next.id, next.event, lead, { requestId: event })).toMatchObject(conflict);
  expect(here.names()).toEqual([next.event]);
  // More than a page is said, and the rest comes once the first are dealt with.
  const more = Array.from({ length: 26 }, () => free(p));
  const page = here.feed();
  expect(page.alerts).toHaveLength(25);
  expect(page.moreAlerts).toBe(true);
  for (const a of page.alerts) here.deal(a.id, a.event);
  expect(here.names()).toEqual(more.slice(-2).map((a) => a.event));
  expect(here.feed()).toMatchObject({ moreAlerts: false });
  store.close();
});

test("delivery says whether the coordinator has dealt with it, can read it, or has no access (PH-8)", async () => {
  const b = await bench();
  const { p, write, issue, store } = b;
  const id = issue("Check", { lane: "Now" });
  write(p, { type: "hold", id, reason: "Wait" });
  write(p, { type: "unhold", id });
  write(p, { type: "hold", id: issue("Held"), reason: "Later" });
  const sessions = new Sessions(store as never, async () => ({}), Date.now);
  const open = (name: string, scope?: { projectId: string; write: boolean }) =>
    sessions.open((scope ? { type: "grant", name, ...scope } : { type: "session", name }) as never);
  const call = (grant: string, name: string, operation: string, payload: object, scope?: object) =>
    (sessions as unknown as { route(...a: unknown[]): Promise<Reply> }).route(
      { id: grant, name, started: Date.now(), scope },
      {
        schemaVersion: 1,
        requestId: uuid(),
        operation,
        session: "one",
        payload: { projectId: p, ...payload },
      },
      () => {},
    );
  try {
    const builder = await open("Builder");
    const seen = async () => {
      const { delivery, events, alerts } = await call(builder.id, "Builder", "feed", {
        waiting: true,
      });
      return [delivery, events[0].delivery, alerts[0].delivery];
    };
    // Without a coordinator it is about whoever reads.
    expect(await seen()).toEqual([{ to: "Builder", reachable: true }, "queued", "queued"]);
    write(p, {
      type: "session",
      action: {
        type: "start",
        objectives: ["Ship"],
        coordinator: { kind: "Agent", name: "Lead" },
        timeZone: "UTC",
        length: { type: "minutes", minutes: 60 },
      },
    });
    const away = [{ to: "Lead", reachable: false }, "unavailable", "unavailable"];
    expect(await seen()).toEqual(away);
    // A grant that can't read this project's feed does not reach it.
    const elsewhere = await open("Lead", { projectId: uuid(), write: true });
    const reading = await open("Lead", { projectId: p, write: false });
    expect(await seen()).toEqual(away);
    sessions.close(elsewhere.id);
    sessions.close(reading.id);
    const work = await open("Lead", { projectId: p, write: true });
    const waits = [{ to: "Lead", reachable: true }, "queued", "queued"];
    expect(await seen()).toEqual(waits);
    // Pausing every agent leaves reading open.
    sessions.pause(true);
    expect(await seen()).toEqual(waits);
    sessions.pause(false);
    const scope = { projectId: p, write: true, expires: Date.now() + 3_600_000 };
    const { alerts } = await call(work.id, "Lead", "feed", {}, scope);
    const { event } = alerts[0];
    expect(await call(work.id, "Lead", "acknowledge", { id, event }, scope)).toMatchObject({
      ok: true,
    });
    expect(await seen()).toEqual([{ to: "Lead", reachable: true }, "queued", "acknowledged"]);
    // The coordinator's access ends. What it has dealt with stays dealt with.
    sessions.close(work.id);
    expect(await seen()).toEqual([{ to: "Lead", reachable: false }, "unavailable", "acknowledged"]);
    // A grant whose hour is over is no way in, also before anything has closed it.
    await open("Lead", { projectId: p, write: true });
    expect((await seen())[0]).toMatchObject({ reachable: true });
    at(60);
    write(p, {
      type: "session",
      action: {
        type: "start",
        objectives: ["Ship"],
        coordinator: { kind: "Agent", name: "Lead" },
        timeZone: "UTC",
        length: { type: "minutes", minutes: 60 },
      },
    });
    expect((await seen())[0]).toMatchObject({ to: "Lead", reachable: false });
  } finally {
    sessions.close();
    store.close();
  }
});

test("a v29 catalog upgrades after a backup, and what was dealt with is kept (PH-8)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-alerts-"));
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
    const { p } = a;
    const id = a.issue("Check", { lane: "Now" });
    a.write(p, { type: "hold", id, reason: "Wait" });
    a.write(p, { type: "unhold", id });
    const event = `ready@${a.get(p).revision}`;
    const before = a.get(p);
    a.store.close();
    const old = new DatabaseSync(path);
    old.exec("DROP TABLE alert_acknowledgement; PRAGMA user_version=29");
    old.close();
    const b = await bench(path);
    const { store } = b;
    expect(b.get(p)).toEqual(before);
    const again = reader(b);
    expect(again.names()).toEqual([event]);
    again.deal(id, event);
    store.close();
    expect(version(path)).toBe(41);
    const backups = readdirSync(`${path}.backups`).filter((n) => n.includes("-migration-"));
    expect(backups).toHaveLength(1);
    restoreBackup(join(`${path}.backups`, backups[0] as string), join(dir, "back"));
    expect(version(join(dir, "back", "catalog.sqlite"))).toBe(29);

    const saved = await saveBackup(path);
    restoreBackup(saved, join(dir, "restored"));
    const kept = await openCatalog(join(dir, "restored", "catalog.sqlite"));
    expect(kept.alertAcknowledgements(p)).toEqual([{ id, event, agent: "Lead", at: iso(0) }]);
    kept.close();
    // A backup that names this schema but has no such table is refused.
    const file = join(saved, "catalog.sqlite");
    const broken = new DatabaseSync(file);
    broken.exec("DROP TABLE alert_acknowledgement");
    broken.close();
    const manifest = JSON.parse(readFileSync(join(saved, "manifest.json"), "utf8"));
    manifest.database = createHash("sha256").update(readFileSync(file)).digest("hex");
    writeFileSync(join(saved, "manifest.json"), JSON.stringify(manifest));
    expect(() => restoreBackup(saved, join(dir, "broken"))).toThrow(
      "no such table: alert_acknowledgement",
    );
    const out = join(dir, "export");
    await exportCatalog(dir, out);
    expect(JSON.parse(readFileSync(join(out, "acknowledgements.json"), "utf8"))).toEqual({
      version: 1,
      acknowledgements: [],
      alerts: [{ projectId: p, id, event, agent: "Lead", at: iso(0) }],
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
