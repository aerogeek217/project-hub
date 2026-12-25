import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { discussionDesk, waitingForOwner } from "../packages/core/discussionDesk";
import { readDiscussion } from "../packages/core/discussions";
import { owner as me } from "../packages/core/issuePanel";
import { openCatalog } from "../packages/sqlite";
import { at, bench, type Reply, setClock, uuid } from "./timed";

/*
 * What a session hears of an issue as it reports on it, whom a move tells, and who settles what is
 * the owner's (B150, W28, ADR 0079).
 */
setClock();
async function talk(path?: string) {
  const b = await bench(path);
  const { p, ask, store } = b;
  const say = (who: string, action: object, discussion?: string, more: object = {}) =>
    ask(p, who, "discuss", { ...(discussion ? { discussion } : {}), action }, more);
  const feed = (who: string) => ask(p, who, "feed", { mine: true }).discussions as Reply[];
  const command = (action: object, discussion: string | null = null) => {
    const one = { requestId: uuid(), projectId: p, discussion, action };
    return {
      id: one.requestId,
      ...discussionDesk(store as never)({ type: "write", command: one }),
    };
  };
  /** The owner writes in the window. */
  const mine = (action: object, discussion: string | null = null) => {
    const { id, ok } = command(action, discussion);
    expect(ok).toBe(true);
    return id;
  };
  const progress = (who: string, id: string, more: object = {}) =>
    ask(p, who, "progress", { id, note: "On" }, more);
  const project = (title: string, key: string) =>
    store.save({
      ...{ version: 2, requestId: uuid(), expectedRevision: 0 },
      fields: { title, key },
    }).id;
  const waits = () =>
    waitingForOwner(store as never, store.discussedProjects()).map((w) => [w.line, w.item]);
  return { ...b, say, feed, mine, command, progress, project, waits };
}
const asks = (item: string | null, body: string, more: object = {}) => ({
  ...{ type: "start", kind: "question", body },
  ...(item ? { item } : { subject: body, to: null, audience: "project" }),
  ...more,
});
const remark = (item: string, body: string, more: object = {}) => ({
  ...{ type: "start", item, body },
  ...more,
});
const topic = (body: string, more: object = {}) => ({
  ...{ type: "start", kind: "update", subject: body, body, to: null, audience: "project" },
  ...more,
});
const reply = (body: string, more: object = {}) => ({ type: "reply", to: null, body, ...more });
const [owner, agent] = [{ kind: "Owner" }, (name: string) => ({ kind: "Agent", name })];
const move = (item: string | null) => ({ type: "move", item });
/** All that some rows say, one after the other. */
const words = (rows: Reply[] = []) =>
  rows.flatMap((r) => [
    ...(r.body === undefined ? [] : [r.body]),
    ...(r.also ?? []).map((one: Reply) => one.body),
  ]);
const heard = (r: Reply) => words(r.said);

test("a thread in which something waits still brings what is written there later (B150)", async () => {
  const b = await talk();
  const { p, say, mine, progress, feed } = b;
  const id = b.issue("Rear cover");
  b.ask(p, "Builder/x", "claim", { id });
  const threads = [1, 2, 3, 4].map((n) => {
    at(n);
    return mine(asks(id, `Question ${n}?`));
  });
  at(5);
  expect([...heard(progress("Builder/x", id)), ...heard(progress("Builder/x", id))]).toEqual(
    [1, 2, 3, 4].map((n) => `Question ${n}?`),
  );
  expect(progress("Builder/x", id)).not.toHaveProperty("said");
  at(6);
  // Three things in the fourth, which come in one row.
  mine(reply("The left one."), threads[3]);
  mine(reply("And stop using brass."), threads[3]);
  say("App/one", reply("I have steel."), threads[3]);
  const { said, ...rest } = progress("Builder/x", id);
  expect(rest).not.toHaveProperty("moreSaid");
  expect(said).toMatchObject([
    {
      ...{ discussion: threads[3], subject: "Question 4?", body: "The left one." },
      ...{ by: owner, count: 3, unread: 0 },
      also: [
        { body: "And stop using brass.", by: owner },
        { body: "I have steel.", by: { kind: "Agent", name: "App" } },
      ],
    },
  ]);
  expect(progress("Builder/x", id)).not.toHaveProperty("said");
  // The feed does the same for one that goes by that.
  const two = b.issue("Front cover");
  b.ask(p, "Reader/r", "claim", { id: two });
  const more = [1, 2, 3, 4].map((n) => {
    at(6 + n);
    return mine(asks(two, `Another ${n}?`));
  });
  for (let n = 0; n < 4; n++) feed("Reader/r");
  mine(reply("Forget that one."), more[3]);
  say("App/one", reply("Good."), more[3]);
  const row = feed("Reader/r").find((r) => r.discussion === more[3]);
  expect(row).toMatchObject({ body: "Forget that one.", by: owner, also: [{ body: "Good." }] });
  expect(row?.unread).toBe(0);
  expect(words(feed("Reader/r"))).toEqual([]);
});

test("after a mention, later words in that thread arrive as well (B150)", async () => {
  const b = await talk();
  const id = b.issue("Rear cover");
  b.ask(b.p, "Builder/x", "claim", { id });
  const { discussion } = b.say("App/one", remark("DE-1", "@Builder which hinge?"));
  expect(heard(b.progress("Builder/x", id))).toEqual(["@Builder which hinge?"]);
  at(1);
  b.say("App/one", reply("Take the left one."), discussion);
  b.say("App/one", reply("@Builder and no brass."), discussion);
  expect(heard(b.progress("Builder/x", id))).toEqual([
    "Take the left one.",
    "@Builder and no brass.",
  ]);
  expect(b.progress("Builder/x", id)).not.toHaveProperty("said");
});

test("whoever begins hears what was written before, however they were given the work (B150)", async () => {
  const b = await talk();
  const { p, mine } = b;
  const id = b.issue("Rear cover");
  const two = b.issue("Front cover");
  for (const one of [id, two]) b.ask(p, "Builder/x", "claim", { id: one });
  at(1);
  mine(remark(id, "Use the blue one."));
  mine(remark(two, "Use the red one."));
  at(2);
  b.ask(p, "Builder/x", "handoff", { id, note: "Yours", recipient: "Other", kind: "Agent" });
  b.ask(p, "Builder/x", "release", { id: two });
  const { kind, title } = b.item(two) as Reply;
  const fields = { kind, title };
  b.write(p, { type: "edit", id: two, fields: { ...fields, assignee: agent("Other") } });
  at(3);
  const claim = (one: string) => b.ask(p, "Other/o", "claim", { id: one });
  expect([heard(claim(id)), heard(claim(two))]).toEqual([
    ["Use the blue one."],
    ["Use the red one."],
  ]);
  // Not a second time for the one that takes it again.
  at(4);
  b.ask(p, "Other/o", "release", { id });
  at(5);
  mine(remark(id, "While nobody had it."));
  at(6);
  expect(heard(claim(id))).toEqual(["While nobody had it."]);
});

test("what doesn't fit comes with the next reports, the owner's words first (B150)", async () => {
  const b = await talk();
  const { p, say, mine, progress } = b;
  const id = b.issue("Rear cover");
  for (let n = 1; n <= 3; n++) {
    at(n);
    say("App/one", asks("DE-1", `Question ${n}?`));
  }
  for (let n = 1; n <= 4; n++) {
    at(3 + n);
    say("App/one", remark("DE-1", `Remark ${n}`));
  }
  at(8);
  mine(remark(id, "Don't touch the left side."));
  at(9);
  const first = b.ask(p, "Builder/x", "claim", { id });
  expect([heard(first), first.moreSaid]).toEqual([
    ["Don't touch the left side.", "Question 1?", "Question 2?"],
    5,
  ]);
  const second = progress("Builder/x", id);
  expect([heard(second), second.moreSaid]).toEqual([["Question 3?", "Remark 1", "Remark 2"], 2]);
  const third = progress("Builder/x", id);
  expect([heard(third), third.moreSaid]).toEqual([["Remark 3", "Remark 4"], undefined]);
  expect(progress("Builder/x", id)).not.toHaveProperty("said");
});

test("a move tells whoever has the issue once, and nobody else (B150)", async () => {
  const b = await talk();
  const { p, say, mine, progress, feed } = b;
  const id = b.issue("Rear cover");
  b.issue("Front cover");
  b.ask(p, "Builder/x", "claim", { id });
  at(1);
  // There and back before they report.
  const away = mine(remark(id, "Use steel, not brass."));
  say("Lead/l", move("DE-2"), away);
  at(2);
  say("Lead/l", move("DE-1"), away);
  at(3);
  expect(heard(progress("Builder/x", id))).toEqual(["Use steel, not brass."]);
  say("Lead/l", move(null), away);
  say("Lead/l", move("DE-1"), away);
  expect(progress("Builder/x", id)).not.toHaveProperty("said");
  // One long topic is one short row, and that is all of it.
  const old = say("App/one", topic("Hinges")).discussion;
  for (let n = 1; n <= 20; n++) say("Nav/z", reply(`Long ago ${n}. ${"Word ".repeat(50)}`), old);
  // One it has read already, and one that is closed.
  const read = say("App/one", topic("Known")).discussion;
  b.ask(p, "Builder/x", "discussions", { id: read });
  const closed = say("App/one", asks(null, "Which screw?")).discussion;
  mine({ type: "resolve", text: "The short one.", rationale: "It fits", seen: 1 }, closed);
  // One that named an agent once.
  const named = say("App/one", topic("For Nav", { to: agent("Nav") })).discussion;
  say("App/one", reply("@Nav have a look."), named);
  b.ask(p, "Nav/z", "discussions", { after: "start" });
  b.ask(p, "Builder/x", "discussions", { id: named });
  at(4);
  const before = feed("Nav/z").length;
  for (const one of [old, read, closed, named]) say("Lead/l", move("DE-1"), one);
  at(5);
  const { said, moreSaid } = progress("Builder/x", id);
  expect(said.map((r: Reply) => r.subject)).toEqual(["Hinges"]);
  expect(moreSaid).toBeUndefined();
  expect(said[0].count).toBe(21);
  expect(said[0].unread).toBe(21 - words(said).length);
  expect(JSON.stringify(said).length).toBeLessThan(2100);
  for (let n = 0; n < 3; n++) expect(progress("Builder/x", id)).not.toHaveProperty("said");
  expect(feed("Nav/z").length).toBeLessThanOrEqual(before);
  expect(feed("Other/o")).toEqual([]);
  // What is written in it from then on is heard as anything there.
  at(6);
  say("Nav/z", reply("Still true."), old);
  expect(heard(progress("Builder/x", id))).toEqual(["Still true."]);
});

test("a question is only the owner's to settle while they have the issue (B150)", async () => {
  const b = await talk();
  const { p, say, mine, waits } = b;
  const id = b.write(p, {
    type: "create",
    fields: { kind: "Issue", title: "Rear cover", assignee: me },
  });
  b.issue("Front cover");
  const { discussion, to } = say("App/one", asks("DE-1", "May I delete the old mould?"));
  expect(to).toEqual(owner);
  const still = [["May I delete the old mould?", { id, key: "DE-1" }]];
  expect(waits()).toMatchObject(still.map(([line]) => [line, expect.anything()]));
  for (const who of ["App/one", "Lead/l"]) {
    const said = say(who, reply("Yes, go on.", { answer: true }), discussion);
    expect(said).toMatchObject({ ok: true, answered: false, state: "open" });
    expect(said.says).toContain("Only the owner answers");
    expect(
      say(who, { type: "resolve", text: "Yes", rationale: "So", seen: 9 }, discussion),
    ).toEqual(expect.objectContaining({ ok: false }));
    expect(say(who, move("DE-2"), discussion)).toMatchObject({ ok: false, reason: "owner" });
    expect(waits()).toHaveLength(1);
  }
  const d = () => readDiscussion(b.store.discussions(p, discussion)[0] as never);
  expect(d().messages.map((m) => m.answer)).toEqual([false, false, false]);
  mine(reply("No, keep it.", { answer: true, seen: d().revision }), discussion);
  expect(waits()).toEqual([]);
  expect(d().answered).toBe(true);
  // An agent has it now, so agents settle it between them.
  const { discussion: next } = say("App/one", asks("DE-2", "Metric?"));
  expect(say("Nav/z", reply("Yes.", { answer: true }), next)).toMatchObject({ answered: true });
  expect(say("Nav/z", reply("Yes.", { answer: true }), next)).not.toHaveProperty("says");
});

test("Hub's advice on a topic doesn't say whether another project has a prefix (B150)", async () => {
  const b = await talk();
  b.issue("Rear cover");
  b.project("Hidden", "BUY");
  const gone = b.project("Gone", "GON");
  b.store.remove(gone);
  const advice = (body: string) =>
    !!b.say("App/one", topic(body), undefined, { full: false }).onlyAbout;
  expect(advice("DE-1 rattles")).toBe(true);
  for (const key of ["BUY-7", "GON-1", "ZZZ-7"]) expect(advice(`DE-1 and ${key}`), key).toBe(false);
});

test("inspect says how a topic ended, and from which project somebody writes (B150)", async () => {
  const b = await talk();
  const { p, say, mine } = b;
  const other = b.project("Other", "OT");
  const id = b.issue("Rear cover");
  const { discussion } = say("App/one", asks("DE-1", "Blue or red?"));
  mine(
    { type: "share", guest: { project: other, name: null }, from: discussion, seen: 1 },
    discussion,
  );
  at(1);
  const guest = { full: false, client: "guest/z" };
  const theirs = { discussion, action: { ...reply("Stop."), audience: "shared" } };
  expect(b.ask(other, "Lead/z", "discuss", theirs, guest).ok).toBe(true);
  at(2);
  say("Lead/l", reply("Wait.", { audience: "shared" }), discussion);
  at(3);
  mine({ type: "resolve", text: "Red.", rationale: "It sells", seen: 4 }, discussion);
  const { latest, open } = b.ask(p, "Builder/x", "inspect", { id }).talk;
  expect(open).toEqual([]);
  expect(latest).toMatchObject([
    { by: { name: "Lead", project: { key: "OT", title: "Other" } }, body: "Stop." },
    { by: { name: "Lead" }, body: "Wait." },
    { by: owner, body: "Red.", outcome: true },
  ]);
  expect(latest[1].by).not.toHaveProperty("project");
});

test("what another session of the same name read doesn't silence the one at work (B150)", async () => {
  const b = await talk();
  const { p, mine } = b;
  const id = b.issue("Rear cover");
  const x = { client: "g1/x" };
  b.ask(p, "Builder/x", "claim", { id }, x);
  at(1);
  mine(remark(id, "Use the blue one."));
  // Another session of the grant, one of another grant, and what such a one writes itself.
  for (const client of ["g1/y", "g2/z"]) {
    b.ask(p, "Builder/y", "feed", {}, { client });
    b.ask(p, "Builder/y", "inspect", { id }, { client });
  }
  at(2);
  b.say("Builder/y", remark("DE-1", "The port is 4001 now."), undefined, { client: "g2/z" });
  expect(heard(b.progress("Builder/x", id, x))).toEqual([
    "Use the blue one.",
    "The port is 4001 now.",
  ]);
  expect(b.progress("Builder/x", id, x)).not.toHaveProperty("said");
  // Its own words it knows.
  b.say("Builder/x", remark("DE-1", "Done with the left."), undefined, x);
  expect(b.progress("Builder/x", id, x)).not.toHaveProperty("said");
  // What it read itself, in whatever way, isn't said again.
  at(3);
  mine(remark(id, "And the short screws."));
  expect(b.ask(p, "Builder/x", "inspect", { id }, x).talk.latest.at(-1).body).toContain("short");
  expect(b.progress("Builder/x", id, x)).not.toHaveProperty("said");
});

test("Hub opens also when what old sessions were given can't be cleared away (B150)", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "hub-tidy-")), "catalog.sqlite");
  const b = await talk(path);
  const id = b.issue("Rear cover");
  b.ask(b.p, "Builder/x", "claim", { id });
  b.mine(remark(id, "Use the left one."));
  b.progress("Builder/x", id);
  b.store.close();
  const file = new DatabaseSync(path);
  const given = () =>
    file
      .prepare("SELECT count(*) AS n FROM discussion_receipt WHERE reader LIKE 'session:%'")
      .get();
  expect(given()).toEqual({ n: 1 });
  file.exec(
    "CREATE TRIGGER full BEFORE DELETE ON discussion_receipt BEGIN SELECT RAISE(ABORT, 'full'); END",
  );
  at(60 * 24 * 40);
  (await openCatalog(path)).close();
  expect(given()).toEqual({ n: 1 });
  file.exec("DROP TRIGGER full");
  (await openCatalog(path)).close();
  expect(given()).toEqual({ n: 0 });
  file.close();
});

test("a report that is sent again gets the same words again (B150)", async () => {
  const b = await talk();
  const id = b.issue("Rear cover");
  b.ask(b.p, "Builder/x", "claim", { id });
  b.mine(remark(id, "Use the blue one."));
  const [requestId, expectedRevision] = [uuid(), b.get(b.p).revision];
  const send = () =>
    b.ask(b.p, "Builder/x", "progress", { id, note: "On", expectedRevision }, { requestId });
  const first = send();
  expect(heard(first)).toEqual(["Use the blue one."]);
  expect(send()).toMatchObject({ ok: true, said: first.said });
  expect(b.progress("Builder/x", id)).not.toHaveProperty("said");
});

test("what a report says stays short, whatever is in it (B150)", async () => {
  const b = await talk();
  const { p, say, mine } = b;
  const id = b.issue("Rear cover");
  for (let n = 0; n < 12; n++) b.issue(`Another ${n}`);
  const others = Array.from({ length: 12 }, (_, n) =>
    b.project(
      `Project ${n} ${"long name ".repeat(12)}`,
      `O${String.fromCharCode(65 + (n % 26))}${n}`,
    ),
  );
  b.ask(p, "Builder/x", "claim", { id });
  for (let n = 1; n <= 4; n++) {
    at(n);
    const d = say("App/one", asks("DE-1", '"\n\u{1F600}'.repeat(1900))).discussion;
    for (let k = 2; k <= 13; k++) say("App/one", { type: "link", item: `DE-${k}` }, d);
    say("App/one", { type: "resolve", text: "t\n".repeat(1900), rationale: "r", seen: 13 }, d);
    const { resolution } = b.ask(p, "App/one", "discussions", { id: d }).discussion;
    say(
      "App/one",
      { type: "reopen", resolution: resolution.id, reason: `${'"\n'.repeat(1900)}q` },
      d,
    );
    others.forEach((project) => {
      const { revision } = readDiscussion(b.store.discussions(p, d)[0] as never);
      mine({ type: "share", guest: { project, name: null }, from: d, seen: revision }, d);
    });
    for (let k = 0; k < 9; k++)
      say("App/one", reply(`${k} ${'"\n'.repeat(1900)}`, { audience: "shared" }), d);
  }
  at(9);
  let reports = 0;
  for (let more: Reply = b.progress("Builder/x", id); more.said; reports++) {
    expect(JSON.stringify(more.said).length).toBeLessThanOrEqual(4000);
    more = b.progress("Builder/x", id);
  }
  expect(reports).toBeGreaterThan(4);
  const { discussions } = b.ask(p, "Other/o", "feed");
  expect(JSON.stringify(discussions).length).toBeLessThan(25 * 2500);
});

test("agents move a topic only so often, and a move makes no answer too old (B150)", async () => {
  const b = await talk();
  const { say, command } = b;
  b.issue("Rear cover");
  const { discussion } = say("App/one", asks("DE-1", "Which?", { to: owner }));
  let taken = 0;
  for (let n = 0; n < 30; n++)
    if (say("Lead/l", move(n % 2 ? "DE-1" : null), discussion).ok) taken++;
  expect(taken).toBe(20);
  const last = say("Lead/l", move(null), discussion);
  expect(last).toMatchObject({ ok: false });
  expect(last.why).toMatch(/^Agents have moved this topic 20 times/);
  // The owner can, and what they had open when it moved is as they read it.
  expect(command(move(null), discussion).ok).toBe(true);
  const close = { type: "resolve", text: "The left.", rationale: "So", seen: 1 };
  expect(command(close, discussion)).toMatchObject({ ok: true });
});

test("a guest sees nothing of a move, and moves nothing (B150)", async () => {
  const b = await talk();
  const { p, say, mine } = b;
  const other = b.project("Other", "OT");
  const lid = b.write(other, { type: "create", fields: { kind: "Issue", title: "Lid" } });
  b.issue("Rear cover");
  const { discussion } = say("App/one", topic("Seals"));
  mine(
    { type: "share", guest: { project: other, name: null }, from: discussion, seen: 1 },
    discussion,
  );
  const guest = { full: false };
  const { cursor } = b.ask(other, "Nav/z", "discussions", {}, guest);
  say("App/one", move("DE-1"), discussion);
  const news = b.ask(other, "Nav/z", "discussions", { after: cursor }, guest);
  expect(news).toMatchObject({ ok: true, changes: [] });
  const whole = b.ask(other, "Nav/z", "discussions", { id: discussion }, guest);
  expect(whole.discussion.on ?? null).toBeNull();
  expect(JSON.stringify([news, whole])).not.toContain("DE-1");
  // To its own issue it doesn't go, and it hears no more than that it can't.
  for (const item of ["OT-1", lid, null])
    expect(
      b.ask(other, "Nav/z", "discuss", { discussion, action: move(item) }, guest),
    ).toMatchObject({ ok: false, reason: "invalid" });
  // Nor does its own project move it to an issue of another one, by whatever name.
  for (const item of ["OT-1", lid, uuid()])
    expect(say("App/one", move(item), discussion).ok, item).toBe(false);
  const { on } = b.ask(p, "App/one", "discussions", { id: discussion }).discussion;
  expect(on.key).toBe("DE-1");
});

test("a question that is asked again on a dropped issue stands (B150)", async () => {
  const b = await talk();
  const { p, say } = b;
  const id = b.issue("Rear cover");
  const { discussion } = say("App/one", asks("DE-1", "Which hinge?"));
  say("App/one", asks("DE-1", "Which seal?"));
  say("App/one", { type: "resolve", text: "The left.", rationale: "So", seen: 1 }, discussion);
  at(1);
  b.write(p, { type: "dismiss", id });
  const open = () => b.ask(p, "App/one", "inspect", { id }).talk.open.map((one: Reply) => one.body);
  expect(open()).toEqual([]);
  const { resolution } = b.ask(p, "App/one", "discussions", { id: discussion }).discussion;
  at(2);
  const again = { type: "reopen", resolution: resolution.id, reason: "I asked too soon" };
  expect(say("App/one", again, discussion).ok).toBe(true);
  expect(open()).toEqual(["Which hinge?"]);
});

test("a report leaves out what is put to others, but not what follows on it (B150)", async () => {
  const b = await talk();
  const { p, say, progress } = b;
  const id = b.issue("Rear cover");
  b.ask(p, "Builder/x", "claim", { id });
  at(1);
  const { discussion } = say("App/one", asks("DE-1", "Cancel this?", { to: owner }));
  say("App/one", asks("DE-1", "Which seal?", { to: agent("Nav") }));
  expect(progress("Builder/x", id)).not.toHaveProperty("said");
  at(2);
  b.mine(reply("Yes, stop.", { answer: true, seen: 1 }), discussion);
  expect(heard(progress("Builder/x", id))).toEqual(["Yes, stop."]);
  // One that is addressed by name hears it wherever it works, and whoever has the issue does too.
  at(3);
  say("App/one", remark("DE-1", "The drawing is new.", { to: agent("Nav") }));
  expect(words(b.feed("Nav/z"))).toContain("The drawing is new.");
  expect(heard(progress("Builder/x", id))).toEqual(["The drawing is new."]);
  expect(words(b.feed("Other/o"))).toEqual([]);
});

test("closing a step names none of its issue's open questions (B150)", async () => {
  const b = await talk();
  const { p, say } = b;
  const id = b.issue("Rear cover");
  b.ask(p, "Builder/x", "claim", { id });
  const made = b.ask(p, "Builder/x", "task", { parent: id, title: "Measure" });
  say("App/one", asks("DE-1", "Which hinge?"));
  const evidence = { evidence: "e", verification: "v", remaining: "none" };
  b.ask(p, "Builder/x", "claim", { id: made.id });
  const step = b.ask(p, "Builder/x", "review", { id: made.id, note: "Done", ...evidence });
  expect(step.ok).toBe(true);
  expect(step).not.toHaveProperty("openQuestions");
  const whole = b.ask(p, "Builder/x", "review", { id, note: "Done", ...evidence });
  expect(whole).toMatchObject({ ok: true });
  expect(JSON.stringify(whole.openQuestions)).toContain("Which hinge?");
});

test("work goes on where Hub can't read what is written on it (B150)", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "hub-talk-")), "catalog.sqlite");
  const b = await talk(path);
  const { p } = b;
  const id = b.issue("Rear cover");
  b.say("App/one", remark("DE-1", "Look here."));
  const raw = new DatabaseSync(path);
  raw.exec(`UPDATE discussion SET record=json_set(record,'$.type','later')`);
  raw.close();
  const claim = b.ask(p, "Builder/x", "claim", { id });
  expect(claim).toMatchObject({ ok: true, talkFailed: expect.stringContaining("couldn't read") });
  expect(b.item(id)?.worker?.name).toBe("Builder");
  expect(b.ask(p, "Builder/x", "inspect", { id })).toMatchObject({
    ...{ ok: true, id, talkFailed: expect.any(String) },
  });
  expect(b.progress("Builder/x", id)).toMatchObject({ ok: true, talkFailed: expect.any(String) });
  b.store.close();
});
