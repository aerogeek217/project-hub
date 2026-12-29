import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, expect, test, vi } from "vitest";
import { waiting } from "../apps/service/wait";
import { type NewsKind, newsKinds } from "../packages/contracts/news";
import { discussionDesk } from "../packages/core/discussionDesk";
import { cursorOf } from "../packages/core/discussionReading";
import { cursorAt } from "../packages/core/feed";
import { requests } from "../packages/core/requests";
import { waitingGuide } from "../packages/core/waiting";
import { waitReply } from "../packages/core/waitNews";
import { callOwner } from "../packages/platform/channel";
import { at, bench, iso, nine, type Reply, setClock, uuid } from "./timed";
import * as hub from "./waitBench";

/*
 * A second look at a wait that begins now and at old mentions cleared in one call (B188, PH-101),
 * and at which session let go of work that waits (B187, PH-100). Made-up projects only.
 */
setClock();
type Bench = Awaited<ReturnType<typeof bench>>;
const claude = { kind: "Agent", name: "Claude" };
const nav = { kind: "Agent", name: "Nav" };

/** Discussions of one project, and what an agent's name has of them. */
function talk(b: Bench, p = b.p) {
  const discuss = (who: string, discussion: string | null, action: object) => {
    const sent = b.ask(p, who, "discuss", { ...(discussion ? { discussion } : {}), action });
    if (!sent.ok) throw Error(JSON.stringify(sent));
    return sent;
  };
  const start = (who: string, body: string, more: object = {}): string =>
    discuss(who, null, {
      ...{ type: "start", kind: "update", subject: "Bus", body, to: null, audience: "project" },
      ...more,
    }).discussion;
  const reply = (who: string, discussion: string, body: string, more: object = {}): string =>
    discuss(who, discussion, { type: "reply", to: null, body, ...more }).message.id;
  const owner = (discussion: string | null, action: object) => {
    const requestId = uuid();
    const run = discussionDesk(b.store as never) as (input: unknown) => Reply;
    const command = { requestId, projectId: p, discussion, action };
    if (!run({ type: "write", command }).ok) throw Error("refused");
    return requestId;
  };
  const revision = (id: string) => b.ask(p, "App/one", "discussions", { id }).discussion;
  const clear = (who: string, mentionsUntil: string, more: Reply = {}) =>
    b.ask(p, who, "acknowledge", { mentionsUntil }, more);
  /** What the queue has for a name, and what its feed has. */
  const queue = (who: string) =>
    (b.ask(p, who, "queue").asked as Reply[]).map((d) => `${d.kind} ${d.subject}`);
  const feed = (who: string) =>
    (b.ask(p, who, "feed", { mine: true }).discussions as Reply[])
      .map((d) => `${d.kind} ${d.subject}`)
      .sort();
  return { discuss, start, reply, owner, revision, clear, queue, feed };
}
/** What the waiting command asks, as Hub answers it for an agent with full access. */
function ask(b: Bench, payload: object, o: { kinds?: NewsKind[]; name?: string } = {}) {
  const { kinds = newsKinds, name = "Claude" } = o;
  const grant = { client: `g-${name}/waits`, projectId: b.p, write: true, name, full: true };
  const call = {
    ...{ schemaVersion: 1, requestId: uuid(), operation: "wait" },
    payload: { projectId: b.p, kinds, ...payload },
  };
  return waitReply(b.store as never, grant, call as never, () => true) as Reply;
}
const said = (reply: Reply) =>
  (reply.news as Reply[]).map((n) => `${n.about}: ${String(n.what).replace(/ \(.*/, "")}`);
/** Hands in finished work, from the first look on. */
function deliver(b: Bench, id: string, who = "Builder/one") {
  const x = { note: "x", evidence: "x", verification: "x", remaining: "x", release: true };
  expect(b.ask(b.p, who, "claim", { id }).ok).toBe(true);
  expect(b.ask(b.p, who, "review", { id, ...x }).ok).toBe(true);
}
const coordinated = (b: Bench) =>
  b.write(b.p, { type: "level", level: "delegated", coordinator: "Claude" });
/** A moment later, on the clock of the computer. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 3));

/* A wait that begins now. */

test("a level for all projects that was set before the start brings no old news (B188)", async () => {
  vi.useRealTimers();
  const b = await hub.bench();
  const file = (await b.app("Claude")).grantFile;
  await b.app("Antigravity");
  for (const one of ["One", "Two", "Three"]) await b.deliver("Antigravity", "a1", b.issue(one));
  // The owner chooses the coordinator, and no agent asks Hub anything until that one starts.
  const review = { level: "delegated" as const, coordinator: "Claude" };
  b.store.configure({ ...b.store.preferences(), review }, undefined);
  await tick();
  const since = Date.now();
  await tick();
  const out = await hub.wait(b, file, { since, minutes: 5 });
  expect(hub.newsIn(out.lines)).toEqual([]);
});

test("work that has stopped is told once more when Hub was opened after the start (B163, B188)", async () => {
  const b = await bench();
  coordinated(b);
  const parent = b.write(b.p, { type: "create", fields: { kind: "Epic", title: "Area" } });
  const id = b.issue("One", { parent });
  b.ask(b.p, "Builder/one", "claim", { id });
  b.ask(b.p, "Builder/one", "release", { id });
  at(600);
  let up = 0;
  const store = Object.create(b.store, { upSince: { value: () => up } });
  expect(said(ask({ ...b, store }, {}))).toEqual(["DE-1: nobody has worked on it for 30 minutes"]);
  // Hub is closed as the command starts, and somebody opens it a minute later.
  const since = Date.now();
  at(601);
  up = Date.now();
  expect(said(ask({ ...b, store }, { since }))).toEqual([]);
  // Half an hour without work counts from when Hub is open. Hub can't tell whether anyone heard of it.
  at(640);
  const { news, place } = ask({ ...b, store }, { since });
  expect(said({ news })).toEqual(["DE-1: nobody has worked on it for 30 minutes"]);
  at(700);
  expect(said(ask({ ...b, store }, place))).toEqual([]);
  b.store.close();
});

test("what was written while the clock was ahead isn't told as new (B188)", async () => {
  const b = await bench();
  coordinated(b);
  const id = b.issue("One");
  // The clock was an hour ahead, and then it was put right.
  at(60);
  deliver(b, id);
  talk(b).start("App/one", "@Claude from before");
  at(2);
  expect(said(ask(b, { since: Date.now() }))).toEqual([]);
  b.store.close();
});

test("whoever begins before the clock was set back gets what waits, so nothing is lost (B188)", async () => {
  const b = await bench();
  coordinated(b);
  const id = b.issue("One");
  at(60);
  const since = Date.now();
  at(61);
  talk(b).start("App/one", "@Claude, just after the start");
  // Agents are paused until here, say, and meanwhile the clock is put right.
  at(10);
  deliver(b, id);
  talk(b).start("App/one", "@Claude, and this as well");
  const first = ask(b, { since });
  const names = "Discussion: a message that names you";
  expect(said(first).sort()).toEqual(["DE-1: finished work for you to review", names, names]);
  // The command says that at once, as without a moment, and goes on from here the next time.
  expect(first.began).toBeUndefined();
  let now = since;
  const out = await waiting(
    { project: "p", kinds: ["work"], minutes: 1, since },
    {
      grant: () => "secret",
      ask: async () => first,
      now: () => now,
      sleep: async (ms) => {
        now += ms;
      },
      wanted: () => true,
    },
  );
  expect([out?.code, now]).toEqual([0, since]);
  expect(out?.text).toContain(`--after ${first.place.after}`);
  b.store.close();
});

test("with work alone the place it prints leaves out the messages from before the start (B188)", async () => {
  const b = await bench();
  coordinated(b);
  talk(b).start("App/one", "@Claude from before");
  at(1);
  const { place } = ask(b, { since: Date.now() }, { kinds: ["work"] });
  at(2);
  // The next time it waits for messages too.
  expect(said(ask(b, place))).toEqual([]);
  b.store.close();
});

test("a Hub that can wait from a place isn't said to be unable to wait (B188)", async () => {
  let now = nine;
  // It has the command from before, and doesn't know a moment. So it refuses that field.
  const out = await waiting(
    { project: "p", kinds: ["work"], minutes: 1, since: now },
    {
      grant: () => "secret",
      ask: async () => ({
        ok: false,
        reason: "invalid",
        why: "Hub doesn't take since in payload.",
      }),
      now: () => now,
      sleep: async (ms) => {
        now += ms;
      },
      wanted: () => true,
    },
  );
  expect(out?.code).toBe(2);
  // Nor does it name the same moment as the way to go on, which that Hub refuses each time.
  expect(out?.text).not.toContain(`--after ${nine}`);
  expect(out?.text).not.toContain("can't wait for news");
});

test("an agent that starts the command as the guide says misses nothing (B188)", async () => {
  const b = await bench();
  coordinated(b);
  const { start, queue } = talk(b);
  // It has just looked in Hub, and while it writes down what it saw a message comes.
  expect(queue("Claude/waits")).toEqual([]);
  at(1);
  start("App/one", "@Claude, can you look at this?");
  at(2);
  const news = said(ask(b, { since: Date.now() }));
  expect(news).toEqual([]);
  // So the guide mustn't say to begin now after a look. The two cursors of that look are for this.
  expect(waitingGuide()).not.toContain("if you have just looked in Hub");
  b.store.close();
});

/** The same numbers each time. */
function numbers(seed: number) {
  let x = seed;
  return () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
}
test("beginning at a moment is the same as beginning at the places of that moment (B188)", async () => {
  let told = 0;
  for (let seed = 1; seed <= 25; seed++) {
    const next = numbers(seed);
    const pick = <T>(all: readonly T[]) => all[Math.floor(next() * all.length)] as T;
    const b = await bench();
    const other = b.store.save({
      ...{ version: 2, requestId: uuid(), expectedRevision: 0 },
      fields: { title: "Other", key: "OT" },
    }).id;
    const [here, there] = [talk(b), talk(b, other)];
    b.write(b.p, { type: "level", level: "delegated", coordinator: pick(["Claude", "Nav"]) });
    const issues = ["One", "Two", "Three", "Four"].map((title) => b.issue(title));
    const topics = [here.start("App/one", "x")];
    const theirs = [there.start("App/one", "x")];
    const has = new Map<string, string>();
    const agents = ["Claude/waits", "Claude/other", "Builder/one", "Nav/n"];
    const body = () => `${pick(["@Claude", "@Nav", "@Owner", ""])} hello`;
    const project = () => b.get(b.p);
    const x = { note: "x", evidence: "x", verification: "x", remaining: "x" };
    /** With the work that someone has, by whoever has it. */
    const held = (operation: string, payload: object = {}) => {
      const [id, who] = pick([...has]) ?? [];
      if (id && who && b.ask(b.p, who, operation, { id, ...payload }).ok) has.delete(id);
    };
    const settle = (id: string) => {
      const { revision, resolution } = here.revision(id);
      const replaces = resolution ? { replaces: resolution.id } : {};
      const how = { type: "resolve", text: "K", rationale: "r", seen: revision, ...replaces };
      here.discuss("App/one", id, how);
    };
    const acts: (() => unknown)[] = [
      () => issues.push(b.issue("More", next() < 0.5 ? { assignee: claude } : {})),
      ...Array(4).fill(() => {
        const [id, who] = [pick(issues), pick(agents)];
        if (b.ask(b.p, who, "claim", { id }).ok) has.set(id, who);
      }),
      ...Array(3).fill(() => held("review", { ...x, release: true })),
      () => held("release"),
      () => held("release", { wait: { for: "run", minutes: 3, wake: pick(["Claude", "Nav"]) } }),
      () => held("decide", { question: "Red?", default: "Blue" }),
      () => b.ask(b.p, "Nav/n", "endWait", { id: pick(issues), note: "passed" }),
      () => b.write(b.p, { type: "return", id: pick(issues), note: "again" }, pick(["", "Nav/n"])),
      () => b.write(b.p, { type: "hold", id: pick(issues), reason: "later" }),
      () => b.write(b.p, { type: "unhold", id: pick(issues) }),
      () => {
        const open = [...requests(project()).values()].filter((r) => !r.resolution).at(-1);
        const answer = { outcome: "answered", note: "Red", decision: { id: uuid() } };
        if (open) b.write(b.p, { type: "answer", id: open.on, request: open.id, ...answer });
      },
      () => {
        const kind = pick(["update", "question", "decision"]);
        const more = { kind, to: pick([claude, nav, null]) };
        const item = next() < 0.4 ? { item: pick(issues) } : {};
        topics.push(here.start(pick(agents), body(), { ...more, ...item }));
      },
      ...Array(3).fill(() => here.reply(pick(agents), pick(topics), body())),
      () => here.reply(pick(agents), pick(topics), body(), { answer: true }),
      () => here.owner(pick(topics), { type: "reply", to: null, body: body() }),
      () => here.discuss(pick(agents), pick(topics), { type: "move", item: pick(issues) }),
      () => settle(pick(topics)),
      () => {
        const id = pick(topics);
        const { resolution } = here.revision(id);
        const again = { type: "reopen", resolution: resolution?.id, reason: "no" };
        here.discuss("App/one", id, again);
      },
      () => theirs.push(there.start("Nav/n", body())),
      () => there.reply("Nav/n", pick(theirs), body(), { audience: "shared" }),
      () => {
        const id = pick(theirs);
        const guest = { project: b.p, name: pick(["Claude", null]) };
        const from = { from: pick([id, null]), seen: there.revision(id).revision };
        there.discuss("Nav/n", id, { type: "share", guest, ...from });
      },
      () =>
        here.discuss("Claude/other", pick(topics), { type: "watch", how: pick(["mute", null]) }),
      () => here.clear("Claude/other", new Date().toISOString()),
      () => here.queue("Claude/other"),
    ];
    let now = nine;
    const goOn = (most: number) => {
      now += 1 + Math.floor(next() * most);
      vi.setSystemTime(now);
    };
    const act = () => {
      goOn(60_000);
      try {
        pick(acts)();
      } catch {
        // Hub refused it, as it does with much that is picked by chance.
      }
    };
    for (let i = 0; i < 60; i++) act();
    goOn(40 * 60_000);
    const { revision } = project();
    const message = cursorOf(b.store as never, b.p, "Claude");
    const place = { after: cursorAt(project(), revision), message, looked: now };
    goOn(1);
    expect(ask(b, { since: place.looked }), `${seed}`).toMatchObject({ news: [], began: place });
    for (let i = 0; i < 20; i++) {
      act();
      const { news, more, began, place: end } = ask(b, { since: place.looked });
      expect(began, `${seed}/${i}`).toEqual(place);
      const known = ask(b, place);
      expect([news, more, end], `${seed}/${i}`).toEqual([known.news, known.more, known.place]);
      told += news.length;
    }
    b.store.close();
  }
  // Else it would compare nothing with nothing.
  expect(told).toBeGreaterThan(500);
}, 60_000);

/* Old mentions in one call. */

test("a retry says how many its own call cleared, not another one of the same moment (B188)", async () => {
  const b = await bench();
  const { start, clear } = talk(b);
  start("App/one", "@Nav one");
  at(1);
  start("App/one", "@Nav two");
  at(2);
  const requestId = uuid();
  expect(clear("Nav/a", iso(0), { requestId }).marked).toBe(1);
  expect(clear("Nav/b", iso(1)).marked).toBe(1);
  expect(clear("Nav/a", iso(0), { requestId }).marked).toBe(1);
  b.store.close();
});

test("a request ID that was used for something else clears nothing, and says so (B188)", async () => {
  const b = await bench();
  const { start, clear, queue } = talk(b);
  const first = start("App/one", "@Nav one");
  const used = { ok: false, reason: "conflict" };
  // For an earlier time, and for one mention by itself.
  const [earlier, single] = [uuid(), uuid()];
  clear("Nav/a", iso(0), { requestId: earlier });
  at(1);
  const second = start("App/one", "@Nav two");
  const one = { id: second, event: `mention@${second}` };
  expect(b.ask(b.p, "Nav/a", "acknowledge", one, { requestId: single }).ok).toBe(true);
  start("App/one", "@Nav three");
  const said = [earlier, single].map((requestId) => clear("Nav/a", iso(1), { requestId }));
  expect(queue("Nav/a")).toEqual(["mention Bus"]);
  expect(said).toMatchObject([used, used]);
  expect(first).not.toBe(second);
  b.store.close();
});

test("a retry gives the same answer when the owner's words were given meanwhile (B188)", async () => {
  const b = await bench();
  const { start, owner, clear, queue } = talk(b);
  owner(start("App/one", "x"), { type: "reply", to: null, body: "@Nav look at this" });
  const requestId = uuid();
  const first = clear("Nav/a", iso(0), { requestId });
  expect(first).toMatchObject({ ok: true, marked: 0, left: 1 });
  expect(queue("Nav/a")).toEqual(["mention Bus"]);
  expect(clear("Nav/a", iso(0), { requestId })).toEqual(first);
  b.store.close();
});

test("what answers another project's agent of its name is no answer to it, and goes too (B188)", async () => {
  const b = await bench();
  const [home, guest] = ["Cockpit", "Air data"].map(
    (title, i) =>
      b.store.save({
        ...{ version: 2, requestId: uuid(), expectedRevision: 0 },
        fields: { title, key: ["CO", "AD"][i] },
      }).id,
  ) as [string, string];
  // Each with a grant for one project, so the two are strangers.
  const call = (p: string, who: string, operation: string, payload: object, full = false) =>
    b.ask(p, who, operation, payload, { full, client: `${p}-${who}` });
  const queue = (p: string) =>
    (call(p, "Nav/one", "queue", {}).asked as Reply[]).map((d) => `${d.kind} ${d.message.number}`);
  const start = { type: "start", kind: "question", subject: "Unit", body: "Which?", to: null };
  const { discussion } = call(home, "Nav/one", "discuss", {
    action: { ...start, audience: "project" },
  });
  const share = { type: "share", guest: { project: guest, name: null }, from: discussion, seen: 1 };
  expect(call(home, "App/one", "discuss", { discussion, action: share }, true).ok).toBe(true);
  const reply = { type: "reply", to: null, audience: "shared" };
  for (const more of [{ body: "@Nav, in knots", answer: true }, { body: "@Nav, see the panel" }])
    call(home, "App/one", "discuss", { discussion, action: { ...reply, ...more } });
  expect([queue(home), queue(guest)]).toEqual([
    ["mention 2", "mention 3"],
    ["mention 2", "mention 3"],
  ]);
  at(1);
  call(home, "Nav/one", "acknowledge", { mentionsUntil: iso(1) });
  // The one that asked keeps the answer, and the other project's still has both.
  expect([queue(home), queue(guest)]).toEqual([["mention 2"], ["mention 2", "mention 3"]]);
  call(guest, "Nav/one", "acknowledge", { mentionsUntil: iso(1) });
  expect([queue(home), queue(guest)]).toEqual([["mention 2"], []]);
  b.store.close();
});

test("a mention from while the clock was ahead can be cleared as the refusal says (B188)", async () => {
  const b = await bench();
  const { start, clear } = talk(b);
  at(60);
  start("App/one", "@Nav hello");
  at(2);
  // "Pass at of the newest message you know of."
  expect(clear("Nav/a", iso(60))).toMatchObject({ ok: true, marked: 1 });
  b.store.close();
});

test("whatever else a name has stays when its mentions are cleared (B188)", async () => {
  const b = await bench();
  const { start, reply, owner, discuss, revision, clear, feed } = talk(b);
  const to = nav;
  start("App/one", "@Nav, which?", { kind: "question", subject: "Asked", to });
  start("App/one", "@Nav, which?", { kind: "question", subject: "Anyone" });
  start("App/one", "@Nav, choose", { kind: "decision", subject: "Choice", to });
  b.issue("Airspeed");
  const app = { kind: "Agent", name: "App" };
  const mine = start("Nav/a", "Which?", {
    item: "DE-1",
    kind: "question",
    subject: "Own",
    to: app,
  });
  reply("App/one", mine, "@Nav, knots", { answer: true });
  start("App/one", "@Nav, see this", { item: "DE-1", subject: "On the issue" });
  const followed = start("App/one", "x", { subject: "Followed" });
  discuss("Nav/a", followed, { type: "watch", how: "follow" });
  const muted = start("App/one", "x", { subject: "Muted" });
  discuss("Nav/a", muted, { type: "watch", how: "mute" });
  reply("App/one", followed, "Nothing for anyone by name");
  for (const id of [followed, muted]) reply("App/one", id, "@nav, in another case");
  const systems = { kind: "Agent", name: "Systems" };
  const ended = start("App/one", "x", { kind: "question", subject: "Ended", to: systems });
  owner(ended, { type: "reply", to: null, body: "@Nav, from the owner" });
  const how = { type: "resolve", text: "K", rationale: "r", seen: revision(ended).revision };
  discuss("App/one", ended, how);
  at(1);
  start("App/one", "@Nav, later", { subject: "Later" });
  start("App/one", "@Systems, too", { subject: "Theirs" });
  const stays = [
    ...["decision Choice", "mention Ended", "mention Later", "mention Own"],
    ...["question Anyone", "question Asked"],
  ];
  // Whatever case the name is in, it is one agent.
  expect(clear("NAV/b", iso(0))).toMatchObject({ ok: true, marked: 3, left: 1 });
  const now = ["message Followed", ...stays].sort();
  expect(feed("Nav/a")).toEqual(now);
  expect(feed("Systems/a")).toContain("mention Theirs");
  // The owner's words were given with that. Asked again, it is the message from then on that counts.
  const { resolution } = revision(ended);
  discuss("App/one", ended, { type: "reopen", resolution: resolution.id, reason: "No" });
  reply("App/one", ended, "@Nav, once more");
  expect(feed("Nav/a")).toContain("mention Ended");
  expect(clear("Nav/a", iso(1))).toMatchObject({ ok: true, marked: 2 });
  expect(feed("Nav/a").filter((row) => /Ended|Later/.test(row))).toEqual([]);
  b.store.close();
});

test("when one of them can't be written, none is cleared (B188)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-now-"));
  const b = await bench(join(dir, "hub.sqlite"));
  const { start, clear, queue } = talk(b);
  const ids = ["one", "two", "three"].map((text) => start("App/one", `@Nav ${text}`));
  const db = new DatabaseSync(join(dir, "hub.sqlite"));
  db.exec(
    `CREATE TRIGGER no BEFORE INSERT ON alert_acknowledgement WHEN NEW.item='${ids[2]}' BEGIN SELECT RAISE(ABORT,'no'); END`,
  );
  const requestId = uuid();
  expect(clear("Nav/a", iso(0), { requestId }).ok).toBe(false);
  expect(queue("Nav/a")).toHaveLength(3);
  db.exec("DROP TRIGGER no");
  db.close();
  // The same request does it once it can.
  expect(clear("Nav/a", iso(0), { requestId })).toMatchObject({ ok: true, marked: 3 });
  expect(queue("Nav/a")).toEqual([]);
  b.store.close();
  rmSync(dir, { recursive: true, force: true });
});

test("a pause and a grant that only reads refuse it in words, as a time in another form (B188)", async () => {
  vi.useRealTimers();
  const b = await hub.bench();
  const { secret } = await b.app("Claude");
  const reads = await b
    .hub()
    .open({ type: "grant", name: "Reader", projectId: b.project, write: false });
  const mentionsUntil = new Date().toISOString();
  const send = (key: string, payload: object) =>
    callOwner(key, {
      ...{ schemaVersion: 1, requestId: uuid(), operation: "acknowledge", session: "one" },
      payload: { projectId: b.project, ...payload },
    });
  const why = expect.stringMatching(/\w+ \w+/);
  expect(await send(secret, { mentionsUntil })).toMatchObject({ ok: true, marked: 0 });
  expect(await send(reads.secret, { mentionsUntil })).toMatchObject({ reason: "forbidden", why });
  for (const wrong of ["now", "2026-12-21", "2026-12-21T16:00:00+02:00"])
    expect(await send(secret, { mentionsUntil: wrong })).toMatchObject({ reason: "invalid", why });
  b.hub().pause(true);
  expect(await send(secret, { mentionsUntil })).toMatchObject({ reason: "paused", why });
});

/** 6,000 entries in 12 topics, 300 of them with Claude's name. They take a while, so once. */
async function make() {
  const b = await bench();
  const { start, reply } = talk(b);
  for (let i = 0; i < 12; i++) {
    const id = start("App/one", "@Claude hello", { subject: `Topic ${i}` });
    for (let n = 1; n < 500; n++) reply("App/one", id, n % 20 === 0 ? "@Claude hello" : "text");
  }
  return b;
}
let made: Promise<Bench> | undefined;
const busy = () => {
  made ??= make();
  return made;
};
afterAll(async () => (await made)?.store.close());
const took = (run: () => unknown) => {
  const from = performance.now();
  run();
  return performance.now() - from;
};
test("hundreds of mentions among thousands of messages go in one quick call (B188)", async () => {
  const b = await busy();
  at(1);
  const { clear, queue } = talk(b);
  const usual = took(() => queue("Claude/a"));
  let reply: Reply = {};
  const ms = took(() => {
    reply = clear("Claude/a", iso(1));
  });
  expect(reply).toMatchObject({ ok: true, marked: 300 });
  expect(queue("Claude/a")).toEqual([]);
  expect(ms).toBeLessThan(Math.max(500, 5 * usual));
}, 120_000);

test("Hub's first answer to a wait that begins now takes no longer than its usual one (B188)", async () => {
  const b = await busy();
  at(1);
  const usual = took(() => ask(b, {}));
  // Hub's window stands still meanwhile, since all of it is in one process.
  expect(took(() => ask(b, { since: Date.now() }))).toBeLessThan(5 * usual);
}, 120_000);

/* Which session let go. */

/** Work that a session let go of, with who has to wake an agent for it. */
async function letGo(session: string, wait: object = {}) {
  const there = ["Lead", "Builder", "Nav"].map((name) => ({ name, client: "g", sessions: [] }));
  const b = await bench(
    ":memory:",
    () => true,
    () => there as never,
  );
  b.write(b.p, { type: "level", level: "delegated", coordinator: "Lead" });
  const id = b.issue("Pump housing");
  const call = (who: string, operation: string, payload: object = {}) =>
    b.ask(b.p, who, operation, { ...(operation === "inspect" ? { id } : {}), ...payload });
  const release = (who: string) => {
    call(who, "claim", { id });
    return call(who, "release", { id, wait: { for: "The run", ...wait } });
  };
  release(`Builder/${session}`);
  return { b, id, call, release };
}

test("two sessions of one name can be told apart, whatever their names begin with (B187)", async () => {
  const { b, call, release } = await letGo("nightly-one");
  const first = call("Nav/n", "inspect").wait.from;
  release("Builder/nightly-two");
  expect(call("Nav/n", "inspect").wait.from).not.toBe(first);
  b.store.close();
});

test("whoever waits for work alone hears who let go when it is time to look (B187)", async () => {
  const { b } = await letGo("0b7c1e52-4d1f-4a57-9a30-6f1f0f7a2c11", { minutes: 5 });
  const { place } = ask(b, {}, { name: "Lead" });
  at(6);
  const what = (kinds: NewsKind[]) => ask(b, place, { name: "Lead", kinds }).news[0].what;
  const says = "time to look whether it can continue. Builder (agent, 0b7c1e52) let go of it";
  expect(what(["returned"])).toBe(says);
  expect(what(["work"])).toBe(says);
  b.store.close();
});

test("every reply that names who let go has the start of the session and no more of it (B187)", async () => {
  const whole = "0b7c1e52-4d1f-4a57-9a30-6f1f0f7a2c11";
  const { b, id, call } = await letGo(whole);
  const who = "Builder (agent, 0b7c1e52)";
  const waits = () => [
    call("Lead/l", "queue").items[0].wait,
    call("Nav/n", "list").items[0].wait,
    call("Nav/n", "inspect").wait,
  ];
  for (const wait of waits()) expect(wait.from).toBe(who);
  const { place } = ask(b, {}, { name: "Lead" });
  at(1);
  const ended = call("Nav/n", "endWait", { id, note: "Passed" });
  expect(ended.says).toContain(`and so does ${who}.`);
  const last = call("Nav/n", "feed").events.at(-1);
  for (const wait of [...waits(), last.wait]) expect(wait.from).toBe(who);
  const { news } = ask(b, place, { name: "Lead" });
  expect(news[0].what).toContain(`since ${who} let go`);
  expect(JSON.stringify([waits(), ended, last, news])).not.toContain(whole);
  b.store.close();
});
