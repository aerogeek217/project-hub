import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { agentName, Sessions, workFailure } from "../apps/desktop/agents";
import { helperNamed, raise } from "../packages/contracts/requests";
import type { ReviewLevel, WorkInput } from "../packages/contracts/work";
import { workEvent } from "../packages/contracts/work";
import { settledWords } from "../packages/core/checks";
import { dispatch } from "../packages/core/clients";
import { contextPages } from "../packages/core/context";
import { dispatchAction, queueFor, queueLimit } from "../packages/core/control";
import { handedWords, leftButton, leftWaiting, leftWords } from "../packages/core/coordinatorPage";
import { agentSays, helperWords, waitsFor, waitsSays } from "../packages/core/coordinators";
import { focus, inAgentReview, reviewText, waiting } from "../packages/core/focus";
import { agentWords } from "../packages/core/levels";
import { checkedWords, openOn, requests, spotOn, uncheckedWords } from "../packages/core/requests";
import { facts } from "../packages/core/rollup";
import { workspace } from "../packages/core/work";
import { callOwner } from "../packages/platform/channel";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import {
  type As,
  bench,
  builder,
  catalog,
  issue,
  now,
  owner,
  refusal,
  temp,
} from "./fixtures/requirements";

/*
 * Coordinators check finished work in Delegated (B63). Synthetic projects, in memory or in
 * temporary catalogs only. The random runs are in coordinators-model.test.ts.
 */

// The real store draws one close in five for the owner to look at, which would add a check to
// what these tests read back. Here it never does. `pick` in the fixture is the draw in core.
vi.mock("node:crypto", async (load) => ({
  ...(await load<typeof import("node:crypto")>()),
  randomInt: () => 1,
}));

type Bench = ReturnType<typeof bench>;
/** One connection with full access and three sessions of it, the last a one-shot call with none. */
const lead: As = { client: "c/lead", agent: "Coordinator" };
const mate: As = { client: "c/mate", agent: "Coordinator" };
const bare: As = { client: "c", agent: "Coordinator" };
/** Another connection. */
const other: As = { client: "d/other", agent: "Third" };
const worker: As = { client: "g/worker", agent: "Builder" };
const tried = "Played it for an hour; tests pass";
const level = (level: ReviewLevel | null, capability?: string): WorkInput => ({
  type: "level",
  level,
  ...(capability ? { capability } : {}),
});
const epic = (title: string) => ({ type: "create", fields: { kind: "Epic", title } }) as WorkInput;
/** A project left to agents, with an agent connected that could check their work. */
function delegated() {
  const b = bench();
  b.act(level("delegated"));
  b.state.coordinator = true;
  return b;
}
const check = (b: Bench, id: string) => openOn(b.state.p, id).find((r) => r.kind !== "decide");
/** Who an item's open check waits for. */
const waitsOn = (b: Bench, id: string) => {
  const r = check(b, id);
  return r?.for?.kind === "Coordinator" ? "coordinator" : r?.for ? r.for.name : r && "owner";
};
const claim = (b: Bench, id: string, as = worker) =>
  b.act({ type: "claim", id, worker: { kind: "Agent", name: as.agent ?? "" } }, as);
const close = (b: Bench, id: string, as: As, more: object = {}) =>
  b.act({ type: "close", id, note: tried, ...more } as WorkInput, as);
const back = (b: Bench, id: string, as: As, more: object = {}) =>
  b.act({ type: "return", id, note: "It hums", ...more } as WorkInput, as);
const hand = (b: Bench, id: string, request: string | undefined, as: As, more: object = {}) =>
  b.act({ type: "answer", id, request, outcome: "approved", ...more } as WorkInput, as);
/** The row this agent has in `queue` for an item, if it has one. */
const row = (b: Bench, id: string, as: As, full = true) =>
  queueFor([b.state.p], as.agent ?? "", as.client, b.state.standard, now.getTime(), { full }).find(
    (one) => one.id === id,
  );
/** What nobody may come for. `connected` is whether a coordinator is, or that Hub can't say yet. */
const left = (b: Bench, connected: boolean | "unknown" = true, days = 0) =>
  leftWaiting([b.state.p], {
    standard: b.state.standard,
    coordinator: connected === "unknown" ? undefined : connected,
    now: now.getTime() + days * 86_400_000,
  });

/* Where a check goes */

test("in Delegated a review waits for any coordinator, and for the owner wherever none could settle it", () => {
  const b = delegated();
  const need = b.need("Stay in tune", { criteria: [{ text: "Within a cent" }] });
  const sent = (more: object = {}, extra: object = {}, review: object = {}) => {
    const id = b.act(issue("Trim the oscillator", more, extra));
    claim(b, id);
    b.act({ type: "review", id, note: "Ready", release: true, ...review } as WorkInput, worker);
    return id;
  };
  const goes = (...of: Parameters<typeof sent>) => waitsOn(b, sent(...of));
  const plain = sent();
  expect(waitsOn(b, plain)).toBe("coordinator");
  expect(b.item(plain).check).toEqual({ kind: "review", for: [] });
  // Out of Needs you and its counts, and it says so.
  expect([waiting(b.item(plain)), inAgentReview(b.item(plain))]).toEqual([false, true]);
  expect(reviewText(b.item(plain))).toBe("Waiting for a coordinator");
  expect(focus(b.state.p, () => 0).waiting).toBe(0);
  expect(goes({ kind: "Subtask", parent: plain })).toBe("coordinator");

  // An agent the work names comes first. One that is the worker is nobody, and a person is the owner's.
  expect(goes({ reviewer: { kind: "Agent", name: "Third" } })).toBe("Third");
  expect(goes({ reviewer: builder })).toBe("coordinator");
  expect(goes({ reviewer: { kind: "Human", name: "Ann" } })).toBe("owner");
  // A name no agent can have is nobody to wait for.
  expect(goes({ reviewer: { kind: "Agent", name: "\u200b" } })).toBe("owner");

  // Only the owner could close these: marked, a concern of its own or of a step under it, and the
  // last piece of what they asked for, also when it is this review that says so.
  expect(goes({}, { ownerCheck: true })).toBe("owner");
  expect(goes({}, {}, { concerns: ["security"] })).toBe("owner");
  const under = b.act(issue("Tune the filter"));
  claim(b, under);
  const step = { kind: "Subtask", title: "Store the token", parent: under } as const;
  const task = b.act({ type: "create", fields: step }, worker);
  b.act({ type: "review", id: task, note: "Done", concerns: ["security"] } as WorkInput, worker);
  b.act({ type: "review", id: under, note: "Ready", release: true }, worker);
  expect(waitsOn(b, under)).toBe("owner");
  expect(goes({}, { cites: [need] })).toBe("owner");
  const linked = b.need("Fit in a pocket", { criteria: [{ text: "Thin enough" }] });
  const criteria = [{ requirement: linked, criterion: 1, met: "yes", evidence: "Measured it" }];
  expect(goes({}, {}, { verify: { criteria } })).toBe("owner");
  // Not the last once there is more to do for it.
  const both = b.need("Run on a battery", { criteria: [{ text: "For a day" }] });
  b.act(issue("Choose a battery", {}, { cites: [both] }));
  const some = [{ ...criteria[0], requirement: both }];
  expect(goes({}, {}, { verify: { criteria: some } })).toBe("coordinator");

  // With nobody connected that could check it, the owner has it at once.
  b.state.coordinator = false;
  expect(goes()).toBe("owner");
  // What was sent before stays where it is, and what is sent from now on has somebody again.
  expect(waitsOn(b, plain)).toBe("coordinator");
  b.state.coordinator = true;
  expect(goes()).toBe("coordinator");
});

test("everywhere else a review goes to the owner as before, whoever is connected", () => {
  for (const set of [undefined, "checkpoints", "hands-on"] as const) {
    const b = bench();
    b.state.coordinator = true;
    if (set) b.act(level(set));
    const id = b.act(issue("Trim the oscillator"));
    b.move(id, { stage: "Doing" });
    b.deliver(id, worker);
    expect([set, waitsOn(b, id)]).toEqual([set, "owner"]);
    expect(row(b, id, lead)).toBeUndefined();
    expect(left(b, false, 9)).toEqual([]);
  }
  // The level of the area decides, and an epic's own check is the owner's.
  const b = bench();
  b.state.coordinator = true;
  const audio = b.act(epic("Audio"));
  b.act(level("delegated", audio));
  const [inside, outside] = [audio, null].map((parent) => {
    const id = b.act(issue("Trim the oscillator", { parent }));
    b.deliver(id, worker);
    return waitsOn(b, id);
  });
  expect([inside, outside]).toEqual(["coordinator", "owner"]);
  b.deliver(audio, worker);
  expect(waitsOn(b, audio)).toBe("owner");
});

test("the history takes the new shapes, and the older ones as before", () => {
  const id = crypto.randomUUID();
  const review = (who: object | null) =>
    raise.safeParse({ id, kind: "review", for: who, grant: "g", review: {} }).success;
  expect(review({ kind: "Coordinator" })).toBe(true);
  expect(review(builder)).toBe(true);
  expect(review({ kind: "Coordinator", name: "Third" })).toBe(false);
  expect(review({ kind: "Agent" })).toBe(false);
  expect(review(null)).toBe(false);
  // Hub writes a helper's name only with a close by an agent that the owner hasn't checked.
  const b = delegated();
  const work = b.act(issue("Trim the oscillator"));
  close(b, work, lead, { request: b.deliver(work, lead), doneBy: "Builder" });
  const entry = b.state.p.history.at(-1)?.work as object;
  const { unchecked: _unchecked, ...checked } = entry as { unchecked?: true };
  expect(workEvent.safeParse(entry).success).toBe(true);
  expect(workEvent.safeParse(checked).success).toBe(false);
  expect(workEvent.safeParse({ ...entry, type: "comment" }).success).toBe(false);
});

/* Who may check it */

test("in Delegated each session is an agent of its own, and a write without one counts as them all", () => {
  const b = delegated();
  const before = () => {
    const id = b.act(issue("Trim the oscillator"));
    return { id, request: b.deliver(id, lead) };
  };
  const tries = (id: string, request: string, as: As) => {
    const was = b.state.p;
    try {
      close(b, id, as, { request });
      return "closed";
    } catch {
      return /^Work can't be closed by the agent that did it\./.exec(
        refusal(() => close(b, id, as, { request })).why ?? "",
      )?.[0];
    } finally {
      b.state.p = was;
    }
  };
  const did = "Work can't be closed by the agent that did it.";
  const { id, request } = before();
  // Another session of the same connection may, and so may another connection. The one that did
  // it may not, and neither may a call that can't say which session it is.
  expect([mate, other, lead, bare].map((as) => tries(id, request, as))).toEqual([
    "closed",
    "closed",
    did,
    did,
  ]);
  // Nor one of another connection whose session has the same name: they are told apart together.
  expect(tries(id, request, { client: "d/lead", agent: "Third" })).toBe("closed");
  // Sent by a call without a session, it may have been any session's of that connection.
  const once = b.act(issue("Tune the filter"));
  const sent = b.deliver(once, bare);
  expect([mate, lead, other].map((as) => tries(once, sent, as))).toEqual([did, did, "closed"]);
  // An entry from before B55 doesn't say which session wrote it. The claim does while the work
  // was held, and once that was let go of it may have been any session's.
  const held = b.act(issue("Clean the keys"));
  claim(b, held, lead);
  const kept = b.act({ type: "review", id: held, note: "Ready", release: false }, lead);
  const p = b.state.p;
  const old = p.history.map(({ session: _, ...entry }) => entry);
  b.state.p = { ...p, id: crypto.randomUUID(), history: old };
  expect([mate, lead].map((as) => tries(held, kept, as))).toEqual(["closed", did]);
  expect([mate, lead, other].map((as) => tries(id, request, as))).toEqual([did, did, "closed"]);
  b.state.p = p;
  // Filed without one it may be any session's, until one of them has done it: then the others
  // aren't the one that did.
  const loose = b.act(issue("Print the label"), bare);
  const done = b.deliver(loose, lead);
  expect([lead, bare, mate].map((as) => tries(loose, done, as))).toEqual([did, did, "closed"]);
  // Filed and started by one session, and never worked on by another.
  const alone = b.act(issue("Label the pots"), lead);
  b.move(alone, { stage: "Doing" }, lead);
  expect(refusal(() => close(b, alone, lead)).reason).toBe("invalid");
  b.move(alone, { stage: "Review" }, lead);
  expect(refusal(() => close(b, alone, lead)).why).toBe(
    "Work can't be closed by the agent that filed it until another agent has worked on it. Send it with review first, which says what was done.",
  );
  close(b, alone, mate);
  expect(b.item(alone).stage).toBe("Done");
});

test("at the other levels, and on an epic, sessions of one connection stay one agent", () => {
  const did = "Work can't be closed by the agent that did it.";
  for (const set of [undefined, "checkpoints"] as const) {
    const b = bench();
    b.state.coordinator = true;
    if (set) b.act(level(set));
    const id = b.act(issue("Trim the oscillator"));
    b.deliver(id, lead);
    for (const as of [lead, mate, bare])
      expect(refusal(() => close(b, id, as)).why, as.client).toBe(did);
    close(b, id, other);
  }
  const b = delegated();
  const audio = b.act(epic("Audio"));
  b.deliver(audio, lead);
  for (const as of [lead, mate, bare])
    expect(refusal(() => close(b, audio, as)).why, as.client).toBe(did);
  close(b, audio, other);
});

test("work moved to Delegated since, and out of it, is judged by where it is now", () => {
  const b = bench();
  b.state.coordinator = true;
  const id = b.act(issue("Trim the oscillator"));
  b.deliver(id, lead);
  expect(refusal(() => close(b, id, mate)).why).toBe(
    "Work can't be closed by the agent that did it.",
  );
  b.act(level("delegated"));
  // The check that waits for the owner stays with them, and a coordinator may be first.
  expect(waitsOn(b, id)).toBe("owner");
  expect(row(b, id, mate)?.review).toEqual({
    by: "Coordinator (agent, lead)",
    says: waitsSays.first,
  });
  expect(row(b, id, lead)).toBeUndefined();
  close(b, id, mate);
  expect(b.item(id).stage).toBe("Done");
});

/* Settling it */

test("a coordinator closes, returns or hands over what waits, and the next one hears who was first", () => {
  const b = delegated();
  const sent = () => {
    const id = b.act(issue("Trim the oscillator"));
    return { id, request: b.deliver(id, worker) };
  };
  const nothing = ", so there is nothing left to check.";
  const late = (id: string, request: string, words: string) => {
    const why = `${words}${nothing}`;
    for (const write of [
      () => close(b, id, mate, { request }),
      () => back(b, id, mate, { request }),
      () => hand(b, id, request, mate),
    ])
      expect(refusal(write)).toEqual({ reason: "invalid", why });
    // Without the request it says the same, once the work has left Review.
    if (b.item(id).stage !== "Review")
      for (const write of [() => close(b, id, mate), () => back(b, id, mate)])
        expect(refusal(write)).toEqual({ reason: "invalid", why });
  };

  const one = sent();
  // Named only by the row, it is told which request to pass, and that a note is needed.
  expect(refusal(() => close(b, one.id, lead)).why).toBe(
    `A check that waits for a coordinator is open on this. Close it with close, passing that check's ID as request: ${one.request}.`,
  );
  expect(refusal(() => b.move(one.id, { stage: "Done" }, lead)).why).toContain(one.request);
  const bareNote = { type: "close", id: one.id, request: one.request } as const;
  expect(refusal(() => b.act(bareNote, lead)).reason).toBe("invalid");
  close(b, one.id, lead, { request: one.request });
  expect(b.item(one.id)).toMatchObject({ stage: "Done", lease: null });
  expect(b.item(one.id).check).toBeUndefined();
  expect(b.request(one.request).resolution).toMatchObject({
    outcome: "approved",
    unchecked: true,
    by: { agent: "Coordinator", session: "lead" },
  });
  late(one.id, one.request, "Coordinator has already closed this");

  const two = sent();
  back(b, two.id, lead, { request: two.request });
  expect(b.item(two.id).stage).toBe("Doing");
  expect(b.request(two.request).resolution).toMatchObject({ outcome: "changes", note: "It hums" });
  late(two.id, two.request, "Coordinator has already sent this back");
  expect(row(b, two.id, worker)?.returned).toMatchObject({ session: "worker" });

  const three = sent();
  hand(b, three.id, three.request, lead, { note: "I can't hear the difference" });
  expect(waitsOn(b, three.id)).toBe("owner");
  expect(waiting(b.item(three.id))).toBe(true);
  const verify = check(b, three.id);
  expect(b.request(three.request).resolution).toMatchObject({
    outcome: "approved",
    next: verify?.id,
  });
  expect(verify?.note).toBe("I can't hear the difference");
  expect(handedWords(b.state.p, b.request(verify?.id as string))).toBe(
    "Coordinator looked at this and left it to you.",
  );
  late(three.id, three.request, "Coordinator has already handed this to the owner");
  // Handed over by one that couldn't tell, it is in nobody's queue any more.
  expect(row(b, three.id, mate)).toBeUndefined();
  expect(
    agentSays(b.state.p, b.item(three.id), workspace(b.state.p).items, undefined, {
      agent: "Coordinator",
      client: mate.client,
      full: true,
      now: now.getTime(),
    }),
  ).toBe(agentWords.withOwner);

  // The owner may be first at any time, with a check of their own or by hand.
  const four = sent();
  hand(b, four.id, four.request, owner);
  late(four.id, four.request, "The owner has already taken this over");
  const five = sent();
  b.move(five.id, { stage: "Done" });
  expect(b.item(five.id).check).toBeUndefined();
  late(five.id, five.request, "The owner has already closed this");
  const six = sent();
  b.move(six.id, { stage: "To do" });
  late(six.id, six.request, "The owner has already taken this out of review");
  // Sent again, there is a new check, and the old one says to read it anew.
  const seven = sent();
  const again = b.deliver(seven.id, worker);
  expect(refusal(() => close(b, seven.id, lead, { request: seven.request }))).toEqual({
    reason: "invalid",
    why: "This has come back to review since, so read it anew in queue.",
  });
  close(b, seven.id, lead, { request: again });
});

test("a coordinator's close or return ends the claim the worker still has", () => {
  const b = delegated();
  const held = () => {
    const id = b.act(issue("Trim the oscillator"));
    claim(b, id);
    const request = b.act({ type: "review", id, note: "Ready" }, worker);
    expect(b.item(id).lease?.client).toBe(worker.client);
    return { id, request };
  };
  const one = held();
  // Without the request it is somebody else's live claim, as everywhere.
  expect(refusal(() => close(b, one.id, lead)).reason).toBe("claimed");
  expect(row(b, one.id, lead)?.review).toMatchObject({ request: one.request });
  close(b, one.id, lead, { request: one.request });
  expect(b.item(one.id)).toMatchObject({ stage: "Done", lease: null });
  const two = held();
  back(b, two.id, lead, { request: two.request });
  expect(b.item(two.id)).toMatchObject({ stage: "Doing", lease: null });
  // A check that waits for the owner is no reason to end one.
  b.state.coordinator = false;
  const three = held();
  expect(refusal(() => close(b, three.id, lead, { request: three.request })).reason).toBe(
    "claimed",
  );
  expect(row(b, three.id, lead)).toBeUndefined();
});

test("the owner accepts what waits for a coordinator by its request, over the worker's claim", () => {
  const b = delegated();
  const need = b.need("Stay in tune", { criteria: [{ text: "Within a cent" }] });
  const id = b.act(issue("Trim the oscillator", {}, { cites: [need] }));
  // Another piece of the same requirement, so that this one isn't the last.
  b.act(issue("Tune the filter", {}, { cites: [need] }));
  claim(b, id);
  const send = () => b.act({ type: "review", id, note: "Ready" }, worker);
  const old = send();
  const request = send();
  expect(waitsOn(b, id)).toBe("coordinator");
  expect(b.item(id).lease?.client).toBe(worker.client);
  // Without the request it is somebody else's live claim. The old one is about an older delivery.
  expect(refusal(() => close(b, id, owner)).reason).toBe("claimed");
  expect(refusal(() => close(b, id, owner, { request: old })).reason).toBe("invalid");
  // Follow-ups and bugs closed with the work come only with a check of the owner's own.
  const extra = { id: crypto.randomUUID(), title: "Tune it by ear" };
  for (const more of [{ followUps: [extra] }, { closes: [extra.id] }])
    expect(refusal(() => close(b, id, owner, { request, ...more })).reason).toBe("invalid");
  // A second Review that waits goes with it. That one is the named agent's to answer.
  const second = b.act({ type: "ask", id, kind: "review", for: "Third" } as WorkInput, lead);
  expect(refusal(() => close(b, id, owner, { request: second })).reason).toBe("invalid");

  // Drawn for a spot check, if it were an agent's.
  b.state.pick = true;
  b.act({ type: "close", id, request });
  expect(b.item(id)).toMatchObject({ stage: "Done", lease: null });
  expect(b.item(id).check).toBeUndefined();
  expect(b.request(request).resolution).toMatchObject({
    outcome: "approved",
    by: { actor: "Owner" },
  });
  expect(b.request(request).resolution).not.toHaveProperty("unchecked");
  expect(b.request(second).resolution).toMatchObject({ outcome: "ended", why: "closed" });
  expect(openOn(b.state.p, id)).toEqual([]);
  expect(spotOn(b.state.p, id)).toBeUndefined();
  const { work } = b.state.p.history.at(-1) ?? {};
  expect(work).toMatchObject({ type: "close" });
  expect(work).not.toHaveProperty("unchecked");
  expect(facts(b.state.p).closed.get(id)).not.toHaveProperty("unchecked");
  expect(settledWords(b.request(request))).toBe("approved by you");
  // One piece accepted says nothing of the whole requirement.
  expect(b.view(need)).toMatchObject({ status: "inWork" });
  expect(b.view(need).checked).toBeUndefined();

  // A coordinator that comes later reads who was first, whatever it wanted to do.
  for (const late of [
    () => close(b, id, lead, { request }),
    () => back(b, id, lead, { request }),
    () => hand(b, id, request, lead),
  ])
    expect(refusal(late)).toEqual({
      reason: "invalid",
      why: "The owner has already closed this, so there is nothing left to check.",
    });
});

test("an open bug under work the owner accepts from a coordinator's check stays open", () => {
  const b = delegated();
  const id = b.act(issue("Trim the oscillator"));
  hand(b, id, b.deliver(id, worker), owner);
  const bug = { id: crypto.randomUUID(), title: "It hums" };
  back(b, id, owner, { request: check(b, id)?.id, bug });
  const request = b.deliver(id, worker);
  expect(waitsOn(b, id)).toBe("coordinator");
  b.act({ type: "close", id, request });
  expect([b.item(id).stage, b.item(bug.id).stage]).toEqual(["Done", "To do"]);
});

test("a hold keeps everyone from closing what waits, and an agent the work names comes first", () => {
  const b = delegated();
  const id = b.act(issue("Trim the oscillator"));
  const request = b.deliver(id, worker);
  b.act({ type: "hold", id, reason: "Not yet" });
  expect(row(b, id, lead)).toBeUndefined();
  expect(refusal(() => close(b, id, lead, { request })).reason).toBe("held");
  // It isn't lost: after a day the owner reads that it still waits.
  expect(left(b, true, 2).map((one) => one.item.id)).toEqual([id]);
  b.act({ type: "unhold", id });
  expect(row(b, id, lead)?.review).toMatchObject({ request, says: waitsSays.close });

  // A second look by an agent somebody asks for comes first, and the rest of them wait.
  const asked = b.act({ type: "ask", id, kind: "review", for: "Third" } as WorkInput, lead);
  expect(b.item(id).check).toEqual({ kind: "review", for: ["Third"] });
  expect(reviewText(b.item(id))).toBe("In review by Third");
  expect(row(b, id, lead)).toBeUndefined();
  expect(refusal(() => close(b, id, lead, { request })).why).toBe(
    "A review by Third is still open.",
  );
  hand(b, id, asked, other);
  expect(b.item(id).check).toEqual({ kind: "review", for: [] });
  close(b, id, lead, { request });
  expect(b.item(id).stage).toBe("Done");
});

/* What a helper did, and what an agent did itself */

test("a coordinator closes what a helper of its own did by saying so, and it is told as its word", () => {
  const b = delegated();
  const id = b.act(issue("Trim the oscillator"));
  const request = b.deliver(id, lead);
  const did = "Work can't be closed by the agent that did it.";
  expect(refusal(() => close(b, id, lead, { request }))).toEqual({
    reason: "forbidden",
    why: `${did} If a helper of yours did it, check it, then close it with the helper's name in doneBy. If you did it yourself, leave it to another agent, or hand it to the owner with answer and approved, for request ${request}.`,
  });
  // The note is asked for as with any close there, and no draw can be told from the refusal.
  const silent = { type: "close", id, request, doneBy: "Builder" } as const;
  expect(refusal(() => b.act(silent, lead))).toMatchObject({ reason: "invalid" });
  close(b, id, lead, { request, doneBy: "Builder" });
  expect(b.state.p.history.at(-1)?.work).toMatchObject({ type: "close", doneBy: "Builder" });
  const closed = facts(b.state.p).closed.get(id);
  expect(closed).toMatchObject({ agent: "Coordinator", unchecked: true, doneBy: "Builder" });
  expect(b.request(request).resolution).toMatchObject({ unchecked: true, doneBy: "Builder" });
  expect(uncheckedWords("Coordinator", closed?.doneBy)).toBe(
    "Closed by Coordinator, not checked by you. It says \u201cBuilder\u201d did the work",
  );
  expect(checkedWords("Coordinator", "Builder")).toBe(
    "Closed by Coordinator, checked by you. It says \u201cBuilder\u201d did the work",
  );
  expect([uncheckedWords("Coordinator"), checkedWords("Coordinator")]).toEqual([
    "Closed by Coordinator, not checked by you",
    "Closed by Coordinator, checked by you",
  ]);
  // A call without a session may say it too: Hub can't tell that it was another one.
  const once = b.act(issue("Tune the filter"));
  close(b, once, bare, { request: b.deliver(once, lead), doneBy: "Builder" });
  // So may an agent whose work waits for the owner.
  b.state.coordinator = false;
  const theirs = b.act(issue("Cut the case"));
  b.deliver(theirs, lead);
  close(b, theirs, lead, { doneBy: "Builder" });
  expect(b.item(theirs).stage).toBe("Done");
});

test("the name of a helper is a short one that nobody takes for the owner, Hub or the agent itself", () => {
  const b = delegated();
  const id = b.act(issue("Trim the oscillator"));
  const request = b.deliver(id, lead);
  const said = (doneBy: string) => refusal(() => close(b, id, lead, { request, doneBy }));
  for (const name of ["Coordinator", " coordinator ", "COORDINATOR", "Coordinator."])
    expect(said(name), name).toEqual({ reason: "invalid", why: helperWords.self });
  for (const name of [
    "Owner",
    "the owner",
    "The Owner.",
    "you",
    "a helper, checked by you",
    "Hub",
    "Project  Hub",
    "me",
    "Myself",
    "I",
  ])
    expect(said(name), name).toEqual({ reason: "invalid", why: helperWords.taken });
  // Shapes no name has are refused with the write itself.
  for (const name of [
    "",
    " ",
    "...",
    "\u200b",
    "Two\nlines",
    "x".repeat(41),
    "a\u202eb",
    "a\u00adb",
  ])
    expect(helperNamed.safeParse(name).success, JSON.stringify(name)).toBe(false);
  for (const name of ["Builder", "hub-review", "code reviewer 2", "x".repeat(40), "\u5de5\u5320"])
    expect(helperNamed.safeParse(name).success, name).toBe(true);
  // A name that would close its own quotation marks can't.
  close(b, id, lead, { request, doneBy: "A\u201d B" });
  expect(uncheckedWords("Coordinator", facts(b.state.p).closed.get(id)?.doneBy)).toMatch(
    /says \u201cA" B\u201d did the work$/,
  );
});

test("doneBy counts only in Delegated, on work Hub would else call the agent's own", () => {
  // At the other levels an agent's word on who did it is worth nothing.
  for (const set of [undefined, "checkpoints", "hands-on"] as const) {
    const b = bench();
    b.state.coordinator = true;
    if (set) b.act(level(set));
    const id = b.act(issue("Trim the oscillator"));
    b.move(id, { stage: "Doing" });
    b.deliver(id, lead);
    for (const as of [lead, mate, other])
      expect(refusal(() => close(b, id, as, { doneBy: "Builder" }))).toEqual({
        reason: "invalid",
        why: helperWords.place,
      });
    expect(b.item(id).stage).toBe("Review");
  }
  const b = delegated();
  const id = b.act(issue("Trim the oscillator"));
  const request = b.deliver(id, worker);
  // Hub knows who did this one.
  expect(refusal(() => close(b, id, lead, { request, doneBy: "Builder" }))).toEqual({
    reason: "invalid",
    why: helperWords.known,
  });
  expect(refusal(() => close(b, id, owner, { request, doneBy: "Builder" }))).toEqual({
    reason: "invalid",
    why: helperWords.owner,
  });
  // An epic goes by connection and name, and a step of an agent's own needs no word on it.
  const audio = b.act(epic("Audio"));
  b.deliver(audio, lead);
  claim(b, id, lead);
  const fields = { kind: "Subtask", title: "Draw it", parent: id } as const;
  const task = b.act({ type: "create", fields }, lead);
  b.move(task, { stage: "Review" }, lead);
  for (const one of [audio, task])
    expect(refusal(() => close(b, one, lead, { doneBy: "Builder" }))).toEqual({
      reason: "invalid",
      why: helperWords.place,
    });
  // Work nobody sent has nothing to check yet.
  const filed = b.act(issue("Label the pots"), lead);
  b.move(filed, { stage: "Review" }, lead);
  expect(refusal(() => close(b, filed, lead, { doneBy: "Builder" })).why).toMatch(
    /^Work can't be closed by the agent that filed it .* Send it with review first/,
  );
});

test("doneBy lifts nothing that is the owner's, a concern's or another agent's", () => {
  const b = delegated();
  b.state.coordinator = true;
  const need = b.need("Stay in tune");
  const more = b.act(issue("Tune it", {}, { cites: [need] }));
  const sent = (extra: object = {}, review: object = {}) => {
    const id = b.act(issue("Trim the oscillator", {}, extra));
    claim(b, id, lead);
    const r = { type: "review", id, note: "Ready", release: true, ...review } as WorkInput;
    return { id, request: b.act(r, lead) };
  };
  const says = ({ id, request }: { id: string; request: string }) =>
    refusal(() => close(b, id, lead, { request, doneBy: "Builder" }));
  // Marked and made the last piece after it was sent, it still waits for a coordinator.
  const marked = sent();
  b.act({ type: "ownerCheck", id: marked.id, on: true });
  const last = sent({ cites: [need] });
  expect([marked, last].map(({ id }) => waitsOn(b, id))).toEqual(["coordinator", "coordinator"]);
  b.move(more, { stage: "Done" });
  expect(says(marked).why).toBe("The owner wants to check this item themselves.");
  expect(says(last).why).toMatch(/^This may be the last piece of PS-R1, so the owner checks it\. /);
  expect(says(sent({}, { concerns: ["security"] })).why).toMatch(/reported a security-sensitive/);
  const held = sent();
  b.act({ type: "hold", id: held.id, reason: "Not yet" });
  expect(says(held).reason).toBe("held");
  const named = sent();
  b.act({ type: "ask", id: named.id, kind: "review", for: "Third" } as WorkInput, mate);
  expect(says(named).why).toBe("A review by Third is still open.");
  // What only the owner closes by now is handed to them, by whoever has it. The row says so.
  for (const { id, request } of [marked, last]) {
    expect(row(b, id, mate)?.review).toMatchObject({ request, says: waitsSays.handOver });
    expect(row(b, id, lead)?.review).toMatchObject({ own: true, says: waitsSays.ownHandOver });
    expect(refusal(() => close(b, id, mate, { request })).why).toMatch(
      /The owner wants to check this item themselves\.|hand it to them with answer and approved/,
    );
  }
  expect(left(b).map((one) => [one.item.id, one.why])).toEqual([
    [marked.id, "yours"],
    [last.id, "yours"],
  ]);
  hand(b, marked.id, marked.request, mate);
  hand(b, last.id, last.request, lead);
  expect([marked, last].map(({ id }) => waitsOn(b, id))).toEqual(["owner", "owner"]);
});

test("a close on the agent's word is picked like any other, and for certain when the owner is owed a look", () => {
  const b = delegated();
  const id = b.act(issue("Trim the oscillator"));
  const again = () => b.deliver(id, lead);
  b.state.pick = true;
  close(b, id, lead, { request: again(), doneBy: "Builder" });
  const spot = spotOn(b.state.p, id);
  expect(spot).toMatchObject({ kind: "verify", doneBy: "Builder" });
  // The owner fails it, so the next close is picked whatever is drawn, on the same word.
  b.state.pick = false;
  b.act({ type: "return", id, note: "It hums", request: spot?.id } as WorkInput);
  close(b, id, lead, { request: again(), doneBy: "Builder" });
  const next = spotOn(b.state.p, id);
  expect(next?.id).not.toBe(spot?.id);
  // Passed, it still says who did the work and on whose word.
  b.act({ type: "close", id, request: next?.id } as WorkInput);
  expect(facts(b.state.p).closed.get(id)).toMatchObject({ checked: true, doneBy: "Builder" });
  const free = b.act(issue("Tune the filter"));
  close(b, free, lead, { request: b.deliver(free, lead), doneBy: "Builder" });
  expect(spotOn(b.state.p, free)).toBeUndefined();
});

test("an agent that works alone hands what it did to the owner, or takes it back", () => {
  const b = delegated();
  const id = b.act(issue("Trim the oscillator"));
  claim(b, id, lead);
  const verify = { test: "Turn it on", expected: "No hum" };
  const review = { type: "review", id, note: "Ready", release: true, verify } as const;
  const request = b.act({ ...review, candidate: "8c1941c" } as WorkInput, lead);
  expect(row(b, id, lead)?.review).toEqual({
    request,
    by: "Coordinator (agent, lead)",
    own: true,
    says: waitsSays.own,
  });
  hand(b, id, request, lead, { note: "I'm the only one here" });
  // No verdict on its own work: the check ended, and the owner's is open with all that was said.
  expect(b.request(request).resolution).toMatchObject({ outcome: "ended", why: "superseded" });
  const theirs = check(b, id);
  expect(theirs).toMatchObject({
    kind: "verify",
    for: null,
    raise: { verify: { ...verify, candidate: "8c1941c" }, grant: "c" },
  });
  expect(waiting(b.item(id))).toBe(true);
  expect(handedWords(b.state.p, b.request(theirs?.id as string))).toBe(
    "Coordinator did this and left it to you, with no other agent having looked at it.",
  );
  expect(refusal(() => close(b, id, mate, { request })).why).toBe(
    "Coordinator has already handed this to the owner, so there is nothing left to check.",
  );
  // The owner's own check is still nobody else's to settle.
  expect(refusal(() => hand(b, id, theirs?.id, lead)).reason).toBe("forbidden");
  b.act({ type: "close", id, request: theirs?.id } as WorkInput);
  expect(b.item(id).stage).toBe("Done");

  // It may take it back as well, which is no verdict either.
  const second = b.act(issue("Tune the filter"));
  const mine = b.deliver(second, lead);
  back(b, second, lead, { request: mine });
  expect(b.request(mine).resolution).toMatchObject({ outcome: "ended", why: "returned" });
  expect(b.item(second).stage).toBe("Doing");
  // What names an agent stays with that agent.
  const named = b.act(issue("Cut the case", { reviewer: { kind: "Agent", name: "Third" } }));
  const theirs2 = b.deliver(named, lead);
  expect(refusal(() => hand(b, named, theirs2, lead)).reason).toBe("forbidden");
  expect(refusal(() => back(b, named, lead, { request: theirs2 })).reason).toBe("forbidden");
});

test("when the owner changes the level, what waits stays with coordinators and can always go on", () => {
  const sends = (b: Bench) => {
    const id = b.act(issue("Trim the oscillator"));
    return { id, request: b.deliver(id, worker) };
  };
  const b = delegated();
  const [one, two, three] = [sends(b), sends(b), sends(b)];
  const mine = { id: b.act(issue("Tune the filter")), request: "" };
  mine.request = b.deliver(mine.id, lead);
  // Checkpoints: small fixes only, by grant and name again, and the rest is for the owner.
  b.act(level("checkpoints"));
  expect(left(b).map(({ why }) => why)).toEqual(["yours", "yours", "yours", "yours"]);
  expect(row(b, one.id, lead)?.review).toMatchObject({ says: waitsSays.small });
  expect(row(b, mine.id, lead)?.review).toMatchObject({ says: waitsSays.ownElsewhere });
  expect(row(b, mine.id, mate)?.review).toMatchObject({ own: true, says: waitsSays.ownElsewhere });
  expect(refusal(() => close(b, mine.id, mate, { request: mine.request })).why).toBe(
    `Work can't be closed by the agent that did it. Leave it to another agent, or hand it to the owner with answer and approved, for request ${mine.request}.`,
  );
  close(b, one.id, lead, { request: one.request });
  // Hands-on: nobody closes it, and anybody can still pass it on or send it back.
  b.act(level("hands-on"));
  expect(row(b, two.id, lead)?.review).toMatchObject({ says: waitsSays.handOver });
  expect(row(b, mine.id, lead)?.review).toMatchObject({ says: waitsSays.ownHandOver });
  expect(refusal(() => close(b, two.id, lead, { request: two.request })).why).toBe(
    "The owner checks everything here themselves, so no agent closes it. If it's right, hand it to them with answer and approved. If it isn't, return it.",
  );
  hand(b, two.id, two.request, lead);
  back(b, three.id, lead, { request: three.request });
  hand(b, mine.id, mine.request, lead);
  expect([two, three, mine].map(({ id }) => waitsOn(b, id))).toEqual(["owner", undefined, "owner"]);
  expect(left(b, false, 9)).toEqual([]);
});

/* What agents find in their queue */

test("every coordinator finds what waits in its queue, with what to do, and nobody else does", () => {
  const b = delegated();
  const id = b.act(issue("Trim the oscillator"));
  const request = b.deliver(id, worker);
  const review = { request, by: "Builder (agent, worker)", says: waitsSays.close };
  for (const as of [lead, mate, bare, other]) expect(row(b, id, as)?.review).toEqual(review);
  // A grant for one project can't settle anything, so it hears nothing of it.
  expect(row(b, id, other, false)).toBeUndefined();
  // The one that sent it finds it too, if it has full access, as its own.
  expect(row(b, id, worker)?.review).toEqual({ ...review, own: true, says: waitsSays.own });
  // `inspect` says the same as the row, whatever it says.
  const { p } = b.state;
  for (const as of [lead, worker, other]) {
    const reader = { agent: as.agent ?? "", client: as.client, full: true, now: now.getTime() };
    const says = agentSays(p, b.item(id), workspace(p).items, undefined, reader);
    expect(row(b, id, as)?.review).toMatchObject({ says });
    expect(waitsFor(p, b.item(id), workspace(p).items, undefined, reader)?.says).toBe(says);
  }
  for (const says of Object.values(waitsSays)) expect(says.length).toBeLessThan(200);
});

test("past the limit a queue leaves out first what the owner has to check anyway", () => {
  const b = delegated();
  b.state.coordinator = false;
  // Work that waits for the owner, which this agent may be first with, and then its own.
  const theirs = Array.from({ length: 6 }, () => {
    const id = b.act(issue("Trim the oscillator"));
    b.deliver(id, worker);
    return id;
  });
  b.state.coordinator = true;
  const waits = b.act(issue("Tune the filter"));
  b.deliver(waits, worker);
  const rows = () =>
    queueFor([b.state.p], "Coordinator", lead.client, undefined, now.getTime(), { full: true }).map(
      ({ id }) => id,
    );
  expect(rows()).toEqual([...theirs, waits]);
  const mine = Array.from({ length: queueLimit - 3 }, () => {
    const id = b.act(issue("Label the pots"));
    b.act(dispatchAction(b.item(id), "Coordinator"));
    return id;
  });
  const shown = rows();
  expect(shown).toHaveLength(queueLimit);
  expect(shown.filter((id) => theirs.includes(id))).toHaveLength(2);
  for (const id of [waits, ...mine]) expect(shown).toContain(id);
});

/* What the owner sees of it */

test("the owner reads of finished work nobody came for, and why, in one quiet row", () => {
  const b = delegated();
  const words = (...of: Parameters<typeof left> extends [Bench, ...infer R] ? R : never) =>
    leftWords(left(b, ...of));
  expect([words(true, 9), leftWords([])]).toEqual([undefined, undefined]);
  const send = () => {
    const id = b.act(issue("Trim the oscillator"));
    b.deliver(id, worker);
    return id;
  };
  const first = send();
  // Within a day nothing is said of it while somebody could still come.
  expect([words(true), words(true, 1)]).toEqual([undefined, undefined]);
  expect(words(true, 1.01)).toBe("1 finished piece has waited more than a day for a coordinator.");
  expect(words(false)).toBe(
    "1 finished piece waits for a coordinator, and no agent that could check it is connected.",
  );
  // While Hub doesn't know who is connected it doesn't say so.
  expect([words("unknown"), words("unknown", 2)]).toEqual([
    undefined,
    "1 finished piece has waited more than a day for a coordinator.",
  ]);
  expect(leftButton(left(b, false))).toBe("Look at it");
  const second = send();
  expect(words(true, 2)).toBe("2 finished pieces have waited more than a day for a coordinator.");
  expect(words(false)).toBe(
    "2 finished pieces wait for a coordinator, and no agent that could check them is connected.",
  );
  expect(leftButton(left(b, false))).toBe("Look at them");
  // What became theirs is, whoever is connected.
  b.act({ type: "ownerCheck", id: second, on: true });
  expect(words(true)).toBe("A coordinator still has 1 finished piece that is yours to check.");
  expect(words(true, 2)).toBe(
    "2 finished pieces wait for a coordinator. You may want to look at them.",
  );
  b.act({ type: "ownerCheck", id: first, on: true });
  expect(words(true)).toBe("A coordinator still has 2 finished pieces that are yours to check.");
  // Settled, it is gone from there.
  for (const id of [first, second]) b.act({ type: "close", id });
  expect(words(false, 9)).toBeUndefined();
});

test("the check itself says that it waits for a coordinator, in the app and in the context folder", () => {
  const b = delegated();
  const id = b.act(issue("Trim the oscillator"));
  const request = b.deliver(id, worker);
  expect(settledWords(b.request(request))).toBe("waiting for a coordinator");
  const page = () => contextPages([b.state.p], { now }).get("projects/PS/context.md");
  expect(page()).toMatch(/Trim the oscillator.*held by agent Builder · waits for a coordinator/);
  expect(handedWords(b.state.p, b.request(request))).toBeUndefined();
  close(b, id, lead, { request });
  expect(page()).not.toMatch(/waits for a coordinator/);
});

/* Through the store, the channel and the files */

/** Agents through Hub's channel, with a desktop `work` handler like the one in main.ts. */
async function connected() {
  let coordinator = () => false;
  const c = await catalog(":memory:", () => coordinator());
  const sessions = new Sessions(c.store, async (ctx, method, input) => {
    if (method !== "work") throw Error("unexpected");
    try {
      const by = ctx.holder ?? ctx.client ?? "desktop-owner";
      return { ok: true, project: c.store.work(input, by, agentName(ctx)) };
    } catch (e) {
      return workFailure(e);
    }
  });
  coordinator = () => sessions.coordinator();
  const over = (secret: string, session: string) => async (operation: string, payload: object) => {
    const call = { schemaVersion: 1, requestId: crypto.randomUUID(), operation, session, payload };
    return (await callOwner(secret, call)) as Record<string, unknown> & { ok: boolean };
  };
  return { c, sessions, over };
}
test("two sessions of one connection check each other's work with nothing to set up", async () => {
  const { c, sessions, over } = await connected();
  try {
    c.act(level("delegated"));
    const write = { projectId: c.id };
    const rev = () => ({ ...write, expectedRevision: c.get().revision });
    const said = { evidence: "None", verification: "Tests pass", remaining: "Nothing" };
    const grant = { type: "grant", projectId: c.id, write: true } as const;
    const scoped = await sessions.open({ ...grant, name: "Builder" });
    const part = over(scoped.secret, "worker");
    const deliver = async (send: typeof part, id: string) => {
      expect(await send("claim", { ...rev(), id })).toMatchObject({ ok: true });
      return send("review", { ...rev(), id, note: "Ready", release: true, ...said });
    };
    // Nobody could check it, so the owner has it. A grant for one project is no coordinator.
    const alone = c.act(issue("Trim the oscillator"));
    expect(sessions.coordinator()).toBe(false);
    expect(await deliver(part, alone)).toMatchObject({ request: { kind: "verify", for: "owner" } });

    const full = await sessions.open({ type: "session", name: "Coordinator" });
    expect(sessions.coordinator()).toBe(true);
    const [one, two] = [over(full.secret, "one"), over(full.secret, "two")];
    const id = c.act(issue("Tune the filter"));
    const sent = await deliver(one, id);
    const request = (sent.request as { id: string }).id;
    // The reply says how to go on when nobody else would come.
    expect(sent).toMatchObject({
      request: { kind: "review", for: "coordinator" },
      says: waitsSays.own,
    });
    const queued = async (send: typeof one) => {
      const { items } = await send("queue", {});
      return (items as { id: string; review?: object }[]).find((r) => r.id === id)?.review;
    };
    expect(await queued(one)).toMatchObject({ request, own: true, says: waitsSays.own });
    expect(await queued(two)).toMatchObject({ request, says: waitsSays.close });
    expect(await two("inspect", { ...write, id })).toMatchObject({
      level: "delegated",
      levelSays: waitsSays.close,
    });
    const work = (send: typeof one, action: object) =>
      send("desktop", {
        method: "work",
        input: { ...rev(), requestId: crypto.randomUUID(), action },
      });
    const closing = { type: "close", id, request, note: tried };
    expect(await work(one, closing)).toMatchObject({ ok: false, reason: "forbidden" });
    expect(await work(two, closing)).toMatchObject({ ok: true, result: { unchecked: true } });
    expect(c.item(id).stage).toBe("Done");
    // A project grant's worker is told who has it, and nothing it couldn't do.
    const third = c.act(issue("Label the pots"));
    const reply = await deliver(part, third);
    expect(reply).toMatchObject({ request: { for: "coordinator" } });
    expect(reply).not.toHaveProperty("says");
    // On its word, read back as that by any agent.
    const helped = c.act(issue("Cut the case"));
    const mine = ((await deliver(one, helped)).request as { id: string }).id;
    const doneBy = { type: "close", id: helped, request: mine, note: tried, doneBy: "Builder" };
    expect(await work(one, doneBy)).toMatchObject({ ok: true });
    expect(await two("inspect", { ...write, id: helped })).toMatchObject({
      unchecked: { by: "Coordinator (agent, one)", saysDoneBy: "Builder" },
      requests: [{ settled: { saysDoneBy: "Builder" } }],
    });
    // Once it is gone, what comes next is the owner's.
    sessions.close(full.id);
    expect(sessions.coordinator()).toBe(false);
    const last = c.act(issue("Print the label"));
    expect(await deliver(part, last)).toMatchObject({ request: { for: "owner" } });
  } finally {
    sessions.close();
    c.store.close();
  }
});

test("a store that isn't told who is connected gives the owner every check", async () => {
  const c = await catalog();
  try {
    c.act(level("delegated"));
    const id = c.act(issue("Trim the oscillator"));
    c.deliver(id);
    expect(c.item(id).check).toEqual({ kind: "verify" });
    // The dispatcher's reply to a full session has nothing to add then.
    const next = c.act(issue("Tune the filter"));
    c.act({ type: "claim", id: next, worker: { kind: "Agent", name: "Coordinator" } }, lead);
    const reply = dispatch(
      c.store,
      { projectId: c.id, client: lead.client, name: "Coordinator", write: true, full: true },
      {
        schemaVersion: 1,
        requestId: crypto.randomUUID(),
        operation: "review",
        payload: {
          id: next,
          expectedRevision: c.get().revision,
          note: "Ready",
          evidence: "None",
          verification: "Tests pass",
          remaining: "Nothing",
          release: true,
        },
      },
    );
    expect(reply).toMatchObject({ ok: true, request: { for: "owner" } });
    expect(reply).not.toHaveProperty("says");
  } finally {
    c.store.close();
  }
});

test("an export, a backup and a restore keep who a check waits for and whose word it was", async () => {
  const dir = temp();
  const home = join(dir, "home");
  mkdirSync(home);
  const path = join(home, "catalog.sqlite");
  const c = await catalog(path, () => true);
  try {
    c.act(level("delegated"));
    const waits = c.act(issue("Trim the oscillator"));
    c.deliver(waits);
    const done = c.act(issue("Tune the filter"));
    const request = c.deliver(done, lead);
    c.act({ type: "close", id: done, request, note: tried, doneBy: 'Builder "2"' }, lead);
    const kept = c.get();
    c.store.close();
    await exportCatalog(home, join(dir, "export"));
    const text = readFileSync(join(dir, "export", "projects.md"), "utf8");
    expect(text).toMatch(/Review on PS-1 for a coordinator · raised by .* · open/);
    expect(text).toMatch(/not checked by the owner, says "Builder \\"2\\"" did the work/);
    const restored = join(dir, "restored");
    restoreBackup(await saveBackup(path), restored);
    const again = await openCatalog(join(restored, "catalog.sqlite"));
    try {
      const p = again.get(c.id);
      expect(p).toEqual(kept);
      expect(p && [...requests(p).values()].map((r) => r.for)).toEqual([
        { kind: "Coordinator" },
        { kind: "Coordinator" },
      ]);
    } finally {
      again.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
