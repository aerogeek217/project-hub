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
import { handedWords, leftWaiting } from "../packages/core/coordinatorPage";
import { agentSays, helperWords, saysTo, waitsFor, waitsSays } from "../packages/core/coordinators";
import { inAgentReview, reviewText, waiting } from "../packages/core/focus";
import { itemKeys } from "../packages/core/keys";
import { agentWords } from "../packages/core/levels";
import { needsYou } from "../packages/core/now";
import {
  itsOwnWords,
  openOn,
  ownWork,
  requests,
  spotOn,
  uncheckedWords,
} from "../packages/core/requests";
import { facts } from "../packages/core/rollup";
import { workspace } from "../packages/core/work";
import { callOwner } from "../packages/platform/channel";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import { goesBy } from "./fixtures/levels";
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
/**
 * Writes that are only tried. Under an ID of its own, since what is read from a project's
 * history is kept by ID.
 */
function aside(b: Bench, run: () => void) {
  const { p } = b.state;
  b.state.p = { ...p, id: crypto.randomUUID() };
  try {
    run();
  } finally {
    b.state.p = p;
  }
}
/** The row this agent has in `queue` for an item, if it has one. */
const row = (b: Bench, id: string, as: As, full = true) =>
  queueFor([b.state.p], as.agent ?? "", as.client, b.state.standard, now.getTime(), { full }).find(
    (one) => one.id === id,
  );
const rowsOf = (b: Bench, id: string) => [lead, other].map((as) => !!row(b, id, as));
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
  expect(needsYou({ projects: [b.state.p], now: now.getTime() })).toEqual([]);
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
  // What was sent before stays where it is, and what is sent from now on has someone again.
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
  // Nor may the same session with another grant and under another name: the owner may give it
  // full access while it works, and it stays the one that did it.
  for (const as of [
    { client: "d/lead", agent: "Third" },
    { client: "d/lead", agent: "Coordinator" },
  ])
    expect(tries(id, request, as)).toBe(did);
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
  b.move(alone, { stage: "Review" });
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

test("one session with a key and an access on the computer is one agent, and never two (B105)", () => {
  const night = "key-00000000-0000-4000-8000-000000000001";
  const key: As = { client: `${night}/same`, agent: "Night shift" };
  const access: As = { client: "c/same", agent: "Coordinator" };
  const pairs = [
    ["did it with the key", key, access, mate],
    ["did it with the access", access, key, { client: `${night}/else`, agent: "Night shift" }],
  ] as const;
  const levels = [undefined, "checkpoints", "delegated"] as const;
  for (const set of levels)
    for (const kind of ["Issue", "Epic"] as const)
      for (const [what, first, second, someoneElse] of pairs) {
        const b = bench();
        // The owner lets agents here work on what comes from the cloud.
        b.state.p = { ...b.state.p, cloudWork: { all: true } };
        b.state.coordinator = true;
        if (set) b.act(level(set));
        const id = b.act(kind === "Epic" ? epic("Audio") : issue("Trim the oscillator"));
        b.deliver(id, first);
        const said = `${what}, ${kind}, ${set}`;
        const did = /^Work can't be closed by the agent that did it\./;
        const tries = (as: As, more: object = {}) => {
          const open = check(b, id);
          const request = open?.for?.kind === "Coordinator" ? { request: open.id } : {};
          return refusal(() => close(b, id, as, { ...request, ...more })).why;
        };
        for (const as of [first, second]) expect(tries(as), said).toMatch(did);
        // Nor on its word that a helper did it, and its queue doesn't offer that.
        const trusted = set === "delegated" && kind === "Issue";
        const helped = trusted ? /so doneBy changes nothing here/ : /doneBy/;
        expect(tries(second, { doneBy: "Helper" }), said).toMatch(helped);
        expect(JSON.stringify(row(b, id, second)?.review ?? {}), said).not.toContain("doneBy");
        // To send it once more with the other one doesn't change whose it is.
        aside(b, () => {
          b.deliver(id, second);
          expect(tries(second), said).toMatch(did);
          expect(tries(second, { doneBy: "Helper" }), said).toMatch(helped);
        });
        // Another session of that other one did none of it.
        const open = check(b, id);
        close(b, id, someoneElse, open?.for ? { request: open.id } : {});
        expect(b.item(id).stage, said).toBe("Done");
      }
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

test("everyone who had a hand in it this round did it, at every level", () => {
  const did = "Work can't be closed by the agent that did it.";
  const act = (b: Bench, id: string, type: string, as: As, more: object = {}) =>
    b.act({ type, id, note: "Half way", ...more } as WorkInput, as);
  const parts: [string, (b: Bench, id: string) => void][] = [
    ["sent it before", (b, id) => b.deliver(id, lead)],
    [
      "reported on it",
      (b, id) => {
        claim(b, id, lead);
        act(b, id, "progress", lead);
        act(b, id, "release", lead);
      },
    ],
    [
      "handed it over",
      (b, id) => {
        claim(b, id, lead);
        act(b, id, "handoff", lead, { worker: builder });
      },
    ],
    [
      "moved it to Review by hand",
      (b, id) => {
        claim(b, id, worker);
        act(b, id, "release", worker);
        b.move(id, { stage: "Review" }, lead);
      },
    ],
  ];
  for (const [name, part] of parts) {
    const b = delegated();
    const id = b.act(issue("Trim the oscillator"));
    part(b, id);
    const request = b.deliver(id, worker);
    // Another session sent it, so it isn't this one's to say who did it either.
    expect(
      refusal(() => close(b, id, lead, { request })),
      name,
    ).toEqual({
      reason: "forbidden",
      why: `${did} Leave it to another agent, or hand it to the owner with answer and approved, for request ${request}.`,
    });
    expect(
      refusal(() => close(b, id, lead, { request, doneBy: "Builder" })),
      name,
    ).toEqual({
      reason: "invalid",
      why: helperWords.others,
    });
    expect(row(b, id, lead)?.review, name).toEqual({
      request,
      by: "Builder (agent, worker)",
      own: true,
      says: saysTo("ownElsewhere", request),
    });
    // Nor is it asked for a second look that it couldn't give.
    const ask = { type: "ask", id, kind: "review", for: "Coordinator" } as WorkInput;
    expect(refusal(() => b.act(ask, other)).why, name).toBe(
      "Another agent than the one that did the work must review it.",
    );
    // It can still send it back or hand it on, and anybody else can close it.
    aside(b, () => {
      back(b, id, lead, { request });
      expect(b.item(id).stage, name).toBe("Doing");
    });
    close(b, id, mate, { request });
    expect(b.item(id).stage, name).toBe("Done");
  }

  // A round ends once the work is To do or Done again. Then it is someone else's from the start.
  for (const stage of ["To do", "Done"]) {
    const b = delegated();
    const id = b.act(issue("Trim the oscillator"));
    b.deliver(id, lead);
    b.move(id, { stage });
    b.move(id, { stage: "Doing" });
    const request = b.deliver(id, worker);
    close(b, id, lead, { request });
    expect(b.item(id).stage, stage).toBe("Done");
  }
  // A claim it let go of again says nothing was done.
  const b = delegated();
  const id = b.act(issue("Trim the oscillator"));
  claim(b, id, lead);
  b.act({ type: "release", id }, lead);
  close(b, id, lead, { request: b.deliver(id, worker) });

  // It is the same where the owner checks, in a project without a level or with Checkpoints (B155).
  for (const set of [undefined, "checkpoints"] as const) {
    const b = bench();
    b.state.coordinator = true;
    if (set) b.act(level(set));
    const id = b.act(issue("Trim the oscillator"));
    b.deliver(id, lead);
    b.deliver(id, worker);
    expect(refusal(() => close(b, id, lead)).why).toMatch(did);
    close(b, id, other);
    expect(b.item(id).stage).toBe("Done");
  }
});

test("a move to Review by hand is a delivery, unless the owner made it", () => {
  const did = "Work can't be closed by the agent that did it.";
  /** Claimed and let go of by one agent, and then moved to Review by another. */
  const moved = (b: Bench, by: As, from: "Doing" | "To do" | "Done" = "Doing") => {
    const id = b.act(issue("Trim the oscillator"));
    claim(b, id);
    b.act({ type: "release", id, note: "All done" }, worker);
    if (from !== b.item(id).stage) b.move(id, { stage: from });
    b.move(id, { stage: "Review" }, by);
    expect([b.item(id).stage, waitsOn(b, id)]).toEqual(["Review", undefined]);
    return id;
  };
  const b = delegated();
  for (const from of ["Doing", "To do", "Done"] as const) {
    const id = moved(b, lead, from);
    // Its helper's work it sends with review first, since nothing says yet what was done.
    for (const more of [{}, { doneBy: "Helper" }])
      expect(refusal(() => close(b, id, lead, more)).why, from).toBe(
        `${did} Send it with review first, which says what was done.`,
      );
    // Nor when someone else claims it since and lets go of it again.
    b.move(id, { stage: "Doing" }, other);
    claim(b, id, other);
    b.act({ type: "release", id }, other);
    b.move(id, { stage: "Review" });
    expect(refusal(() => close(b, id, lead)).why, from).toContain(did);
    close(b, id, mate);
    expect(b.item(id).stage, from).toBe("Done");
  }
  // From a call without a session it may have been any session's of that connection.
  const loose = moved(b, bare);
  for (const as of [lead, mate, bare])
    expect(refusal(() => close(b, loose, as)).why).toContain(did);
  close(b, loose, other);
  // A move by the owner counts for nobody. An agent's does, also when nobody ever claimed it.
  close(b, moved(b, owner), lead);
  const started = b.act(issue("Trim the oscillator"));
  b.move(started, { stage: "Doing" });
  b.move(started, { stage: "Review" }, lead);
  expect(refusal(() => close(b, started, lead)).why).toContain(did);
  close(b, started, mate);
  // An edit of work that is in Review already moves nothing.
  const same = moved(b, owner);
  b.move(same, { title: "Trim the filter" }, lead);
  close(b, same, lead);
  expect(b.item(same).stage).toBe("Done");
  // It is the same where the owner checks (B155).
  for (const set of [undefined, "checkpoints"] as const) {
    const b = bench();
    b.state.coordinator = true;
    if (set) b.act(level(set));
    const id = moved(b, lead);
    expect(refusal(() => close(b, id, lead)).why).toContain(did);
    close(b, id, other);
    expect(b.item(id).stage).toBe("Done");
  }
});

test("only the owner's move to To do ends a round, or that the work is Done", () => {
  const did = /^Work can't be closed by the agent that did it\./;
  const why = (b: Bench, id: string, request: string) =>
    refusal(() => close(b, id, lead, { request })).why;
  // What an agent did isn't gone because it moves the work back itself, or has another do so.
  for (const by of [lead, mate, other, worker]) {
    const b = delegated();
    const id = b.act(issue("Trim the oscillator"));
    b.deliver(id, lead);
    b.move(id, { stage: "To do" }, by);
    // The owner's later edits of it move nothing.
    b.move(id, { title: "Trim the filter" });
    expect(why(b, id, b.deliver(id, worker)), by.client).toMatch(did);
    // The owner's move does it, also from where an agent has put it since.
    b.move(id, { stage: "Doing" }, by);
    b.move(id, { stage: "To do" });
    close(b, id, lead, { request: b.deliver(id, worker) });
    expect(b.item(id).stage, by.client).toBe("Done");
    // Closed by another agent it was checked, and what comes after is new.
    b.move(id, { stage: "Doing" }, worker);
    close(b, id, mate, { request: b.deliver(id, lead) });
    b.move(id, { stage: "Doing" }, worker);
    close(b, id, lead, { request: b.deliver(id, worker) });
    expect(b.item(id).stage, by.client).toBe("Done");
  }
  // While it is To do nobody says they did something on it, so nothing then can count.
  const b = delegated();
  const id = b.act(issue("Trim the oscillator"));
  claim(b, id, lead);
  b.act({ type: "release", id }, lead);
  b.move(id, { stage: "To do" });
  for (const action of [
    { type: "progress", id, note: "Half way" },
    { type: "handoff", id, note: "Yours", worker: { kind: "Agent", name: "Builder" } },
    { type: "review", id, note: "Ready" },
  ])
    expect(refusal(() => b.act(action as WorkInput, lead)).reason, action.type).toBe("expired");
});

test("moved to a part where the owner checks, work stays whose it was in a project with a Delegated part", () => {
  const did = /^Work can't be closed by the agent that did it\./;
  const third: As = { client: "h/worker", agent: "Second" };
  type Make = (b: Bench, id: string) => void;
  const twice: Make = (b, id) => {
    b.deliver(id, lead);
    b.deliver(id, worker);
  };
  const cases: [string, As, RegExp, Make][] = [
    ["another delivered on top", lead, did, twice],
    ["the same session on another grant", third, did, (b, id) => b.deliver(id, worker)],
    [
      "moved to Review by hand",
      lead,
      did,
      (b, id) => {
        b.move(id, { stage: "Doing" });
        b.move(id, { stage: "Review" }, lead);
      },
    ],
    [
      "an agent handed it to the owner",
      lead,
      /^Coordinator left this to the owner/,
      (b, id) => hand(b, id, b.deliver(id, worker), lead),
    ],
    [
      "a concern they haven't answered",
      lead,
      /^Builder reported a security-sensitive change here/,
      (b, id) => {
        claim(b, id);
        const more = { concerns: ["security"], release: true };
        b.act({ type: "review", id, note: "Ready", ...more } as WorkInput, worker);
        b.deliver(id, worker);
      },
    ],
    [
      "it names a person",
      lead,
      /^This names Alex to review it/,
      (b, id) => {
        b.move(id, { reviewer: { kind: "Human", name: "Alex" } });
        b.deliver(id, worker);
      },
    ],
  ];
  const offers: string[] = [agentWords.small, agentWords.delegated];
  const tries = (b: Bench, id: string, as: As) => {
    const open = check(b, id);
    const request = open?.kind === "review" ? { request: open.id } : {};
    return () => close(b, id, as, request);
  };
  for (const [name, as, why, make] of cases) {
    const b = delegated();
    const area = b.act(epic("Panel"));
    b.act(level("checkpoints", area));
    const id = b.act(issue("Trim the oscillator"));
    make(b, id);
    const reads = () => {
      const reader = { agent: as.agent ?? "", client: as.client, full: true, now: now.getTime() };
      return agentSays(b.state.p, b.item(id), workspace(b.state.p).items, goesBy(), reader) ?? "";
    };
    expect(refusal(tries(b, id, as)).why, name).toMatch(why);
    // Moved first, or moved and closed in one write, and it is told so before it tries.
    const done = { parent: area, stage: "Done" };
    expect(refusal(() => b.move(id, done, as)).reason, name).toBe("forbidden");
    b.move(id, { parent: area }, as);
    expect(refusal(tries(b, id, as)).why, name).toMatch(why);
    expect(offers, name).not.toContain(reads());
    expect(reads(), name).not.toMatch(
      /^The owner reviews finished work here now\. Close this only/,
    );
    expect(JSON.stringify(row(b, id, as) ?? {}), name).not.toMatch(/Close this only|Close it with/);
    // In a project with no such part it is the same (B155).
    if (name === "an agent handed it to the owner") continue;
    const plain = bench();
    plain.state.coordinator = true;
    plain.act(level("checkpoints"));
    const same = plain.act(issue("Trim the oscillator"));
    make(plain, same);
    expect(refusal(tries(plain, same, as)).why, name).toMatch(why);
  }
  // One area left to agents is enough, also for work that never was in it.
  const mixed = bench();
  mixed.act(level("delegated", mixed.act(epic("Panel"))));
  const outside = mixed.act(issue("Trim the oscillator"));
  twice(mixed, outside);
  expect(refusal(tries(mixed, outside, lead)).why).toMatch(did);
  // An epic goes by the last to work on it, as before, in Delegated too.
  const big = delegated();
  const whole = big.act(epic("Panel"));
  twice(big, whole);
  expect(refusal(tries(big, whole, worker)).why).toMatch(did);
  close(big, whole, lead);
  expect(big.item(whole).stage).toBe("Done");
  // A row of work that waited for a coordinator says there too what became the owner's.
  const waits = delegated();
  const panel = waits.act(epic("Panel"));
  waits.act(level("checkpoints", panel));
  const one = waits.act(issue("Trim the oscillator"));
  const open = waits.deliver(one, worker);
  waits.move(one, { parent: panel }, lead);
  expect(row(waits, one, other)?.review).toMatchObject({ says: saysTo("small", open) });
  waits.move(one, { reviewer: { kind: "Human", name: "Alex" } });
  expect(row(waits, one, other)?.review).toMatchObject({ says: saysTo("handOver", open) });
  // Nor do two sessions of one connection become two agents there, as they are in Delegated.
  const b = delegated();
  const area = b.act(epic("Panel"));
  b.act(level("checkpoints", area));
  const id = b.act(issue("Trim the oscillator", { parent: area }));
  b.deliver(id, lead);
  expect(refusal(tries(b, id, mate)).why).toMatch(did);
  // Whoever had no part in it may still close it, and one that had is nobody to review it first.
  close(b, id, other);
  const named = b.act(
    issue("Tune the filter", { parent: area, reviewer: { kind: "Agent", name: "Third" } }),
  );
  b.deliver(named, other);
  b.deliver(named, worker);
  expect(waitsOn(b, named)).toBe("owner");
});

test("a Review that names another grant of the session that did the work says how to go on", () => {
  const b = delegated();
  const boss: As = { client: "f/lead", agent: "Boss" };
  const id = b.act(issue("Trim the oscillator", { reviewer: { kind: "Agent", name: "Boss" } }));
  const request = b.deliver(id, lead);
  expect(waitsOn(b, id)).toBe("Boss");
  const settle = { id, request, note: "Hums" };
  for (const action of [
    { type: "answer", outcome: "approved", ...settle },
    { type: "return", ...settle },
    { type: "close", ...settle },
  ])
    expect(
      refusal(() => b.act(action as WorkInput, boss)),
      action.type,
    ).toEqual({ reason: "forbidden", why: itsOwnWords });
  const reader = { agent: "Boss", client: boss.client, full: true, now: now.getTime() };
  const { items } = workspace(b.state.p);
  expect(agentSays(b.state.p, b.item(id), items, goesBy(), reader)).toBe(itsOwnWords);
  expect(itsOwnWords.length).toBeLessThan(200);
  // Anybody else hears no more than before, and the way out it names is one.
  expect(refusal(() => close(b, id, other, { request }))).toEqual({ reason: "forbidden" });
  aside(b, () => {
    close(b, id, owner);
    expect(b.item(id).stage).toBe("Done");
  });
  // Nor does the row come to it when another has sent the work since.
  expect(row(b, id, boss)).toBeUndefined();
  b.deliver(id, worker);
  expect(waitsOn(b, id)).toBe("Boss");
  expect(row(b, id, boss)).toBeUndefined();
  b.move(id, { reviewer: null }, boss);
  const again = b.deliver(id, lead);
  expect(waitsOn(b, id)).toBe("coordinator");
  close(b, id, other, { request: again });
});

test("an agent that had a hand in it is nobody to review it first", () => {
  const b = delegated();
  const id = b.act(issue("Trim the oscillator", { reviewer: { kind: "Agent", name: "Third" } }));
  const inspect = () => {
    const reader = { agent: "Coordinator", client: lead.client, full: true, now: now.getTime() };
    return agentSays(b.state.p, b.item(id), workspace(b.state.p).items, goesBy(), reader);
  };
  b.move(id, { stage: "Doing" });
  expect(inspect()).toMatch(/^This names Third to review it first/);
  claim(b, id, other);
  b.act({ type: "progress", id, note: "Half way" }, other);
  b.act({ type: "release", id }, other);
  expect(inspect()).toBe(agentWords.delegated);
  const request = b.deliver(id, worker);
  expect(waitsOn(b, id)).toBe("coordinator");
  close(b, id, lead, { request });
});

test("one session is one agent, also once the owner gives it full access", () => {
  const b = delegated();
  const id = b.act(issue("Trim the oscillator"));
  const request = b.deliver(id, worker);
  // The same session comes back with a grant of its own for the whole of Hub.
  for (const agent of ["Builder", "Coordinator"]) {
    const as: As = { client: "f/worker", agent };
    expect(refusal(() => close(b, id, as, { request })).why, agent).toMatch(
      /^Work can't be closed by the agent that did it\. If a helper of yours did it/,
    );
    expect(row(b, id, as)?.review, agent).toMatchObject({ own: true });
    aside(b, () => {
      close(b, id, as, { request, doneBy: "Tester" });
      expect(b.state.p.history.at(-1)?.work, agent).toMatchObject({ doneBy: "Tester" });
    });
  }
  // Nor does it answer a Review it asked for itself, under the other grant's name.
  const as: As = { client: "f/mate", agent: "Second" };
  const ask = { type: "ask", id, kind: "review", for: "Second" } as WorkInput;
  aside(b, () => {
    const asked = b.act(ask, mate);
    expect(refusal(() => hand(b, id, asked, as)).reason).toBe("forbidden");
    hand(b, id, asked, { client: "f/second", agent: "Second" });
  });
  // At the other levels it goes by grant, by name and by session (B155).
  b.act(level("checkpoints"));
  const again = { client: "f/worker", agent: "Coordinator" };
  expect(refusal(() => close(b, id, again, { request })).reason).toBe("forbidden");
  close(b, id, other, { request });
});

/* What is with the owner */

test("what is with the owner stays with them until they answer, whatever is sent since", () => {
  const b = delegated();
  const work = () => b.act(issue("Trim the oscillator"));
  const send = (id: string, more: object = {}) =>
    b.act({ type: "review", id, note: "Ready", release: true, ...more } as WorkInput, worker);
  // Handed over by a coordinator, and then the worker sends it again: at once, or after a claim.
  const handed = () => {
    const id = work();
    hand(b, id, b.deliver(id, worker), lead);
    return id;
  };
  const claimed = () => {
    const id = handed();
    claim(b, id);
    expect(check(b, id)).toBeUndefined();
    return id;
  };
  // Sent back by an agent, which is no answer of the owner's.
  const returned = () => {
    const id = handed();
    back(b, id, mate);
    claim(b, id);
    return id;
  };
  const problem = () => {
    const id = work();
    claim(b, id);
    b.act({ type: "review", id, note: "Ready", concerns: ["failed-tests"] } as WorkInput, worker);
    return id;
  };
  const alone = () => {
    b.state.coordinator = false;
    const id = work();
    b.deliver(id, worker);
    claim(b, id);
    b.state.coordinator = true;
    return id;
  };
  for (const [name, make] of Object.entries({ claimed, returned, problem, alone })) {
    const id = make();
    send(id);
    expect(waitsOn(b, id), name).toBe("owner");
    expect(waiting(b.item(id)), name).toBe(true);
    // And again, for as long as they haven't answered.
    b.deliver(id, worker);
    expect(waitsOn(b, id), name).toBe("owner");
    // Once they have, the next one is a coordinator's again.
    back(b, id, owner, { request: check(b, id)?.id });
    b.deliver(id, worker);
    expect(waitsOn(b, id), name).toBe("coordinator");
  }
  // So it is when they move it themselves, or pass a look at work an agent closed.
  const moved = claimed();
  b.act({ type: "release", id: moved }, worker);
  b.move(moved, { stage: "To do" });
  b.deliver(moved, worker);
  expect(waitsOn(b, moved)).toBe("coordinator");
  const looked = alone();
  send(looked);
  b.state.pick = true;
  close(b, looked, lead);
  b.state.pick = false;
  b.act({ type: "close", id: looked, request: spotOn(b.state.p, looked)?.id } as WorkInput);
  b.move(looked, { stage: "Doing" }, worker);
  b.deliver(looked, worker);
  expect(waitsOn(b, looked)).toBe("coordinator");
  // A look they still owe such work isn't that either. It has a rule of its own: the next close
  // of the work is picked for certain.
  const unseen = work();
  b.deliver(unseen, worker);
  b.state.pick = true;
  close(b, unseen, lead, { request: check(b, unseen)?.id });
  b.state.pick = false;
  b.move(unseen, { stage: "Doing" }, worker);
  b.deliver(unseen, worker);
  expect(waitsOn(b, unseen)).toBe("coordinator");
  close(b, unseen, lead, { request: check(b, unseen)?.id });
  expect(spotOn(b.state.p, unseen)).toBeDefined();
  // An agent the work names still comes before the owner.
  const named = handed();
  b.move(named, { reviewer: { kind: "Agent", name: "Third" } });
  claim(b, named);
  send(named);
  expect(waitsOn(b, named)).toBe("Third");
});

test("what an agent left to the owner no agent closes, and it says who did", () => {
  const b = delegated();
  const says = (id: string, as = mate) => {
    const reader = { agent: as.agent ?? "", client: as.client, full: true, now: now.getTime() };
    return agentSays(b.state.p, b.item(id), workspace(b.state.p).items, goesBy(), reader);
  };
  const kept = (id: string, why: string) => {
    for (const as of [mate, other, bare]) {
      expect(row(b, id, as), as.client).toBeUndefined();
      expect(says(id, as), as.client).toBe(agentWords.withOwner);
      for (const write of [
        () => close(b, id, as),
        () => b.move(id, { stage: "Done" }, as),
        () => close(b, id, as, { doneBy: "Builder" }),
      ]) {
        const { reason, why: said } = refusal(write);
        if (reason === "forbidden") expect(said).toBe(`${why} It is already in review for them.`);
        // `doneBy` has no place on work another session did, whoever closes it.
        else expect({ reason, why: said }).toEqual({ reason: "invalid", why: helperWords.known });
      }
    }
    // It may still go back to be corrected.
    aside(b, () => {
      back(b, id, mate);
      expect(b.item(id).stage).toBe("Doing");
    });
  };
  const id = b.act(issue("Trim the oscillator"));
  hand(b, id, b.deliver(id, worker), lead);
  const left =
    "Coordinator left this to the owner, and they haven't answered yet, so no agent closes it.";
  kept(id, left);
  // Nor after the worker has sent it again.
  b.deliver(id, worker);
  kept(id, left);
  // And while it is back in work it says that only they close it.
  claim(b, id);
  b.act({ type: "release", id }, worker);
  expect(says(id)).toBe(agentWords.owners);

  // The owner took it over themselves.
  const over = b.act(issue("Tune the filter"));
  hand(b, over, b.deliver(over, worker), owner);
  kept(over, "The owner has taken this over to review, so no agent closes it.");
  // It names a person to check it, from the start or since it was sent.
  const person = { reviewer: { kind: "Human", name: "Alex" } };
  const named = b.act(issue("Cut the case", person));
  b.deliver(named, worker);
  kept(named, "This names Alex to review it, so no agent closes it.");
  const since = b.act(issue("Paint the case"));
  const request = b.deliver(since, worker);
  b.move(since, person);
  expect(row(b, since, lead)?.review).toMatchObject({ says: saysTo("handOver", request) });
  expect(refusal(() => close(b, since, lead, { request })).why).toBe(
    "This names Alex to review it, so no agent closes it. If it's right, hand it to them with answer and approved. If it isn't, return it.",
  );
  // An earlier review reported a problem the owner hasn't answered.
  const problem = b.act(issue("Fit the jack"));
  claim(b, problem);
  const first = { type: "review", id: problem, note: "Ready", concerns: ["failed-tests"] };
  b.act(first as WorkInput, worker);
  b.act({ type: "review", id: problem, note: "Ready", release: true } as WorkInput, worker);
  kept(
    problem,
    "Builder reported failed tests here, and the owner hasn't answered yet, so no agent closes it.",
  );

  // Where the owner has it only because nobody was connected, another agent may be first.
  b.state.coordinator = false;
  const alone = b.act(issue("Label the pots"));
  b.deliver(alone, worker);
  expect(row(b, alone, lead)?.review).toMatchObject({ says: waitsSays.first });
  b.state.coordinator = true;
  b.deliver(alone, worker);
  expect(waitsOn(b, alone)).toBe("owner");
  close(b, alone, lead);
  expect(b.item(alone).stage).toBe("Done");
  // And once the owner has answered, everything is as before.
  b.deliver(id, worker);
  back(b, id, owner, { request: check(b, id)?.id });
  close(b, id, lead, { request: b.deliver(id, worker) });
  // Checking more themselves takes nothing back from them (B155).
  b.act(level("checkpoints"));
  expect(refusal(() => close(b, over, lead)).why).toBe(
    "The owner has taken this over to review, so no agent closes it. It is already in review for them.",
  );
  expect([b.item(id).stage, b.item(over).stage]).toEqual(["Done", "Review"]);
});

/* Settling it */

test("a coordinator closes, returns or hands over what waits, and the next one hears who was first", () => {
  const b = delegated();
  const sent = () => {
    const id = b.act(issue("Trim the oscillator"));
    return { id, request: b.deliver(id, worker) };
  };
  const nothing = ", so there is nothing left to review.";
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
    `A review that waits for a coordinator is open on this. Close it with close, passing that review's ID as request: ${one.request}.`,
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
  // Handed over by one that could no longer tell, it is in nobody's queue.
  expect(row(b, three.id, mate)).toBeUndefined();
  expect(
    agentSays(b.state.p, b.item(three.id), workspace(b.state.p).items, goesBy(), {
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
  // Without the request it is someone else's live claim, as everywhere, but it is told what
  // to do about that.
  expect(refusal(() => close(b, one.id, lead))).toEqual({
    reason: "claimed",
    why: `Builder still has a claim on this. A review that waits for a coordinator is open on this. Close it with close, passing that review's ID as request: ${one.request}.`,
  });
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
  // Without the request it is someone else's live claim. The old one is about an older delivery.
  expect(refusal(() => close(b, id, owner)).reason).toBe("claimed");
  expect(refusal(() => close(b, id, owner, { request: old })).reason).toBe("invalid");
  // Follow-ups and bugs closed with the work come only with a check of the owner's own.
  const extra = { id: crypto.randomUUID(), title: "Tune it by ear" };
  for (const more of [{ followUps: [extra] }, { closes: [extra.id] }])
    expect(refusal(() => close(b, id, owner, { request, ...more })).reason).toBe("invalid");
  // A second Review that waits goes with it. The owner may answer either, by the same rule (B89).
  const second = b.act({ type: "ask", id, kind: "review", for: "Third" } as WorkInput, lead);
  const more = { request: second, followUps: [extra] };
  expect(refusal(() => close(b, id, owner, more)).reason).toBe("invalid");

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
      why: "The owner has already closed this, so there is nothing left to review.",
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
  expect(row(b, id, lead)?.review).toMatchObject({ request, says: saysTo("close", request) });

  // A second look by an agent someone asks for comes first, and the rest of them wait.
  const asked = b.act({ type: "ask", id, kind: "review", for: "Third" } as WorkInput, lead);
  expect(b.item(id).check).toEqual({ kind: "review", for: ["Third"] });
  expect(reviewText(b.item(id))).toBe("In review by Third");
  expect(row(b, id, lead)).toBeUndefined();
  expect(refusal(() => close(b, id, lead, { request })).why).toBe(
    "A review by Third is still open.",
  );
  // The one it names may settle both, one after the other, and is told in which order.
  for (const one of [asked, request])
    expect(refusal(() => close(b, id, other, { request: one })).why).toBe(
      `Two reviews of this are open, and one close settles one of them. Settle ${asked} first with answer and approved, then close this with request: ${request}.`,
    );
  hand(b, id, asked, other);
  expect(b.item(id).check).toEqual({ kind: "review", for: [] });
  aside(b, () => {
    close(b, id, other, { request });
    expect(b.item(id).stage).toBe("Done");
  });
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
    why: `${did} If a helper of yours did it, review it, then close it with the helper's name in doneBy. If you did it yourself, leave it to another agent, or hand it to the owner with answer and approved, for request ${request}.`,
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
    "Closed by Coordinator, not reviewed by you. Coordinator says \u201cBuilder\u201d did the work",
  );
  expect(uncheckedWords("Coordinator")).toBe("Closed by Coordinator, not reviewed by you");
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
    // Any word in it, whatever stands round it.
    "Hub's checker",
    "the-hub",
    "PROJECT HUB (auto)",
    "a coordinator",
    "Coordinator 2",
    "myself, really",
    "checked by me",
    "\u201cowner\u201d",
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
  // A word that only begins like one of them is an ordinary name.
  for (const name of ["Hubert", "Youssef", "Meera", "Ownership checks"]) {
    aside(b, () => {
      close(b, id, lead, { request, doneBy: name });
      expect(b.item(id).stage, name).toBe("Done");
    });
  }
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
  b.move(filed, { stage: "Review" });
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
  expect(says(marked).why).toBe("The owner wants to review this item themselves.");
  expect(says(last).why).toMatch(
    /^This may be the last piece of PS-R1, so the owner reviews it\. /,
  );
  expect(says(sent({}, { concerns: ["security"] })).why).toMatch(/reported a security-sensitive/);
  const held = sent();
  b.act({ type: "hold", id: held.id, reason: "Not yet" });
  expect(says(held).reason).toBe("held");
  const named = sent();
  b.act({ type: "ask", id: named.id, kind: "review", for: "Third" } as WorkInput, mate);
  expect(says(named).why).toBe("A review by Third is still open.");
  // What only the owner closes by now is handed to them, by whoever has it. The row says so.
  for (const { id, request } of [marked, last]) {
    expect(row(b, id, mate)?.review).toMatchObject({
      request,
      says: saysTo("handOver", request),
    });
    expect(row(b, id, lead)?.review).toMatchObject({
      own: true,
      says: saysTo("ownHandOver", request),
    });
    expect(refusal(() => close(b, id, mate, { request })).why).toMatch(
      /The owner wants to review this item themselves\.|hand it to them with answer and approved/,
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
    says: saysTo("own", request),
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
    "Coordinator did this and left the review to you. No other agent has looked at it.",
  );
  expect(refusal(() => close(b, id, mate, { request })).why).toBe(
    "Coordinator has already handed this to the owner, so there is nothing left to review.",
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
  expect(row(b, one.id, lead)?.review).toMatchObject({ says: saysTo("small", one.request) });
  for (const as of [lead, mate])
    expect(row(b, mine.id, as)?.review).toMatchObject({
      own: true,
      says: saysTo("ownElsewhere", mine.request),
    });
  expect(refusal(() => close(b, mine.id, mate, { request: mine.request })).why).toBe(
    `Work can't be closed by the agent that did it. Leave it to another agent, or hand it to the owner with answer and approved, for request ${mine.request}.`,
  );
  close(b, one.id, lead, { request: one.request });
  // Hands-on: nobody closes it, and anybody can still pass it on or send it back.
  b.act(level("hands-on"));
  expect(row(b, two.id, lead)?.review).toMatchObject({ says: saysTo("handOver", two.request) });
  expect(row(b, mine.id, lead)?.review).toMatchObject({
    says: saysTo("ownHandOver", mine.request),
  });
  expect(refusal(() => close(b, two.id, lead, { request: two.request })).why).toBe(
    "The owner reviews everything here themselves, so no agent closes it. If it's right, hand it to them with answer and approved. If it isn't, return it.",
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
  const review = { request, by: "Builder (agent, worker)", says: saysTo("close", request) };
  for (const as of [lead, mate, bare, other]) expect(row(b, id, as)?.review).toEqual(review);
  // A grant for one project can't settle anything, so it hears nothing of it.
  expect(row(b, id, other, false)).toBeUndefined();
  // The one that sent it finds it too, if it has full access, as its own.
  expect(row(b, id, worker)?.review).toEqual({
    ...review,
    own: true,
    says: saysTo("own", request),
  });
  // `inspect` says the same as the row, whatever it says.
  const { p } = b.state;
  for (const as of [lead, worker, other]) {
    const reader = { agent: as.agent ?? "", client: as.client, full: true, now: now.getTime() };
    const says = agentSays(p, b.item(id), workspace(p).items, goesBy(), reader);
    expect(row(b, id, as)?.review).toMatchObject({ says });
    expect(waitsFor(p, b.item(id), workspace(p).items, goesBy(), reader)?.says).toBe(says);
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
  expect(shown.filter((id) => theirs.includes(id))).toEqual(theirs.slice(0, 2));
  for (const id of [waits, ...mine]) expect(shown).toContain(id);
  // With more of it than fits, what was sent to this agent stays, and of what it is only here to
  // check the newest goes first: the owner's, then anybody's, and last what names this agent.
  const names = { reviewer: { kind: "Agent", name: "Coordinator" } };
  const asked = b.act(issue("Fit the jack", names));
  b.deliver(asked, worker);
  const late = b.act(issue("Tune it again"));
  b.deliver(late, worker);
  const dispatched = () => {
    const id = b.act(issue("Print the label"));
    b.act(dispatchAction(b.item(id), "Coordinator"));
    return id;
  };
  mine.push(dispatched());
  expect(rows()).toEqual(expect.arrayContaining([waits, asked, ...mine]));
  expect(rows()).not.toContain(late);
  mine.push(dispatched());
  expect(rows()).toEqual(expect.arrayContaining([asked, ...mine]));
  expect(rows()).not.toContain(waits);
  mine.push(dispatched());
  expect(rows()).toEqual(mine);
});

test("finished work that was put away before is still in every coordinator's queue", () => {
  const b = delegated();
  const id = b.act(issue("Trim the oscillator"));
  b.act({ type: "dismiss", id }, other);
  expect(rowsOf(b, id)).toEqual([false, false]);
  claim(b, id);
  const request = b.act({ type: "review", id, note: "Ready", release: true } as WorkInput, worker);
  expect(b.item(id).suggestion).toBe("dismissed");
  expect(waitsOn(b, id)).toBe("coordinator");
  expect(row(b, id, lead)?.review).toMatchObject({
    says: `Review this without claiming it. Close it with a note that says what you checked and how, return it with what to correct, or hand it to the owner with answer and approved when you can't tell. Pass request: ${request}.`,
  });
  expect(rowsOf(b, id)).toEqual([true, true]);
  close(b, id, lead, { request });
  expect(b.item(id).stage).toBe("Done");
  // Put away before anybody finished it, it is in no queue, also when it was sent to an agent.
  const sent = b.act(issue("Tune it", { assignee: { kind: "Agent", name: "Coordinator" } }));
  expect(row(b, sent, lead)).toBeDefined();
  b.act({ type: "dismiss", id: sent });
  expect(rowsOf(b, sent)).toEqual([false, false]);
});

test("what is with the owner isn't put away by an agent, and what nobody started is", () => {
  const b = delegated();
  const away = (id: string, as: As = other) => b.act({ type: "dismiss", id }, as);
  const start = (id: string, as?: As) => b.move(id, { stage: "To do" }, as);
  const said = "This is with the owner, who hasn't answered yet, so only they drop it.";
  const refuse = (id: string) =>
    expect(refusal(() => away(id))).toEqual({ reason: "forbidden", why: said });

  // Handed to them, then moved back to where work can be put away.
  const handed = b.act(issue("Trim the oscillator"));
  hand(b, handed, b.deliver(handed, worker), other);
  start(handed, other);
  refuse(handed);
  // A concern they haven't answered, though it was sent again without one.
  const hum = b.act(issue("Tune the filter"));
  claim(b, hum);
  b.act({ type: "review", id: hum, note: "Ready", concerns: ["security"] } as WorkInput, worker);
  b.act({ type: "review", id: hum, note: "Ready", release: true } as WorkInput, worker);
  start(hum, worker);
  refuse(hum);
  // Sent to a person it names.
  const person = b.act(issue("Fit the jack", { reviewer: { kind: "Human", name: "Alex" } }));
  b.deliver(person, worker);
  start(person, worker);
  refuse(person);

  // Their own move answers it, and they put away what they like.
  for (const id of [person, hum]) {
    b.move(id, { stage: "Doing" });
    start(id);
    away(id);
    expect(b.item(id).suggestion).toBe("dismissed");
  }
  b.act({ type: "dismiss", id: handed });
  expect(b.item(handed).suggestion).toBe("dismissed");
  // Nobody started this, so nobody waits for an answer, whoever it names.
  const fresh = b.act(issue("Print the label", { reviewer: { kind: "Human", name: "Alex" } }));
  away(fresh);
  expect(b.item(fresh).suggestion).toBe("dismissed");
});

/* What the owner sees of it */

test("the owner is told of finished work nobody came for, and why (B63)", () => {
  const b = delegated();
  const why = (...of: Parameters<typeof left> extends [Bench, ...infer R] ? R : never) =>
    left(b, ...of).map((row) => row.why);
  expect(why(true, 9)).toEqual([]);
  const send = () => {
    const id = b.act(issue("Trim the oscillator"));
    b.deliver(id, worker);
    return id;
  };
  const first = send();
  // Within a day nothing is said of it while someone could still come.
  expect([why(true), why(true, 1)]).toEqual([[], []]);
  expect(why(true, 1.01)).toEqual(["late"]);
  expect(why(false)).toEqual(["nobody"]);
  // While Hub doesn't know who is connected it doesn't say so.
  expect([why("unknown"), why("unknown", 2)]).toEqual([[], ["late"]]);
  const second = send();
  expect(why(true, 2)).toEqual(["late", "late"]);
  // What became theirs is, whoever is connected.
  b.act({ type: "ownerCheck", id: second, on: true });
  expect(left(b).map((row) => [row.item.id, row.why])).toEqual([[second, "yours"]]);
  expect(why(true, 2)).toEqual(["late", "yours"]);
  b.act({ type: "ownerCheck", id: first, on: true });
  expect(why(true)).toEqual(["yours", "yours"]);
  // Settled, it is gone from there.
  for (const id of [first, second]) b.act({ type: "close", id });
  expect(why(false, 9)).toEqual([]);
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
      says: saysTo("own", request),
    });
    const queued = async (send: typeof one) => {
      const { items } = await send("queue", {});
      return (items as { id: string; review?: object }[]).find((r) => r.id === id)?.review;
    };
    expect(await queued(one)).toMatchObject({
      request,
      own: true,
      says: saysTo("own", request),
    });
    expect(await queued(two)).toMatchObject({ request, says: saysTo("close", request) });
    expect(await two("inspect", { ...write, id })).toMatchObject({
      level: "delegated",
      levelSays: saysTo("close", request),
    });
    const work = (send: typeof one, action: object) =>
      send("desktop", {
        method: "work",
        input: { ...rev(), requestId: crypto.randomUUID(), action },
      });
    const closing = { type: "close", id, request, note: tried };
    // A key where Hub takes an ID says so, whichever of the two it is and whether it exists.
    const key = itemKeys(c.get()).get(id) as string;
    for (const [wrong, field] of [
      [{ ...closing, id: key }, "id"],
      [{ ...closing, request: ` ${key} ` }, "request"],
      [{ ...closing, id: "zz-9999" }, "id"],
      [{ type: "return", id: key, request, note: "It hums" }, "id"],
    ] as [Record<string, string>, string][])
      expect(await work(two, wrong)).toMatchObject({
        ok: false,
        reason: "invalid",
        why: `${field} takes an ID here, not a key such as ${wrong[field]?.trim()}. queue, list and inspect give both.`,
      });
    expect(await work(two, { ...closing, id: "nothing like it" })).toMatchObject({
      why: "action.id has to be a UUID. schema gives all that this method takes.",
    });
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
    expect(text).toMatch(/not reviewed by the owner, says "Builder \\"2\\"" did the work/);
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

test("a release with a note says what an agent did, like any other note (B63, B105)", () => {
  for (const [at, note] of [
    ["delegated", "Tuned the low strings"],
    ["delegated", undefined],
    ["checkpoints", "Tuned the low strings"],
    ["checkpoints", undefined],
  ] as const) {
    const b = bench();
    b.act(level(at));
    b.state.coordinator = true;
    const id = b.act(issue("Tune it"));
    b.act({ type: "claim", id, worker: { kind: "Agent", name: "Coordinator" } }, lead);
    b.act({ type: "release", id, ...(note ? { note } : {}) }, lead);
    b.deliver(id, worker);
    const who = { client: lead.client, agent: "Coordinator", level: at };
    const own = ownWork(b.state.p, b.item(id), { ...who, closer: undefined, kept: false });
    expect([at, note, own]).toEqual([at, note, !!note]);
  }
});
