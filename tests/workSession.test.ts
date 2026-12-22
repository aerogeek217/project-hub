import { expect, test } from "vitest";
import {
  type SessionEvent,
  type SessionInput,
  sessionAction,
  sessionEvent,
  sessionLimits,
} from "../packages/contracts/workSession";
import {
  extension,
  localTime,
  nextSession,
  openSession,
  sessionClock,
  workSessions,
} from "../packages/core/workSession";

const minute = 60_000;
const hour = 60 * minute;
/** 09:00 in New York on 21 December 2026. */
const nine = new Date("2026-12-21T14:00:00.000Z");
const after = (ms: number, from = nine) => new Date(from.getTime() + ms);
const zone = "America/New_York";
const coordinator = { kind: "Agent", name: "Coordinator" } as const;
const fourHours: SessionInput = {
  type: "start",
  objectives: ["Ship the importer"],
  coordinator,
  timeZone: zone,
  length: { type: "minutes", minutes: 240 },
};
/** One project's session entries, written by the rules and a clock the test sets. */
function bench() {
  const events: SessionEvent[] = [];
  const act = (input: SessionInput, now: Date, owner = true) => {
    const id = crypto.randomUUID();
    const write = { id, revision: events.length + 1, now, owner };
    // What is stored must read back: parse it as a catalog does.
    const stored = JSON.stringify(
      nextSession(workSessions(events), sessionAction.parse(input), write),
    );
    events.push(sessionEvent.parse(JSON.parse(stored)));
    return id;
  };
  const session = (id: string) => {
    const found = workSessions(events).get(id);
    if (!found) throw Error("No such session");
    return found;
  };
  return { events, act, session };
}
const refused = (reason: string) => expect.objectContaining({ reason });

test("four hours from 09:00 end at 13:00 local time, however many work (PH-2)", () => {
  const { act, session } = bench();
  const id = act(fourHours, nine);
  expect(session(id)).toMatchObject({
    objectives: ["Ship the importer"],
    coordinator,
    timeZone: zone,
    start: "2026-12-21T14:00:00.000Z",
    end: "2026-12-21T18:00:00.000Z",
    state: "running",
  });
  expect(localTime(session(id).start, zone)).toEqual({ date: "2026-12-21", time: "09:00", zone });
  expect(localTime(session(id).end, zone)).toEqual({ date: "2026-12-21", time: "13:00", zone });
  // Three workers who all worked the last 90 minutes used 90 minutes, not 270.
  const seen = ["A", "B", "C"].map(() => sessionClock(session(id), after(90 * minute)));
  for (const clock of seen)
    expect(clock).toEqual({ phase: "running", elapsed: 90 * minute, left: 150 * minute });
});

test("a finish time is taken as chosen, and nothing is assumed when none is given (PH-2)", () => {
  const { act, session } = bench();
  const at = "2026-12-22T02:00:00.000Z";
  const id = act({ ...fourHours, length: { type: "until", at } }, nine);
  expect(session(id)).toMatchObject({ end: at, original: { chosen: "until", end: at } });
  const { length: _, ...unbounded } = fourHours;
  expect(sessionAction.safeParse(unbounded).success).toBe(false);
  const { timeZone: __, ...nowhere } = fourHours;
  expect(sessionAction.safeParse(nowhere).success).toBe(false);
  // No coordinator is a choice of its own, not a missing field.
  expect(sessionAction.parse({ ...fourHours, coordinator: null })).toMatchObject({
    coordinator: null,
  });
});

test("the deadline is a fixed instant across midnight and clock changes (PH-2)", () => {
  const night = bench();
  const twelve = { ...fourHours, length: { type: "minutes", minutes: 720 } } as const;
  const id = night.act(twelve, new Date("2026-12-22T03:00:00.000Z"));
  expect(localTime(night.session(id).start, zone)).toMatchObject({
    date: "2026-12-21",
    time: "22:00",
  });
  expect(localTime(night.session(id).end, zone)).toMatchObject({
    date: "2026-12-22",
    time: "10:00",
  });
  expect(sessionClock(night.session(id), new Date("2026-12-22T05:00:00.000Z")).left).toBe(
    10 * hour,
  );
  // Midnight itself reads 00:00, never 24:00.
  expect(localTime("2026-12-22T05:00:00.000Z", zone).time).toBe("00:00");

  // The clocks go forward in London at 01:00 on 28 March 2027, and back on 25 October 2026.
  const london = { ...fourHours, timeZone: "Europe/London" };
  for (const [start, end, time] of [
    ["2027-03-28T00:00:00.000Z", "2027-03-28T04:00:00.000Z", "05:00"],
    ["2026-10-24T23:00:00.000Z", "2026-10-25T03:00:00.000Z", "03:00"],
  ] as const) {
    const change = bench();
    const s = change.session(change.act(london, new Date(start)));
    expect(s.end).toBe(end);
    expect(localTime(s.end, "Europe/London").time).toBe(time);
    expect(sessionClock(s, new Date(start)).left).toBe(4 * hour);
  }
});

test("a computer in another zone reads the same deadline in the session's own zone (PH-2)", () => {
  const { act, session } = bench();
  const s = session(act(fourHours, nine));
  expect(localTime(s.end, "Asia/Tokyo")).toEqual({
    date: "2026-12-22",
    time: "03:00",
    zone: "Asia/Tokyo",
  });
  expect(localTime(s.end, s.timeZone).time).toBe("13:00");
  // A zone a later or older runtime does not know still reads, in UTC and named so.
  expect(localTime(s.end, "Mars/Olympus")).toEqual({
    date: "2026-12-21",
    time: "18:00",
    zone: "UTC",
  });
  const stored = { type: "session", act: "start", session: { ...s, timeZone: "Mars/Olympus" } };
  expect(sessionEvent.safeParse(stored).success).toBe(true);
});

test("a pause never moves the deadline, and a resume finds the same one (PH-2)", () => {
  const { act, session, events } = bench();
  const id = act(fourHours, nine);
  const { end } = session(id);
  act({ type: "pause", id, note: "Lunch" }, after(hour));
  expect(sessionClock(session(id), after(2 * hour))).toEqual({
    phase: "paused",
    elapsed: 2 * hour,
    left: 2 * hour,
  });
  act({ type: "resume", id }, after(3 * hour));
  expect(session(id)).toMatchObject({ state: "running", end });
  expect(sessionClock(session(id), after(3 * hour)).left).toBe(hour);
  // A restart or a reconnecting client reads the entries again and nothing else.
  const reread = workSessions(events.map((e) => sessionEvent.parse(JSON.parse(JSON.stringify(e)))));
  expect(reread.get(id)).toEqual(session(id));
  expect(events.map((e) => e.act)).toEqual(["start", "pause", "resume"]);
  expect(events[1]?.note).toBe("Lunch");
});

test("a pause or a restart across the deadline does not revive the session (PH-2)", () => {
  const { act, session, events } = bench();
  const id = act(fourHours, nine);
  act({ type: "pause", id }, after(hour));
  expect(sessionClock(session(id), after(4 * hour - 1)).phase).toBe("paused");
  expect(sessionClock(session(id), after(4 * hour))).toEqual({
    phase: "over",
    elapsed: 4 * hour,
    left: 0,
  });
  const { end } = session(id);
  const later = new Date(Date.parse(end) + hour).toISOString();
  const late: SessionInput[] = [
    { type: "resume", id },
    { type: "pause", id },
    { type: "extend", id, was: end, end: later },
    { type: "finish", id },
  ];
  for (const input of late)
    expect(() => act(input, after(4 * hour)), input.type).toThrow(refused("over"));
  expect(events).toHaveLength(2);
});

test("an extension shows its effect first, then does exactly that (PH-2)", () => {
  const { act, session, events } = bench();
  const id = act(fourHours, nine);
  const was = session(id).end;
  const end = "2026-12-21T19:30:00.000Z";
  const now = after(3 * hour);
  expect(extension(session(id), end, now)).toEqual({
    was,
    end,
    added: 90 * minute,
    left: { before: hour, after: 150 * minute },
  });
  // Looking changes nothing.
  expect(events).toHaveLength(1);
  act({ type: "extend", id, was, end, note: "Review ran long" }, now);
  expect(session(id)).toMatchObject({ end, original: { chosen: "minutes", end: was } });
  expect(events[0]?.session.end).toBe(was);
  expect(sessionClock(session(id), now).left).toBe(150 * minute);

  // Confirming a figure that has since changed is refused, as is the same extension twice.
  const more = "2026-12-21T20:00:00.000Z";
  expect(() => act({ type: "extend", id, was, end: more }, now)).toThrow(refused("mismatch"));
  expect(() => act({ type: "extend", id, was, end }, now)).toThrow(refused("mismatch"));
  // An extension only adds time, and the preview refuses what the write would.
  for (const wrong of [end, was]) {
    expect(() => act({ type: "extend", id, was: end, end: wrong }, now)).toThrow(
      refused("invalid"),
    );
    expect(() => extension(session(id), wrong, now)).toThrow(refused("invalid"));
  }
  expect(session(id).end).toBe(end);
});

test("a paused session can be extended and stays paused (PH-2)", () => {
  const { act, session } = bench();
  const id = act(fourHours, nine);
  act({ type: "pause", id }, after(hour));
  const end = "2026-12-21T19:00:00.000Z";
  act({ type: "extend", id, was: session(id).end, end }, after(2 * hour));
  expect(session(id)).toMatchObject({ state: "paused", end });
});

test("finishing early keeps the window and stops the clock (PH-2)", () => {
  const { act, session } = bench();
  const id = act(fourHours, nine);
  act({ type: "finish", id, note: "Done early" }, after(2 * hour));
  expect(session(id)).toMatchObject({
    state: "finished",
    finished: "2026-12-21T16:00:00.000Z",
    end: "2026-12-21T18:00:00.000Z",
  });
  for (const later of [3 * hour, 9 * hour])
    expect(sessionClock(session(id), after(later))).toEqual({
      phase: "finished",
      elapsed: 2 * hour,
      left: 0,
    });
  expect(() => act({ type: "resume", id }, after(3 * hour))).toThrow(refused("over"));
});

test("one session is open at a time, and the next needs its own start (PH-2)", () => {
  const { act, session, events } = bench();
  const first = act(fourHours, nine);
  expect(() => act(fourHours, nine)).toThrow(refused("open"));
  act({ type: "pause", id: first }, after(hour));
  expect(() => act(fourHours, after(hour))).toThrow(refused("open"));
  expect(openSession(workSessions(events), after(hour))?.id).toBe(first);
  // At its deadline it is over, with no write, and nothing follows by itself.
  expect(openSession(workSessions(events), after(4 * hour))).toBeNull();
  const second = act(fourHours, after(4 * hour));
  expect(openSession(workSessions(events), after(4 * hour))?.id).toBe(second);
  expect(session(first)).toMatchObject({ state: "paused", end: "2026-12-21T18:00:00.000Z" });
  expect(workSessions(events).size).toBe(2);
});

test("invalid starts and transitions are refused and write nothing (PH-2)", () => {
  const { act, events } = bench();
  const until = (at: string): SessionInput => ({ ...fourHours, length: { type: "until", at } });
  const tooLong = new Date(nine.getTime() + sessionLimits.minutes * minute + 1).toISOString();
  for (const input of [
    until(nine.toISOString()),
    until("2026-12-21T13:59:59.999Z"),
    until(tooLong),
    { ...fourHours, timeZone: "Mars/Olympus" },
  ])
    expect(() => act(input, nine)).toThrow(refused("invalid"));
  const minutes = (n: number) => ({ ...fourHours, length: { type: "minutes", minutes: n } });
  for (const input of [
    minutes(0),
    minutes(-5),
    minutes(1.5),
    minutes(sessionLimits.minutes + 1),
    { ...fourHours, objectives: [] },
    { ...fourHours, objectives: ["Two\nlines"] },
    { ...fourHours, timeZone: "+05:00" },
    { ...fourHours, length: { type: "until", at: "2026-12-21T13:00" } },
  ])
    expect(sessionAction.safeParse(input).success, JSON.stringify(input)).toBe(false);
  expect(() => act({ type: "pause", id: crypto.randomUUID() }, nine)).toThrow(
    expect.objectContaining({ why: "unknown" }),
  );
  expect(events).toHaveLength(0);

  const id = act(fourHours, nine);
  expect(() => act({ type: "resume", id }, nine)).toThrow(refused("invalid"));
  act({ type: "pause", id }, nine);
  expect(() => act({ type: "pause", id }, nine)).toThrow(refused("invalid"));
  expect(events).toHaveLength(2);
});

test("an extension cannot pass the longest session from now (PH-2)", () => {
  const { act, session } = bench();
  const id = act(fourHours, nine);
  const now = after(hour);
  const furthest = now.getTime() + sessionLimits.minutes * minute;
  const was = session(id).end;
  const past = new Date(furthest + 1).toISOString();
  expect(() => act({ type: "extend", id, was, end: past }, now)).toThrow(refused("invalid"));
  act({ type: "extend", id, was, end: new Date(furthest).toISOString() }, now);
  expect(sessionClock(session(id), now).left).toBe(sessionLimits.minutes * minute);
});

test("only the owner starts, moves or ends a session (PH-2)", () => {
  const { act, session, events } = bench();
  expect(() => act(fourHours, nine, false)).toThrow(refused("owner"));
  const id = act(fourHours, nine);
  const was = session(id).end;
  const inputs: SessionInput[] = [
    { type: "pause", id },
    { type: "resume", id },
    { type: "extend", id, was, end: "2026-12-21T19:00:00.000Z" },
    { type: "finish", id },
  ];
  for (const input of inputs)
    expect(() => act(input, after(hour), false), input.type).toThrow(refused("owner"));
  expect(events).toHaveLength(1);
});

test("a request ID starts one session only (PH-2)", () => {
  const { events, act } = bench();
  const id = act(fourHours, nine);
  const again = { id, revision: 2, now: after(5 * hour), owner: true };
  expect(() => nextSession(workSessions(events), sessionAction.parse(fourHours), again)).toThrow(
    expect.objectContaining({ why: "replayed" }),
  );
});

test("a clock set back never adds time (PH-2)", () => {
  const { act, session } = bench();
  const id = act(fourHours, nine);
  expect(sessionClock(session(id), after(-hour))).toEqual({
    phase: "running",
    elapsed: 0,
    left: 4 * hour,
  });
});
