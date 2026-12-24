import { expect, test } from "vitest";
import {
  type DiscussionEntry,
  type DiscussionInput,
  discussionAction,
  discussionEntry,
  discussionLimits,
  type Voice,
} from "../packages/contracts/discussions";
import { findDiscussions, nextEntry, readDiscussion } from "../packages/core/discussions";

const start = Date.parse("2026-12-22T09:00:00.000Z");
const owner: Voice = { kind: "Owner" };
const agent = (name: string, grant = `grant-${name.toLowerCase()}`, session = "one"): Voice => ({
  kind: "Agent",
  name,
  grant,
  session,
});
const app = agent("App");
const systems = agent("Systems");
const flight = agent("Flight");
const question: DiscussionInput = {
  type: "start",
  kind: "question",
  subject: "Who owns the airspeed signal?",
  body: "Which units, and how often does it update?",
  to: { kind: "Agent", name: "Systems" },
  audience: "project",
};
/** One discussion, written by the rules a minute apart and read back as stored. */
function bench(items: string[] = []) {
  const entries: DiscussionEntry[] = [];
  const act = (input: DiscussionInput, by: Voice, at = start + entries.length * 60_000) => {
    const id = crypto.randomUUID();
    const write = { id, at: new Date(at), by, items: new Set(items) };
    const stored = JSON.stringify(nextEntry(entries, discussionAction.parse(input), write));
    entries.push(discussionEntry.parse(JSON.parse(stored)));
    return id;
  };
  return { entries, act, read: () => readDiscussion(entries) };
}
const refused = (reason: string) => expect.objectContaining({ reason });
const resolve = (seen: number, more: object = {}) =>
  ({
    type: "resolve",
    text: "Systems owns it: knots, 50 Hz",
    rationale: "Systems already publishes it",
    seen,
    ...more,
  }) as DiscussionInput;

test("a question needs no issue, and two people reply in order (PH-12)", () => {
  const { act, read } = bench();
  const id = act(question, app);
  const first = act({ type: "reply", body: "Systems does.", to: null }, systems);
  const second = act({ type: "reply", body: "In knots?", to: first }, flight);
  const d = read();
  expect(d).toMatchObject({
    id,
    kind: "question",
    subject: "Who owns the airspeed signal?",
    to: { kind: "Agent", name: "Systems" },
    audience: "project",
    by: app,
    state: "open",
    answered: false,
    items: [],
  });
  expect(d.messages.map((m) => [m.number, m.id, m.to, m.by, m.at])).toEqual([
    [1, id, null, app, "2026-12-22T09:00:00.000Z"],
    [2, first, id, systems, "2026-12-22T09:01:00.000Z"],
    [3, second, first, flight, "2026-12-22T09:02:00.000Z"],
  ]);
});

test("order follows the record, not a clock that was set back (PH-12)", () => {
  const { act, read } = bench();
  const id = act(question, app);
  const late = act({ type: "reply", body: "Later", to: null }, systems, start - 3_600_000);
  expect(read().messages.map((m) => m.id)).toEqual([id, late]);
});

test("seeing, answering and resolving are three different things (PH-12)", () => {
  const { act, read } = bench();
  const id = act(question, app);
  act({ type: "acknowledge", message: id }, systems);
  expect(read()).toMatchObject({ state: "open", answered: false, resolution: null });
  expect(read().messages[0]?.acknowledged).toEqual([systems]);
  const answer = act(
    { type: "reply", body: "Systems, knots, 50 Hz", to: id, answer: true },
    systems,
  );
  expect(read()).toMatchObject({ state: "open", answered: true, resolution: null });
  const done = act(resolve(3, { answer }), app);
  expect(read()).toMatchObject({
    state: "resolved",
    resolution: {
      id: done,
      by: app,
      text: "Systems owns it: knots, 50 Hz",
      rationale: "Systems already publishes it",
      answer,
    },
  });
  // Seeing a message once is enough, and nobody acknowledges their own.
  expect(() => act({ type: "acknowledge", message: id }, systems)).toThrow(refused("invalid"));
  expect(() => act({ type: "acknowledge", message: id }, app)).toThrow(refused("invalid"));
});

test("a resolution is reopened or replaced without losing the earlier one (PH-12)", () => {
  const { act, read } = bench();
  act(question, app);
  act({ type: "reply", body: "Knots", to: null, answer: true }, systems);
  const first = act(resolve(2), app);
  act({ type: "reopen", resolution: first, reason: "Flight needs m/s" }, systems);
  expect(read()).toMatchObject({ state: "open", answered: false, resolution: null });
  expect(read().resolutions).toMatchObject([
    { id: first, by: app, ended: { how: "reopened", by: systems, reason: "Flight needs m/s" } },
  ]);
  const second = act(resolve(4, { text: "Metres per second" }), app);
  // A new decision over a standing one names it, so nobody replaces what they did not see.
  expect(() => act(resolve(5, { text: "Knots after all" }), app)).toThrow(refused("resolved"));
  expect(() => act(resolve(5, { replaces: first }), app)).toThrow(refused("resolved"));
  const third = act(resolve(5, { text: "Knots after all", replaces: second }), systems);
  const { state, resolution, resolutions } = read();
  expect(state).toBe("resolved");
  expect(resolution).toMatchObject({ id: third, text: "Knots after all", by: systems });
  expect(resolutions.map((r) => [r.id, r.ended?.how ?? null])).toEqual([
    [first, "reopened"],
    [second, "replaced"],
    [third, null],
  ]);
  expect(() => act({ type: "reopen", resolution: second, reason: "Old" }, app)).toThrow(
    refused("changed"),
  );
});

test("a resolution over a message its author had not read is refused (PH-12)", () => {
  const { act, entries } = bench();
  act(question, app);
  act({ type: "reply", body: "Knots", to: null }, systems);
  act({ type: "reply", body: "Wait, it changed", to: null }, flight);
  expect(() => act(resolve(2), app)).toThrow(refused("changed"));
  expect(entries).toHaveLength(3);
  act(resolve(3), app);
  expect(entries).toHaveLength(4);
});

test("only the owner, whoever asked and whoever was asked may resolve (PH-12)", () => {
  const { act, read } = bench();
  act(question, app);
  expect(() => act(resolve(1), flight)).toThrow(refused("party"));
  // The name of whoever asked is not enough: another grant can carry it.
  expect(() => act(resolve(1), agent("App", "grant-other"))).toThrow(refused("party"));
  // A later session on the same grant is the same participant.
  const first = act(resolve(1), agent("App", "grant-app", "two"));
  expect(() => act({ type: "reopen", resolution: first, reason: "No" }, flight)).toThrow(
    refused("party"),
  );
  act({ type: "reopen", resolution: first, reason: "Not settled" }, systems);
  act(resolve(3), owner);
  expect(read().resolution?.by).toEqual(owner);
});

test("what the owner is asked or has decided stays the owner's (PH-12)", () => {
  const asked = bench();
  asked.act({ ...question, kind: "decision", to: { kind: "Owner" } }, app);
  expect(() => asked.act(resolve(1), app)).toThrow(refused("owner"));
  asked.act({ type: "reply", body: "I would pick knots", to: null, answer: true }, systems);
  const decided = asked.act(resolve(2), owner);
  expect(asked.read()).toMatchObject({ state: "resolved", kind: "decision" });
  expect(() => asked.act({ type: "reopen", resolution: decided, reason: "No" }, app)).toThrow(
    refused("owner"),
  );

  // Also in a discussion agents could otherwise resolve.
  const joined = bench();
  joined.act(question, app);
  const ruling = joined.act(resolve(1), owner);
  for (const input of [
    { type: "reopen", resolution: ruling, reason: "No" },
    resolve(2, { replaces: ruling }),
  ] as DiscussionInput[])
    for (const by of [app, systems])
      expect(() => joined.act(input, by), input.type).toThrow(refused("owner"));
  joined.act({ type: "reopen", resolution: ruling, reason: "New facts" }, owner);
  expect(joined.read().state).toBe("open");
});

test("an update is for reading: it takes replies and is never open (PH-12)", () => {
  const { act, read } = bench();
  const id = act({ ...question, kind: "update", to: null }, app);
  act({ type: "reply", body: "Thanks", to: null }, systems);
  act({ type: "acknowledge", message: id }, flight);
  expect(read()).toMatchObject({ state: "none", answered: false });
  expect(() => act(resolve(3), app)).toThrow(refused("invalid"));
  expect(() => act({ type: "reply", body: "Yes", to: null, answer: true }, systems)).toThrow(
    refused("invalid"),
  );
});

test("work is linked, or created once, and nothing about it changes (PH-12)", () => {
  const item = crypto.randomUUID();
  const { act, read, entries } = bench([item]);
  act(question, app);
  act({ type: "link", item }, systems);
  expect(() => act({ type: "link", item }, app)).toThrow(refused("invalid"));
  expect(() => act({ type: "link", item: crypto.randomUUID() }, app)).toThrow(refused("invalid"));
  // The item takes the request's ID, so the same request cannot make two.
  const made = act({ type: "followUp" }, app);
  expect(read().items).toMatchObject([
    { id: item, by: systems, created: false },
    { id: made, by: app, created: true },
  ]);
  const retry = { id: made, at: new Date(start), by: app, items: new Set([item, made]) };
  expect(() => nextEntry(entries, { type: "followUp" }, retry)).toThrow(
    expect.objectContaining({ why: "replayed" }),
  );
  // What is recorded about an item is its ID alone: no stage, lease or dependency.
  expect(Object.keys(entries.at(-1) ?? {}).sort()).toEqual([
    "at",
    "by",
    "id",
    "item",
    "revision",
    "type",
  ]);
});

test("a restart recovers the thread, its links and its resolution (PH-12)", () => {
  const item = crypto.randomUUID();
  const { act, read, entries } = bench([item]);
  const id = act(question, app);
  const reply = act({ type: "reply", body: "Knots", to: null, answer: true }, systems);
  const before = read().messages.map((m) => [m.id, m.number]);
  act({ type: "link", item }, app);
  act(resolve(3, { answer: reply }), app);
  act({ type: "reply", body: "Noted", to: reply }, flight);
  const reread = readDiscussion(
    entries.map((e) => discussionEntry.parse(JSON.parse(JSON.stringify(e)))),
  );
  expect(reread).toEqual(read());
  expect(reread).toMatchObject({ id, revision: 5, state: "resolved", items: [{ id: item }] });
  // A message keeps its ID and number, so a link to it stays good.
  expect(reread.messages.slice(0, 2).map((m) => [m.id, m.number])).toEqual(before);
});

test("search and filters find open and resolved questions, newest first (PH-12)", () => {
  const open = bench();
  const openId = open.act(question, app);
  const hit = open.act({ type: "reply", body: "The Pitot probe sends KNOTS", to: null }, systems);
  const closed = bench();
  closed.act(
    { ...question, subject: "Which fuel units?", body: "Kilograms?" },
    flight,
    start - 9e6,
  );
  closed.act(
    resolve(1, { text: "Kilograms", rationale: "Matches the checklist" }),
    systems,
    start - 8e6,
  );
  const update = bench();
  update.act(
    { ...question, kind: "update", subject: "Build 12 is out", to: null },
    app,
    start + 9e6,
  );
  const all = [closed.read(), open.read(), update.read()];
  const found = (filter: Parameters<typeof findDiscussions>[1]) =>
    findDiscussions(all, filter).map((r) => r.discussion.subject);
  expect(found({})).toEqual([
    "Build 12 is out",
    "Who owns the airspeed signal?",
    "Which fuel units?",
  ]);
  expect(found({ show: "open" })).toEqual(["Who owns the airspeed signal?"]);
  expect(found({ show: "resolved" })).toEqual(["Which fuel units?"]);
  expect(found({ kind: "update" })).toEqual(["Build 12 is out"]);
  expect(found({ text: "checklist" })).toEqual(["Which fuel units?"]);
  expect(found({ text: "flight", show: "resolved" })).toEqual(["Which fuel units?"]);
  expect(found({ text: "nothing like it" })).toEqual([]);
  // A hit names the message to open, whatever the case, or none when it is elsewhere.
  expect(findDiscussions(all, { text: "knots pitot" })).toMatchObject([
    { discussion: { id: openId }, message: hit },
  ]);
  expect(findDiscussions(all, { text: "checklist" })[0]?.message).toBeNull();
  // What identifies a grant is not something to search for.
  expect(found({ text: "grant-app" })).toEqual([]);
});

test("the audience is part of what is posted, and text hides nothing (PH-12)", () => {
  const { audience: _, ...unsaid } = question as Record<string, unknown>;
  for (const input of [
    unsaid,
    { ...question, audience: "everyone" },
    { ...question, subject: "Two\nlines" },
    { ...question, subject: " " },
    { ...question, body: "Fine\u202Eton" },
    { ...question, body: "Zero\u200Bwidth" },
    { ...question, body: "x".repeat(discussionLimits.body + 1) },
    { type: "resolve", text: "Knots", seen: 1 },
    { type: "reopen", resolution: crypto.randomUUID() },
    // Who writes comes from the connection, never from the message.
    { ...question, by: owner },
  ])
    expect(discussionAction.safeParse(input).success, JSON.stringify(input)).toBe(false);
  expect(discussionAction.safeParse({ ...question, body: "Two\r\nlines\tand a tab" }).success).toBe(
    true,
  );
});

test("a write needs its discussion, a real message and a new request ID (PH-12)", () => {
  const { act, entries } = bench();
  expect(() => act({ type: "reply", body: "Hello", to: null }, app)).toThrow(
    expect.objectContaining({ why: "unknown" }),
  );
  const id = act(question, app);
  expect(() => act(question, app)).toThrow(refused("invalid"));
  const nowhere = crypto.randomUUID();
  for (const input of [
    { type: "reply", body: "Hello", to: nowhere },
    { type: "acknowledge", message: nowhere },
    resolve(1, { answer: nowhere }),
    resolve(1, { answer: id }),
    resolve(1, { replaces: nowhere }),
    { type: "reopen", resolution: nowhere, reason: "No" },
  ] as DiscussionInput[])
    expect(() => act(input, systems), JSON.stringify(input)).toThrow(refused("invalid"));
  const again = { id, at: new Date(start), by: app, items: new Set<string>() };
  const reply = discussionAction.parse({ type: "reply", body: "Hello", to: null });
  expect(() => nextEntry(entries, reply, again)).toThrow(
    expect.objectContaining({ why: "replayed" }),
  );
  expect(entries).toHaveLength(1);
});

test("a full discussion takes no more replies but can still be resolved (PH-12)", () => {
  const { act, entries, read } = bench();
  act(question, app);
  const first = entries[0] as DiscussionEntry;
  for (let revision = 2; revision <= discussionLimits.messages; revision++)
    entries.push({
      ...first,
      id: crypto.randomUUID(),
      revision,
      type: "reply",
      body: "More",
      to: first.id,
    } as DiscussionEntry);
  expect(() => act({ type: "reply", body: "One more", to: null }, app)).toThrow(refused("full"));
  act(resolve(discussionLimits.messages), app);
  expect(read().state).toBe("resolved");
});

test("only the owner's answer answers what was put to the owner (PH-15)", () => {
  const { act, read } = bench();
  act({ ...question, to: { kind: "Owner" } }, app);
  act({ type: "reply", body: "I would say knots", to: null, answer: true }, systems);
  expect(read()).toMatchObject({ answered: false, state: "open" });
  act({ type: "reply", body: "Knots", to: null, answer: true, seen: 2 }, owner);
  expect(read().answered).toBe(true);
});

test("sharing from a message on needs what was written since to be read (PH-14)", () => {
  const { entries, act } = bench();
  const id = act(question, app);
  act({ type: "reply", body: "Between us: the sensor drifts", to: null }, systems);
  const share = (from: string | null, seen: number) => () =>
    nextEntry(
      entries,
      discussionAction.parse({ type: "share", guest: { project: "b", name: null }, from, seen }),
      {
        id: crypto.randomUUID(),
        at: new Date(start),
        by: owner,
        items: new Set(),
        others: () => true,
      },
    );
  expect(share(id, 1)).toThrow(refused("changed"));
  // The revision that was read is checked, and is no part of what is stored.
  expect(share(id, 2)()).not.toHaveProperty("seen");
  // From now on, nothing that was missed is shared.
  expect(share(null, 1)()).toMatchObject({ type: "share", from: null });
});

test("a discussion that was resolved fifty times is not left open for good (PH-12)", () => {
  const { entries, act, read } = bench();
  act(question, app);
  for (let n = 1; n <= discussionLimits.resolutions; n++) {
    if (n > 1)
      act({ type: "reopen", resolution: read().resolution?.id ?? "", reason: "Again" }, app);
    act(resolve(entries.length), app);
  }
  const resolution = read().resolution?.id ?? "";
  expect(() => act({ type: "reopen", resolution, reason: "Once more" }, app)).toThrow(
    refused("full"),
  );
  expect(read().state).toBe("resolved");
});

test("text that shows nothing is refused, and IDs count the same in upper case (PH-12)", () => {
  for (const empty of ["\u3164", "\u2800", "\ufe0f", "\u2028"])
    for (const part of ["subject", "body"])
      expect(discussionAction.safeParse({ ...question, [part]: empty }).success, part).toBe(false);
  expect(discussionAction.safeParse({ ...question, subject: "One\u2028two" }).success).toBe(false);
  const id = "A3F0C1D2-1111-4222-8333-ABCDEFABCDEF";
  expect(discussionAction.parse({ type: "acknowledge", message: id })).toMatchObject({
    message: id.toLowerCase(),
  });
  // An item keeps its ID as it was stored.
  expect(discussionAction.parse({ type: "link", item: id })).toMatchObject({ item: id });
});
