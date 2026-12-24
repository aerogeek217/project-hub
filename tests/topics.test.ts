import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { DiscussionInput, DiscussionResult } from "../packages/contracts/discussions";
import {
  agentsIn,
  findTopics,
  firstNew,
  freshTopics,
  guestsOf,
  hitIn,
  newIn,
  ownIn,
  peopleIn,
  peopleWords,
  readTo,
  saidIn,
  standsWords,
  type Talk,
  type Topic,
  type TopicFilter,
  takeIn,
  topicRows,
} from "../packages/core/topics";
import { hub as openHub } from "./fixtures/discussions";

/* The topics on Messages, from a synthetic catalog with the real rules (B135, W21). */
type Hub = Awaited<ReturnType<typeof openHub>>;
const start = {
  type: "start",
  kind: "question",
  subject: "Which bus?",
  body: "CAN or\n\nARINC?",
  to: null,
  audience: "project",
};
let hub: Hub;
beforeEach(async () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 22, 12), toFake: ["Date"] });
  hub = await openHub();
});
afterEach(() => {
  hub.close();
  vi.useRealTimers();
});
const later = (minutes = 1) => vi.advanceTimersByTime(minutes * 60_000);

const talks = new Map<string, Talk>();
beforeEach(() => talks.clear());
function rows(): Topic[] {
  return topicRows(
    hub.list().projects.map((project) => {
      const result = hub.discuss({ type: "read", projectId: project.id }) as DiscussionResult;
      if (!result.ok) throw Error(result.reason);
      const talk = takeIn(talks.get(project.id), result);
      talks.set(project.id, talk);
      return { project, talk };
    }),
    hub.waiting(),
  );
}
const by = (subject: string) => {
  const row = rows().find((r) => r.d.subject === subject);
  if (!row) throw Error(subject);
  return row;
};
const seenIn = (projectId = hub.id) => talks.get(projectId)?.seen;
/** Something the owner writes. */
function own(discussion: string | null, action: DiscussionInput, projectId = hub.id) {
  const requestId = crypto.randomUUID();
  const result = hub.discuss({
    type: "write",
    command: { requestId, projectId, discussion, action },
  });
  expect(result).toMatchObject({ ok: true });
  return requestId;
}
const says = (name: string, discussion: string, body: string, more: object = {}) =>
  hub.agent(name, "discuss", { discussion, action: { type: "reply", to: null, body, ...more } })
    .message.id;
const all: TopicFilter = { agent: "", show: "", words: "" };
const found = (filter: Partial<TopicFilter>) =>
  findTopics(rows(), { ...all, ...filter }).map((r) => r.d.subject);

test("topics of every project stand newest first, with who wrote last and what (W21)", () => {
  const other = hub.add("Cockpit", "CO");
  const { discussion } = hub.agent("App", "discuss", { action: start });
  later();
  hub.agent("Nav", "discuss", { action: { ...start, subject: "Which map?" } }, other);
  expect(rows().map((r) => [r.project.title, r.d.subject, r.who, r.line, r.fresh])).toEqual([
    ["Cockpit", "Which map?", "Nav", "CAN or ARINC?", 1],
    ["Radio", "Which bus?", "App", "CAN or ARINC?", 1],
  ]);
  later();
  says("Systems", discussion, "CAN. ".repeat(100));
  const [first] = rows();
  expect(first).toMatchObject({ d: { subject: "Which bus?" }, who: "Systems", fresh: 2 });
  expect(first?.line).toHaveLength(200);
  expect(freshTopics(rows())).toBe(3);
  later();
  hub.agent("Nav", "discuss", { action: { ...start, subject: "Which chart?" } }, other);
  // That somebody has seen a message brings nothing to the top.
  later();
  hub.agent("App", "discuss", {
    discussion,
    action: { type: "acknowledge", message: first?.d.messages[1]?.id },
  });
  expect(rows().map((r) => r.d.subject)).toEqual(["Which chart?", "Which bus?", "Which map?"]);
});

test("what the owner has read or muted is not new, and their own words are theirs (W21)", () => {
  const { discussion } = hub.agent("App", "discuss", { action: start });
  hub.agent("App", "discuss", { action: { ...start, subject: "Quiet, please" } });
  hub.discuss({ type: "seen", projectId: hub.id, discussion, revision: 1 });
  expect(by("Which bus?").fresh).toBe(0);
  const quiet = by("Quiet, please");
  expect(quiet.fresh).toBe(1);
  hub.discuss({ type: "watch", projectId: hub.id, discussion: quiet.id, how: "mute" });
  expect(by("Quiet, please").fresh).toBe(0);
  const before = ownIn(rows());
  own(discussion, { type: "reply", to: null, body: "ARINC" });
  expect(by("Which bus?")).toMatchObject({ who: "You", line: "ARINC", fresh: 0 });
  expect(ownIn(rows())).toBe(before + 1);
});

test("a topic is worked out again only when something was written in it", () => {
  const { discussion } = hub.agent("App", "discuss", { action: start });
  hub.agent("App", "discuss", { action: { ...start, subject: "Which map?" } });
  const [map, bus] = [by("Which map?").d, by("Which bus?").d];
  says("Systems", discussion, "CAN");
  expect(by("Which map?").d).toBe(map);
  expect(by("Which bus?").d).not.toBe(bus);
  expect(by("Which bus?").d.messages).toHaveLength(2);
});

test("a topic says why it waits for the owner, and what it waits for else (PH-15)", () => {
  const to = { kind: "Owner" };
  hub.agent("App", "discuss", { action: { ...start, to } });
  hub.agent("App", "discuss", {
    action: { ...start, subject: "Bus moved", kind: "update", body: "@Owner, see the drawing" },
  });
  const asked = own(null, { ...start, subject: "Which plug?" } as DiscussionInput);
  says("Systems", asked, "USB-C", { answer: true });
  hub.agent("App", "discuss", {
    action: {
      ...start,
      subject: "Which pin?",
      kind: "decision",
      to: { ...to, kind: "Agent", name: "Systems" },
    },
  });
  expect(["Which bus?", "Bus moved", "Which plug?", "Which pin?"].map((s) => by(s).waits)).toEqual([
    ...["asks", "names", "answers", undefined],
  ]);
  expect(
    ["Which bus?", "Bus moved", "Which plug?", "Which pin?"].map((s) => standsWords(by(s).d)),
  ).toEqual([
    "Waiting for your answer",
    "",
    "Answered, but still open",
    "Waiting for Systems to decide",
  ]);
  own(by("Which bus?").id, { type: "reply", to: null, body: "CAN", answer: true, seen: 1 });
  expect(by("Which bus?").waits).toBeUndefined();
  own(asked, { type: "resolve", text: "USB-C", rationale: "It fits", seen: 2 });
  expect(standsWords(by("Which plug?").d)).toBe("Closed");
});

test("topics are found by agent, by how they stand and by their words (PH-12)", () => {
  const { discussion } = hub.agent("App", "discuss", { action: start });
  const answer = says("Systems", discussion, "CAN, at 500 kbit");
  says("App", discussion, "Thanks");
  hub.agent("Nav", "discuss", {
    action: { ...start, subject: "Which map?", to: { kind: "Agent", name: "systems" } },
  });
  own(null, {
    ...start,
    subject: "Bus moved",
    kind: "update",
    body: "To the left",
  } as DiscussionInput);
  expect(agentsIn(rows())).toEqual(["App", "Nav", "Systems"]);
  expect(found({ agent: "SYSTEMS" }).sort()).toEqual(["Which bus?", "Which map?"]);
  expect(found({ agent: "Gone" })).toEqual([]);
  expect(found({ show: "new" }).sort()).toEqual(["Which bus?", "Which map?"]);
  expect(found({ show: "open" }).sort()).toEqual(["Which bus?", "Which map?"]);
  hub.discuss({ type: "seen", projectId: hub.id, discussion, revision: 3 });
  expect(found({ show: "new" })).toEqual(["Which map?"]);
  own(discussion, { type: "resolve", text: "CAN", rationale: "The panel has it", seen: 3 });
  expect(found({ show: "closed" })).toEqual(["Which bus?"]);
  expect(found({ show: "waits" })).toEqual([]);
  // Words can be anywhere in it, in any order, and the row shows the message that has them all.
  expect(found({ words: "KBIT can" })).toEqual(["Which bus?"]);
  expect(found({ words: "500 systems" })).toEqual(["Which bus?"]);
  expect(hitIn(by("Which bus?"), "500 systems")).toEqual({
    id: answer,
    who: "Systems",
    line: "CAN, at 500 kbit",
  });
  // Words of the last message or of the answer lead there too.
  expect(hitIn(by("Which bus?"), "thanks")).toMatchObject({ who: "App", line: "Thanks" });
  expect(found({ words: "panel" })).toEqual(["Which bus?"]);
  expect(hitIn(by("Which bus?"), "panel")).toEqual({
    id: by("Which bus?").d.resolution?.id,
    who: "You",
    line: "CAN",
  });
  // The title is no message, so the topic opens where it would have.
  expect(hitIn(by("Which bus?"), "which bus")).toBeUndefined();
  expect(hitIn(by("Which bus?"), "")).toBeUndefined();
  expect(found({ words: "nothing like it" })).toEqual([]);
  // A link finds its message past every filter, and a broken one finds nothing.
  const link = { words: `hub:discussion/${discussion}/${answer}`, show: "new" as const };
  expect(found(link)).toEqual(["Which bus?"]);
  expect(hitIn(by("Which bus?"), link.words)?.id).toBe(answer);
  expect(found({ words: `hub:discussion/${discussion}/${crypto.randomUUID()}` })).toEqual([]);
});

test("a topic tells what was said and done in it in order (PH-12, PH-14)", () => {
  const other = hub.add("Air data", "AD");
  const { discussion } = hub.agent("App", "discuss", { action: start });
  const answer = says("Systems", discussion, "CAN", { answer: true });
  const again = says("App", discussion, "At what rate?", { to: answer });
  const issue = hub.issue("Draw the bus");
  own(discussion, { type: "link", item: issue });
  own(discussion, { type: "resolve", text: "CAN", rationale: "Known", answer, seen: 4 });
  own(discussion, {
    type: "reopen",
    resolution: by("Which bus?").d.resolution?.id ?? "",
    reason: "Too slow",
  });
  own(discussion, { type: "resolve", text: "ARINC", rationale: "Faster", seen: 6 });
  own(discussion, {
    type: "resolve",
    text: "Both",
    rationale: "Safer",
    seen: 7,
    replaces: by("Which bus?").d.resolution?.id ?? "",
  });
  own(discussion, { type: "share", guest: { project: other, name: null }, from: again, seen: 8 });
  const flow = saidIn(by("Which bus?"));
  expect(flow.map((s) => s.is)).toEqual([
    ...["message", "message", "message", "linked", "closed", "reopened", "closed", "closed"],
    "shared",
  ]);
  expect(flow[1]).toMatchObject({ message: { id: answer }, reads: [] });
  expect(flow[1]).not.toHaveProperty("to");
  expect(flow[2]).toMatchObject({ to: { id: answer }, reads: [{ project: other }] });
  expect(flow[4]).toMatchObject({ changed: false, from: { id: answer } });
  expect(flow[5]).toMatchObject({ reason: "Too slow" });
  expect(flow[6]).toMatchObject({ changed: false });
  expect(flow[7]).toMatchObject({ changed: true });
  expect(flow[8]).toMatchObject({ from: "later", share: { project: other } });
  // Once nobody else reads it, nothing says so.
  own(discussion, { type: "unshare", share: flow[8]?.id ?? "" });
  own(discussion, { type: "share", guest: { project: other, name: "Nav" }, from: null, seen: 1 });
  const ended = saidIn(by("Which bus?"));
  expect(ended[2]).toMatchObject({ reads: [] });
  expect(ended.slice(-2)).toMatchObject([
    { is: "unshared" },
    { from: "now", share: { name: "Nav" } },
  ]);
});

test("only what was in sight is read, up to the first that wasn't (PH-15)", () => {
  const { discussion } = hub.agent("App", "discuss", { action: start });
  const [second, third] = [says("Systems", discussion, "CAN"), says("App", discussion, "Sure?")];
  own(discussion, { type: "reply", to: null, body: "One moment" });
  const fifth = says("Systems", discussion, "Yes");
  let row = by("Which bus?");
  const seen = (...ids: string[]) => readTo(row, seenIn(), new Set(ids));
  expect(firstNew(row, seenIn())).toBe(discussion);
  expect(seen()).toBeUndefined();
  expect(seen(discussion, second)).toBe(2);
  // The last one was in sight, as after a jump to the end, and the one before it wasn't.
  expect(seen(discussion, second, fifth)).toBe(2);
  expect(seen(second, third, fifth)).toBeUndefined();
  expect(seen(discussion, second, third, fifth)).toBe(5);
  hub.discuss({ type: "seen", projectId: hub.id, discussion, revision: 2 });
  row = by("Which bus?");
  expect(row.fresh).toBe(2);
  expect(firstNew(row, seenIn())).toBe(third);
  expect(newIn(row, seenIn())).toEqual([third, fifth]);
  expect(seen(discussion)).toBeUndefined();
  expect(seen(third)).toBe(3);
  // The demo keeps nothing of it, so nothing is new there.
  expect(firstNew(row, undefined)).toBeUndefined();
  expect(readTo(row, undefined, new Set([discussion]))).toBeUndefined();
});

test("a topic names who takes part, and an agent that is called You is told apart (W24)", () => {
  own(null, { ...start } as DiscussionInput);
  expect(peopleWords(by("Which bus?"))).toBe("Only you so far");
  const { id } = by("Which bus?");
  says("Systems", id, "CAN");
  expect(peopleWords(by("Which bus?"))).toBe("Systems and you");
  says("You", id, "ARINC");
  expect(peopleWords(by("Which bus?"))).toBe("Systems, You (agent) and you");
  expect(by("Which bus?").who).toBe("You (agent)");
  hub.agent("App", "discuss", {
    action: { ...start, subject: "Which map?", to: { kind: "Agent", name: "Nav" } },
  });
  expect(peopleWords(by("Which map?"))).toBe("App and Nav");
  expect(peopleIn(by("Which map?"))).toEqual([
    { name: "App", wrote: true },
    { name: "Nav", wrote: false },
  ]);
});

test("however many take part, three are named and the rest are counted (B135)", () => {
  const { discussion } = hub.agent("App", "discuss", { action: start });
  for (const name of ["Systems", "Nav", "Panel"]) says(name, discussion, "Me too");
  // One name takes no more room than "1 other".
  expect(peopleWords(by("Which bus?"))).toBe("App, Systems, Nav and Panel");
  for (let n = 1; n <= 26; n++) says(`Builder ${n}`, discussion, "Me too");
  expect(peopleWords(by("Which bus?"))).toBe("App, Systems, Nav and 27 others");
  expect(peopleIn(by("Which bus?"))).toHaveLength(30);
  own(discussion, { type: "reply", to: null, body: "Enough" });
  expect(peopleWords(by("Which bus?"))).toBe("App, Systems, Nav, 27 others and you");
});

test("a person or an agent with a name of the owner's or of Hub reads as what they are (W24)", () => {
  for (const [name, reads] of [
    ["You", "You (person)"],
    ["Hub", "Hub (person)"],
    ["the owner", "the owner (person)"],
    ["Me", "Me (person)"],
    ["Hubert", "Hubert"],
  ] as const) {
    const asks = { ...start, subject: `For ${name}`, to: { kind: "Human", name } };
    hub.agent("App", "discuss", { action: asks });
    expect(standsWords(by(`For ${name}`).d)).toBe(`Waiting for ${reads} to answer`);
    expect(peopleWords(by(`For ${name}`))).toBe(`App and ${reads}`);
  }
  hub.agent("Hub", "discuss", { action: start });
  expect(by("Which bus?").who).toBe("Hub (agent)");
});

test("a reply to the owner's own words says so until they have read it (PH-15)", () => {
  const mine = own(null, start as DiscussionInput);
  const { discussion } = hub.agent("App", "discuss", {
    action: { ...start, subject: "Which map?" },
  });
  says("Nav", discussion, "Paper");
  says("App", mine, "It is wired");
  expect(by("Which bus?")).toMatchObject({ replied: true, fresh: 1 });
  expect(by("Which bus?").waits).toBeUndefined();
  // Agents among themselves are no reply to the owner.
  expect(by("Which map?")).toMatchObject({ fresh: 2 });
  expect(by("Which map?").replied).toBeUndefined();
  hub.discuss({ type: "seen", projectId: hub.id, discussion: mine, revision: 2 });
  expect(by("Which bus?").replied).toBeUndefined();
  const asked = own(discussion, { type: "reply", to: null, body: "Which one?" });
  says("Nav", discussion, "This one", { to: asked });
  expect(by("Which map?").replied).toBe(true);
  // What waits for them says that instead.
  says("App", mine, "Yes", { answer: true });
  expect(by("Which bus?").waits).toBe("answers");
  expect(by("Which bus?").replied).toBeUndefined();
});

test("a project knows who else writes in its topics (PH-14)", () => {
  const other = hub.add("Air data", "AD");
  const { discussion } = hub.agent("App", "discuss", { action: start });
  rows();
  const guests = () => [...guestsOf(talks.get(hub.id) as Talk)];
  expect(guests()).toEqual([]);
  own(discussion, { type: "share", guest: { project: other, name: null }, from: null, seen: 1 });
  rows();
  expect(guests()).toEqual([other]);
});
