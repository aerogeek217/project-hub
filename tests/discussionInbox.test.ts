import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { Sessions } from "../apps/desktop/agents";
import {
  type DiscussionRequest,
  discussionResult,
  discussionsWaiting,
} from "../packages/contracts/discussions";
import { discussionDesk, waitingForOwner } from "../packages/core/discussionDesk";
import { mentions, notices } from "../packages/core/discussionInbox";
import { readDiscussion } from "../packages/core/discussions";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import { at, bench, iso, type Reply, setClock, uuid } from "./timed";

/* What waits for whom in discussions, and what was given out (PH-15). */
setClock();
type Bench = Awaited<ReturnType<typeof bench>>;
const systems = { kind: "Agent", name: "Systems" };
const owner = { kind: "Owner" };
const question = {
  type: "start",
  kind: "question",
  subject: "Who owns airspeed?",
  body: "Which unit do you publish?",
  to: systems as object | null,
  audience: "project",
};
function talk({ ask, p, store }: Bench) {
  const write = (who: string, discussion: string | null, action: object, more: Reply = {}) =>
    ask(p, who, "discuss", { ...(discussion ? { discussion } : {}), action }, more);
  const start = (who: string, more: object = {}) =>
    write(who, null, { ...question, ...more }).discussion as string;
  const reply = (who: string, discussion: string, body: string, more: object = {}) => {
    const sent = write(who, discussion, { type: "reply", to: null, body, ...more });
    if (!sent.ok) throw Error(JSON.stringify(sent));
    return sent.message.id as string;
  };
  const read = (who: string, payload: object = {}, more: Reply = {}) =>
    ask(p, who, "discussions", payload, more);
  const resolve = (who: string, id: string, more: object = {}) => {
    const { revision, resolution } = read(who, { id }).discussion;
    return write(who, id, {
      type: "resolve",
      text: "Knots",
      rationale: "The panel shows knots",
      seen: revision,
      ...(resolution ? { replaces: resolution.id } : {}),
      ...more,
    });
  };
  const feed = (who: string, payload: object = {}, more: Reply = {}) =>
    ask(p, who, "feed", payload, more);
  /** What the feed has for a session, as `kind state`. */
  const kinds = (who: string, payload: object = { mine: true }) =>
    feed(who, payload).discussions.map((d: Reply) => `${d.kind} ${d.state}`);
  const deal = (who: string, id: string, event: string, more: Reply = {}) =>
    ask(p, who, "acknowledge", { id, event }, more);
  const run = discussionDesk(store as never);
  const desk = (request: DiscussionRequest) => {
    const result = run(request);
    if (!result.ok) throw Error(result.reason);
    // The window gets it through this contract, which allows nothing more.
    expect(discussionResult.parse(result)).toEqual(result);
    return result;
  };
  const says = (discussion: string | null, action: object) =>
    desk({
      type: "write",
      command: { requestId: uuid(), projectId: p, discussion, action } as never,
    });
  const waits = () =>
    discussionsWaiting.parse(waitingForOwner(store as never, store.discussedProjects()));
  return { write, start, reply, read, resolve, feed, kinds, deal, desk, says, waits };
}

test("an agent with an empty queue finds a question to its name, and the reply reaches who asked (PH-15)", async () => {
  const b = await bench();
  const { p, get, ask, issue } = b;
  const { start, reply, feed, kinds, resolve, write } = talk(b);
  const work = issue("Airspeed");
  const before = get(p);
  const id = start("App/one");
  write("App/one", id, { type: "link", item: work });
  start("App/one", { kind: "update", subject: "Routine", to: null, body: "All well" });
  start("App/one", { kind: "update", subject: "Told", body: "For you to know" });

  // Systems was away: a new session, and nothing in the queue.
  at(30);
  const queue = ask(p, "Systems/new", "queue");
  expect(queue.items).toEqual([]);
  expect(queue).toMatchObject({
    moreAsked: false,
    asked: [
      {
        projectId: p,
        project: "Demo",
        event: `question@${id}`,
        kind: "question",
        state: "waiting",
        discussion: id,
        subject: "Who owns airspeed?",
        link: `hub:discussion/${id}/${id}`,
        message: { id, number: 1 },
        by: { kind: "Agent", name: "App", session: "one" },
        at: iso(0),
        to: systems,
        body: "Which unit do you publish?",
        items: [{ id: work, key: "DE-1" }],
        given: null,
      },
    ],
  });
  expect(JSON.stringify(queue)).not.toContain("g-App");
  // The same in the feed, where Hub now says when it was first given out.
  at(31);
  const [row] = feed("Systems/new", { mine: true }).discussions;
  const { projectId: _, project: __, body, ...asked } = queue.asked[0];
  expect(body).toBe("Which unit do you publish?");
  // It has had the text by then, so that isn't said again.
  expect(row).toEqual({ ...asked, given: iso(30), count: 1, unread: 0 });
  expect(kinds("Systems/new")).toEqual(["question waiting"]);

  // Whoever asked has nothing to do yet. The answer is theirs to settle.
  expect(kinds("App/two")).toEqual([]);
  const answer = reply("Systems/new", id, "In knots.", { answer: true });
  expect(kinds("Systems/new")).toEqual([]);
  expect(feed("App/two", { mine: true }).discussions).toMatchObject([
    {
      event: `answer@${answer}`,
      state: "waiting",
      link: `hub:discussion/${id}/${answer}`,
      message: { number: 2 },
      to: { kind: "Agent", name: "App" },
      replyTo: { number: 1 },
      body: "In knots.",
      // The one it is about is here, so nothing else is left to read.
      ...{ count: 1, unread: 0 },
    },
  ]);
  resolve("App/two", id, { answer });
  expect(kinds("App/two")).toEqual([]);
  // The one who answered learns how it ended, once.
  const [outcome] = feed("Systems/new", { mine: true }).discussions;
  expect(outcome).toMatchObject({
    kind: "outcome",
    state: "info",
    to: null,
    body: "Knots",
    rationale: "The panel shows knots",
    link: `hub:discussion/${id}/${answer}`,
  });
  expect(outcome).not.toHaveProperty("message");
  // None of it is an entry, or changed any work.
  expect(get(p)).toEqual(before);
  b.store.close();
});

test("acknowledging takes it from the feed and settles nothing (PH-15)", async () => {
  const b = await bench();
  const { p, get } = b;
  const { start, reply, read, feed, kinds, deal, resolve, write } = talk(b);
  const id = start("App/one");
  const event = `question@${id}`;
  const { revision } = get(p);
  at(1);
  const requestId = uuid();
  const done = deal("Systems/a", id, event, { requestId });
  expect(done).toMatchObject({
    ok: true,
    id,
    event,
    acknowledged: { by: "Systems", at: iso(1) },
    state: "waiting",
    revision,
  });
  at(2);
  // Sent again, and from another session of that name: the first stands.
  expect(deal("Systems/a", id, event, { requestId })).toMatchObject({
    acknowledged: { at: iso(1) },
  });
  expect(deal("Systems/b", id, event)).toMatchObject({ acknowledged: { at: iso(1) } });
  expect(kinds("Systems/b")).toEqual([]);
  // It is still open for everyone.
  expect(read("Systems/b", { waiting: true }).discussions).toMatchObject([
    { id, state: "open", answered: false },
  ]);
  // Another name still has it, as something that waits on Systems.
  expect(feed("Lead/a").discussions).toMatchObject([{ event, to: systems }]);
  expect(kinds("Lead/a")).toEqual([]);
  expect(deal("Lead/a", id, event).acknowledged.by).toBe("Lead");
  expect(feed("Lead/a").discussions).toEqual([]);

  // One that is over needs no record, and what is not there is refused.
  const other = start("App/one", { subject: "Second" });
  reply("Systems/a", other, "Done", { answer: true });
  const late = deal("Lead/a", other, `question@${other}`);
  expect(late).toMatchObject({ ok: true, state: "settled" });
  expect(late).not.toHaveProperty("acknowledged");
  expect(deal("Lead/a", uuid(), event)).toMatchObject({ reason: "unavailable" });
  expect(deal("Lead/a", id, `answer@${id}x`)).toMatchObject({ reason: "invalid" });
  expect(deal("Lead/a", id, event, { write: false })).toMatchObject({ reason: "forbidden" });

  // An outcome closes it. Asked again, it is a new event.
  resolve("App/one", id);
  expect(kinds("Systems/a", {})).toEqual(["outcome info"]);
  const { resolution } = read("App/one", { id }).discussion;
  write("App/one", id, { type: "reopen", resolution: resolution.id, reason: "Mach too?" });
  expect(feed("Systems/a", { mine: true }).discussions).toMatchObject([
    {
      event: `question@${resolution.id}`,
      state: "waiting",
      reopened: { by: { name: "App" }, reason: "Mach too?" },
    },
  ]);
  // Marked as seen in the first round, it still asks again in the second.
  expect(write("Systems/a", id, { type: "acknowledge", message: id }).ok).toBe(true);
  expect(kinds("Systems/a")).toEqual(["question waiting"]);
  deal("Systems/a", id, `question@${resolution.id}`);
  expect(kinds("Systems/a")).toEqual([]);
  b.store.close();
});

test("a question to nobody in particular is for all, and one to another is for a coordinator (PH-15)", async () => {
  const b = await bench();
  const { start, feed, kinds, reply, write, read } = talk(b);
  const open = start("App/one", { to: null, subject: "Anyone?" });
  at(1);
  start("App/one", { to: { kind: "Human", name: "Pat" }, subject: "Pat?" });
  at(2);
  start("App/one", { to: owner, subject: "Owner?" });
  at(3);
  start("App/one", { kind: "decision", subject: "Which bus?" });
  expect(kinds("Nav/a")).toEqual(["question waiting"]);
  // What waits on the reader comes first, then what waits on others.
  const all = feed("Systems/a").discussions;
  expect(all.map((d: Reply) => [d.kind, d.to?.name ?? d.to?.kind ?? null])).toEqual([
    ["question", null],
    ["decision", "Systems"],
    ["question", "Pat"],
    ["question", "Owner"],
  ]);
  expect(kinds("App/two", {})).toEqual([]);
  // The queue has only what waits on the name itself.
  expect(b.ask(b.p, "Systems/a", "queue").asked).toMatchObject([{ kind: "decision" }]);
  expect(b.ask(b.p, "Nav/a", "queue").asked).toEqual([]);
  // Hub does not know what a person has seen, and says no more of its own reader.
  const rows = feed("Nav/a").discussions;
  expect(rows.map((d: Reply) => d.delivery)).toEqual([undefined, undefined, "queued", "delivered"]);
  // Seen in the discussion is dealt with, and answered is over for all.
  write("Nav/a", open, { type: "acknowledge", message: open });
  expect(kinds("Nav/b")).toEqual([]);
  expect(kinds("Systems/a")).toEqual(["question waiting", "decision waiting"]);
  reply("Lead/a", open, "Me", { answer: true });
  expect(kinds("Systems/a")).toEqual(["decision waiting"]);
  // A second agent of the asker's name is asked, when it is put to that name.
  const twin = start("App/one", { to: { kind: "Agent", name: "app" }, subject: "Twin?" });
  expect(kinds("App/two")).toEqual(["answer waiting"]);
  const grant = { client: "other/two" };
  expect(feed("App/two", { mine: true }, grant).discussions.map((d: Reply) => d.event)).toContain(
    `question@${twin}`,
  );
  expect(read("App/one", { waiting: true }).discussions).toEqual([]);
  b.store.close();
});

test("replies are news for who they reply to, until they have gone on from there (PH-15)", async () => {
  const b = await bench();
  const { start, reply, kinds, feed, read, deal, resolve, write } = talk(b);
  const id = start("App/one");
  const first = reply("Systems/a", id, "Which panel?");
  expect(kinds("App/one")).toEqual(["reply info"]);
  // To someone else in a discussion App started: still news for App, not for Nav.
  const nav = reply("Nav/a", id, "The left one", { to: first });
  const row = () => feed("App/one", { mine: true }).discussions[0];
  expect(row()).toMatchObject({ kind: "reply", count: 2, message: { number: 3 } });
  expect(kinds("Systems/a")).toEqual(["question waiting"]);
  expect(kinds("Nav/a")).toEqual([]);
  // Hub told App of both, so writing here says App knew. What comes later is new.
  reply("App/one", id, "Both");
  expect(kinds("App/two")).toEqual([]);
  const later = reply("Systems/a", id, "Then knots");
  expect(kinds("App/two")).toEqual(["reply info"]);
  expect(feed("App/two", { mine: true, waiting: true }).discussions).toEqual([]);
  // Written before Hub gave it out: the reader may not have known.
  const early = reply("Nav/a", id, "Or metres?");
  reply("App/two", id, "Hm");
  expect(feed("App/two", { mine: true }).discussions.map((d: Reply) => d.event)).toEqual([
    `reply@${early}`,
  ]);
  expect(later).not.toBe(early);
  deal("App/two", id, `reply@${early}`);
  expect(kinds("App/two")).toEqual([]);
  // A direct reply to it does the same as acknowledging, given out or not.
  const more = reply("Nav/a", id, "Metres it is");
  reply("App/two", id, "No", { to: more });
  expect(kinds("App/two")).toEqual([]);
  // A namesake on another grant is one of the two. What they say is not news.
  b.ask(
    b.p,
    "App/x",
    "discuss",
    { discussion: id, action: { type: "reply", to: null, body: "Me too" } },
    { client: "other/x" },
  );
  expect(kinds("App/two")).toEqual([]);
  // An outcome ends what was said before it. Those who took part hear of it.
  reply("Nav/a", id, "Last word");
  resolve("Systems/a", id);
  expect(kinds("App/two")).toEqual(["outcome info"]);
  expect(kinds("Nav/a")).toEqual(["outcome info"]);
  // News is not in the queue.
  expect(b.ask(b.p, "Nav/a", "queue").asked).toEqual([]);
  expect(kinds("Systems/b")).toEqual([]);
  expect(kinds("Lead/a")).toEqual([]);
  // Replaced: only the one that stands is news. Reopened: those who are not asked hear of that.
  resolve("App/one", id, { text: "Metres" });
  expect(feed("Nav/a", { mine: true }).discussions).toMatchObject([{ body: "Metres" }]);
  expect(kinds("App/two")).toEqual([]);
  const { resolution } = read("App/one", { id }).discussion;
  write("App/one", id, { type: "reopen", resolution: resolution.id, reason: "Both again" });
  expect(feed("Nav/a", { mine: true }).discussions).toMatchObject([
    { event: `reopened@${resolution.id}`, state: "info", reopened: { reason: "Both again" } },
  ]);
  expect(kinds("App/two")).toEqual([]);
  expect(kinds("Systems/b")).toEqual(["question waiting"]);
  expect(nav).not.toBe(first);
  // Going on in it is enough for that, and for an outcome that was given out.
  reply("Nav/a", id, "Right");
  expect(kinds("Nav/a")).toEqual([]);
  resolve("Systems/a", id, { text: "Both" });
  reply("Nav/a", id, "Not knowing");
  expect(kinds("Nav/a")).toEqual(["outcome info"]);
  reply("Nav/a", id, "Knowing");
  expect(kinds("Nav/a")).toEqual([]);
  // Whoever asked hears of it without a word more from them.
  const quiet = start("Quiet/one");
  resolve("Systems/a", quiet);
  expect(kinds("Quiet/two")).toEqual(["outcome info"]);
  write("Quiet/two", quiet, { type: "watch", how: "mute" });
  expect(kinds("Quiet/two")).toEqual([]);
  b.store.close();
});

test("a mention waits on the name in it, until it is dealt with (PH-15)", async () => {
  const known = ["Systems", "Systems Two", "Nav", "A.B", "Über"];
  const said = (text: string) => [...mentions(text, known)];
  expect(said("Ask @systems, please")).toEqual(["systems"]);
  expect(said("@Systems Two and @nav.")).toEqual(["systems two", "nav"]);
  expect(said("me@systems.example, @Systemsy, @Systems-9, @Systems_1, @AxB")).toEqual([]);
  expect(said("(@A.B) @ÜBER")).toEqual(["a.b", "über"]);
  expect(said("Systems, no sign")).toEqual([]);
  expect([...mentions("@anyone", [])]).toEqual([]);

  const b = await bench();
  const { start, reply, kinds, feed, deal, resolve, says } = talk(b);
  const id = start("App/one", { kind: "update", to: null, body: "Bus moved, @Nav and @nobody" });
  expect(kinds("Nav/a")).toEqual(["mention waiting"]);
  expect(kinds("Systems/a")).toEqual([]);
  expect(kinds("App/two")).toEqual([]);
  // Writing elsewhere in it is not enough, since the mention asks for something.
  reply("Nav/a", id, "Noted elsewhere", { to: reply("App/one", id, "More") });
  expect(kinds("Nav/a")).toEqual(["mention waiting"]);
  deal("Nav/a", id, `mention@${id}`);
  expect(kinds("Nav/a")).toEqual([]);
  const again = reply("Systems/a", id, "@Nav: and the pitot?");
  expect(feed("Nav/a", { mine: true, waiting: true }).discussions).toMatchObject([
    { event: `mention@${again}`, to: { kind: "Agent", name: "Nav" }, message: { number: 4 } },
  ]);
  reply("Nav/a", id, "Fine", { to: again });
  expect(kinds("Nav/a")).toEqual([]);

  // The question itself is one row, not two. Once answered, neither is left.
  const asks = start("App/one", { body: "@Systems, which unit?" });
  const waiting = { mine: true, waiting: true };
  expect(kinds("Systems/a", waiting)).toEqual(["question waiting"]);
  const other = start("App/one", { body: "Systems, or @Nav?" });
  expect(kinds("Nav/a")).toEqual(["mention waiting"]);
  for (const one of [asks, other]) reply("Lead/a", one, "Knots", { answer: true });
  expect(kinds("Systems/a", waiting)).toEqual([]);
  expect(kinds("Nav/a")).toEqual([]);
  // An outcome ends the mentions before it.
  reply("App/one", asks, "@Nav, agreed?");
  expect(kinds("Nav/a")).toEqual(["mention waiting"]);
  resolve("App/one", asks);
  expect(kinds("Nav/a")).toEqual([]);
  // The owner's, too.
  says(asks, { type: "reply", to: null, body: "@Systems look" });
  expect(feed("Systems/a", { mine: true, waiting: true }).discussions).toMatchObject([
    { kind: "mention", by: { kind: "Owner", name: "Owner" } },
  ]);
  b.store.close();
});

test("one call clears every mention up to a time, and nothing that waits for an answer (B188)", async () => {
  const b = await bench();
  const { start, reply, kinds, says, waits } = talk(b);
  const clear = (who: string, mentionsUntil: string, more: Reply = {}) =>
    b.ask(b.p, who, "acknowledge", { mentionsUntil }, more);
  const queue = (who: string) =>
    (b.ask(b.p, who, "queue").asked as Reply[]).map((d) => `${d.kind} ${d.subject}`);
  at(1);
  const one = start("App/one", { kind: "update", subject: "Bus", to: null, body: "@Nav @Systems" });
  reply("App/one", one, "@Nav, and the pitot?");
  // What waits for an answer from it: a question to its name, and an answer to its question.
  start("App/one", { subject: "Unit", to: { kind: "Agent", name: "Nav" }, body: "@Nav, which?" });
  const own = start("Nav/a", { subject: "Colour", body: "Which one?" });
  reply("Systems/a", own, "@Nav: blue", { answer: true });
  at(2);
  const later = start("App/one", { kind: "update", subject: "Later", to: null, body: "@Nav" });
  // An answer that names it comes as that, and is an answer all the same.
  const stays = ["mention Colour", "question Unit"];
  expect(queue("Nav/a").sort()).toEqual([
    ...["mention Bus", "mention Bus", "mention Colour", "mention Later", "question Unit"],
  ]);
  const before = b.get(b.p);

  const requestId = uuid();
  const done = { ok: true, mentionsUntil: iso(1), marked: 2, revision: before?.revision };
  expect(clear("Nav/a", iso(1), { requestId })).toMatchObject(done);
  expect(queue("Nav/a").sort()).toEqual(["mention Colour", "mention Later", "question Unit"]);
  // For every session of that name, and for nobody else. The project has no new entry.
  expect(kinds("Nav/b", { mine: true, waiting: true })).not.toContain("mention Bus");
  expect(queue("Systems/a")).toContain("mention Bus");
  expect(b.get(b.p)).toEqual(before);
  // Sent again it says the same, and anew it finds nothing.
  expect(clear("Nav/a", iso(1), { requestId })).toMatchObject(done);
  expect(clear("Nav/a", iso(1))).toMatchObject({ ok: true, marked: 0 });
  expect(clear("Systems/a", iso(1), { requestId })).toMatchObject({
    ok: false,
    reason: "conflict",
  });

  // What the owner wrote stays until Hub has given it to an agent of this name.
  at(3);
  says(one, { type: "reply", to: null, body: "@Nav look at this" });
  expect(clear("Nav/a", iso(3))).toMatchObject({
    ...{ ok: true, marked: 1, left: 1 },
    says: "One message from the owner that you haven't been given yet stays in your queue. Read it there.",
  });
  expect(queue("Nav/a").sort()).toEqual(["mention Bus", ...stays]);
  expect(JSON.stringify(b.ask(b.p, "Nav/a", "queue").asked)).toContain("@Nav look at this");
  // Another session of that name may clear it too, since one of them has it.
  expect(clear("Nav/b", iso(3))).toMatchObject({ ok: true, marked: 1 });
  expect(queue("Nav/a").sort()).toEqual(stays);
  // The owner's marks are theirs.
  reply("App/one", later, "@Owner @Nav");
  const waiting = waits();
  clear("Nav/a", iso(3));
  expect(waits()).toEqual(waiting);

  // What makes no sense says so, and changes nothing.
  reply("App/one", later, "@Nav again");
  const wrong = (payload: object, more: Reply = {}) =>
    b.ask(b.p, "Nav/a", "acknowledge", payload, more);
  expect(wrong({ mentionsUntil: iso(4) })).toMatchObject({
    ...{ ok: false, reason: "invalid", why: expect.stringContaining("hasn't come yet") },
  });
  for (const payload of [{ mentionsUntil: iso(3), id: later }, { id: later }, {}])
    expect(wrong(payload)).toMatchObject({
      ...{ ok: false, reason: "invalid", why: expect.stringContaining("mentionsUntil alone") },
    });
  expect(wrong({ mentionsUntil: iso(3) }, { write: false })).toMatchObject({ ok: false });
  expect(queue("Nav/a").sort()).toEqual(["mention Colour", "mention Later", "question Unit"]);
  b.store.close();
});

test("following adds all that comes after, and muting leaves what names the reader (PH-15)", async () => {
  const b = await bench();
  const { p, get } = b;
  const { start, reply, kinds, read, write, feed, resolve } = talk(b);
  const before = get(p);
  const id = start("App/one", { kind: "update", to: null });
  reply("App/one", id, "Before");
  const watch = (who: string, how: string | null, to = id) =>
    write(who, to, { type: "watch", how });
  expect(watch("Nav/a", "follow")).toMatchObject({ ok: true, discussion: id, watch: "follow" });
  expect(kinds("Nav/a")).toEqual([]);
  const next = reply("App/one", id, "After");
  // Following again does not start later.
  watch("Nav/b", "follow");
  expect(feed("Nav/b", { mine: true }).discussions).toMatchObject([
    { event: `message@${next}`, state: "info", to: null, body: "After" },
  ]);
  expect(read("Nav/a").discussions).toMatchObject([{ id, watch: "follow" }]);
  expect(read("Nav/a", { id }).discussion.watch).toBe("follow");
  // Nobody else sees it, and it is no entry.
  expect(read("App/one", { id }).discussion).not.toHaveProperty("watch");
  expect(read("App/one", { id }).discussion.revision).toBe(3);
  watch("Nav/a", null);
  expect(kinds("Nav/a")).toEqual([]);
  expect(read("Nav/a").discussions[0]).not.toHaveProperty("watch");

  // The asker mutes its own: replies, the answer and the outcome stay away.
  const own = start("App/one", { to: null });
  watch("App/one", "mute", own);
  watch("Nav/a", "mute", own);
  expect(kinds("Nav/a")).toEqual([]);
  reply("Nav/a", own, "Knots", { answer: true });
  reply("Nav/a", own, "I think");
  expect(kinds("App/one")).toEqual([]);
  reply("Nav/a", own, "@App?");
  expect(kinds("App/one")).toEqual(["mention waiting"]);
  // An outcome reaches who follows, and who never wrote in it.
  watch("Lead/a", "follow", own);
  resolve("App/one", own);
  expect(kinds("Lead/a")).toEqual(["outcome info"]);
  watch("Lead/a", null, own);
  // Put to the name, a muted question still comes.
  const direct = start("App/one");
  watch("Systems/a", "mute", direct);
  expect(kinds("Systems/a")).toEqual(["question waiting"]);
  watch("Lead/a", "mute", direct);
  expect(kinds("Lead/a", {})).toEqual([]);
  expect(get(p)).toEqual(before);

  // Only one that is there, in a project the grant can write in.
  expect(watch("Nav/a", "follow", uuid())).toMatchObject({ reason: "unavailable" });
  expect(write("Nav/a", null, { type: "watch", how: "mute" })).toMatchObject({ reason: "invalid" });
  expect(write("Nav/a", id, { type: "watch", how: "mute" }, { write: false })).toMatchObject({
    reason: "forbidden",
  });
  b.store.close();
});

test("a message says how far it got with each one it is for (PH-15)", async () => {
  const b = await bench();
  const { ask, p, store } = b;
  const { start, reply, read, feed, desk, deal } = talk(b);
  const open = new Set(["Systems", "App"]);
  const reach = (name: string) => open.has(name);
  const id = start("App/one", { body: "Knots, @Nav? And @Owner?" });
  // Nav is known here once it holds work.
  b.write(p, {
    type: "create",
    fields: { kind: "Issue", title: "N", worker: { kind: "Agent", name: "Nav" } },
  });
  const delivery = (number = 1) =>
    read("App/one", { id }, { reach }).discussion.messages[number - 1].delivery;
  expect(delivery()).toEqual([
    { to: systems, state: "queued" },
    { to: { kind: "Agent", name: "Nav" }, state: "unavailable" },
    { to: { kind: "Owner" }, state: "queued" },
  ]);
  // What a name wrote is not new to it, and Hub keeps nothing about that.
  read("App/one", { id });
  expect(read("App/one").discussions[0].unread).toBe(0);
  expect(store.receipts(p)).toEqual([]);
  // A list gives no text, so it gives nothing out. The first giving stands.
  expect(read("Systems/a").discussions[0].unread).toBe(1);
  at(3);
  read("Systems/a", { id });
  at(4);
  feed("Systems/b");
  expect(delivery()[0]).toEqual({ to: systems, state: "delivered", at: iso(3) });
  expect(read("Systems/a").discussions[0].unread).toBe(0);
  // Given out is not dealt with: it waits all the same.
  expect(feed("Systems/b", { mine: true }).discussions).toMatchObject([{ given: iso(3) }]);
  // It stays so after the grant is gone, and what comes later cannot get there.
  open.delete("Systems");
  expect(delivery()[0].state).toBe("delivered");
  const more = reply("App/one", id, "@Systems, still there?");
  expect(delivery(2)).toEqual([{ to: systems, state: "unavailable" }]);
  at(5);
  // Following the entries gives out as well, and so does the queue.
  expect(read("Systems/a", { after: id }).changes).toHaveLength(1);
  expect(delivery(2)).toEqual([{ to: systems, state: "delivered", at: iso(5) }]);
  at(6);
  deal("Systems/a", id, `mention@${more}`);
  expect(delivery(2)).toEqual([{ to: systems, state: "acknowledged", at: iso(6) }]);
  reply("Systems/a", id, "Yes");
  expect(delivery()[0]).toEqual({ to: systems, state: "acknowledged" });
  expect(delivery(3)).toEqual([
    { to: { kind: "Agent", name: "App" }, state: "delivered", at: iso(6) },
  ]);
  ask(p, "Nav/a", "queue");
  expect(delivery()[1]).toMatchObject({ state: "delivered" });
  // The owner has it when the discussion is open on their screen, up to what it shows.
  desk({ type: "seen", projectId: p, discussion: id, revision: 1 });
  expect(delivery()[2]).toEqual({ to: { kind: "Owner" }, state: "delivered", at: iso(6) });
  const { kept } = desk({ type: "read", projectId: p });
  expect(kept?.receipts.filter((r) => r.reader === "owner").map((r) => r.entry)).toEqual([id]);
  // A read answers even when the note cannot be kept, and counts as not given.
  const failing = Object.assign(Object.create(store), {
    receive: () => {
      throw Error("disk full");
    },
  });
  const { dispatch } = await import("../packages/core/clients");
  const fresh = start("App/one", { subject: "Fresh" });
  const result = dispatch(
    failing,
    { client: "g-Systems/a", projectId: p, write: true, name: "Systems" },
    { schemaVersion: 1, requestId: uuid(), operation: "discussions", payload: { id: fresh } },
  );
  expect(result).toMatchObject({ ok: true, discussion: { id: fresh } });
  expect(read("Systems/a").discussions.find((d: Reply) => d.id === fresh).unread).toBe(1);
  store.close();
});

test("the owner sees what needs them, apart from what waits on agents (PH-15)", async () => {
  const b = await bench();
  const { p } = b;
  const { start, says, waits, reply, desk, read, resolve } = talk(b);
  start("App/one");
  start("App/one", { to: null });
  expect(waits()).toEqual([]);
  at(1);
  const id = start("App/one", { kind: "decision", to: owner, subject: "Which\u00a0bus?" });
  const later = start("App/one", { to: { kind: "Owner" }, body: "Now\nor  later?" });
  expect(waits()).toMatchObject([
    { projectId: p, event: `decision@${id}`, discussion: id, message: id, who: "App" },
    { event: `question@${later}`, line: "Now or later?", since: iso(1) },
  ]);
  // Seen, or opened, is not decided.
  says(id, { type: "acknowledge", message: id });
  desk({ type: "seen", projectId: p, discussion: later, revision: 1 });
  expect(waits()).toHaveLength(2);
  says(later, { type: "reply", to: null, body: "Later", answer: true, seen: 1 });
  says(id, { type: "resolve", text: "CAN", rationale: "Known", seen: 2 });
  expect(waits()).toEqual([]);
  // A mention and an answer to the owner's own question wait too. A mention goes when seen.
  const mention = reply("Nav/a", later, "@owner, sure?");
  const asked = says(null, { ...question }).discussions.find((d) => d[0]?.by.kind === "Owner");
  const own = String(asked?.[0]?.id);
  // The owner's own messages are not kept as given to the owner.
  const held = desk({ type: "seen", projectId: p, discussion: own, revision: 1 }).kept;
  expect(held?.receipts.some((r) => r.entry === own && r.reader === "owner")).toBe(false);
  at(2);
  const answer = reply("Systems/a", own, "Knots", { answer: true });
  reply("Systems/a", own, "I think");
  expect(waits().map((w) => w.event)).toEqual([`mention@${mention}`, `answer@${answer}`]);
  says(later, { type: "acknowledge", message: mention });
  says(own, { type: "resolve", text: "Knots", rationale: "Fine", answer, seen: 3 });
  expect(waits()).toEqual([]);

  // What the owner follows and mutes is the owner's, and an agent called Owner is not the owner.
  const update = start("App/one", { kind: "update", to: null });
  const entries = () => desk({ type: "read", projectId: p });
  desk({ type: "watch", projectId: p, discussion: update, how: "follow" });
  reply("App/one", update, "News");
  const mine = () => {
    const { discussions, kept } = entries();
    if (!kept) throw Error("nothing kept");
    return notices(discussions.map(readDiscussion), { kind: "Owner" }, [], kept).map((n) => n.kind);
  };
  // The reply to the owner's question went with its outcome.
  expect(mine()).toEqual(["message"]);
  expect(read("Owner/a").discussions.every((d: Reply) => !d.watch)).toBe(true);
  desk({ type: "watch", projectId: p, discussion: update, how: "mute" });
  expect(entries().kept?.watches).toMatchObject([{ discussion: update, how: "mute" }]);
  desk({ type: "watch", projectId: p, discussion: update, how: null });
  expect(entries().kept?.watches).toEqual([]);
  expect(mine()).toEqual([]);
  const last = start("App/one", { to: owner, subject: "Last" });
  b.ask(p, "Owner/a", "acknowledge", { id: last, event: `question@${last}` });
  expect(waits()).toMatchObject([{ discussion: last }]);
  expect(read("App/one", { id: last }).discussion.messages[0].delivery).toEqual([
    { to: owner, state: "queued" },
  ]);
  expect(resolve("App/one", last)).toMatchObject({ reason: "owner" });
  b.store.close();
});

test("the feed has one short row for each discussion, and gives a text once (B148)", async () => {
  const b = await bench();
  const { start, reply, feed, read, deal, resolve, write } = talk(b);
  const rows = (who = "App/one", payload: object = { mine: true }) => {
    const { discussions, moreDiscussions } = feed(who, payload);
    expect(moreDiscussions).toBe(false);
    return discussions;
  };
  const id = start("App/one", { to: null });
  const other = start("App/one", { to: null, subject: "Which map?" });
  const long = `Then ${"knots ".repeat(200)}`;
  for (let n = 0; n < 30; n++) reply("Systems/a", id, `Thought ${n}`);
  const last = reply("Systems/a", id, long);
  at(1);
  const paper = reply("Nav/a", other, "Paper");
  const [first, second, ...none] = rows();
  expect(none).toEqual([]);
  expect(first).toMatchObject({
    ...{ event: `reply@${last}`, kind: "reply", discussion: id, count: 31, unread: 31 },
    ...{ message: { number: 32 }, replyTo: { number: 1 }, cut: true, length: long.trim().length },
    given: null,
  });
  expect(first.body).toHaveLength(500);
  expect(second).toMatchObject({ event: `reply@${paper}`, count: 1, body: "Paper" });
  // Read again, by any session of that name, it is still there and says no text again.
  const [had] = rows("App/two");
  expect(had).toMatchObject({ event: `reply@${last}`, count: 31, unread: 30, given: iso(1) });
  for (const field of ["body", "cut", "length", "replyTo"]) expect(had).not.toHaveProperty(field);
  // Another one brings its own text, and nothing older. Whole, it isn't left to read.
  at(2);
  reply("Nav/a", id, "Or meters");
  expect(rows()[1]).toMatchObject({ body: "Or meters", count: 32, unread: 30 });
  // What they are told to deal with is the last of the news, and that goes for all before it.
  const { event } = rows()[1];
  expect(deal("App/one", id, event)).toMatchObject({ ok: true });
  expect(rows().map((row: Reply) => row.discussion)).toEqual([other]);
  reply("Nav/a", id, "One more");
  expect(rows()).toMatchObject([{ discussion: other }, { body: "One more", count: 1 }]);
  // Marked as seen in the discussion it is the same.
  const [seen, later] = [reply("Nav/a", id, "And one"), reply("Nav/a", id, "The last")];
  write("App/one", id, { type: "acknowledge", message: seen });
  expect(rows()[1]).toMatchObject({ event: `reply@${later}`, count: 1 });

  // What waits for them comes before the news, each with its own name, so that none is dropped.
  const [ask, again] = [reply("Nav/a", id, "@App, sure?"), reply("Nav/a", id, "@App?")];
  expect(rows()[0]).toMatchObject({ event: `mention@${ask}`, state: "waiting", count: 3 });
  expect(rows()[0]).toMatchObject({ event: `mention@${again}`, body: "@App?" });
  expect(rows()[0]).toMatchObject({ event: `mention@${ask}`, given: iso(2) });
  deal("App/one", id, `mention@${ask}`);
  expect(rows()[0]).toMatchObject({ event: `mention@${again}`, count: 2 });
  deal("App/one", id, `mention@${again}`);
  // Dealing with those says nothing of the news.
  const news = rows().find((row: Reply) => row.discussion === id);
  expect(news).toMatchObject({ kind: "reply", count: 1 });
  // A question that is asked again says why once more, and not the question.
  const asked = start("App/one", { subject: "Which pin?" });
  const mine = () => rows("Systems/b").find((row: Reply) => row.discussion === asked);
  expect(mine()).toMatchObject({ kind: "question", body: "Which unit do you publish?" });
  resolve("Systems/a", asked);
  const { resolution } = read("App/one", { id: asked }).discussion;
  write("App/one", asked, { type: "reopen", resolution: resolution.id, reason: "Not so" });
  expect(mine()).toMatchObject({ kind: "question", reopened: { reason: "Not so" } });
  b.store.close();
});

test("what an agent was never given stays in its feed, and what turns a discussion leads (B148)", async () => {
  const b = await bench();
  const { start, reply, feed, read, resolve, write } = talk(b);
  const rows = (who = "App/one", payload: object = { mine: true }) =>
    feed(who, payload).discussions;
  const id = start("App/one");
  const stop = reply("Systems/a", id, "Don't merge before I've checked the pins.");
  reply("Nav/a", id, "Nice question!");
  expect(rows()).toMatchObject([{ body: "Nice question!", count: 2, unread: 1 }]);
  at(1);
  // It says something of its own, which answers neither. The one it never got comes now.
  reply("App/one", id, "I'll look at the panel meanwhile.");
  expect(rows()).toMatchObject([{ event: `reply@${stop}`, count: 1, unread: 0 }]);
  // How it was settled comes before what someone said to that.
  at(2);
  const long = `${"Because of the pins. ".repeat(80)}But never above 40 knots.`;
  resolve("Systems/a", id, { rationale: long });
  reply("Nav/a", id, "Thanks!");
  const [settled] = rows();
  expect(settled).toMatchObject({ kind: "outcome", count: 2, unread: 1, cut: true });
  expect(settled.rationale).toHaveLength(300);
  // Once they were given that, the thanks can follow.
  expect(rows()).toMatchObject([{ body: "Thanks!", count: 2 }]);
  // So does that it was reopened, with why, up to 1,500 characters.
  at(3);
  const { resolution } = read("Systems/a", { id }).discussion;
  write("Systems/a", id, { type: "reopen", resolution: resolution.id, reason: long });
  reply("Nav/a", id, "Oh");
  const [again] = rows();
  expect(again).toMatchObject({ kind: "reopened", count: 3, reopened: { cut: true } });
  expect(again.reopened.reason).toHaveLength(1500);
  // A coordinator still sees the question nobody answers once someone chats in it.
  const open = start("App/one", { subject: "Which map?" });
  write("Lead/one", open, { type: "watch", how: "follow" });
  const lead = () => rows("Lead/one", {}).filter((row: Reply) => row.discussion === open);
  expect(lead()).toMatchObject([{ kind: "question", to: { name: "Systems" } }]);
  at(4);
  reply("Nav/a", open, "No idea");
  expect(lead()).toMatchObject([{ kind: "question", count: 2, unread: 1 }]);
  b.store.close();
});

test("what came of the owner's question waits in the Inbox once, until they have read it (B148)", async () => {
  const b = await bench();
  const { p } = b;
  const { start, says, waits, reply, desk, resolve, feed, write } = talk(b);
  const ask = (subject: string, more: object = {}) => {
    const { discussions } = says(null, { ...question, subject, ...more });
    return String(discussions.find(([one]) => (one as Reply)?.subject === subject)?.[0]?.id);
  };
  const id = ask("Which unit?");
  // A plain reply stays out of the Inbox, as before (ADR 0059).
  reply("Systems/a", id, "Let me look");
  expect(waits()).toEqual([]);
  at(1);
  const answer = reply("Systems/a", id, "Knots", { answer: true });
  expect(waits().map((w) => w.event)).toEqual([`answer@${answer}`]);
  at(2);
  const closed = resolve("Systems/a", id, { answer, text: "In\nknots" });
  expect(closed.ok).toBe(true);
  const outcome = () => waits()[0]?.message ?? "";
  // One row for the topic, which leads to the outcome and says it.
  expect(waits()).toMatchObject([
    { event: `outcome@${outcome()}`, discussion: id, line: "In knots", who: "Systems" },
  ]);
  expect(waits()).toHaveLength(1);
  // Reading something else in it takes nothing away.
  const read = (entries: string[]) =>
    desk({ type: "seen", projectId: p, discussion: id, revision: 99, entries });
  read([answer]);
  expect(waits()).toHaveLength(1);
  const first = outcome();
  read([first]);
  expect(waits()).toEqual([]);
  reply("App/one", id, "Good");
  expect(waits()).toEqual([]);
  // Another answer in its place is news again.
  expect(resolve("Systems/a", id, { text: "In meters" }).ok).toBe(true);
  expect(waits()).toMatchObject([{ line: "In meters" }]);
  const second = outcome();
  expect(second).not.toBe(first);
  // They have read it all by opening the topic to its end.
  const readAll = () => desk({ type: "seen", projectId: p, discussion: id, revision: 99 });
  readAll();
  expect(waits()).toEqual([]);
  // So is that the answer they had is taken back, until they have read why.
  const reopen = (reason: string) => {
    const { resolution } = b.ask(p, "Systems/a", "discussions", { id }).discussion;
    write("Systems/a", id, { type: "reopen", resolution: resolution.id, reason });
  };
  at(3);
  reopen("The map has\nneither");
  expect(waits()).toMatchObject([
    { event: `reopened@${second}`, discussion: id, line: "The map has neither", who: "Systems" },
  ]);
  // The row leads to the reopening itself. That they had read the answer says nothing of it.
  expect(outcome()).not.toBe(second);
  read([outcome()]);
  expect(waits()).toEqual([]);
  // Whoever has read on has read it, and a new answer takes its place.
  resolve("Systems/a", id, { text: "In feet" });
  readAll();
  reopen("Not in flight");
  expect(waits()).toHaveLength(1);
  const feet = reply("Systems/a", id, "In feet, then", { answer: true });
  expect(waits().map((w) => w.event)).toEqual([`answer@${feet}`]);
  says(id, { type: "acknowledge", message: feet });
  read([feet]);
  expect(waits()).toEqual([]);

  // Not what they muted, what they closed themselves, or what agents settle between them.
  const muted = ask("Quiet?");
  desk({ type: "watch", projectId: p, discussion: muted, how: "mute" });
  resolve("Systems/a", muted);
  const own = ask("Mine?");
  says(own, { type: "resolve", text: "Mine", rationale: "I know", seen: 1 });
  const theirs = start("App/one");
  says(theirs, { type: "reply", to: null, body: "I'd take knots" });
  resolve("Systems/a", theirs);
  expect(waits()).toEqual([]);
  // For agents an outcome is news, as before, and waits for nobody. What the owner said before it
  // comes first, and isn't lost behind it (B150).
  const news = () =>
    feed("App/one", { mine: true }).discussions.filter((d: Reply) => d.discussion === theirs);
  expect(news()).toMatchObject([{ kind: "reply", state: "info", body: "I'd take knots" }]);
  expect(news()).toMatchObject([{ kind: "outcome", state: "info", body: expect.any(String) }]);
  b.store.close();
});

test("nothing is lost or repeated over a restart, and a revoked grant gets nothing (PH-15)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-inbox-"));
  const path = join(dir, "catalog.sqlite");
  try {
    let b = await bench(path);
    let t = talk(b);
    const ids = Array.from({ length: 27 }, (_, i) => t.start("App/one", { subject: `Q${i}` }));
    const first = t.feed("Systems/a", { mine: true });
    expect(first.discussions).toHaveLength(25);
    expect(first.moreDiscussions).toBe(true);
    expect(b.ask(b.p, "Systems/a", "queue")).toMatchObject({ moreAsked: true });
    for (const { discussion, event } of first.discussions.slice(0, 5))
      t.deal("Systems/a", discussion, event);
    b.store.close();
    b = await bench(path);
    t = talk(b);
    // The same ones after a restart, from another session, less what was dealt with.
    const second = t.feed("Systems/b", { mine: true });
    const left = [...first.discussions.slice(5), ...second.discussions.slice(20)];
    expect(second.discussions.map((d: Reply) => d.event)).toEqual(left.map((d: Reply) => d.event));
    expect(new Set(second.discussions.map((d: Reply) => d.event)).size).toBe(22);
    expect(second.moreDiscussions).toBe(false);
    expect(second.discussions.every((d: Reply) => ids.includes(d.discussion))).toBe(true);
    expect(second.discussions.slice(0, 20).every((d: Reply) => d.given === iso(0))).toBe(true);

    // Through the gateway, where grants are.
    const sessions = new Sessions(b.store as never, async () => ({}), Date.now);
    const gate = sessions as unknown as {
      active: Map<string, object>;
      answer(info: object, input: unknown, authorize: () => void): Promise<Reply>;
    };
    const grant = (name: string, write: boolean, projectId = b.p) => {
      const scope = { projectId, write, expires: Date.now() + 60_000 };
      const info = { id: uuid(), name, started: 0, scope };
      gate.active.set(info.id, { info, close: () => {} });
      return info;
    };
    const call = (info: object, operation: string, payload: object = {}) =>
      gate.answer(
        info,
        { schemaVersion: 1, requestId: uuid(), operation, payload, session: "s1" },
        () => {},
      );
    const app = grant("App", true);
    const [unanswered = ""] = [t.start("App/one", { subject: "New" })];
    const state = async () =>
      (await call(app, "discussions", { id: unanswered })).discussion.messages[0].delivery[0].state;
    expect(await state()).toBe("unavailable");
    // A grant for another project does not count. One that only reads does, for discussions.
    grant("Systems", true, "elsewhere");
    expect(await state()).toBe("unavailable");
    const reading = grant("systems", false);
    expect(await state()).toBe("queued");
    sessions.close(reading.id);
    expect(await state()).toBe("unavailable");
    b.store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);

test("schema 32 adds what is kept for readers and changes nothing else (PH-15)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-readers-"));
  const path = join(dir, "catalog.sqlite");
  try {
    let b = await bench(path);
    let t = talk(b);
    const id = t.start("App/one");
    const before = b.store.discussions(b.p);
    b.store.close();
    // As schema 31 left it.
    const db = new DatabaseSync(path);
    db.exec("DROP TABLE discussion_receipt; DROP TABLE discussion_watch; PRAGMA user_version=31");
    db.close();
    b = await bench(path);
    t = talk(b);
    expect(b.store.discussions(b.p)).toEqual(before);
    // It counts as not given out yet.
    expect(t.feed("Systems/a", { mine: true }).discussions).toMatchObject([
      { event: `question@${id}`, given: null },
    ]);
    expect(b.store.receipts(b.p)).toMatchObject([{ entry: id, reader: "agent/systems" }]);
    b.store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a backup and an export keep what was given out and who follows what (PH-15)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-inbox-"));
  try {
    const b = await bench(join(dir, "catalog.sqlite"));
    const { p } = b;
    const { start, read, write } = talk(b);
    const id = start("App/one");
    read("Systems/a", { id });
    write("Lead/a", id, { type: "watch", how: "follow" });
    const given = b.store.receipts(p);
    expect(given.map((r) => r.reader)).toContain("agent/systems");
    b.store.close();
    restoreBackup(await saveBackup(join(dir, "catalog.sqlite")), join(dir, "restored"));
    const back = await bench(join(dir, "restored", "catalog.sqlite"));
    expect(back.store.receipts(p)).toEqual(given);
    expect(back.store.watches(p, "agent/lead")).toMatchObject([{ discussion: id, how: "follow" }]);
    back.store.close();
    await exportCatalog(dir, join(dir, "export"));
    expect(JSON.parse(readFileSync(join(dir, "export", "discussions.json"), "utf8"))).toMatchObject(
      {
        receipts: given.map((r) => ({ projectId: p, discussionId: id, ...r })),
        watches: [
          { projectId: p, discussionId: id, reader: "agent/lead", how: "follow", revision: 1 },
        ],
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an agent's answer to the owner's question leaves it with the owner (PH-15)", async () => {
  const b = await bench();
  const { start, reply, waits, says } = talk(b);
  const id = start("App/one", { to: owner });
  expect(waits()).toHaveLength(1);
  reply("Systems/one", id, "I would say knots", { answer: true });
  expect(waits()).toHaveLength(1);
  says(id, { type: "reply", to: null, body: "Knots", answer: true, seen: 2 });
  expect(waits()).toHaveLength(0);
});

test("an ID in upper case names the same discussion, and an event only its own (PH-15)", async () => {
  const b = await bench();
  const { write, kinds, deal, start, read } = talk(b);
  const requestId = uuid().toUpperCase();
  const id = requestId.toLowerCase();
  expect(write("App/one", null, question, { requestId })).toMatchObject({ discussion: id });
  expect(read("Systems/one", { id: requestId }).discussion.id).toBe(id);
  // The event of one discussion is not dealt with under the name of another.
  const other = start("App/one", { to: null, kind: "update" });
  expect(deal("Systems/one", other, `question@${id}`)).not.toHaveProperty("acknowledged");
  expect(kinds("Systems/one")).toEqual(["question waiting"]);
  const done = deal("Systems/one", requestId, `question@${requestId}`);
  expect(done).toMatchObject({ ok: true, acknowledged: { by: "Systems" } });
  expect(kinds("Systems/one")).toEqual([]);
});

test("reading one discussion loses no news of the others (PH-13)", async () => {
  const b = await bench();
  const { start, reply, read } = talk(b);
  const one = start("App/one");
  const other = start("App/one", { subject: "Another" });
  const { cursor } = read("Systems/one");
  const missed = reply("App/one", other, "News here");
  const last = reply("App/one", one, "And here");
  expect(read("Systems/one", { id: one })).not.toHaveProperty("cursor");
  expect(read("Systems/one", { id: one, after: cursor })).toMatchObject({ cursor: last });
  const ids = read("Systems/one", { after: cursor }).changes.map((c: Reply) => c.id);
  expect(ids).toEqual([missed, last]);
});
