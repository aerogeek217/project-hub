import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { type Caller, workReply } from "../apps/desktop/agents";
import { evaluationRoot, pictureDesk } from "../apps/desktop/evaluation";
import type { Project } from "../packages/contracts";
import { hiddenText } from "../packages/contracts/requests";
import { type Item, orderMost, type WorkInput } from "../packages/contracts/work";
import { dispatch } from "../packages/core/clients";
import { readyToDispatch } from "../packages/core/control";
import { feedNow } from "../packages/core/feed";
import { focus, nextUpOrder } from "../packages/core/focus";
import { picturesOn } from "../packages/core/images";
import { closesItself } from "../packages/core/levels";
import { planSettled } from "../packages/core/planPage";
import { planAsk, planChoice } from "../packages/core/plans";
import { openOn, spotOn } from "../packages/core/requests";
import { linkedRows } from "../packages/core/requirementPage";
import { finishes } from "../packages/core/requirements";
import { ownersBug, trailOf } from "../packages/core/trail";
import {
  answeredWords,
  decides,
  ownersWords,
  triageWords,
  untakenWords,
} from "../packages/core/triage";
import { blockedBy, workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { goesBy } from "./fixtures/levels";
import { png } from "./fixtures/pictures";
import {
  type As,
  another,
  asBuilder,
  asCoordinator,
  bench,
  builder,
  issue,
  now,
  owner,
  refusal,
  thereWhen,
} from "./fixtures/requirements";

/*
 * What every write does with what waits in triage, is parked or was put away from there (B64,
 * ADR 0063). The rules for an answer are in triage.test.ts. Synthetic projects and pictures only.
 */
type Bench = ReturnType<typeof bench>;
type Level = "hands-on" | "checkpoints" | "delegated";
const levels: Level[] = ["hands-on", "checkpoints", "delegated"];
const no = (why: string, reason = "forbidden") => ({ reason, why });
const level = (b: Bench, level: Level, capability?: string) =>
  b.act({ type: "level", level, ...(capability ? { capability } : {}) });
const at = (one?: Level) => {
  const b = bench();
  if (one) level(b, one);
  return b;
};
/** An agent reports something, as `issue` does. */
const report = (b: Bench, title: string, more: object = {}, as: As = asBuilder, extra = {}) =>
  b.act(
    issue(
      title,
      { description: "Scope\nThe synth", ...more },
      { suggest: true, origin: "report", ...extra },
    ),
    as,
  );
/** The owner reports a bug, which waits in triage. */
const bug = (b: Bench, title: string, more: object = {}, extra: object = {}) =>
  b.act(issue(title, more, { suggest: true, origin: "report", ...extra }));
const triage = (b: Bench, id: string, call: object, as: As = asCoordinator) =>
  b.act(
    { type: "triage", id, ...(as.agent ? { note: "Looked at it" } : {}), ...call } as WorkInput,
    as,
  );
const claim = (b: Bench, id: string, as: As = asBuilder) =>
  b.act({ type: "claim", id, worker: { kind: "Agent", name: as.agent ?? "" } }, as);
const step = (title: string, parent: string, more: object = {}, extra: object = {}) =>
  ({ type: "create", fields: { kind: "Subtask", title, parent, ...more }, ...extra }) as WorkInput;
const epic = (title: string) => ({ type: "create", fields: { kind: "Epic", title } }) as WorkInput;
const items = (b: Bench) => workspace(b.state.p).items;
const last = (b: Bench) => b.state.p.history.at(-1);
/** What an item is by now: its suggestion, stage and lane. */
const stands = (b: Bench, id: string) => {
  const { suggestion, stage, lane } = b.item(id);
  return [suggestion, stage, lane];
};

test("an agent answers what is in triage with triage alone, and brings back only through it", () => {
  for (const one of levels) {
    const b = at(one);
    const target = b.act(issue("Quiet the power supply"));
    const waits = report(b, "Hum");
    const [parked, dropped, merged] = [1, 2, 3].map((n) => report(b, `Hum ${n}`)) as [
      string,
      string,
      string,
    ];
    triage(b, parked, { outcome: "park" }, owner);
    triage(b, dropped, { outcome: "drop" }, owner);
    triage(b, merged, { outcome: "merge", into: target }, owner);
    for (const as of [asBuilder, asCoordinator]) {
      const says = (type: "accept" | "dismiss", id: string) =>
        refusal(() => b.act({ type, id }, as));
      // Its own report too: `drop` takes that back, with a note.
      expect(says("accept", waits)).toEqual(no(triageWords.instead));
      expect(says("dismiss", waits)).toEqual(no(triageWords.instead));
      for (const id of [parked, dropped, merged])
        expect(says("accept", id)).toEqual(no(triageWords.back));
      expect(says("dismiss", parked)).toEqual(
        no(
          "The owner has already kept this for later, so there's nothing left to decide.",
          "invalid",
        ),
      );
      for (const id of [dropped, merged])
        expect(says("dismiss", id)).toEqual({ reason: "invalid" });
    }
    expect(stands(b, waits)).toEqual(["open", "To do", "Later"]);
    // One that was accepted is planned work, which has its own rules.
    b.act({ type: "accept", id: waits });
    expect(refusal(() => b.act({ type: "accept", id: waits }, asCoordinator))).toEqual({
      reason: "invalid",
    });
  }
});

test("an answer is one entry with who gave it and why, and says so of a helper", () => {
  const b = at("delegated");
  const id = report(b, "Hum");
  // Text for the owner hides nothing, and an agent always says why.
  expect(() => triage(b, id, { outcome: "park", note: "Not \u202enow" })).toThrow(hiddenText);
  expect(refusal(() => triage(b, id, { outcome: "park", note: undefined }))).toEqual(
    no(triageWords.note, "invalid"),
  );
  const { revision } = b.state.p;
  triage(
    b,
    id,
    { outcome: "accept", doneBy: "Scout", note: "The coil hums" },
    {
      ...asBuilder,
      full: true,
    },
  );
  expect(b.state.p.revision).toBe(revision + 1);
  expect(last(b)).toMatchObject({ actor: "Agent", agent: "Builder", session: "build" });
  expect(last(b)?.work).toMatchObject({
    type: "triage",
    note: "The coil hums",
    doneBy: "Scout",
    triage: { outcome: "accept" },
  });
  expect(last(b)?.work).not.toHaveProperty("resolve");
  expect(stands(b, id)).toEqual(["accepted", "To do", "Next"]);
  // Advice has the note and nobody's word for a helper, and leaves the item as it was.
  const other = report(b, "Click");
  triage(b, other, { leave: true, outcome: "drop", note: "I can't tell" });
  expect(last(b)?.work).toMatchObject({
    note: "I can't tell",
    triage: { outcome: "drop", advice: true, left: true },
  });
  expect(stands(b, other)).toEqual(["open", "To do", "Later"]);
});

/** Everything an agent could begin or add on or under some item, and how each is refused. */
const tries = (b: Bench, id: string, as: As = asCoordinator) => {
  const loose = b.act(issue("Elsewhere"));
  const mine = b.act(step("My step", loose), as);
  const plan = { type: "ask", id, kind: "decide", decide: planAsk("Do it", "As it says.") };
  const writes: Record<string, () => unknown> = {
    claim: () => claim(b, id, as),
    "to Doing": () => b.move(id, { stage: "Doing" }, as),
    "to Review": () => b.move(id, { stage: "Review" }, as),
    "to Done": () => b.move(id, { stage: "Done" }, as),
    "a step": () => b.act(step("Measure it", id), as),
    "a step under way": () => b.act(step("Measure it", id, { stage: "Doing" }), as),
    "planned work under it": () => b.act(issue("Order the parts", { parent: id }), as),
    "planned work moved there": () => b.move(loose, { parent: id }, as),
    "a step moved there": () => b.move(mine, { parent: id }, as),
    "a plan": () => b.act(plan as WorkInput, as),
  };
  return Object.fromEntries(
    Object.entries(writes).map(([name, write]) => {
      const before = b.state.p;
      try {
        write();
        b.state.p = before;
        return [name, "went through"];
      } catch {
        return [name, refusal(write).why];
      }
    }),
  );
};

test("no agent begins or adds anything on what nobody accepted, by any way", () => {
  for (const one of ["checkpoints", "delegated"] as const) {
    const b = at(one);
    const target = b.act(issue("Quiet the power supply"));
    const id = report(b, "Hum");
    const waits = "This is still in triage, so nobody works on it yet. Wait until it's accepted.";
    const key = "PS-2";
    const under = `${key} above this is still in triage, so no work goes under it yet. Wait until it's accepted.`;
    const refused = (own: string, below: string) => ({
      claim: own,
      "to Doing": own,
      "to Review": own,
      "to Done": expect.stringMatching(/nobody works on it|nobody has worked on this yet/i),
      "a step": below,
      "a step under way": below,
      "planned work under it": below,
      "planned work moved there": below,
      "a step moved there": expect.stringMatching(/above this|an agent's task/),
      "a plan": expect.stringMatching(/./),
    });
    expect(tries(b, id)).toEqual(refused(waits, under));
    // The same once it was put away from there, in whatever way.
    for (const [call, word] of [
      [{ outcome: "park" }, "parked"],
      [{ outcome: "drop" }, "dismissed"],
      [{ outcome: "merge", into: target }, "dismissed"],
    ] as const) {
      triage(b, id, call, owner);
      expect(b.item(id).suggestion).toBe(word);
      const how = word === "parked" ? "is parked" : "was put away from triage";
      expect(tries(b, id)).toEqual(
        refused(
          `This ${how}, so nobody works on it.`,
          `${key} above this ${how}, so no work goes under it.`,
        ),
      );
      triage(b, id, { outcome: "back" }, owner);
    }
    // Accepted, all of it goes.
    b.act({ type: "accept", id });
    expect(Object.values(tries(b, id)).filter((why) => /triage/.test(why ?? ""))).toEqual([]);
    claim(b, id);
    b.act(step("Measure it", id), asBuilder);
  }
  // Where the owner approves plans they are told that first.
  const b = at("hands-on");
  const id = report(b, "Hum");
  expect(tries(b, id).claim).toMatch(/^Only the owner takes in or puts away work here/);
  expect(tries(b, id)["a step"]).toMatch(/PS-1 above this is still in triage/);
});

test("nor on planned work under it, whoever put that there, while reports still go there", () => {
  const b = at("delegated");
  const id = report(b, "Hum");
  const part = b.act(step("Order the parts", id));
  const why =
    "PS-1 above this is still in triage, so nobody works on it yet. Wait until it's accepted.";
  expect(refusal(() => claim(b, part))).toEqual(no(why));
  expect(refusal(() => b.move(part, { stage: "Done" }, asCoordinator)).reason).toBe("forbidden");
  // It isn't offered either: not to be sent to an agent, nor as something one could start.
  const ready = () => readyToDispatch([b.state.p], () => 0, now.getTime()).map((r) => r.item.id);
  expect(ready()).toEqual([]);
  // Another report about it is no work.
  const more = b.act(step("It hums louder", id, {}, { suggest: true }), asCoordinator);
  expect(b.item(more).suggestion).toBe("open");
  // Nor is anything that doesn't begin or add work.
  b.act({ type: "comment", id, note: "On batteries too" }, asCoordinator);
  b.move(part, { lane: "Now" }, asCoordinator);
  b.move(more, { parent: part }, asCoordinator);
  // What an agent put away there it doesn't bring back there either.
  b.act({ type: "accept", id });
  const idle = b.act(step("Label it", id), asBuilder);
  b.act({ type: "dismiss", id: idle }, asBuilder);
  b.act({ type: "triage", id, outcome: "back" });
  expect(refusal(() => b.act({ type: "accept", id: idle }, asBuilder)).why).toBe(
    "PS-1 above this is still in triage, so no work goes under it yet. Wait until it's accepted.",
  );
  // The write it is about comes first in the words, then whatever is first in the project.
  expect(untakenWords(b.state.p, { item: b.item(part), at: b.item(id), added: false })).toBe(why);
  b.act({ type: "accept", id });
  expect(ready()).toEqual([id, part]);
  claim(b, part);
});

test("nor on planned work the owner put away, until they bring it back", () => {
  for (const one of levels.slice(1)) {
    const b = at(one);
    const id = b.act(issue("Label the box"));
    const part = b.act(step("Draw the label", id));
    const own = b.act(step("Look up the font", id), asBuilder);
    b.act({ type: "dismiss", id });
    const [here, below] = [
      "The owner put this away, so leave it.",
      "The owner put PS-1 above this away, so leave it.",
    ];
    for (const [work, why] of [
      [id, here],
      [part, below],
      [own, below],
    ] as const) {
      const before = b.state.p;
      const tries = [
        () => claim(b, work),
        () => b.move(work, { stage: "Doing" }, asBuilder),
        () => b.act(step("Print it", work), asBuilder),
      ];
      for (const write of tries) expect(refusal(write).why, one).toMatch(/so leave it\.$/);
      expect(refusal(tries[0] as () => unknown), one).toEqual(no(why));
      for (const type of ["review", "close"] as const)
        expect(refusal(() => b.act({ type, id: work, note: "Done" }, asCoordinator)).reason).toBe(
          type === "review" ? "expired" : "invalid",
        );
      expect(b.state.p).toBe(before);
    }
    // Nor does anything move there, or away from there. It may be reworded or talked about.
    const other = b.act(issue("Trim the oscillator"));
    expect(
      refusal(() => b.move(other, { parent: id }, asBuilder)),
      one,
    ).toEqual(no(below));
    b.act({ type: "comment", id, note: "It came in the box" }, asBuilder);
    b.move(own, { title: "Look up both fonts" }, asBuilder);
    expect(
      refusal(() => b.move(own, { parent: other }, asBuilder)),
      one,
    ).toEqual(no(below));
    b.move(own, { parent: other });
    claim(b, own);
    // The owner still can, and what they bring back is worked on as before.
    b.act({ type: "accept", id });
    claim(b, id);
    // What an agent put away anybody takes up again.
    const theirs = b.act(issue("Purple case"));
    b.act({ type: "dismiss", id: theirs }, asCoordinator);
    claim(b, theirs);
  }
});

test("nor does an agent take planned work out from under any of these, to begin on it there", () => {
  const over = {
    "put away": [(b: Bench) => b.act(issue("Label the box")), "dismiss"],
    "an epic put away": [(b: Bench) => b.act(epic("The box")), "dismiss"],
    "in triage": [(b: Bench) => report(b, "Hum"), undefined],
    parked: [(b: Bench) => report(b, "Hum"), "park"],
    dropped: [(b: Bench) => report(b, "Hum"), "drop"],
  } as const;
  for (const one of levels.slice(1))
    for (const [what, [make, how]] of Object.entries(over)) {
      const where = `${one}, ${what}`;
      const b = at(one);
      const other = b.act(issue("Trim the oscillator"));
      const id = make(b);
      const [part, piece] = [b.act(step("Draw it", id)), b.act(issue("Print it", { parent: id }))];
      const within = b.act(step("Buy ink", piece));
      // An agent put this one away earlier, so any agent could bring it back.
      const idle = b.act(step("Frame it", id));
      b.act({ type: "dismiss", id: idle }, asCoordinator);
      if (how === "dismiss") b.act({ type: "dismiss", id });
      else if (how) triage(b, id, { outcome: how }, owner);
      const before = b.state.p;
      for (const [work, fields] of [
        [part, { parent: other }],
        [piece, { parent: other }],
        [piece, { parent: null }],
        [within, { parent: other }],
        [idle, { parent: other }],
      ] as const)
        for (const as of [asBuilder, asCoordinator])
          expect(refusal(() => b.move(work, fields, as)).why, where).toMatch(
            how === "dismiss"
              ? /^The owner put PS-2 above this away, so leave it\.$/
              : /^PS-2 above this (is still in triage|is parked|was put away from triage), so nobody works/,
          );
      expect(b.state.p).toBe(before);
      // Under it things can still move, and there nobody begins them.
      b.move(within, { parent: part }, asCoordinator);
      expect(refusal(() => claim(b, within)).reason, where).toBe("forbidden");
      // The owner takes out what they want done.
      b.move(piece, { parent: other });
      claim(b, piece);
    }
});

test("nor by way of triage, where a coordinator decides, while what waits there still finds a place", () => {
  const b = at("delegated");
  const other = b.act(issue("Trim the oscillator"));
  const id = b.act(issue("Label the box"));
  const [taken, waits] = ["Smudged", "Crooked"].map((title) => report(b, title, { parent: id }));
  triage(b, taken as string, { outcome: "accept" });
  // Something planned under what waits, which goes along with it.
  const part = b.act(step("Measure it", waits as string));
  b.act({ type: "dismiss", id });
  // Back in triage it could be accepted somewhere else.
  const why = "The owner put PS-2 above this away, so leave it.";
  expect(refusal(() => triage(b, taken as string, { outcome: "back" }))).toEqual(no(why));
  expect(b.item(taken as string).suggestion).toBe("accepted");
  triage(b, waits as string, { outcome: "accept", under: other });
  claim(b, part);
  // Brought back, the first one can go back to triage as before.
  b.act({ type: "accept", id });
  triage(b, taken as string, { outcome: "back" });
});

test("what an agent began before can be finished, and not begun again", () => {
  for (const one of ["checkpoints", "delegated"] as const) {
    const b = at(one);
    const id = report(b, "Hum");
    b.early(id, () => claim(b, id));
    expect(stands(b, id)).toEqual(["open", "Doing", "Later"]);
    // With its steps, new ones as well.
    const measure = b.act(step("Measure it", id), asBuilder);
    // One for a step of its own, before that has begun, is for the same work.
    const within = b.act(step("Find the meter", measure), asBuilder);
    b.act({ type: "review", id: within, note: "Done" }, asBuilder);
    b.act({ type: "review", id: measure, note: "Done" }, asBuilder);
    // What the owner plans there is no step of it, and waits like the rest.
    const apart = b.act(step("Order a new one", id));
    expect(refusal(() => claim(b, apart)).why).toMatch(/^PS-1 above this is still in triage/);
    b.act({ type: "dismiss", id: apart });
    b.act({ type: "progress", id, note: "Half way" }, asBuilder);
    b.act({ type: "review", id, note: "Ready", release: true }, asBuilder);
    b.act({ type: "return", id, note: "Not yet" }, asCoordinator);
    claim(b, id);
    b.act({ type: "review", id, note: "Ready", release: true }, asBuilder);
    b.act({ type: "close", id, note: "Tests pass" }, asCoordinator);
    expect(stands(b, id)).toEqual(["open", "Done", "Later"]);
    // Finished, it is as any other that waits.
    for (const stage of ["Doing", "Review"])
      expect(refusal(() => b.move(id, { stage }, asBuilder)).reason).toBe("forbidden");
    expect(refusal(() => b.act(step("Once more", id), asBuilder)).why).toMatch(/^PS-1 above this/);
    // Moved back to To do it isn't begun, so nobody goes on with it.
    b.move(id, { stage: "To do" }, asCoordinator);
    expect(refusal(() => claim(b, id)).why).toMatch(/^This is still in triage/);
    // Planned work under an entry that was begun before gets its steps too, and only that.
    const outer = report(b, "Hiss");
    const [part, idle] = ["Measure it", "Write it up"].map((title) => b.act(step(title, outer)));
    b.early(outer, () => claim(b, part as string));
    const more = b.act(step("Fetch the scope", part as string), asBuilder);
    claim(b, more);
    b.act({ type: "review", id: more, note: "Done", release: true }, asBuilder);
    expect(refusal(() => b.act(step("Fetch it", idle as string), asBuilder)).why).toMatch(
      /^PS-\d+ above this is still in triage, so no work goes under it/,
    );
    expect(refusal(() => claim(b, idle as string)).reason).toBe("forbidden");
    // What the owner plans under it is theirs to begin, and no step of an agent's.
    const planned = b.act(step("Draw the scope", part as string));
    expect(refusal(() => claim(b, planned)).why).toMatch(/^PS-\d+ above this is still in triage/);
    // Another report under begun work is still a report.
    const nested = report(b, "Pop", { parent: part });
    expect(refusal(() => claim(b, nested)).why).toMatch(/^This is still in triage/);
  }
});

test("a bug the owner found in begun work is fixed where that is", () => {
  for (const one of ["checkpoints", "delegated"] as const)
    for (const above of ["put away", "in triage"] as const) {
      const where = `${one}, ${above}`;
      const b = at(one);
      const id = above === "in triage" ? report(b, "Hum") : b.act(issue("Quiet the synth"));
      const part = b.act(step("Shield it", id));
      const idle = b.act(step("Write it up", id));
      const request = b.early(id, () => b.deliver(part));
      if (above === "put away") b.act({ type: "dismiss", id });
      const bug = { id: crypto.randomUUID(), title: "It still hums" };
      b.act({ type: "return", id: part, request, note: "Louder", bug });
      expect(b.item(bug.id), where).toMatchObject({ found: expect.anything(), parent: part });
      // Its worker finds it in the queue, so it can take it, with steps of its own.
      claim(b, bug.id);
      const more = b.act(step("Measure it", bug.id), asBuilder);
      for (const each of [more, bug.id])
        b.act({ type: "review", id: each, note: "Done", release: true }, asBuilder);
      // A mark of the owner's only says who checks it.
      const second = { id: crypto.randomUUID(), title: "It ticks" };
      b.act({ type: "return", id: part, request: b.deliver(part), note: "Ticks", bug: second });
      b.act({ type: "ownerCheck", id: second.id, on: true });
      claim(b, second.id);
      // Nothing else there is begun, nor what they file there themselves.
      const own = b.act(step("Order a new one", part));
      for (const other of [idle, own])
        expect(refusal(() => claim(b, other)).reason, where).toBe("forbidden");
    }
});

test("when the owner goes on with something in triage, that accepts it", () => {
  const starts: [string, (b: Bench, id: string) => unknown][] = [
    ["by hand", (b, id) => b.move(id, { stage: "Doing" })],
    ["straight to Done", (b, id) => b.move(id, { stage: "Done" })],
    [
      "with Take over",
      (b, id) => b.act({ type: "claim", id, worker: { kind: "Human", name: "Alex" } }),
    ],
  ];
  for (const [how, start] of starts)
    for (const put of [undefined, "park", "drop", "merge"] as const) {
      const b = at("delegated");
      const target = b.act(issue("Quiet the power supply"));
      const id = report(b, "Hum");
      if (put) triage(b, id, { outcome: put, ...(put === "merge" ? { into: target } : {}) }, owner);
      start(b, id);
      expect(b.item(id).suggestion, `${how}, ${put}`).toBe("accepted");
      expect(b.item(id), `${how}, ${put}`).not.toHaveProperty("into");
      expect(trailOf(b.state.p, id)?.answer).toMatchObject({
        outcome: "accept",
        by: { actor: "Owner" },
      });
    }
  // Also under another entry, where nothing else is accepted, and an agent can go on with it.
  const under = at();
  const outer = report(under, "Hiss");
  const inner = report(under, "Hum", { parent: outer });
  expect(refusal(() => triage(under, inner, { outcome: "accept" }, owner)).reason).toBe("invalid");
  under.move(inner, { stage: "Doing" });
  expect(under.item(inner)).toMatchObject({ suggestion: "accepted", parent: outer });
  claim(under, inner);
  under.act(step("Measure it", inner), asBuilder);
  // So does their answer to a check of work that began before.
  for (const type of ["close", "return"] as const) {
    const b = at();
    const id = report(b, "Hum");
    const request = b.early(id, () => b.deliver(id));
    expect(stands(b, id)).toEqual(["open", "Review", "Later"]);
    b.act({ type, id, note: "Looked", request } as WorkInput);
    expect(b.item(id).suggestion).toBe("accepted");
  }
  // And to a spot check of what an agent closed, or when they take over what one let go of.
  const old = at("delegated");
  const [closed, held] = [report(old, "Click"), report(old, "Hiss")];
  old.early(closed, () => old.deliver(closed));
  old.state.pick = true;
  old.act({ type: "close", id: closed, note: "Tests pass" }, asCoordinator);
  old.early(held, () => {
    claim(old, held);
    old.act({ type: "release", id: held }, asBuilder);
  });
  expect(old.item(held).stage).toBe("Doing");
  const request = spotOn(old.state.p, closed)?.id;
  old.act({ type: "close", id: closed, note: "Looked", request } as WorkInput);
  const over = { kind: "Human", name: "Alex" } as const;
  old.act({ type: "claim", id: held, worker: over });
  for (const [id, stage] of [
    [closed, "Done"],
    [held, "Doing"],
  ] as const)
    expect(old.item(id)).toMatchObject({ suggestion: "accepted", stage });
  // Nothing else does: a word, a hold, or an edit that leaves it in To do.
  const b = at();
  const id = report(b, "Hum");
  b.act({ type: "comment", id, note: "On batteries?" });
  b.act({ type: "hold", id, reason: "Not yet" });
  b.act({ type: "unhold", id });
  b.move(id, { title: "Hum at 50 Hz", lane: "Now" });
  expect(b.item(id).suggestion).toBe("open");
  // Planned work that was put away stays put away, as before.
  const planned = b.act(issue("Label the box"));
  b.act({ type: "dismiss", id: planned });
  b.move(planned, { stage: "Doing" });
  expect(b.item(planned).suggestion).toBe("dismissed");
});

test("the owner's answer ends whatever was going on, in the same write", () => {
  const calls = [{ outcome: "park" }, { outcome: "drop" }] as const;
  for (const call of calls) {
    // A check, in Review.
    const b = at();
    const id = report(b, "Hum");
    const request = b.early(id, () => b.deliver(id));
    const { revision } = b.state.p;
    triage(b, id, call, owner);
    expect(b.state.p.revision).toBe(revision + 1);
    expect(b.request(request).resolution).toMatchObject({
      outcome: "ended",
      why: "moved",
      by: { actor: "Owner" },
    });
    expect(openOn(b.state.p, id)).toEqual([]);
    expect(b.item(id)).toMatchObject({ stage: "To do", lease: null });
    expect(b.item(id)).not.toHaveProperty("check");
  }
  // Accepted from there it stays where it is, and so does its check.
  const b = at("delegated");
  const id = report(b, "Hum");
  const request = b.early(id, () => b.deliver(id));
  b.act({ type: "accept", id });
  expect(stands(b, id)).toEqual(["accepted", "Review", "Later"]);
  expect(openOn(b.state.p, id).map((r) => r.id)).toEqual([request]);
  // A spot check of finished work ends when they put that away. Accepted, it stays.
  for (const [outcome, ended] of [
    ["drop", true],
    ["accept", false],
  ] as const) {
    const other = report(b, "Click");
    b.early(other, () => b.deliver(other));
    b.state.pick = true;
    b.act({ type: "close", id: other, note: "Tests pass" }, asCoordinator);
    b.state.pick = false;
    const spot = spotOn(b.state.p, other);
    expect(spot).toBeDefined();
    triage(b, other, { outcome }, owner);
    expect(b.item(other).stage).toBe("Done");
    expect(!!b.request(spot?.id as string).resolution).toBe(ended);
  }
  // Not over a claim an agent still has.
  const held = report(b, "Hiss");
  b.early(held, () => claim(b, held));
  for (const write of [
    () => triage(b, held, { outcome: "park" }, owner),
    () => b.act({ type: "accept", id: held }),
    () => b.act({ type: "dismiss", id: held }),
  ])
    expect(refusal(write)).toEqual(no(triageWords.claimed, "claimed"));
});

test("the owner accepts nothing where nobody would work on it, by Accept either", () => {
  const b = at("delegated");
  const outer = bug(b, "The sound is off");
  const inner = report(b, "Hum", { parent: outer });
  const accept = () => b.act({ type: "accept", id: inner });
  const why =
    "PS-1, which this is under, isn't planned yet. Decide on that first, or put this somewhere else.";
  expect(refusal(accept)).toEqual(no(why, "invalid"));
  // Moved somewhere else, or once that is accepted, it goes through.
  b.act({ type: "accept", id: outer });
  accept();
  expect(b.item(inner).suggestion).toBe("accepted");
});

test("the owner's accept and dismiss answer in triage, and restore planned work as before", () => {
  const b = at("delegated");
  const target = b.act(issue("Quiet the power supply"));
  const id = report(b, "Hum");
  b.act({ type: "dismiss", id });
  expect([last(b)?.work?.type, ...stands(b, id)]).toEqual([
    "dismiss",
    "dismissed",
    "To do",
    "Later",
  ]);
  b.act({ type: "accept", id });
  // Restored it is planned where it was, and accepted from triage or from what is parked in Next.
  expect([last(b)?.work?.type, ...stands(b, id)]).toEqual(["accept", "accepted", "To do", "Later"]);
  // One that was merged stands by itself again, and one that was parked can be put away.
  const [merged, parked] = [report(b, "Click"), report(b, "Hiss")];
  triage(b, merged, { outcome: "merge", into: target });
  b.act({ type: "accept", id: merged });
  expect(b.item(merged)).not.toHaveProperty("into");
  triage(b, parked, { outcome: "park" });
  b.act({ type: "dismiss", id: parked });
  expect(b.item(parked).suggestion).toBe("dismissed");
  expect(refusal(() => b.act({ type: "dismiss", id: parked }))).toEqual({ reason: "invalid" });
  const idea = b.act(issue("A voice", {}, { suggest: "park" }));
  for (const [one, lane] of [
    [parked, "Later"],
    [idea, "Next"],
    [report(b, "Pop"), "Next"],
  ] as const) {
    b.act({ type: "accept", id: one });
    expect(stands(b, one)).toEqual(["accepted", "To do", lane]);
  }
  // Planned work comes back to where it was.
  const planned = b.act(issue("Label the box", { lane: "Now" }));
  b.act({ type: "dismiss", id: planned });
  b.act({ type: "accept", id: planned });
  expect(stands(b, planned)).toEqual(["accepted", "To do", "Now"]);
  for (const type of ["accept", "dismiss"] as const) {
    b.move(planned, { stage: "Doing" });
    expect(refusal(() => b.act({ type, id: planned }))).toEqual({ reason: "invalid" });
  }
});

test("an agent restores planned work an agent put away, and nothing the owner did", () => {
  const b = at("delegated");
  const id = b.act(issue("Label the box"));
  const restore = () => b.act({ type: "accept", id }, asCoordinator);
  b.act({ type: "dismiss", id }, asBuilder);
  restore();
  b.act({ type: "dismiss", id });
  b.act({ type: "comment", id, note: "It came in the box" }, asBuilder);
  expect(refusal(restore)).toEqual(no(triageWords.ownersAway));
  // The last time counts, and the owner restores either.
  b.act({ type: "accept", id });
  b.act({ type: "dismiss", id }, asBuilder);
  restore();
  // A step of its own that the owner put away too.
  const task = b.act(step("Print it", id), asBuilder);
  b.act({ type: "dismiss", id: task });
  expect(refusal(() => b.act({ type: "accept", id: task }, asBuilder))).toEqual(
    no(triageWords.ownersAway),
  );
});

test("no agent puts away planned work with something of the owner's in it", () => {
  for (const one of ["checkpoints", "delegated"] as const) {
    const b = at(one);
    const dismiss = (id: string) => () => b.act({ type: "dismiss", id }, asCoordinator);
    // Their bug, once a coordinator accepted it, and one that was a priority from the start.
    const mine = bug(b, "Hum");
    triage(b, mine, { outcome: "accept" });
    expect(b.item(mine).suggestion).toBe("accepted");
    expect(refusal(dismiss(mine))).toEqual(no(ownersWords.reported));
    const first = b.act(issue("Sparks", {}, { first: true }));
    expect(refusal(dismiss(first))).toEqual(no(ownersWords.reported));
    // What they accepted, and work with a bug of theirs in it, or something they merged.
    const taken = report(b, "Click");
    b.act({ type: "accept", id: taken });
    expect(refusal(dismiss(taken))).toEqual(no(ownersWords.accepted));
    const [holds, theirs] = [b.act(issue("Quiet it")), b.act(issue("Fit a filter"))];
    triage(b, bug(b, "Buzz"), { outcome: "merge", into: holds });
    triage(b, report(b, "Hiss"), { outcome: "merge", into: theirs }, owner);
    for (const id of [holds, theirs]) expect(refusal(dismiss(id))).toEqual(no(ownersWords.merged));
    for (const id of [mine, first, taken, holds, theirs])
      expect(b.item(id).suggestion).not.toBe("dismissed");
    // The rest keeps its rules: work the owner planned, and a report an agent accepted.
    dismiss(b.act(issue("Label the box")))();
    if (one === "delegated") {
      const pop = report(b, "Pop");
      triage(b, pop, { outcome: "accept" });
      dismiss(pop)();
      // Put away since, it was planned work, so it is restored and not put back in triage.
      b.act({ type: "accept", id: pop }, asCoordinator);
    }
    // The owner puts away any of it.
    for (const id of [mine, first, taken, holds, theirs]) b.act({ type: "dismiss", id });
  }
});

test("a bug the owner needs first is planned at once and stands first in the backlog", () => {
  const b = at("delegated");
  const [one, two] = [b.act(issue("One", { lane: "Now" })), b.act(issue("Two"))];
  b.act({ type: "order", ids: [two, one] });
  const { revision } = b.state.p;
  const id = b.act(issue("Sparks", { lane: "Later" }, { first: true }));
  // One write of two entries, the bug's own last.
  expect(b.state.p.revision).toBe(revision + 2);
  expect(b.state.p.history.slice(-2).map((e) => [e.actor, e.revision, e.work?.type])).toEqual([
    ["Owner", revision + 1, "order"],
    ["Owner", revision + 2, "create"],
  ]);
  expect(b.item(id)).toMatchObject({ lane: "Now", origin: "report", revision: revision + 2 });
  expect(b.item(id)).not.toHaveProperty("suggestion");
  expect(nextUpOrder(b.state.p)).toEqual([id, two, one]);
  const next = () => focus(b.state.p, () => 0).nextUp.map((i) => i.id);
  expect(next()).toEqual([id, two, one]);
  // The next one goes above it, and it is no entry, so an agent can take it at once.
  const again = b.act(issue("Smoke", {}, { first: true }));
  expect(next().slice(0, 2)).toEqual([again, id]);
  claim(b, again);
  expect(ownersBug(b.state.p, b.item(again))).toBe(true);
  // With no order yet, it is the order. A full one drops its last.
  const c = at();
  const ids = Array.from({ length: orderMost }, (_, n) => c.act(issue(`Work ${n}`)));
  expect(nextUpOrder(c.state.p)).toEqual([]);
  c.act({ type: "order", ids });
  const top = c.act(issue("Sparks", {}, { first: true }));
  expect(nextUpOrder(c.state.p)).toEqual([top, ...ids.slice(0, -1)]);
});

test("only the owner marks a bug as first or parks something from the start", () => {
  const b = at("delegated");
  for (const as of [asBuilder, asCoordinator]) {
    expect(refusal(() => b.act(issue("Sparks", {}, { first: true }), as))).toMatchObject(
      no(
        "Only the owner puts a bug first in the backlog. Send it to triage with issue, and say there how urgent it is.",
      ),
    );
    expect(refusal(() => b.act(issue("A voice", {}, { suggest: "park" }), as))).toEqual(
      no("Only the owner parks something from the start. Send it to triage with suggest: true."),
    );
  }
  // What doesn't go together with it, also from the owner.
  for (const [more, extra] of [
    [{}, { suggest: true }],
    [{}, { suggest: "park" }],
    [{}, { origin: "idea" }],
    [{}, { creator: builder }],
    [{ kind: "Epic" }, {}],
    [{ stage: "Doing" }, {}],
  ] as const)
    expect(refusal(() => b.act(issue("Sparks", more, { first: true, ...extra })))).toEqual({
      reason: "invalid",
    });
  b.act(issue("Sparks", {}, { first: true, origin: "report" }));
  // An idea the owner keeps for later never waits, and is theirs to take in.
  const idea = b.act(issue("A voice", { lane: "Now" }, { suggest: "park", origin: "idea" }));
  expect(stands(b, idea)).toEqual(["parked", "To do", "Later"]);
  expect(refusal(() => triage(b, idea, { outcome: "accept" }))).toEqual(
    no(answeredWords(b.state.p, b.item(idea)), "invalid"),
  );
  triage(b, idea, { outcome: "accept" }, owner);
  expect(stands(b, idea)).toEqual(["accepted", "To do", "Next"]);
});

test("an agent says report or idea only of what waits in triage, and that never makes it the owner's bug", () => {
  const b = at("delegated");
  const why =
    "origin goes with suggest. It says whether what waits in triage is a report or an idea.";
  const planned = b.act(issue("Quiet the power supply"));
  for (const origin of ["report", "idea"] as const)
    for (const action of [
      issue("Hum", {}, { origin }),
      issue("Hum", { kind: "Epic" }, { origin }),
      step("Hum", planned, {}, { origin }),
    ])
      for (const as of [asBuilder, asCoordinator])
        expect(refusal(() => b.act(action, as))).toEqual(no(why, "invalid"));
  // With it, who reported it comes from the entry, whatever the agent says of itself.
  for (const extra of [{}, { creator: { kind: "Human", name: "Alex" } }]) {
    const id = report(b, "Hum", {}, asBuilder, extra);
    expect(b.item(id).origin).toBe("report");
    expect(ownersBug(b.state.p, b.item(id))).toBe(false);
    expect(trailOf(b.state.p, id)?.by).toMatchObject({ agent: "Builder", session: "build" });
    // So another agent may drop it, which it never may with a bug of the owner's.
    triage(b, id, { outcome: "drop" });
    expect(b.item(id).suggestion).toBe("dismissed");
  }
  // The owner says it of what they plan as well.
  expect(b.item(b.act(issue("Hum", {}, { origin: "report" }))).origin).toBe("report");
});

test("a requirement made from something in triage is its answer", () => {
  const from = (id: string) => ({ from: { type: "item", id } });
  for (const parked of [false, true]) {
    const b = at("delegated");
    const id = report(b, "Quiet when idle");
    if (parked) triage(b, id, { outcome: "park" }, owner);
    const { revision } = b.state.p;
    const need = b.need("Quiet when idle", {});
    expect(b.state.p.revision).toBe(revision + 1);
    const made = b.act({
      type: "requirement",
      fields: { title: "Silent when idle" },
      ...from(id),
    } as WorkInput);
    expect(b.state.p.revision).toBe(revision + 3);
    expect(b.state.p.history.slice(-2).map((e) => [e.revision, e.work?.type])).toEqual([
      [revision + 2, "triage"],
      [revision + 3, "requirement"],
    ]);
    expect(b.record(made)).toMatchObject({ revision: revision + 3, from: { type: "item", id } });
    expect(b.item(id)).toMatchObject({
      suggestion: "dismissed",
      into: { type: "requirement", id: made },
      revision: revision + 2,
    });
    expect(trailOf(b.state.p, id)?.answer).toMatchObject({
      outcome: "accept",
      by: { actor: "Owner" },
    });
    expect(b.view(need).status).toBe("accepted");
    // It is no work any more, and the owner can still put it back: in triage, or as the idea it was.
    expect(refusal(() => claim(b, id)).why).toMatch(/^This was put away from triage/);
    triage(b, id, { outcome: "back" }, owner);
    expect(b.item(id).suggestion).toBe(parked ? "parked" : "open");
  }
  // One that was begun has its check ended, and somebody at work on it comes first.
  const b = at();
  const id = report(b, "Hum");
  b.early(id, () => claim(b, id));
  const make = () =>
    b.act({ type: "requirement", fields: { title: "No hum" }, ...from(id) } as WorkInput);
  expect(refusal(make)).toEqual(no(triageWords.claimed, "claimed"));
  b.act({ type: "review", id, note: "Ready", release: true }, asBuilder);
  const [check] = openOn(b.state.p, id);
  make();
  expect(b.request(check?.id as string).resolution).toMatchObject({
    outcome: "ended",
    why: "moved",
  });
  expect(b.item(id)).toMatchObject({ stage: "To do", lease: null });
  expect(b.item(id)).not.toHaveProperty("check");
  // Made from planned work, or from what was dropped, it changes nothing there.
  const [planned, dropped] = [b.act(issue("Label it")), report(b, "Click")];
  triage(b, dropped, { outcome: "drop" }, owner);
  for (const one of [planned, dropped]) {
    const [was, before] = [b.item(one), b.state.p.revision];
    b.act({ type: "requirement", fields: { title: `From ${one}` }, ...from(one) } as WorkInput);
    expect(b.state.p.revision).toBe(before + 1);
    expect(b.item(one)).toEqual(was);
  }
});

test("links count once a report is accepted, and stay an agent's when an agent accepts it", () => {
  const b = at("delegated");
  const need = b.need("Stay in tune");
  const piece = b.act(issue("Trim it", {}, { cites: [need] }));
  const isLast = () => finishes(b.state.p, piece).length === 1;
  const row = (id: string) => linkedRows(b.state.p, b.view(need)).find((r) => r.item.id === id)?.by;
  const id = report(b, "It drifts", {}, asBuilder, { cites: [need] });
  expect([b.view(need).work, isLast()]).toEqual([[piece], true]);
  // Accepted by a coordinator it counts, and never hides the last piece from the owner.
  triage(b, id, { outcome: "accept" });
  expect([b.view(need).work, b.view(need).byAgent, isLast()]).toEqual([[piece, id], [id], true]);
  expect(row(id)).toEqual({ did: "Added to the plan", agent: "Coordinator" });
  b.deliver(piece);
  expect(
    refusal(() => b.act({ type: "close", id: piece, note: "Fine" }, asCoordinator)).why,
  ).toMatch(/^This may be the last piece of PS-R1/);
  // The owner makes it theirs by adding the link, as they do any other.
  b.cite(id, [need]);
  expect(isLast()).toBe(false);
  // When they accept or start one themselves, its links are theirs with it.
  for (const take of [
    (one: string) => b.act({ type: "accept", id: one }),
    (one: string) => triage(b, one, { outcome: "accept" }, owner),
    (one: string) => b.move(one, { stage: "Doing" }),
  ]) {
    const other = report(b, "It drifts", {}, asBuilder, { cites: [need] });
    take(other);
    expect(b.view(need).byAgent).not.toContain(other);
  }
  // A link the owner made on their own bug stays theirs when an agent accepts that.
  const mine = bug(b, "It drifts when cold", {}, { cites: [need] });
  triage(b, mine, { outcome: "accept" });
  expect(b.view(need).byAgent).not.toContain(mine);
  // One an agent added to it stays that agent's.
  const other = b.need("Start fast");
  const both = bug(b, "It starts late", {}, { cites: [need] });
  b.cite(both, [other], asBuilder);
  triage(b, both, { outcome: "accept" });
  expect(b.view(need).byAgent).not.toContain(both);
  expect(b.view(other).playedBy?.get(both)).toEqual({ agent: "Builder", how: "linked" });
  // Merged, parked or dropped, links count for nothing, and the other work doesn't get them.
  const [merged, into] = [
    report(b, "It drifts when warm", {}, asBuilder, { cites: [need] }),
    b.act(issue("Shield it")),
  ];
  triage(b, merged, { outcome: "merge", into });
  expect(b.view(need).others).toContain(merged);
  expect(b.item(into).cites).toBeUndefined();
});

test("work that waited for something merged waits for what that went into", () => {
  const b = at("delegated");
  const target = b.act(issue("Quiet the power supply"));
  const id = report(b, "Hum");
  const later = b.act(issue("Record a demo", { dependencies: [id] }));
  triage(b, id, { outcome: "merge", into: target });
  const waits = () => blockedBy(b.item(later), items(b));
  expect(waits()).toEqual([id]);
  expect(refusal(() => claim(b, later)).reason).toBe("blocked");
  // A merge writes nothing on the other work, and what it waits for is still listed as it was.
  expect(b.item(target).revision).toBeLessThan(b.item(id).revision);
  b.move(target, { stage: "Done" });
  expect(waits()).toEqual([]);
  claim(b, later);
  expect(b.item(later).dependencies).toEqual([id]);
});

test("two agents' work never waits for each other by way of a merge", () => {
  const b = at("delegated");
  const [first, second] = ["Wind the coil", "Test the coil"].map((title) =>
    b.act(issue(title)),
  ) as [string, string];
  const id = report(b, "Hum");
  triage(b, id, { outcome: "merge", into: first });
  b.move(first, { dependencies: [second] }, asBuilder);
  const waits = () => b.move(second, { dependencies: [id] }, asBuilder);
  expect(refusal(waits)).toEqual({ reason: "cycle" });
  // Nor by way of other work, or when both are said at once.
  const between = b.act(issue("Ship the coil", { dependencies: [id] }));
  expect(refusal(() => b.move(second, { dependencies: [between] }))).toEqual({ reason: "cycle" });
  // What is in some work is never what that waits for.
  b.move(first, { dependencies: [id] }, asBuilder);
  expect(blockedBy(b.item(first), items(b))).toEqual([]);
  claim(b, first);
  waits();
  expect(blockedBy(b.item(second), items(b))).toEqual([id]);

  // Nor by way of an entry that is planned only afterwards, whatever became of it until then.
  for (const put of [undefined, "park", "drop"] as const) {
    const c = at("delegated");
    const work = c.act(issue("Wind the coil"));
    const hum = report(c, "Hum");
    const entry = report(c, "Hiss", { dependencies: [hum] });
    if (put) triage(c, entry, { outcome: put });
    c.move(work, { dependencies: [entry] }, asBuilder);
    triage(c, hum, { outcome: "merge", into: work });
    expect(c.item(hum).suggestion, put).toBe("open");
    expect(last(c)?.work, put).toMatchObject({ triage: { advice: true, left: true } });
    // What was only put away comes back all the same. Work waits for it as it did.
    if (put) triage(c, entry, { outcome: "back" });
    expect(c.item(entry).suggestion, put).toBe("open");
    // Without that in between it is merged.
    c.move(work, { dependencies: [] }, asBuilder);
    const pop = report(c, "Pop");
    report(c, "Click", { dependencies: [pop] });
    triage(c, pop, { outcome: "merge", into: work });
    expect(c.item(pop).suggestion, put).toBe("dismissed");
  }

  // Nor when that was merged somewhere else and comes back, whichever is said first.
  for (const first of ["merge", "wait"]) {
    const c = at("delegated");
    const [work, other] = [c.act(issue("Wind the coil")), c.act(issue("Test the coil"))];
    const hum = report(c, "Hum");
    const entry = report(c, "Hiss", { dependencies: [hum] });
    triage(c, entry, { outcome: "merge", into: other });
    const into = () => triage(c, hum, { outcome: "merge", into: work });
    const wait = () => c.move(work, { dependencies: [entry] }, asBuilder);
    for (const go of first === "merge" ? [into, wait] : [wait, into]) go();
    const back = () => triage(c, entry, { outcome: "back" });
    expect(refusal(back), first).toEqual(no(triageWords.holdsBack));
    // What is finished waits for nothing.
    if (first === "merge") c.move(work, { dependencies: [] }, asBuilder);
    else for (const id of [other, work]) c.move(id, { stage: "Done" });
    back();
    expect(c.item(entry).suggestion, first).toBe("open");
  }

  // The owner may merge into what waits for it, and gets a circle that every other write of the
  // same work leaves alone, and that taking away what is waited for ends.
  const late = report(b, "Hiss");
  const [a, z] = [b.act(issue("Cut the case", { dependencies: [late] })), b.act(issue("Paint it"))];
  b.move(z, { dependencies: [a] });
  triage(b, late, { outcome: "merge", into: z }, owner);
  b.move(a, { title: "Cut the case to size" }, asBuilder);
  b.act({ type: "comment", id: a, note: "In oak" }, asBuilder);
  expect([a, z].map((one) => blockedBy(b.item(one), items(b)).length)).toEqual([1, 1]);
  b.move(a, { dependencies: [] }, asBuilder);
  claim(b, a);
});

test("a bug a check found goes to a check of its own once something was merged into it", () => {
  for (const one of levels.slice(1)) {
    const b = at(one);
    const id = b.act(issue("Trim the oscillator"));
    const failed = (title: string) => {
      const bug = { id: crypto.randomUUID(), title };
      b.act({ type: "return", id, request: b.deliver(id), note: title, bug });
      return bug.id;
    };
    const send = (work: string) => {
      claim(b, work, asCoordinator);
      b.act({ type: "review", id: work, note: "Fixed", release: true }, asCoordinator);
      return b.item(work).stage;
    };
    const closes = (work: string) => closesItself(b.state.p, b.item(work), items(b), goesBy());
    const plain = failed("It drifts");
    const with1 = failed("Still hums");
    expect([plain, with1].map(closes), one).toEqual([true, true]);
    // One agent alone, with a bug of the owner's.
    const theirs = bug(b, "The left side hums");
    triage(b, theirs, { outcome: "merge", into: with1 });
    expect(b.item(theirs).into?.id).toBe(with1);
    expect([plain, with1].map(closes), one).toEqual([true, false]);
    expect([plain, with1].map(send), one).toEqual(["Done", "Review"]);
    expect(
      openOn(b.state.p, with1).map((r) => r.kind),
      one,
    ).toEqual(["verify"]);
  }
});

test("only who reported something rewrites it, and only while it waits", () => {
  const b = at("delegated");
  const id = report(b, "Hum");
  const word = (as: As) => () => b.move(id, { title: "Hum at 50 Hz" }, as);
  expect(refusal(word(asCoordinator))).toEqual(no(triageWords.text));
  expect(refusal(() => b.move(id, { description: "Louder" }, asCoordinator))).toEqual(
    no(triageWords.text),
  );
  b.move(id, { priority: "High" }, asCoordinator);
  word(asBuilder)();
  triage(b, id, { leave: true });
  expect(refusal(() => b.move(id, { title: "Hum" }, asBuilder))).toEqual(
    no(triageWords.textTheirs),
  );
  b.move(id, { title: "The hum" });
  triage(b, id, { outcome: "park" }, owner);
  expect(refusal(() => b.move(id, { title: "Hum" }, asBuilder))).toEqual(
    no(triageWords.textParked),
  );
  triage(b, id, { outcome: "drop" }, owner);
  expect(refusal(() => b.move(id, { title: "Hum" }, asBuilder))).toEqual(no(triageWords.textAway));
  // Planned, it is as any other work.
  b.act({ type: "accept", id });
  b.move(id, { title: "Hum" }, asCoordinator);
});

test("what is parked counts as put away wherever a write looks at that", () => {
  const b = at();
  const need = b.need("Stay in tune");
  const area = b.act({ ...epic("Tuning"), suggest: "park" } as WorkInput);
  // No agent links it to a requirement, and no requirement or new bug goes under it.
  const id = report(b, "It drifts");
  triage(b, id, { outcome: "park" }, owner);
  expect(refusal(() => b.cite(id, [need], asCoordinator)).why).toMatch(
    /^An agent links only open work/,
  );
  expect(refusal(() => b.need("Sound", { capability: area })).reason).toBe("invalid");
  b.act({ type: "accept", id: area });
  b.change(need, { capability: area });
  const done = b.act(issue("Trim it", { stage: "Done" }, { cites: [need] }));
  expect(b.item(done).stage).toBe("Done");
  b.act({ type: "dismiss", id: area });
  // As one wrote before B64 can be: an epic that was in triage once and is parked now.
  const idea = b.act({ ...epic("Lights"), suggest: "park" } as WorkInput);
  b.act({ type: "accept", id: idea });
  b.change(need, { capability: idea });
  b.act({ type: "dismiss", id: idea });
  const bugId = crypto.randomUUID();
  b.verify([{ id: need, met: false }], [], {
    note: "It drifts",
    bug: { id: bugId, title: "Drifts" },
  });
  expect(b.item(bugId).parent).toBeNull();
  // A step under parked work can't report a problem nobody would see.
  const work = report(b, "Hiss");
  const task = b.early(work, () => {
    const made = b.act(step("Measure it", work), asBuilder);
    claim(b, made);
    return made;
  });
  triage(b, work, { outcome: "park" }, owner);
  const review = { type: "review", id: task, note: "Done", concerns: ["security"] };
  expect(refusal(() => b.act(review as WorkInput, asBuilder)).why).toMatch(
    /above this was parked, so the owner wouldn't see this problem/,
  );
});

test("a plan and a go-ahead end when the work goes back to triage", () => {
  for (const answered of [false, true]) {
    const b = at("hands-on");
    const id = report(b, "Hum");
    b.act({ type: "accept", id });
    const decide = planAsk("Fit a coil", "It hums.");
    const plan = b.act({ type: "ask", id, kind: "decide", decide } as WorkInput, asBuilder);
    const go = { type: "answer", id, request: plan, outcome: "answered" } as const;
    if (answered) b.act({ ...go, choice: planChoice.go });
    triage(b, id, { outcome: "back" }, owner);
    if (!answered)
      expect(b.request(plan).resolution).toMatchObject({
        outcome: "ended",
        why: "closed",
        by: { actor: "Owner" },
      });
    // Parked on the way or not, it needs a new one once it is taken in again.
    if (answered) triage(b, id, { outcome: "park" }, owner);
    b.act({ type: "accept", id });
    expect(refusal(() => claim(b, id)).why).toMatch(
      answered ? /^The owner said go ahead for PS-1, but/ : /^The owner approves plans here first/,
    );
    if (answered)
      expect(planSettled(b.state.p, b.request(plan))).toBe(
        "You approved this plan, but you've put PS-1 back with the new ones since.",
      );
  }
});

test("the feed says whom each report waits for, and what becomes of it", () => {
  const b = at("delegated");
  const target = b.act(issue("Quiet the power supply"));
  const [id, idea, other] = [
    report(b, "Hum"),
    b.act(issue("A voice", {}, { suggest: true, origin: "idea" })),
    report(b, "Click"),
  ] as [string, string, string];
  const events = (about: string, connected = true) =>
    feedNow(b.state.p, goesBy(), thereWhen(connected))
      .filter((e) => e.about === about)
      .map((e) => [e.type, e.kind, e.state, e.to]);
  // A coordinator's to decide it waits on nobody in particular, and without one on the owner.
  expect(events(id)).toEqual([["create", "decision", "waiting", null]]);
  expect(events(id, false)).toEqual([["create", "decision", "waiting", "owner"]]);
  expect(events(idea)).toEqual([["create", "decision", "waiting", "owner"]]);
  // Advice waits on nobody and ends nothing. Left to the owner, it waits for them alone.
  triage(b, id, { outcome: "drop" }, { ...asCoordinator, full: false });
  triage(b, id, { leave: true });
  expect(events(id)).toEqual([
    ["create", "decision", "settled", "owner"],
    ["triage", "decision", "info", null],
    ["triage", "decision", "waiting", "owner"],
  ]);
  // Any answer ends it, and put back it waits anew: for the owner after an agent's answer.
  triage(b, id, { outcome: "merge", into: target }, owner);
  expect(events(id).slice(-2)).toEqual([
    ["triage", "decision", "settled", "owner"],
    ["triage", "decision", "info", null],
  ]);
  triage(b, other, { outcome: "park" });
  triage(b, other, { outcome: "back" });
  expect(events(other)).toEqual([
    ["create", "decision", "settled", "owner"],
    ["triage", "decision", "info", null],
    ["triage", "decision", "waiting", null],
  ]);
  // Who settled the wait is on it.
  const [first] = feedNow(b.state.p, goesBy(), another).filter((e) => e.about === other);
  expect(first?.settled).toMatchObject({ type: "triage", by: "Coordinator (agent, lead)" });
  // The owner starting it ends the wait as well.
  b.move(other, { stage: "Doing" });
  expect(events(other)[2]?.[2]).toBe("settled");
  // An answer that waits for the agent that asked is over once the work goes back to triage.
  b.act({ type: "accept", id });
  const decide = { question: "Coil or filter?", options: [], fallback: "The coil" };
  const request = b.act({ type: "ask", id, kind: "decide", decide } as WorkInput, asBuilder);
  const decision = { id: crypto.randomUUID() };
  b.act({ type: "answer", id, request, outcome: "answered", note: "The coil", decision });
  expect(events(id).at(-1)).toEqual(["answer", "decision", "waiting", "Builder"]);
  triage(b, id, { outcome: "back" }, owner);
  expect(events(id).at(-2)).toEqual(["answer", "decision", "settled", "Builder"]);
});

/** A catalog in memory with one Delegated project, and what the app and its agents do in it. */
async function hub(connected = true) {
  const store = await openCatalog(
    ":memory:",
    undefined,
    () => connected,
    undefined,
    () => thereWhen(connected) ?? [],
  );
  const p = store.save({
    version: 2,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    fields: { title: "Pocket Synth", key: "PS" },
  });
  const get = () => store.get(p.id) as Project;
  const cmd = (action: object, requestId: string = crypto.randomUUID()) => ({
    projectId: p.id,
    requestId,
    expectedRevision: get().revision,
    action,
  });
  const act = (action: object, as: As = owner) => {
    const one = cmd(action);
    store.work(one, as.client, as.agent, undefined, undefined, as.full);
    return one.requestId;
  };
  const item = (id: string) => workspace(get()).items.get(id) as Item;
  act({ type: "level", level: "delegated" });
  return { store, p, get, cmd, act, item };
}

test("full access is what settles, and a call that doesn't say so only advises", async () => {
  const h = await hub();
  const ask = (as: As) => {
    const id = h.act(issue("Hum", {}, { suggest: true, origin: "report" }), asBuilder);
    h.act({ type: "triage", id, outcome: "accept", note: "Yes" }, as);
    return h.item(id).suggestion;
  };
  expect(ask(asCoordinator)).toBe("accepted");
  expect(ask({ ...asCoordinator, full: false })).toBe("open");
  expect(ask({ client: "c/lead", agent: "Coordinator" })).toBe("open");
  // The app's own way for an agent is only for full access, and the owner's window is no agent.
  const caller: Caller = { client: "c/lead", holder: "c/lead", name: "Coordinator" } as Caller;
  const id = h.act(issue("Hum", {}, { suggest: true, origin: "report" }), asBuilder);
  const drop = { type: "triage", id, outcome: "drop", note: "A loose jack" };
  expect(workReply(h.store, caller, h.cmd(drop))).toMatchObject({ ok: true });
  expect(h.item(id).suggestion).toBe("dismissed");
  expect(h.get().history.at(-1)).toMatchObject({ actor: "Agent", agent: "Coordinator" });
  h.store.close();
});

test("the feed an agent reads goes by whether somebody with full access is there", async () => {
  for (const connected of [true, false]) {
    const h = await hub(connected);
    const id = h.act(issue("Hum", {}, { suggest: true, origin: "report" }), asBuilder);
    const reply = dispatch(
      h.store,
      {
        client: "c/lead",
        projectId: h.p.id,
        write: true,
        full: true,
        name: "Coordinator",
      } as never,
      {
        schemaVersion: 1,
        requestId: crypto.randomUUID(),
        operation: "feed",
        payload: { waiting: true },
      },
    ) as { events: { id: string; to: string | null }[] };
    expect(reply.events.map((e) => [e.id, e.to])).toEqual([[id, connected ? null : "owner"]]);
    expect(
      decides(h.get(), h.item(id), workspace(h.get()).items, goesBy(), thereWhen(connected)),
    ).toBe(connected ? "coordinator" : "owner");
    h.store.close();
  }
});

test("what follows some work isn't ready while it is under something in triage", async () => {
  const h = await hub();
  const id = h.act(issue("Hum", {}, { suggest: true, origin: "report" }), asBuilder);
  const next = h.act(step("Order the parts", id));
  const work = h.act(issue("Quiet the power supply"));
  const session = h.act({
    type: "session",
    action: {
      type: "start",
      objectives: ["Ship it"],
      coordinator: null,
      timeZone: "UTC",
      length: { type: "minutes", minutes: 120 },
    },
  });
  const terms = { session, objective: "Fit it", verification: "It turns", minutes: 60 };
  const to = { kind: "Agent", name: "Builder" };
  h.act({ type: "assign", id: work, to, was: null, terms: { ...terms, followUp: next } });
  const ready = () => {
    const grant = { client: "g/build", projectId: h.p.id, write: true, name: "Builder" };
    const call = { schemaVersion: 1, requestId: crypto.randomUUID(), operation: "inspect" };
    const reply = dispatch(h.store, grant as never, { ...call, payload: { id: work } });
    return (reply as { assignment: { followUp: { ready: boolean } } }).assignment.followUp.ready;
  };
  expect(ready()).toBe(false);
  h.act({ type: "accept", id });
  expect(ready()).toBe(true);
  h.store.close();
});

test("a priority bug is saved with its pictures and stands first, in one write", async () => {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), "hub-first-")));
  const h = await hub();
  mkdirSync(join(home, "profile"));
  const root = evaluationRoot(home, "Project Hub");
  const desk = pictureDesk({ root, catalog: h.store, now: () => Date.now() });
  try {
    const other = h.act(issue("Quiet the power supply"));
    h.act({ type: "order", ids: [other] });
    const { revision } = h.get();
    const id = crypto.randomUUID();
    const bug = {
      type: "report",
      id,
      projectId: h.p.id,
      title: "It sparks",
      description: "At the jack.",
      pictures: [png(1), png(2)],
    };
    await expect(desk.request({ ...bug, first: false })).rejects.toThrow("Invalid request");
    const sent = await desk.request({ ...bug, first: true });
    expect(sent).toEqual({ type: "report", project: h.get() });
    expect(h.get().revision).toBe(revision + 2);
    expect(h.item(id)).toMatchObject({ lane: "Now", origin: "report", stage: "To do" });
    expect(h.item(id)).not.toHaveProperty("suggestion");
    expect(focus(h.get(), () => 0).nextUp.map((i) => i.id)).toEqual([id, other]);
    const { images = [] } = picturesOn(h.get(), id) ?? {};
    expect(images).toHaveLength(2);
    for (const { name } of images) expect(existsSync(join(root, "PS", name))).toBe(true);
    // Sent again after a lost reply it is the same bug.
    expect(await desk.request({ ...bug, first: true })).toEqual(sent);
    expect(h.get().revision).toBe(revision + 2);
    // Without it, it waits in triage as before.
    const waits = { ...bug, id: crypto.randomUUID() };
    await desk.request(waits);
    expect(h.item(waits.id).suggestion).toBe("open");
    expect(nextUpOrder(h.get())).toEqual([id, other]);
  } finally {
    desk.stop();
    await desk.place("missing", () => {});
    h.store.close();
    rmSync(home, { recursive: true, force: true });
  }
});
