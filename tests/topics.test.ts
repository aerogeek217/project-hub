import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { DiscussionInput, DiscussionResult } from "../packages/contracts/discussions";
import { toAgents, toOwner } from "../packages/core/toOwner";
import {
  agentsIn,
  findTopics,
  firstNew,
  guestsOf,
  hitIn,
  huesIn,
  liftTopics,
  newIn,
  newsIn,
  ownIn,
  peopleIn,
  peopleWords,
  placesIn,
  runsIn,
  runWords,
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
  expect(newsIn(rows())).toEqual({ toYou: 0, others: true });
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

test("what was read is kept for each message, and a topic opens at what is for the owner (B148)", () => {
  const { discussion } = hub.agent("App", "discuss", { action: start });
  const [second, third] = [says("Systems", discussion, "CAN"), says("App", discussion, "Sure?")];
  own(discussion, { type: "reply", to: null, body: "One moment" });
  const fifth = says("Systems", discussion, "Yes");
  const sixth = says("App", discussion, "Good", { to: fifth });
  const read = (...entries: string[]) => {
    const { revision } = by("Which bus?").d;
    const seen = { type: "seen", projectId: hub.id, discussion, revision, entries };
    expect(hub.discuss(seen)).toMatchObject({ ok: true });
    return by("Which bus?");
  };
  let row = by("Which bus?");
  // What they replied to they have read. Without a message that is what the topic began with.
  expect(newIn(row, seenIn())).toEqual([second, third, fifth, sixth]);
  // Two of the agents' stand before the one for the owner.
  expect(firstNew(row, seenIn())).toBe(fifth);
  expect(row).toMatchObject({ fresh: 4, toYou: 1, first: { id: fifth, who: "Systems" } });
  // Read past the others, which stay new.
  row = read(fifth);
  expect(newIn(row, seenIn())).toEqual([second, third, sixth]);
  expect(row).toMatchObject({ fresh: 3, toYou: 0 });
  expect(row.first).toBeUndefined();
  // Nothing is for the owner any more, so it opens at the first that is new.
  expect(firstNew(row, seenIn())).toBe(second);
  row = read(third);
  expect(newIn(row, seenIn())).toEqual([second, sixth]);
  // What isn't in this topic, or is the owner's own, is no news to them.
  read(crypto.randomUUID());
  // Without a list it is all of it, up to there.
  hub.discuss({ type: "seen", projectId: hub.id, discussion, revision: 2 });
  row = by("Which bus?");
  expect(newIn(row, seenIn())).toEqual([sixth]);
  // The demo keeps nothing of it, so nothing is new there.
  expect(firstNew(row, undefined)).toBeUndefined();
});

/** What is for the owner in a topic, by the text of each. */
const theirs = (subject: string) => {
  const { d } = by(subject);
  const ids = toOwner(d);
  return [
    ...d.messages.flatMap((m) => (ids.has(m.id) ? [m.body] : [])),
    ...d.resolutions.flatMap((r) => (ids.has(r.id) ? [r.text] : [])),
    ...d.resolutions.flatMap(({ ended }) => (ids.has(ended?.id ?? "") ? [ended?.reason] : [])),
  ];
};
/** An agent closes a topic as it stands, and may open it again. */
const closes = (name: string, discussion: string, text: string, more: object = {}) => {
  const { d } = rows().find((r) => r.id === discussion) as Topic;
  const replaces = d.resolution ? { replaces: d.resolution.id } : {};
  const action = { type: "resolve", text, rationale: "Known", seen: d.revision, ...replaces };
  hub.agent(name, "discuss", { discussion, action: { ...action, ...more } });
};
const reopens = (name: string, discussion: string, reason: string) => {
  const { d } = rows().find((r) => r.id === discussion) as Topic;
  const action = { type: "reopen", resolution: d.resolution?.id, reason };
  hub.agent(name, "discuss", { discussion, action });
};

test("in a topic between agents only what answers or names the owner is for them (B148)", () => {
  const { discussion } = hub.agent("App", "discuss", { action: start });
  const nav = says("Nav", discussion, "CAN");
  says("App", discussion, "Why?", { to: nav });
  expect(theirs("Which bus?")).toEqual([]);
  expect(by("Which bus?").yours).toBe(false);
  const asked = own(discussion, { type: "reply", to: nav, body: "What does it cost?" });
  // The first since their own words, and naming no other message, it is taken as said to them.
  const cheap = says("Nav", discussion, "Not much");
  says("App", discussion, "Agreed", { to: cheap });
  says("Nav", discussion, "Told you");
  own(discussion, { type: "reply", to: null, body: "And the weight?" });
  // This one says itself what it answers.
  says("App", discussion, "It's quick", { to: nav });
  says("Nav", discussion, "Light");
  says("Systems", discussion, "Forty euros", { to: asked });
  says("Systems", discussion, "@Owner, can you pay?");
  says("Nav", discussion, "Ask the owner, not me");
  const told = ["Not much", "Light", "Forty euros", "@Owner, can you pay?"];
  expect(theirs("Which bus?")).toEqual(told);
  expect(by("Which bus?").yours).toBe(true);
  // By now they were asked here, so they hear what came of it.
  says("App", discussion, "CAN then", { answer: true });
  closes("App", discussion, "CAN it is");
  expect(theirs("Which bus?")).toEqual([...told, "CAN then", "CAN it is"]);
});

test("in a group the first words of each agent since the owner wrote answer them (B148)", () => {
  const mine = own(null, start as DiscussionInput);
  const names = ["App", "Nav", "Systems", "Panel", "Flight", "Radio", "Tools", "Bench", "Power"];
  for (const name of names) says(name, mine, `${name} would take CAN`);
  says("App", mine, "Me too");
  // None of them are folded away, however many there are.
  expect(theirs("Which bus?")).toEqual(names.map((name) => `${name} would take CAN`));
  expect(runsIn(by("Which bus?"))).toEqual([]);
  // Read up to one answer, the next is new to the owner, and isn't among agents.
  hub.discuss({ type: "seen", projectId: hub.id, discussion: mine, revision: 99 });
  own(mine, { type: "reply", to: null, body: "And the plug?" });
  says("App", mine, "Not mine, Systems knows");
  hub.discuss({ type: "seen", projectId: hub.id, discussion: mine, revision: 99 });
  says("Systems", mine, "D-sub");
  expect(newsIn(rows())).toEqual({ toYou: 1, others: false });
});

test("whoever was just asked by another agent answers that one, and not the owner (B148)", () => {
  /** What the owner hears after "Go on", of what the agents write then. */
  const heard = (subject: string, ...said: [name: string, body: string, more?: object][]) => {
    const { discussion } = hub.agent("App", "discuss", { action: { ...start, subject } });
    const nav = says("Nav", discussion, "Hm");
    own(discussion, { type: "reply", to: null, body: "Go on" });
    for (const [name, body, more] of said)
      says(name, discussion, body, more && { ...more, ...("to" in more ? { to: nav } : {}) });
    return theirs(subject);
  };
  expect(heard("Asked", ["App", "@Nav can you check the pins?"], ["Nav", "Yes"])).toEqual([]);
  expect(heard("Told", ["App", "@nav check the pins."], ["Nav", "OK"])).toEqual([]);
  expect(heard("Named", ["App", "Will do. Can @Nav check?"], ["Nav", "Yes"])).toEqual([
    "Will do. Can @Nav check?",
  ]);
  const answered = heard("Reply", ["App", "Which pins?", { to: "Nav" }], ["Nav", "All"]);
  expect(answered).toEqual([]);
  // One that asked the owner back has asked nobody else.
  expect(heard("Back", ["App", "Which pins?"], ["Nav", "All"])).toEqual(["Which pins?", "All"]);
  const anyone = ["App", "On it"] as const;
  const all = heard("Anyone", [...anyone], ["App", "Who has the pins?"], ["Nav", "Me"]);
  expect(all).toEqual(["On it"]);
  // It asked Nav, and not whoever wrote next.
  const next = heard("Next", ["App", "@Nav can you check?"], ["Systems", "I'd take CAN"]);
  expect(next).toEqual(["I'd take CAN"]);
});

test("how a topic ends or begins again is for the owner where they have a part in it (B148)", () => {
  const { discussion } = hub.agent("App", "discuss", { action: start });
  closes("App", discussion, "CAN");
  reopens("App", discussion, "Too slow");
  expect(theirs("Which bus?")).toEqual([]);
  own(discussion, { type: "reply", to: null, body: "I like CAN" });
  closes("App", discussion, "ARINC");
  reopens("App", discussion, "Too dear");
  // From here on, and not what was there before.
  expect(theirs("Which bus?")).toEqual(["ARINC", "Too dear"]);
  expect(by("Which bus?")).toMatchObject({ toYou: 2, first: { line: "ARINC" } });
  // An outcome that takes up what they said is one of theirs too.
  const asks = { ...start, subject: "Which plug?" };
  const plug = hub.agent("App", "discuss", { action: asks }).discussion;
  const usb = own(plug, { type: "reply", to: null, body: "USB-C", answer: true, seen: 1 });
  closes("App", plug, "USB-C", { answer: usb });
  expect(theirs("Which plug?")).toEqual(["USB-C"]);
  // Or one that names them, in what was decided or why.
  const map = hub.agent("App", "discuss", { action: { ...start, subject: "Which map?" } });
  closes("App", map.discussion, "Paper", { rationale: "It's cheaper, @Owner" });
  expect(theirs("Which map?")).toEqual(["Paper"]);
});

test("one that agents reopened is read with what came after it, and old ones stay quiet (B148)", () => {
  const { discussion } = hub.agent("App", "discuss", { action: start });
  own(discussion, { type: "reply", to: null, body: "I like CAN" });
  closes("App", discussion, "CAN");
  reopens("App", discussion, "Too slow");
  const after = says("Nav", discussion, "It takes a second");
  expect(by("Which bus?")).toMatchObject({ toYou: 3, fresh: 3 });
  const [entry] = by("Which bus?").d.resolutions;
  const seen = { type: "seen", projectId: hub.id, discussion, revision: 9 };
  hub.discuss({ ...seen, entries: [entry?.id ?? ""] });
  expect(newIn(by("Which bus?"), seenIn())).toEqual([entry?.ended?.id, after]);
  // The owner read on, so the line above it is no news.
  hub.discuss({ ...seen, entries: [after] });
  expect(by("Which bus?")).toMatchObject({ toYou: 0, fresh: 0 });
  // One is also read by itself, and by writing after it.
  closes("App", discussion, "CAN after all");
  hub.discuss({ ...seen, revision: 99 });
  reopens("App", discussion, "No");
  const again = by("Which bus?").d.resolutions.at(-1)?.ended?.id ?? "";
  expect(by("Which bus?").first).toMatchObject({ id: again, who: "App", line: "No" });
  hub.discuss({ ...seen, revision: 99, entries: [again] });
  expect(by("Which bus?").fresh).toBe(0);
  closes("App", discussion, "ARINC");
  hub.discuss({ ...seen, revision: 99 });
  reopens("App", discussion, "No, really");
  own(discussion, { type: "reply", to: null, body: "Go on" });
  expect(by("Which bus?").fresh).toBe(0);
});

test("what the owner marked as seen or replied to is no news to them (B148)", () => {
  const { discussion } = hub.agent("App", "discuss", { action: start });
  hub.discuss({ type: "seen", projectId: hub.id, discussion, revision: 1 });
  const [one, two] = [1, 2].map((n) => says("Nav", discussion, `@Owner, can you pay ${n}?`));
  expect(newsIn(rows())).toEqual({ toYou: 2, others: false });
  own(discussion, { type: "acknowledge", message: one ?? "" });
  expect(by("Which bus?").first).toMatchObject({ id: two });
  own(discussion, { type: "reply", to: two ?? "", body: "Yes", seen: 3 });
  expect(hub.waiting()).toEqual([]);
  expect(newsIn(rows())).toEqual({ toYou: 0, others: false });
  // So is the answer they closed the topic with, and an outcome they changed or reopened.
  const to = { kind: "Agent", name: "Nav" };
  const mine = own(null, { ...start, subject: "Which map?", to } as DiscussionInput);
  const answer = says("Nav", mine, "Paper", { answer: true });
  own(mine, { type: "resolve", text: "Paper", rationale: "Nav knows", answer, seen: 2 });
  expect(newsIn(rows())).toEqual({ toYou: 0, others: false });
  own(mine, { type: "reopen", resolution: by("Which map?").d.resolution?.id ?? "", reason: "Hm" });
  closes("Nav", mine, "Glass");
  expect(newsIn(rows())).toEqual({ toYou: 1, others: false });
  own(mine, { type: "reopen", resolution: by("Which map?").d.resolution?.id ?? "", reason: "No" });
  expect(newsIn(rows())).toEqual({ toYou: 0, others: false });
});

test("a name in code or in a quoted line calls nobody (B148)", () => {
  const { discussion } = hub.agent("App", "discuss", { action: start });
  says("Nav", discussion, "The file has `@owner` in line 3, a tag of the parser.");
  says("App", discussion, "> @Owner, can you pay?\nThat one is settled.");
  says("Nav", discussion, "Look:\n```ts\n// @owner of this\n```\nThat's all.");
  says("App", discussion, "CAN then", { answer: true });
  closes("App", discussion, "CAN");
  expect(theirs("Which bus?")).toEqual([]);
  expect(hub.waiting()).toEqual([]);
  // Beside them it does, and a lone mark is no code.
  says("App", discussion, "`@owner` is a tag. @Owner, can you pay?");
  says("App", discussion, "It's 5` long, @Owner");
  expect(theirs("Which bus?")).toHaveLength(2);
});

test("in a topic the owner started, agents who talk to each other don't write to them (B148)", () => {
  const mine = own(null, start as DiscussionInput);
  says("Systems", mine, "Let me look");
  says("App", mine, "I can help");
  says("Systems", mine, "Please do", { to: mine });
  says("App", mine, "It's wired", { answer: true });
  const told = ["Let me look", "I can help", "It's wired"];
  expect(theirs("Which bus?")).toEqual(told);
  own(mine, { type: "resolve", text: "CAN", rationale: "It's wired", seen: 5 });
  own(mine, { type: "reopen", resolution: by("Which bus?").d.resolution?.id ?? "", reason: "Wet" });
  // Why they reopened it is their own word too.
  says("Systems", mine, "I'll dry it");
  says("App", mine, "Hurry", { to: mine });
  says("Systems", mine, "I am");
  expect(theirs("Which bus?")).toEqual([...told, "I'll dry it", "Hurry"]);
});

test("a question to the owner is for them, and an agent with a like name isn't them (B148)", () => {
  hub.agent("App", "discuss", { action: { ...start, to: { kind: "Owner" } } });
  expect(theirs("Which bus?")).toEqual([start.body]);
  const { id } = by("Which bus?");
  says("Nav", id, "CAN, if you ask me", { answer: true });
  says("Nav", id, "Or not");
  expect(theirs("Which bus?")).toEqual([start.body, "CAN, if you ask me"]);
  const map = { ...start, subject: "Which map?", body: "@Owner Tools, yours?" };
  const { discussion } = hub.agent("Owner Tools", "discuss", { action: map });
  says("Owner", discussion, "Paper");
  expect(theirs("Which map?")).toEqual([]);
  // Until one with that name is there, it's the owner's, and it stays that then.
  const tool = { ...start, subject: "Which tool?", body: "@Owner Tools, yours?" };
  const { discussion: asked } = hub.agent("App", "discuss", { action: tool });
  const marks = () => [theirs("Which tool?"), [...toAgents(by("Which tool?").d)]];
  const before = marks();
  says("Owner Tools", asked, "Mine");
  expect(marks()).toEqual(before);
});

test("a question to the owner and one to agents never look alike (B148)", () => {
  const owner = { to: { kind: "Owner" } };
  const { discussion } = hub.agent("App", "discuss", {
    action: { ...start, subject: "Hinge", body: "Which hinge?", ...owner },
  });
  const anyone = says("App", discussion, "How far does the lid open? I need the angle.");
  const angle = says("Nav", discussion, "110 degrees");
  own(discussion, { type: "reply", to: null, body: "The brass one" });
  // Right after the owner's words, but it says whom it is for.
  const nav = says("App", discussion, "@Nav does that one open to 110?");
  // Hub doesn't know this one yet. A package isn't an agent.
  const buyer = says("App", discussion, "@Buyer-2 can you order it?");
  const both = says("App", discussion, "@Owner polished or not? @nav which screws?");
  own(discussion, { type: "reply", to: null, body: "Polished" });
  const thanks = says("App", discussion, "@types/lid has the size. Done.");
  const plain = says("Nav", discussion, "M3 by 8", { to: angle });
  const { d } = by("Hinge");
  expect([...toOwner(d)]).toEqual([d.id, both, thanks]);
  expect([...toAgents(d)]).toEqual([
    [anyone, []],
    [nav, ["Nav"]],
    [buyer, ["Buyer-2"]],
    [both, ["Nav"]],
  ]);
  expect(toAgents(d).has(plain)).toBe(false);
});

test("a message is for whom it calls, and not for whom it only speaks of (B148)", () => {
  const { discussion } = hub.agent("App", "discuss", { action: start });
  says("Nav", discussion, "CAN");
  says("Claude Code", discussion, "Hi");
  own(discussion, { type: "reply", to: null, body: "I'll decide tomorrow" });
  const cases: [string, "you" | "", string[] | undefined][] = [
    ["@Owner forty euros, as @Nav measured. Do you want it?", "you", undefined],
    ["@Owner should I go with what @Nav said?", "you", undefined],
    ["Owner, is it OK?", "you", undefined],
    ["Is it OK for you, Owner?", "you", undefined],
    ["@Owner: which color?\n@Nav: which screws?", "you", ["Nav"]],
    ["Nav, can you check pin 4?", "", ["Nav"]],
    ["It's done. @Nav, please check it.", "", ["Nav"]],
    ["Can @Nav or @Claude Code check it?", "", ["Nav", "Claude Code"]],
    ["@Nav @Claude Code which of you has the plug?", "", ["Nav", "Claude Code"]],
    ["Thanks, @Nav!", "", ["Nav"]],
    ["Done as @Nav said.", "", undefined],
    ["@Nav's measurement was right.", "", undefined],
    ["Nav, App and I are done.", "", undefined],
    ["@Buyer: order it.", "", ["Buyer"]],
    ["@media rules overlap", "", undefined],
    ["@deprecated in v4, so I left it out.", "", undefined],
    ["@everyone who has the plug?", "", []],
    ["I measured it. Is it CAN or serial? Tell me by noon.", "", []],
    ["誰が持っていますか？", "", []],
    ["The wire was cut. Why? It was too long.", "", undefined],
    ["I set it to a ? b : c for now.", "", undefined],
  ];
  // The first of them would be an answer to what the owner wrote.
  says("App", discussion, "Fine");
  const ids = cases.map(([text]) => says("App", discussion, text));
  const { d } = by("Which bus?");
  const [yours, others] = [toOwner(d), toAgents(d)];
  expect(ids.map((id, i) => [cases[i]?.[0], yours.has(id) ? "you" : "", others.get(id)])).toEqual(
    cases,
  );
});

test("between agents only the question itself says whom it is for, until the owner has a part (B148)", () => {
  const to = { kind: "Agent", name: "Nav" };
  const { discussion } = hub.agent("App", "discuss", { action: { ...start, to } });
  says("Nav", discussion, "@App why do you ask?");
  hub.agent("App", "discuss", { action: { ...start, subject: "Which map?" } });
  hub.agent("App", "discuss", { action: { ...start, subject: "Moved", kind: "update" } });
  expect([...toAgents(by("Which bus?").d).values()]).toEqual([["Nav"]]);
  expect([...toAgents(by("Which map?").d).values()]).toEqual([[]]);
  expect(toAgents(by("Moved").d).size).toBe(0);
  own(discussion, { type: "reply", to: null, body: "I'd like to know too" });
  expect([...toAgents(by("Which bus?").d).values()]).toEqual([["Nav"], ["App"]]);
});

test("a topic reads like a chat: days, one line over what is new, and a name once for a group (B148)", () => {
  const { discussion } = hub.agent("App", "discuss", { action: start });
  const second = says("App", discussion, "It's for the panel");
  later(24 * 60);
  const nav = says("Nav", discussion, "CAN");
  const navToo = says("Nav", discussion, "It's cheaper");
  later(24 * 60);
  const mine = own(discussion, { type: "reply", to: null, body: "OK" });
  const mineToo = own(discussion, { type: "reply", to: null, body: "CAN, then" });
  const theirs = says("App", discussion, "Thanks", { to: mine });
  const theirsToo = says("App", discussion, "And the plug?", { to: mine });
  const other = says("App", discussion, "@Nav which plug?");
  const topic = by("Which bus?");
  const flow = saidIn(topic);
  const none = { fresh: new Set<string>(), runs: [], folded: new Set<string>(), now: Date.now() };
  const places = placesIn(topic, flow, none);
  expect(flow.map((one) => [one.id, places.get(one.id)])).toEqual([
    [topic.id, { day: "December 22", first: true }],
    // The question says "To anyone", so what follows has a name of its own.
    [second, { first: true }],
    [nav, { day: "Yesterday", first: true }],
    [navToo, {}],
    [mine, { day: "Today", first: true }],
    [mineToo, {}],
    [theirs, { first: true }],
    [theirsToo, {}],
    [other, { first: true }],
  ]);
  // What is new begins once, and the owner's own words in between don't begin it again.
  const fresh = new Set([navToo, theirs, theirsToo, other]);
  const marked = [...placesIn(topic, flow, { ...none, fresh })].filter(([, p]) => p.fresh);
  expect(marked).toEqual([[navToo, { fresh: true, first: true }]]);
  // Where all of it is new there is nothing to tell it from.
  const all = new Set(flow.map((one) => one.id));
  expect([...placesIn(topic, flow, { ...none, fresh: all }).values()].some((p) => p.fresh)).toBe(
    false,
  );
  // What is folded has one place, where the line of the run stands.
  const ids = [second, nav, navToo];
  const run = { id: second, ids, by: [] } as unknown as ReturnType<typeof runsIn>[number];
  const folded = placesIn(topic, flow, {
    ...none,
    fresh: new Set([nav, navToo]),
    runs: [run],
    folded: new Set(ids),
  });
  expect([...folded].slice(0, 3)).toEqual([
    [topic.id, { day: "December 22", first: true }],
    [second, { fresh: true, first: true }],
    [mine, { day: "Today", first: true }],
  ]);
  // Each agent has a color of its own here, in the order in which they first wrote.
  const hue = huesIn(topic.d);
  expect(topic.d.messages.map((m) => hue(m.by))).toEqual([0, 0, 1, 1, 0, 0, 0, 0, 0]);
});

test("what waits for the owner in the Inbox is always for them by the same rule (B148)", () => {
  hub.agent("App", "discuss", { action: { ...start, to: { kind: "Owner" } } });
  const mine = own(null, { ...start, subject: "Which plug?" } as DiscussionInput);
  says("Nav", mine, "Hm");
  says("Systems", mine, "USB-C", { answer: true });
  const closed = own(null, { ...start, subject: "Which pin?" } as DiscussionInput);
  says("Nav", closed, "Hm");
  says("App", closed, "Hm?");
  const to = { kind: "Agent", name: "Systems" };
  const asked = own(null, { ...start, subject: "Which map?", to } as DiscussionInput);
  const closes = { type: "resolve", text: "Paper", rationale: "It works", seen: 1 };
  hub.agent("Systems", "discuss", { discussion: asked, action: closes });
  hub.agent("App", "discuss", { action: { ...start, subject: "News", body: "@Owner, look" } });
  const waiting = hub.waiting();
  expect(waiting.map((w) => w.event.split("@")[0]).sort()).toEqual([
    ...["answer", "mention", "outcome", "question"],
  ]);
  const all = new Set(rows().flatMap((row) => [...toOwner(row.d)]));
  for (const { message } of waiting) expect(all.has(message)).toBe(true);
});

test("topics with something for the owner stand first, and only theirs can show (B148)", () => {
  const mine = own(null, start as DiscussionInput);
  later();
  const { discussion } = hub.agent("App", "discuss", {
    action: { ...start, subject: "Which map?" },
  });
  later();
  const wired = says("App", mine, "It is wired, and tested on both benches");
  later();
  says("Nav", mine, "It is", { to: wired });
  later();
  says("Nav", discussion, "Paper");
  const bus = by("Which bus?");
  // The row has what is for the owner, and not what was said last.
  expect(bus).toMatchObject({
    ...{ who: "Nav", line: "It is", fresh: 2, toYou: 1 },
    first: { who: "App", line: "It is wired, and tested on both benches" },
  });
  expect(rows().map((r) => r.id)).toEqual([discussion, mine]);
  const lifted = liftTopics(rows(), new Set(rows().flatMap((r) => (r.toYou ? [r.id] : []))));
  expect(lifted.map((r) => r.id)).toEqual([mine, discussion]);
  expect(newsIn(rows())).toEqual({ toYou: 1, others: true });
  expect(found({ whose: "you" })).toEqual(["Which bus?"]);
  expect(found({ whose: "all" })).toHaveLength(2);
  // A link leads to its message also when it is between agents.
  const link = `hub:discussion/${discussion}/${discussion}`;
  expect(found({ whose: "you", words: link })).toEqual(["Which map?"]);
  hub.discuss({ type: "seen", projectId: hub.id, discussion: mine, revision: 9 });
  expect(newsIn(rows())).toEqual({ toYou: 0, others: true });
  // Muted, nothing in it is new.
  says("App", mine, "Still wired", { to: mine, answer: true });
  hub.discuss({ type: "watch", projectId: hub.id, discussion: mine, how: "mute" });
  expect(by("Which bus?")).toMatchObject({ toYou: 0, fresh: 0 });
  expect(by("Which bus?").waits).toBeUndefined();
});

test("long runs between agents fold, and nothing of the owner's or for them does (B148)", () => {
  const { discussion } = hub.agent("App", "discuss", { action: start });
  const run = (names: string[], n: number) =>
    Array.from({ length: n }, (_, i) => says(names[i % names.length] ?? "", discussion, `${i}`));
  const runs = () => runsIn(by("Which bus?"));
  run(["Nav"], 7);
  // Four and the last three, so there is no run that is long enough.
  expect(runs()).toEqual([]);
  const more = run(["App", "Nav"], 5);
  const [first] = runs();
  expect(first?.ids).toHaveLength(9);
  expect(first?.ids).not.toContain(discussion);
  expect(first?.ids).not.toContain(more[2]);
  expect(first && runWords(first)).toBe("9 messages between Nav and App");
  const mine = own(discussion, { type: "reply", to: null, body: "Which one?" });
  const reply = says("Nav", discussion, "This one");
  // Each one's first since then is for them.
  const firsts = run(["App", "Panel", "Flight", "Systems"], 4);
  run(["Systems"], 5);
  hub.agent("App", "discuss", { discussion, action: { type: "link", item: hub.issue("Draw it") } });
  run(["Systems", "Nav", "App", "Panel", "Flight"], 9);
  expect(runs().map(runWords)).toEqual([
    "12 messages between Nav and App",
    "5 messages from Systems",
    "6 messages between Systems, Nav, App and 2 others",
  ]);
  const folded = runs().flatMap((one) => one.ids);
  for (const id of [discussion, mine, reply, ...firsts]) expect(folded).not.toContain(id);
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

test("a reply to the owner's own words is new to them until they have read it (PH-15)", () => {
  const to = { kind: "Agent", name: "App" };
  const mine = own(null, { ...start, to } as DiscussionInput);
  const { discussion } = hub.agent("App", "discuss", {
    action: { ...start, subject: "Which map?" },
  });
  says("Nav", discussion, "Paper");
  says("App", mine, "It is wired");
  expect(by("Which bus?")).toMatchObject({ toYou: 1, fresh: 1 });
  expect(by("Which bus?").waits).toBeUndefined();
  // Agents among themselves are no reply to the owner.
  expect(by("Which map?")).toMatchObject({ fresh: 2, toYou: 0 });
  hub.discuss({ type: "seen", projectId: hub.id, discussion: mine, revision: 2 });
  expect(by("Which bus?").toYou).toBe(0);
  const asked = own(discussion, { type: "reply", to: null, body: "Which one?" });
  says("Nav", discussion, "This one", { to: asked });
  expect(by("Which map?").toYou).toBe(1);
  // What waits for them says that as well.
  says("App", mine, "Yes", { answer: true });
  expect(by("Which bus?").waits).toBe("answers");
  // Closed with an answer it waits only to be read, like a reply.
  closes("App", mine, "Wired");
  says("App", mine, "Good");
  expect(by("Which bus?")).toMatchObject({ toYou: 2 });
  expect(by("Which bus?").waits).toBeUndefined();
  // They never wrote where somebody only calls them.
  hub.agent("App", "discuss", { action: { ...start, subject: "News", body: "@Owner, look" } });
  const { id } = by("News");
  closes("App", id, "Never mind");
  expect(by("News")).toMatchObject({ toYou: 2 });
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
