import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import type { Image } from "../packages/contracts/requests";
import { type WorkInput, workCommand } from "../packages/contracts/work";
import { checksOf, checkText, sentBy } from "../packages/core/checks";
import { imageReferences } from "../packages/core/images";
import { agentMayClose, openOn, requests } from "../packages/core/requests";
import { finishes, requirements } from "../packages/core/requirements";
import { openCatalog } from "../packages/sqlite";
import {
  type As,
  asBuilder,
  asCoordinator,
  bench,
  builder,
  catalog,
  issue,
  now,
  owner,
  refusal,
  temp,
  texts,
} from "./fixtures/requirements";

/* The owner's check of whole requirements. Synthetic projects only (B62). */

const third: As = { client: "d/one", agent: "Third" };
type Bench = ReturnType<typeof bench>;
/** What the last write added, as type, act and item, in order. */
const added = (b: Bench, from: number) =>
  b.state.p.history.slice(from).map(({ work: w }) => {
    if (w?.type === "requirement") return `${w.act} ${w.requirement.title}`;
    return w && "item" in w ? `${w.type} ${w.item.title}` : w?.type;
  });
/** A requirement with two pieces of work an agent delivered. */
function delivered(more: object = {}) {
  const b = bench();
  const criteria = texts("Within 3 cents at 15 °C", "Within 3 cents at 30 °C");
  const tune = b.need("Stay in tune", { criteria, ...more });
  const oscillator = b.act(issue("Trim the oscillator", {}, { cites: [tune] }));
  const warmUp = b.act(issue("Warm-up test", {}, { cites: [tune] }));
  const checks = [b.deliver(oscillator), b.deliver(warmUp, third)] as [string, string];
  return { ...b, b, tune, oscillator, warmUp, checks };
}

/* The write */

test("a Pass closes every piece and verifies in one write (B62)", () => {
  const { b, tune, oscillator, warmUp, checks, state } = delivered();
  const at = state.p.history.length;
  const later = crypto.randomUUID();
  b.verify([tune], checks, {
    note: "Holds all day",
    followUps: [{ id: later, title: "Try it outdoors", cites: [tune] }],
  });
  expect(added(b, at)).toEqual([
    "create Try it outdoors",
    "close Trim the oscillator",
    "close Warm-up test",
    "verify Stay in tune",
  ]);
  // Each entry has its own revision, and so has the record it writes.
  const entries = state.p.history.slice(at);
  expect(entries.map((e) => e.revision)).toEqual([1, 2, 3, 4].map((n) => at + n));
  for (const { work: w, revision, actor } of entries) {
    const record = w?.type === "requirement" ? w.requirement : w && "item" in w ? w.item : null;
    expect([record?.revision, actor]).toEqual([revision, "Owner"]);
  }
  expect(state.p.revision).toBe(at + 4);
  // The pieces are passed as B60's Pass passes them.
  for (const [i, id] of [oscillator, warmUp].entries()) {
    expect(b.item(id)).toMatchObject({ stage: "Done", lease: null });
    expect(b.item(id).check).toBeUndefined();
    expect(b.request(checks[i] as string).resolution).toMatchObject({
      outcome: "passed",
      note: "Holds all day",
      by: { actor: "Owner" },
    });
  }
  expect(b.request(checks[0]).resolution?.followUps).toEqual([later]);
  expect(b.request(checks[1]).resolution?.followUps).toBeUndefined();
  // The requirement says which checks it was, and its text is as it was.
  expect(entries.at(-1)?.work).toMatchObject({
    note: "Holds all day",
    check: { requests: checks },
  });
  expect(b.view(tune)).toMatchObject({
    status: "verified",
    checked: { revision: state.p.revision },
    work: [oscillator, warmUp, later],
  });
  expect(b.view(tune).unchecked).toBeUndefined();
  // A follow-up is new work, which leaves the check standing.
  expect(b.item(later)).toMatchObject({ kind: "Issue", stage: "To do", cites: [tune] });
});

test("a failed criterion files a bug on the requirement and sends back only the chosen piece (B62)", () => {
  const { b, tune, oscillator, warmUp, checks, state } = delivered();
  const at = state.p.history.length;
  const bug = crypto.randomUUID();
  b.verify([{ id: tune, met: false, unmet: [2] }], checks, {
    note: "Drifts when the room is hot",
    back: [checks[1]],
    bug: { id: bug, title: "Drifts at 30 °C" },
  });
  expect(added(b, at)).toEqual([
    "close Trim the oscillator",
    "create Drifts at 30 °C",
    "return Warm-up test",
    "fail Stay in tune",
  ]);
  expect(b.item(oscillator).stage).toBe("Done");
  expect(b.item(warmUp)).toMatchObject({ stage: "Doing", lease: null });
  expect(b.request(checks[0]).resolution?.outcome).toBe("passed");
  expect(b.request(checks[1]).resolution).toMatchObject({ outcome: "failed", bug });
  // What went wrong is said where it applies, and not on the piece that was accepted.
  expect(b.request(checks[0]).resolution?.note).toBeUndefined();
  expect(b.request(checks[1]).resolution?.note).toBe("Drifts when the room is hot");
  expect(b.item(bug)).toMatchObject({
    kind: "Subtask",
    parent: warmUp,
    found: checks[1],
    cites: [tune],
    description: "Drifts when the room is hot",
    assignee: { kind: "Agent", name: "Third" },
  });
  expect(state.p.history.at(-1)?.work).toMatchObject({ check: { requests: checks, unmet: [2] } });
  expect(b.view(tune)).toMatchObject({
    status: "inWork",
    failed: { revision: state.p.revision, unmet: [2] },
    work: [oscillator, warmUp, bug],
  });
  // The whole comes back once the fix is in, with the bug a Pass closes.
  const again = b.deliver(warmUp, third);
  expect(
    checksOf(state.p).map((c) => [c.requests.map((r) => r.id), c.requirements.length]),
  ).toEqual([[[again], 1]]);
  expect(refusal(() => b.verify([tune], [again]))).toEqual({
    reason: "invalid",
    why: "PS-R1 still has open work: PS-3. It can't be marked as met yet.",
  });
  b.verify([tune], [again], { closes: [bug] });
  expect(b.item(bug).stage).toBe("Done");
  expect(b.request(again).resolution?.closes).toEqual([bug]);
  expect(b.view(tune).status).toBe("verified");
  expect(b.view(tune).failed).toBeUndefined();
});

test("a failed check that has ended stays ended, whatever is linked or reopened later (B62)", () => {
  const { b, tune, oscillator, warmUp, checks } = delivered();
  const extra = b.act(issue("Stage tuner"));
  // The first piece had been Done before. Only the second goes back.
  b.act({ type: "close", id: oscillator, request: checks[0] });
  b.verify([{ id: tune, met: false, unmet: [2] }], [checks[1]], {
    note: "It drifts",
    back: [checks[1]],
  });
  expect(b.view(tune)).toMatchObject({ failed: { unmet: [2] } });
  b.act({ type: "close", id: warmUp, request: b.deliver(warmUp, third) });
  const ended = () => {
    expect(b.view(tune).failed).toBeUndefined();
    return b.view(tune).unchecked;
  };
  expect(ended()).toBe(true);
  // New work from an agent, work reopened and the fix's own link taken off say nothing new of it.
  b.act({ type: "cite", id: extra, add: [tune] }, asCoordinator);
  expect(ended()).toBeUndefined();
  b.act({ type: "cite", id: extra, remove: [tune] });
  b.move(oscillator, { stage: "Doing" });
  expect(ended()).toBeUndefined();
  b.act({ type: "close", id: oscillator, request: b.deliver(oscillator) });
  b.act({ type: "cite", id: warmUp, remove: [tune] });
  expect(ended()).toBe(true);
  // The next one the owner fails stands again, until its own fix is in.
  b.verify([{ id: tune, met: false, unmet: [1] }], [], { note: "Now it's sharp" });
  expect(b.view(tune)).toMatchObject({ failed: { unmet: [1] } });
  // Taking a link off is no fix, and neither is work that is Done already.
  b.act({ type: "cite", id: warmUp, add: [tune] });
  b.act({ type: "cite", id: warmUp, remove: [tune] });
  expect(b.view(tune)).toMatchObject({ failed: { unmet: [1] } });
  b.move(oscillator, { stage: "Doing" });
  b.act({ type: "close", id: oscillator, request: b.deliver(oscillator) });
  expect(ended()).toBe(true);
});

test("a whole check closes no bug of work it doesn't cover (B62)", () => {
  const { b, tune, checks } = delivered();
  const other = b.act(issue("Tighten the case"));
  const [bug] = [crypto.randomUUID()];
  const request = b.deliver(other);
  b.act({ type: "return", id: other, note: "Rattles", request, bug: { id: bug, title: "Rattle" } });
  b.act({ type: "cite", id: bug, add: [tune] });
  const at = b.state.p.history.length;
  expect(refusal(() => b.verify([tune], checks, { closes: [bug] })).why).toBeTruthy();
  expect(b.state.p.history).toHaveLength(at);
  expect(b.item(bug).stage).toBe("To do");
});

test("a requirement without criteria fails with a note, and one with them says which (B62)", () => {
  const b = bench();
  const [quiet, tune] = [
    b.need("Quiet when idle"),
    b.need("Stay in tune", { criteria: texts("Within 3 cents") }),
  ];
  b.verify([{ id: quiet, met: false }], [], { note: "It hums" });
  expect(b.view(quiet).failed).toMatchObject({ unmet: [] });
  const before = b.state.p;
  expect(refusal(() => b.verify([{ id: tune, met: false }], [], { note: "It drifts" }))).toEqual({
    reason: "invalid",
    why: "Say which criterion of PS-R2 isn't met.",
  });
  for (const id of [tune, quiet])
    expect(
      refusal(() => b.verify([{ id, met: false, unmet: [7] }], [], { note: "So" })),
    ).toMatchObject({ reason: "invalid", why: expect.stringMatching(/ has no criterion 7\.$/) });
  expect(b.state.p).toBe(before);
});

test("a check with no open work says so of the requirement alone (B62)", () => {
  const b = bench();
  const sound = b.act({ type: "create", fields: { kind: "Epic", title: "Sound" } });
  const tune = b.need("Stay in tune", { criteria: texts("Within 3 cents"), capability: sound });
  const work = b.act(issue("Trim the oscillator", {}, { cites: [tune] }));
  b.move(work, { stage: "Done" });
  expect(b.view(tune)).toMatchObject({ status: "delivered", unchecked: true });
  // "I've checked it": the same action with no checks to settle.
  b.verify([tune]);
  expect(b.view(tune).status).toBe("verified");
  // A failure files an issue under the capability, since no piece goes back.
  const bug = crypto.randomUUID();
  const failed = { id: tune, met: false, unmet: [1] };
  b.verify([failed], [], { note: "It drifts", bug: { id: bug, title: "Drifts when cold" } });
  expect(b.item(bug)).toMatchObject({
    kind: "Issue",
    parent: sound,
    description: "It drifts",
    cites: [tune],
    stage: "To do",
  });
  expect(b.item(bug).found).toBeUndefined();
  expect(b.view(tune)).toMatchObject({ status: "inWork", failed: { unmet: [1] } });
  // A capability put away since takes no new work.
  b.act({ type: "dismiss", id: sound });
  const [next, followUp] = [crypto.randomUUID(), crypto.randomUUID()];
  b.verify([failed], [], {
    note: "It drifts",
    bug: { id: next, title: "Still drifts", note: "At 5 °C" },
    followUps: [{ id: followUp, title: "Buy a thermometer" }],
  });
  expect(b.item(next)).toMatchObject({ parent: null, description: "At 5 °C" });
  expect(b.item(followUp)).toMatchObject({ kind: "Issue", parent: null });
  expect(b.item(followUp).cites).toBeUndefined();
  // One nobody has linked work to can be checked too: the owner says it is met.
  const bare = b.need("Fits in a pocket");
  b.verify([bare]);
  expect(b.view(bare).status).toBe("verified");
});

test("several requirements are checked at once, and one that isn't met keeps nothing from the others (B62)", () => {
  const b = bench();
  const [tune, quiet, bright] = ["Stay in tune", "Quiet when idle", "Bright screen"].map((title) =>
    b.need(title),
  ) as [string, string, string];
  const both = b.act(issue("New oscillator", {}, { cites: [tune, quiet] }));
  const alone = b.act(issue("New backlight", {}, { cites: [quiet, bright] }));
  const checks = [b.deliver(both), b.deliver(alone)] as [string, string];
  const at = b.state.p.history.length;
  const bug = crypto.randomUUID();
  b.verify([{ id: tune, met: false }, quiet, bright], checks, {
    note: "It drifts",
    back: [checks[0]],
    bug: { id: bug, title: "Drifts" },
  });
  // The piece that went back is work on `quiet` too, so nothing is said of that one yet.
  expect(added(b, at)).toEqual([
    "close New backlight",
    "create Drifts",
    "return New oscillator",
    "fail Stay in tune",
    "verify Bright screen",
  ]);
  expect([tune, quiet, bright].map(b.status)).toEqual(["inWork", "inWork", "verified"]);
  expect(b.view(quiet).failed).toBeUndefined();
  // Each requirement names the checks on its own work, and the bug serves the one that failed.
  const said = b.state.p.history
    .slice(-2)
    .map(({ work: w }) => (w?.type === "requirement" ? w.check?.requests : undefined));
  expect(said).toEqual([[checks[0]], [checks[1]]]);
  expect(b.item(bug).cites).toEqual([tune]);
  // Both come back with the fix.
  const again = b.deliver(both);
  expect(checksOf(b.state.p)).toMatchObject([
    { requests: [{ id: again }], requirements: [{ number: 1 }, { number: 2 }] },
  ]);
});

test("a check that doesn't hold is refused, and changes nothing at all (B62)", () => {
  const { b, tune, oscillator, warmUp, checks, state } = delivered();
  const other = b.act(issue("Label the box"));
  const unrelated = b.deliver(other);
  const [idea, later] = [b.propose({ title: "Quiet when idle" }), b.need("Survives a reset")];
  b.set(later, "deferred");
  const open = b.act(issue("Log the drift", {}, { cites: [tune] }));
  const refused = (write: () => unknown, why?: string) => {
    const before = JSON.stringify(state.p);
    expect(refusal(write)).toEqual({ reason: "invalid", ...(why ? { why } : {}) });
    expect(JSON.stringify(state.p)).toBe(before);
  };
  // Linked work is still open. Follow-ups composed before it was found are not kept either.
  const followUps = [{ id: crypto.randomUUID(), title: "Try it outdoors" }];
  const stillOpen = "PS-R1 still has open work: PS-4. It can't be marked as met yet.";
  refused(() => b.verify([tune], checks, { followUps }), stillOpen);
  refused(
    () => b.verify([tune]),
    "PS-R1 still has open work: PS-1, PS-2 and PS-4. It can't be marked as met yet.",
  );
  // It isn't one the owner has accepted, or isn't there.
  refused(() => b.verify([idea]), "PS-R2 is proposed. You can only review accepted requirements.");
  refused(() => b.verify([later]), "PS-R3 is deferred. You can only review accepted requirements.");
  refused(
    () => b.verify([crypto.randomUUID()]),
    "One of these is not a requirement in this project.",
  );
  // The work isn't on it, or no such check.
  refused(() => b.verify([tune], [unrelated]), "PS-3 isn't part of what you reviewed.");
  const noCheck = "One of these isn't waiting for your review.";
  refused(() => b.verify([tune], [crypto.randomUUID()]), noCheck);
  refused(() => b.verify([tune], [tune]), noCheck);
  // An agent's Review of the work isn't the owner's check of it, nor is a question about it.
  const reviewer = { kind: "Agent", name: "Coordinator" };
  const named = b.act(issue("Calibrate it", { reviewer }, { cites: [tune] }));
  const review = b.deliver(named);
  const decide = { question: "Which way?", options: [], fallback: "Neither" };
  const question = b.act(
    { type: "ask", id: named, kind: "decide", decide } as unknown as WorkInput,
    asBuilder,
  );
  for (const id of [review, question]) refused(() => b.verify([tune], [...checks, id]), noCheck);
  b.act({ type: "cite", id: named, remove: [tune] });
  b.move(open, { stage: "Done" });
  // Bugs close with the piece they are under, when that is accepted.
  const plain = b.act({
    type: "create",
    fields: { kind: "Subtask", title: "Solder", parent: oscillator },
  });
  const notBug = "isn't an open bug in the work you reviewed, so it can't be closed with it.";
  refused(() => b.verify([tune], checks, { closes: [other] }), `PS-3 ${notBug}`);
  refused(() => b.verify([tune], checks, { closes: [plain] }), `PS-6 ${notBug}`);
  refused(() => b.verify([tune], checks, { closes: [oscillator] }), `PS-1 ${notBug}`);
  refused(
    () => b.verify([tune], checks, { closes: [crypto.randomUUID()] }),
    `One of these ${notBug}`,
  );
  // The wording moved since the owner read it. One the owner calls only wording doesn't move it.
  const wording = b.view(tune).wording;
  b.change(tune, { title: "Stays in tune" }, { same: true });
  expect(b.view(tune).wording).toBe(wording);
  b.change(tune, { title: "Holds its pitch" });
  refused(
    () => b.verify([{ id: tune, wording }], checks),
    "PS-R1 has changed since you read it. Read it again before you review it.",
  );
  // Nor is one nobody has written yet the wording that was read.
  refused(
    () => b.verify([{ id: tune, wording: b.view(tune).wording + 1 }], checks),
    "PS-R1 has changed since you read it. Read it again before you review it.",
  );
  // Someone settled one of the checks first, or the work went back to an agent.
  b.act({ type: "close", id: oscillator, request: checks[0] });
  refused(() => b.verify([tune], checks), "The review of PS-1 was already settled.");
  b.act({ type: "claim", id: warmUp, worker: builder }, asBuilder);
  refused(() => b.verify([tune], [checks[1]]), "The review of PS-2 was already settled.");
  // Work on hold is passed by nobody.
  const again = b.act({ type: "review", id: warmUp, note: "Ready", release: true }, asBuilder);
  b.act({ type: "hold", id: warmUp, reason: "Parts are late" });
  const held = JSON.stringify(state.p);
  expect(refusal(() => b.verify([tune], [again]))).toEqual({
    reason: "held",
    why: "PS-2 is on hold, so it can't be accepted. Take it off hold first.",
  });
  expect(JSON.stringify(state.p)).toBe(held);
  b.act({ type: "unhold", id: warmUp });
  b.verify([tune], [again]);
  expect(b.status(tune)).toBe("verified");
});

test("a check's own shape is held to before anything is read (B62)", () => {
  const id = () => crypto.randomUUID();
  const [one, two, request] = [id(), id(), id()];
  const holds = (more: object) =>
    workCommand.safeParse({
      projectId: id(),
      requestId: id(),
      expectedRevision: 1,
      action: {
        type: "verify",
        requests: [request],
        requirements: [{ id: one, wording: 2, met: true }],
        ...more,
      },
    }).success;
  const answers = (...list: object[]) => ({
    requirements: list.map((more) => ({ id: one, wording: 2, met: true, ...more })),
  });
  const bug = { id: id(), title: "Drifts" };
  expect(holds({})).toBe(true);
  expect(holds({ note: "Fine", followUps: [{ id: id(), title: "Next", cites: [one] }] })).toBe(
    true,
  );
  const failed = answers({ met: false, unmet: [1] });
  expect(holds({ ...failed, note: "So", back: [request], bug })).toBe(true);
  // Met and unmet at once, a failure without a word, or something to fix with nothing wrong.
  expect(holds(answers({ unmet: [1] }))).toBe(false);
  expect(holds(failed)).toBe(false);
  expect(holds({ note: "So", back: [request] })).toBe(false);
  expect(holds({ note: "So", bug })).toBe(false);
  // A piece goes back only when its check is among those answered.
  expect(holds({ ...failed, note: "So", back: [id()] })).toBe(false);
  // Each named once, and no more than one answer covers.
  expect(holds(answers({}, {}))).toBe(false);
  expect(holds({ requests: [request, request] })).toBe(false);
  expect(holds(answers(...[1, 2, 3, 4].map(() => ({ id: id() }))))).toBe(true);
  expect(holds(answers(...[1, 2, 3, 4, 5].map(() => ({ id: id() }))))).toBe(false);
  expect(holds({ requests: Array.from({ length: 10 }, id) })).toBe(true);
  expect(holds({ requests: Array.from({ length: 11 }, id) })).toBe(false);
  expect(holds({ requirements: [] })).toBe(false);
  expect(holds(answers({ id: two, unmet: [1, 1], met: false }))).toBe(false);
});

test("a change waiting on a requirement still waits after its check (B62)", () => {
  const { b, tune, checks } = delivered();
  b.propose({ title: "Hold its pitch" }, tune);
  const { proposal } = b.view(tune);
  b.verify([tune], checks);
  expect(b.view(tune)).toMatchObject({ status: "verified", proposal });
  expect(b.record(tune).pending?.title).toBe("Hold its pitch");
  // Accepted then, it is another text, which nobody has checked.
  b.settle(tune, "accept");
  expect(b.view(tune)).toMatchObject({ status: "delivered", unchecked: true });
});

test("a lost reply and a retry verify once, also after a restart (B62)", async () => {
  const path = `${temp()}/catalog.sqlite`;
  let c = await catalog(path);
  const tune = c.need("Stay in tune", { criteria: texts("Within 3 cents") });
  const work = c.act(issue("Trim the oscillator", {}, { cites: [tune] }));
  const request = c.deliver(work);
  const bug = crypto.randomUUID();
  const action: WorkInput = {
    type: "verify",
    requests: [request],
    requirements: [{ id: tune, wording: c.view(tune).wording, met: false, unmet: [1] }],
    note: "It drifts",
    back: [request],
    bug: { id: bug, title: "Drifts" },
  };
  const requestId = crypto.randomUUID();
  const at = c.get().revision;
  // A stale one is refused whole, and leaves nothing a retry could find.
  expect(refusal(() => c.send(action, owner, requestId, at - 1))).toMatchObject({
    conflict: expect.anything(),
  });
  expect(c.get().revision).toBe(at);
  const first = c.send(action, owner, requestId, at);
  expect(first.revision).toBe(at + 3);
  c.store.close();
  c = { ...c, store: await openCatalog(path) };
  const get = () => c.store.get(c.id);
  const send = (as: As) =>
    c.store.work({ projectId: c.id, requestId, expectedRevision: at, action }, as.client, as.agent);
  try {
    expect(send(owner)).toEqual(first);
    expect(get()?.revision).toBe(at + 3);
    expect(refusal(() => send(asBuilder))).toEqual({ conflict: "replayed" });
    const p = get();
    expect(p && requirements(p).get(tune)).toMatchObject({
      failed: { unmet: [1] },
      work: [work, bug],
    });
  } finally {
    c.store.close();
  }
});

test("a bug or follow-up of a check takes no ID in use (B62)", () => {
  const { b, tune, oscillator, checks, state } = delivered();
  const before = state.p;
  const twice = crypto.randomUUID();
  for (const id of [tune, oscillator, checks[0]]) {
    const more = { note: "So", back: [checks[0]], bug: { id, title: "Drifts" } };
    expect(refusal(() => b.verify([{ id: tune, met: false, unmet: [1] }], checks, more))).toEqual({
      conflict: "replayed",
    });
    expect(refusal(() => b.verify([tune], checks, { followUps: [{ id, title: "Next" }] }))).toEqual(
      { conflict: "replayed" },
    );
  }
  const followUps = [1, 2].map(() => ({ id: twice, title: "Next" }));
  expect(refusal(() => b.verify([tune], checks, { followUps }))).toEqual({
    reason: "invalid",
    why: "Two of these follow-ups have the same ID.",
  });
  // Also with nothing to go back, where the bug is an issue of its own.
  const alone = { note: "So", bug: { id: tune, title: "Drifts" } };
  expect(refusal(() => b.verify([{ id: tune, met: false, unmet: [1] }], [], alone))).toEqual({
    conflict: "replayed",
  });
  expect(state.p).toBe(before);
});

test("the bug of B60's Fail and a follow-up of its Pass serve the requirement too (B62)", () => {
  const { b, tune, oscillator, warmUp, checks } = delivered();
  const [gone, idea] = [b.need("Quiet when idle"), b.propose({ title: "Bright" })];
  b.cite(oscillator, [gone, idea]);
  b.set(gone, "dropped");
  const bug = crypto.randomUUID();
  b.act({
    type: "return",
    id: oscillator,
    request: checks[0],
    note: "It drifts",
    bug: { id: bug, title: "Drifts" },
  });
  // Every one the work serves, but for one the owner has dropped since.
  expect(b.item(bug).cites).toEqual([tune, idea]);
  expect(b.view(tune).work).toContain(bug);
  // A follow-up only when the owner names one, and only one that is there.
  const [named, plain] = [crypto.randomUUID(), crypto.randomUUID()];
  const pass = (cites: string[]): WorkInput => ({
    type: "close",
    id: warmUp,
    request: checks[1],
    followUps: [
      { id: named, title: "Try it outdoors", cites },
      { id: plain, title: "Label the box" },
    ],
  });
  expect(refusal(() => b.act(pass([crypto.randomUUID()])))).toMatchObject({ reason: "invalid" });
  b.act(pass([tune]));
  expect([b.item(named).cites, b.item(plain).cites]).toEqual([[tune], undefined]);
  // Work without a requirement has bugs without one, as before.
  const other = b.act(issue("Case"));
  const last = crypto.randomUUID();
  const request = b.deliver(other);
  b.act({ type: "return", id: other, request, note: "Cracked", bug: { id: last, title: "Crack" } });
  expect(b.item(last).cites).toBeUndefined();
});

test("a check of one piece settles it just as its own Pass or Fail does (B62)", () => {
  /** A piece in Review with the bug an earlier check of it found, once more ready for the owner. */
  const start = (claimed: boolean) => {
    const b = bench();
    const tune = b.need("Stay in tune");
    const epic = b.act({ type: "create", fields: { kind: "Epic", title: "Sound" } });
    const more = { parent: epic, lane: "Next" };
    const piece = b.act(issue("Trim the oscillator", more, { cites: [tune] }));
    const bug = crypto.randomUUID();
    const found = { note: "It drifts", bug: { id: bug, title: "Drifts" } };
    b.act({ type: "return", id: piece, request: b.deliver(piece), ...found });
    const resources = ["src/sound"];
    b.act({ type: "claim", id: piece, worker: builder, resources }, asBuilder);
    const review = { type: "review", id: piece, note: "Ready", release: !claimed } as const;
    return { b, tune, piece, bug, request: b.act(review, asBuilder) };
  };
  type At = ReturnType<typeof start>;
  const claimBug = ({ b, bug }: At) =>
    b.act({ type: "claim", id: bug, worker: { kind: "Agent", name: "Third" } }, third);
  const cases: [name: string, claimed: boolean, first: (at: At) => void][] = [
    ["as it was delivered", false, () => {}],
    ["while its agent still holds it", true, () => {}],
    ["in a stage of the project's own", false, (at) => stages(at)],
    ["with its reservation released by hand", false, (at) => unreserve(at)],
    ["marked for the owner", false, ({ b, piece }) => mark(b, piece)],
    ["on hold", false, ({ b, piece }) => hold(b, piece)],
    ["with its bug on hold", false, ({ b, bug }) => hold(b, bug)],
    ["with its bug in an agent's hands", false, claimBug],
    ["with its bug in a check of its own", false, (at) => bugDelivered(at)],
    ["with its bug under a claim and a check", true, (at) => bugDelivered(at)],
  ];
  const stages = ({ b, piece }: At) => b.move(piece, { stageId: crypto.randomUUID() });
  const unreserve = ({ b, piece }: At) => b.act({ type: "unreserve", id: piece });
  const mark = (b: Bench, id: string) => b.act({ type: "ownerCheck", id, on: true });
  const hold = (b: Bench, id: string) => b.act({ type: "hold", id, reason: "Parts are late" });
  const bugDelivered = (at: At) => {
    const { b, bug } = at;
    claimBug(at);
    const concerns = ["skipped-tests" as const];
    const request = b.act({ type: "review", id: bug, note: "Fixed", concerns }, third);
    expect(b.request(request).kind).toBe("verify");
  };
  const seen = { settled: 0, held: 0 };
  for (const [name, claimed, first] of cases) {
    const at = start(claimed);
    first(at);
    const { b, tune, piece, bug, request } = at;
    const from = b.state.p;
    /** What a write adds beside the word on the requirement, tried on a copy with an ID of its own. */
    const tried = (action: WorkInput) => {
      b.state.p = { ...from, id: crypto.randomUUID() };
      try {
        b.act(action);
      } catch (e) {
        return { refused: (e as { reason?: string }).reason };
      }
      const added = b.state.p.history
        .slice(from.history.length)
        .map(({ part: _part, ...entry }) => entry);
      return added.filter(({ work: w }) => w?.type !== "requirement");
    };
    const followUps = [
      { id: crypto.randomUUID(), title: "Try it outdoors", cites: [tune] },
      { id: crypto.randomUUID(), title: "Label the box" },
    ];
    const { wording } = b.view(tune);
    const requests = [request];
    for (const more of [{ closes: [bug] }, { closes: [bug], followUps, note: "All day" }]) {
      const own = tried({ type: "close", id: piece, request, ...more });
      const requirements = [{ id: tune, wording, met: true }];
      expect(tried({ type: "verify", requests, requirements, ...more }), `Pass ${name}`).toEqual(
        own,
      );
      seen["refused" in own ? "held" : "settled"]++;
    }
    const filed = { id: crypto.randomUUID(), title: "Still drifts" };
    for (const more of [{}, { bug: filed }, { bug: { ...filed, note: "At 5 °C" } }]) {
      const own = tried({ type: "return", id: piece, request, note: "It drifts", ...more });
      const requirements = [{ id: tune, wording, met: false }];
      const whole = { requests, back: requests, requirements, note: "It drifts", ...more };
      expect(tried({ type: "verify", ...whole }), `Fail ${name}`).toEqual(own);
      seen["refused" in own ? "held" : "settled"]++;
    }
  }
  // Only a Pass over a hold is refused, and everything else is settled.
  expect(seen).toEqual({ settled: 46, held: 4 });
});

test("one that is met waits for nothing when a piece of it goes back for another's sake (B62)", () => {
  const b = bench();
  const [sound, box] = ["Sound", "Case"].map((title) =>
    b.act({ type: "create", fields: { kind: "Epic", title } }),
  ) as [string, string];
  const tune = b.need("Stay in tune", { capability: sound });
  const quiet = b.need("Quiet when idle", { capability: box });
  const work = b.act(issue("Oscillator"));
  const piece = b.act({
    type: "create",
    fields: { kind: "Subtask", title: "Trim it", parent: work },
    cites: [tune, quiet],
  });
  const open = b.act(issue("Warm-up test", {}, { cites: [tune] }));
  const request = b.deliver(piece);
  // Said on its own it would be refused for the open work.
  expect(refusal(() => b.verify([tune], [request])).reason).toBe("invalid");
  const [bug, next] = [crypto.randomUUID(), crypto.randomUUID()];
  const failed = { id: quiet, met: false };
  const at = b.state.p.history.length;
  // New work goes beside the piece that goes back, and not to a capability.
  b.verify([tune, failed], [request], {
    note: "It hums",
    back: [request],
    followUps: [{ id: next, title: "Measure the hum" }],
  });
  expect(added(b, at)).toEqual([
    "create Measure the hum",
    "return Trim it",
    "fail Quiet when idle",
  ]);
  expect(b.item(next)).toMatchObject({ kind: "Subtask", parent: work });
  expect(b.view(tune)).toMatchObject({ status: "inWork", work: [piece, open] });
  expect(b.view(tune).checked).toBeUndefined();
  // With no piece at all it goes to the capability of the one that failed, wherever that stands.
  b.act({ type: "dismiss", id: open });
  b.act({ type: "close", id: piece, request: b.deliver(piece) });
  b.verify([tune, failed], [], { note: "It hums", bug: { id: bug, title: "Hum" } });
  expect(b.item(bug)).toMatchObject({ kind: "Issue", parent: box, cites: [quiet] });
  expect(b.status(tune)).toBe("verified");
});

test("a check of a piece that has been delivered again is over (B62)", () => {
  const b = bench();
  const tune = b.need("Stay in tune");
  const work = b.act(issue("Trim the oscillator", {}, { cites: [tune] }));
  const first = b.deliver(work);
  b.act({ type: "return", id: work, request: first, note: "Again" });
  const second = b.deliver(work);
  expect(b.item(work).stage).toBe("Review");
  for (const list of [[first], [second, first]])
    expect(refusal(() => b.verify([tune], list))).toEqual({
      reason: "invalid",
      why: "The review of PS-1 was already settled.",
    });
  b.verify([tune], [second]);
  expect(b.status(tune)).toBe("verified");
});

test("a bug with a check of its own is settled there, ticked or not (B62)", () => {
  // The owner marked the work, so its bugs come to them too, or the bug's agent had a concern.
  for (const marked of [true, false]) {
    const b = bench();
    const tune = b.need("Stay in tune");
    const work = b.act(issue("Trim the oscillator", {}, { cites: [tune] }));
    if (marked) b.act({ type: "ownerCheck", id: work, on: true });
    const [bug, small] = [crypto.randomUUID(), crypto.randomUUID()];
    for (const [id, title] of [
      [bug, "Drifts"],
      [small, "Rattles"],
    ] as const)
      b.act({ type: "return", id: work, request: b.deliver(work), note: "No", bug: { id, title } });
    b.act({ type: "claim", id: bug, worker: { kind: "Agent", name: "Third" } }, third);
    const concerns = marked ? {} : { concerns: ["skipped-tests" as const] };
    const fixed = b.act(
      { type: "review", id: bug, note: "Fixed", release: true, ...concerns },
      third,
    );
    const request = b.deliver(work);
    const [check, ...others] = checksOf(b.state.p);
    expect(others).toEqual([]);
    // Both are pieces, and only the other bug is left to close with them.
    expect(check?.requests.map((one) => one.id).sort()).toEqual([fixed, request].sort());
    expect(check?.closes).toEqual([small]);
    const from = b.state.p;
    const again = () => {
      b.state.p = { ...from, id: crypto.randomUUID() };
    };
    // The owner's own Pass of the work takes the tick for either, and so does the whole, once
    // or twice.
    for (const closes of [[small], [small, bug], [small, small]]) {
      again();
      const at = b.state.p.history.length;
      b.verify([tune], [request, fixed], { closes });
      expect(added(b, at)).toEqual([
        "close Rattles",
        "close Trim the oscillator",
        "close Drifts",
        "verify Stay in tune",
      ]);
      expect(b.request(fixed).resolution).toMatchObject({ outcome: "passed" });
      expect(b.request(request).resolution?.closes).toEqual([small]);
    }
    // One whose own check isn't among those answered closes as today's Pass closes it.
    again();
    b.verify([tune], [request], { closes: [small, bug] });
    expect(b.request(fixed).resolution).toMatchObject({ outcome: "ended", why: "closed" });
    expect(b.status(tune)).toBe("verified");
    // Closed and sent back can't both be, and a bug of what goes back stays with it. Accepted on
    // its own check, it may.
    const failed = [{ id: tune, met: false }];
    const refused = (closes: string[], back: string[], why: string) => {
      again();
      const more = { note: "No", closes, back };
      expect(refusal(() => b.verify(failed, [request, fixed], more))).toEqual({
        reason: "invalid",
        why,
      });
    };
    refused([bug], [fixed], "You're sending PS-2 back, so it can't be closed as well.");
    refused(
      [small],
      [request],
      "PS-3 is a bug in PS-1, which you're sending back, so it can't be closed yet.",
    );
    again();
    b.verify(failed, [request, fixed], { note: "No", closes: [bug], back: [request] });
    expect([b.item(bug).stage, b.item(work).stage]).toEqual(["Done", "Doing"]);
    // A bug on hold can't be closed, as in a Pass.
    again();
    b.act({ type: "hold", id: small, reason: "Parts are late" });
    expect(refusal(() => b.verify([tune], [request, fixed], { closes: [small] }))).toEqual({
      reason: "held",
      why: "PS-3 is on hold, so it can't be closed. Take it off hold first.",
    });
  }
});

/* The last piece */

test("no agent closes the last piece of a user requirement (B62)", () => {
  const { b, tune, oscillator, warmUp, checks, state } = delivered();
  const piece = "This may be the last piece of PS-R1, so the owner reviews it.";
  const why = `${piece} It is already in review for them.`;
  // Not yet the last: a coordinator closes the first on its own judgment, as B60 has it.
  b.act(
    { type: "close", id: oscillator, request: checks[0], note: "Read the change" },
    asCoordinator,
  );
  expect(b.view(tune).status).toBe("delivered");
  expect(finishes(state.p, warmUp).map((v) => v.record.id)).toEqual([tune]);
  expect(
    agentMayClose(
      state.p,
      b.item(warmUp),
      {
        agent: "Coordinator",
        client: "c/lead",
        level: "checkpoints",
        closer: undefined,
        kept: false,
      },
      { claimed: false },
    ),
  ).toEqual({
    ok: false,
    why,
  });
  const before = state.p;
  for (const write of [
    () =>
      b.act(
        { type: "close", id: warmUp, request: checks[1], note: "Read the change" },
        asCoordinator,
      ),
    () => b.act({ type: "close", id: warmUp, note: "Read the change" }, asCoordinator),
    () => b.move(warmUp, { stage: "Done" }, asCoordinator),
  ])
    expect(refusal(write)).toEqual({ reason: "forbidden", why });
  expect(state.p).toBe(before);
  // Nor as the reviewer named for it, whose approval goes on to the owner.
  b.act({ type: "return", id: warmUp, note: "Again" });
  b.move(warmUp, { reviewer: { kind: "Agent", name: "Coordinator" } });
  const review = b.deliver(warmUp, third);
  expect(b.request(review).kind).toBe("review");
  expect(
    refusal(() =>
      b.act({ type: "close", id: warmUp, request: review, note: "Read the change" }, asCoordinator),
    ),
  ).toEqual({
    reason: "forbidden",
    why: `${piece} If it's right, settle your review with answer and approved, which hands it to them.`,
  });
  const verify = b.act(
    { type: "answer", id: warmUp, request: review, outcome: "approved" },
    asCoordinator,
  );
  expect(b.request(verify)).toMatchObject({ kind: "verify", on: warmUp });
  b.verify([tune], [verify]);
  expect(b.status(tune)).toBe("verified");
});

test("new work on a requirement the owner has verified still ends with the owner (B62)", () => {
  const { b, tune, checks, oscillator } = delivered();
  b.verify([tune], checks);
  const forbidden = (write: () => unknown) =>
    expect(refusal(write)).toEqual({
      reason: "forbidden",
      why: "This may be the last piece of PS-R1, so the owner reviews it. It is already in review for them.",
    });
  // While other work is open, a coordinator closes one on its own judgment.
  const [first, last] = [
    b.act(issue("Tidy the code", {}, { cites: [tune] })),
    b.act(issue("Label the pots", {}, { cites: [tune] })),
  ];
  b.act(
    { type: "close", id: first, request: b.deliver(first), note: "Read the change" },
    asCoordinator,
  );
  const request = b.deliver(last);
  forbidden(() =>
    b.act({ type: "close", id: last, request, note: "Read the change" }, asCoordinator),
  );
  // Its own check comes to the owner, and not the whole requirement again. Passed, that stands.
  expect(checksOf(b.state.p)).toMatchObject([
    { requests: [{ id: request }], requirements: [], closes: [] },
  ]);
  b.act({ type: "close", id: last, request });
  expect(b.view(tune)).toMatchObject({ status: "verified", reopened: [] });
  // A bug that would close itself goes to the owner as well.
  const [found, bug] = [b.act(issue("Try it outdoors")), crypto.randomUUID()];
  const fail = { note: "It drifts", bug: { id: bug, title: "Drifts in the sun" } };
  b.act({ type: "return", id: found, request: b.deliver(found), ...fail });
  b.cite(bug, [tune]);
  const fixed = b.deliver(bug, third);
  expect(b.item(bug)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
  forbidden(() => b.act({ type: "close", id: bug, note: "Read the change" }, asCoordinator));
  b.act({ type: "close", id: bug, request: fixed });
  expect(b.status(tune)).toBe("verified");
  // A technical one is still an agent's to finish.
  const tech = b.need("One build command", { for: "technical" });
  b.verify([tech]);
  const chore = b.act(issue("Merge the scripts", {}, { cites: [tech] }));
  b.act(
    { type: "close", id: chore, request: b.deliver(chore), note: "Read the change" },
    asCoordinator,
  );
  expect([b.status(tech), b.item(oscillator).stage]).toEqual(["verified", "Done"]);
});

test("a coordinator may close the last piece of a technical one, which then reads Delivered and unchecked (B62)", () => {
  const b = bench();
  const tech = b.need("One build command", { for: "technical" });
  const work = b.act(issue("Merge the scripts", {}, { cites: [tech] }));
  const request = b.deliver(work);
  b.act({ type: "close", id: work, request, note: "Read the change" }, asCoordinator);
  expect(b.view(tech)).toMatchObject({ status: "delivered", work: [work] });
  expect(b.view(tech).checked).toBeUndefined();
  // Its worker still may not, nor anyone when the owner marked it.
  const own = b.act(issue("Delete the old ones", {}, { cites: [tech] }));
  b.deliver(own);
  expect(refusal(() => b.act({ type: "close", id: own }, asBuilder)).why).toBe(
    "Work can't be closed by the agent that did it.",
  );
  b.act({ type: "ownerCheck", id: own, on: true });
  expect(
    refusal(() => b.act({ type: "close", id: own, note: "Read the change" }, asCoordinator)).why,
  ).toBe("The owner wants to review this item themselves.");
  b.verify([tech], [openOn(b.state.p, own)[0]?.id as string]);
  expect(b.status(tech)).toBe("verified");
});

test("work that finishes both kinds goes to the owner (B62)", () => {
  const b = bench();
  const tech = b.need("One build command", { for: "technical" });
  const user = b.need("Starts at once");
  const work = b.act(issue("Merge the scripts", {}, { cites: [tech, user] }));
  const request = b.deliver(work);
  expect(
    refusal(() =>
      b.act({ type: "close", id: work, request, note: "Read the change" }, asCoordinator),
    ),
  ).toEqual({
    reason: "forbidden",
    why: "This may be the last piece of PS-R2, so the owner reviews it. It is already in review for them.",
  });
  // Its check answers both, or either.
  expect(checksOf(b.state.p)).toMatchObject([{ requirements: [{ number: 1 }, { number: 2 }] }]);
  b.verify([user, tech], [request]);
  expect([user, tech].map(b.status)).toEqual(["verified", "verified"]);
});

test("a bug a check found doesn't close itself when it is the last piece (B62)", () => {
  const { b, tune, oscillator, warmUp, checks } = delivered();
  const bug = crypto.randomUUID();
  b.verify([{ id: tune, met: false, unmet: [1] }], checks, {
    note: "It drifts",
    back: [checks[0]],
    bug: { id: bug, title: "Drifts" },
  });
  expect(b.item(warmUp).stage).toBe("Done");
  // The piece it was found in is accepted on its own, with the bug left open.
  b.act({ type: "close", id: oscillator, request: b.deliver(oscillator) });
  expect(b.view(tune).status).toBe("inWork");
  const request = b.deliver(bug, third);
  expect(b.item(bug)).toMatchObject({ stage: "Review", check: { kind: "verify" } });
  expect(checksOf(b.state.p)).toMatchObject([
    { requests: [{ id: request }], requirements: [{ number: 1 }] },
  ]);
  b.verify([tune], [request]);
  expect(b.status(tune)).toBe("verified");
  // While other work is open it closes on its own review, as B60 has it.
  const other = delivered();
  const small = crypto.randomUUID();
  other.b.act({
    type: "return",
    id: other.oscillator,
    request: other.checks[0],
    note: "It drifts",
    bug: { id: small, title: "Drifts" },
  });
  other.b.deliver(small);
  expect(other.b.item(small).stage).toBe("Done");
});

test("an agent's late link never leaves the owner without an answer (B62)", () => {
  const b = bench();
  const tune = b.need("Stay in tune");
  const work = b.act(issue("Trim the oscillator", {}, { cites: [tune] }));
  const request = b.deliver(work);
  const late = b.act(issue("Log the drift", {}, { cites: [tune] }), asCoordinator);
  // It may still be the last piece, so no agent closes it, and the whole can't pass yet.
  expect(finishes(b.state.p, work).map((v) => v.record.id)).toEqual([tune]);
  expect(
    refusal(() =>
      b.act({ type: "close", id: work, request, note: "Read the change" }, asCoordinator),
    ).why,
  ).toBe(
    "This may be the last piece of PS-R1, so the owner reviews it. It is already in review for them.",
  );
  expect(refusal(() => b.verify([tune], [request])).why).toBe(
    "PS-R1 still has open work: PS-2. It can't be marked as met yet.",
  );
  // It shows as its own check, which the owner answers as any other. Each way out holds.
  expect(checksOf(b.state.p)).toMatchObject([{ requests: [{ id: request }], requirements: [] }]);
  const start = b.state.p;
  /** Back to where the choice was, as a project of its own: what is kept goes by ID and revision. */
  const again = () => {
    b.state.p = { ...start, id: crypto.randomUUID() };
  };
  // Pass the piece. The agent's work is then the last, and comes to the owner in its turn.
  b.act({ type: "close", id: work, request });
  expect(b.view(tune).unchecked).toBeUndefined();
  const next = b.deliver(late);
  expect(
    refusal(() => b.act({ type: "close", id: late, note: "Read the change" }, asCoordinator))
      .reason,
  ).toBe("forbidden");
  b.verify([tune], [next]);
  expect(b.status(tune)).toBe("verified");
  // Take the link off, and the whole can be checked at once.
  again();
  b.act({ type: "cite", id: late, remove: [tune] });
  expect(checksOf(b.state.p)).toMatchObject([{ requirements: [{ number: 1 }] }]);
  b.verify([tune], [request]);
  expect(b.status(tune)).toBe("verified");
  // Put the agent's work away.
  again();
  b.act({ type: "dismiss", id: late });
  b.verify([tune], [request]);
  expect(b.status(tune)).toBe("verified");
  // Or fail the whole, which waits for no other work.
  again();
  b.verify([{ id: tune, met: false }], [request], { note: "It drifts", back: [request] });
  expect(b.view(tune).failed).toBeDefined();
  expect(b.item(work).stage).toBe("Doing");
});

/* What an agent reports */

test("review evidence reaches the owner's review, and changes no status (B62)", () => {
  const b = bench();
  const tune = b.need("Stay in tune", { criteria: texts("At 15 °C", "At 30 °C", "All day") });
  const quiet = b.need("Quiet when idle", { criteria: texts("No hiss") });
  const work = b.act(issue("Trim the oscillator", {}, { cites: [tune] }));
  const criteria = [
    { requirement: tune, criterion: 1, met: "yes" as const, evidence: "Measured 2 cents" },
    { requirement: tune, criterion: 2, met: "no" as const, evidence: "5 cents, see <b>log</b>" },
    { requirement: tune, criterion: 3, met: "untested" as const },
    { requirement: quiet, criterion: 1, met: "yes" as const },
  ];
  const review = (list: object[], more: object = {}, id = work) => {
    b.act({ type: "claim", id, worker: builder }, asBuilder);
    return b.act(
      {
        type: "review",
        id,
        note: "Ready",
        release: true,
        verify: { criteria: list },
        ...more,
      } as WorkInput,
      asBuilder,
    );
  };
  const request = review(criteria);
  expect(b.request(request).raise.verify?.criteria).toEqual(criteria);
  expect(checkText(b.state.p, b.request(request)).criteria).toEqual(criteria);
  // Evidence for one it wasn't linked to links it, as the agent's link.
  expect(b.item(work).cites).toEqual([tune, quiet]);
  expect(b.view(quiet).byAgent).toEqual([work]);
  // "Met" by the agent is not met.
  for (const id of [tune, quiet]) {
    expect(b.view(id).status).toBe("delivered");
    expect(b.view(id).checked).toBeUndefined();
  }
  expect(
    refusal(() =>
      b.act({ type: "close", id: work, request, note: "Read the change" }, asCoordinator),
    ).reason,
  ).toBe("forbidden");
  b.verify([quiet, { id: tune, met: false, unmet: [2] }], [request], {
    note: "5 cents is too much",
    back: [request],
  });
  // An approval passes on what the delivering review reported.
  b.move(work, { reviewer: { kind: "Agent", name: "Coordinator" } });
  const first = review(criteria.slice(0, 2));
  const passed = b.act(
    { type: "answer", id: work, request: first, outcome: "approved" },
    asCoordinator,
  );
  expect(checkText(b.state.p, b.request(passed)).criteria).toEqual(criteria.slice(0, 2));
});

test("a report on a criterion that isn't there, or that hides something, is refused (B62)", () => {
  const b = bench();
  const tune = b.need("Stay in tune", { criteria: texts("At 15 °C", "At 30 °C") });
  b.change(tune, { criteria: [{ n: 2 }] });
  const gone = b.need("Bright");
  b.set(gone, "dropped");
  const work = b.act(issue("Trim the oscillator"));
  b.act({ type: "claim", id: work, worker: builder }, asBuilder);
  const report = (more: object) => ({ requirement: tune, criterion: 2, met: "yes", ...more });
  const send = (criteria: object[]) =>
    b.act(
      { type: "review", id: work, note: "Ready", verify: { criteria } } as WorkInput,
      asBuilder,
    );
  const before = b.state.p;
  expect(refusal(() => send([report({ criterion: 1 })]))).toEqual({
    reason: "invalid",
    why: "PS-R1 has no criterion 1.",
  });
  expect(refusal(() => send([report({ requirement: crypto.randomUUID() })]))).toEqual({
    reason: "invalid",
    why: "One of these is not a requirement in this project.",
  });
  expect(refusal(() => send([report({ requirement: gone, criterion: 1 })]))).toMatchObject({
    reason: "invalid",
  });
  // The contract holds the rest: once each, plain, bounded, and never empty.
  for (const list of [
    [report({}), report({ met: "no" })],
    [report({ evidence: "Fine\u202eenif" })],
    [report({ evidence: "\u2800\u3164" })],
    [report({ evidence: "x".repeat(501) })],
    [report({ met: true })],
    [report({ criterion: 0 })],
    [],
    Array.from({ length: 81 }, (_, i) => report({ criterion: i + 1 })),
  ])
    expect(() => send(list), JSON.stringify(list).slice(0, 80)).toThrow();
  expect(b.state.p).toBe(before);
  send([report({ evidence: "x".repeat(500) })]);
  expect(b.item(work).cites).toEqual([tune]);
  // An agent's reports bring work to no more requirements than its links may.
  const more = Array.from({ length: 8 }, (_, i) =>
    b.need(`Need ${i}`, { criteria: texts("Works") }),
  );
  const all = more.map((requirement) => report({ requirement, criterion: 1 }));
  expect(refusal(() => send(all))).toEqual({
    reason: "limited",
    why: "An agent can bring an item to at most 8 requirements.",
  });
  send(all.slice(0, 7));
  expect(b.item(work).cites).toHaveLength(8);
  // Where no check opens, there is nobody to report to, and nothing is linked.
  const step = b.act(
    { type: "create", fields: { kind: "Subtask", title: "Measure", parent: work } },
    asBuilder,
  );
  b.act(
    { type: "review", id: step, note: "Done", verify: { criteria: [report({})] } } as WorkInput,
    asBuilder,
  );
  expect(b.item(step)).toMatchObject({ stage: "Done" });
  expect(b.item(step).cites).toBeUndefined();
});

test("a report on criteria links only what an agent may link (B62)", () => {
  const b = bench();
  const tune = b.need("Stay in tune", { criteria: texts("At 15 °C") });
  const [epic, milestone] = (["Epic", "Milestone"] as const).map((kind) =>
    b.act({ type: "create", fields: { kind, title: kind } }),
  ) as [string, string];
  const [away, linked] = [
    b.act(issue("Label the box")),
    b.act(issue("Log the drift", {}, { cites: [tune] })),
  ];
  for (const id of [away, linked]) b.act({ type: "dismiss", id });
  const criteria = [{ requirement: tune, criterion: 1, met: "yes" as const }];
  const report = (id: string, verify?: object) =>
    b.act(
      { type: "review", id, note: "Ready", ...(verify ? { verify } : {}) } as WorkInput,
      asBuilder,
    );
  for (const [id, reason] of [
    [epic, "invalid"],
    [milestone, "invalid"],
    [away, "forbidden"],
  ] as const) {
    const cited = refusal(() => b.cite(id, [tune], asBuilder));
    expect(cited).toEqual({ reason, why: expect.any(String) });
    // On what the owner put away an agent can only have begun before B64.
    b.early(id, () => b.act({ type: "claim", id, worker: builder }, asBuilder));
    // In the same words as the link itself, and the review without the report goes through.
    expect(refusal(() => report(id, { criteria }))).toEqual(cited);
    report(id);
    expect(b.item(id)).not.toHaveProperty("cites");
  }
  // Work linked already takes the report wherever it is: no new link comes of it.
  b.early(linked, () => b.act({ type: "claim", id: linked, worker: builder }, asBuilder));
  expect(b.request(report(linked, { criteria })).raise.verify?.criteria).toEqual(criteria);
  expect(b.item(linked).cites).toEqual([tune]);
});

/* What the owner checks at once */

test("several ready pieces make one check (B62)", () => {
  const { b, tune, oscillator, checks, state } = delivered();
  const rows = () =>
    checksOf(state.p).map((c) => [
      c.requests.map((r) => b.item(r.on).title),
      c.requirements.map((v) => v.record.title),
    ]);
  const both = ["Trim the oscillator", "Warm-up test"];
  expect(rows()).toEqual([[both, ["Stay in tune"]]]);
  // Work for nothing in particular is a check of its own, in the order they were asked.
  const plain = b.act(issue("Label the box"));
  b.deliver(plain);
  expect(rows()).toEqual([
    [both, ["Stay in tune"]],
    [["Label the box"], []],
  ]);
  // Another requirement that shares a piece joins, and brings its other pieces.
  const quiet = b.need("Quiet when idle");
  const sleep = b.act(issue("Sleep mode", {}, { cites: [quiet] }));
  b.cite(oscillator, [quiet]);
  expect(rows()).toEqual([
    [both, ["Stay in tune"]],
    [["Label the box"], []],
  ]);
  b.deliver(sleep);
  expect(rows()).toEqual([
    [
      [...both, "Sleep mode"],
      ["Stay in tune", "Quiet when idle"],
    ],
    [["Label the box"], []],
  ]);
  // One that isn't ready, for a hold, for open work or as nobody accepted it, gathers nothing.
  b.act({ type: "hold", id: sleep, reason: "Parts are late" });
  expect(rows()).toEqual([
    [both, ["Stay in tune"]],
    [["Label the box"], []],
    [["Sleep mode"], []],
  ]);
  b.act({ type: "unhold", id: sleep });
  b.set(quiet, "deferred");
  expect(rows()).toHaveLength(3);
  // What is Done doesn't ask again, and a requirement that is Verified gathers nothing.
  b.act({ type: "close", id: oscillator, request: checks[0] });
  expect(rows()[0]).toEqual([["Warm-up test"], ["Stay in tune"]]);
  b.verify([tune], [checks[1]]);
  const later = b.act(issue("Tidy the code", {}, { cites: [tune] }));
  b.deliver(later);
  expect(rows()).toEqual([
    [["Label the box"], []],
    [["Sleep mode"], []],
    [["Tidy the code"], []],
  ]);
  // A Review isn't the owner's turn, so its work isn't ready.
  const bright = b.need("Bright");
  const reviewed = b.act(
    issue("Backlight", { reviewer: { kind: "Agent", name: "Coordinator" } }, { cites: [bright] }),
  );
  b.deliver(reviewed);
  expect(rows()).toHaveLength(3);
});

test("a check is never larger than one answer, and every open check is in it once (B62)", () => {
  const b = bench();
  const pieces = (id: string, count: number) =>
    Array.from({ length: count }, (_, i) =>
      b.deliver(b.act(issue(`Piece ${i}`, {}, { cites: [id] }))),
    );
  const [ten, eleven] = [b.need("Ten"), b.need("Eleven")];
  const first = pieces(ten, 10);
  pieces(eleven, 11);
  const sizes = () => checksOf(b.state.p).map((c) => [c.requests.length, c.requirements.length]);
  expect(sizes()).toEqual([[10, 1], ...Array.from({ length: 11 }, () => [1, 0])]);
  b.verify([ten], first);
  // Five that share a piece: four are answered at once, those the owner linked before those an
  // agent did, and the fifth on its own.
  const c = bench();
  const needs = Array.from({ length: 5 }, (_, i) => c.need(`Need ${i}`));
  const shared = c.act(issue("Everything"));
  c.cite(shared, needs.slice(0, 1), asCoordinator);
  c.cite(shared, needs.slice(1));
  const request = c.deliver(shared);
  const [check, ...none] = checksOf(c.state.p);
  expect(none).toEqual([]);
  expect(check?.requirements.map((v) => v.record.id)).toEqual(needs.slice(1));
  c.verify(needs.slice(1), [request]);
  // It is Done, and nobody has said a word on that one, which Hub says.
  expect(c.view(needs[0] as string)).toMatchObject({ status: "delivered", unchecked: true });
  // Whatever is open, each open Verify is in one check, once.
  const all = checksOf(b.state.p).flatMap((one) => one.requests.map((r) => r.id));
  const open = [...requests(b.state.p).values()].filter((r) => !r.resolution).map((r) => r.id);
  expect(all).toEqual(open);
});

test("a check closes no more bugs than one answer does (B62)", () => {
  const b = bench();
  const [tune, quiet] = [b.need("Stay in tune"), b.need("Quiet when idle")];
  const shared = b.act(issue("Oscillator", {}, { cites: [tune, quiet] }));
  const [first, second] = [
    b.act(issue("Trim it", {}, { cites: [tune] })),
    b.act(issue("Shield it", {}, { cites: [quiet] })),
  ];
  const find = (work: string) => {
    const bug = { id: crypto.randomUUID(), title: "Bug" };
    b.act({ type: "return", id: work, request: b.deliver(work), note: "No", bug });
    return bug.id;
  };
  const bugs = [first, second].map((work) => Array.from({ length: 5 }, () => find(work)));
  const [a, s, z] = [first, shared, second].map((work) => b.deliver(work));
  const rows = () =>
    checksOf(b.state.p).map((c) => ({
      requests: c.requests.map((r) => r.id),
      requirements: c.requirements.map((v) => v.record.id),
      closes: c.closes,
    }));
  // Ten bugs, of both: one answer.
  const [all] = rows();
  expect(rows()).toHaveLength(1);
  expect(all).toEqual({
    requests: [a, s, z],
    requirements: [tune, quiet],
    closes: bugs.flat(),
  });
  // With an eleventh the second one waits its turn, and its other piece shows on its own.
  b.act({ type: "return", id: second, request: z, note: "No" });
  const more = find(second);
  const later = b.deliver(second);
  expect(b.view(quiet).work).toContain(more);
  expect(rows()).toEqual([
    { requests: [a, s], requirements: [tune], closes: bugs[0] },
    { requests: [later], requirements: [], closes: [] },
  ]);
  b.verify([tune], [a, s] as string[], { closes: bugs[0] });
  expect(b.status(tune)).toBe("verified");
});

test("the owner's checks are worked out once per project, also after a reload (B62)", () => {
  const { state } = delivered();
  const first = checksOf(state.p);
  expect(checksOf(state.p)).toBe(first);
  expect(checksOf(structuredClone(state.p))).toBe(first);
});

test("a gathered check can be answered as it stands (B62)", () => {
  // What `checksOf` offers is what `verify` takes: with the bugs a Pass closes, and in one go.
  const { b, tune, oscillator, warmUp, checks } = delivered();
  const quiet = b.need("Quiet when idle");
  b.cite(oscillator, [quiet]);
  const bug = crypto.randomUUID();
  b.verify(
    [
      { id: tune, met: false, unmet: [1] },
      { id: quiet, met: false },
    ],
    checks,
    {
      note: "It drifts and hums",
      back: checks,
      bug: { id: bug, title: "Drifts" },
    },
  );
  expect(b.item(bug).cites).toEqual([tune, quiet]);
  expect(checksOf(b.state.p)).toEqual([]);
  b.deliver(oscillator);
  b.deliver(warmUp);
  const [check, ...others] = checksOf(b.state.p);
  expect(others).toEqual([]);
  expect(check?.closes).toEqual([bug]);
  b.verify(
    check?.requirements.map((v) => v.record.id) ?? [],
    check?.requests.map((r) => r.id),
    { closes: check?.closes },
  );
  expect([tune, quiet].map(b.status)).toEqual(["verified", "verified"]);
  expect(checksOf(b.state.p)).toEqual([]);
});

/* Pictures */

test("a gathered check keeps each piece's pictures with who sent them, and its answer ends their stay (B62)", () => {
  const b = bench();
  const tune = b.need("Stay in tune", { criteria: texts("Within 3 cents") });
  const picture = (name: string): Image => ({
    folder: "PS",
    name,
    digest: createHash("sha256").update(name).digest("hex"),
  });
  const send = (title: string, as: As, name: string) => {
    const id = b.act(issue(title, {}, { cites: [tune] }));
    const worker = { kind: "Agent" as const, name: as.agent ?? "" };
    b.act({ type: "claim", id, worker }, as);
    const images = [picture(name)];
    return b.act({ type: "review", id, note: "Ready", release: true, images }, as);
  };
  const one = send("Trim the oscillator", asBuilder, "PS-1-scope.png");
  const two = send("Warm-up test", third, "PS-2-graph.png");
  const [check] = checksOf(b.state.p);
  expect(
    check?.requests.map((r) => [sentBy(b.state.p, r), r.raise.images?.map((i) => i.name)]),
  ).toEqual([
    ["Builder", ["PS-1-scope.png"]],
    ["Third", ["PS-2-graph.png"]],
  ]);
  /** From when each picture may go, or undefined while it is needed. */
  const settled = () =>
    Object.fromEntries(imageReferences([b.state.p]).map((r) => [r.name, r.resolvedAt]));
  expect(settled()).toEqual({ "PS-1-scope.png": undefined, "PS-2-graph.png": undefined });
  // Accepted and sent back alike end the check, as a Pass and a Fail do.
  b.verify([{ id: tune, met: false, unmet: [1] }], [one, two], { note: "It drifts", back: [two] });
  expect(settled()).toEqual({ "PS-1-scope.png": now.getTime(), "PS-2-graph.png": now.getTime() });
  // The settled ones keep their sender when another agent takes the work up.
  const again = b.deliver(b.request(two).on);
  expect(sentBy(b.state.p, b.request(two))).toBe("Third");
  expect(sentBy(b.state.p, b.request(again))).toBe("Builder");
  // While the item has an open check, the pictures ever named there stay.
  expect(settled()).toEqual({ "PS-1-scope.png": now.getTime(), "PS-2-graph.png": undefined });
  b.verify([tune], [again]);
  expect(settled()["PS-2-graph.png"]).toBe(now.getTime());
});
