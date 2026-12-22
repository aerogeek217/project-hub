import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";
import { expect, test, vi } from "vitest";
import { agentName, Sessions, workFailure } from "../apps/desktop/agents";
import { release, toolsLevel } from "../packages/contracts/clients";
import { type ReviewLevel, type WorkInput, workCommand } from "../packages/contracts/work";
import { dispatch } from "../packages/core/clients";
import { dispatchAction, queueLimit } from "../packages/core/control";
import { waitsSays } from "../packages/core/coordinators";
import { agentGuide } from "../packages/core/guide";
import { Conflict } from "../packages/core/index";
import { itemLine } from "../packages/core/levelPage";
import { agentWords, stepWords } from "../packages/core/levels";
import { concernsOf } from "../packages/core/requests";
import { issueStandard } from "../packages/core/standard";
import { workspace } from "../packages/core/work";
import { callOwner } from "../packages/platform/channel";
import { asBuilder, asCoordinator, bench, catalog, issue, refusal } from "./fixtures/requirements";

/* What agents get of the owner's review settings, on synthetic projects in memory only (B63). */
type Catalog = Awaited<ReturnType<typeof catalog>>;
type Reply = Record<string, unknown> & {
  ok: boolean;
  why?: string;
  level?: ReviewLevel;
  levelSays?: string;
  items?: (Record<string, unknown> & { id: string; level?: ReviewLevel })[];
};
type Reader = Parameters<typeof dispatch>[1];
const level = (level: ReviewLevel | null, capability?: string) =>
  ({ type: "level", level, ...(capability ? { capability } : {}) }) as WorkInput;
const epic = (title: string) => ({ type: "create", fields: { kind: "Epic", title } }) as WorkInput;
const tried = "Played it for an hour; tests pass";
const working = (who: string) =>
  `${who} is working on this now, so you can't close it before they let go of it.`;
/** Every project without a level of its own follows this from now on. */
function byDefault(c: Catalog, review: { level: ReviewLevel } | undefined) {
  const { review: _was, ...prefs } = c.store.preferences();
  c.store.configure({ ...prefs, ...(review ? { review } : {}) }, undefined);
}
/** The tools as each kind of agent uses them on one project. */
function readers(c: Catalog) {
  const send = (reader: Omit<Reader, "projectId">, operation: string, payload: object = {}) =>
    dispatch(
      c.store,
      { projectId: c.id, ...reader },
      { schemaVersion: 1, requestId: crypto.randomUUID(), operation, payload },
    ) as Reply;
  const scoped = { client: "s/scoped", name: "Scoped", write: true };
  const builder = { client: "g/build", name: "Builder", write: true };
  const full = { client: "c/lead", name: "Coordinator", write: true, full: true };
  return {
    send,
    scoped,
    builder,
    full,
    says: (id: string, reader: Omit<Reader, "projectId"> = full) =>
      send(reader, "inspect", { id }).levelSays,
  };
}

test("queue and inspect give the level that holds, and an agent's own task has none", async () => {
  const c = await catalog();
  const { send, builder } = readers(c);
  try {
    const audio = c.act(epic("Audio"));
    const inside = c.act(issue("Trim the oscillator", { parent: audio }));
    const outside = c.act(issue("Write the manual"));
    for (const id of [inside, outside]) c.act(dispatchAction(c.item(id), "Builder"));
    c.act({ type: "claim", id: outside, worker: { kind: "Agent", name: "Builder" } }, asBuilder);
    const step = { kind: "Subtask", title: "Draw it", parent: outside } as const;
    const task = c.act({ type: "create", fields: step }, asBuilder);
    c.act(dispatchAction(c.item(task), "Builder"));
    const levels = () => {
      const rows = Object.fromEntries(
        (send(builder, "queue").items ?? []).map((row) => [row.id, row.level]),
      );
      // Both say the same of every item.
      for (const id of [inside, outside, task])
        expect(send(builder, "inspect", { id }).level).toBe(rows[id]);
      expect(Object.keys(rows)).toHaveLength(3);
      expect(rows[task]).toBeUndefined();
      expect(send(builder, "inspect", { id: task })).not.toHaveProperty("levelSays");
      return [rows[inside], rows[outside]];
    };
    expect(levels()).toEqual(["checkpoints", "checkpoints"]);
    // The default reaches agents at once, with no write to the project.
    const { revision } = c.get();
    byDefault(c, { level: "hands-on" });
    expect(levels()).toEqual(["hands-on", "hands-on"]);
    byDefault(c, { level: "delegated" });
    expect(levels()).toEqual(["delegated", "delegated"]);
    expect(c.get().revision).toBe(revision);
    c.act(level("checkpoints"));
    expect(levels()).toEqual(["checkpoints", "checkpoints"]);
    c.act(level("hands-on", audio));
    expect(levels()).toEqual(["hands-on", "checkpoints"]);
    // A grant that can only read has a queue, and can't inspect, as before.
    const reader = { ...builder, write: false };
    expect(send(reader, "queue").items?.map((r) => r.level)).toContain("hands-on");
    expect(send(reader, "inspect", { id: inside })).toMatchObject({ reason: "forbidden" });
  } finally {
    c.store.close();
  }
});

/** How a project can stand, by name, and what a full-access agent is told of others' work there. */
const places: [string, (c: Catalog) => void, string, string][] = [
  ["Hands-on", (c) => c.act(level("hands-on")), agentWords.handsOn, agentWords.handsOn],
  [
    "a Hands-on default",
    (c) => byDefault(c, { level: "hands-on" }),
    agentWords.handsOn,
    agentWords.handsOn,
  ],
  ["no level", () => {}, agentWords.small, agentWords.sendCheckpoints],
  [
    "Checkpoints beside a Delegated area",
    (c) => c.act(level("delegated", c.act(epic("Audio")))),
    agentWords.smallNote,
    agentWords.sendCheckpoints,
  ],
  ["Delegated", (c) => c.act(level("delegated")), agentWords.delegated, agentWords.sendDelegated],
];
test.each(places)(
  "what an agent is told of %s is what Hub then does",
  async (_, set, full, scoped) => {
    const c = await catalog();
    const r = readers(c);
    try {
      set(c);
      /** Work in Review, done by an agent, that a full-access agent would close. */
      const close = (id: string, note?: string) =>
        c.act({ type: "close", id, ...(note ? { note } : {}) }, asCoordinator);
      const hands = full === agentWords.handsOn;
      /** In Hands-on the owner starts the work, so nobody needs a plan for it. */
      const started = (id: string) => {
        if (hands) c.move(id, { stage: "Doing" });
        return id;
      };
      const { small, smallNote, delegated } = agentWords;
      const offers = [small, smallNote, delegated, waitsSays.first] as string[];
      const sent = (more: object = {}, extra: object = {}, by = asBuilder) => {
        const id = started(c.act(issue("Trim the oscillator", more, extra)));
        c.deliver(id, by);
        return id;
      };
      const concern = started(c.act(issue("Tune the filter")));
      const need = c.need("Stay in tune");
      c.act({ type: "claim", id: concern, worker: { kind: "Agent", name: "Builder" } }, asBuilder);
      const reported = { type: "review", id: concern, note: "Ready", release: true } as const;
      c.act({ ...reported, concerns: ["security"] }, asBuilder);
      const cases: [string, string, string][] = [
        // In Delegated a coordinator may be first with a check that waits for the owner.
        ["another agent's", sent(), full === delegated ? waitsSays.first : full],
        // The owner's, whatever the level.
        ["marked", sent({}, { ownerCheck: true }), agentWords.owners],
        ["the last piece", sent({}, { cites: [need] }), agentWords.owners],
        ["with a concern", concern, agentWords.owners],
        [
          "its own",
          sent({}, {}, asCoordinator),
          full === delegated ? agentWords.ownDelegated : hands ? full : agentWords.own,
        ],
      ];
      for (const [name, id, words] of cases) {
        expect(r.says(id), name).toBe(words);
        // A project grant is never told that it may close anything, and has no tool that does.
        const narrow = r.says(id, r.scoped) ?? "";
        expect(narrow, name).toBe(words === agentWords.owners ? words : scoped);
        expect(narrow, name).not.toMatch(/you may|then close/);
        const offered = offers.includes(words);
        const bare = offered && words !== agentWords.small;
        if (bare)
          expect(
            refusal(() => close(id)),
            name,
          ).toMatchObject({
            reason: "invalid",
            why: "Say in note what you checked and how. It may be all the owner sees.",
          });
        if (offered) {
          close(id, words === agentWords.small ? undefined : tried);
          expect(c.item(id).stage, name).toBe("Done");
          // Done, it says again what holds here, and nothing of this one.
          expect(r.says(id), name).toBe(full);
        } else
          expect(
            refusal(() => close(id, tried)),
            name,
          ).toMatchObject({ reason: "forbidden" });
      }
      // A bug a check found closes on its own review, and in Hands-on they see it in their check.
      const failed = sent();
      const bug = crypto.randomUUID();
      const request = c.get().history.at(-1)?.work;
      const asked = request && "raise" in request ? request.raise?.id : undefined;
      c.act({
        type: "return",
        id: failed,
        request: asked,
        note: "Hums",
        bug: { id: bug, title: "Hums" },
      });
      for (const reader of [r.full, r.scoped])
        expect(r.says(bug, reader)).toBe(hands ? agentWords.bugHandsOn : agentWords.bug);
      c.deliver(bug);
      expect(c.item(bug).stage).toBe("Done");
      // Done, nothing is left to say of the bug itself, only of the place.
      expect(r.says(bug)).toBe(full);
      // What nobody has started says what holds here too, or first what starting it needs.
      const idle = c.act(issue("Label the pots"));
      expect(r.says(idle)).toBe(hands ? agentWords.planNeeded : full);
      expect(r.says(idle, r.scoped)).toBe(hands ? agentWords.planNeeded : scoped);
    } finally {
      c.store.close();
    }
  },
);

test("once a review with a concern is sent back, the next one decides who closes the work", async () => {
  for (const one of ["checkpoints", "delegated"] as const) {
    const c = await catalog();
    const { says } = readers(c);
    const offer = one === "delegated" ? agentWords.delegated : agentWords.small;
    const report = (id: string, more: object = {}, as = asBuilder) => {
      c.act({ type: "claim", id, worker: { kind: "Agent", name: as.agent ?? "" } }, as);
      return c.act({ type: "review", id, note: "Ready", release: true, ...more } as WorkInput, as);
    };
    const concerns = { concerns: ["security"] };
    try {
      c.act(level(one));
      const id = c.act(issue("Trim the oscillator"));
      const request = report(id, concerns);
      expect(says(id)).toBe(agentWords.owners);
      const bug = crypto.randomUUID();
      c.act({ type: "return", id, request, note: "Hums", bug: { id: bug, title: "Hums" } });
      expect([says(id), says(bug)]).toEqual([offer, agentWords.bug]);
      // So does the item's own line on the owner's screen, which asks the same question.
      const line = (on: string) =>
        itemLine(c.get(), c.item(on), workspace(c.get()).items, undefined);
      expect(line(id)).not.toMatch(/^Only you/);
      expect(line(bug)).toBe("This closes once an agent says it's fixed.");
      // The same for the bug, whose clean review closes it at once.
      const own = report(bug, concerns);
      expect(says(bug)).toBe(agentWords.owners);
      expect(line(bug)).toMatch(/^Only you can finish this, since an agent reported/);
      c.act({ type: "return", id: bug, request: own, note: "Still hums" });
      // Where the owner is owed a look at the bug it goes to a check first, and else it closes.
      expect(says(bug)).toBe(one === "delegated" ? offer : agentWords.bug);
      report(bug);
      if (one === "delegated") c.act({ type: "close", id: bug, note: tried }, asCoordinator);
      expect(c.item(bug).stage).toBe("Done");
      // A task's concern stays whatever the work's own next review says.
      c.act({ type: "claim", id, worker: { kind: "Agent", name: "Builder" } }, asBuilder);
      const step = { kind: "Subtask", title: "Store the token", parent: id } as const;
      const task = c.act({ type: "create", fields: step }, asBuilder);
      expect(says(id)).toBe(working("Builder"));
      c.act({ type: "review", id: task, note: "Done", ...concerns } as WorkInput, asBuilder);
      expect(says(id)).toBe(agentWords.owners);
      c.act({ type: "review", id, note: "Ready", release: true }, asBuilder);
      expect(refusal(() => c.act({ type: "close", id, note: tried }, asCoordinator)).reason).toBe(
        "forbidden",
      );
      // Without one the agent that was told it may close it does.
      const other = c.act(issue("Tune the filter"));
      c.act({ type: "return", id: other, request: report(other, concerns), note: "Hums" });
      expect(says(other)).toBe(offer);
      report(other);
      c.act({ type: "close", id: other, note: tried }, asCoordinator);
      expect(c.item(other).stage).toBe("Done");
    } finally {
      c.store.close();
    }
  }
});

test.each(places)(
  "what an agent is told of held work and other reviews in %s is true",
  async (_, set, told, scoped) => {
    const c = await catalog();
    const { says, scoped: narrow } = readers(c);
    try {
      set(c);
      const close = (id: string, as = asCoordinator, more: object = {}) =>
        c.act({ type: "close", id, note: tried, ...more } as WorkInput, as);
      // On hold nobody closes it, the owner included, and no bug by its own review.
      const hands = told === agentWords.handsOn;
      const start = (id: string) => {
        if (hands) c.move(id, { stage: "Doing" });
        return id;
      };
      const work = start(c.act(issue("Trim the oscillator")));
      c.deliver(work);
      for (const start of ["Review", "Doing", "To do"]) {
        if (start !== "Review") c.move(work, { stage: start });
        c.act({ type: "hold", id: work, reason: "Not yet" });
        expect([says(work), says(work, narrow)]).toEqual([agentWords.held, agentWords.held]);
        if (start === "Review") {
          if (!hands) expect(refusal(() => close(work)).reason).toBe("held");
          expect(refusal(() => c.act({ type: "close", id: work })).reason).toBe("held");
        }
        c.act({ type: "unhold", id: work });
        const first = told === agentWords.delegated && start === "Review";
        expect([says(work), says(work, narrow)]).toEqual(
          hands && start === "To do"
            ? [agentWords.planNeeded, agentWords.planNeeded]
            : [first ? waitsSays.first : told, scoped],
        );
      }
      const failed = start(c.act(issue("Tune the filter")));
      const bug = crypto.randomUUID();
      const filed = { note: "Hums", bug: { id: bug, title: "Hums" } };
      c.act({ type: "return", id: failed, request: c.deliver(failed), ...filed });
      c.act({ type: "claim", id: bug, worker: { kind: "Agent", name: "Builder" } }, asBuilder);
      c.act({ type: "hold", id: bug, reason: "Not yet" });
      expect(says(bug)).toBe(agentWords.held);
      const review = { type: "review", id: bug, note: "Ready", release: true } as const;
      expect(refusal(() => c.act(review, asBuilder)).reason).toBe("held");

      // Another agent's review is named, and one's own is none to wait for.
      const third = { client: "d/third", agent: "Third" };
      const asked = c.act(
        issue("Write the manual", { reviewer: { kind: "Agent", name: "Third" } }),
      );
      const first = c.deliver(start(asked));
      const waits = !hands;
      const alone =
        "This waits for a review by Third, so you can't close it before that is settled.";
      expect(says(asked)).toBe(waits ? alone : told);
      expect(says(asked, narrow)).toBe(scoped);
      expect(refusal(() => close(asked)).reason).toBe("forbidden");
      const reviewer = { client: "d/third", name: "Third", write: true, full: true };
      expect(says(asked, reviewer)).toBe(told);
      // With a second one open, neither closes it by settling its own.
      const second = c.act(
        {
          type: "ask",
          id: asked,
          kind: "review",
          for: "Auditor",
        } as WorkInput,
        asCoordinator,
      );
      const both =
        "This waits for reviews by Third and Auditor, so you can't close it before those are settled.";
      expect(says(asked)).toBe(waits ? both : told);
      expect(says(asked, reviewer)).toBe(waits ? alone.replace("Third", "Auditor") : told);
      expect(refusal(() => close(asked, third, { request: first })).reason).toBe("forbidden");
      const auditor = { client: "e/audit", agent: "Auditor" };
      c.act(
        { type: "answer", id: asked, request: second, outcome: "approved" } as WorkInput,
        auditor,
      );
      expect(says(asked)).toBe(waits ? alone : told);
      if (waits) {
        close(asked, third, { request: first });
        expect(c.item(asked).stage).toBe("Done");
      } else
        expect(refusal(() => close(asked, third, { request: first })).reason).toBe("forbidden");
    } finally {
      c.store.close();
    }
  },
);

test("an agent is told that work it filed isn't its own to close, until another has done it", async () => {
  const c = await catalog();
  const { says } = readers(c);
  try {
    c.act(level("delegated"));
    const id = c.act(issue("It hums", {}, { suggest: true }), asCoordinator);
    c.act({ type: "accept", id });
    expect(says(id)).toBe(agentWords.ownDelegated);
    c.deliver(id);
    expect(says(id)).toBe(waitsSays.first);
    c.act({ type: "close", id, note: tried }, asCoordinator);
    expect(c.item(id).stage).toBe("Done");
  } finally {
    c.store.close();
  }
});

test("work somebody else has claimed is said to be, and never offered for closing", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 22, 12) });
  const c = await catalog();
  const { says, builder, full, scoped } = readers(c);
  try {
    const { small, delegated, sendCheckpoints, sendDelegated } = agentWords;
    for (const [one, offer, send, inReview, own] of [
      ["checkpoints", small, sendCheckpoints, small, agentWords.own],
      ["delegated", delegated, sendDelegated, waitsSays.first, agentWords.ownDelegated],
    ] as const) {
      c.act(level(one));
      const close = (id: string) =>
        c.act({ type: "close", id, note: tried } as WorkInput, asCoordinator);
      const claim = (id: string, as = asBuilder) =>
        c.act({ type: "claim", id, worker: { kind: "Agent", name: as.agent ?? "" } }, as);
      const id = c.act(issue("Trim the oscillator"));
      expect(says(id)).toBe(offer);
      claim(id);
      // In Review with the claim still on it, too, where a close would come up against it.
      for (const stage of ["Doing", "Review"]) {
        if (stage === "Review") c.act({ type: "review", id, note: "Ready" }, asBuilder);
        expect(c.item(id).stage).toBe(stage);
        expect(says(id)).toBe(working("Builder"));
        // Whoever has it isn't told to wait for themselves, nor a grant that closes nothing.
        expect(says(id, { ...builder, full: true })).toBe(own);
        expect(says(id, scoped)).toBe(send);
      }
      expect(refusal(() => close(id)).reason).toBe("claimed");
      c.act({ type: "release", id }, asBuilder);
      expect(says(id)).toBe(inReview);
      close(id);
      expect(says(id)).toBe(offer);
      // One that has run out keeps nobody from closing it.
      const later = c.act(issue("Tune the filter"));
      claim(later);
      c.act({ type: "review", id: later, note: "Ready" }, asBuilder);
      expect(says(later)).toBe(working("Builder"));
      vi.setSystemTime(Date.now() + 31 * 60_000);
      expect(says(later)).toBe(inReview);
      close(later);
      // The owner's own claim, and the agent's own.
      const theirs = c.act(issue("Fit the jack"));
      c.act({ type: "claim", id: theirs, worker: { kind: "Human", name: "Owner" } });
      expect(says(theirs)).toBe(working("The owner"));
      const mine = c.act(issue("Label the pots"));
      claim(mine, asCoordinator);
      expect(says(mine, full)).toBe(own);
      // In Delegated another session is another agent, that waits for this one to let go.
      expect(says(mine, { ...full, client: "c/two" })).toBe(
        one === "delegated" ? working("Coordinator") : own,
      );
    }
  } finally {
    vi.useRealTimers();
    c.store.close();
  }
});

test("a bug's review is said to close it only where it does", async () => {
  for (const one of ["checkpoints", "delegated"] as const) {
    const c = await catalog();
    const { says } = readers(c);
    const offer = one === "delegated" ? agentWords.delegated : agentWords.small;
    const found = () => {
      const id = c.act(issue("Trim the oscillator"));
      const bug = { id: crypto.randomUUID(), title: "Hums" };
      c.act({ type: "return", id, request: c.deliver(id), note: "Hums", bug });
      expect(says(bug.id)).toBe(agentWords.bug);
      return bug.id;
    };
    try {
      c.act(level(one));
      // In Review already, whoever put it there.
      const there = found();
      c.move(there, { stage: "Review" }, asBuilder);
      expect(says(there)).toBe(offer);
      // Sent back by the owner. Where they are owed a look at it, its next fix comes to a check.
      const back = found();
      c.move(back, { stage: "Review" });
      c.move(back, { stage: "Doing" });
      expect(says(back)).toBe(one === "delegated" ? offer : agentWords.bug);
      c.deliver(back);
      expect(c.item(back).stage).toBe(one === "delegated" ? "Review" : "Done");
      expect(says(back)).toBe(one === "delegated" ? waitsSays.first : offer);
      // With another agent's review open on it.
      const asked = found();
      c.move(asked, { stage: "Review" });
      c.act({ type: "ask", id: asked, kind: "review", for: "Third" } as WorkInput, asBuilder);
      expect(says(asked)).toBe(
        "This waits for a review by Third, so you can't close it before that is settled.",
      );
    } finally {
      c.store.close();
    }
  }
});

test("an agent sends a plan, is told how it stands at every step, and starts once it may", async () => {
  const c = await catalog();
  const { send, says, builder, scoped, full } = readers(c);
  try {
    const id = c.act(issue("Trim the oscillator"));
    const write = (operation: string, payload: object, reader: typeof scoped = builder) =>
      send(reader, operation, { id, expectedRevision: c.get().revision, ...payload });
    const plan = { question: "Swap the op-amp", why: "A TL072 for the 741.", plan: true };
    const said = (payload: object) => {
      const { ok, reason, why } = write("decide", payload);
      return { ok, reason, why };
    };
    const no = (why: string) => ({ ok: false, reason: "invalid", why });
    // Without a level nobody asks for one, and no agent hears of any.
    expect(said(plan)).toEqual(
      no("The owner doesn't ask for plans here. Claim the work, or ask a question with options."),
    );
    c.act(dispatchAction(c.item(id), "Builder"));
    const stands = () => {
      const row = send(builder, "queue").items?.find((one) => one.id === id);
      const looks = [builder, scoped, full].map((reader) => send(reader, "inspect", { id }));
      // Every grant reads the same, in its queue and on the item.
      for (const look of looks) expect(look.plan).toEqual(row?.plan);
      expect(new Set(looks.map((look) => look.levelSays)).size).toBe(row?.plan ? 1 : 2);
      return [row?.plan, says(id)];
    };
    expect(stands()).toEqual([undefined, agentWords.small]);
    c.act(level("hands-on"));
    expect(stands()).toEqual(["needed", agentWords.planNeeded]);
    // As it says, no claim, and the reason names what to do.
    const early = write("claim", {});
    expect(early).toMatchObject({ ok: false, reason: "forbidden" });
    expect(early.why).toMatch(/^The owner approves plans here first\. Send yours for PS-1 with/);
    // What it sends is the plan and nothing else.
    const answers =
      "Hub writes the answers to a plan. Put the plan in question and why, with plan: true, and leave out options, recommend, default and blocks.";
    for (const more of [
      { options: [{ title: "Yes" }, { title: "No" }] },
      { options: [] },
      { recommend: 0 },
      { default: "I start on Monday" },
      { blocks: true },
    ])
      expect(said({ ...plan, ...more })).toEqual(no(answers));
    expect(said({ question: plan.question, plan: true })).toEqual(
      no(
        "Put the plan itself in why: what you'll change, how, and how the owner can tell that it works.",
      ),
    );
    // A question without one still says what happens by default.
    for (const more of [{}, { plan: false }])
      expect(said({ question: "Which op-amp?", ...more })).toEqual(
        no("Say in default what happens if the owner doesn't answer."),
      );
    const sent = write("decide", plan) as Reply & { request: { id: string } };
    expect(sent).toMatchObject({ ok: true, plan: true, request: { kind: "decide" } });
    expect(sent).not.toHaveProperty("blocks");
    const request = sent.request.id;
    expect(stands()).toEqual(["waiting", agentWords.planWaiting]);
    expect(write("claim", {}).why).toBe(
      "A plan for PS-1 waits for the owner. Claim it once they say go ahead.",
    );
    const read = () => send(builder, "requests", { id: request }).request;
    expect(read()).toMatchObject({
      question: plan.question,
      why: plan.why,
      plan: true,
      options: [{ title: "Go ahead" }, { title: "Not like this" }],
      default: "Nobody starts on it until you answer.",
    });
    expect(send(builder, "requests").requests).toEqual([
      expect.objectContaining({ id: request, plan: true, status: "open" }),
    ]);
    // A step of its own goes by the work above it, and has neither a level nor a plan.
    const step = { kind: "Subtask", title: "Draw it", parent: id } as const;
    const task = c.act({ type: "create", fields: step }, asCoordinator);
    const looks = () => send(builder, "inspect", { id: task });
    expect(looks()).toMatchObject({ levelSays: stepWords.waiting("PS-1") });
    expect([looks().plan, looks().level]).toEqual([undefined, undefined]);
    const { revision } = c.get();
    expect(send(builder, "claim", { id: task, expectedRevision: revision }).why).toBe(
      "A step of yours starts once the work above it may. A plan for PS-1 waits for the owner. Claim it once they say go ahead.",
    );
    // Turned down, with what should be different, and then a new one that is approved.
    const answer = (on: string, more: object) =>
      c.act({ type: "answer", id, request: on, outcome: "answered", ...more } as WorkInput);
    answer(request, { choice: 1, note: "Keep the 741" });
    expect(stands()).toEqual(["turned-down", agentWords.planTurnedDown]);
    expect(write("claim", {}).why).toBe(
      "The owner turned down the last plan for PS-1. Read why with requests, then send a new one.",
    );
    const answered = () => send(builder, "queue").items?.find((one) => one.id === id)?.answered;
    expect(answered()).toMatchObject([
      { plan: true, choice: "Not like this", note: "Keep the 741" },
    ]);
    const again = write("decide", { ...plan, why: "Clean the 741." }) as typeof sent;
    answer(again.request.id, { choice: 0 });
    expect(stands()).toEqual(["approved", agentWords.planApproved]);
    expect(looks()).not.toHaveProperty("levelSays");
    // The no it has read is gone from there since it sent the new one.
    expect(answered()).toMatchObject([{ plan: true, choice: "Go ahead" }]);
    expect(write("claim", {}, scoped)).toMatchObject({ ok: true });
    // Started, it has none, and says who closes it.
    expect(send(builder, "inspect", { id })).toMatchObject({ levelSays: agentWords.handsOn });
    expect(send(builder, "inspect", { id })).not.toHaveProperty("plan");
    // What needs no plan, or isn't theirs to plan, has none.
    const area = c.act(epic("Audio"));
    const finding = c.act(issue("It hums", {}, { suggest: true }), asBuilder);
    const request2 = c.act(
      { type: "review", id, note: "Ready" },
      { client: "s/scoped", agent: "Scoped" },
    );
    const bug = { id: crypto.randomUUID(), title: "Hums" };
    c.act({ type: "return", id, request: request2, note: "Hums", bug });
    for (const [one, words] of [
      [area, agentWords.handsOn],
      [finding, agentWords.triage],
      [bug.id, agentWords.bugHandsOn],
    ] as const) {
      const look = send(builder, "inspect", { id: one });
      expect([look.plan, look.levelSays]).toEqual([undefined, words]);
    }
    // Reworded by an agent, the fix isn't what the owner asked for any more.
    c.move(bug.id, { title: "Hums and drifts" }, asBuilder);
    expect(send(builder, "inspect", { id: bug.id })).toMatchObject({ plan: "needed" });
  } finally {
    c.store.close();
  }
});

test("a spot check the owner fails comes back as the guide says, and no agent answers one", async () => {
  const c = await catalog();
  const { send, builder } = readers(c);
  try {
    c.act(level("delegated"));
    const id = c.act(issue("Trim the oscillator"));
    // The owner takes it back once, so the next close is one they get to look at.
    c.act({ type: "return", id, request: c.deliver(id), note: "Hums" });
    c.deliver(id);
    const spot = c.act({ type: "close", id, note: tried }, asCoordinator);
    expect(send(builder, "requests").requests).toContainEqual(
      expect.objectContaining({ id: spot, spotCheck: true, status: "open" }),
    );
    expect(send(builder, "queue").items).toEqual([]);
    for (const type of ["close", "return"] as const)
      expect(
        refusal(() => c.act({ type, id, request: spot, note: tried }, asCoordinator)),
      ).toMatchObject({ reason: "forbidden", why: "Only the owner answers a spot check." });
    const bug = { id: crypto.randomUUID(), title: "Still hums" };
    c.act({ type: "return", id, request: spot, note: "Still hums", bug });
    const back = send(builder, "queue").items?.find((row) => row.id === id);
    expect(back).toMatchObject({
      stage: "Doing",
      level: "delegated",
      returned: { bug: { id: bug.id } },
    });
  } finally {
    c.store.close();
  }
});

test("a step's concern that the owner wouldn't see is refused, and filing it works for any grant", async () => {
  const said = {
    note: "Measured",
    evidence: "In the log",
    verification: "By ear",
    remaining: "None",
  };
  for (const which of ["scoped", "full"] as const)
    for (const how of ["is already Done", "was put away"]) {
      const c = await catalog();
      const { send, ...grants } = readers(c);
      const reader = grants[which];
      const as = { client: reader.client, agent: reader.name };
      const expectedRevision = () => c.get().revision;
      try {
        c.act(epic("Audio"));
        const id = c.act(issue("Trim the oscillator"));
        // The nearest work of the owner's counts, whatever is between and above.
        const inner = c.act({
          type: "create",
          fields: { kind: "Subtask", title: "Draw it", parent: id },
        });
        const nest = (title: string, parent: string) =>
          c.act({ type: "create", fields: { kind: "Subtask", title, parent } }, as);
        const task = nest("Measure it", nest("Set it up", inner));
        if (how === "is already Done") c.move(inner, { stage: "Done" });
        else c.act({ type: "dismiss", id: inner });
        const claimed = send(reader, "claim", { id: task, expectedRevision: expectedRevision() });
        expect(claimed.ok).toBe(true);
        const review = (concerns: string[]) =>
          send(reader, "review", {
            id: task,
            expectedRevision: expectedRevision(),
            ...said,
            ...(concerns.length ? { concerns } : {}),
          });
        const before = c.get();
        expect(review(["security"])).toMatchObject({
          ok: false,
          reason: "invalid",
          why: `PS-3 above this ${how}, so the owner wouldn't see this problem. File it with issue, then send this review again without it.`,
        });
        expect(c.get()).toEqual(before);
        // As it says: the finding is in the owner's triage, and the step closes.
        const filed = send(reader, "issue", {
          title: "The token is stored in the clear",
          scope: "The settings file",
          acceptance: "It is encrypted",
          dependencies: [],
          expectedRevision: expectedRevision(),
        });
        expect(filed).toMatchObject({ ok: true, suggestion: "open" });
        expect(review([])).toMatchObject({ ok: true });
        expect(c.item(task).stage).toBe("Done");
        // Under work that is still open it reaches them, as before.
        if (how === "was put away") c.act({ type: "accept", id: inner });
        else c.move(inner, { stage: "Doing" });
        const other = nest("Measure it again", inner);
        send(reader, "claim", { id: other, expectedRevision: expectedRevision() });
        const reported = { id: other, ...said, concerns: ["security"] };
        expect(
          send(reader, "review", { ...reported, expectedRevision: expectedRevision() }).ok,
        ).toBe(true);
        expect(concernsOf(c.get(), inner)).toEqual(["security"]);
      } finally {
        c.store.close();
      }
    }
});

/** Agents through Hub's channel, with a desktop `work` handler like the one in main.ts. */
function bridge({ store }: Catalog) {
  return new Sessions(store, async (ctx, method, input) => {
    if (method !== "work") throw Error("unexpected");
    try {
      const by = ctx.holder ?? ctx.client ?? "desktop-owner";
      return { ok: true, project: store.work(input, by, agentName(ctx)) };
    } catch (e) {
      return workFailure(e);
    }
  });
}
const over = (secret: string, tools: number) => (operation: string, payload: object) =>
  callOwner(secret, {
    schemaVersion: 1,
    requestId: crypto.randomUUID(),
    operation,
    payload,
    client: { version: release, tools },
  }) as Promise<Reply & { items?: Record<string, unknown>[] }>;

test("a connector from before the levels learns the rule from the reply", async () => {
  const c = await catalog();
  const sessions = bridge(c);
  try {
    expect(toolsLevel).toBe(19);
    c.act(level("hands-on"));
    const id = c.act(issue("Trim the oscillator"));
    c.move(id, { stage: "Doing" });
    c.deliver(id);
    const full = await sessions.open({ type: "session", name: "Coordinator" });
    const eight = over(full.secret, 8);
    const old = { ok: true, outdated: true, connector: release };
    const look = () => eight("inspect", { projectId: c.id, id });
    const close = (note?: string) =>
      eight("desktop", {
        method: "work",
        input: {
          requestId: crypto.randomUUID(),
          projectId: c.id,
          expectedRevision: c.get().revision,
          action: { type: "close", id, ...(note ? { note } : {}) },
        },
      });
    expect(await look()).toMatchObject({
      ...old,
      level: "hands-on",
      levelSays: agentWords.handsOn,
    });
    // Whoever doesn't read it is refused, with the reason.
    expect(await close(tried)).toMatchObject({
      ok: false,
      outdated: true,
      reason: "forbidden",
      why: "The owner checks everything here themselves, so no agent closes it. It is already in Review for them.",
    });
    // Its decide has no plan, so it hears what it can do instead.
    const fresh = c.act(issue("Cut the case"));
    expect(await eight("inspect", { projectId: c.id, id: fresh })).toMatchObject({
      ...old,
      plan: "needed",
      levelSays: agentWords.planNeeded,
    });
    const expectedRevision = c.get().revision;
    const start = await eight("claim", { projectId: c.id, id: fresh, expectedRevision });
    expect(start).toMatchObject({ ok: false, outdated: true, reason: "forbidden" });
    expect(start.why).toContain("If your decide has no plan, restart your Hub connector.");
    c.act(level("delegated"));
    expect(await look()).toMatchObject({ ...old, levelSays: waitsSays.first });
    expect(await close()).toMatchObject({
      reason: "invalid",
      why: "Say in note what you checked and how. It may be all the owner sees.",
    });
    expect(await close(tried)).toMatchObject(old);
    expect(c.item(id).stage).toBe("Done");
    // Its queue has the level as well, and so has a project grant's.
    const next = c.act(issue("Tune the filter"));
    c.act(dispatchAction(c.item(next), "Coordinator"));
    const queued = { ...old, items: [{ id: next, level: "delegated" }] };
    expect(await eight("queue", {})).toMatchObject(queued);
    const grant = { type: "grant", projectId: c.id, write: true } as const;
    const scoped = await sessions.open({ ...grant, name: "Coordinator" });
    expect(await over(scoped.secret, 8)("queue", {})).toMatchObject(queued);
    expect(await over(scoped.secret, 8)("inspect", { id: next })).toMatchObject({
      ...old,
      levelSays: agentWords.sendDelegated,
    });
    // A current one gets the same, without the warning.
    const current = await over(full.secret, toolsLevel)("inspect", { projectId: c.id, id: next });
    expect(current).toMatchObject({ ok: true, levelSays: agentWords.delegated });
    expect(current).not.toHaveProperty("outdated");
  } finally {
    sessions.close();
    c.store.close();
  }
});

test("a full queue with the level still fits in one reply", async () => {
  // As long as rows get: each title and note at its limit, and answers to three questions.
  const x = (n: number) => "x".repeat(n);
  const projects = Array.from({ length: queueLimit / 5 + 1 }, () => {
    const b = bench();
    b.act(level("checkpoints"));
    for (let i = 0; i < 5; i++) {
      const id = b.act(issue(x(160), { assignee: { kind: "Agent", name: "Builder" } }));
      const decide = { question: x(300), options: [], fallback: "No" };
      const asked = [1, 2, 3].map(() =>
        b.act({ type: "ask", id, kind: "decide", decide } as WorkInput, asBuilder),
      );
      for (const request of asked) {
        const decision = { id: crypto.randomUUID() };
        const answer = { type: "answer", id, request, outcome: "answered", decision } as const;
        b.act({ ...answer, note: x(2000) });
      }
    }
    return b.state.p;
  });
  const sessions = new Sessions(
    {
      get: (id) => projects.find((p) => p.id === id),
      all: () => projects,
      preferences: () => ({}),
      work: () => {
        throw Error("unexpected");
      },
    },
    () => undefined,
  );
  try {
    const builder = await sessions.open({ type: "session", name: "Builder" });
    const { items = [], ...reply } = await over(builder.secret, toolsLevel)("queue", {});
    expect(reply).toMatchObject({ ok: true });
    expect(items).toHaveLength(queueLimit);
    expect(items.every((row) => row.level === "checkpoints")).toBe(true);
    for (const row of items) expect(row.answered).toHaveLength(3);
    // The level adds one short word a row, whatever else is there.
    const bare = items.map(({ level: _level, ...row }) => row);
    const size = JSON.stringify(items).length;
    expect(size - JSON.stringify(bare).length).toBeLessThanOrEqual(queueLimit * 24);
    // A reply may be 32 Mi characters, and this is a hundredth of that.
    expect(size).toBeLessThan(330_000);
    // Only `inspect`, one item at a time, says it in a sentence.
    for (const words of Object.values(agentWords)) expect(words.length).toBeLessThan(200);
  } finally {
    sessions.close();
  }
});

/** What a connector tells an agent that asks which tools there are. No app has to run. */
async function descriptions() {
  const dir = mkdtempSync(join(tmpdir(), "hub-levels-"));
  try {
    const file = join(dir, "client.cjs");
    const entryPoints = ["apps/service/client.ts"];
    buildSync({ entryPoints, bundle: true, platform: "node", outfile: file });
    // Windows needs its whole environment, and no grant may come along with it.
    const env = { ...process.env, PROJECT_HUB_GRANT: undefined };
    const child = spawn(process.execPath, [file, "mcp"], { env });
    let out = "";
    child.stdout.on("data", (data) => {
      out += data;
    });
    const exit = new Promise((resolve) => child.on("close", resolve));
    const lines = [
      { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
      { method: "notifications/initialized" },
      { id: 2, method: "tools/list" },
    ];
    child.stdin.end(lines.map((m) => `${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`).join(""));
    await exit;
    const [, listed] = out
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const tools = listed.result.tools as { name: string; description: string }[];
    return Object.fromEntries(tools.map((t) => [t.name, t.description]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the guide's example of a close is one, and it says what an approval is", () => {
  const [example = ""] = /`(\{"method".*\})`/.exec(agentGuide)?.slice(1) ?? [];
  const { method, input } = JSON.parse(example);
  expect(method).toBe("work");
  const id = crypto.randomUUID();
  const { action, ...rest } = input;
  // Everything but the IDs is as an agent would send it.
  const filled = { ...rest, projectId: "p", requestId: id, action: { ...action, id, request: id } };
  expect(workCommand.safeParse(filled).success).toBe(true);
  expect(Object.keys(input)).toEqual(["projectId", "requestId", "expectedRevision", "action"]);
  expect(Object.keys(action)).toEqual(["type", "id", "request", "note"]);
  expect(agentGuide).toMatch(/`answer` with `outcome` `approved`.*That is no verdict: it hands/);
  expect(agentGuide).toMatch(/A `timeGate` doesn't stop a check\./);
});

test("the guide's steps for a check work one after the other, with what it says to pass", async () => {
  expect(agentGuide).toMatch(/`inspect`, .* with `requests`, both with the row's `projectId`\./);
  expect(agentGuide).toMatch(/`revision` from the row, or from your last reply:/);
  type Check = { id: string; projectId: string; revision: number; review: { request: string } };
  const c = await catalog(":memory:", () => true);
  const sessions = bridge(c);
  try {
    c.act(level("delegated"));
    for (const title of ["Trim the oscillator", "Tune the filter"]) c.deliver(c.act(issue(title)));
    // With full access an agent has no one project, so it says which each time.
    const full = await sessions.open({ type: "session", name: "Coordinator" });
    const ask = over(full.secret, toolsLevel);
    const rows = (await ask("queue", {})).items ?? [];
    expect(rows).toHaveLength(2);
    let last: number | undefined;
    for (const { id, projectId, revision, review } of rows as Check[]) {
      const { request } = review;
      expect((await ask("inspect", { id })).ok).toBe(false);
      expect((await ask("inspect", { projectId, id })).ok).toBe(true);
      expect((await ask("requests", { id: request })).ok).toBe(false);
      expect((await ask("requests", { projectId, id: request })).ok).toBe(true);
      const close = (expectedRevision: number) => {
        const action = { type: "close", id, request, note: tried } as WorkInput;
        const cmd = { projectId, requestId: crypto.randomUUID(), expectedRevision, action };
        return c.store.work(cmd, asCoordinator.client, asCoordinator.agent).revision;
      };
      // Every write moves the project on, so the next row's own revision is old by then.
      if (last !== undefined) expect(() => close(revision)).toThrow(Conflict);
      last = close(last ?? revision);
      expect(c.item(id).stage).toBe("Done");
    }
  } finally {
    sessions.close();
    c.store.close();
  }
});

test("what agents read about the levels is the same everywhere, and promises nothing that isn't built", async () => {
  const skill = readFileSync(new URL("../skills/project-hub/SKILL.md", import.meta.url), "utf8");
  const told = await descriptions();
  for (const [name, text] of Object.entries({ agentGuide, issueStandard, skill })) {
    for (const part of ["hands-on", "checkpoints", "delegated", "levelSays"])
      expect(text, name).toContain(part);
    // Only what holds: small fixes in Checkpoints, everything in Delegated, and never without a word.
    expect(text, name).toMatch(/small, low-risk fixes with passing tests that someone else did/);
    expect(text, name).toMatch(/what you checked and how/);
    expect(text, name).toMatch(/The owner looks at some of those closes later/);
    expect(text, name).toMatch(/only (the owner|they) answers? that|only the owner answers/);
    expect(text, name).toMatch(/comes back as `?returned`?/);
    expect(text, name).toMatch(/Only the owner sets a level/);
    expect(text, name).toMatch(/ask for a looser one to get work through/);
  }
  // A plan first in Hands-on, for the work as the owner read it, and no way to change a requirement.
  for (const [name, text] of Object.entries({ agentGuide, issueStandard, skill })) {
    const plain = text.replaceAll("`", "");
    expect(plain, name).toMatch(/before you claim a To do issue, send (your|the) plan/i);
    expect(plain, name).toMatch(/with decide and plan: true/);
    expect(plain, name).toMatch(/[Dd]on't start until (they say|the owner says) go ahead/);
    expect(plain, name).toMatch(/An item without it needs no(ne| plan)/i);
    expect(plain, name).toMatch(/for the work as the owner read it/);
    expect(plain, name).toMatch(/changes no requirement/);
  }
  for (const name of ["queue", "inspect"])
    expect(told[name], name).toMatch(
      /plan, in hands-on, .*needed, waiting, approved or turned-down/,
    );
  expect(told.decide).toMatch(/pass plan: true.*Leave out options, recommend, default and blocks/);
  expect(told.claim).toMatch(/If inspect gives it a plan, that has to be approved first/);
  expect(agentGuide).toContain("Only the owner marks an issue Done");
  expect(told.inspect).toMatch(
    /level is how much the owner checks there.*levelSays what that means/,
  );
  expect(told.queue).toMatch(/level is how much the owner checks there/);
  expect(told.queue).toMatch(/close closes it, but not in hands-on/);
  expect(told.requests).toMatch(/spotCheck marks work an agent closed/);
  expect(told.desktop).toMatch(/delegated, a close through work needs a note/);
  const all = [agentGuide, skill, ...Object.values(told), ...Object.values(agentWords)].join("\n");
  // An agent named to check waits for step 8.
  expect(all).not.toMatch(/agent (the owner names|who checks|named to check)/i);
  // Nor how often the owner looks, or how a close is picked.
  expect(all).not.toMatch(
    /one in (\w+ close|five|\d)|in five|per ?cent|%|random|drawn|the draw|picked|sample/i,
  );
}, 30_000);
