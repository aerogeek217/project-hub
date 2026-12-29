import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { Sessions } from "../apps/desktop/agents";
import { reads } from "../packages/contracts/clients";
import { discussionDesk } from "../packages/core/discussionDesk";
import { at, bench, iso, type Reply, setClock, uuid } from "./timed";

/* Agents read and write a project's discussions with their own tools (PH-13). */
setClock();
type Bench = Awaited<ReturnType<typeof bench>>;
const question = {
  type: "start",
  kind: "question",
  subject: "Who owns airspeed?",
  body: "Which unit do you publish?",
  to: { kind: "Agent", name: "Systems" },
  audience: "project",
};
function talk({ ask, p, store }: Bench) {
  const read = (who: string, payload: object = {}, more: Reply = {}) =>
    ask(p, who, "discussions", payload, more);
  const write = (who: string, discussion: string | null, action: object, more: Reply = {}) =>
    ask(p, who, "discuss", { ...(discussion ? { discussion } : {}), action }, more);
  const start = (who: string, more: object = {}) =>
    write(who, null, { ...question, ...more }).discussion as string;
  const reply = (who: string, discussion: string, body: string, more: object = {}) =>
    write(who, discussion, { type: "reply", to: null, body, ...more });
  const desk = discussionDesk(store as never);
  const owner = (discussion: string | null, action: object) =>
    desk({ type: "write", command: { requestId: uuid(), projectId: p, discussion, action } });
  const bodies = (reply: Reply) => reply.discussion.messages.map((m: Reply) => m.body);
  return { read, write, start, reply, desk, owner, bodies };
}

test("two agents settle a question without a claim, and the owner sees the same (PH-13)", async () => {
  const b = await bench();
  const { p, get, issue } = b;
  const { read, write, start, reply, desk, bodies } = talk(b);
  const work = issue("Importer");
  const before = get(p);
  const id = start("App/one");
  // The other agent finds it by who it is for.
  const waiting = read("Systems/night", { waiting: true });
  expect(waiting).toMatchObject({
    ok: true,
    discussions: [
      {
        id,
        kind: "question",
        subject: "Who owns airspeed?",
        state: "open",
        answered: false,
        to: { kind: "Agent", name: "Systems" },
        by: { kind: "Agent", name: "App", session: "one", participant: 1 },
        at: iso(0),
        messages: 1,
      },
    ],
    next: null,
  });
  expect(waiting.discussions[0].by).not.toHaveProperty("you");
  at(2);
  const answer = reply("Systems/night", id, "Knots, true.", { answer: true });
  expect(answer).toMatchObject({
    ok: true,
    discussion: id,
    message: { number: 2, link: `hub:discussion/${id}/${answer.message.id}` },
    state: "open",
    answered: true,
  });
  // Someone else may have written too, so a write gives no place to read on from
  // and no revision to resolve at.
  for (const field of ["cursor", "revision"]) expect(answer).not.toHaveProperty(field);
  // It has an answer, so it waits on nobody who was asked.
  expect(read("Systems/night", { waiting: true }).discussions).toEqual([]);
  const asked = read("App/one", { id });
  expect(asked.discussion).toMatchObject({
    revision: 2,
    messages: [
      { number: 1, body: "Which unit do you publish?", by: { name: "App", you: true } },
      {
        id: answer.message.id,
        number: 2,
        to: 1,
        answer: true,
        body: "Knots, true.",
        by: { name: "Systems", session: "night", participant: 2 },
        at: iso(2),
      },
    ],
    nextFrom: null,
  });
  const settled = write("App/two", id, {
    type: "resolve",
    text: "Knots",
    rationale: "Systems publishes it",
    answer: answer.message.id,
    seen: asked.discussion.revision,
  });
  expect(settled).toMatchObject({ ok: true, state: "resolved" });
  expect(settled).not.toHaveProperty("message");
  expect(write("Systems/night", id, { type: "link", item: "DE-1" })).toMatchObject({ ok: true });
  start("App/one", { subject: "About nothing filed" });
  expect(read("Systems/night", { item: "DE-1" }).discussions).toMatchObject([
    {
      id,
      items: [{ id: work, key: "DE-1" }],
      resolution: { text: "Knots", by: { name: "App", session: "two", participant: 3 } },
    },
  ]);
  // The desktop reads the same entries.
  const shown = desk({ type: "read", projectId: p });
  if (!shown.ok) throw Error("unreadable");
  expect(shown.discussions).toHaveLength(2);
  expect(shown.discussions.find(([first]) => first?.id === id)).toMatchObject([
    { type: "start", by: { kind: "Agent", name: "App", session: "one" } },
    { type: "reply", id: answer.message.id, body: "Knots, true." },
    { type: "resolve", text: "Knots" },
    { type: "link", item: work },
  ]);
  expect(bodies(read("App/one", { id }))).toEqual(["Which unit do you publish?", "Knots, true."]);
  // No claim, stage, request or revision of the project moved.
  expect(get(p)).toEqual(before);
  b.store.close();
});

test("agents of one name stay apart, and no grant is shown (PH-13)", async () => {
  const b = await bench();
  const { read, start, reply, write } = talk(b);
  const id = start("App/one", { to: { kind: "Agent", name: "Builder" } });
  reply("Builder/a", id, "First");
  reply("Builder/b", id, "Second");
  // Another grant that the owner gave the same name, with a session of the same name.
  b.ask(
    b.p,
    "Builder/a",
    "discuss",
    { discussion: id, action: { type: "reply", to: null, body: "Third" } },
    { client: "g-other/a" },
  );
  b.ask(
    b.p,
    "Builder/a",
    "discuss",
    { discussion: id, action: { type: "reply", to: null, body: "Fourth" } },
    { client: "g-other" },
  );
  reply("Builder/a", id, "Fifth");
  const by = (who: string, more: Reply = {}) =>
    read(who, { id }, more).discussion.messages.map(({ by }: Reply) => [
      by.name,
      by.session,
      by.participant,
      !!by.you,
    ]);
  expect(by("Builder/a")).toEqual([
    ["App", "one", 1, false],
    ["Builder", "a", 2, true],
    ["Builder", "b", 3, true],
    ["Builder", "a", 4, false],
    ["Builder", null, 5, false],
    ["Builder", "a", 2, true],
  ]);
  expect(by("Builder/a", { client: "g-other/z" }).map((row: unknown[]) => row[3])).toEqual([
    false,
    false,
    false,
    true,
    true,
    false,
  ]);
  expect(JSON.stringify(read("Builder/a", { id }))).not.toContain("g-");
  // A name in the message changes nothing: the connection says who wrote it.
  expect(
    write("Builder/a", id, { type: "reply", to: null, body: "x", by: { kind: "Owner" } }),
  ).toMatchObject({ reason: "invalid" });
  b.store.close();
});

test("a cursor gives every entry once, across reconnects and at one instant (PH-13)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-talk-"));
  const path = join(dir, "catalog.sqlite");
  try {
    let b = await bench(path);
    let t = talk(b);
    // Before anything was written there is a place to read on from.
    const empty = t.read("App/one");
    expect(empty).toMatchObject({ discussions: [], cursor: "start" });
    const ids = Array.from({ length: 30 }, (_, i) => t.start("App/one", { subject: `Q${i}` }));
    const first = t.read("Systems/x");
    expect(first.discussions).toHaveLength(25);
    expect(first.next).toBe(25);
    // Between two pages a discussion of the second page moves to the front.
    const moved = t.read("Systems/x", { offset: 25 }).discussions.at(-1).id;
    at(1);
    t.reply("App/one", moved, "Still there?");
    const second = t.read("Systems/x", { offset: 25 });
    const listed = [...first.discussions, ...second.discussions].map((d: Reply) => d.id);
    const news = t.read("Systems/x", { after: first.cursor });
    expect(news).toMatchObject({
      changes: [{ discussion: moved, type: "reply", number: 2, body: "Still there?" }],
      more: false,
    });
    expect(new Set([...listed, moved])).toEqual(new Set(ids));
    // The clock goes back, and forty entries share one instant.
    at(-60);
    for (let i = 0; i < 40; i++) t.reply(`App/${i % 3}`, String(ids[i % 4]), `N${i}`);
    b.store.close();
    b = await bench(path);
    t = talk(b);
    const got: string[] = [];
    let after = news.cursor;
    for (let more = true; more; ) {
      const page = t.read("Systems/later", { after });
      expect(page.changes.length).toBeLessThanOrEqual(25);
      got.push(...page.changes.map((c: Reply) => c.body));
      ({ cursor: after, more } = page);
    }
    expect(got).toEqual(Array.from({ length: 40 }, (_, i) => `N${i}`));
    expect(t.read("Systems/later", { after })).toMatchObject({ changes: [], cursor: after });
    // From the start, and in one discussion.
    const whole = t.read("App/one", { after: "start" });
    expect(whole.more).toBe(true);
    expect(whole.changes[0]).toMatchObject({ type: "start", subject: "Q0", number: 1 });
    const own = t.read("App/one", { id: ids[1], after: "start" });
    // Ten of the forty and its first message, and one more when it is the one that moved.
    expect(own.changes).toHaveLength(moved === ids[1] ? 12 : 11);
    expect(own.changes.every((c: Reply) => c.discussion === ids[1])).toBe(true);
    // Its place is where that discussion ends, so what others got since is not passed over.
    expect(own.cursor).toBe(own.changes.at(-1).id);
    expect(t.read("App/one", { id: ids[1], after: own.cursor })).toMatchObject({
      changes: [],
      cursor: own.cursor,
    });
    const others = t.read("App/one", { after: own.cursor }).changes;
    expect(others.length).toBeGreaterThan(0);
    expect(others.every((c: Reply) => c.discussion !== ids[1])).toBe(true);
    // Reading one whole says nothing of the rest, so it gives no place to go on from.
    expect(t.read("App/one", { id: ids[1] })).not.toHaveProperty("cursor");
    // A place this catalog does not know, as after a restore.
    expect(t.read("App/one", { after: uuid() })).toMatchObject({
      reason: "conflict",
      cause: "rewound",
      why: expect.stringContaining("Read again from the start"),
    });
    b.store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);

test("concurrent replies both stand, a retry adds nothing, and stale verdicts are refused (PH-13)", async () => {
  const b = await bench();
  const { read, write, start, reply, owner, bodies } = talk(b);
  const id = start("App/one");
  const seen = read("App/one", { id }).discussion.revision;
  const requestId = uuid();
  const say = (who: string, body: string, more: Reply) =>
    write(who, id, { type: "reply", to: null, body, answer: true }, more);
  const sent = say("Systems/a", "Knots", { requestId });
  expect(reply("Systems/b", id, "Metres")).toMatchObject({ ok: true, message: { number: 3 } });
  // The reply was lost on the way: the same request gives the same message, also
  // from the session that took over.
  const { requestId: _, ...plain } = sent;
  const again = say("Systems/c", "Knots", { requestId });
  expect(again).toMatchObject({ message: plain.message, discussion: id });
  expect(bodies(read("App/one", { id }))).toEqual([question.body, "Knots", "Metres"]);
  expect(say("Systems/a", "Feet", { requestId })).toMatchObject({
    reason: "conflict",
    cause: "replayed",
  });
  // The asker had read neither answer.
  const resolve = (seen: number, more: object = {}) => ({
    type: "resolve",
    text: "Knots",
    rationale: "Agreed",
    seen,
    ...more,
  });
  const stale = write("App/one", id, resolve(seen));
  expect(stale).toMatchObject({
    reason: "changed",
    why: expect.stringContaining("Someone has written since"),
  });
  expect(stale).not.toHaveProperty("revision");
  expect(write("Other/x", id, resolve(3))).toMatchObject({ reason: "party" });
  const done = write("App/one", id, resolve(3));
  expect(done).toMatchObject({ ok: true, state: "resolved" });
  expect(write("App/one", id, resolve(4))).toMatchObject({ reason: "resolved" });
  const { resolutions } = read("App/one", { id }).discussion;
  expect(resolutions).toMatchObject([{ text: "Knots", rationale: "Agreed", ended: null }]);
  expect(
    write("App/one", id, { type: "reopen", resolution: resolutions[0].id, reason: "Not so" }),
  ).toMatchObject({ ok: true, state: "open", answered: false });
  // What the owner was asked is the owner's to settle.
  const theirs = start("App/one", { to: { kind: "Owner" }, kind: "decision" });
  expect(write("App/one", theirs, resolve(1))).toMatchObject({ reason: "owner" });
  expect(owner(theirs, resolve(1)).ok).toBe(true);
  expect(read("App/one", { id: theirs }).discussion).toMatchObject({
    state: "resolved",
    resolution: { by: { kind: "Owner", name: "Owner" } },
  });
  // Reading and seen marks settle nothing.
  const message = read("App/one", { id }).discussion.messages[1].id;
  expect(write("App/one", id, { type: "acknowledge", message })).toMatchObject({ state: "open" });
  expect(read("Other/x", { id }).discussion.messages[1].acknowledged).toMatchObject([
    { name: "App", session: "one" },
  ]);
  expect(write("App/one", uuid(), resolve(1))).toMatchObject({ reason: "unavailable" });
  expect(write("App/one", null, resolve(1))).toMatchObject({ reason: "invalid" });
  expect(write("App/one", id, question)).toMatchObject({ reason: "invalid" });
  // An item is filed with `issue`, so it goes to triage.
  expect(write("App/one", id, { type: "followUp" })).toMatchObject({ reason: "invalid" });
  b.store.close();
});

test("a session that takes over finds what is open for its name or the project (PH-13)", async () => {
  const b = await bench();
  const { read, write, start, reply, owner } = talk(b);
  const forMe = start("App/one", {
    subject: "For Systems",
    to: { kind: "Agent", name: "SYSTEMS" },
  });
  const forAll = start("App/one", { subject: "For anyone", to: null, kind: "decision" });
  const forOwner = start("App/one", { subject: "For the owner", to: { kind: "Owner" } });
  const forOther = start("App/one", {
    subject: "For flight",
    to: { kind: "Agent", name: "Flight" },
  });
  start("App/one", { subject: "News", kind: "update", to: null });
  // A person of that name is not the agent.
  start("App/one", { subject: "For a person", to: { kind: "Human", name: "Systems" } });
  const answered = start("App/one", { subject: "Old", to: null });
  reply("Systems/gone", answered, "Yes", { answer: true });
  const mine = start("Systems/gone", { subject: "Asked by Systems", to: null });
  const ids = (reply: Reply) => reply.discussions.map((d: Reply) => d.id).sort();
  const waiting = { waiting: true };
  expect(ids(read("Systems/new", waiting))).toEqual([forMe, forAll].sort());
  expect(ids(read("Flight/x", waiting))).toEqual([forAll, forOther, mine].sort());
  // A reply that is not an answer leaves it waiting.
  reply("Systems/new", forMe, "Looking");
  expect(ids(read("Systems/new", waiting))).toContain(forMe);
  // By recipient, subject, kind and state.
  expect(ids(read("App/one", { to: "flight" }))).toEqual([forOther]);
  expect(ids(read("App/one", { to: "owner" }))).toEqual([forOwner]);
  expect(ids(read("App/one", { text: "looking SYSTEMS" }))).toEqual([forMe]);
  expect(read("App/one", { text: "looking" }).discussions[0]).toMatchObject({
    match: { number: 2 },
  });
  expect(ids(read("App/one", { kind: "decision" }))).toEqual([forAll]);
  expect(owner(forAll, { type: "resolve", text: "a", rationale: "b", seen: 1 }).ok).toBe(true);
  expect(ids(read("App/one", { show: "resolved" }))).toEqual([forAll]);
  expect(ids(read("App/one", { show: "open", text: "for" }))).not.toContain(forAll);
  const { link } = write("App/one", forOther, { type: "reply", to: null, body: "Here" }).message;
  expect(read("App/one", { id: link }).discussion).toMatchObject({
    id: forOther,
    messages: [{ number: 2, body: "Here" }],
  });
  expect(read("App/one", { id: uuid() })).toMatchObject({ reason: "unavailable" });
  expect(read("App/one", { id: forOther, from: 3 })).toMatchObject({ reason: "unavailable" });
  const nowhere = `hub:discussion/${forOther}/${uuid()}`;
  expect(read("App/one", { id: nowhere })).toMatchObject({ reason: "unavailable" });
  b.store.close();
});

test("a long discussion is read in pages, whole (PH-13)", async () => {
  const b = await bench();
  const { read, start, reply, write } = talk(b);
  const long = "x".repeat(7999);
  const id = start("App/one", { body: long });
  for (let n = 2; n <= 45; n++) reply("Systems/a", id, n < 6 ? long : `M${n}`);
  const seen: number[] = [];
  let from: number | null = 1;
  let pages = 0;
  while (from) {
    const page: Reply = read("App/one", { id, from });
    expect(JSON.stringify(page).length).toBeLessThan(45_000);
    for (const m of page.discussion.messages) {
      seen.push(m.number);
      // Only the first of a page is whole, when one is as long as this.
      if (m.number < 6 && m === page.discussion.messages[0]) expect(m.body).toBe(long);
      else if (m.number < 6) {
        expect(m).toMatchObject({ cut: true, length: 7999 });
        expect(m.body).toHaveLength(3000);
        const whole = read("App/one", { id: m.link }).discussion.messages[0];
        expect(whole).toMatchObject({ number: m.number, body: long });
      }
    }
    from = page.discussion.nextFrom;
    pages++;
  }
  expect(seen).toEqual(Array.from({ length: 45 }, (_, i) => i + 1));
  expect(pages).toBeGreaterThan(2);
  // In lists and changes a long text is cut, and says so.
  const [row] = read("App/one", { after: "start" }).changes;
  expect(row).toMatchObject({ number: 1, cut: true, length: 7999 });
  expect(row.link).toBe(`hub:discussion/${id}/${id}`);
  expect(row.body.length).toBeLessThanOrEqual(1500);
  // The outcome that stands is whole. Earlier ones are few and short.
  let replaces: string | undefined;
  for (let n = 0; n < 7; n++) {
    const { revision, resolution } = read("App/one", { id }).discussion;
    replaces = resolution?.id;
    write("App/one", id, {
      type: "resolve",
      text: `${n}${long.slice(0, 3000)}`,
      rationale: "Why",
      seen: revision,
      ...(replaces ? { replaces } : {}),
    });
  }
  const { discussion } = read("App/one", { id });
  expect(discussion.resolution.text).toBe(`6${long.slice(0, 3000)}`);
  expect(discussion.resolutions.map((r: Reply) => r.text[0])).toEqual(["2", "3", "4", "5", "6"]);
  expect(discussion.earlierResolutions).toBe(2);
  expect(discussion.resolutions[0]).toMatchObject({ cut: true, ended: { how: "replaced" } });
  expect(discussion.resolutions[0].text).toHaveLength(1500);
  b.store.close();
});

test("a discussion that is opened gives its first and last messages, and says what it leaves out (B148)", async () => {
  const b = await bench();
  const { read, start, reply, write, owner } = talk(b);
  const id = start("App/one");
  const numbers = (page: Reply) => page.discussion.messages.map((m: Reply) => m.number);
  const upTo = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => from + i);
  for (let n = 2; n <= 13; n++) reply("Systems/a", id, `M${n}`);
  // It says nothing of what is left out when nothing is, and leaves out more than one or two.
  const all = read("App/one", { id });
  expect(numbers(all)).toEqual(upTo(1, 13));
  expect(all.discussion).toMatchObject({ count: 13, nextFrom: null });
  expect(all.discussion).not.toHaveProperty("earlier");
  for (let n = 14; n <= 45; n++) reply(n % 2 ? "Systems/a" : "App/one", id, `M${n}`);
  const page = read("App/one", { id });
  expect(numbers(page)).toEqual([1, ...upTo(36, 45)]);
  expect(page.discussion).toMatchObject({
    count: 45,
    nextFrom: null,
    earlier: {
      ...{ count: 34, from: 16 },
      // App had the first 13, and wrote every other one after them.
      unread: 11,
      says: "Messages 2 to 35 aren't in this reply. To read back, pass from: 16.",
    },
  });
  // What is left out is said before the messages, and so is the outcome.
  const order = Object.keys(page.discussion);
  expect(order.indexOf("earlier")).toBeLessThan(order.indexOf("messages"));
  expect(order.indexOf("resolution")).toBeLessThan(order.indexOf("messages"));
  // Back from there to the start, which leaves no message out.
  const seen = new Set(numbers(page));
  let from = page.discussion.earlier.from;
  const pages: number[][] = [];
  while (from) {
    const back = read("App/one", { id, from });
    pages.push(numbers(back));
    for (const n of numbers(back)) seen.add(n);
    from = back.discussion.earlier?.from;
  }
  expect(pages).toEqual([upTo(16, 35), upTo(1, 20)]);
  expect([...(seen as Set<number>)].sort((a, b) => a - b)).toEqual(upTo(1, 45));
  // And forward from the start, as before.
  const first = read("App/one", { id, from: 1 }).discussion;
  expect(first.nextFrom).toBe(21);
  expect(first).not.toHaveProperty("earlier");
  // One from a link stands first, with what is around it to go to.
  const link = page.discussion.messages[3].link;
  expect(read("App/one", { id: link }).discussion).toMatchObject({
    messages: [{ number: 38 }, ...upTo(39, 45).map((number) => ({ number }))],
    earlier: { count: 37, from: 18 },
  });
  // What another agent wrote at length is cut, and what the owner wrote never is.
  const long = "y".repeat(7999);
  reply("Systems/a", id, long);
  owner(id, { type: "reply", to: null, body: long });
  const [theirs, mine] = read("App/one", { id }).discussion.messages.slice(-2);
  expect(theirs).toMatchObject({ number: 46, cut: true, length: 7999 });
  expect(theirs.body).toHaveLength(3000);
  expect(mine).toMatchObject({ number: 47, body: long });
  expect(mine).not.toHaveProperty("cut");
  expect(read("App/one", { id: theirs.link }).discussion.messages[0].body).toBe(long);
  // As much text as one page holds, so there are fewer of them than ten.
  for (let n = 0; n < 9; n++) owner(id, { type: "reply", to: null, body: long });
  const heavy = read("App/one", { id });
  expect(numbers(heavy)).toEqual([1, 54, 55, 56]);
  expect(heavy.discussion.earlier).toMatchObject({ count: 52, from: 51 });

  // In a list an outcome is only begun. Its link gives it whole, also once it was replaced.
  const { revision } = heavy.discussion;
  const resolve = { type: "resolve", text: long.slice(0, 2000), rationale: "Known" };
  write("App/one", id, { ...resolve, seen: revision });
  const [row] = read("App/one").discussions;
  expect(row.resolution).toMatchObject({ cut: true, rationale: "Known" });
  expect(row.resolution.text).toHaveLength(300);
  const { discussion } = read("App/one", { id });
  expect(discussion.resolution.text).toHaveLength(2000);
  const next = { replaces: row.resolution.id, seen: discussion.revision };
  write("App/one", id, { ...resolve, ...next, text: "Short" });
  const [replaced] = read("App/one", { id }).discussion.resolutions;
  expect(replaced).toMatchObject({ id: row.resolution.id, cut: true });
  const again = read("App/one", { id: replaced.link }).discussion;
  expect(again.resolution).toMatchObject({ text: "Short" });
  expect(again.resolutions[0]).toMatchObject({ id: row.resolution.id, ended: { how: "replaced" } });
  expect(again.resolutions[0].text).toHaveLength(2000);
  expect(again.messages.at(-1).number).toBe(56);
  b.store.close();
});

test("reading and posting are separate rights, within one project (PH-13)", async () => {
  const b = await bench();
  const { p, store } = b;
  const { read, write, start } = talk(b);
  const id = start("App/one", { subject: "Secret plans" });
  const reader = { full: false, write: false };
  expect(read("List/x", {}, reader)).toMatchObject({ ok: true, discussions: [{ id }] });
  expect(read("List/x", { id }, reader)).toMatchObject({ ok: true });
  const said = { type: "reply", to: null, body: "Hello" };
  expect(write("List/x", id, said, reader)).toMatchObject({
    reason: "forbidden",
    why: "This grant can read but not write.",
  });
  expect(write("Work/x", id, said, { full: false })).toMatchObject({ ok: true });
  // Another project's agent finds nothing, by search, ID, link or cursor.
  const other = store.save({
    version: 2,
    requestId: uuid(),
    expectedRevision: 0,
    fields: { title: "Other", key: "OT" },
  }).id;
  const { cursor } = read("App/one");
  const there = (payload: object, operation = "discussions") =>
    b.ask(other, "Else/x", operation, payload);
  expect(there({ text: "secret" })).toMatchObject({ discussions: [], cursor: "start" });
  expect(there({ id })).toMatchObject({ reason: "unavailable" });
  expect(there({ after: cursor })).toMatchObject({ cause: "rewound" });
  expect(there({ discussion: id, action: said }, "discuss")).toMatchObject({
    reason: "unavailable",
  });
  expect(read("App/one", { item: "OT-1" })).toMatchObject({ reason: "unavailable" });

  // Through the gateway: the grant says who writes, and a pause stops writes only.
  const sessions = new Sessions(store as never, async () => ({}), Date.now);
  expect(reads.has("discussions")).toBe(true);
  expect(reads.has("discuss")).toBe(false);
  const call = (info: object, operation: string, payload: object) =>
    (
      sessions as unknown as {
        answer(info: object, input: unknown, authorize: () => void): Promise<Reply>;
      }
    ).answer(
      info,
      { schemaVersion: 1, requestId: uuid(), operation, payload, session: "s1" },
      () => {},
    );
  const scope = { projectId: p, write: true, expires: Date.now() + 1000 };
  const info = { id: uuid(), name: "Gate", started: 0, scope };
  const before = sessions.status().changes;
  expect(await call(info, "discuss", { discussion: id, action: said })).toMatchObject({ ok: true });
  // The app reads again when an agent has written, and only where it did (B135).
  expect(sessions.status().changes).toBe(before + 1);
  expect(sessions.status().changedIn).toEqual({ [p]: before + 1 });
  expect(await call(info, "discussions", { projectId: other })).toMatchObject({
    reason: "forbidden",
  });
  sessions.pause(true);
  expect(await call(info, "discussions", {})).toMatchObject({ ok: true });
  expect(await call(info, "discuss", { discussion: id, action: said })).toMatchObject({
    reason: "paused",
  });
  expect(read("App/one", { id }).discussion.messages.at(-1).by).toMatchObject({
    name: "Gate",
    session: "s1",
  });
  // A text that hides something from its reader is refused, and says why.
  expect(write("App/one", id, { ...said, body: "a\u202Eb" })).toMatchObject({
    reason: "invalid",
    why: expect.any(String),
  });
  b.store.close();
});

test("schema 31 numbers the entries that are there in the order they were stored (PH-13)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-place-"));
  const path = join(dir, "catalog.sqlite");
  try {
    let b = await bench(path);
    let t = talk(b);
    const [one, two] = [t.start("App/one"), t.start("App/one")];
    const said = [one, two, one, two, one].map((id, i) => {
      // Each earlier than the last by the clock: only the order they were stored in counts.
      at(-i);
      return t.reply("Systems/a", id, `N${i}`).message.id;
    });
    b.store.close();
    // As schema 30 left it.
    const db = new DatabaseSync(path);
    db.exec(`PRAGMA foreign_keys=OFF;
      CREATE TABLE before(requestId TEXT PRIMARY KEY,discussionId TEXT NOT NULL,
        projectId TEXT NOT NULL REFERENCES project(id),revision INTEGER NOT NULL CHECK(revision>0),
        record TEXT NOT NULL,command TEXT NOT NULL,UNIQUE(discussionId,revision)) STRICT;
      INSERT INTO before SELECT requestId,discussionId,projectId,revision,record,command
        FROM discussion ORDER BY place;
      DROP TABLE discussion_receipt; DROP TABLE discussion_watch; DROP TABLE discussion;
      ALTER TABLE before RENAME TO discussion; PRAGMA user_version=30`);
    db.close();
    b = await bench(path);
    t = talk(b);
    const { changes } = t.read("App/one", { after: said[0] });
    expect(changes.map((c: Reply) => c.body)).toEqual(["N1", "N2", "N3", "N4"]);
    const { cursor } = t.read("App/one");
    expect(cursor).toBe(said.at(-1));
    t.reply("Systems/a", two, "New");
    expect(t.read("App/one", { after: cursor }).changes).toMatchObject([{ body: "New" }]);
    b.store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
