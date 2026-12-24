import { expect, test } from "vitest";
import { project } from "../packages/contracts";
import { type Item, triageOutcomes, workCommand, workEvent } from "../packages/contracts/work";
import { details, holderSession } from "../packages/core";
import { blockedBy, landed } from "../packages/core/blockers";
import { itemKeys } from "../packages/core/keys";
import {
  mergedInto,
  originOf,
  outOfPlan,
  ownersIn,
  reportedBy,
  trailOf,
  waitsAbove,
  withOwner,
} from "../packages/core/trail";
import {
  adviceOn,
  agentTriage,
  answered,
  answeredWords,
  decidedByAgents,
  decides,
  ownersWords,
  ownerTriage,
  recorded,
  reportsLimit,
  stranded,
  type TriageCall,
  textWrong,
  tooMany,
  triageLimit,
  triageWords,
  type Verdict,
  whatBecame,
} from "../packages/core/triage";
import { workspace } from "../packages/core/work";
import { goesBy } from "./fixtures/levels";
import {
  type As,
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
 * The rules of triage (H37, B64, ADR 0063), one by one. What the writes around them do with it is
 * in triage-writes.test.ts. Synthetic projects in memory only.
 */

/** Another session of the agent that reports, and one with a name of its own that can't decide. */
const otherSession: As = { client: "g/second", agent: "Builder" };
const asReader: As = { client: "r/look", agent: "Reader" };
type Level = "hands-on" | "checkpoints" | "delegated";

function desk(level?: Level) {
  const b = bench();
  if (level) b.act({ type: "level", level });
  const items = () => workspace(b.state.p).items;
  /** An entry put into the history as it stands, past the rules of the write. */
  const put = (item: Item, as: As, work: object = { type: "edit" }, at = now) => {
    const revision = b.state.p.revision + 1;
    const session = holderSession(as.client);
    const who = as.agent
      ? { actor: "Agent", agent: as.agent, ...(session ? { session } : {}) }
      : { actor: "Owner" };
    const entry = {
      revision,
      at: at.toISOString(),
      ...who,
      before: details(b.state.p),
      after: details(b.state.p),
      work: { ...work, item: { ...item, revision } },
    };
    b.state.p = project.parse({ ...b.state.p, revision, history: [...b.state.p.history, entry] });
    return item.id;
  };
  const change = (id: string, fields: Partial<Item>, as: As = owner, work?: object) =>
    put({ ...b.item(id), ...fields }, as, work);
  /** What an agent suggested, or what it filed as a bug: `issue` starts the text with its scope. */
  const file = (origin: "idea" | "report", title: string, more: object, as: As) => {
    const creator = { ...builder, name: as.agent };
    return b.act(issue(title, more, { suggest: true, origin, creator }), as);
  };
  const report = (title: string, more: object = {}, as: As = asBuilder) =>
    file("idea", title, more, as);
  const bug = (title: string, more: object = {}, as: As = asBuilder) =>
    file("report", title, { description: "Scope\nThe synth", ...more }, as);
  /** A bug the owner reported, which waits in triage, or is planned at once as a priority. */
  const mine = (title: string, more: Partial<Item> = {}) => {
    const like = b.item(b.act(issue("Like this one")));
    const base = { ...like, id: crypto.randomUUID(), title, origin: "report" as const };
    return put({ ...base, suggestion: "open", lane: "Later", ...more }, owner, { type: "create" });
  };
  const full = (as: As) => as.agent === "Coordinator" || as.agent === "Builder";
  /** What a call comes to, without writing it. */
  const ask = (id: string, call: TriageCall, as: As = asCoordinator): Verdict => {
    const said = { note: "Looked at it", ...call };
    const asker = { agent: as.agent ?? "", client: as.client, full: full(as) };
    return agentTriage(b.state.p, b.item(id), said, asker, items(), goesBy());
  };
  /**
   * What an agent's or the owner's call does, written. The write does what the rule says: it
   * refuses it with the same words, or its entry has the answer or the advice.
   */
  const tell = (id: string, call: TriageCall, as: As = asCoordinator, at?: Date) => {
    const before = b.state.p;
    const item = b.item(id);
    const said = as.agent ? { note: "Looked at it", ...call } : call;
    const verdict = as.agent ? ask(id, call, as) : undefined;
    const wrong = as.agent ? undefined : ownerTriage(before, item, call, items(), now);
    const write = () => b.act({ type: "triage", id, ...said }, { ...as, full: full(as) });
    if (wrong || verdict?.does === "refuse") {
      const { reason, why } = wrong ?? (verdict as Extract<Verdict, { does: "refuse" }>);
      expect(refusal(write)).toEqual({ reason, why });
      expect(b.state.p).toBe(before);
      return wrong ?? verdict;
    }
    write();
    const entry = b.state.p.history.at(-1);
    const advised = verdict?.does === "advise" ? { left: verdict.left } : undefined;
    const revision = b.state.p.revision;
    expect(revision).toBe(before.revision + 1);
    expect(entry?.work).toMatchObject({ type: "triage", triage: recorded(call, advised) });
    const { check: _c, ...next } = advised ? item : answered(before, item, call);
    expect(b.item(id)).toMatchObject({ ...next, revision });
    if (at && entry) {
      const history = [...before.history, { ...entry, at: at.toISOString() }];
      b.state.p = project.parse({ ...b.state.p, history });
    }
    return verdict ?? { does: "settle" };
  };
  const waitsFor = (id: string, connected = true) =>
    decides(b.state.p, b.item(id), items(), goesBy(), thereWhen(connected));
  const who = (as: As, level: Level, shared = level === "delegated") => ({
    agent: as.agent ?? "",
    client: as.client,
    level,
    shared,
  });
  return { ...b, items, put, change, report, bug, mine, ask, tell, waitsFor, who };
}
const done = { does: "settle" };
const advice = { does: "advise" };
const toOwner = (why: string) => ({ does: "advise", left: true, why });
const no = (why: string, reason = "invalid") => ({ does: "refuse", reason, why });

test("who settles what, at each level", () => {
  const answers = ["accept", "merge", "park", "drop"] as const;
  /** One letter for each answer: settled, advice, left to the owner, or refused. */
  const row = (level: Level, make: "bug" | "report" | "mine", as: As) => {
    const d = desk(level);
    const target = d.act(issue("Quiet the power supply"));
    const id = d[make]("Hum at 50 Hz");
    return answers
      .map((outcome) => {
        const v = d.ask(id, { outcome, ...(outcome === "merge" ? { into: target } : {}) }, as);
        if (v.does === "advise") return v.left ? "L" : "a";
        return v.does === "settle" ? "S" : "-";
      })
      .join("");
  };
  const rows = (make: "bug" | "report" | "mine", as: As) =>
    (["hands-on", "checkpoints", "delegated"] as const).map((level) => row(level, make, as));
  // Accept, merge, park, drop. An agent's report, by a coordinator, its reporter and a reader.
  // In Checkpoints a coordinator does all but accept it, which is the owner's (B129).
  expect(rows("bug", asCoordinator)).toEqual(["aaaa", "LSSS", "SSSS"]);
  expect(rows("bug", asBuilder)).toEqual(["aaaa", "---S", "---S"]);
  expect(rows("bug", asReader)).toEqual(["aaaa", "aaaa", "aaaa"]);
  // Another session of the same name is another agent at every level (B129), and an idea of the
  // first it sorts like any coordinator too.
  expect(rows("bug", otherSession)).toEqual(["aaaa", "LSSS", "SSSS"]);
  expect(rows("report", otherSession)).toEqual(["aaaa", "LSSS", "LSSS"]);
  // An idea worth building is the owner's.
  expect(rows("report", asCoordinator)).toEqual(["aaaa", "LSSS", "LSSS"]);
  expect(rows("report", asBuilder)).toEqual(["aaaa", "---S", "---S"]);
  // The owner's bug is placed by a coordinator, and never put away.
  expect(rows("mine", asCoordinator)).toEqual(["aaaa", "SSLL", "SSLL"]);
  expect(rows("mine", asBuilder)).toEqual(["aaaa", "SSLL", "SSLL"]);
  expect(rows("mine", asReader)).toEqual(["aaaa", "aaaa", "aaaa"]);
  // An idea of the owner's own is all theirs.
  const d = desk("delegated");
  const target = d.act(issue("Quiet the power supply"));
  const idea = d.mine("A second voice", { origin: "idea" });
  for (const outcome of answers)
    expect(d.ask(idea, { outcome, ...(outcome === "merge" ? { into: target } : {}) })).toEqual(
      advice,
    );
});

test("what agents file waits for a coordinator at every level, and an idea for nobody without one", () => {
  const waits = (level: Level) => {
    const d = desk(level);
    const ids = [d.bug("Hum"), d.report("A second voice"), d.mine("Loose knob")];
    const idea = d.put(
      { ...d.item(ids[2] as string), id: crypto.randomUUID(), origin: "idea" },
      owner,
      {
        type: "create",
      },
    );
    return [...ids, idea].flatMap((id) => [d.waitsFor(id), d.waitsFor(id, false)]);
  };
  const [o, c, n] = ["owner", "coordinator", "nobody"];
  // A report, an idea, the owner's bug and the owner's idea, each with a coordinator and without.
  expect(waits("hands-on")).toEqual([c, o, c, n, o, o, o, o]);
  expect(waits("checkpoints")).toEqual([c, o, c, n, c, o, o, o]);
  expect(waits("delegated")).toEqual([c, o, c, n, c, o, o, o]);
  const d = desk("delegated");
  const planned = d.act(issue("Quiet the power supply"));
  expect(d.waitsFor(planned)).toBeUndefined();
  const id = d.bug("Hum");
  d.tell(id, { outcome: "park" });
  expect(d.waitsFor(id)).toBeUndefined();
  // A changed level counts at once, for what waits already: who it is for, and what may be said.
  const [other, theirs] = [d.bug("Click"), d.mine("Loose switch")];
  expect(d.ask(other, { outcome: "accept" })).toEqual(done);
  d.act({ type: "level", level: "checkpoints" });
  expect([d.waitsFor(other), d.waitsFor(theirs)]).toEqual(["coordinator", "coordinator"]);
  expect(d.ask(other, { outcome: "accept" })).toEqual(toOwner(ownersWords.accepts));
  expect(d.ask(other, { outcome: "park" })).toEqual(done);
  d.act({ type: "level", level: "hands-on" });
  expect([d.waitsFor(other), d.waitsFor(theirs)]).toEqual(["coordinator", "owner"]);
  expect(d.ask(other, { outcome: "park" })).toEqual(advice);
});

test("a call that doesn't go together is refused at every level, with what is missing", () => {
  for (const level of ["hands-on", "delegated"] as const) {
    const d = desk(level);
    const target = d.act(issue("Quiet the power supply"));
    const id = d.bug("Hum");
    expect(d.ask(id, {})).toEqual(no(triageWords.outcome));
    expect(d.ask(id, { outcome: "merge" })).toEqual(no(triageWords.into));
    expect(d.ask(id, { outcome: "drop", into: target })).toEqual(no(triageWords.intoOnly));
    expect(d.ask(id, { outcome: "park", under: target })).toEqual(no(triageWords.underOnly));
    expect(d.ask(id, { leave: true, under: target })).toEqual(no(triageWords.underOnly));
    expect(d.ask(id, { outcome: "back", leave: true })).toEqual(no(triageWords.leaveBack));
    // Every answer says why, withdrawing one's own included.
    for (const as of [asCoordinator, asBuilder])
      expect(d.ask(id, { outcome: "drop", note: undefined }, as)).toEqual(no(triageWords.note));
    expect(d.ask(id, { leave: true, note: undefined })).toEqual(no(triageWords.note));
    expect(d.ask(target, { outcome: "accept" })).toEqual(no(triageWords.planned));
  }
});

test("where an entry can't go, whoever asks", () => {
  const d = desk("delegated");
  const id = d.bug("Hum");
  const epic = d.act(issue("Power", { kind: "Epic" }));
  const milestone = d.act(issue("First batch", { kind: "Milestone" }));
  const target = d.act(issue("Quiet the power supply"));
  const sub = d.act(issue("Move the coil", { kind: "Subtask", parent: target }));
  d.act({ type: "claim", id: target, worker: builder }, asBuilder);
  const step = d.act(issue("Measure it", { kind: "Subtask", parent: target }), asBuilder);
  const waiting = d.bug("Hiss");
  const dropped = d.act(issue("Purple case"));
  d.act({ type: "dismiss", id: dropped });
  const finished = d.act(issue("Loose knob", { stage: "Done" }));
  const reviewed = d.act(issue("Short cable", { stage: "Review" }));
  const under = d.act(issue("Fix the hum", { kind: "Subtask", parent: id }));
  const keyed = (text: string) => expect.stringMatching(new RegExp(`^PS-\\d+ ${text}`));
  const merge = (into: string, as?: As) => d.tell(id, { outcome: "merge", into }, as);
  const place = (on: string, as?: As) => d.tell(id, { outcome: "accept", under: on }, as);
  for (const as of [asCoordinator, owner]) {
    const both = (text: unknown) => expect.objectContaining({ reason: "invalid", why: text });
    expect(merge(crypto.randomUUID(), as)).toEqual(both("That issue isn't in this project."));
    expect(merge(id, as)).toEqual(both("Name another issue, not this one."));
    expect(merge(epic, as)).toEqual(both(keyed("is an epic, so nothing can go into it here")));
    expect(merge(milestone, as)).toEqual(
      both(keyed("is a milestone, so nothing can go into it here")),
    );
    expect(place(milestone, as)).toEqual(
      both(keyed("is a milestone, so nothing can go under it here")),
    );
    for (const go of [merge, place]) {
      expect(go(step, as)).toEqual(both(keyed("is one of the agents' own issues")));
      expect(go(dropped, as)).toEqual(both(keyed("isn't planned")));
      expect(go(finished, as)).toEqual(both(keyed("is done")));
    }
    expect(place(waiting, as)).toEqual(both(keyed("hasn't been accepted itself yet")));
    expect(place(reviewed, as)).toEqual(both(keyed("is in review")));
    expect(place(under, as)).toEqual(both(keyed("is under this itself")));
  }
  // An agent merges only into planned work, and not while somebody may be reading a check of it.
  expect(merge(waiting)).toEqual(no(expect.stringContaining("Accept one of the two") as never));
  expect(merge(reviewed)).toEqual(no(expect.stringContaining("is in review") as never));
  d.change(under, { suggestion: "dismissed" });
  for (const into of [target, sub]) expect(d.ask(id, { outcome: "merge", into })).toEqual(done);
  for (const on of [target, sub, epic])
    expect(d.ask(id, { outcome: "accept", under: on })).toEqual(done);
  // The owner can do both, and as advice an agent can say it of another entry.
  for (const into of [waiting, reviewed])
    expect(ownerTriage(d.state.p, d.item(id), { outcome: "merge", into }, d.items(), now)).toBe(
      undefined,
    );
  expect(d.ask(id, { outcome: "merge", into: waiting }, asReader)).toEqual(advice);
  expect(d.ask(id, { outcome: "merge", into: waiting, leave: true })).toEqual({
    ...advice,
    left: true,
  });
});

test("accept, merge, park and drop, and back to where it was", () => {
  const d = desk("delegated");
  const epic = d.act(issue("Sound", { kind: "Epic" }));
  const target = d.act(issue("Quiet the power supply"));
  const start = { stage: "To do", lane: "Later", parent: epic, suggestion: "open" };
  const calls = [
    [{ outcome: "accept" }, { lane: "Next", parent: epic, suggestion: "accepted" }],
    [
      { outcome: "accept", under: target },
      { lane: "Next", parent: target, suggestion: "accepted" },
    ],
    [
      { outcome: "merge", into: target },
      { ...start, suggestion: "dismissed", into: { type: "item", id: target } },
    ],
    [{ outcome: "park" }, { ...start, suggestion: "parked" }],
    [{ outcome: "drop" }, { ...start, suggestion: "dismissed" }],
  ] as const;
  for (const [call, after] of calls) {
    const id = d.bug("Hum", { parent: epic });
    expect(d.item(id)).toMatchObject(start);
    expect(d.tell(id, call)).toEqual(done);
    expect(d.item(id)).toMatchObject(after);
    expect("into" in d.item(id)).toBe("into" in call);
    const last = d.state.p.history.at(-1)?.work;
    expect(workEvent.parse(last)).toEqual(last);
    expect(trailOf(d.state.p, id)?.answer).toMatchObject({
      outcome: call.outcome,
      note: "Looked at it",
      by: { actor: "Agent", agent: "Coordinator", session: "lead" },
    });
    expect(outOfPlan(d.state.p, d.item(id))).toBe(call.outcome !== "accept");
    expect(d.tell(id, { outcome: "back" })).toEqual(done);
    expect(d.item(id)).toMatchObject(start);
    expect(d.item(id)).not.toHaveProperty("into");
    expect(trailOf(d.state.p, id)).not.toHaveProperty("answer");
    expect(d.waitsFor(id)).toBe("coordinator");
  }
});

test("putting work away ends what was going on, and keeps what is finished", () => {
  const d = desk();
  const p = d.state.p;
  const lease = { client: "g/build", until: now.toISOString() };
  const item = { ...d.item(d.bug("Hum")), stageId: "bench", lease };
  for (const stage of ["Doing", "Review"] as const)
    for (const outcome of ["park", "drop"] as const) {
      const after = answered(p, { ...item, stage }, { outcome });
      expect(after).toMatchObject({ stage: "To do", lease: null });
      expect(after).not.toHaveProperty("stageId");
    }
  for (const stage of ["To do", "Done"] as const)
    expect(answered(p, { ...item, stage }, { outcome: "drop" })).toMatchObject({
      stage,
      stageId: "bench",
      lease: null,
    });
  // Accepted while somebody works on it, it stays where it is.
  const going = answered(p, { ...item, stage: "Doing" }, { outcome: "accept" });
  expect(going).toMatchObject({ stage: "Doing", lane: "Later", stageId: "bench", lease });
});

test("what isn't a coordinator's to answer goes to the owner as advice", () => {
  const d = desk("delegated");
  const target = d.act(issue("Quiet the power supply"));
  const away = ["park", "drop", "merge"] as const;
  const all = (id: string) =>
    away.map((outcome) => d.ask(id, { outcome, ...(outcome === "merge" ? { into: target } : {}) }));
  const thrice = (why: string) => away.map(() => toOwner(why));

  const linked = d.bug("Hum");
  const need = d.need("Fit in a pocket");
  d.change(linked, { cites: [need] });
  expect(d.ask(linked, { outcome: "accept" })).toEqual(done);
  d.change(linked, { stage: "Done" });
  expect(d.ask(linked, { outcome: "accept" })).toEqual(toOwner(ownersWords.done));

  const marked = d.change(d.bug("Click"), { ownerCheck: true });
  expect(all(marked)).toEqual(thrice(ownersWords.marked));
  const begun = d.change(d.bug("Hiss"), { stage: "Doing" });
  expect(all(begun)).toEqual(thrice(ownersWords.begun));
  // Also once it is To do again, since a check or a concern may have come of it.
  d.change(begun, { stage: "To do" });
  expect(all(begun)).toEqual(thrice(ownersWords.begun));
  const claimed = d.change(d.bug("Hiss"), {}, asBuilder, { type: "claim" });
  expect(all(claimed)).toEqual(thrice(ownersWords.begun));
  const above = d.bug("Buzz");
  const below = d.act(issue("Fix the buzz", { kind: "Subtask", parent: above }));
  expect(all(above)).toEqual(thrice(ownersWords.under));
  // The one that reported it can't withdraw any of these by itself either.
  for (const [id, why] of [
    [marked, ownersWords.marked],
    [begun, ownersWords.begun],
    [above, ownersWords.under],
  ] as const)
    expect(d.ask(id, { outcome: "drop" }, asBuilder)).toEqual(toOwner(why));
  d.change(below, { suggestion: "dismissed" });
  expect(all(above)).toEqual([done, done, done]);

  // Something merged into it would go as well. A merge takes it along.
  const other = d.bug("Buzz again", {}, asReader);
  d.tell(other, { outcome: "merge", into: above }, owner);
  expect(all(above)).toEqual([toOwner(ownersWords.holds), toOwner(ownersWords.holds), done]);
  expect(d.ask(above, { outcome: "drop" }, asBuilder)).toEqual(toOwner(ownersWords.holds));

  const mine = d.mine("Loose knob");
  expect(d.tell(mine, { outcome: "drop" })).toEqual(toOwner(ownersWords.reported));
  // Kept as advice, it changed nothing, and it is with the owner from then on.
  expect(d.item(mine)).toMatchObject({ suggestion: "open", lane: "Later" });
  expect(d.waitsFor(mine)).toBe("owner");
  expect(adviceOn(d.state.p, d.item(mine), d.items())).toMatchObject({
    outcome: "drop",
    note: "Looked at it",
    left: true,
  });
});

test("nothing is accepted or merged into a place where nobody works on it", () => {
  const d = desk("delegated");
  const target = d.act(issue("Quiet the power supply"));
  const outer = d.bug("The sound is off");
  // Filed under it: another report, and work the owner planned there.
  const inner = d.bug("Hum", { parent: outer });
  const part = d.act(issue("Measure the hum", { kind: "Subtask", parent: outer }));
  const other = d.bug("Hiss");
  const first = "hasn't been accepted yet. Accept that first, or put this somewhere else.";
  const [here, there] = [
    `PS-2, which this is under, ${first}`,
    `PS-2, which PS-4 is under, ${first}`,
  ];
  for (const as of [asCoordinator, owner] as const) {
    const says = (why: string) => (as.agent ? no(why) : { reason: "invalid", why });
    expect(d.tell(inner, { outcome: "accept" }, as)).toEqual(says(here));
    expect(d.tell(other, { outcome: "accept", under: part }, as)).toEqual(says(there));
    expect(d.tell(other, { outcome: "merge", into: part }, as)).toEqual(says(there));
  }
  // It may still go away, be left to the owner, or be accepted under other work.
  for (const outcome of ["park", "drop"] as const) expect(d.ask(inner, { outcome })).toEqual(done);
  expect(d.ask(inner, { leave: true })).toEqual({ does: "advise", left: true });
  expect(d.ask(inner, { outcome: "accept", under: target })).toEqual(done);
  // Advice to accept it there is kept, and says why it can't be done yet.
  expect(d.tell(inner, { outcome: "accept" }, asReader)).toEqual(advice);
  const gone = () => adviceOn(d.state.p, d.item(inner), d.items())?.gone;
  expect(gone()).toBe(here);
  // As it says: with that accepted first, this can be.
  d.tell(outer, { outcome: "accept" });
  expect(gone()).toBeUndefined();
  expect(d.tell(other, { outcome: "accept", under: part })).toEqual(done);
  expect(d.tell(inner, { outcome: "accept" })).toEqual(done);

  // The same under what was put away, from triage or by the owner once it was planned.
  for (const how of ["triage", "planned"] as const) {
    const gone = how === "triage" ? d.bug("Click") : d.act(issue("Click"));
    const under = d.bug("Pop", { parent: gone });
    if (how === "triage") d.tell(gone, { outcome: "park" }, owner);
    else d.act({ type: "dismiss", id: gone });
    const key = how === "triage" ? "PS-6" : "PS-8";
    const why = `${key}, which this is under, isn't planned. Put this somewhere else.`;
    for (const as of [asCoordinator, owner] as const)
      expect(d.tell(under, { outcome: "accept" }, as), how).toMatchObject({ why });
    expect(d.tell(under, { outcome: "accept", under: target }), how).toEqual(done);
  }
});

test("an entry never lands where the owner checks less, or where only they decide", () => {
  const d = desk("checkpoints");
  const area = (level: Level) => {
    const epic = d.act(issue(`Area ${level}`, { kind: "Epic" }));
    d.act({ type: "level", capability: epic, level });
    return { epic, work: d.act(issue(`Work ${level}`, { parent: epic })) };
  };
  const [hands, checks, free] = [area("hands-on"), area("checkpoints"), area("delegated")];
  const go = (id: string, to: { epic: string; work: string }) => [
    d.ask(id, { outcome: "accept", under: to.epic }),
    d.ask(id, { outcome: "accept", under: to.work }),
    d.ask(id, { outcome: "merge", into: to.work }),
  ];
  const thrice = (v: unknown) => [v, v, v];
  const mine = d.mine("Hum", { parent: checks.epic });
  expect(go(mine, checks)).toEqual(thrice(done));
  expect(go(mine, free)).toEqual(thrice(toOwner(ownersWords.looser)));
  expect(go(mine, hands)).toEqual(thrice(toOwner(ownersWords.place)));
  const report = d.bug("Click", { parent: free.epic });
  expect(go(report, free)).toEqual(thrice(done));
  // Where a coordinator merges but accepts nothing, the same goes for what comes in from outside.
  const [place, accepts] = [toOwner(ownersWords.place), toOwner(ownersWords.accepts)];
  expect(go(report, checks)).toEqual([place, place, done]);
  expect(go(report, hands)).toEqual(thrice(place));
  const here = d.bug("Pop", { parent: checks.epic });
  expect(go(here, checks)).toEqual([accepts, accepts, done]);
  expect(go(here, free)).toEqual([accepts, accepts, toOwner(ownersWords.looser)]);
  expect(go(here, hands)).toEqual([accepts, accepts, place]);
  // The owner can put it anywhere.
  for (const { work } of [hands, checks, free])
    expect(
      ownerTriage(d.state.p, d.item(mine), { outcome: "merge", into: work }, d.items(), now),
    ).toBeUndefined();
});

test("work that waits for an entry isn't left waiting for good", () => {
  const d = desk("delegated");
  const id = d.bug("Hum");
  const target = d.act(issue("Quiet the power supply"));
  const first = d.act(issue("Ship the first batch", { dependencies: [id] }));
  const left = (into?: string) => stranded(d.item(id), d.items(), into).map((i) => i.id);
  expect(left()).toEqual([first]);
  const waits = toOwner("PS-3 waits for this, and couldn't go on.");
  expect(d.ask(id, { outcome: "drop" })).toEqual(waits);
  expect(d.ask(id, { outcome: "park" })).toEqual(waits);
  expect(d.ask(id, { outcome: "drop" }, asBuilder)).toEqual(waits);
  // Merged, it waits for that work instead. Merged into itself, it has that to do as well.
  expect(d.ask(id, { outcome: "merge", into: target })).toEqual(done);
  expect(d.ask(id, { outcome: "merge", into: first })).toEqual(done);
  expect(left(first)).toEqual([]);
  // By way of something in between it would wait for itself.
  const between = d.act(issue("Test the batch", { dependencies: [first] }));
  d.move(target, { dependencies: [between] });
  expect(left(target)).toEqual([first]);
  expect(d.ask(id, { outcome: "merge", into: target })).toEqual(waits);
  d.move(target, { dependencies: [] });
  // Two of them are counted, and what is finished, in triage or put away waits for nothing.
  const second = d.act(issue("Ship the second batch", { dependencies: [id] }));
  expect(d.ask(id, { outcome: "drop" })).toEqual(
    toOwner("PS-3 and 1 more wait for this, and couldn't go on."),
  );
  d.change(first, { stage: "Done" });
  d.change(second, { suggestion: "dismissed" });
  d.bug("Hum again", { dependencies: [id] });
  expect(left()).toEqual([]);
  expect(d.ask(id, { outcome: "drop" })).toEqual(done);
  // The owner is told and can go on.
  d.change(first, { stage: "To do" });
  expect(left()).toEqual([first]);
  expect(d.tell(id, { outcome: "drop" }, owner)).toEqual(done);
  // Work that waited for something merged before counts as well.
  const [a, b] = [d.bug("Hiss"), d.bug("Hiss again")];
  const third = d.act(issue("Ship the third batch", { dependencies: [b] }));
  d.tell(b, { outcome: "merge", into: a }, owner);
  expect(stranded(d.item(a), d.items()).map((i) => i.id)).toEqual([third]);
});

test("where a merged one went is followed, also through another, and never for ever", () => {
  const d = desk();
  const ids = ["Hum", "Hum again", "Hum once more"].map((title) => d.bug(title));
  const [a, b, c] = ids as [string, string, string];
  const target = d.act(issue("Quiet the power supply"));
  const at = () => ids.map((id) => landed(id, d.items()));
  expect(at()).toEqual([a, b, c]);
  d.tell(a, { outcome: "merge", into: b }, owner);
  d.tell(b, { outcome: "merge", into: target }, owner);
  expect(at()).toEqual([target, target, c]);
  expect(mergedInto(target, d.items()).map((i) => i.id)).toEqual([a, b]);
  expect(mergedInto(b, d.items())).toEqual([]);
  // A requirement it became is no item. Neither a loop nor a gap in the history hangs it.
  d.change(c, { suggestion: "dismissed", into: { type: "requirement", id: a } });
  expect(landed(c, d.items())).toBe(c);
  d.change(target, { into: { type: "item", id: a } });
  expect([a, b, target]).toContain(landed(a, d.items()));
  d.change(target, { into: { type: "item", id: crypto.randomUUID() } });
  expect(landed(a, d.items())).toBe(target);
  // Work never waits for what is in it, and other work does until that is done.
  expect(blockedBy({ ...d.item(target), dependencies: [a] }, d.items())).toEqual([]);
  expect(blockedBy({ ...d.item(c), dependencies: [a] }, d.items())).toEqual([a]);
});

test("an agent answers its own report only by withdrawing it, or by naming a helper", () => {
  const d = desk("delegated");
  const id = d.bug("Hum");
  const accept = (more: object = {}, as: As = asBuilder) =>
    d.ask(id, { outcome: "accept", ...more }, as);
  expect(accept()).toEqual(no(triageWords.own, "forbidden"));
  expect(accept({ doneBy: "Scout" })).toEqual(done);
  expect(accept({ doneBy: "Scout" }, asCoordinator)).toEqual(no(triageWords.helperKnown));
  expect(accept({ doneBy: "builder" })).toEqual(no(triageWords.helperSelf));
  for (const name of ["The owner", "Hub", "me", "I"])
    expect([name, accept({ doneBy: name })]).toEqual([name, no(triageWords.helperTaken)]);
  // To put it to the owner it says so as well, and by the same rules.
  const toThem = { does: "advise", left: true };
  expect(d.ask(id, { leave: true, doneBy: "Scout" }, asBuilder)).toEqual(toThem);
  expect(d.ask(id, { leave: true, doneBy: "Scout" })).toEqual(no(triageWords.helperKnown));
  expect(d.ask(id, { leave: true, doneBy: "builder" }, asBuilder)).toEqual(
    no(triageWords.helperSelf),
  );
  expect(d.ask(d.mine("Loose knob"), { outcome: "accept", doneBy: "Scout" })).toEqual(
    no(triageWords.helperKnown),
  );
  // Named, it answers like any coordinator, and never more than one.
  d.tell(id, { outcome: "drop", doneBy: "Scout" }, asBuilder);
  expect(trailOf(d.state.p, id)?.answer?.doneBy).toBe("Scout");
  const idea = d.report("A second voice");
  expect(d.ask(idea, { outcome: "accept", doneBy: "Scout" }, asBuilder)).toEqual(
    toOwner(ownersWords.idea),
  );

  // A session that works alone with helpers is their coordinator at every level (B129): with what
  // a coordinator may answer there, and always to put it to the owner.
  const e = desk("checkpoints");
  const own = e.bug("Hum");
  const by = { doneBy: "Scout" };
  expect(e.ask(own, { outcome: "park", ...by }, asBuilder)).toEqual(done);
  expect(e.ask(own, { outcome: "park" }, asBuilder)).toEqual(no(triageWords.own, "forbidden"));
  expect(e.ask(own, { outcome: "accept", ...by }, asBuilder)).toEqual(toOwner(ownersWords.accepts));
  const f = desk("hands-on");
  const yours = f.bug("Hum");
  expect(f.ask(yours, { outcome: "park", ...by }, asBuilder)).toEqual(no(triageWords.helperPlace));
  expect(f.ask(yours, { leave: true, ...by }, asBuilder)).toEqual(toThem);
});

test("who reported it goes by session in Delegated and by name elsewhere", () => {
  const d = desk();
  const id = d.bug("Hum");
  const is = (as: As, level: Level, shared?: boolean) =>
    reportedBy(d.state.p, d.item(id), d.who(as, level, shared));
  const sameSession: As = { client: "x/build", agent: "Tester" };
  const seen = [asBuilder, otherSession, sameSession, asCoordinator].map((as) => [
    is(as, "delegated"),
    is(as, "checkpoints", true),
    is(as, "checkpoints", false),
  ]);
  expect(seen).toEqual([
    [true, true, true],
    [false, true, true],
    [true, true, false],
    [false, false, false],
  ]);
  // An entry without a session goes by name in Delegated too.
  const bare = d.bug("Click", {}, { client: "g", agent: "Builder" });
  const mine = d.mine("Loose knob");
  const own = (which: string, as: As) =>
    reportedBy(d.state.p, d.item(which), d.who(as, "delegated"));
  expect([own(bare, otherSession), own(bare, asCoordinator)]).toEqual([true, false]);
  expect([own(mine, asBuilder), own(mine, asCoordinator)]).toEqual([false, false]);
  // Before schema 17 the entry read as the owner's, and only the item names the agent.
  const old = d.put(
    { ...d.item(id), id: crypto.randomUUID(), creator: builder },
    { client: "desktop-owner" },
    { type: "create" },
  );
  expect(trailOf(d.state.p, old)?.by).toEqual({ agent: "Builder", session: undefined });
  expect([own(old, otherSession), own(old, asCoordinator)]).toEqual([true, false]);
});

test("what an agent leaves to the owner, or the owner puts back, stays with them", () => {
  const d = desk("delegated");
  const target = d.act(issue("Quiet the power supply"));
  const why = (id: string) => withOwner(d.state.p, d.item(id))?.why;
  const settles = (id: string) =>
    (["accept", "park", "drop", "merge"] as const).flatMap((outcome) =>
      [asCoordinator, asBuilder, otherSession].map(
        (as) => d.ask(id, { outcome, ...(outcome === "merge" ? { into: target } : {}) }, as).does,
      ),
    );
  const none = Array(12).fill("advise");

  // Left by anyone who can write, without a word on what it would do.
  const left = d.bug("Hum");
  expect(d.tell(left, { leave: true, note: "I can't tell" }, asReader)).toEqual({
    ...advice,
    left: true,
  });
  expect([why(left), settles(left), d.waitsFor(left)]).toEqual(["left", none, "owner"]);
  expect(withOwner(d.state.p, d.item(left))?.by).toMatchObject({ agent: "Reader" });
  // More advice doesn't take it away from them.
  expect(d.tell(left, { outcome: "park" })).toEqual(advice);
  expect(why(left)).toBe("left");
  // It still counts when the owner answers and puts it back.
  d.tell(left, { outcome: "park" }, owner);
  d.tell(left, { outcome: "back" }, owner);
  expect([why(left), settles(left)]).toEqual(["left", none]);

  const back = d.bug("Click");
  expect(why(back)).toBeUndefined();
  d.tell(back, { outcome: "drop" });
  d.tell(back, { outcome: "back" }, owner);
  expect([why(back), settles(back), d.waitsFor(back)]).toEqual(["back", none, "owner"]);

  // Undoing an answer of their own gives it back to whoever it waited for.
  const undone = d.bug("Hiss");
  d.tell(undone, { outcome: "drop" }, owner);
  d.tell(undone, { outcome: "back" }, owner);
  expect([why(undone), d.waitsFor(undone)]).toEqual([undefined, "coordinator"]);
  expect(d.ask(undone, { outcome: "accept" })).toEqual(done);
  // An agent putting back what an agent decided doesn't make it the owner's.
  d.tell(undone, { outcome: "park" });
  d.tell(undone, { outcome: "back" });
  expect(why(undone)).toBeUndefined();
  // But from then on an agent has answered it, so the owner putting it back does, whoever gave
  // the last answer. Else the agent could give the same one again.
  d.tell(undone, { outcome: "park" }, owner);
  d.tell(undone, { outcome: "back" }, owner);
  expect([why(undone), settles(undone), d.waitsFor(undone)]).toEqual(["back", none, "owner"]);
  const between = d.bug("Pop");
  d.tell(between, { outcome: "drop" });
  d.tell(between, { outcome: "park" }, owner);
  d.tell(between, { outcome: "back" }, owner);
  expect([why(between), settles(between)]).toEqual(["back", none]);

  // A question to the owner about it, for as long as it is open.
  const asked = d.bug("Buzz");
  const decide = { question: "Is this the old board?", fallback: "I wait" };
  const request = d.act({ type: "ask", id: asked, kind: "decide", decide }, asBuilder);
  expect([why(asked), settles(asked), d.waitsFor(asked)]).toEqual(["asked", none, "owner"]);
  d.act({ type: "answer", id: asked, request, outcome: "dismissed" });
  expect([why(asked), d.waitsFor(asked)]).toEqual([undefined, "coordinator"]);
});

test("an agent puts back only what an agent decided and nobody has touched since", () => {
  const d = desk("delegated");
  const target = d.act(issue("Quiet the power supply"));
  const back = (id: string, as: As = asCoordinator, more: object = {}) =>
    d.ask(id, { outcome: "back", ...more }, as);
  const settled = (outcome: "accept" | "drop", as: As = asCoordinator) => {
    const id = d.bug("Hum");
    d.tell(id, { outcome }, as);
    return id;
  };
  expect(back(settled("drop"))).toEqual(done);
  expect(back(settled("accept"))).toEqual(done);
  expect(back(settled("drop", owner))).toEqual(no(triageWords.ownersAnswer, "forbidden"));
  expect(back(settled("accept", owner))).toEqual(no(triageWords.ownersAnswer, "forbidden"));
  // Withdrawn by its reporter, it comes back by another. The reporter's own word isn't enough.
  const withdrawn = settled("drop", asBuilder);
  expect(back(withdrawn)).toEqual(done);
  expect(back(withdrawn, asBuilder)).toEqual(no(triageWords.ownBack, "forbidden"));
  expect(back(withdrawn, asBuilder, { doneBy: "Scout" })).toEqual(done);
  expect(back(withdrawn, asReader)).toEqual(no(triageWords.fullBack, "forbidden"));
  for (const outcome of ["accept", "drop"] as const) {
    const touched = settled(outcome);
    d.act({ type: "comment", id: touched, note: "Hm" }, asBuilder);
    expect(back(touched)).toEqual(done);
    d.act({ type: "comment", id: touched, note: "Hm" });
    expect(back(touched)).toEqual(no(triageWords.ownersAnswer, "forbidden"));
  }
  // Put back and answered again, only what came after that answer counts.
  const twice = settled("drop", owner);
  d.tell(twice, { outcome: "back" }, owner);
  d.tell(twice, { outcome: "drop" });
  expect(back(twice)).toEqual(done);

  const linked = settled("accept");
  d.change(linked, { cites: [d.need("Fit in a pocket")] }, asBuilder);
  expect(back(linked)).toEqual(no(triageWords.ownersBack, "forbidden"));
  const marked = d.change(settled("accept"), { ownerCheck: true }, asBuilder);
  expect(back(marked)).toEqual(no(triageWords.ownersBack, "forbidden"));
  const holds = settled("accept");
  d.tell(d.bug("Hum again"), { outcome: "merge", into: holds });
  expect(back(holds)).toEqual(no(triageWords.holdsBack, "forbidden"));
  const above = settled("accept");
  const step = d.act(issue("Measure it", { kind: "Subtask", parent: above }));
  expect(back(above)).toEqual(no(triageWords.holdsBack, "forbidden"));
  // The owner can put all of them back, but not what somebody has started on.
  for (const id of [linked, marked, holds, above])
    expect(ownerTriage(d.state.p, d.item(id), { outcome: "back" }, d.items(), now)).toBe(undefined);
  d.change(step, { stage: "Done" });
  const started = d.change(settled("accept"), { stage: "Doing" });
  d.change(started, { stage: "To do" });
  const planned = settled("accept");
  d.act({ type: "dismiss", id: planned });
  for (const [id, text] of [
    [above, triageWords.started],
    [started, triageWords.started],
    [planned, triageWords.putAway],
    [target, triageWords.never],
    [d.bug("Click"), triageWords.waiting],
  ] as const) {
    expect(back(id)).toEqual(no(text));
    expect(d.tell(id, { outcome: "back" }, owner)).toEqual({ reason: "invalid", why: text });
  }

  // Nor under what is under it by now, and that says what is in the way.
  const parent = d.act(issue("Quiet the case"));
  const child = d.bug("Rattle", { parent });
  d.tell(child, { outcome: "accept", under: target });
  d.move(parent, { parent: child });
  const [was] = [itemKeys(d.state.p).get(parent)];
  const loop = `This was under ${was}, and that is under this now. Move ${was} first.`;
  expect(d.tell(child, { outcome: "back" }, owner)).toEqual({ reason: "invalid", why: loop });
  expect(back(child)).toEqual(no(loop));
  d.move(parent, { parent: null });
  expect(d.tell(child, { outcome: "back" }, owner)).toEqual(done);
  expect(d.item(child).parent).toBe(parent);
  // Not where the owner decides: here, or where it would come back to.
  const epic = d.act(issue("Sound", { kind: "Epic" }));
  d.act({ type: "level", capability: epic, level: "checkpoints" });
  const moved = d.bug("Hiss", { parent: epic });
  d.put({ ...d.item(moved), suggestion: "accepted", parent: target }, asCoordinator, {
    type: "accept",
  });
  expect(back(moved)).toEqual(no(triageWords.ownersBack, "forbidden"));
  const gone = d.bug("Hiss");
  d.tell(gone, { outcome: "accept" });
  d.change(gone, { parent: epic }, asBuilder);
  expect(back(gone)).toEqual(no(triageWords.ownersBack, "forbidden"));
  const inside = d.bug("Hiss", { parent: epic });
  d.tell(inside, { outcome: "drop" }, asBuilder);
  expect(back(inside)).toEqual(no(triageWords.ownersBack, "forbidden"));
});

test("the owner answers from any stage, but not over a live claim", () => {
  const d = desk("delegated");
  const other = d.bug("Hum again");
  const wrong = (id: string, call: TriageCall) =>
    ownerTriage(d.state.p, d.item(id), call, d.items(), now)?.why;
  for (const stage of ["To do", "Doing", "Review", "Done"] as const) {
    const id = d.change(d.bug("Hum"), { stage });
    for (const outcome of ["accept", "park", "drop"] as const)
      expect([stage, outcome, wrong(id, { outcome })]).toEqual([stage, outcome, undefined]);
    expect(wrong(id, { outcome: "merge", into: other })).toBeUndefined();
    const until = (ms: number) => new Date(now.getTime() + ms).toISOString();
    d.change(id, { lease: { client: "g/build", until: until(1) } });
    expect(ownerTriage(d.state.p, d.item(id), { outcome: "drop" }, d.items(), now)).toEqual({
      reason: "claimed",
      why: triageWords.claimed,
    });
    d.change(id, { lease: { client: "g/build", until: until(0) } });
    expect(wrong(id, { outcome: "drop" })).toBeUndefined();
  }
  // What was parked or dropped from triage can be answered again without putting it back.
  const parked = d.bug("Click");
  d.tell(parked, { outcome: "park" });
  expect(wrong(parked, { outcome: "accept" })).toBeUndefined();
  d.tell(parked, { outcome: "accept" }, owner);
  // Of planned work they only make an idea again. Whether they can is in ideas.test.ts (B65).
  expect(wrong(parked, { outcome: "park" })).toBeUndefined();
  for (const call of [{ outcome: "drop" }, { outcome: "merge", into: other }] as const)
    expect(wrong(parked, call)).toBe(
      "You have already accepted this, so there's nothing left to decide.",
    );
  // The words for agents aren't for them.
  expect(wrong(other, { outcome: "accept", doneBy: "Scout" })).toBe(triageWords.mine);
  expect(wrong(other, { leave: true })).toBe(triageWords.mine);
  expect(wrong(other, {})).toBe(triageWords.outcome);
});

test("the second to answer is told who did, and what", () => {
  const d = desk("delegated");
  const target = d.act(issue("Quiet the power supply"));
  const told = (call: TriageCall, as?: As) => {
    const id = d.bug("Hum");
    d.tell(id, call, as);
    expect(d.ask(id, { outcome: "accept" })).toEqual(no(answeredWords(d.state.p, d.item(id))));
    return answeredWords(d.state.p, d.item(id)).split(",")[0];
  };
  expect(told({ outcome: "accept" })).toBe("Coordinator has already accepted this");
  expect(told({ outcome: "merge", into: target })).toBe(
    "Coordinator has already merged this into PS-1",
  );
  expect(told({ outcome: "park" })).toBe("Coordinator has already kept this for later");
  expect(told({ outcome: "drop" }, owner)).toBe("The owner has already dropped this");
});

test("a bug the owner filed when they failed a check is one they reported", () => {
  const d = desk("delegated");
  const id = d.act(issue("Trim the oscillator"));
  const bug = { id: crypto.randomUUID(), title: "Still hums" };
  d.act({ type: "return", id, request: d.deliver(id), note: "Hums", bug });
  expect(d.item(bug.id)).toMatchObject({ found: expect.any(String), stage: "To do" });
  expect(ownersIn(d.state.p, d.item(bug.id), d.items())).toBe("reported");
  expect(refusal(() => d.act({ type: "dismiss", id: bug.id }, asCoordinator))).toEqual({
    reason: "forbidden",
    why: ownersWords.reported,
  });
  // The owner puts it away as before.
  d.act({ type: "dismiss", id: bug.id });
  expect(d.item(bug.id).suggestion).toBe("dismissed");
});

test("what of the owner's keeps agents from putting work away, once it is planned too", () => {
  const d = desk("delegated");
  const why = (id: string) => ownersIn(d.state.p, d.item(id), d.items());
  const bugs = [d.mine("Loose knob"), d.mine("No sound", { suggestion: undefined, lane: "Now" })];
  d.tell(bugs[0] as string, { outcome: "accept" });
  expect(bugs.map(why)).toEqual(["reported", "reported"]);

  const byOwner = d.bug("Hum");
  d.act({ type: "accept", id: byOwner });
  // Starting it accepts it, whatever the write is called.
  const started = d.change(d.bug("Hiss"), { suggestion: "accepted", stage: "Doing" });
  const byAgent = d.bug("Click");
  d.tell(byAgent, { outcome: "accept" });
  expect([byOwner, started, byAgent].map(why)).toEqual(["accepted", "accepted", undefined]);
  // Put back and accepted by an agent, it is no longer the owner's word.
  d.change(byAgent, { title: "Click on every note" });
  expect(why(byAgent)).toBeUndefined();

  const target = d.act(issue("Quiet the power supply"));
  expect(why(target)).toBeUndefined();
  d.tell(d.bug("Buzz"), { outcome: "merge", into: target });
  expect(why(target)).toBeUndefined();
  const between = d.bug("Buzz again");
  d.tell(d.mine("It buzzes"), { outcome: "merge", into: between }, owner);
  d.tell(between, { outcome: "merge", into: target });
  expect(why(target)).toBe("merged");
  const second = d.act(issue("Shorten the cable"));
  d.tell(d.bug("Too long"), { outcome: "merge", into: second }, owner);
  expect(why(second)).toBe("merged");
  const third = d.act(issue("Turn the knob"));
  d.tell(d.mine("It turns the wrong way"), { outcome: "merge", into: third });
  expect(why(third)).toBe("merged");
});

test("nothing at or under what is out of the plan because of triage is worked on", () => {
  const d = desk("delegated");
  const id = d.bug("Hum");
  const sub = d.act(issue("Fix the hum", { kind: "Subtask", parent: id }));
  const step = d.act(issue("Measure it", { kind: "Subtask", parent: sub }));
  const above = (which: string) => waitsAbove(d.state.p, d.item(which), d.items())?.id;
  expect([id, sub, step].map(above)).toEqual([id, id, id]);
  d.change(id, { suggestion: "parked" }, owner, { type: "triage", triage: { outcome: "park" } });
  expect([id, sub, step].map(above)).toEqual([id, id, id]);
  d.tell(id, { outcome: "accept" }, owner);
  expect([id, sub, step].map(above)).toEqual([undefined, undefined, undefined]);
  // Planned work that the owner put away is no more to work on. It isn't out of the plan
  // because of triage, so it comes back as before.
  d.act({ type: "dismiss", id });
  expect([id, sub, step].map(above)).toEqual([id, id, id]);
  expect(outOfPlan(d.state.p, d.item(id))).toBe(false);
  d.act({ type: "accept", id });
  expect([id, sub, step].map(above)).toEqual([undefined, undefined, undefined]);
  // What an agent put away an agent can take up again.
  const planned = d.act(issue("Purple case"));
  d.act({ type: "dismiss", id: planned }, asCoordinator);
  expect(above(planned)).toBeUndefined();
  expect(outOfPlan(d.state.p, d.item(planned))).toBe(false);
});

test("only the one that reported it changes its text, and only while it waits", () => {
  const d = desk("delegated");
  const target = d.act(issue("Quiet the power supply"));
  const text = (id: string, as: As = asBuilder) =>
    textWrong(d.state.p, d.item(id), d.who(as, "delegated"));
  const id = d.bug("Hum");
  expect([text(id), text(id, asCoordinator), text(id, otherSession)]).toEqual([
    undefined,
    triageWords.text,
    triageWords.text,
  ]);
  expect(text(d.mine("Loose knob"), asCoordinator)).toBe(triageWords.text);
  const left = d.bug("Click");
  d.tell(left, { leave: true });
  expect(text(left)).toBe(triageWords.textTheirs);
  for (const call of [
    { outcome: "merge", into: target },
    { outcome: "park" },
    { outcome: "drop" },
  ] as const) {
    const away = d.bug("Hiss");
    d.tell(away, call);
    const parked = call.outcome === "park";
    expect(text(away)).toBe(triageWords[parked ? "textParked" : "textAway"]);
  }
  d.tell(id, { outcome: "accept" });
  expect([text(id, asCoordinator), text(target)]).toEqual([undefined, undefined]);
});

test("advice counts until the text changes, and says when it can't be done any more", () => {
  // In Hands-on, where a coordinator only advises.
  const d = desk("hands-on");
  const target = d.act(issue("Quiet the power supply"));
  const id = d.bug("Hum");
  const latest = () => adviceOn(d.state.p, d.item(id), d.items());
  expect(latest()).toBeUndefined();
  d.tell(id, { outcome: "park", note: "Not now" });
  d.tell(id, { outcome: "merge", into: target, note: "The same coil" });
  expect(latest()).toMatchObject({
    outcome: "merge",
    into: { type: "item", id: target },
    note: "The same coil",
    by: { agent: "Coordinator" },
  });
  expect(latest()).not.toHaveProperty("gone");
  expect(latest()).not.toHaveProperty("left");
  expect(trailOf(d.state.p, id)?.advice).toHaveLength(2);
  d.change(target, { stage: "Done" });
  expect(latest()?.gone).toMatch(/^PS-1 is done/);
  // Another lane is no other text.
  d.change(id, { lane: "Next" });
  expect(latest()).toBeDefined();
  d.change(id, { description: "Scope\nOnly on batteries" }, asBuilder);
  expect(latest()).toBeUndefined();
  d.change(target, { stage: "To do" });
  d.tell(id, { outcome: "accept", under: target }, asReader);
  expect(latest()).toMatchObject({ outcome: "accept", under: target });
  d.change(id, { title: "Hum on batteries" }, asBuilder);
  expect(latest()).toBeUndefined();
  d.tell(id, { outcome: "park" });
  d.tell(id, { outcome: "drop" }, owner);
  expect(latest()).toBeUndefined();
  // Put back, it starts afresh.
  d.tell(id, { outcome: "back" }, owner);
  expect(latest()).toBeUndefined();
});

test("whether it came as a report or as an idea", () => {
  const d = desk();
  /** As it was stored before B64, when no item said what it came as. */
  const of = (id: string) => {
    const { origin: _, ...item } = d.item(id);
    return originOf(item);
  };
  expect(of(d.bug("Hum"))).toBe("report");
  expect(of(d.report("A second voice", { description: "It would sound fuller" }))).toBe("idea");
  expect(of(d.report("Scoped", { description: "Scope of the synth" }))).toBe("idea");
  // What the item says comes first.
  const said = (id: string) => originOf(d.item(id));
  expect(said(d.change(d.bug("Hum"), { origin: "idea" }))).toBe("idea");
  expect(said(d.mine("Loose knob"))).toBe("report");
});

test("answers from before triage had its own entries count the same", () => {
  const d = desk("checkpoints");
  const [taken, dropped, restored] = [d.bug("Hum"), d.bug("Click"), d.bug("Hiss")];
  // As Hub wrote them then, when an agent could still answer with these.
  const accept = (id: string, as: As) =>
    d.change(id, { suggestion: "accepted", lane: "Next" }, as, { type: "accept" });
  const dismiss = (id: string, as: As) =>
    d.change(id, { suggestion: "dismissed" }, as, { type: "dismiss" });
  accept(taken, asCoordinator);
  d.act({ type: "dismiss", id: dropped });
  dismiss(restored, asCoordinator);
  d.act({ type: "accept", id: restored });
  const answers = [taken, dropped, restored].map((id) => {
    const a = trailOf(d.state.p, id)?.answer;
    return [a?.outcome, a?.by.agent ?? "owner", a?.note];
  });
  expect(answers).toEqual([
    ["accept", "Coordinator", undefined],
    ["drop", "owner", undefined],
    ["accept", "owner", undefined],
  ]);
  expect(trailOf(d.state.p, d.act(issue("Quiet the power supply")))).toBeUndefined();
  // Only what the owner wrote since the last answer counts as touching it.
  const again = d.bug("Buzz");
  dismiss(again, asCoordinator);
  d.act({ type: "comment", id: again, note: "Hm" });
  expect(trailOf(d.state.p, again)?.touched).toBe(true);
  accept(again, asCoordinator);
  expect(trailOf(d.state.p, again)?.touched).toBe(false);
  // An idea the owner parked at once never waited, and can still be answered.
  const idea = d.act(issue("A second voice", {}, { suggest: "park" }));
  expect(trailOf(d.state.p, idea)?.answer?.outcome).toBe("park");
  expect(outOfPlan(d.state.p, d.item(idea))).toBe(true);
  expect(d.tell(idea, { outcome: "accept" }, owner)).toEqual(done);
});

test("one name has a limit in a project, and nobody else is held up by it", () => {
  const d = desk();
  const first = d.bug("Report 1");
  const template = d.item(first);
  const full = (agent: string) => tooMany(d.state.p, agent, d.items(), "report");
  // Written into the history in one go: fifty writes would take their time.
  const entry = d.state.p.history.at(-1);
  const more = Array.from({ length: triageLimit - 2 }, (_, n) => ({
    ...entry,
    revision: d.state.p.revision + n + 1,
    session: `other-${n}`,
    work: { type: "create", item: { ...template, id: crypto.randomUUID(), title: `Report ${n}` } },
  }));
  const history = [...d.state.p.history, ...more];
  d.state.p = project.parse({ ...d.state.p, revision: d.state.p.revision + more.length, history });
  expect(full("Builder")).toBeUndefined();
  d.bug("The last one");
  expect([full("Builder"), full("Reader")]).toEqual([triageWords.limit, undefined]);
  // By name, whichever session, and neither another agent nor the owner is held up.
  for (const as of [asBuilder, otherSession])
    expect(refusal(() => d.bug("One more", {}, as))).toEqual({
      reason: "limited",
      why: triageWords.limit,
    });
  d.bug("Another agent's", {}, asReader);
  d.act(issue("The owner's", {}, { suggest: true, origin: "report" }));
  // What isn't in triage has no limit of its own.
  d.act(issue("Quiet the power supply"), asBuilder);
  // Only what waits counts, whoever settles it.
  d.tell(first, { outcome: "park" }, owner);
  expect(full("Builder")).toBeUndefined();
  d.bug("One more");
});

test("what agents decided, and what became of an agent's reports", () => {
  const d = desk("delegated");
  const day = 86_400_000;
  const since = now.getTime() - 7 * day;
  const target = d.act(issue("Quiet the power supply"));
  const [old, taken, merged, own, theirs, undone, helped] = [
    "Old",
    "Hum",
    "Click",
    "Hiss",
    "Buzz",
    "Pop",
    "Crack",
  ].map((title) => d.bug(title)) as [string, string, string, string, string, string, string];
  d.tell(old, { outcome: "drop" }, asCoordinator, new Date(since - 1));
  d.tell(taken, { outcome: "accept" }, asCoordinator, new Date(since));
  d.tell(merged, { outcome: "merge", into: target });
  d.tell(own, { outcome: "drop" }, asBuilder);
  d.tell(theirs, { outcome: "park" }, owner);
  d.tell(undone, { outcome: "drop" });
  d.tell(undone, { outcome: "back" });
  d.tell(helped, { outcome: "drop", doneBy: "Scout" }, asBuilder);
  const list = decidedByAgents(d.state.p, since);
  expect(list.map(({ id, withdrew }) => [id, withdrew])).toEqual([
    [helped, undefined],
    [own, true],
    [merged, undefined],
    [taken, undefined],
  ]);
  expect(list[0]?.answer.doneBy).toBe("Scout");
  // The reporter hears of all but what it withdrew, by name, so its next session does too.
  const became = () => whatBecame(d.state.p, "Builder", since).map(({ id }) => id);
  expect(became()).toEqual([helped, theirs, merged, taken]);
  expect(whatBecame(d.state.p, "Coordinator", since)).toEqual([]);
  // Dropped by another session of the same name in Delegated, nobody withdrew it.
  const other = d.bug("Rattle");
  d.tell(other, { outcome: "drop" }, otherSession);
  expect(became()[0]).toBe(other);
  for (let n = 0; n < reportsLimit; n++) d.tell(d.bug(`More ${n}`), { outcome: "park" });
  expect(became()).toHaveLength(reportsLimit);
});

test("accepted work that was put away since says so to the owner and to whoever reported it", () => {
  const d = desk("delegated");
  const day = 86_400_000;
  const since = now.getTime() - 7 * day;
  const agents = () => decidedByAgents(d.state.p, since);
  const became = (as = "Builder") => whatBecame(d.state.p, as, since);
  const id = d.bug("Hum");
  d.tell(id, { outcome: "accept" });
  expect(agents()).toEqual([{ id, answer: expect.objectContaining({ outcome: "accept" }) }]);
  expect(became()).toEqual(agents());
  d.act({ type: "dismiss", id }, asCoordinator);
  const away = { by: expect.objectContaining({ agent: "Coordinator" }) };
  expect(agents()).toEqual([
    {
      id,
      answer: expect.objectContaining({ outcome: "accept" }),
      away: expect.objectContaining(away),
    },
  ]);
  expect(became()).toEqual(agents());
  // Something else written on it changes nothing, and once it is back it was accepted.
  d.act({ type: "comment", id, note: "Heard it again" }, asBuilder);
  expect(agents()[0]?.away?.by.agent).toBe("Coordinator");
  d.act({ type: "accept", id });
  expect(agents()[0]).not.toHaveProperty("away");
  // Its own reporter knows that it put it away.
  const mine = d.bug("Hiss");
  d.tell(mine, { outcome: "accept" });
  d.act({ type: "dismiss", id: mine }, asBuilder);
  expect(agents().map((one) => one.id)).toEqual([mine, id]);
  // The latest of either comes first.
  d.act({ type: "dismiss", id });
  expect(agents().map((one) => one.id)).toEqual([id, mine]);
  expect(became().map((one) => one.id)).toEqual([id]);
  // What the owner accepted and an agent put away is something an agent decided too.
  const theirs = d.bug("Click", {}, asCoordinator);
  d.tell(theirs, { outcome: "accept" }, owner);
  expect(agents().map((one) => one.id)).not.toContain(theirs);
  // A long time after the answer it is news again. It goes by when it was put away.
  const old = d.bug("Buzz");
  d.tell(old, { outcome: "accept" }, asCoordinator, new Date(since - day));
  expect(became().map((one) => one.id)).not.toContain(old);
  d.act({ type: "dismiss", id: old });
  expect(became()[0]).toMatchObject({ id: old, away: { by: { actor: "Owner" } } });
  // The answer was an agent's a week ago, and the owner's now.
  expect(agents().map((one) => one.id)).not.toContain(old);
  // Put back into triage and answered again, only the new answer counts.
  d.act({ type: "accept", id: old });
  d.tell(old, { outcome: "back" }, owner);
  d.tell(old, { outcome: "accept" }, owner);
  expect(became()[0]).toMatchObject({ id: old, answer: { by: { actor: "Owner" } } });
  expect(became()[0]).not.toHaveProperty("away");
});

test("the action takes one answer, and says no more than the item and what should happen", () => {
  const d = desk("delegated");
  const id = d.bug("Hum");
  const takes = (more: object) =>
    workCommand.safeParse({
      projectId: d.state.p.id,
      requestId: crypto.randomUUID(),
      expectedRevision: 1,
      action: { type: "triage", id, ...more },
    }).success;
  for (const outcome of triageOutcomes) expect(takes({ outcome, note: "Why" })).toBe(true);
  expect(takes({ outcome: "merge", into: id, doneBy: "Scout" })).toBe(true);
  expect(takes({ outcome: "accept", under: id })).toBe(true);
  expect(takes({ leave: true })).toBe(true);
  // What goes with what is for core to say, with words.
  expect(takes({})).toBe(true);
  expect(takes({ outcome: "ignore" })).toBe(false);
  expect(takes({ outcome: "drop", leave: false })).toBe(false);
  expect(takes({ outcome: "drop", advice: true })).toBe(false);
  expect(takes({ outcome: "drop", note: "" })).toBe(false);
  // Only planned work or a requirement is named, and only by its ID.
  expect(takes({ outcome: "merge", into: { type: "item", id } })).toBe(false);
});
