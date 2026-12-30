import { expect, test } from "vitest";
import { closingHandoff } from "../packages/core/closing";
import { fieldsOf } from "../packages/core/control";
import { itemKeys } from "../packages/core/keys";
import {
  boardLines,
  countdown,
  handoverWords,
  sessionBoard,
  span,
  startWords,
} from "../packages/core/sessionBoard";
import { workspace } from "../packages/core/work";
import { instantAt, localTime } from "../packages/core/workSession";
import { at, bench, iso, setClock } from "./timed";

/* How an open work session stands, as the project page shows it (PH-5, ADR 0061). */
setClock();
const report = { note: "Done", evidence: "Commit", verification: "Tests", remaining: "None" };
type Bench = Awaited<ReturnType<typeof bench>>;
const reader = ({ get, p }: Bench) => {
  const board = () => {
    const b = sessionBoard(get(p), new Date(), undefined);
    if (!b) throw Error("No session is open");
    return b;
  };
  const words = (id: string) => {
    const row = board().rows.find((r) => r.item.id === id);
    if (!row) return null;
    const names = {
      time: (instant: string) => localTime(instant, "UTC").time,
      at: (instant: string) => `at ${localTime(instant, "UTC").time}`,
      key: (one: string) => itemKeys(get(p)).get(one) ?? "?",
    };
    return [
      row.group,
      ...boardLines(get(p), row, new Date(), names).map((l) =>
        l.tone ? `${l.tone}: ${l.text}` : l.text,
      ),
    ];
  };
  return { board, words };
};

test("workers with different budgets, and every way work can stand, are each told (PH-5)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign, write } = b;
  const { board, words } = reader(b);
  const [quick, long, silent, after, given, review, free, extra, idle] = [
    "Quick",
    "Long",
    "Silent",
    "After",
    "Given",
    "Review",
    "Free",
    "Extra",
    "Idle",
  ].map((title) => issue(title)) as string[];
  write(p, {
    type: "edit",
    id: after,
    fields: { kind: "Issue", title: "After", dependencies: [review] },
  });
  const session = start(120);
  assign(quick as string, session, { minutes: 45, checkpoint: 15 });
  assign(long as string, session, { minutes: 240, reassess: 60 }, { to: "Tester" });
  assign(silent as string, session, { minutes: 60, checkpoint: 20 });
  assign(after as string, session, { minutes: 30 });
  assign(given as string, session, { minutes: 90 }, { to: null });
  assign(review as string, session, { minutes: 30 });
  assign(free as string, session, { minutes: 30 });
  const claim = (id: unknown, who: string) =>
    expect(ask(p, who, "claim", { id })).toMatchObject({ ok: true });
  claim(quick, "Builder/a");
  claim(long, "Tester/b");
  claim(silent, "Builder/c");
  claim(review, "Builder/d");
  claim(free, "Builder/e");
  claim(extra, "Helper/f");
  expect(words(after as string)).toEqual([
    "waiting",
    "Assigned to Builder at 14:00, with 30 min to do it, but not started yet",
    "Blocked by DE-6",
  ]);
  at(10);
  ask(p, "Builder/a", "progress", { id: quick, note: "Half of it" });
  ask(p, "Tester/b", "progress", { id: long, note: "Going on" });
  ask(p, "Helper/f", "progress", { id: extra, note: "Going on" });
  ask(p, "Builder/d", "review", { id: review, ...report, release: true });
  ask(p, "Builder/e", "release", { id: free, note: "Something else came up" });
  at(12);
  expect(words(quick as string)).toEqual([
    "working",
    "Builder has 33 min left of 45 min",
    "Last report at 14:10",
    "The next report is due at 14:25",
  ]);
  // Its own limit is later than the end of the session, which cuts it off.
  expect(words(long as string)).toEqual([
    "working",
    "Tester has 1 h 48 min left of 4 h, because the session ends then",
    "Last report at 14:10",
    "The plan needs another look at 15:00",
  ]);
  expect(words(silent as string)).toEqual([
    "working",
    "Builder has 48 min left of 1 h",
    "The next report is due at 14:20",
  ]);
  expect(words(review as string)).toEqual([
    "review",
    "Builder finished this at 14:10",
    "wait: Waiting for you",
  ]);
  expect(words(free as string)).toEqual([
    "free",
    "Builder gave this back at 14:10",
    "Ready to start",
  ]);
  expect(words(given as string)).toEqual([
    "waiting",
    "Any agent can take this, with 1 h 30 min to do it",
    "Ready to start",
  ]);
  // Held in the session without an assignment, so without a limit.
  expect(words(extra as string)).toEqual([
    "working",
    "Helper has no time limit",
    "Last report at 14:10",
  ]);
  // What nobody took up or assigned is not the session's.
  expect(words(idle as string)).toBeNull();
  expect(board()).toMatchObject({
    phase: "running",
    counts: { lapsed: 0, working: 4, waiting: 2, free: 1, review: 1, done: 0 },
    checkpoint: { at: iso(20), id: silent, due: false },
    reassess: { at: iso(60), id: long, due: false },
  });
  // Four for twelve minutes and two for ten, while twelve went by on the clock.
  expect(span(board().effort)).toBe("1 h 8 min");

  // The prerequisite is accepted: the time its follower became free is told.
  at(15);
  write(p, { type: "close", id: review });
  expect(words(review as string)).toEqual(["done"]);
  expect(words(after as string)?.at(-1)).toBe("Ready to start since 14:15");
  // A silent worker is first late, and then its claim runs out.
  at(21);
  expect(words(silent as string)?.at(-1)).toBe("open: A report has been due since 14:20");
  expect(board().checkpoint).toEqual({ at: iso(20), id: silent, due: true });
  at(31);
  expect(words(silent as string)).toEqual([
    "lapsed",
    "open: Builder hasn't reported since 14:00",
    "open: A report has been due since 14:20",
  ]);
  expect(board().rows[0]?.item.id).toBe(silent);
  // Its half hour counts, and nothing after that.
  const before = board().effort;
  at(32);
  expect(board().effort - before).toBe(3 * 60_000);
  // The time of one is up while it is still held.
  at(39);
  ask(p, "Builder/a", "progress", { id: quick, note: "Nearly there" });
  at(46);
  expect(words(quick as string)?.slice(0, 2)).toEqual([
    "working",
    "open: Builder is still working on this, but the time for it ran out at 14:45",
  ]);
  b.store.close();
});

test("questions, corrections, handoffs and a pause read as what they are (PH-5)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign, write } = b;
  const { board, words } = reader(b);
  const [asks, back, given, moved, checked, done] = [
    "Asks",
    "Back",
    "Given",
    "Moved",
    "Checked",
    "Done",
  ].map((title) => issue(title)) as [string, string, string, string, string, string];
  const session = start(120);
  for (const id of [asks, back, given, moved, checked, done]) {
    assign(id, session, { minutes: 60, checkpoint: 30 });
    expect(ask(p, `Builder/${id.slice(0, 4)}`, "claim", { id })).toMatchObject({ ok: true });
  }
  const worker = { kind: "Agent", name: "Builder" };
  const by = (id: string) => `Builder/${id.slice(0, 4)}`;
  at(5);
  const options = [{ title: "Knots" }, { title: "Metres" }];
  expect(
    ask(p, by(asks), "decide", { id: asks, question: "Which unit?", options, default: "Knots" }),
  ).toMatchObject({
    ok: true,
  });
  ask(p, by(back), "review", { id: back, ...report, release: true });
  ask(p, by(given), "handoff", { id: given, note: "Yours", recipient: "Tester", kind: "Agent" });
  const fields = { kind: "Issue", title: "Moved", stage: "To do", worker };
  write(p, { type: "edit", id: moved, fields }, by(moved));
  ask(p, by(checked), "review", { id: checked, ...report, release: true });
  ask(p, by(done), "review", { id: done, ...report, release: true });
  write(p, { type: "close", id: done });
  const request = ask(p, "Lead/one", "inspect", { id: back }).requests?.[0]?.id;
  expect(request).toBeDefined();
  write(p, { type: "return", id: back, note: "Add a test" });
  expect(words(asks)).toEqual([
    "working",
    "Builder has 55 min left of 1 h",
    "The next report is due at 14:30",
    "wait: Waiting for your answer",
  ]);
  expect(words(back)?.slice(0, 2)).toEqual(["free", "Sent back at 14:05"]);
  expect(words(given)?.slice(0, 2)).toEqual([
    "free",
    "Handed over to Tester at 14:05, but not picked up yet",
  ]);
  expect(words(moved)?.slice(0, 2)).toEqual(["free", "open: Builder was taken off this at 14:05"]);
  expect(board().counts).toEqual({
    lapsed: 0,
    working: 1,
    waiting: 0,
    free: 3,
    review: 1,
    done: 1,
  });
  // A pause stops no clock, and what waits says why it can't start.
  write(p, { type: "session", action: { type: "pause", id: session } });
  at(10);
  expect(board()).toMatchObject({ phase: "paused", checkpoint: null });
  expect(words(back)?.at(-1)).toBe("The work session is paused");
  expect(words(asks)?.[1]).toBe("Builder has 50 min left of 1 h");
  // Once it is over there is no board, and the closing handoff has the same work.
  const ids = board().rows.map((r) => r.item.id);
  write(p, { type: "session", action: { type: "finish", id: session } });
  expect(sessionBoard(b.get(p), new Date(), undefined)).toBeNull();
  const handoff = closingHandoff(b.get(p), session, new Date());
  expect(handoff?.rows.map((r) => r.item.id).sort()).toEqual(ids.sort());
  const { items } = workspace(b.get(p));
  expect(startWords(b.get(p), items.get(back) as never, new Date(), () => "", undefined)).toBe(
    "Needs a new work session, and has to be assigned again",
  );
  b.store.close();
});

test("steps, agent reviews, holds and files read as they do elsewhere (PH-5)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign, write } = b;
  const { board, words } = reader(b);
  const [stepped, let_go, peer, held, waits, files, silent] = [
    "Stepped",
    "Let go",
    "Peer",
    "Held",
    "Waits",
    "Files",
    "Silent",
  ].map((title) =>
    issue(title, {
      ...(title === "Stepped" || title === "Files" ? { resources: ["src/a"] } : {}),
      ...(title === "Peer" ? { reviewer: { kind: "Agent", name: "Checker" } } : {}),
    }),
  ) as [string, string, string, string, string, string, string];
  const session = start(120);
  for (const id of [stepped, peer, held, waits, files, silent])
    assign(id, session, { minutes: 60, reassess: id === peer ? 8 : id === held ? 10 : null });
  const by = (id: string) => `Builder/${id.slice(0, 4)}`;
  for (const id of [stepped, let_go, peer, held, silent])
    expect(ask(p, by(id), "claim", { id })).toMatchObject({ ok: true });
  // An agent's own step belongs to the work above it, also while it is held.
  const task = ask(p, by(stepped), "task", { parent: stepped, title: "A step" });
  expect(ask(p, by(stepped), "claim", { id: task.id })).toMatchObject({ ok: true });
  at(5);
  ask(p, by(silent), "progress", { id: silent, note: "One word" });
  // Never assigned, and let go of: still the session's work.
  ask(p, by(let_go), "release", { id: let_go, note: "Not mine" });
  // One agent checks another's work, so nothing waits on the owner.
  expect(ask(p, by(peer), "review", { id: peer, ...report, release: true })).toMatchObject({
    ok: true,
  });
  for (const id of [held, waits]) write(p, { type: "hold", id, reason: "After the show" });
  at(12);
  expect(words(task.id)).toBeNull();
  expect(board().rows).toHaveLength(7);
  expect(words(let_go)).toEqual(["free", "Builder gave this back at 14:05", "Ready to start"]);
  expect(words(peer)).toEqual([
    "review",
    "Builder finished this at 14:05",
    "Waiting for Checker to review it",
  ]);
  expect(words(held)).toEqual([
    "working",
    "Builder has 48 min left of 1 h",
    "open: The plan has needed another look since 14:10",
    "On hold: After the show",
  ]);
  // Work that hasn't started says it once, as what keeps it from starting.
  expect(words(waits)).toEqual([
    "waiting",
    "Assigned to Builder at 14:00, with 1 h to do it, but not started yet",
    "On hold: After the show",
  ]);
  expect(words(files)?.at(-1)).toBe("DE-1 is changing the same files");
  // The plan for work in review, or done, needs no second look.
  expect(board().reassess).toEqual({ at: iso(10), id: held, due: true });
  const { items } = workspace(b.get(p));
  const start_of = (id: string) =>
    startWords(b.get(p), items.get(id) as never, new Date(), () => "?", undefined);
  expect(start_of(stepped)).toBe("Builder is working on this");
  at(36);
  expect(words(silent)).toEqual(["lapsed", "open: Builder hasn't reported since 14:05"]);
  write(p, { type: "close", id: peer });
  write(p, { type: "unhold", id: held });
  ask(p, by(held), "claim", { id: held });
  expect(ask(p, by(held), "review", { id: held, ...report, release: true }).ok).toBe(true);
  write(p, { type: "close", id: held });
  expect(board().reassess).toBeNull();
  b.store.close();
});

test("work held over from an earlier session says that its time is up (PH-5)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign } = b;
  const { board, words } = reader(b);
  const [early, late] = [issue("Early"), issue("Late")] as [string, string];
  ask(p, "Builder/a", "claim", { id: early });
  at(2);
  ask(p, "Builder/a", "release", { id: early, note: "Later" });
  assign(late, start(20), { minutes: 60 });
  at(10);
  ask(p, "Builder/b", "claim", { id: late });
  at(25);
  start(60);
  ask(p, "Builder/a", "claim", { id: early });
  at(30);
  expect(words(late)).toEqual([
    "working",
    "open: Builder is still working on this, but the time for it ran out with an earlier work session",
  ]);
  expect(board().rows.find((r) => r.item.id === late)?.clock).toBeNull();
  // Five minutes each since it began: what either did before then counts for nothing.
  expect(board().effort).toBe(10 * 60_000);
  b.store.close();
});

test("a project without a session has no board, and one that ran before has none of it (PH-5)", async () => {
  const b = await bench();
  const { p, ask, get, issue, start, assign } = b;
  const id = issue("Old");
  expect(sessionBoard(get(p), new Date(), undefined)).toBeNull();
  assign(id, start(20), { minutes: 10 });
  ask(p, "Builder/a", "claim", { id });
  ask(p, "Builder/a", "release", { id, note: "No" });
  at(20);
  expect(sessionBoard(get(p), new Date(), undefined)).toBeNull();
  const now = issue("New");
  // Held since before the session, and still held: that time does not count.
  ask(p, "Builder/a", "claim", { id: now });
  at(30);
  start(60);
  at(35);
  expect(sessionBoard(get(p), new Date(), undefined)).toMatchObject({
    rows: [{ item: { id: now }, clock: null }],
    effort: 5 * 60_000,
  });
  b.store.close();
});

test("time left is said in minutes, and in seconds near the end (PH-5)", () => {
  const m = 60_000;
  expect([0, 59_999, m, 60 * m, 61.9 * m, 600 * m].map(span)).toEqual([
    "0 min",
    "0 min",
    "1 min",
    "1 h",
    "1 h 1 min",
    "10 h",
  ]);
  expect([10 * m, 10 * m - 1, 9 * m, 61_000, 60_000, 500, 0, -5000].map(countdown)).toEqual([
    "10 min",
    "10:00",
    "9:00",
    "1:01",
    "1:00",
    "0:01",
    "0:00",
    "0:00",
  ]);
});

test("a finish time is read on the clock of the session's zone (PH-5)", () => {
  const zone = "America/New_York";
  expect(instantAt("2026-12-21T13:00", zone)).toBe("2026-12-21T18:00:00.000Z");
  expect(instantAt("2026-12-21T13:00", "UTC")).toBe("2026-12-21T13:00:00.000Z");
  expect(instantAt("2026-12-21T13:00", "Asia/Kolkata")).toBe("2026-12-21T07:30:00.000Z");
  expect(instantAt("2026-12-31T23:59", "Pacific/Auckland")).toBe("2026-12-31T10:59:00.000Z");
  // On the days the clocks change, before and after the change.
  expect(instantAt("2026-11-01T00:30", zone)).toBe("2026-11-01T04:30:00.000Z");
  expect(instantAt("2026-11-01T03:00", zone)).toBe("2026-11-01T08:00:00.000Z");
  expect(instantAt("2026-03-08T01:59", zone)).toBe("2026-03-08T06:59:00.000Z");
  expect(instantAt("2026-03-08T03:00", zone)).toBe("2026-03-08T07:00:00.000Z");
  // Half past one comes twice in November, and half past two never in March.
  expect(instantAt("2026-11-01T01:30", zone)).toBe("2026-11-01T05:30:00.000Z");
  expect(instantAt("2026-03-08T02:30", zone)).toBeNull();
  expect(instantAt("", zone)).toBeNull();
  expect(instantAt("soon", zone)).toBeNull();
});

test("work held when the session began stays on the board and in the handoff (PH-5, PH-9)", async () => {
  const b = await bench();
  const { p, ask, issue, start, get, write } = b;
  const { words } = reader(b);
  const id = issue("Parser");
  const earlier = issue("Long gone");
  ask(p, "Builder/one", "claim", { id: earlier });
  at(40);
  ask(p, "Builder/one", "claim", { id });
  at(50);
  const session = start(120);
  expect(words(id)?.[0]).toBe("working");
  at(71);
  expect(words(id)).toEqual([
    "lapsed",
    expect.stringContaining("open: Builder hasn't reported since 14:40"),
  ]);
  // One that had run out before is no part of it.
  expect(words(earlier)).toBeNull();
  write(p, { type: "session", action: { type: "finish", id: session } });
  const { rows } = closingHandoff(get(p), session, new Date()) ?? { rows: [] };
  expect(rows.map((r) => [r.item.id, r.outcome])).toEqual([[id, "unconfirmed"]]);
});

test("delivered and sent back are told with their own times (PH-5)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign, write } = b;
  const { words } = reader(b);
  const id = issue("Parser");
  assign(id, start(240));
  ask(p, "Builder/one", "claim", { id });
  at(10);
  ask(p, "Builder/one", "review", { id, ...report });
  at(25);
  ask(p, "Builder/one", "release", { id, note: "Done here" });
  expect(words(id)).toContain("Builder finished this at 14:10");
  // Held work waits on nobody, so it asks nothing of the owner.
  write(p, { type: "hold", id, reason: "After the release" });
  expect(words(id)?.join()).not.toMatch(/wait:|Waiting on/);
  write(p, { type: "unhold", id });
  expect(words(id)?.join()).toMatch(/wait: /);
  at(100);
  write(p, { type: "return", id, note: "One case is missing" });
  expect(words(id)).toContain("Sent back at 15:40");
});

test("what the owner put away is no work of the session (PH-5, PH-9)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign, get, write, seen } = b;
  const { words } = reader(b);
  const [id, next, main] = [issue("Parser"), issue("Follow-up"), issue("Main")];
  const session = start(60);
  assign(id, session);
  assign(main, session, { followUp: next });
  const waits = () =>
    ask(p, "Lead/one", "feed", { waiting: true }).events.map((e: { id: string }) => e.id);
  expect(waits()).toContain(id);
  write(p, { type: "dismiss", id });
  write(p, { type: "dismiss", id: next });
  expect(words(id)).toBeNull();
  expect(waits()).not.toContain(id);
  expect(seen(main).followUp.ready).toBe(false);
  write(p, { type: "session", action: { type: "finish", id: session } });
  const handoff = closingHandoff(get(p), session, new Date());
  expect(handoff?.next.map((i) => i.id)).toEqual([main]);
});

test("reports on a step count as word from the worker, also once the claim above ran out (PH-3)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign, seen } = b;
  const { words } = reader(b);
  const id = issue("Parser", { resources: [] });
  assign(id, start(240), { checkpoint: 25 });
  ask(p, "Builder/one", "claim", { id });
  const step = ask(p, "Builder/one", "task", { parent: id, title: "Parse" }).id as string;
  ask(p, "Builder/one", "claim", { id: step });
  for (const minutes of [20, 40]) {
    at(minutes);
    ask(p, "Builder/one", "progress", { id: step, note: "Going on" });
  }
  at(45);
  expect(words(id)?.join()).toContain("Builder hasn't reported since 14:40");
  expect(seen(id).checkpoint).toMatchObject({ overdue: false });
});

test("what the owner put in Review themselves isn't called finished (B189)", async () => {
  const b = await bench();
  const { p, get, ask, write, issue, start, assign } = b;
  const { words } = reader(b);
  const id = issue("Parser", { resources: [] });
  assign(id, start(240));
  ask(p, "Builder/one", "claim", { id });
  at(10);
  ask(p, "Builder/one", "release", { id, note: "Half of it" });
  at(15);
  const item = workspace(get(p)).items.get(id);
  if (!item) throw Error("Not there");
  write(p, { type: "edit", id, fields: { ...fieldsOf(item), stage: "Review" } });
  expect(words(id)?.join()).toContain("You put this up for review at 14:15");
  expect(words(id)?.join()).not.toContain("finished");
});

test("a handover says to whom only where that is known (B216, PH-157)", () => {
  expect(handoverWords("Tester", "at 14:05")).toBe(
    "Handed over to Tester at 14:05, but not picked up yet",
  );
  expect(handoverWords(undefined, "at 14:05")).toBe("Handed over at 14:05, but not picked up yet");
});
