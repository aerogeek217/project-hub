import { expect, test, vi } from "vitest";
import type { Project } from "../packages/contracts";
import type { NewsKind } from "../packages/contracts/news";
import { requests } from "../packages/core/requests";
import {
  type Bench,
  bench,
  delegate,
  hour,
  minute,
  newsIn,
  placeIn,
  say,
  uuid,
  wait,
} from "./waitBench";

/*
 * What ends the wait of an agent (B180): whatever `queue`, `feed` and `discussions` newly have for
 * it, also when no entry about the work itself says so.
 */
async function desk() {
  const b = await bench();
  const file = (await b.app("Claude")).grantFile;
  await b.app("Antigravity");
  /** Where the agent has read to now, after it was told of all that waits. */
  const place = async (o: { kinds?: NewsKind[] } = {}) => {
    const out = await wait(b, file, { minutes: 1, ...o });
    return { ...placeIn(out.text), ...o };
  };
  /** What is new since a place, as the lines without the dash. */
  const since = async (at: object, session = "waits") => {
    const out = await wait(b, file, { ...at, session, minutes: 1 });
    return newsIn(out.lines).map((line) => line.slice(2));
  };
  return { b, file, place, since };
}
const claude = { kind: "Agent", name: "Claude" };
const asked = (b: Bench, body: string, to: object | null) =>
  say(b, { type: "start", kind: "question", subject: "Which?", body, to, audience: "project" });
/** What waits for an answer of the owner's, the newest. */
const requestOf = (b: Bench) =>
  [...requests(b.store.get(b.project) as Project).values()].filter((r) => !r.resolution).at(-1)?.id;

test("work that the owner gives to it wakes an agent, however they do that (B180)", async () => {
  const { b, place, since } = await desk();
  const at = await place();
  b.issue("One", { assignee: claude });
  expect(await since(at)).toEqual(["DE-1: assigned to you, by Owner"]);
  // It was told of that, so it isn't news again.
  expect(await since(await place())).toEqual([]);
  const id = b.issue("Two");
  const before = await place();
  const entry = (b.store.get(b.project) as Project).history.at(-1)?.work;
  if (!entry || !("item" in entry)) throw Error("no item");
  const { kind, title, description, stage, parent, dependencies } = entry.item;
  const fields = { kind, title, description, stage, parent, dependencies, assignee: claude };
  b.owner({ type: "edit", id, fields });
  expect(await since(before)).toEqual(["DE-2: assigned to you, by Owner"]);
  // What it takes itself is no news.
  const third = b.issue("Three");
  const own = await place();
  await b.call("Claude", "waits", "claim", { id: third });
  expect(await since(own)).toEqual([]);
});

test("a check that comes to it by a setting wakes it (B180)", async () => {
  const { b, place, since } = await desk();
  const id = b.issue("One");
  await b.deliver("Antigravity", "a1", id);
  const at = await place();
  expect(await since(at)).toEqual([]);
  // For this project.
  delegate(b);
  expect(await since(at)).toEqual([
    "DE-1: finished work for you to review, by Antigravity (agent, a1)",
  ]);
  // For whom they choose as the coordinator.
  const check = [expect.stringMatching(/^DE-1: finished work for you to review/)];
  b.owner({ type: "level", level: null, coordinator: "Codex" });
  const chosen = await place();
  expect(await since(chosen)).toEqual([]);
  b.owner({ type: "level", level: "delegated", coordinator: "Claude" });
  expect(await since(chosen)).toEqual(check);
  // The same by the setting for all projects, which is in the history of none.
  b.owner({ type: "level", level: null, coordinator: null });
  const setAll = (coordinator: string) =>
    b.store.configure(
      { ...b.store.preferences(), review: { level: "delegated", coordinator } },
      undefined,
    );
  setAll("Codex");
  const without = await place();
  expect(await since(without)).toEqual([]);
  setAll("Claude");
  expect(await since(without)).toEqual(check);
  expect(await since(await place())).toEqual([]);
});

test("the owner's answer wakes it, whatever it did meanwhile and however they gave it (B180)", async () => {
  const { b, place, since } = await desk();
  const id = b.issue("One");
  await b.call("Claude", "waits", "claim", { id });
  await b.call("Claude", "waits", "decide", { id, question: "Red or blue?", default: "Blue" });
  const at = await place();
  const request = requestOf(b);
  const answer = { type: "answer", id, request, outcome: "answered", note: "Red" };
  b.owner({ ...answer, decision: { id: uuid() } });
  // It goes on with its default before the command has asked again.
  await b.call("Claude", "waits", "progress", { id, note: "Blue, for now" });
  expect(await since(at)).toEqual(["DE-1: an answer to your question, by Owner"]);
  // They answer a question in what it handed in by passing that.
  const said = { evidence: "x", verification: "x", remaining: "x", release: true };
  await b.call("Claude", "waits", "review", {
    id,
    note: "Done. Is the label red or blue?",
    ...said,
  });
  const handed = await place();
  b.owner({ type: "close", id, request: requestOf(b), note: "Red, please" });
  expect(await since(handed)).toEqual(["DE-1: an answer about what you handed in, by Owner"]);
});

test("a discussion that is opened again, moved or put to it wakes it (B180)", async () => {
  const { b, place, since } = await desk();
  const question = asked(b, "SECRET Left?", claude);
  const settled = say(b, { type: "resolve", text: "Left", rationale: "x", seen: 1 }, question);
  await b.call("Claude", "waits", "discussions", { id: question });
  const at = await place();
  expect(await since(at)).toEqual([]);
  say(b, { type: "reopen", resolution: settled, reason: "SECRET Not sure" }, question);
  expect(await since(at)).toEqual([
    expect.stringMatching(/^Discussion: a question for you \(discussion .*, by Owner$/),
  ]);
  // A topic comes to the issue that it works on.
  const id = b.issue("One");
  await b.call("Claude", "waits", "claim", { id });
  const topic = asked(b, "SECRET Which hinge?", null);
  const before = await place();
  expect(await since(before)).toEqual([]);
  say(b, { type: "move", item: id }, topic);
  expect(await since(before)).toEqual([expect.stringMatching(/^DE-1: a question for you/)]);
});

test("what it didn't ask for is still news the next time (B180)", async () => {
  const { b, file, place, since } = await desk();
  delegate(b);
  const at = await place();
  const only = { ...at, kinds: ["checks"] as NewsKind[] };
  asked(b, "Left?", claude);
  await b.deliver("Antigravity", "a1", b.issue("One"));
  expect(await since(only)).toHaveLength(1);
  const { text } = await wait(b, file, only);
  expect(await since(placeIn(text))).toEqual([
    expect.stringMatching(/^Discussion: a question for you/),
  ]);
});

test("what is for another session of its name is left to that one while it is there (B180)", async () => {
  const { b, place, since } = await desk();
  const to = { kind: "Agent", name: "Antigravity" };
  const start = { type: "start", kind: "question", subject: "Which?", body: "Left?", to };
  const ask = async (session: string) =>
    (await b.call("Claude", session, "discuss", { action: { ...start, audience: "project" } }))
      .discussion as string;
  const reply = (name: string, session: string, discussion: string, action: object) =>
    b.call(name, session, "discuss", {
      discussion,
      action: { type: "reply", to: null, ...action },
    });
  const theirs = await ask("other");
  const at = await place();
  await reply("Antigravity", "a1", theirs, { body: "Left", answer: true });
  expect(await since(at)).toEqual([]);
  expect(await since(at, "other")).toHaveLength(1);
  // Its own answer stays news, also once the other one has read and written there.
  const mine = await ask("waits");
  const next = await place();
  await reply("Antigravity", "a1", mine, { body: "A comment" });
  await b.call("Claude", "other", "discussions", { id: mine });
  await reply("Claude", "other", mine, { body: "I am the other one" });
  expect(await since(next)).toEqual([expect.stringMatching(/a reply to you/)]);
  // Hub has started again and hears nothing of the other one. Then nobody else would be told.
  await b.restart.stop();
  await b.restart.start();
  expect(await since(at)).not.toEqual([]);
});

test("a checker that goes silent and work that can start wake the coordinator once (B180)", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { b, place, since } = await desk();
  /** Time goes by, with Hub looking at its clock each minute. */
  const goBy = (ms: number) => {
    for (const end = Date.now() + ms; Date.now() < end; ) {
      vi.setSystemTime(Date.now() + minute);
      b.hub().tick();
    }
  };
  delegate(b);
  await b.app("Codex");
  await b.call("Codex", "c1", "queue");
  const id = b.issue("One", { reviewer: { kind: "Agent", name: "Codex" } });
  await b.deliver("Antigravity", "a1", id);
  const at = await place();
  expect(await since(at)).toEqual([]);
  goBy(5 * hour);
  expect(await since(at)).toEqual([
    "DE-1: finished work for you to review, by Antigravity (agent, a1)",
  ]);
  expect(await since(await place())).toEqual([]);
  // Work that can start, since what it waited for is finished, is told once as well.
  const first = b.issue("First");
  b.issue("Second", { dependencies: [first] });
  const kinds: NewsKind[] = ["work"];
  const free = await place({ kinds });
  await b.deliver("Antigravity", "a1", first);
  b.owner({ type: "close", id: first, request: requestOf(b) });
  expect(await since(free)).toContain("DE-3: can be started now");
  expect(await since(await place({ kinds }))).toEqual([]);
});

test("an access to one project is told when nothing it chose can come to it (B180)", async () => {
  const { b, file } = await desk();
  const { writeFileSync } = await import("node:fs");
  const grant = { type: "grant" as const, name: "Helper", projectId: b.project, write: true };
  const { secret } = await b.hub().open(grant);
  writeFileSync(`${file}.one`, secret);
  const none = await wait(b, `${file}.one`, { kinds: ["work", "checks"] });
  expect([none.code, none.waited]).toEqual([3, 0]);
  expect(none.text).toContain("for one project");
  const some = await wait(b, `${file}.one`, { kinds: ["work", "messages"], minutes: 1 });
  expect(some.code).toBe(0);
});

test("the owner's answer to a requirement it suggested wakes an agent, and says why (B231, PH-125)", async () => {
  const { b, place, since } = await desk();
  const propose = async (title: string, who = "Claude") => {
    await b.call(who, "waits", "propose", { title, why: "Players asked." });
    const { history } = b.store.get(b.project) as Project;
    const work = history.at(-1)?.work;
    if (work?.type !== "requirement") throw Error("no requirement");
    return { id: work.requirement.id, proposal: history.length };
  };
  const [clock, glow] = [await propose("Keep time"), await propose("Glow", "Antigravity")];
  const at = await place();
  b.owner({ type: "settle", ...glow, outcome: "drop" });
  expect(await since(at)).toEqual([]);
  b.owner({ type: "settle", ...clock, outcome: "drop", note: "It has one." });
  expect(await since(at)).toEqual(["DE-R1: your suggestion was answered, by Owner"]);
  const { requirement } = await b.call("Claude", "waits", "requirements", { id: "DE-R1" });
  expect(requirement).toMatchObject({ answer: { note: "It has one." } });
});
