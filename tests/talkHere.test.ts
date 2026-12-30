import { expect, test } from "vitest";
import { discussionDesk } from "../packages/core/discussionDesk";
import { owner } from "../packages/core/issuePanel";
import { spotOf } from "../packages/core/issueTalk";
import {
  foldedIn,
  hearsWords,
  leftHere,
  linesIn,
  linkedHere,
  placesOf,
  standsHere,
  talkElsewhere,
  talkList,
  talkNote,
  talkRows,
  talkStands,
  wroteSince,
} from "../packages/core/talkHere";
import { takeIn } from "../packages/core/topics";
import { workspace } from "../packages/core/work";
import { at, bench, setClock, uuid } from "./timed";

/* The talk on an issue as its panel shows it (B150, W28), on made-up projects. */
setClock();
async function talk() {
  const b = await bench();
  const { p, ask, store, get } = b;
  let n = 0;
  /** An agent writes, a minute after the one before. */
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
  const seeAll = () => {
    for (const [id, { d }] of read().topics)
      discussionDesk(store as never)({
        ...{ type: "seen", projectId: p, discussion: id, revision: d.revision },
      });
  };
  const rows = (item: string) => talkRows(get(p), read(), item);
  /** What shows, by what each begins with. */
  const words = (all: ReturnType<typeof rows>) =>
    all.map((row) =>
      row.is === "topic" ? row.at.d.messages[0]?.body : row.request.raise.decide?.question,
    );
  return { ...b, say, mine, read, seeAll, rows, words };
}
const asks = { kind: "question" };
const toOwner = { ...asks, to: { kind: "Owner" } };
const there = () => true;

test("what asks the owner comes first, then what is open, then the last ones (B150)", async () => {
  const b = await talk();
  const id = b.issue("Rear cover");
  b.issue("Front cover");
  b.say("Nav/a", "Which hinge?", asks);
  b.say("Nav/a", "Blue or green?", toOwner);
  for (let i = 1; i <= 5; i++) b.say("Nav/a", `Remark ${i}`);
  // On another issue, or about the whole project, it isn't here.
  b.say("Nav/a", "On the front", { item: "DE-2" });
  b.mine({
    type: "start",
    kind: "update",
    subject: "All",
    body: "x",
    to: null,
    audience: "project",
  });
  b.seeAll();
  const rows = b.rows(id);
  expect(rows).toHaveLength(7);
  const places = placesOf(rows);
  const list = talkList(rows, places, false);
  expect(b.words(list.shown)).toEqual([
    "Blue or green?",
    "Which hinge?",
    ...["Remark 3", "Remark 4", "Remark 5"],
  ]);
  expect(list).toMatchObject({ older: 2, olderNew: 0 });
  expect(b.words(talkList(rows, places, true).shown).slice(1, 4)).toEqual([
    ...["Which hinge?", "Remark 1", "Remark 2"],
  ]);
  expect(talkNote(rows, 0)).toBe("2 open");
  expect(talkStands(rows)).toBe(true);
});

test("what the owner has open stays in its place, and what comes in goes to the end (B150, W21)", async () => {
  const b = await talk();
  const id = b.issue("Rear cover");
  const asked = b.say("Nav/a", "Blue or green?", toOwner);
  for (let i = 1; i <= 3; i++) b.say("Nav/a", `Remark ${i}`);
  b.seeAll();
  const places = placesOf(b.rows(id));
  b.mine({ type: "reply", to: null, body: "Blue", answer: true, seen: 1 }, asked);
  b.say("Nav/a", "Which screw?", toOwner);
  const rows = b.rows(id);
  const now = talkList(rows, placesOf(rows, places), false);
  expect(b.words(now.shown)).toEqual([
    ...["Blue or green?", "Remark 1", "Remark 2", "Remark 3", "Which screw?"],
  ]);
  // Opened the next time, each is where it belongs.
  expect(b.words(talkList(rows, placesOf(rows), false).shown)[0]).toBe("Which screw?");
});

test("many new remarks don't fill the panel, and one for the owner always shows (B150)", async () => {
  const b = await talk();
  const id = b.issue("Rear cover");
  b.say("Nav/a", "Look at this first, @Owner.");
  for (let i = 1; i <= 14; i++) b.say("Nav/a", `Remark ${i}`);
  const rows = b.rows(id);
  const list = talkList(rows, placesOf(rows), false);
  expect(b.words(list.shown)[0]).toBe("Look at this first, @Owner.");
  expect(list.shown).toHaveLength(11);
  expect(list).toMatchObject({ older: 4, olderNew: 4 });
  expect(talkNote(rows, 0)).toBe("15 new");
  b.seeAll();
  expect(talkNote(b.rows(id), 2)).toBe("17");
  // Where the page says how many there are by itself, only what is new or open is worth a word.
  expect(talkNote(b.rows(id))).toBe("");
  expect(talkStands(b.rows(id))).toBe(false);
  expect(talkNote([], 0)).toBe("");
});

test("how a topic stands follows whoever has the issue, in plain words (B150)", async () => {
  const b = await talk();
  const { p, get, ask } = b;
  const id = b.issue("Rear cover");
  const asked = b.say("Nav/a", "Which hinge?", asks);
  const stands = () => {
    const row = b.rows(id).find((one) => one.id === asked);
    return row?.is === "topic" ? standsHere(row.at.d, row.at.spot) : undefined;
  };
  expect(stands()).toBe("Nobody has answered yet");
  ask(p, "Builder/x", "claim", { id });
  expect(stands()).toBe("Waiting for Builder to answer");
  b.say("Builder/x", "The brass one", { answer: true }, asked);
  expect(stands()).toBe("Answered");
  expect(talkNote(b.rows(id), 0)).toBe("2 new");
  const remark = b.say("Nav/a", "It creaks");
  const row = b.rows(id).find((one) => one.id === remark);
  expect(row?.is === "topic" && standsHere(row.at.d, row.at.spot)).toBe("");
  expect(get(p)).toBeDefined();
});

test("the line below the box says who will see it (B150)", async () => {
  const b = await talk();
  const { p, get, ask, write } = b;
  const id = b.issue("Rear cover");
  const words = (question = false, reaches = there, left = false) => {
    const spot = spotOf(get(p), { about: id });
    return spot && hearsWords(spot, question, reaches, undefined, left);
  };
  expect(words()?.text).toBe(
    "Nobody is working on this right now. The agent that takes it on will see what you write.",
  );
  expect(words(true)?.text).toBe("Any agent in this project can answer this.");
  ask(p, "Builder/x", "claim", { id });
  const step = ask(p, "Builder/x", "task", { parent: id, title: "Measure" }).id;
  expect(words()).toEqual({ text: "Builder will see this.", name: "Builder" });
  expect(words(true, () => false)?.text).toBe(
    "Builder isn't connected right now, but will see this once it is.",
  );
  write(p, { type: "release", id });
  write(p, { type: "claim", id, worker: { kind: "Human", name: "Sam" } });
  expect(words()?.text).toMatch(/^This is assigned to Sam.*but Hub can't notify people\./);
  write(p, { type: "release", id });
  write(p, { type: "claim", id, worker: owner });
  expect(words()?.text).toBe("This is assigned to you. Agents can read what you write here.");
  expect(words(false, there, true)?.text).toMatch(/^Nobody is working on this right now\./);
  // Whoever works on a step of it hears it too.
  write(p, { type: "release", id });
  expect(ask(p, "Nav/a", "claim", { id: step })).toMatchObject({ ok: true });
  const working = { text: "Nav is working on part of this and will see it.", name: "Nav" };
  expect([words(), words(true)]).toEqual([working, working]);
  expect(words(true, () => false)?.text).toBe("Any agent in this project can answer this.");
});

test("a step and merged work say where the talk is, and links stand apart from it (B150)", async () => {
  const b = await talk();
  const { p, get, ask, write } = b;
  const id = b.issue("Rear cover");
  const found = { title: "Back lid bends", scope: "s", acceptance: "a", dependencies: [] };
  const { id: other, key } = ask(p, "Nav/a", "issue", found);
  const topic = b.say("Nav/a", "The lid bends", { item: key });
  ask(p, "Nav/a", "discuss", { discussion: topic, action: { type: "link", item: id } });
  const linked = () => linkedHere(get(p), new Map([[p, b.read()]]), id).map((d) => d.id);
  expect(b.rows(id)).toEqual([]);
  expect(linked()).toEqual([topic]);
  expect(talkElsewhere(get(p), id)).toBeUndefined();
  ask(p, "Builder/x", "claim", { id });
  const step = ask(p, "Builder/x", "task", { parent: id, title: "Hinge" });
  expect(talkElsewhere(get(p), step.id)?.id).toBe(id);
  write(p, { type: "triage", id: other, outcome: "merge", into: id, note: "The same" });
  expect(talkElsewhere(get(p), other)?.id).toBe(id);
  expect(b.rows(id).map((row) => row.id)).toEqual([topic]);
  expect(b.rows(other)).toEqual([]);
  expect(linked()).toEqual([]);
});

test("a question with choices stands among them, and a plan doesn't (B150, W26)", async () => {
  const b = await talk();
  const { p, ask } = b;
  const id = b.issue("Rear cover");
  ask(p, "Builder/x", "claim", { id });
  const options = [{ title: "Blue" }, { title: "Green" }];
  const question = { question: "Which color?", why: "Both fit", options, recommend: 0 };
  expect(ask(p, "Builder/x", "decide", { id, ...question, default: "Blue" })).toMatchObject({
    ok: true,
  });
  const rows = b.rows(id);
  expect(b.words(rows)).toEqual(["Which color?"]);
  expect(talkNote(rows, 0)).toBe("1 open");
});

test("a long topic folds its middle, but nothing that is new to the owner (B150)", async () => {
  const b = await talk();
  const id = b.issue("Rear cover");
  const topic = b.say("Nav/a", "Start");
  for (let i = 1; i <= 6; i++) b.say("Builder/x", `Reply ${i}`, {}, topic);
  const row = () => {
    const [one] = b.rows(id);
    if (one?.is !== "topic") throw Error("no topic");
    return one.at;
  };
  const folded = (fresh: readonly string[]) => {
    const ids = foldedIn(linesIn(row()), fresh);
    return row().d.messages.filter((m) => ids.includes(m.id)).length;
  };
  expect(folded([])).toBe(4);
  const at3 = row().d.messages[3]?.id ?? "";
  expect(folded([at3])).toBe(2);
  expect(folded(row().fresh)).toBe(0);
  for (let i = 7; i <= 40; i++) b.say("Builder/x", `Reply ${i}`, {}, topic);
  expect(folded(row().fresh)).toBe(20);
});

test("a topic with a reply that wasn't sent always shows, and one that left keeps its place (B150)", async () => {
  const b = await talk();
  const id = b.issue("Rear cover");
  b.issue("Front cover");
  const said = [1, 2, 3, 4, 5].map((n) => b.say("Nav/a", `Remark ${n}`));
  b.seeAll();
  const rows = b.rows(id);
  const had = placesOf(rows);
  const written = new Set([said[0] ?? ""]);
  expect(talkList(rows, had, false)).toMatchObject({ older: 2 });
  const list = talkList(rows, had, false, written);
  expect(b.words(list.shown)).toEqual(["Remark 1", "Remark 3", "Remark 4", "Remark 5"]);
  expect(list.older).toBe(1);
  expect(leftHere(b.get(b.p), b.read(), rows, written)).toEqual([]);
  // The coordinator puts it on the other issue, and later among the topics about the project.
  const move = (item: string | null) =>
    b.ask(b.p, "Nav/a", "discuss", { discussion: said[0], action: { type: "move", item } });
  const now = () => {
    const rows = b.rows(id);
    const left = leftHere(b.get(b.p), b.read(), rows, written);
    return talkList([...rows, ...left], placesOf([...rows, ...left], had), false, written).shown;
  };
  move("DE-2");
  expect(now()).toMatchObject([
    { is: "left", id: said[0], on: { title: "Front cover" } },
    ...[{ is: "topic" }, { is: "topic" }, { is: "topic" }],
  ]);
  move(null);
  expect(now()[0]).toMatchObject({ is: "left", on: undefined });
  move("DE-1");
  expect(now()[0]).toMatchObject({ is: "topic", id: said[0] });
});

test("the top of finished work says who wrote about it since it was handed in (PH-118)", async () => {
  const b = await talk();
  const id = b.issue("Rear cover");
  const newer = () => {
    const item = workspace(b.get(b.p)).items.get(id);
    return item && wroteSince(b.get(b.p), item, b.rows(id));
  };
  b.say("Nav/a", "Which hinge?", asks);
  expect(newer()).toBeUndefined();
  at(40);
  b.write(b.p, { type: "claim", id, worker: { kind: "Agent", name: "Builder" } }, "Builder/b");
  at(41);
  b.write(b.p, { type: "review", id, note: "Ready", release: true }, "Builder/b");
  // What was written before that is no news for whoever checks it.
  expect(newer()).toBeUndefined();
  const say = (minute: number, who: string, body: string) => {
    at(minute);
    const action = { type: "start", item: "DE-1", body };
    expect(b.ask(b.p, who, "discuss", { action }).ok).toBe(true);
  };
  say(50, "Checker/c", "The hinge squeaks");
  expect(newer()).toMatchObject({ is: "message", by: "Checker" });
  say(55, "Nav/a", "Mine too");
  expect(newer()).toMatchObject({ is: "message", by: "Nav" });
});
