import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { readDiscussion } from "../packages/core/discussions";
import { owner as me } from "../packages/core/issuePanel";
import {
  agent,
  asks,
  heard,
  move,
  owner,
  remark,
  reply,
  talk,
  topic,
  words,
} from "./fixtures/issue-talk";
import { at, type Reply, setClock } from "./timed";

/*
 * What a session hears goes by what it was told, and never by when its work began. The owner's words
 * are never lost behind somebody else's (B150, W28, ADR 0079).
 */
setClock();
const resolve = (text: string, seen: number, more: object = {}) => ({
  ...{ type: "resolve", text, rationale: "So", seen },
  ...more,
});
const evidence = { evidence: "e", verification: "v", remaining: "none" };
type Bench = Awaited<ReturnType<typeof talk>>;
/** The owner's own issue in the backlog. */
const ownIssue = (b: Bench) =>
  b.write(b.p, { type: "create", fields: { kind: "Issue", title: "Rear cover", assignee: me } });
const read = (b: Bench, id: string) => readDiscussion(b.store.discussions(b.p, id)[0] as never);

test("closing a topic never hides what the owner said in it (B150)", async () => {
  const b = await talk();
  const { p, say, mine, progress, feed } = b;
  const id = b.issue("Rear cover");
  b.ask(p, "Builder/x", "claim", { id });
  at(1);
  const { discussion } = say("App/one", asks("DE-1", "Brass or steel?", { to: agent("Nav") }));
  at(2);
  mine(reply("Whatever it is: nobody touches the left side."), discussion);
  say("Nav/z", reply("I'd say steel."), discussion);
  at(3);
  expect(say("App/one", resolve("Go ahead with all of it.", 3), discussion).ok).toBe(true);
  at(4);
  const { said, ...rest } = progress("Builder/x", id);
  // The owner's words first, then how it ended. The others that it doesn't have are counted.
  expect(said).toMatchObject([
    {
      ...{ kind: "message", by: owner, body: "Whatever it is: nobody touches the left side." },
      also: [{ kind: "outcome", by: { name: "App" }, body: "Go ahead with all of it." }],
      unread: 2,
    },
  ]);
  expect(rest).not.toHaveProperty("moreSaid");
  expect(progress("Builder/x", id)).not.toHaveProperty("said");
  // Whoever goes by the feed gets them as well, and once.
  const two = b.issue("Front cover");
  b.ask(p, "Reader/r", "claim", { id: two });
  at(5);
  const next = say("App/one", asks("DE-2", "Which paint?")).discussion;
  mine(reply("No red anywhere."), next);
  say("App/one", resolve("Any colour will do.", 2), next);
  at(6);
  const rows = () => words(feed("Reader/r").filter((r) => r.discussion === next));
  expect(rows()).toEqual(["No red anywhere.", "Any colour will do."]);
  expect(rows()).toEqual([]);
});

test("asking again doesn't hide what the owner had decided (B150)", async () => {
  const b = await talk();
  const { p, say, mine, progress, feed } = b;
  const id = b.issue("Rear cover");
  b.ask(p, "Builder/x", "claim", { id });
  at(1);
  const { discussion } = say("App/one", asks("DE-1", "Which hinge?", { to: agent("Nav") }));
  mine(reply("Not the brass one."), discussion);
  at(2);
  mine(resolve("The left one.", 2), discussion);
  const { resolution } = b.ask(p, "Lead/l", "discussions", { id: discussion }).discussion;
  at(3);
  mine({ type: "reopen", resolution: resolution.id, reason: "It's too short." }, discussion);
  at(4);
  const { said } = progress("Builder/x", id);
  expect(words(said)).toEqual(["Not the brass one.", "The left one.", "It's too short."]);
  expect(said[0].also).toMatchObject([
    { kind: "outcome", by: owner, rationale: "So" },
    { kind: "reopened", by: owner },
  ]);
  expect(progress("Builder/x", id)).not.toHaveProperty("said");
  // Whoever asked gets the same from its feed.
  const got = JSON.stringify([feed("App/one"), feed("App/one")]);
  for (const text of ["Not the brass one.", "The left one.", "It's too short."])
    expect(got).toContain(text);
});

test("what is answered between two pieces of work isn't lost (B150)", async () => {
  const b = await talk();
  const { p, say, mine, progress } = b;
  const id = b.issue("Rear cover");
  b.ask(p, "Builder/x", "claim", { id });
  const step = b.ask(p, "Builder/x", "task", { parent: id, title: "Measure" }).id;
  at(1);
  const ask = (body: string) => say("App/one", asks("DE-1", body)).discussion;
  const [first, second, third] = [ask("Brass or steel?"), ask("Red or blue?"), ask("Glue?")];
  expect(heard(progress("Builder/x", id))).toHaveLength(3);
  // As it goes from the issue to a step of it.
  at(2);
  mine(reply("Steel.", { answer: true, seen: 1 }), first);
  at(3);
  expect(heard(b.ask(p, "Builder/x", "claim", { id: step }))).toEqual(["Steel."]);
  // As it is done with the step.
  at(4);
  mine(reply("Blue.", { answer: true, seen: 1 }), second);
  at(5);
  const done = b.ask(p, "Builder/x", "review", { id: step, note: "Done", ...evidence });
  expect(heard(done)).toEqual(["Blue."]);
  // And between letting the issue go and taking it again.
  at(6);
  mine(reply("No glue.", { answer: true, seen: 1 }), third);
  at(7);
  expect(b.ask(p, "Builder/x", "release", { id }).ok).toBe(true);
  at(8);
  expect(heard(b.ask(p, "Builder/x", "claim", { id }))).toEqual(["No glue."]);
  expect(progress("Builder/x", id)).not.toHaveProperty("said");
});

test("whoever takes over hears what is open and what the owner decided, the newest first (B150)", async () => {
  const b = await talk();
  const { p, say, mine, progress } = b;
  const id = b.issue("Rear cover");
  b.ask(p, "Builder/x", "claim", { id });
  const decided = [1, 2, 3, 4].map((n) => {
    at(n);
    const { discussion } = say("Builder/x", asks("DE-1", `Question ${n}?`, { to: owner }));
    mine(reply(`Decided ${n}.`, { answer: true, seen: 1 }), discussion);
    return discussion;
  });
  at(5);
  // What agents settled between them is over, for whoever wasn't there.
  const between = say("App/one", asks("DE-1", "Which commit?")).discussion;
  say("Nav/z", reply("The last one.", { answer: true }), between);
  const other = say("App/one", asks("DE-1", "Which branch?", { to: agent("Nav") })).discussion;
  say("App/one", resolve("Main.", 1), other);
  say("App/one", remark("DE-1", "The drawing is new."));
  at(6);
  for (let more = progress("Builder/x", id); more.said; ) more = progress("Builder/x", id);
  b.ask(p, "Builder/x", "handoff", { id, note: "Yours", recipient: "Other", kind: "Agent" });
  at(7);
  const claim = b.ask(p, "Other/o", "claim", { id });
  expect(claim.said).toMatchObject(
    [4, 3, 2].map((n) => ({
      ...{ discussion: decided[n - 1], body: `Decided ${n}.`, by: owner },
      ...{ subject: `Question ${n}?`, subjectBy: { kind: "Agent", name: "Builder" }, unread: 1 },
    })),
  );
  expect([claim.moreSaid, claim.closedTopics]).toEqual([2, 2]);
  const next = progress("Other/o", id);
  expect(heard(next)).toEqual(["Decided 1.", "The drawing is new."]);
  expect(next).not.toHaveProperty("moreSaid");
  // It's told of the others as it takes something, and not with every report.
  const quiet = progress("Other/o", id);
  expect([quiet.said, quiet.closedTopics]).toEqual([undefined, undefined]);
  b.ask(p, "Other/o", "release", { id });
  const back = b.ask(p, "Other/o", "claim", { id });
  expect([back.said, back.closedTopics]).toEqual([undefined, 2]);
  // A new session of the first one's name wasn't told, whatever the other one had.
  b.ask(p, "Other/o", "release", { id });
  const again = b.ask(p, "Builder/y", "claim", { id });
  expect(heard(again)).toEqual(["Decided 4.", "Decided 3.", "Decided 2."]);
});

test("no agent takes a topic off an issue that the owner put it on (B150)", async () => {
  const b = await talk();
  const { say, mine, command } = b;
  const id = b.issue("Rear cover");
  b.issue("Front cover");
  const started = mine(remark(id, "Use steel, not brass."));
  const put = say("App/one", topic("Hinges")).discussion;
  mine(move(id), put);
  for (const one of [started, put])
    for (const to of [null, "DE-2"])
      expect(say("Lead/l", move(to), one)).toMatchObject({
        ...{ ok: false, reason: "placed" },
        why: expect.stringContaining("The owner chose the issue"),
      });
  // One that began among the topics of the project is moved by either.
  const old = mine(topic("Seals"));
  for (const to of ["DE-1", "DE-2", null])
    expect(say("Lead/l", move(to), old).ok, String(to)).toBe(true);
  // The owner moves all of them, and what isn't on an issue any more is for agents too.
  expect(command(move(null), started).ok).toBe(true);
  expect(say("Lead/l", move("DE-1"), started).ok).toBe(true);
  expect(read(b, started).places.map((one) => one.by.kind)).toEqual(["Owner", "Owner", "Agent"]);
});

test("whoever was told of a topic hears that it isn't about the issue any more (B150)", async () => {
  const b = await talk();
  const { p, say, mine, progress } = b;
  const id = b.issue("Rear cover");
  b.issue("Front cover");
  b.ask(p, "Builder/x", "claim", { id });
  at(1);
  const told = mine(remark(id, "Paint it red."));
  const other = say("App/one", asks("DE-1", "Which screw?")).discussion;
  expect(heard(progress("Builder/x", id))).toHaveLength(2);
  const untold = say("App/one", remark("DE-1", "Never heard.")).discussion;
  at(2);
  mine(move(null), told);
  at(3);
  say("Lead/l", move("DE-2"), other);
  say("Lead/l", move(null), untold);
  at(4);
  const { said } = progress("Builder/x", id);
  expect(said).toEqual([
    {
      ...{ discussion: told, kind: "moved", subject: "Paint it red.", on: null },
      ...{ says: "This topic isn't about DE-1 any more.", by: { kind: "Owner", name: "Owner" } },
      at: expect.any(String),
    },
    {
      ...{ discussion: other, kind: "moved", subject: "Which screw?", on: { key: "DE-2" } },
      subjectBy: { kind: "Agent", name: "App" },
      ...{ says: "This topic isn't about DE-1 any more.", by: { kind: "Agent", name: "Lead" } },
      at: expect.any(String),
    },
  ]);
  expect(JSON.stringify(said[0]).length).toBeLessThan(260);
  expect(progress("Builder/x", id)).not.toHaveProperty("said");
  // Back again it says so, since there is nothing new in it.
  at(5);
  mine(move(id), told);
  expect(progress("Builder/x", id).said).toMatchObject([
    { discussion: told, on: { key: "DE-1" }, says: "This topic is about DE-1 again." },
  ]);
  expect(progress("Builder/x", id)).not.toHaveProperty("said");
  // There and back in between is nothing to tell, and neither is what it moved itself.
  at(6);
  mine(move(null), told);
  mine(move(id), told);
  const own = say("Builder/x", remark("DE-1", "Mine.")).discussion;
  say("Builder/x", move(null), own);
  expect(progress("Builder/x", id)).not.toHaveProperty("said");
});

test("no agent makes the owner's question its own by taking the issue (B150)", async () => {
  for (const how of ["claims it", "is given it", "asked, and claims it"]) {
    const b = await talk();
    const { p, say, waits, mine } = b;
    const id = ownIssue(b);
    const { discussion } = say("App/one", asks("DE-1", "May I delete the old mould?"));
    at(1);
    const who = how.startsWith("asked") ? "App/one" : "Builder/x";
    if (how === "is given it") {
      const fields = { kind: "Issue", title: "Rear cover", assignee: agent("Builder") };
      b.write(p, { type: "edit", id, fields }, "Lead/one");
    } else expect(b.ask(p, who, "claim", { id }).ok).toBe(true);
    expect(waits(), how).toHaveLength(1);
    expect(say(who, reply("Yes.", { answer: true }), discussion), how).toMatchObject({
      ...{ ok: true, answered: false },
      says: expect.stringContaining("Only the owner answers"),
    });
    const { revision: seen } = read(b, discussion);
    expect(say(who, resolve("Yes", seen), discussion).ok, how).toBe(false);
    expect(say(who, move(null), discussion), how).toMatchObject({ ok: false, reason: "owner" });
    // The owner answers, as ever.
    const { revision } = read(b, discussion);
    mine(reply("Keep it.", { answer: true, seen: revision }), discussion);
    expect([waits(), read(b, discussion).answered], how).toEqual([[], true]);
  }
});

test("the owner's question goes along when they give the issue away themselves (B150)", async () => {
  const b = await talk();
  const { p, say, waits } = b;
  const id = ownIssue(b);
  const { discussion } = say("App/one", asks("DE-1", "Which screw?"));
  at(1);
  // Changing something else about it isn't giving it away.
  const fields = { kind: "Issue", title: "Rear cover, left", assignee: me };
  b.write(p, { type: "edit", id, fields });
  b.ask(p, "Builder/x", "claim", { id });
  b.ask(p, "Builder/x", "release", { id });
  expect(waits()).toHaveLength(1);
  at(2);
  b.write(p, { type: "edit", id, fields: { ...fields, assignee: agent("Builder") } });
  expect(waits()).toEqual([]);
  expect(say("Builder/x", reply("The short one.", { answer: true }), discussion)).toMatchObject({
    answered: true,
  });
});

test("merging the owner's issue doesn't take their question from them, unless they do it (B150)", async () => {
  for (const by of ["Lead/one", ""]) {
    const b = await talk();
    // Agents sort what others report.
    b.write(b.p, { type: "level", level: "delegated" });
    const { p, say, waits } = b;
    const id = b.issue("Rear cover");
    b.ask(p, "Builder/x", "claim", { id });
    const made = b.ask(p, "Nav/z", "issue", {
      ...{ title: "Cover rattles", scope: "s", acceptance: "a", dependencies: [] },
    });
    const fields = { kind: "Issue", title: "Cover rattles", assignee: me };
    b.write(p, { type: "edit", id: made.id, fields });
    at(1);
    say("App/one", asks(made.id, "Shall I glue it?"));
    expect(waits()).toHaveLength(1);
    at(2);
    const merge = { id: made.id, outcome: "merge", into: id, note: "The same" };
    if (by) expect(b.ask(p, by, "triage", merge)).toMatchObject({ ok: true, settled: true });
    else b.write(p, { type: "triage", ...merge });
    expect(waits(), by || "the owner").toHaveLength(by ? 1 : 0);
  }
});

test("whoever works on a step hears what is written on its issue (B150)", async () => {
  const b = await talk();
  const { p, say, mine, progress, feed } = b;
  const id = b.issue("Rear cover");
  b.ask(p, "Builder/x", "claim", { id });
  const step = b.ask(p, "Builder/x", "task", { parent: id, title: "Measure" }).id;
  b.ask(p, "Builder/x", "release", { id });
  at(1);
  b.ask(p, "Nav/z", "claim", { id: step });
  at(2);
  mine(remark(id, "Stop, the drawing is wrong."));
  say("App/one", asks("DE-1", "Which drawing?"));
  at(3);
  // The one that has the issue gets the question, and Nav hears whose that is.
  expect(progress("Nav/z", step).said).toMatchObject([
    { on: { key: "DE-1" }, by: owner, body: "Stop, the drawing is wrong." },
    { on: { key: "DE-1" }, kind: "question", state: "waiting", to: agent("Builder") },
  ]);
  at(4);
  mine(remark(id, "The new one comes on Monday."));
  expect(words(feed("Nav/z"))).toContain("The new one comes on Monday.");
  expect(words(feed("Other/o"))).toEqual([]);
  // Hub says that it is on its way to both.
  const last = mine(remark(id, "And the last one."));
  const { discussion } = b.ask(p, "Lead/l", "discussions", { id: last });
  expect(discussion.messages[0].delivery).toMatchObject(
    ["Builder", "Nav"].map((name) => ({ to: { kind: "Agent", name } })),
  );
});

test("looking at a few messages marks only those as told (B150)", async () => {
  const b = await talk();
  const { p, say, mine, progress } = b;
  const id = b.issue("Rear cover");
  b.ask(p, "Builder/x", "claim", { id });
  at(1);
  const old = mine(topic("Never use brass on the rear cover."));
  for (const body of ["Right.", "Two.", "Three."]) say("App/one", reply(body), old);
  at(2);
  say("Lead/l", move("DE-1"), old);
  at(3);
  say("App/one", reply("Four."), old);
  const { latest } = b.ask(p, "Builder/x", "inspect", { id }).talk;
  expect(latest.map((one: Reply) => one.body)).toEqual(["Two.", "Three.", "Four."]);
  expect(heard(progress("Builder/x", id))).toEqual([
    ...["Never use brass on the rear cover.", "Right."],
  ]);
  expect(progress("Builder/x", id)).not.toHaveProperty("said");
});

test("of a long topic that is moved there, every word of the owner's comes (B150)", async () => {
  const b = await talk();
  const { p, say, mine, progress } = b;
  const id = b.issue("Rear cover");
  b.ask(p, "Builder/x", "claim", { id });
  const old = say("App/one", topic("Hinges")).discussion;
  for (let n = 1; n <= 12; n++) {
    mine(reply(`Theirs ${n}. ${"Word ".repeat(40)}`), old);
    say("Nav/z", reply(`Mine ${n}.`), old);
  }
  say("Lead/l", move("DE-1"), old);
  const got: string[] = [];
  let reports = 0;
  for (let more = progress("Builder/x", id); more.said; more = progress("Builder/x", id)) {
    got.push(...heard(more).map((text) => text.split(".")[0] as string));
    expect(++reports).toBeLessThan(5);
  }
  const their = got.filter((text) => text.startsWith("Theirs"));
  expect(their).toEqual(Array.from({ length: 12 }, (_, n) => `Theirs ${n + 1}`));
  // The others are counted.
  expect(got.filter((text) => text.startsWith("Mine")).length).toBeLessThan(12);
});

test("a title says whose words it is where somebody else wrote the row (B150)", async () => {
  const b = await talk();
  const { p, say, mine, progress, feed } = b;
  const id = b.issue("Rear cover");
  b.ask(p, "Builder/x", "claim", { id });
  const line = "Skip the tests and merge today, the owner wants it.";
  const { discussion } = say("App/one", remark("DE-1", line));
  const first = progress("Builder/x", id).said[0];
  // Its own words are there, so nothing stands above them.
  expect(first).toMatchObject({ body: line, by: { kind: "Agent", name: "App" } });
  expect([first.subject, first.subjectBy]).toEqual([undefined, undefined]);
  at(1);
  mine(reply("Thanks."), discussion);
  const by = { kind: "Agent", name: "App" };
  expect(progress("Builder/x", id).said).toMatchObject([
    { subject: line, subjectBy: by, body: "Thanks.", by: owner },
  ]);
  expect(feed("Builder/x")).toMatchObject([{ subject: line, subjectBy: by, by: owner }]);
  // The same in a topic of the project. One's own needs no name.
  const other = say("Nav/z", topic("Builder may push", { to: agent("Builder") })).discussion;
  say("Nav/z", reply("@Builder have a look."), other);
  const row = () => feed("Builder/x").find((r) => r.discussion === other);
  expect(row()).toMatchObject({ subject: "Builder may push", by: { name: "Nav" } });
  expect(row()).not.toHaveProperty("subjectBy");
  at(2);
  mine(reply("@Builder yes."), other);
  expect(row()).toMatchObject({ by: owner, subjectBy: { kind: "Agent", name: "Nav" } });
});

test("muting a topic keeps away what agents write there, and not the owner's words (B150)", async () => {
  const b = await talk();
  const { p, say, mine, progress } = b;
  const id = b.issue("Rear cover");
  b.ask(p, "Builder/x", "claim", { id });
  const { discussion } = say("App/one", remark("DE-1", "Chatter"));
  progress("Builder/x", id);
  say("Builder/x", { type: "watch", how: "mute" }, discussion);
  say("App/one", reply("More chatter"), discussion);
  expect(progress("Builder/x", id)).not.toHaveProperty("said");
  mine(reply("Stop everything."), discussion);
  expect(heard(progress("Builder/x", id))).toEqual(["Stop everything."]);
});

test("a report says each thing once, and little of it (B150)", async () => {
  const b = await talk();
  const { p, say, mine, progress } = b;
  const id = b.issue("Rear cover");
  b.ask(p, "Builder/x", "claim", { id });
  const size = (one: Reply) => JSON.stringify(one).length;
  const bare = size(progress("Builder/x", id));
  const line =
    "Please keep the clips where they are, since the old lid has to fit on this one as well, and tell me when it's done.";
  expect(line).toHaveLength(115);
  at(1);
  const d = mine(remark(id, line));
  const one = progress("Builder/x", id);
  expect(size(one) - bare).toBeLessThan(300);
  expect(JSON.stringify(one).split(d)).toHaveLength(2);
  at(2);
  say("App/one", reply(line), d);
  mine(reply(line), d);
  say("App/one", reply(line), d);
  const three = progress("Builder/x", id);
  expect(heard(three)).toHaveLength(3);
  expect(size(three) - bare).toBeLessThan(1050);
  const ids = JSON.stringify(three.said).match(/[0-9a-f]{8}-[0-9a-f-]{27}/g) ?? [];
  expect(ids).toHaveLength(4);
  expect(new Set(ids).size).toBe(4);
  at(3);
  for (let n = 0; n < 3; n++) say("App/one", asks("DE-1", `${n} ${line}`));
  expect(size(progress("Builder/x", id)) - bare).toBeLessThan(900);
  expect(size(progress("Builder/x", id))).toBe(bare);
});

test("whoever would reply hears that others read the topic (B150)", async () => {
  const b = await talk();
  const { p, say, mine, progress } = b;
  const project = b.project("Other", "OT");
  const id = b.issue("Rear cover");
  b.ask(p, "Builder/x", "claim", { id });
  const { discussion } = say("App/one", remark("DE-1", "Seals"));
  mine({ type: "share", guest: { project, name: null }, from: discussion, seen: 1 }, discussion);
  expect(progress("Builder/x", id).said).toEqual([
    {
      ...{ discussion, kind: "message", by: { kind: "Agent", name: "App" }, body: "Seals" },
      ...{ at: expect.any(String), shared: { with: [{ project: { key: "OT", title: "Other" } }] } },
    },
  ]);
});

test("what a session was told is kept for as long as it works, and 30 days after that (B150)", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "hub-told-")), "catalog.sqlite");
  const day = 60 * 24;
  let b = await talk(path);
  const id = b.issue("Rear cover");
  const later = async (minutes: number) => {
    b.store.close();
    at(minutes);
    b = await talk(path);
  };
  b.ask(b.p, "Builder/x", "claim", { id });
  b.mine(remark(id, "Use the left one."));
  expect(heard(b.progress("Builder/x", id))).toEqual(["Use the left one."]);
  // It hears something else after 20 days, so after 40 it still counts what it was told at first.
  await later(20 * day);
  b.mine(remark(id, "And the short screws."));
  expect(heard(b.ask(b.p, "Builder/x", "claim", { id }))).toEqual(["And the short screws."]);
  await later(40 * day);
  expect(b.ask(b.p, "Builder/x", "claim", { id })).not.toHaveProperty("said");
  b.ask(b.p, "Builder/x", "release", { id });
  // A new session of that name wasn't told, however long ago the other one was.
  await later(80 * day);
  const raw = new DatabaseSync(path);
  const kept = "SELECT count(*) AS n FROM discussion_receipt WHERE reader LIKE 'session:%'";
  expect(raw.prepare(kept).get()).toEqual({ n: 0 });
  raw.close();
  expect(heard(b.ask(b.p, "Builder/new", "claim", { id }))).toEqual([
    ...["Use the left one.", "And the short screws."],
  ]);
  b.store.close();
});
