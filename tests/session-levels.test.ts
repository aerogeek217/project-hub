import * as crypto_ from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";
import { closingHandoff } from "../packages/core/closing";
import { fieldsOf } from "../packages/core/control";
import { itemKeys } from "../packages/core/keys";
import { planLater, reviewerWords, waitsWords } from "../packages/core/levels";
import { isSpot, requests } from "../packages/core/requests";
import { boardLines, sessionBoard, sessionRow, startWords } from "../packages/core/sessionBoard";
import { workspace } from "../packages/core/work";
import { openSession, projectSessions } from "../packages/core/workSession";
import { here } from "./fixtures/led";
import { at, bench, iso, type Reply, setClock } from "./timed";

/* Work sessions where the owner sets how much they check (B63 with PH-5, PH-8, PH-9, PH-13). */
setClock();
vi.mock("node:crypto", async (load) => {
  const real = await load<typeof import("node:crypto")>();
  // Every close by an agent is picked, so each test knows what it gets.
  return { ...real, randomInt: vi.fn(() => 0) };
});
afterEach(() => vi.mocked(crypto_.randomInt).mockClear());

const report = { evidence: "Commit", verification: "Tests", remaining: "None" };
type Bench = Awaited<ReturnType<typeof bench>>;
const level = (b: Bench, to: string) => b.write(b.p, { type: "level", level: to });
const time = (when: string) => when.slice(11, 16);
/** What the panel and the item's detail say of some work, below its title. */
function lines({ get, p, store }: Bench, id: string) {
  const board = sessionBoard(get(p), new Date(), store.preferences().review);
  const row = board?.rows.find((r) => r.item.id === id);
  const names = {
    time,
    at: (when: string) => `at ${time(when)}`,
    key: (one: string) => itemKeys(get(p)).get(one) ?? "?",
  };
  return row && boardLines(get(p), row, new Date(), names);
}
const said = (b: Bench, id: string) => lines(b, id)?.map((l) => l.text);
/** A plan by an agent for some work, and its reply. */
const plan = ({ ask, p }: Bench, id: string, question = "Do it", who = "Builder/builder"): Reply =>
  ask(p, who, "decide", { id, question, why: "One step.", plan: true });
/** The owner's answer to the plan that waits on some work: 0 is go ahead. */
function answer({ get, p, write }: Bench, id: string, choice = 0, note?: string) {
  const open = [...requests(get(p)).values()].find((r) => r.on === id && !r.resolution);
  write(p, { type: "answer", id, request: open?.id, outcome: "answered", choice, note });
}
const handsOnByDefault = ({ store }: Bench) =>
  store.configure({ ...store.preferences(), review: { level: "hands-on" } }, undefined);
/** Some work, delivered and waiting for the owner's check. */
function delivered({ p, ask, issue }: Bench, title: string) {
  const id = issue(title);
  ask(p, "Tester/tester", "claim", { id });
  ask(p, "Tester/tester", "review", { id, note: "Ready", ...report, release: true });
  return id;
}
const alerts = ({ ask, p }: Bench, who = "Lead/lead"): Reply[] =>
  ask(p, who, "feed").alerts.filter((a: Reply) => a.kind === "ready");
const ready = (b: Bench) => alerts(b).map((a) => a.id);

test("work isn't free to start before the owner has approved its plan (B63, PH-5, PH-8)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign, write } = b;
  const first = delivered(b, "First");
  const next = issue("Next", { lane: "Now", dependencies: [first] });
  const session = start(300);
  at(10);
  assign(next, session);
  level(b, "hands-on");
  expect(said(b, next)).toContain("Blocked by DE-1");
  write(p, { type: "close", id: first });
  // What held it back is gone, and still nobody may start it.
  expect(said(b, next)).toContain("Needs a plan that you've approved");
  expect(ready(b)).toEqual([]);
  expect(plan(b, next, "Swap the parser")).toMatchObject({ ok: true });
  // It asks something of the owner, so it stands out as a question does.
  expect(lines(b, next)?.filter((line) => line.text.includes("answer"))).toEqual([
    { text: "Its plan is waiting for your answer", tone: "wait" },
  ]);
  expect(ready(b)).toEqual([]);
  answer(b, next, 1, "Keep the parser");
  expect(said(b, next)).toContain("Needs a new plan, because you sent the last one back");
  expect(ready(b)).toEqual([]);
  expect(plan(b, next, "Mend the parser")).toMatchObject({ ok: true });
  at(20);
  answer(b, next);
  // Free since the yes, not since the check. The yes waits in the feed, so no alert repeats it.
  expect(said(b, next)).toContain(`Ready to start since ${time(iso(20))}`);
  expect(ready(b)).toEqual([]);
  expect(ask(p, "Lead/lead", "feed", { waiting: true }).events).toMatchObject([
    { kind: "handoff", type: "assign", id: next },
    { kind: "decision", type: "answer", id: next, to: "Builder", question: "Mend the parser" },
  ]);
  expect(ask(p, "Builder/builder", "claim", { id: next })).toMatchObject({ ok: true });
});

test("work is free since the later of the owner's yes and what held it back (B63, PH-5, PH-8)", async () => {
  const b = await bench();
  const { p, issue, start, assign, write } = b;
  const first = delivered(b, "First");
  level(b, "hands-on");
  const next = issue("Next", { lane: "Now", dependencies: [first] });
  const session = start(300);
  assign(next, session);
  plan(b, next);
  at(10);
  answer(b, next);
  expect(said(b, next)).toContain("Blocked by DE-1");
  expect(ready(b)).toEqual([]);
  at(20);
  write(p, { type: "close", id: first });
  expect(alerts(b)).toMatchObject([
    { id: next, at: iso(20), because: { type: "close", id: first, key: "DE-1" } },
  ]);
  expect(said(b, next)).toContain(`Ready to start since ${time(iso(20))}`);
  // Nobody can start it in a pause, whatever went away before.
  write(p, { type: "session", action: { type: "pause", id: session } });
  expect(said(b, next)?.join()).not.toContain("Ready to start since");
  write(p, { type: "session", action: { type: "resume", id: session } });
  at(30);
  write(p, { type: "hold", id: next, reason: "Not yet" });
  expect(ready(b)).toEqual([]);
  at(40);
  write(p, { type: "unhold", id: next });
  expect(alerts(b)).toMatchObject([{ at: iso(40), because: { type: "unhold", id: next } }]);
});

test("a yes to a plan for the work above frees what is under it, again with each new yes (B63, PH-8)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign, write, item } = b;
  level(b, "hands-on");
  const top = issue("Parser", { lane: "Now" });
  const under = (title: string, more: object = {}) =>
    issue(title, { kind: "Subtask", parent: top, lane: "Now", ...more });
  // Nothing but the plan holds this one back.
  const piece = under("Read numbers");
  const elsewhere = issue("Read names", { kind: "Subtask", parent: issue("Other"), lane: "Now" });
  const session = start(300);
  assign(piece, session);
  at(10);
  plan(b, top, "Swap the parser", "Lead/lead");
  expect(said(b, piece)).toContain("Its plan is waiting for your answer");
  expect(ready(b)).toEqual([]);
  at(20);
  answer(b, top);
  const [once, ...others] = alerts(b);
  // Not for the work the plan is about, whose answer is in the feed.
  expect(others).toEqual([]);
  expect(once).toMatchObject({
    id: piece,
    at: iso(20),
    to: "Builder",
    because: { type: "answer", id: top, key: "DE-1" },
  });
  expect(once?.event).toBe(`ready@${once?.because.event}`);
  expect(said(b, piece)).toContain(`Ready to start since ${time(iso(20))}`);
  expect(ask(p, "Lead/lead", "acknowledge", { id: piece, event: once?.event })).toMatchObject({
    ok: true,
  });
  expect(ready(b)).toEqual([]);
  // Put there after the yes it is covered by it, but the yes isn't what made it free.
  at(30);
  const later = under("Read dates");
  const edit = (id: string, more: object, who = "") =>
    write(p, { type: "edit", id, fields: { ...fieldsOf(item(id) as never), ...more } }, who);
  edit(elsewhere, { parent: top });
  for (const id of [later, elsewhere]) {
    assign(id, session);
    expect(ready(b)).toEqual([]);
    expect(said(b, id)?.join()).not.toContain("Ready to start since");
    expect(ask(p, "Builder/builder", "inspect", { id })).toMatchObject({ plan: "approved" });
  }
  // An agent changes the work, so the yes is over, and a new one is a new cause.
  edit(top, { title: "Parser and printer" }, "Lead/lead");
  expect(said(b, piece)).toContain("Needs a plan that you've approved");
  plan(b, top, "Swap both", "Lead/lead");
  at(40);
  answer(b, top);
  const again = { at: iso(40), because: { type: "answer", id: top } };
  expect(alerts(b)).toMatchObject([piece, elsewhere, later].map((id) => ({ id, ...again })));
  expect(alerts(b)[0]?.event).not.toBe(once?.event);
  // Taken up and left again, it is no longer new that it can start.
  expect(ask(p, "Builder/builder", "claim", { id: piece })).toMatchObject({ ok: true });
  ask(p, "Builder/builder", "release", { id: piece, note: "Later" });
  expect(ready(b)).toEqual([elsewhere, later]);
  // Nor when the owner puts it back, though the yes still holds.
  edit(piece, { stage: "To do" });
  expect(ask(p, "Builder/builder", "inspect", { id: piece })).toMatchObject({ plan: "approved" });
  expect(ready(b)).toEqual([elsewhere, later]);
});

test("a newer plan that goes away again frees what it kept waiting (B63, PH-8)", async () => {
  const b = await bench();
  const { get, p, issue, write } = b;
  level(b, "hands-on");
  const top = issue("Parser", { lane: "Now" });
  const piece = issue("Read numbers", { kind: "Subtask", parent: top, lane: "Now" });
  plan(b, piece);
  at(10);
  answer(b, piece);
  expect(ready(b)).toEqual([]);
  plan(b, top, "All of it", "Lead/lead");
  const open = [...requests(get(p)).values()].find((r) => r.on === top && !r.resolution);
  at(20);
  write(p, { type: "answer", id: top, request: open?.id, outcome: "dismissed" });
  expect(alerts(b)).toMatchObject([
    { id: piece, at: iso(20), because: { type: "answer", id: top } },
  ]);
});

test("an answered plan waits on the agent until it sends a newer one (B63, PH-7)", async () => {
  const b = await bench();
  const { p, ask, issue, write } = b;
  level(b, "hands-on");
  const id = issue("Parser");
  const other = issue("Printer");
  const waits = () =>
    ask(p, "Lead/lead", "feed", { waiting: true }).events.map((e: Reply) => [e.type, e.question]);
  plan(b, id, "Swap it");
  answer(b, id, 1, "Keep it");
  expect(waits()).toEqual([["answer", "Swap it"]]);
  // A plan for other work, and a question about this one, say nothing about the answer.
  plan(b, other, "Print it");
  const asked = ask(p, "Builder/builder", "decide", {
    id,
    question: "Which one?",
    default: "The old one",
    options: [{ title: "The old one" }, { title: "The new one" }],
    recommend: 0,
  });
  expect(asked).toMatchObject({ ok: true });
  expect(waits()).toContainEqual(["answer", "Swap it"]);
  const decision = { id: crypto.randomUUID() };
  const choice = { request: asked.request.id, outcome: "answered", choice: 0, decision };
  write(p, { type: "answer", id, ...choice });
  plan(b, id, "Mend it");
  expect(waits()).not.toContainEqual(["answer", "Swap it"]);
  // The other answer isn't about a plan.
  expect(waits()).toContainEqual(["answer", "Which one?"]);
  expect(waits()).toContainEqual(["ask", "Mend it"]);
});

test("a follow-up is ready only when a claim on it would work (B63, PH-3)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign, write, seen, item } = b;
  level(b, "hands-on");
  const id = issue("Parser");
  const after = issue("Printer");
  assign(id, start(300), { followUp: after });
  const now = () => seen(id).followUp;
  const claim = (who = "Third/third") => ask(p, who, "claim", { id: after });
  expect(claim()).toMatchObject({ ok: false });
  expect(now()).toMatchObject({ id: after, ready: false });
  plan(b, after);
  expect(now()).toMatchObject({ ready: false });
  answer(b, after);
  expect(now()).toMatchObject({ ready: true });
  // The owner has it wait for other work.
  const other = issue("Other");
  const edit = (fields: object) =>
    write(p, { type: "edit", id: after, fields: { ...fieldsOf(item(after) as never), ...fields } });
  edit({ dependencies: [other] });
  expect(now()).toMatchObject({ ready: false });
  edit({ dependencies: [] });
  expect(now()).toMatchObject({ ready: true });
  // The reply to a claim says the same.
  plan(b, id);
  answer(b, id);
  const mine = () => ask(p, "Builder/builder", "claim", { id }).assignment?.followUp;
  expect(mine()).toMatchObject({ ready: true });
  expect(claim()).toMatchObject({ ok: true });
  expect(now()).toMatchObject({ stage: "Doing", ready: false });
  // Left half done, it can be taken up again.
  ask(p, "Third/third", "release", { id: after, note: "Later" });
  expect(now()).toMatchObject({ stage: "Doing", ready: true });
  write(p, { type: "hold", id: after, reason: "Not yet" });
  expect(now()).toMatchObject({ ready: false });
  write(p, { type: "unhold", id: after });
  expect(claim("Builder/builder")).toMatchObject({ ok: true });
  ask(p, "Builder/builder", "review", { id: after, note: "Ready", ...report, release: true });
  // A claim would only take it back from its check.
  expect(now()).toMatchObject({ stage: "Review", ready: false });
  // Put back it needs a new plan, unless the owner starts it themselves.
  edit({ stage: "Done" });
  edit({ stage: "To do" });
  expect(now()).toMatchObject({ stage: "To do", ready: false });
  edit({ stage: "Doing" });
  expect(now()).toMatchObject({ stage: "Doing", ready: true });
});

test("a follow-up's plan counts with only the owner's default in Hands-on (B63, PH-3)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign, seen } = b;
  const id = issue("Parser");
  const after = issue("Printer");
  assign(id, start(300), { followUp: after });
  const claimed = ask(p, "Builder/builder", "claim", { id });
  expect(claimed.assignment?.followUp).toMatchObject({ ready: true });
  handsOnByDefault(b);
  expect(seen(id).followUp).toMatchObject({ ready: false });
  ask(p, "Builder/builder", "release", { id, note: "Half done" });
  expect(ask(p, "Builder/builder", "claim", { id }).assignment?.followUp).toMatchObject({
    ready: false,
  });
});

test("a retest that lets work start sooner ends the owner's yes (B63, B52)", async () => {
  const b = await bench();
  const { p, ask, issue, write, item } = b;
  level(b, "hands-on");
  const first = issue("First");
  const next = issue("Next", { dependencies: [first] });
  const deliver = (candidate: string) => {
    ask(p, "Builder/builder", "claim", { id: first });
    const review = { id: first, note: "Ready", ...report, release: true, candidate };
    expect(ask(p, "Builder/builder", "review", review)).toMatchObject({ ok: true });
  };
  plan(b, first);
  answer(b, first);
  deliver("abc1234");
  const yes = () => {
    plan(b, next, "Test it", "Other/other");
    answer(b, next);
  };
  const retest = (was: string | null, candidate: string) =>
    write(p, { type: "retest", id: next, dependency: first, was, candidate }, "Lead/lead");
  const claim = () => ask(p, "Other/other", "claim", { id: next });
  yes();
  // The owner read "Even then this waits until DE-1 is done".
  expect(claim()).toMatchObject({ ok: false, reason: "blocked" });
  retest(null, "abc1234");
  expect(claim()).toMatchObject({ ok: false, reason: "forbidden" });
  expect(ask(p, "Other/other", "inspect", { id: next }).plan).toBe("needed");
  // Read with the retest in it, a newer candidate of the same work changes nothing.
  yes();
  write(p, { type: "return", id: first, note: "One more" });
  deliver("def5678");
  expect(item(next)?.retests).toMatchObject([{ candidate: "abc1234" }]);
  retest("abc1234", "def5678");
  expect(claim()).toMatchObject({ ok: true });
});

test("once work's time is over or paused, no refusal says to claim it (B63, PH-4)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign, write, item } = b;
  level(b, "hands-on");
  const id = issue("Parser");
  const session = start(300);
  assign(id, session, { minutes: 20 });
  const run = (type: string) => write(p, { type: "session", action: { type, id: session } });
  const says = () => ask(p, "Builder/builder", "inspect", { id }).levelSays;
  const byHand = (who: string) => {
    const fields = { ...fieldsOf(item(id) as never), stage: "Review" };
    try {
      write(p, { type: "edit", id, fields }, who);
    } catch (e) {
      return e as Error & { reason?: string; why?: string };
    }
    throw new Error("Moved to review by hand");
  };
  plan(b, id);
  run("pause");
  // What waits for the owner's answer waits for this as well.
  expect(plan(b, id, "Again", "Other/other").why).toBe(
    "A plan for DE-1 waits for the owner. Claim it once they say go ahead, and once the owner resumes its work session.",
  );
  answer(b, id);
  expect(says()).toBe(planLater("once the owner resumes its work session"));
  expect(plan(b, id, "Again").why).toBe(
    "The owner already said go ahead for DE-1. Claim it once the owner resumes its work session, or ask a question with options.",
  );
  const paused = ask(p, "Builder/builder", "claim", { id });
  expect(paused).toMatchObject({ ok: false, reason: "sessionPaused" });
  run("resume");
  expect(says()).not.toContain("Nobody can claim it now");
  expect(ask(p, "Builder/builder", "claim", { id })).toMatchObject({ ok: true });
  ask(p, "Builder/builder", "release", { id, note: "Half done" });
  // Nobody has it, and nothing else is in the way.
  expect(byHand("Lead/lead").why).toContain("Claim it");
  expect(plan(b, id, "Again").why).toContain("Claim it, or ask");
  run("pause");
  expect(byHand("Lead/lead")).toMatchObject({ reason: "sessionPaused", why: paused.why });
  run("resume");
  expect(ask(p, "Builder/builder", "claim", { id })).toMatchObject({ ok: true });
  // Its time is over, and so is the claim.
  at(31);
  const over = ask(p, "Other/other", "claim", { id });
  expect(over).toMatchObject({ ok: false, reason: "over" });
  expect(over.why).toContain("you can still write a last progress note, a review");
  for (const who of ["Builder/builder", "Lead/lead"])
    expect(byHand(who)).toMatchObject({ reason: "over", why: over.why });
  expect(plan(b, id, "Again").why).toBe(
    `DE-1 is already started, so it needs no plan. ${over.why}`,
  );
  // What it says still works does.
  const review = { id, note: "Ready", ...report };
  expect(ask(p, "Builder/builder", "review", review)).toMatchObject({ ok: true });
});

test("a bug in a paused session isn't said to need a claim of its own (B63, PH-4)", async () => {
  const b = await bench();
  const { p, get, ask, start, assign, write } = b;
  const id = delivered(b, "Parser");
  const check = [...requests(get(p)).values()].find((r) => r.on === id)?.id;
  const bug = { id: crypto.randomUUID(), title: "Drops lines", note: "The last one" };
  write(p, { type: "return", id, request: check, note: "Look again", bug });
  const session = start(300);
  assign(bug.id, session);
  expect(ask(p, "Builder/builder", "claim", { id })).toMatchObject({ ok: true });
  // It has a concern, so it goes to a check, and the claim on the work above isn't enough.
  const review = { id: bug.id, note: "Mended", ...report, concerns: ["security"] };
  const send = () => ask(p, "Builder/builder", "review", review);
  expect(send()).toMatchObject({ ok: false, reason: "expired" });
  expect(send().why).toContain("claim");
  write(p, { type: "session", action: { type: "pause", id: session } });
  const { why } = ask(p, "Builder/builder", "claim", { id: bug.id });
  expect(send()).toMatchObject({ ok: false, reason: "sessionPaused", why });
});

test("approved work that is held or waits says when it can be claimed (B63)", async () => {
  const b = await bench();
  const { p, get, ask, issue, write, start, assign } = b;
  const first = delivered(b, "First");
  level(b, "hands-on");
  const id = issue("Next", { dependencies: [first] });
  plan(b, id);
  answer(b, id);
  const says = () => ask(p, "Builder/builder", "inspect", { id }).levelSays;
  expect(says()).toBe(planLater("once DE-1 is done"));
  write(p, { type: "hold", id, reason: "Not yet" });
  expect(plan(b, id, "Again").why).toContain("Claim it once its hold is lifted, or ask");
  write(p, { type: "unhold", id });
  // A bug a check found needs no plan, and waits for the same things.
  const check = [...requests(get(p)).values()].find((r) => r.on === first)?.id;
  const bug = { id: crypto.randomUUID(), title: "Drops lines", note: "The last one" };
  write(p, { type: "return", id: first, request: check, note: "Look again", bug });
  write(p, { type: "hold", id: bug.id, reason: "Not yet" });
  expect(plan(b, bug.id).why).toContain("needs no plan. Claim it once its hold is lifted.");
  write(p, { type: "edit", id: first, fields: { kind: "Issue", title: "First", stage: "Done" } });
  expect(says()).not.toContain("Nobody can claim it now");
  // Timed work nobody started in its session needs more time.
  assign(id, start(60));
  at(61);
  expect(says()).toBe(planLater("once the owner or the coordinator has given it more time"));
});

test("work that names another agent to review it isn't offered for closing (B63)", async () => {
  for (const to of ["checkpoints", "delegated"]) {
    // The one it names is there, or another could look in its place (B89).
    const b = await bench(":memory:", undefined, () => here("Third"));
    const { p, ask, issue } = b;
    level(b, to);
    const id = issue("Parser", { reviewer: { kind: "Agent", name: "Third" } });
    const says = (who: string) => ask(p, who, "inspect", { id }).levelSays;
    expect(says("Lead/lead")).toBe(reviewerWords("Third"));
    // The one it names may close what another did.
    expect(says("Third/third")).not.toBe(reviewerWords("Third"));
    // While that one does the work itself nobody comes first.
    ask(p, "Third/third", "claim", { id });
    expect(says("Lead/lead")).toContain("Third is working on this now");
    ask(p, "Third/third", "release", { id });
    ask(p, "Builder/builder", "claim", { id });
    expect(says("Lead/lead")).toBe(reviewerWords("Third"));
    // Had it said that it did some of it, it couldn't review that any more.
    const half = issue("Printer", { reviewer: { kind: "Agent", name: "Third" } });
    ask(p, "Third/third", "claim", { id: half });
    ask(p, "Third/third", "release", { id: half, note: "Half done" });
    expect(ask(p, "Lead/lead", "inspect", { id: half }).levelSays).not.toBe(reviewerWords("Third"));
    const sent = ask(p, "Builder/builder", "review", {
      id,
      note: "Ready",
      ...report,
      release: true,
    });
    expect(sent).toMatchObject({ request: { for: "Third" } });
    expect(says("Lead/lead")).toBe(waitsWords(["Third"]));
    // Once that one has looked it waits for the owner, and for nobody before them.
    const request = sent.request.id;
    b.write(p, { type: "answer", id, request, outcome: "approved" }, "Third/third");
    expect(says("Lead/lead")).not.toContain("Third");
  }
});

test("alerts, the handoff and an item's row go by the owner's default alone (B63, PH-5, PH-8, PH-9)", async () => {
  const b = await bench();
  const { get, p, ask, store, issue, start, assign, write } = b;
  const first = delivered(b, "First");
  const next = issue("Next", { lane: "Now", dependencies: [first] });
  const after = issue("After that");
  assign(next, start(60), { followUp: after });
  write(p, { type: "close", id: first });
  const [free] = alerts(b);
  expect(free).toMatchObject({ id: next });
  const row = () =>
    sessionRow(get(p), next, new Date(), store.preferences().review)?.row ?? undefined;
  expect(row()).toMatchObject({ freed: iso(0), plan: null });
  handsOnByDefault(b);
  expect(row()).toMatchObject({ freed: null, plan: "needed" });
  // Without a plan it isn't free, so there is nothing to deal with.
  const settled = ask(p, "Lead/lead", "acknowledge", { id: next, event: free?.event });
  expect(settled).toMatchObject({ ok: true, state: "settled" });
  at(61);
  const rows: Reply[] = ask(p, "Lead/lead", "closing").next;
  expect(rows.find((one) => one.id === after)).toMatchObject({ ready: false, plan: "needed" });
});

test("the owner's default counts there too, and Checkpoints asks for no plan (B63)", async () => {
  const b = await bench();
  const { p, issue, start, assign, write } = b;
  const first = delivered(b, "First");
  const next = issue("Next", { lane: "Now", dependencies: [first] });
  assign(next, start(300));
  write(p, { type: "close", id: first });
  expect(ready(b)).toEqual([next]);
  handsOnByDefault(b);
  expect(ready(b)).toEqual([]);
  expect(said(b, next)).toContain("Needs a plan that you've approved");
  level(b, "checkpoints");
  expect(ready(b)).toEqual([next]);
});

test("where to go on says which work needs a plan first (B63, PH-9)", async () => {
  const b = await bench();
  const { get, p, ask, issue, start, assign } = b;
  const left = issue("Left over");
  const session = start(60);
  // What is to follow has no time limit, so later only a plan can stand in its way.
  const after = issue("After that");
  assign(left, session, { minutes: 30, followUp: after });
  at(61);
  const next = () => {
    const rows: Reply[] = ask(p, "Lead/lead", "closing").next;
    return [left, after].map((id) => rows.find((row) => row.id === id));
  };
  expect(next()).toMatchObject([{ ready: false }, { ready: true }]);
  for (const row of next()) expect(row).not.toHaveProperty("plan");
  level(b, "hands-on");
  expect(next()).toMatchObject([
    { ready: false, plan: "needed" },
    { ready: false, plan: "needed" },
  ]);
  const item = workspace(get(p)).items.get(left) as never;
  const words = (plan?: "needed") => startWords(get(p), item, new Date(), () => "", plan);
  // The session is over, which comes first. An agent can't start timed work whatever the plan.
  expect(words("needed")).toBe(words());
});

test("a spot check waits on nobody in the handoff, and the owner's Pass accepts the work (B63, PH-9)", async () => {
  const b = await bench();
  const { get, p, start, write } = b;
  level(b, "delegated");
  const session = start(60);
  const built = delivered(b, "Built");
  write(p, { type: "close", id: built, note: "Ran the tests" }, "Lead/lead");
  const spot = [...requests(get(p)).values()].find(isSpot);
  expect(spot).toMatchObject({ on: built });
  expect(spot?.resolution).toBeUndefined();
  write(p, { type: "session", action: { type: "finish", id: session } });
  expect(openSession(projectSessions(get(p)), new Date())).toBeFalsy();
  const row = () => closingHandoff(get(p), session, new Date())?.rows[0];
  expect(row()).toMatchObject({ outcome: "closed", waits: [] });
  write(p, { type: "close", id: built, request: spot?.id });
  expect(row()).toMatchObject({ outcome: "accepted", waits: [], accepted: { by: "Owner" } });
  // Who follows the feed reads of it as they did of the close.
  const { events } = b.ask(p, "Lead/lead", "feed");
  expect(events.slice(-2)).toMatchObject([
    { kind: "result", type: "close", id: built, unchecked: true, state: "info" },
    { kind: "result", type: "close", id: built, request: { id: spot?.id }, state: "info" },
  ]);
  // A spot check that ends because the work is taken up again is no Pass.
  const again = delivered(b, "Built again");
  write(p, { type: "close", id: again, note: "Ran the tests" }, "Lead/lead");
  const fields = { ...fieldsOf(b.item(again) as never), stage: "Doing" };
  write(p, { type: "edit", id: again, fields }, "Lead/lead");
  expect(b.ask(p, "Lead/lead", "feed", { progress: true }).events.at(-1)).toMatchObject({
    kind: "progress",
    type: "edit",
    id: again,
  });
});

test("work an agent files from a discussion waits for triage at every level (B63, PH-13)", async () => {
  for (const to of ["hands-on", "checkpoints", "delegated"]) {
    const b = await bench();
    const { get, p, store } = b;
    level(b, to);
    const requestId = crypto.randomUUID();
    const by = { kind: "Agent", name: "Builder", grant: "g-Builder" } as const;
    const started = {
      projectId: p,
      requestId: crypto.randomUUID(),
      discussion: null,
      action: {
        type: "start",
        kind: "question",
        subject: "Which parser?",
        body: "The old one drops lines.",
        to: null,
        audience: "project",
      },
    };
    const { entry } = store.discuss(started, "g-Builder/builder", by);
    store.discuss(
      {
        projectId: p,
        requestId,
        discussion: entry.id,
        action: { type: "followUp" },
        item: {
          expectedRevision: get(p).revision,
          fields: { kind: "Issue", title: "Mend the parser" },
        },
      },
      "g-Builder/builder",
      by,
    );
    expect(workspace(get(p)).items.get(requestId)?.suggestion).toBe("open");
    // Its tool makes none at all.
    const action = { type: "followUp" };
    const made = b.ask(p, "Builder/builder", "discuss", { discussion: entry.id, action });
    expect(made).toMatchObject({ ok: false, reason: "invalid" });
  }
});

test("time that is over or paused stops nobody from checking what was finished (B63, PH-4)", async () => {
  let connected = true;
  const b = await bench(":memory:", () => connected);
  const { p, ask, issue, start, assign, write } = b;
  level(b, "delegated");
  const session = start(300);
  const row = (id: string, who = "Lead/lead"): Reply =>
    ask(p, who, "queue").items.find((one: Reply) => one.id === id);
  const send = (id: string, minutes: number) => {
    assign(id, session, { minutes });
    ask(p, "Builder/builder", "claim", { id });
    return ask(p, "Builder/builder", "review", { id, note: "Ready", ...report, release: true });
  };
  const id = issue("Parser");
  const request = send(id, 20).request.id;
  connected = false;
  // One the owner has, which an agent may be first with, and one that isn't finished.
  const theirs = issue("Printer");
  send(theirs, 20);
  connected = true;
  const going = issue("Reader");
  assign(going, session, { minutes: 20 }, { to: "Lead" });
  ask(p, "Lead/lead", "claim", { id: going });
  write(p, { type: "session", action: { type: "pause", id: session } });
  // Paused, there is nothing more to say of what waits for a check.
  for (const one of [id, theirs]) {
    expect(row(one)).not.toHaveProperty("timeGate");
    expect(row(one).review.says).not.toContain("time");
  }
  expect(row(going)).toMatchObject({ timeGate: { reason: "sessionPaused" } });
  write(p, { type: "session", action: { type: "resume", id: session } });
  at(60);
  const more =
    "Its time is over, so if you return it, also give it more with assign, or nobody can claim it.";
  for (const one of [id, theirs]) {
    expect(row(one)).not.toHaveProperty("timeGate");
    expect(row(one).review.says.endsWith(` ${more}`)).toBe(true);
    expect(ask(p, "Lead/lead", "inspect", { id: one }).levelSays).toBe(row(one).review.says);
  }
  expect(row(going)).toMatchObject({ timeGate: { reason: "over" } });
  // The one that did it hands it on, so it isn't told how to take it back.
  expect(row(id, "Builder/builder").review.says).not.toContain(more);
  // It is as the words say: checking works, and what is sent back needs more time first.
  write(p, { type: "close", id: theirs, note: "Ran the tests" }, "Lead/lead");
  write(p, { type: "return", id, request, note: "Drops lines" }, "Lead/lead");
  const claim = () => ask(p, "Builder/builder", "claim", { id });
  expect(claim()).toMatchObject({ ok: false, reason: "over" });
  assign(id, session, { minutes: 120 }, { was: 20 });
  expect(claim()).toMatchObject({ ok: true });

  // Once the session itself is over, more of its time is no help, and taking the limit off is.
  const last = ask(p, "Builder/builder", "review", { id, note: "Ready", ...report, release: true });
  at(400);
  expect(row(id).review.says).toMatch(
    /Its work session is over, so if you return it, also take its limit off with assign and terms: null, or nobody can claim it\.$/,
  );
  write(p, { type: "return", id, request: last.request.id, note: "Still does" }, "Lead/lead");
  expect(claim()).toMatchObject({ ok: false, reason: "over" });
  const to = { kind: "Agent", name: "Builder" };
  write(p, { type: "assign", id, to, was: 120, terms: null }, "Lead/lead");
  expect(claim()).toMatchObject({ ok: true });
});
