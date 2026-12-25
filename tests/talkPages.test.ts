import { expect, test } from "vitest";
import type { DiscussionAction } from "../packages/contracts/discussions";
import {
  acceptAction,
  answerWords,
  failAction,
  Outbox,
  passAction,
} from "../packages/core/answers";
import { discussionDesk, waitingForOwner } from "../packages/core/discussionDesk";
import { inboxRows } from "../packages/core/inboxPage";
import { owner } from "../packages/core/issuePanel";
import { needsYou } from "../packages/core/now";
import { askedWords, ownerAsks, stillAsked } from "../packages/core/ownerAsks";
import { requests } from "../packages/core/requests";
import { afterLook, lookTwice } from "../packages/core/settle";
import { findTopics, newsIn, saidIn, takeIn, topicRows } from "../packages/core/topics";
import { waitsOn, whatItIs } from "../packages/core/whatNext";
import { at, bench, setClock, uuid } from "./timed";

/* What Messages, the Inbox and an approval make of talk on an issue (B150, W28), on made-up projects. */
setClock();
async function pages() {
  const b = await bench();
  const { p, ask, store, get } = b;
  let n = 0;
  const say = (who: string, body: string, more: object = {}, discussion?: string) => {
    at(++n);
    const type = discussion ? { type: "reply", to: null } : { type: "start", item: "DE-1" };
    const action = { ...type, body, ...more };
    const result = ask(p, who, "discuss", { ...(discussion ? { discussion } : {}), action });
    if (!result.ok) throw Error(result.reason);
    return result.discussion as string;
  };
  const mine = (action: object, discussion: string | null = null) => {
    at(++n);
    const command = { requestId: uuid(), projectId: p, discussion, action };
    const result = discussionDesk(store as never)({ type: "write", command });
    if (!result.ok) throw Error(result.reason);
    return command.requestId;
  };
  const read = () => {
    const result = discussionDesk(store as never)({ type: "read", projectId: p });
    if (!result.ok) throw Error(result.reason);
    return takeIn(undefined, result);
  };
  const see = (discussion: string) =>
    discussionDesk(store as never)({
      ...{ type: "seen", projectId: p, discussion },
      revision: read().topics.get(discussion)?.d.revision ?? 0,
    });
  const waiting = () => waitingForOwner(store as never, store.discussedProjects());
  const rows = () => topicRows([{ project: get(p), talk: read() }], waiting());
  /** What the page lists, by the key it begins with and what stands there. */
  const listed = () =>
    findTopics(rows(), { agent: "", show: "", words: "" }).map((row) =>
      [row.on?.key, row.title].filter(Boolean).join(" "),
    );
  const find = (words: string) =>
    findTopics(rows(), { agent: "", show: "", words }).map((row) => row.d.subject);
  const inbox = () =>
    inboxRows({
      ...{ projects: [get(p)], triage: [], owner: [], discussions: waiting() },
      ...{ standard: { review: undefined, now: 0 }, there: undefined, now: Date.now() },
    } as never);
  return { ...b, say, mine, see, waiting, rows, listed, find, inbox };
}
const asks = { kind: "question" };
const toOwner = { ...asks, to: { kind: "Owner" } };
const general = {
  ...{ item: undefined, kind: "update", subject: "How we work", to: null, audience: "project" },
};
const now = { standard: { review: undefined, now: 0 }, there: undefined } as never;

test("Messages lists topics about the project, and what is written about an issue isn't among them (B150)", async () => {
  const b = await pages();
  b.issue("Rear cover");
  b.say("Nav/a", "I tag every build.", general);
  b.say("Nav/a", "Which hinge?", asks);
  b.say("App/a", "The left one is on order.");
  expect(b.listed()).toEqual(["How we work"]);
  // Agents wrote on the issue, and the menu doesn't speak of what the page doesn't show.
  b.see(b.rows().find((row) => !row.on)?.id ?? "");
  expect(newsIn(b.rows())).toEqual({ toYou: 0, others: false });
  // A search finds it, by its words, and by the key or the title of the issue.
  expect(b.find("hinge")).toEqual(["Which hinge?"]);
  expect(b.find("de-1")).toHaveLength(2);
  expect(b.find("rear cover")).toHaveLength(2);
});

test("what is new for the owner on an issue is listed with its key until they have read it (B150)", async () => {
  const b = await pages();
  const item = b.issue("Rear cover");
  const own = b.mine({ type: "start", item, kind: "question", body: "Which hinge did you take?" });
  expect(b.listed()).toEqual([]);
  b.say("Nav/a", "The left one.", { answer: true }, own);
  expect(b.listed()).toEqual(["DE-1 Rear cover"]);
  expect(newsIn(b.rows())).toEqual({ toYou: 1, others: false });
  expect(b.rows()[0]?.first?.line).toBe("The left one.");
  // An answer on an issue is the end, so nothing waits in the Inbox for them to close it.
  expect(b.waiting()).toEqual([]);
  b.see(own);
  expect(b.listed()).toEqual([]);
  expect(newsIn(b.rows())).toEqual({ toYou: 0, others: false });
});

test("a question to the owner on an issue counts in the Inbox and not in Messages (B150)", async () => {
  const b = await pages();
  const id = b.issue("Rear cover");
  b.say("Nav/a", "Blue or green?", toOwner);
  b.say("Nav/a", "Look at the hinge, @Owner.");
  expect(b.waiting()).toHaveLength(2);
  expect(b.listed()).toEqual([]);
  expect(newsIn(b.rows())).toEqual({ toYou: 0, others: false });
  // Before the list of what waits is there, the question isn't counted either.
  const [first] = b.rows();
  if (!first) throw Error("No row");
  // In the Inbox each has the key of the issue and leads to it.
  const [asked, named] = b.inbox();
  expect(asked).toMatchObject({ key: "DE-1", itemId: id, title: "Blue or green?" });
  const says = (row: typeof asked) => row && whatItIs(row.opens, now).text;
  expect(says(asked)).toBe("A question from Nav on DE-1.");
  expect(says(named)).toBe("A message from Nav on DE-1.");
  // Above its title in the panel, the key would only repeat which issue it is.
  expect(waitsOn(b.inbox(), id, now)?.text).toBe("A question from Nav.");
  const needs = needsYou({ projects: [b.get(b.p)], discussions: b.waiting() } as never);
  expect(needs.filter((row) => row.kind === "discuss")).toMatchObject([
    { key: "DE-1", itemId: id },
    { key: "DE-1", itemId: id },
  ]);
});

test("a topic about the project reads in the Inbox as before (B150)", async () => {
  const b = await pages();
  b.say("Nav/a", "Which hinge?", { ...general, ...toOwner });
  const [row] = b.inbox();
  expect(row?.itemId).toBeUndefined();
  expect(row && whatItIs(row.opens, now).text).toBe("A question from Nav in Messages.");
  expect(b.listed()).toEqual(["How we work"]);
  expect(newsIn(b.rows())).toEqual({ toYou: 1, others: false });
});

test("a remark on an issue the owner has themselves is new for them, and what came before isn't (B150)", async () => {
  const b = await pages();
  const id = b.issue("Rear cover");
  b.say("Nav/a", "The hinge squeaks.");
  expect(b.listed()).toEqual([]);
  at(20);
  b.write(b.p, {
    type: "edit",
    id,
    fields: { kind: "Issue", title: "Rear cover", assignee: owner },
  });
  expect(b.listed()).toEqual([]);
  at(21);
  b.ask(b.p, "Nav/a", "discuss", {
    action: { type: "start", item: "DE-1", body: "The new hinge came." },
  });
  expect(b.listed()).toEqual(["DE-1 Rear cover"]);
  expect(b.rows().find((row) => row.listed)?.first?.line).toBe("The new hinge came.");
});

test("approving waits for a question to the owner on the issue, or on the step below it (B150, W26)", async () => {
  const b = await pages();
  const id = b.issue("Rear cover");
  const other = b.issue("Front cover");
  const topic = b.say("Nav/a", "Blue or green?", toOwner);
  b.say("Nav/a", "Look at the hinge, @Owner.");
  b.say("Nav/a", "Which screw?", { ...toOwner, item: "DE-2" });
  const asked = (on: string) => ownerAsks(b.get(b.p), [], undefined, [on], b.waiting());
  expect(asked(id).talk).toEqual([{ topic, item: id, who: "Nav", text: "Blue or green?" }]);
  expect(stillAsked(asked(id), {})).toBe("open");
  expect(askedWords(asked(id), "open").text).toBe(
    "Nav asked you something about this. Answer that first, and then you can approve it.",
  );
  expect(asked(other).talk).toHaveLength(1);
  b.mine({ type: "reply", to: null, body: "Blue", answer: true, seen: 1 }, topic);
  expect(asked(id).talk).toBeUndefined();
  expect(stillAsked(asked(id), {})).toBeUndefined();
});

test("a yes isn't saved when a question was written on the issue in its five seconds (B150, W26)", async () => {
  const b = await pages();
  const id = b.issue("Rear cover");
  b.ask(b.p, "Builder/x", "claim", { id });
  const evidence = { evidence: "Photos", verification: "Tried", remaining: "None" };
  const fields = { note: "It fits.", ...evidence, test: "Fit it", expected: "It closes" };
  expect(b.ask(b.p, "Builder/x", "review", { id, ...fields }).ok).toBe(true);
  const [check] = [...requests(b.get(b.p)).values()];
  if (!check) throw Error("No check");
  /** How often in a row the messages can't be read, and whether they never can be. */
  let lost = 0;
  let never = false;
  let shown = b.waiting();
  const sent: string[] = [];
  const look = () =>
    lookTwice(async () => {
      if (never) return { unreadable: true };
      if (lost-- > 0) throw Error("Not now");
      return b.waiting();
    });
  const outbox = new Outbox({
    send: (p, action, _id, anyway = false) =>
      afterLook(p, action, { look, known: () => shown, anyway }, async () => {
        sent.push(action.type);
        return { ok: true, project: p };
      }),
    project: () => b.get(b.p),
    async reload() {},
    saved() {},
    changed() {},
    leave() {},
  });
  outbox.post(b.get(b.p), {
    ...{ id: uuid(), request: check.id, action: acceptAction(check) },
  });
  const topic = b.say("Nav/a", "Blue or green?", toOwner);
  await outbox.flush();
  expect(sent).toEqual([]);
  const [entry] = outbox.list();
  const words = entry && answerWords(entry, b.get(b.p));
  expect(words).toEqual({
    text: "Your answer wasn't saved, because Nav asked you something about DE-1 in the meantime. Answer that first.",
    open: { talk: { topic, reply: true }, on: id, label: "Open the question" },
    retry: true,
  });
  const again = async (anyway = false) => {
    outbox.retry(check.id, anyway);
    await outbox.flush();
    const [entry] = outbox.list();
    return entry && answerWords(entry, b.get(b.p));
  };
  // The question counts as well when the messages can't be read, and the window knows of it.
  lost = 2;
  shown = b.waiting();
  expect((await again())?.text).toContain("Nav asked you something about DE-1");
  // When nobody can say whether there is one, the yes isn't saved either, and the bar says why.
  b.mine({ type: "reply", to: null, body: "Blue", answer: true, seen: 1 }, topic);
  shown = b.waiting();
  lost = 2;
  expect(await again()).toMatchObject({
    text: "Your answer wasn't saved, because Hub couldn't check whether an agent asked you something about DE-1.",
    retry: true,
  });
  // Another look can help there, so nothing offers to go on without one.
  lost = 2;
  expect((await again(true))?.anyway).toBeUndefined();
  // It never helps where the messages can't be read, so there the owner can go on (ADR 0071).
  never = true;
  expect(await again()).toMatchObject({
    text: "Your answer wasn't saved. Hub can't read the messages of “Demo”, so it can't tell whether somebody asked you something about DE-1 first.",
    ...{ retry: true, anyway: "Approve anyway" },
  });
  expect(sent).toEqual([]);
  await again(true);
  expect(sent).toEqual(["close"]);
  // One look that fails isn't the end, since Hub looks once more by itself.
  never = false;
  lost = 1;
  outbox.post(b.get(b.p), {
    ...{ id: uuid(), request: check.id, action: acceptAction(check) },
  });
  await outbox.flush();
  expect(sent).toEqual(["close", "close"]);
});

test("an approval stops at a question about whatever closes with it (B150, W26)", async () => {
  const b = await pages();
  const id = b.issue("Rear cover");
  const evidence = { evidence: "Photos", verification: "Tried", remaining: "None" };
  const deliver = () => {
    b.ask(b.p, "Builder/x", "claim", { id });
    const fields = { note: "It fits.", ...evidence, test: "Fit it", expected: "It closes" };
    expect(b.ask(b.p, "Builder/x", "review", { id, ...fields }).ok).toBe(true);
    const check = [...requests(b.get(b.p)).values()].find((r) => r.on === id && !r.resolution);
    if (!check) throw Error("No check");
    return check;
  };
  const bug = uuid();
  b.write(b.p, failAction(deliver(), "It squeaks", { id: bug, title: "It squeaks" }));
  const check = deliver();
  const topic = b.say("Nav/a", "Which oil?", { ...toOwner, item: "DE-2" });
  const outbox = new Outbox({
    send: (p, action) =>
      afterLook(p, action, { look: async () => b.waiting(), known: () => [] }, async () => {
        b.write(p.id, action);
        return { ok: true, project: b.get(b.p) };
      }),
    project: () => b.get(b.p),
    async reload() {},
    saved() {},
    changed() {},
    leave() {},
  });
  outbox.post(b.get(b.p), {
    ...{ id: uuid(), request: check.id, action: passAction(check, [], [bug]) },
  });
  await outbox.flush();
  const [entry] = outbox.list();
  expect(entry && answerWords(entry, b.get(b.p))).toMatchObject({
    text: "Your answer wasn't saved, because Nav asked you something about DE-2 in the meantime. Answer that first.",
    open: { talk: { topic, reply: true }, on: bug },
  });
  expect([id, bug].map((one) => b.item(one)?.stage)).toEqual(["Review", "To do"]);
  // Without the bug nothing about it is in the way.
  outbox.post(b.get(b.p), {
    ...{ id: uuid(), request: check.id, action: passAction(check, [], []) },
  });
  await outbox.flush();
  expect([id, bug].map((one) => b.item(one)?.stage)).toEqual(["Done", "To do"]);
});

test("a question that is the owner's since they have the issue keeps it from being approved (B150, W28)", async () => {
  const b = await pages();
  const id = b.issue("Rear cover");
  b.write(b.p, {
    ...{ type: "edit", id },
    fields: { kind: "Issue", title: "Rear cover", worker: owner },
  });
  b.say("Nav/a", "Blue or green?", { kind: "question", item: "DE-1" });
  // An agent can say something about it, and can't end it.
  const [topic] = b.waiting().map((one) => one.discussion);
  const said = b.ask(b.p, "Nav/a", "discuss", {
    ...{ discussion: topic, action: { type: "reply", to: null, body: "Blue", answer: true } },
  });
  expect(said.ok).toBe(true);
  expect(ownerAsks(b.get(b.p), [], undefined, [id], b.waiting()).talk).toMatchObject([
    { topic, item: id, who: "Nav" },
  ]);
  const close = { type: "close", id } as const;
  const look = { look: async () => b.waiting(), known: () => [] };
  const write = async () => ({ ok: true as const, project: b.get(b.p) });
  expect(await afterLook(b.get(b.p), close, look, write)).toMatchObject({
    ...{ ok: false, held: "asked", asks: { topic, item: id } },
  });
  b.mine({ type: "reply", to: null, body: "Green", answer: true, seen: 2 }, topic);
  expect((await afterLook(b.get(b.p), close, look, write)).ok).toBe(true);
});

test("a move shows in the topic, there and back (B150)", async () => {
  const b = await pages();
  const id = b.issue("Rear cover");
  const topic = b.say("Nav/a", "I'd use the left hinge.", { ...general, subject: "Hinges" });
  const move = (item: string | null): DiscussionAction => ({ type: "move", item });
  b.mine(move(id), topic);
  const moved = b.rows()[0];
  expect(moved).toMatchObject({ title: "Hinges", on: { key: "DE-1" }, listed: false });
  b.mine(move(null), topic);
  const [row] = b.rows();
  expect(row).toMatchObject({ title: "Hinges", listed: true });
  expect(row?.on).toBeUndefined();
  expect(row && saidIn(row).map((one) => ("item" in one ? [one.is, one.item] : [one.is]))).toEqual([
    ["message"],
    ["moved", id],
    ["moved", null],
  ]);
});
