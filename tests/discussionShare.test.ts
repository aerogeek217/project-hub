import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import {
  type DiscussionRequest,
  discussionResult,
  discussionsWaiting,
} from "../packages/contracts/discussions";
import { discussionDesk, waitingForOwner } from "../packages/core/discussionDesk";
import { readDiscussion, seenFrom } from "../packages/core/discussions";
import { exportCatalog } from "../packages/sqlite/export";
import { at, bench, type Reply, setClock, uuid } from "./timed";

/* One discussion shared between projects (PH-14, ADR 0060). All projects are made up. */
setClock();
const systems = { kind: "Agent", name: "Systems" };
/** App asks, Systems and Flight are invited, Payroll never is. */
async function hub(path?: string) {
  const b = await bench(path);
  const add = (title: string, key: string) =>
    b.store.save({
      version: 2,
      requestId: uuid(),
      expectedRevision: 0,
      fields: { title, key },
    }).id;
  const app = add("Cockpit app", "APP");
  const sys = add("Air data", "SYS");
  const fly = add("Flight test", "FLY");
  const pay = add("Payroll", "PAY");
  const run = discussionDesk(b.store);
  const desk = (request: DiscussionRequest) => {
    const result = run(request);
    if (!result.ok) return result;
    expect(discussionResult.parse(result)).toEqual(result);
    return result;
  };
  /** An agent with a grant for one project only. A namesake elsewhere has another grant. */
  const ask = (
    projectId: string,
    who: string,
    op: string,
    payload: object = {},
    more: Reply = {},
  ) => b.ask(projectId, who, op, payload, { full: false, client: `${projectId}-${who}`, ...more });
  const say = (
    projectId: string,
    who: string,
    discussion: string | null,
    action: object,
    more: Reply = {},
  ) => ask(projectId, who, "discuss", { ...(discussion ? { discussion } : {}), action }, more);
  const read = (projectId: string, who: string, id: string, more: object = {}) =>
    ask(projectId, who, "discussions", { id, ...more });
  const start = (more: object = {}) =>
    say(app, "App/one", null, {
      type: "start",
      kind: "question",
      subject: "Which airspeed do you publish?",
      body: "Indicated or calibrated?",
      to: systems,
      audience: "project",
      ...more,
    }).discussion as string;
  const reply = (projectId: string, who: string, id: string, body: string, more: object = {}) =>
    say(projectId, who, id, { type: "reply", to: null, body, ...more });
  const revision = (discussion: string) =>
    b.store.discussions(app, discussion)[0]?.at(-1)?.revision ?? 1;
  /** The owner's own write, from a project's page. */
  const own = (projectId: string, discussion: string, write: object, item?: object) => {
    // Sharing says what the owner had read, which is all of it unless a test says otherwise.
    const seen = "type" in write && write.type === "share" ? { seen: revision(discussion) } : {};
    const action = { ...seen, ...write };
    const command = { requestId: uuid(), projectId, discussion, action, ...(item ? { item } : {}) };
    const result = desk({ type: "write", command } as DiscussionRequest);
    return { ...result, id: command.requestId } as Reply;
  };
  const share = (
    id: string,
    project: string,
    more: { name?: string; from?: string | null } = {},
  ) => {
    const { name = null, from = id } = more;
    const shared = own(app, id, { type: "share", guest: { project, name }, from });
    if (!shared.ok) throw Error(JSON.stringify(shared));
    return shared.id as string;
  };
  return { ...b, app, sys, fly, pay, desk, ask, say, read, start, reply, own, share };
}
type Hub = Awaited<ReturnType<typeof hub>>;
/** Everything one project's agents can get about discussions, as text to search in. */
function reach({ ask, desk }: Hub, projectId: string, who: string, id: string) {
  const full = { full: false };
  return JSON.stringify([
    ask(projectId, who, "discussions", {}, full),
    ask(projectId, who, "discussions", { after: "start" }, full),
    ask(projectId, who, "discussions", { text: "airspeed" }, full),
    ask(projectId, who, "discussions", { waiting: true }, full),
    ask(projectId, who, "discussions", { id }, full),
    ask(projectId, who, "feed", {}, full),
    ask(projectId, who, "queue", {}, full),
    desk({ type: "read", projectId }),
  ]);
}

test("a question goes to two other projects, is answered there, and all see one decision (PH-14)", async () => {
  const h = await hub();
  const { app, sys, fly, ask, say, read, start, reply, share } = h;
  const id = start();
  share(id, sys, { name: "Systems" });
  share(id, fly);
  // It is put to Systems by name, who finds it with an empty queue.
  const { asked, items } = ask(sys, "Systems/one", "queue");
  expect(items).toEqual([]);
  expect(asked).toMatchObject([
    {
      event: `question@${id}`,
      project: "Air data",
      body: "Indicated or calibrated?",
      by: { name: "App", project: { key: "APP", title: "Cockpit app" } },
      shared: { from: { key: "APP", title: "Cockpit app" } },
    },
  ]);
  const answer = reply(sys, "Systems/one", id, "Calibrated", { answer: true, audience: "shared" });
  expect(answer).toMatchObject({ ok: true, answered: true, message: { number: 2 } });
  expect(reply(fly, "Pilot/a", id, "Fine for us", { audience: "shared" }).ok).toBe(true);
  // Whoever asked gets the answer, with where it came from.
  expect(ask(app, "App/two", "queue").asked).toMatchObject([
    {
      event: `answer@${answer.message.id}`,
      body: "Calibrated",
      by: { name: "Systems", project: { key: "SYS", title: "Air data" } },
    },
  ]);
  const { revision } = read(app, "App/one", id).discussion;
  const settle = {
    type: "resolve",
    text: "Calibrated airspeed",
    rationale: "Systems publishes it",
    answer: answer.message.id,
    seen: revision,
  };
  expect(say(app, "App/one", id, settle).ok).toBe(true);
  // One conversation: the same IDs, numbers and outcome for each.
  const views = [
    read(app, "App/one", id),
    read(sys, "Systems/late", id),
    read(fly, "Pilot/b", id),
  ].map((r) => r.discussion);
  for (const d of views) {
    expect(d).toMatchObject({ id, state: "resolved", audience: "shared" });
    expect(d.resolution).toMatchObject({ text: "Calibrated airspeed", answer: 2 });
    expect(d.messages.map((m: Reply) => [m.id, m.number, m.body])).toEqual(
      views[0].messages.map((m: Reply) => [m.id, m.number, m.body]),
    );
  }
  // Each is told who else reads it. Only its own project gets the ID to stop that.
  expect(views[0].shared.with).toMatchObject([
    { project: { key: "SYS" }, name: "Systems", first: 1 },
    { project: { key: "FLY" }, name: null, first: 1 },
  ]);
  expect(views[1].shared).toEqual({
    from: { key: "APP", title: "Cockpit app" },
    with: [
      { project: { key: "SYS", title: "Air data" }, name: "Systems" },
      { project: { key: "FLY", title: "Flight test" }, name: null },
    ],
  });
  // Flight took part, so the outcome reaches it.
  expect(ask(fly, "Pilot/b", "feed").discussions).toMatchObject([{ kind: "outcome" }]);
});

test("a project it is not shared with cannot find it in any way (PH-14)", async () => {
  const h = await hub();
  const { app, sys, pay, ask, say, start, reply, share, store, desk } = h;
  const id = start({ body: "Indicated or calibrated? @Clerk" });
  const link = share(id, sys, { name: "Systems" });
  const { message } = reply(sys, "Systems/one", id, "Calibrated", { audience: "shared" });
  const secrets = [id, link, message.id, "airspeed", "alibrated", "APP", "Cockpit", "Systems"];
  // Another project, though it has an agent that is mentioned, and one that has the same name.
  for (const [project, who] of [
    [pay, "Clerk/one"],
    [pay, "Systems/one"],
    // Another agent of the project, when only one of them was named.
    [sys, "Intern/one"],
  ] as const) {
    // An agent's own name is no secret to it.
    const hidden = secrets.filter((secret) => !who.startsWith(secret));
    if (project === sys) {
      const got = JSON.stringify([
        ask(sys, who, "discussions"),
        ask(sys, who, "discussions", { after: "start" }),
        ask(sys, who, "discussions", { text: "airspeed" }),
        ask(sys, who, "feed"),
        ask(sys, who, "queue"),
      ]);
      for (const secret of hidden) expect(got).not.toContain(secret);
    } else {
      const got = reach(h, project, who, id);
      for (const secret of hidden) expect(got).not.toContain(secret);
    }
    // Named by its ID it is what an ID that nobody has is.
    const none = uuid();
    const strip = (r: Reply) => ({ ...r, requestId: "" });
    const same = (op: string, payload: (id: string) => object) =>
      expect(strip(ask(project, who, op, payload(id)))).toEqual(
        strip(ask(project, who, op, payload(none))),
      );
    same("discussions", (id) => ({ id }));
    same("discussions", (id) => ({ id: `hub:discussion/${id}/${id}` }));
    same("discussions", (id) => ({ id, after: "start" }));
    same("discuss", (discussion) => ({ discussion, action: { type: "watch", how: "follow" } }));
    same("discuss", (discussion) => ({
      discussion,
      action: { type: "reply", to: null, body: "Hi", audience: "shared" },
    }));
    same("acknowledge", (id) => ({ id, event: `question@${id}` }));
  }
  // An entry's ID as a cursor says as little.
  const strange = ask(pay, "Clerk/one", "discussions", { after: message.id });
  expect(strange).toMatchObject({ ok: false, cause: "rewound" });
  const unknown = ask(pay, "Clerk/one", "discussions", { after: uuid() });
  expect({ ...strange, requestId: "" }).toEqual({ ...unknown, requestId: "" });
  // In the app its page and its items have nothing either, and neither has its project record.
  expect(desk({ type: "read", projectId: pay })).toMatchObject({ discussions: [] });
  expect(desk({ type: "seen", projectId: pay, discussion: id, revision: 1 })).toMatchObject({
    ok: false,
    reason: "conflict",
  });
  expect(JSON.stringify(store.get(pay))).not.toContain(id);
  // Being given one discussion gives nothing else of the other project.
  const item = h.write(app, { type: "create", fields: { kind: "Issue", title: "Secret plan" } });
  say(app, "App/one", null, {
    type: "start",
    kind: "update",
    subject: "Internal",
    body: "Not for others",
    to: null,
    audience: "project",
  });
  expect(ask(sys, "Systems/one", "inspect", { id: item })).toMatchObject({ ok: false });
  expect(JSON.stringify(ask(sys, "Systems/one", "list"))).not.toContain("Secret plan");
  expect(ask(sys, "Systems/one", "discussions").discussions).toHaveLength(1);
});

test("what came before is shared only when that is said (PH-14)", async () => {
  const h = await hub();
  const { app, sys, fly, ask, say, read, start, reply, own, share } = h;
  const id = start({ body: "Private background", kind: "decision" });
  const second = reply(app, "App/one", id, "Also private", {}).message.id as string;
  const seen = read(app, "App/one", id).discussion.revision;
  const early = say(app, "App/one", id, {
    type: "resolve",
    text: "Private outcome",
    rationale: "Private reason",
    seen,
  });
  expect(early.ok).toBe(true);
  const { resolution } = read(app, "App/one", id).discussion;
  say(app, "App/one", id, { type: "reopen", resolution: resolution.id, reason: "Ask Systems" });
  const third = reply(app, "App/one", id, "To Systems: which one?").message.id as string;
  share(id, sys, { from: third });
  share(id, fly, { from: null });
  const whole = read(sys, "Systems/one", id).discussion;
  expect(whole.messages).toMatchObject([{ id: third, number: 3, body: "To Systems: which one?" }]);
  expect(whole).toMatchObject({ resolutions: [], shared: { hidden: 2 }, nextFrom: null });
  // From now on means that: the subject and who asked, and no message yet.
  const later = read(fly, "Pilot/one", id).discussion;
  expect(later).toMatchObject({ messages: [], shared: { hidden: 3 } });
  for (const [project, who] of [
    [sys, "Systems/one"],
    [fly, "Pilot/one"],
  ] as const) {
    const got = reach({ ...h, desk: () => ({ ok: false, reason: "invalid" }) }, project, who, id);
    expect(got).not.toMatch(/rivate/);
    expect(got).not.toContain(second);
    expect(got).not.toContain(resolution.id);
    // Not by its words, by its number or by a link to it.
    expect(ask(project, who, "discussions", { text: "private" }).discussions).toEqual([]);
    expect(
      ask(project, who, "discussions", { id: `hub:discussion/${id}/${second}` }),
    ).toMatchObject({ ok: false, reason: "unavailable" });
    // And nothing can be written about what cannot be read.
    for (const action of [
      { type: "reply", to: second, body: "What was that?", audience: "shared" },
      { type: "acknowledge", message: second },
      {
        type: "resolve",
        text: "x",
        rationale: "y",
        answer: second,
        seen: read(project, who, id).discussion.revision,
      },
    ])
      expect(say(project, who, id, action).ok).toBe(false);
  }
  // A reply to a hidden message is given without it.
  reply(app, "App/one", id, "Right", { to: second, audience: "shared" });
  expect(read(sys, "Systems/one", id).discussion.messages.at(-1)).toMatchObject({
    number: 4,
    to: null,
  });
  // An outcome that rests on one is given without its number.
  own(app, id, {
    type: "resolve",
    text: "Calibrated",
    rationale: "Agreed",
    answer: second,
    seen: read(app, "App/one", id).discussion.revision,
  });
  expect(read(sys, "Systems/one", id).discussion.resolution).toMatchObject({
    text: "Calibrated",
    answer: null,
  });
  expect(read(app, "App/one", id).discussion.resolution).toMatchObject({ answer: 2 });
  expect(JSON.stringify(ask(sys, "Systems/one", "feed"))).not.toContain(second);
  // Shared again, it can give all of it.
  share(id, sys);
  expect(read(sys, "Systems/one", id).discussion).toMatchObject({
    messages: [{ number: 1, body: "Private background" }, {}, {}, {}],
  });
});

test("each project sees its own work in it, and never the other's (PH-14)", async () => {
  const h = await hub();
  const { app, sys, ask, say, read, start, own, share, write, get, desk } = h;
  const id = start();
  const theirs = write(app, { type: "create", fields: { kind: "Issue", title: "Secret screen" } });
  const mine = write(sys, { type: "create", fields: { kind: "Issue", title: "Publish CAS" } });
  say(app, "App/one", id, { type: "link", item: theirs });
  share(id, sys);
  const before = get(app).revision;
  // A guest links work of its own project, and no other.
  expect(say(sys, "Systems/one", id, { type: "link", item: theirs }).ok).toBe(false);
  expect(say(sys, "Systems/one", id, { type: "link", item: mine }).ok).toBe(true);
  const made = own(
    sys,
    id,
    { type: "followUp" },
    { expectedRevision: get(sys).revision, fields: { kind: "Issue", title: "Filter it" } },
  );
  expect(made).toMatchObject({ ok: true, project: { id: sys } });
  expect(get(app).revision).toBe(before);
  expect(read(sys, "Systems/one", id).discussion.items).toMatchObject([
    { id: mine, title: "Publish CAS" },
    { id: made.id, title: "Filter it", created: true },
  ]);
  expect(read(app, "App/one", id).discussion.items).toMatchObject([
    { id: theirs, title: "Secret screen" },
  ]);
  const app_ = JSON.stringify([
    read(app, "App/one", id),
    ask(app, "App/one", "discussions"),
    ask(app, "App/one", "discussions", { after: "start" }),
    ask(app, "App/one", "feed"),
  ]);
  const sys_ = JSON.stringify([
    read(sys, "Systems/one", id),
    ask(sys, "Systems/one", "discussions"),
    ask(sys, "Systems/one", "discussions", { after: "start" }),
    ask(sys, "Systems/one", "queue"),
  ]);
  for (const other of [mine, made.id, "Filter it"]) expect(app_).not.toContain(other);
  for (const other of [theirs, "Secret screen", "APP-1"]) expect(sys_).not.toContain(other);
  // The item leads to it in its own project, also in the app.
  expect(ask(sys, "Systems/one", "discussions", { item: mine }).discussions).toHaveLength(1);
  expect(desk({ type: "read", projectId: sys })).toMatchObject({
    discussions: [],
    shared: [{ projectId: app }],
  });
});

test("ending it stops reading, writing and news, and the record stays (PH-14)", async () => {
  const h = await hub();
  const { app, sys, fly, ask, say, read, start, reply, own, share, store } = h;
  const id = start();
  const first = share(id, sys);
  share(id, fly);
  const request = { requestId: uuid() };
  const action = { type: "reply", to: null, body: "Calibrated", audience: "shared" };
  const sent = say(sys, "Systems/one", id, action, request);
  expect(sent.ok).toBe(true);
  const { cursor } = ask(sys, "Systems/one", "discussions", { after: "start" });
  say(sys, "Systems/one", id, { type: "watch", how: "follow" });
  expect(own(app, id, { type: "unshare", share: first })).toMatchObject({ ok: true });
  reply(app, "App/one", id, "@Systems, still there?", { audience: "shared" });
  // Nothing by list, ID, cursor, news or a retry of what it had sent.
  const gone = reach(h, sys, "Systems/one", id);
  for (const word of [id, "still there", "airspeed", sent.message.id])
    expect(gone).not.toContain(word);
  expect(ask(sys, "Systems/one", "discussions", { after: cursor })).toMatchObject({
    ok: true,
    changes: [],
    more: false,
  });
  expect(say(sys, "Systems/one", id, action, request)).toMatchObject({
    ok: false,
    reason: "unavailable",
  });
  for (const next of [
    { type: "reply", to: null, body: "Hello?", audience: "shared" },
    { type: "acknowledge", message: id },
    { type: "watch", how: null },
  ])
    expect(say(sys, "Systems/one", id, next)).toMatchObject({ ok: false, reason: "unavailable" });
  // The others go on, with what was said and who could read it when.
  expect(read(fly, "Pilot/one", id).discussion.messages).toHaveLength(3);
  const kept = read(app, "App/one", id).discussion;
  expect(kept.messages[1]).toMatchObject({ body: "Calibrated", by: { name: "Systems" } });
  expect(kept.formerly).toMatchObject([{ project: { key: "SYS" }, name: null }]);
  // To Systems nothing gets through now, whatever grants it has.
  const open = { reach: () => true };
  const { delivery } = ask(app, "App/one", "discussions", { id }, open).discussion.messages[2];
  expect(delivery).toMatchObject([{ to: { name: "Systems" }, state: "queued" }]);
  const only = { reach: (_: string, project: string) => project === sys };
  expect(
    ask(app, "App/one", "discussions", { id }, only).discussion.messages[2].delivery,
  ).toMatchObject([{ to: { name: "Systems" }, state: "unavailable" }]);
  // It cannot be ended twice, and starts anew from where it is shared again.
  expect(own(app, id, { type: "unshare", share: first }).ok).toBe(false);
  share(id, sys, { from: null });
  expect(read(sys, "Systems/one", id).discussion).toMatchObject({
    messages: [],
    shared: { hidden: 3 },
  });
  expect(store.discussions(app)[0]?.map((e) => e.type)).toEqual([
    "start",
    "share",
    "share",
    "reply",
    "unshare",
    "reply",
    "share",
  ]);
});

test("only the owner or full access shares, and a guest cannot pass it on (PH-14)", async () => {
  const h = await hub();
  const { app, sys, fly, pay, ask, say, start, own, get } = h;
  const id = start();
  const to = (project: string) => ({
    type: "share",
    guest: { project, name: null },
    from: id,
    seen: 1,
  });
  const before = [app, sys, fly, pay].map((p) => get(p).revision);
  expect(say(app, "App/one", id, to(sys))).toMatchObject({
    ok: false,
    reason: "forbidden",
    why: expect.stringContaining("full access"),
  });
  const full = { full: true };
  const shared = say(app, "Lead/one", id, to(sys), full);
  expect(shared).toMatchObject({ ok: true, shared: { with: [{ project: { key: "SYS" } }] } });
  // Not from the guest's side, not to itself, not to a project that is not there.
  expect(say(sys, "Lead/one", id, to(fly), full).ok).toBe(false);
  expect(own(sys, id, to(fly)).ok).toBe(false);
  expect(own(app, id, to(app)).ok).toBe(false);
  expect(own(app, id, to(uuid())).ok).toBe(false);
  expect(own(pay, id, to(pay)).ok).toBe(false);
  expect(own(app, id, { ...to(fly), from: uuid() }).ok).toBe(false);
  const [open] = ask(app, "Lead/one", "discussions", { id }, full).discussion.shared.with;
  expect(say(sys, "Systems/one", id, { type: "unshare", share: open.id }, full).ok).toBe(false);
  expect(say(app, "App/one", id, { type: "unshare", share: open.id })).toMatchObject({
    reason: "forbidden",
  });
  expect(say(app, "Lead/one", id, { type: "unshare", share: open.id }, full).ok).toBe(true);
  // A grant that can only read reads it, and no more. No project moved.
  own(app, id, { ...to(sys), seen: 3 });
  const reading = { write: false };
  expect(ask(sys, "Systems/one", "discussions", { id }, reading).ok).toBe(true);
  expect(say(sys, "Systems/one", id, { type: "acknowledge", message: id }, reading)).toMatchObject({
    ok: false,
    reason: "forbidden",
  });
  expect([app, sys, fly, pay].map((p) => get(p).revision)).toEqual(before);
});

test("nobody writes to other projects without knowing it (PH-14)", async () => {
  const { app, sys, say, read, start, reply, share, own } = await hub();
  const id = start();
  // Read while it was the project's own, and written after it was shared.
  expect(reply(app, "App/one", id, "For us only").ok).toBe(true);
  const stale = read(app, "App/one", id).discussion.revision;
  const link = share(id, sys);
  expect(reply(app, "App/one", id, "The key is under the mat")).toMatchObject({
    ok: false,
    reason: "audience",
    why: expect.stringContaining("shared with another project"),
  });
  expect(reply(app, "App/one", id, "x", { audience: "project" }).reason).toBe("audience");
  expect(own(app, id, { type: "reply", to: null, body: "x" }).reason).toBe("audience");
  const settle = { type: "resolve", text: "Both", rationale: "Simple" };
  expect(say(app, "App/one", id, { ...settle, seen: stale }).reason).toBe("changed");
  expect(JSON.stringify(read(sys, "Systems/one", id))).not.toContain("mat");
  expect(say(app, "App/one", id, { ...settle, seen: stale + 1 }).ok).toBe(true);
  const { resolution } = read(app, "App/one", id).discussion;
  const reopen = { type: "reopen", resolution: resolution.id, reason: "Not so" };
  expect(say(app, "App/one", id, reopen).reason).toBe("audience");
  expect(say(app, "App/one", id, { ...reopen, audience: "shared" }).ok).toBe(true);
  // Fewer readers than expected are no surprise.
  own(app, id, { type: "unshare", share: link });
  expect(reply(app, "App/one", id, "Back to us", { audience: "shared" }).ok).toBe(true);
});

test("agents of one name in two projects are two readers (PH-14)", async () => {
  const h = await hub();
  const { app, sys, ask, say, read, start, reply, share } = h;
  const id = start({ kind: "update", to: null, subject: "Bus moved", body: "It is CAN now" });
  share(id, sys);
  const feed = (project: string, who: string) =>
    ask(project, who, "feed").discussions.map((n: Reply) => `${n.kind} ${n.by.name}`);
  // The invitation is news once, until the reader has been given something of it.
  const [invited] = ask(sys, "App/x", "feed").discussions;
  expect(invited).toMatchObject({
    kind: "shared",
    state: "info",
    by: { kind: "Owner" },
    link: `hub:discussion/${id}/${id}`,
  });
  expect(feed(sys, "App/x")).toEqual(["shared Owner"]);
  read(sys, "App/x", id);
  expect(feed(sys, "App/x")).toEqual([]);
  expect(ask(sys, "Other/x", "feed").discussions).toHaveLength(1);
  const { event } = ask(sys, "Other/x", "feed").discussions[0];
  expect(ask(sys, "Other/x", "acknowledge", { id, event })).toMatchObject({ ok: true });
  expect(feed(sys, "Other/x")).toEqual([]);
  // The namesake in the other project is not whoever started it.
  const sent = reply(sys, "App/x", id, "@App, since when?", { audience: "shared" });
  expect(sent.ok).toBe(true);
  expect(feed(app, "App/one")).toEqual(["mention App"]);
  expect(feed(sys, "App/x")).toEqual([]);
  // What one has read, seen or follows says nothing about the other.
  const about = (project: string, who: string) => ask(project, who, "discussions").discussions[0];
  expect(about(app, "App/one").unread).toBe(0);
  say(sys, "App/x", id, { type: "watch", how: "mute" });
  expect(about(sys, "App/x").watch).toBe("mute");
  expect(about(app, "App/one").watch).toBeUndefined();
  const both = { reach: () => true };
  expect(ask(app, "App/one", "discussions", { id }, both).discussion.messages).toMatchObject([
    { by: { name: "App", participant: 1 } },
    { by: { name: "App", participant: 2, project: { key: "SYS" } } },
  ]);
  // A message to someone in another project says how far it got there.
  const third = reply(app, "App/one", id, "Since May", {
    to: sent.message.id,
    audience: "shared",
  });
  const state = (more: Reply) =>
    ask(app, "App/one", "discussions", { id }, more).discussion.messages[2].delivery;
  const there = { reach: (_: string, project: string) => project === sys };
  expect(state(there)).toEqual([
    {
      to: { kind: "Agent", name: "App", project: { key: "SYS", title: "Air data" } },
      state: "queued",
    },
  ]);
  expect(state({ reach: (_: string, p: string) => p === app })).toMatchObject([
    { state: "unavailable" },
  ]);
  read(sys, "App/x", id);
  expect(state(there)).toMatchObject([{ state: "delivered" }]);
  ask(sys, "App/x", "acknowledge", { id, event: `reply@${third.message.id}` });
  say(sys, "App/x", id, { type: "acknowledge", message: third.message.id });
  expect(state(there)).toMatchObject([{ state: "acknowledged" }]);
});

test("a cursor from before the sharing leads to all of it, in order and once (PH-14)", async () => {
  const h = await hub();
  const { app, sys, ask, say, start, reply, share, write } = h;
  const own = say(sys, "Systems/one", null, {
    type: "start",
    kind: "update",
    subject: "Ours",
    body: "First",
    to: null,
    audience: "project",
  });
  const old = ask(sys, "Systems/one", "discussions").cursor as string;
  const id = start();
  for (let i = 0; i < 30; i++) reply(app, "App/one", id, `Before ${i}`);
  // Nothing of it shows before it is shared, not even that something was written.
  expect(ask(sys, "Systems/one", "discussions", { after: old })).toMatchObject({
    changes: [],
    cursor: old,
  });
  const from = reply(app, "App/one", id, "For you").message.id as string;
  share(id, sys, { from });
  const theirs = write(app, { type: "create", fields: { kind: "Issue", title: "Hidden work" } });
  say(app, "App/one", id, { type: "link", item: theirs });
  const news = ask(sys, "Systems/one", "discussions", { after: old });
  expect(news.changes).toMatchObject([
    { type: "reply", number: 32, body: "For you" },
    { type: "share", with: { project: { key: "SYS" }, name: null } },
  ]);
  expect(news).toMatchObject({ more: false });
  // The link to work that is not theirs moves nothing for them.
  expect(news.cursor).toBe(news.changes[1].id);
  expect(ask(sys, "Systems/one", "discussions", { after: news.cursor }).changes).toEqual([]);
  // Many more, with pages, each once and in the order written.
  for (let i = 0; i < 30; i++) {
    reply(app, "App/one", id, `After ${i}`, { audience: "shared" });
    if (i % 10 === 0)
      say(sys, "Systems/one", own.discussion, { type: "reply", to: null, body: `Own ${i}` });
  }
  const got: string[] = [];
  for (let cursor = news.cursor as string, more = true; more; ) {
    const page = ask(sys, "Systems/one", "discussions", { after: cursor });
    got.push(...page.changes.map((c: Reply) => c.body));
    ({ cursor, more } = page);
  }
  expect(got).toHaveLength(33);
  expect(got.slice(0, 3)).toEqual(["After 0", "Own 0", "After 1"]);
  // The whole history from the start, in pages with much that is not shown.
  const all = ask(sys, "Systems/one", "discussions", { after: "start" });
  expect(all.changes.slice(0, 2)).toMatchObject([{ body: "First" }, { body: "For you" }]);
  expect(all.changes).toHaveLength(25);
});

test("someone with full access has it once in the queue, and the owner once on Now (PH-14)", async () => {
  const h = await hub();
  const { app, sys, start, share, store, desk, own } = h;
  const id = start({ to: { kind: "Owner" }, body: "Which one, @Lead?" });
  share(id, sys);
  const full = { projectId: undefined, full: true };
  expect(h.ask(app, "Lead/one", "queue", {}, full).asked).toMatchObject([
    { projectId: app, event: `mention@${id}` },
  ]);
  // Both projects are looked at, since each has a discussion of its own.
  h.reply(sys, "Systems/one", id, "Hm", { audience: "shared" });
  h.say(sys, "Systems/one", null, {
    type: "start",
    kind: "update",
    subject: "Ours",
    body: "Filtered now",
    to: null,
    audience: "project",
  });
  const waits = () => discussionsWaiting.parse(waitingForOwner(store, store.discussedProjects()));
  expect(waits()).toMatchObject([{ projectId: app, discussion: id }]);
  // Opened on either page it is seen, and the owner can answer from there.
  desk({ type: "seen", projectId: sys, discussion: id, revision: 2 });
  desk({ type: "watch", projectId: sys, discussion: id, how: "follow" });
  for (const projectId of [app, sys])
    expect(desk({ type: "read", projectId })).toMatchObject({
      kept: {
        receipts: expect.arrayContaining([expect.objectContaining({ entry: id, reader: "owner" })]),
        watches: [{ discussion: id }],
      },
    });
  expect(
    own(sys, id, {
      ...{ type: "reply", to: null, body: "CAS", answer: true, seen: 3, audience: "shared" },
    }).ok,
  ).toBe(true);
  expect(waits()).toEqual([]);
  // An agent's message from the other project says so on Now.
  h.reply(sys, "Systems/one", id, "@Owner, sure?", { audience: "shared" });
  expect(waits()).toMatchObject([{ who: "Systems from Air data" }]);
});

test("a restart keeps it, an export names it only where it belongs, and schema 33 converts nothing (PH-14)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-share-"));
  const path = join(dir, "catalog.sqlite");
  try {
    const h = await hub(path);
    const { app, sys } = h;
    const id = h.start();
    const before = h.store.discussions(app);
    h.store.close();
    // As schema 32 left it.
    const db = new DatabaseSync(path);
    db.exec("DROP INDEX discussion_share; PRAGMA user_version=32");
    db.close();
    const store = (await bench(path)).store;
    expect(store.discussions(app)).toEqual(before);
    const seen = store.discussions(app, id)[0]?.at(-1)?.revision;
    const wrote = discussionDesk(store)({
      type: "write",
      command: {
        requestId: uuid(),
        projectId: app,
        discussion: id,
        action: { type: "share", guest: { project: sys, name: "Systems" }, from: id, seen },
      },
    });
    expect(wrote.ok).toBe(true);
    store.close();
    const again = new DatabaseSync(path);
    expect(again.prepare("PRAGMA user_version").get()?.user_version).toBe(45);
    again.close();
    const back = await bench(path);
    expect(
      back.ask(sys, "Systems/one", "discussions", { id }, { full: false }).discussion.messages,
    ).toHaveLength(1);
    back.store.close();
    const out = join(dir, "export");
    await exportCatalog(dir, out);
    const markdown = readdirSync(out).find((n) => n.endsWith(".md")) as string;
    const sections = readFileSync(join(out, markdown), "utf8").split(/^## /m);
    const [ours, others] = [
      sections.filter((s) => s.includes("airspeed")),
      sections.filter((s) => !s.includes("airspeed")),
    ];
    expect(ours).toHaveLength(1);
    expect(ours[0]).toContain("shared with Air data, Systems only, from #1 · Owner");
    expect(others.join("")).not.toContain(id);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sharing again replaces the one before, and names compare without case (PH-14)", async () => {
  const { app, sys, read, start, reply, share, store, ask } = await hub();
  const id = start();
  const second = reply(app, "App/one", id, "Second").message.id as string;
  share(id, sys, { name: "Systems", from: null });
  at(1);
  share(id, sys, { name: "SYSTEMS", from: second });
  const d = readDiscussion(store.discussions(app)[0] ?? []);
  expect(d.shares).toMatchObject([
    { ended: { how: "replaced" } },
    { name: "SYSTEMS", since: 2, ended: null },
  ]);
  expect(read(sys, "systems/one", id).discussion.messages).toMatchObject([{ number: 2 }]);
  // Two that both hold give what the wider one gives.
  share(id, sys, { from: null });
  expect(read(sys, "Systems/one", id).discussion.messages).toMatchObject([{ number: 2 }]);
  expect(read(sys, "Intern/one", id).discussion.messages).toEqual([]);
  expect(seenFrom(d, { project: sys, name: "Intern" })).toBeNull();
  expect(ask(sys, "Intern/one", "discussions").discussions).toMatchObject([{ messages: 0 }]);
});

test("a cursor is known only to who could read its entry (PH-14)", async () => {
  const { app, sys, get, start, reply, share, own, ask } = await hub();
  const id = start();
  const before = reply(app, "App/one", id, "Only for us").message.id;
  const from = reply(app, "App/one", id, "For Systems").message.id;
  const sharing = share(id, sys, { name: "Systems", from });
  const later = reply(app, "App/one", id, "Still here", { audience: "shared" }).message.id;
  const since = (who: string, after: string) => ask(sys, who, "discussions", { after });
  const rewound = { ok: false, cause: "rewound" };
  // An earlier message, the discussion itself, and another agent of the same project.
  expect(since("Systems/x", before)).toMatchObject(rewound);
  expect(since("Systems/x", id)).toMatchObject(rewound);
  for (const after of [id, before, from, sharing, later])
    expect(since("Other/x", after)).toMatchObject(rewound);
  expect(since("Systems/x", from).changes.map((c: Reply) => c.type)).toEqual(["share", "reply"]);
  // The last place someone had read stays good after the end. A later one is unknown.
  own(app, id, { type: "unshare", share: sharing });
  const after = reply(app, "App/one", id, "Among us again").message.id;
  expect(since("Systems/x", later)).toMatchObject({ ok: true, changes: [], more: false });
  expect(since("Systems/x", after)).toMatchObject(rewound);
  // What another project links or creates is not known at home either.
  own(app, id, { type: "share", guest: { project: sys, name: null }, from: id });
  const work = { expectedRevision: get(sys).revision, fields: { kind: "Issue", title: "Publish" } };
  const item = own(sys, id, { type: "followUp" }, work).id;
  expect(ask(app, "App/one", "discussions", { after: item })).toMatchObject(rewound);
  expect(since("Other/x", item)).toMatchObject({ ok: true, changes: [] });
});

test("a guest learns nothing of what came before, in any reply (PH-14)", async () => {
  const h = await hub();
  const { app, sys, fly, store, ask, read, start, reply, say, own, share, desk } = h;
  const id = start();
  const early = reply(app, "App/one", id, "Secret one").message.id;
  own(app, id, { type: "acknowledge", message: early });
  const seen = read(app, "App/one", id).discussion.revision;
  const settle = { type: "resolve", rationale: "Because", seen };
  const settled = own(app, id, { ...settle, text: "Indicated" });
  expect(settled).toMatchObject({ ok: true });
  const first = settled.id;
  const flight = share(id, fly);
  own(app, id, { type: "unshare", share: flight });
  const from = reply(app, "App/one", id, "Now for Systems", { to: early }).message.id;
  share(id, sys, { name: "Systems", from });
  const [entries = []] = store.discussions(app, id);
  const view = seenFrom(readDiscussion(entries), { project: sys, name: "Systems" });
  expect(view).toMatchObject({
    state: "resolved",
    resolution: null,
    resolutions: [],
    messages: [{ id: from, to: null }],
    guest: { project: sys, hidden: 2 },
  });
  expect(view?.shares).toHaveLength(1);
  const { changes } = ask(sys, "Systems/x", "discussions", { after: "start" });
  expect(changes.map((c: Reply) => c.type)).toEqual(["reply", "share"]);
  // It is settled, and whoever settles it anew has to know that.
  const anew = { ...settle, seen: seen + 5, text: "Calibrated" };
  expect(own(sys, id, anew)).toMatchObject({ ok: false, reason: "resolved" });
  expect(own(app, id, { ...anew, replaces: first })).toMatchObject({ ok: true });
  const last = ask(sys, "Systems/x", "discussions", { after: "start" }).changes.at(-1);
  expect(last).toMatchObject({ type: "resolve", replaces: null });
  expect(JSON.stringify([changes, last])).not.toMatch(new RegExp(`${first}|${early}|Flight`));
  // The owner's page there shows what was shared with one agent, and writes in it.
  expect(desk({ type: "read", projectId: sys })).toMatchObject({ shared: [{ projectId: app }] });
  const more = { type: "reply", to: null, body: "I agree", audience: "shared" };
  expect(own(sys, id, more)).toMatchObject({ ok: true });
  expect(own(fly, id, more)).toMatchObject({ ok: false, reason: "conflict" });
  expect(ask(fly, "Pilot/x", "discussions", { id, after: "start" })).toMatchObject({
    reason: "unavailable",
  });
  expect(say(fly, "Pilot/x", id, more)).toMatchObject({ ok: false, reason: "unavailable" });
});

test("an invitation is news only to who has nothing else of it (PH-14)", async () => {
  const { app, sys, fly, ask, say, start, reply, share } = await hub();
  const id = start();
  const mine = share(id, sys);
  const theirs = share(id, fly);
  const events = (project: string, who: string) =>
    ask(project, who, "feed", { mine: true }).discussions.map((n: Reply) => n.event);
  // Whoever is asked has the question, and no invitation beside it.
  expect(events(sys, "Systems/x")).toEqual([`question@${id}`]);
  // Each project has its own.
  const [event] = events(fly, "Pilot/x");
  expect(event).toBe(`shared@${theirs}`);
  expect(events(sys, "Other/x")).toEqual([`shared@${mine}`]);
  // Whoever wrote without reading knows of it, and whoever mutes it wants none.
  expect(reply(sys, "Writer/x", id, "Me too", { audience: "shared" }).ok).toBe(true);
  expect(events(sys, "Writer/x")).toEqual([]);
  expect(say(sys, "Quiet/x", id, { type: "watch", how: "mute" }).ok).toBe(true);
  expect(events(sys, "Quiet/x")).toEqual([]);
  expect(ask(app, "Other/x", "feed", { mine: true }).discussions).toEqual([]);
});

test("a message goes only to who can read it where they are (PH-14)", async () => {
  const { app, sys, ask, start, reply, own, share } = await hub();
  // Someone in the app project has used that name before.
  start({ to: { kind: "Agent", name: "Other" } });
  const id = start({ body: "Which one, @Other?" });
  const sharing = share(id, sys, { name: "Systems" });
  const states = (projectId: string, who: string, n: number, open: string[]) => {
    const reach = (_: string, project: string) => open.includes(project);
    const { messages } = ask(projectId, who, "discussions", { id }, { reach }).discussion;
    return messages[n].delivery.map((d: Reply) => `${d.to.name} ${d.state}`);
  };
  // Both names are used in Air data only, and only one was given it.
  expect(states(app, "App/one", 0, [sys])).toEqual(["Systems queued", "Other unavailable"]);
  expect(states(app, "App/one", 0, [app])).toEqual(["Systems queued", "Other queued"]);
  const said = reply(sys, "Systems/x", id, "CAS", { audience: "shared" }).message.id;
  const back = { to: said, audience: "shared" };
  expect(reply(app, "App/one", id, "Thanks", back).ok).toBe(true);
  expect(states(app, "App/one", 2, [sys])).toEqual(["Systems queued"]);
  own(app, id, { type: "unshare", share: sharing });
  expect(states(app, "App/one", 2, [sys])).toEqual(["Systems unavailable"]);
  // What a namesake there has dealt with, the one here has not.
  share(id, sys);
  const asked = reply(sys, "Systems/x", id, "@App, sure?", { to: id, audience: "shared" });
  const event = `mention@${asked.message.id}`;
  expect(ask(sys, "App/x", "acknowledge", { id, event })).toMatchObject({ ok: true });
  expect(states(sys, "Systems/x", 3, [app])).toEqual(["App queued"]);
  // Nor is what the one here wrote, or was given, read by the one there.
  const unread = (project: string) =>
    ask(project, "App/y", "discussions").discussions.find((d: Reply) => d.id === id).unread;
  expect(unread(sys)).toBe(4);
  expect(unread(app)).toBe(1);
});

test("a discussion is shared fifty times at most (PH-14)", async () => {
  const { app, sys, start, own, share } = await hub();
  const id = start();
  for (let n = 1; n <= 50; n++) share(id, sys, { name: `Agent ${n}` });
  const guest = { project: sys, name: "One more" };
  expect(own(app, id, { type: "share", guest, from: null })).toMatchObject({
    ok: false,
    reason: "full",
  });
});

test("each project has its own room for linked work (PH-14)", async () => {
  const { app, sys, start, own, share, get, read } = await hub();
  const id = start();
  share(id, sys);
  const work = (project: string, title: string) =>
    own(
      project,
      id,
      { type: "followUp" },
      { expectedRevision: get(project).revision, fields: { kind: "Issue", title } },
    );
  for (let n = 1; n <= 50; n++) expect(work(sys, `Ours ${n}`).ok).toBe(true);
  expect(work(sys, "One more")).toMatchObject({ ok: false, reason: "full" });
  expect(read(app, "App/one", id).discussion.items ?? []).toEqual([]);
  expect(work(app, "Theirs").ok).toBe(true);
});

test("an invitation is for the one who is named, and once (PH-14)", async () => {
  const { app, sys, ask, start, read, share } = await hub();
  const id = start({ kind: "update", to: null });
  const news = (who: string) =>
    ask(sys, who, "feed").discussions.filter((d: Reply) => d.kind === "shared").length;
  share(id, sys, { name: "Systems" });
  expect(read(sys, "Systems/one", id).ok).toBe(true);
  expect(news("Systems/one")).toBe(0);
  // Another agent is let in: that is no news for the one who has read it.
  share(id, sys, { name: "Tester" });
  expect(news("Systems/one")).toBe(0);
  expect(news("Tester/one")).toBe(1);
  // Shared again with the same one, who still has what was read.
  share(id, sys, { name: "Systems" });
  expect(news("Systems/one")).toBe(0);
  expect(read(app, "App/one", id).ok).toBe(true);
});

test("a guest is not told whose outcome stands when it was not shared (PH-14)", async () => {
  const { app, sys, start, own, read, reply, share, say } = await hub();
  const id = start();
  own(app, id, { type: "resolve", text: "Knots", rationale: "We agreed", seen: 1 });
  const later = reply(app, "App/one", id, "For the others").message.id;
  share(id, sys, { from: later });
  const { revision } = read(sys, "Systems/one", id).discussion;
  expect(
    say(sys, "Systems/one", id, {
      type: "resolve",
      text: "Metres",
      rationale: "Ours",
      seen: revision,
    }),
  ).toMatchObject({ ok: false, reason: "resolved" });
});
