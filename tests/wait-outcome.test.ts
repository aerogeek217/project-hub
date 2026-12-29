import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import { tools } from "../packages/contracts/clients";
import { workCommand } from "../packages/contracts/work";
import { entriesOn, ofItem, workSaid } from "../packages/core/activity";
import { reportsOn } from "../packages/core/agentsPage";
import { inboxRows } from "../packages/core/inboxPage";
import { issueStands, rowsOf } from "../packages/core/issueStands";
import type { There } from "../packages/core/trail";
import { whatItIs } from "../packages/core/whatNext";
import { workspace } from "../packages/core/work";
import { at, bench, iso, type Reply, setClock, uuid } from "./timed";

/*
 * How a wait came out, for whoever reads it, and which wait someone means (B186, ADR 0089). The
 * command that says it is in end-wait.test.ts. Synthetic projects in memory only.
 */
setClock();
const said = "It ran out of memory";
async function desk(lead = true) {
  const there: There = ["Lead", "Builder", "Nav"].map((name) => ({
    ...{ name, client: `g-${name}`, sessions: [] },
  }));
  const b = await bench(
    ":memory:",
    () => true,
    () => there,
  );
  if (lead) b.write(b.p, { type: "level", level: "delegated", coordinator: "Lead" });
  const id = b.issue("Pump housing");
  const call = (who: string, operation: string, payload: object = {}, more: Reply = {}) =>
    b.ask(b.p, who, operation, payload, more);
  const letGo = (more: Reply = {}) => {
    call("Builder/b", "claim", { id });
    return call("Builder/b", "release", { id, note: "Six hours", wait: { for: "The run" } }, more);
  };
  const end = (payload: object = {}, who = "Nav/n", more: Reply = {}) =>
    call(who, "endWait", { id, note: said, ...payload }, more);
  const goes = () => ({ standard: { review: undefined, now: Date.now() }, there });
  const inbox = () =>
    inboxRows({ projects: [b.get(b.p)], now: Date.now(), standard: undefined, there });
  const page = () => {
    const p: Project = b.get(b.p);
    const item = workspace(p).items.get(id);
    if (!item) throw Error("gone");
    return issueStands(p, item, goes(), rowsOf(inbox(), id)[0]);
  };
  return { ...b, id, call, letGo, end, goes, inbox, page };
}

test("whoever reads the issue hears how its wait came out (B186)", async () => {
  for (const [outcome, words] of [
    ["result", "ended with a result"],
    ["no-result", "ended without a result"],
  ] as const) {
    const d = await desk();
    d.letGo();
    at(10);
    expect(d.end({ outcome })).toMatchObject({ ok: true, key: "DE-1" });
    const over = { by: "Nav", at: iso(10), note: said, outcome };
    const wait = { over, says: expect.stringMatching(`^The wait ${words} and nobody is`) };
    expect(d.call("Lead/l", "inspect", { id: d.id })).toMatchObject({
      wait,
      activity: [{ type: "release" }, { type: "endWait", note: said, outcome }],
    });
    expect(d.call("Lead/l", "queue").items[0]).toMatchObject({ wait });
    expect(d.call("Lead/l", "feed", { waiting: true }).events).toMatchObject([
      { type: "endWait", note: said, wait: { over: true, outcome } },
    ]);
    expect(d.page().more?.text).toMatch(
      new RegExp(
        `^Builder \\(session b\\) stopped working on this at .+\\. Nav said at .+ that the wait ${words}: `,
      ),
    );
    // It is still there to read once someone goes on.
    d.call("Nav/n", "claim", { id: d.id });
    expect(d.call("Lead/l", "inspect", { id: d.id }).activity[1]).toMatchObject({ outcome });
    const { p, get } = d;
    const { items } = workspace(get(p));
    const [entry] = entriesOn(get(p), d.id).filter(
      (one) => "work" in one && ofItem(one) && one.work.type === "endWait",
    );
    if (!entry || "back" in entry) throw Error("not there");
    expect(workSaid(entry, items)).toBe(`Nav said that the wait on “Pump housing” ${words}`);
    const item = d.item(d.id);
    if (!item) throw Error("gone");
    expect(reportsOn(get(p), item, { name: "Nav" } as never)[1]?.says).toBe(
      `Said that the wait ${words}`,
    );
    d.store.close();
  }
});

test("the Inbox says how it came out for whom the owner has to wake an agent (B186)", async () => {
  const d = await desk(false);
  d.letGo();
  const what = () => d.inbox().map(({ opens }) => whatItIs(opens, d.goes()).text);
  expect(what()).toEqual(["Work Builder stopped, to continue later."]);
  d.end({ outcome: "no-result" });
  expect(what()).toEqual(["Work Builder stopped, and the wait ended without a result."]);
  d.store.close();
});

test("without an outcome every word is what it was (B186)", async () => {
  const d = await desk(false);
  d.letGo();
  d.end();
  expect(d.item(d.id)?.wait).toMatchObject({ kind: "wake", over: { note: said } });
  const { wait, activity } = d.call("Lead/l", "inspect", { id: d.id });
  expect(Object.keys(wait.over)).toEqual(["by", "at", "note"]);
  expect(wait.says).toMatch(/^The wait is over and nobody is working on this\./);
  expect(activity.at(-1)).not.toHaveProperty("outcome");
  expect(d.call("Lead/l", "feed", { waiting: true }).events[0]?.wait).toEqual({
    ...{ for: "The run", from: "Builder (agent, b)", over: true },
  });
  expect(d.page().more?.text).toMatch(
    /^Builder \(session b\) stopped working on this at .+\. Nav said at .+ that it can continue: It ran/,
  );
  expect(d.inbox().map(({ opens }) => whatItIs(opens, d.goes()).text)).toEqual([
    "Work Builder stopped, ready to continue.",
  ]);
  d.store.close();
});

test("release names the wait, also when it is sent again after the next one began (B186)", async () => {
  const d = await desk();
  const requestId = uuid();
  const first = d.letGo({ requestId });
  expect(first.wait).toEqual({ since: iso(0) });
  expect(d.call("Lead/l", "queue").items[0].wait.since).toBe(first.wait.since);
  at(5);
  const next = d.letGo();
  expect(next.wait).toEqual({ since: iso(5) });
  const again = d.call(
    "Builder/b",
    "release",
    { id: d.id, note: "Six hours", wait: { for: "The run" } },
    { requestId },
  );
  expect(again).toMatchObject({ ok: true, wait: { since: iso(0) } });
  // What is said of the next one isn't said of this.
  expect(again).not.toHaveProperty("says");
  // One without a wait has no such name.
  d.call("Builder/b", "claim", { id: d.id });
  expect(d.call("Builder/b", "release", { id: d.id })).not.toHaveProperty("wait");
  d.store.close();
});

test("the tool ends only the wait it names, and says why it ended none (B186)", async () => {
  const d = await desk();
  const { since } = d.letGo().wait;
  at(5);
  d.letGo();
  const before = d.get(d.p);
  const no = { ok: false, reason: "invalid" };
  expect(d.end({ since })).toMatchObject({
    ...{ ...no, cause: "other-wait" },
    why: "That wait is over, and this is now waiting for something else.",
  });
  expect(d.end({ since: iso(3) })).toMatchObject({
    ...no,
    why: expect.stringContaining("No wait here began at that time."),
  });
  expect(d.end({ since: iso(3) })).not.toHaveProperty("cause");
  expect(d.end({ since: "yesterday" })).toMatchObject({
    ...no,
    why: "since takes the time a wait began, exactly as Hub gives it.",
  });
  expect(d.end({ outcome: "worked" })).toMatchObject({
    ...no,
    why: "outcome has to be result or no-result.",
  });
  expect(d.get(d.p)).toEqual(before);
  expect(d.end({ since: iso(5), outcome: "result" }).ok).toBe(true);
  expect(d.end({ since: iso(5) })).toMatchObject({ ...no, cause: "over" });
  // The first one is over for longer than this.
  expect(d.end({ since })).toMatchObject({ cause: "other-wait" });
  d.call("Nav/n", "claim", { id: d.id });
  expect(d.end()).toMatchObject({
    ...{ ...no, cause: "no-wait" },
    why: "Nav is working on this, so there's no wait to end.",
  });
  d.call("Nav/n", "release", { id: d.id });
  expect(d.end({ since })).toMatchObject({
    ...{ ...no, cause: "no-wait" },
    why: "This isn't waiting for a wake-up, so there's nothing to end.",
  });
  d.store.close();
});

test("a wait that the owner took back the end of can be ended again (B186)", async () => {
  const d = await desk(false);
  const { since } = d.letGo().wait;
  d.write(d.p, { type: "endWait", id: d.id, outcome: "result" });
  expect(d.end({ since })).toMatchObject({
    cause: "over",
    why: expect.stringMatching(/^The owner already said/),
  });
  const event = d.get(d.p).revision;
  d.write(d.p, { type: "undo", event });
  expect(d.end({ since, outcome: "no-result" }).ok).toBe(true);
  expect(d.item(d.id)?.wait).toMatchObject({ over: { outcome: "no-result", by: { name: "Nav" } } });
  d.store.close();
});

test("only the end of a wait goes without the project's revision (B186)", async () => {
  const d = await desk();
  const { since } = d.letGo().wait;
  const old = d.get(d.p).revision;
  d.write(d.p, { type: "comment", id: d.id, note: "Good luck" });
  // An older connector sends it, and hears that it's stale as before.
  expect(d.end({ expectedRevision: old })).toMatchObject({ ok: false, reason: "conflict" });
  expect(d.end({ since, expectedRevision: undefined }).ok).toBe(true);
  for (const operation of ["claim", "release", "progress"])
    expect(
      d.call("Nav/n", operation, { id: d.id, note: "x", expectedRevision: undefined }),
    ).toMatchObject({ ok: false, reason: "invalid" });
  d.store.close();
});

test("the contracts take an outcome and a time only there, and nothing else (B186)", () => {
  const id = uuid();
  const action = { type: "endWait", id, since: iso(0), outcome: "no-result" };
  const command = { projectId: uuid(), requestId: uuid(), expectedRevision: 1 };
  expect(workCommand.safeParse({ ...command, action }).success).toBe(true);
  for (const wrong of [{ outcome: "worked" }, { since: "2026-12-26T14:05:09Z" }, { more: 1 }])
    expect(workCommand.safeParse({ ...command, action: { ...action, ...wrong } }).success).toBe(
      false,
    );
  // No agent says with the tool that a program calls.
  const said = { id: "DE-1", note: "x" };
  expect(tools.endWait.safeParse(said).success).toBe(true);
  expect(tools.endWait.safeParse({ ...said, command: true }).success).toBe(false);
  expect(tools.release.safeParse({ ...said, outcome: "result" }).success).toBe(false);
});

test("text that hides something is refused with an outcome as well (B186)", async () => {
  const d = await desk();
  d.letGo();
  expect(d.end({ note: "a\u202eb", outcome: "result" })).toMatchObject({
    ...{ ok: false, reason: "invalid" },
  });
  expect(d.item(d.id)?.wait).not.toHaveProperty("over");
  d.store.close();
});
