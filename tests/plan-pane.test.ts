import { expect, test } from "vitest";
import type { ReviewLevel, WorkInput } from "../packages/contracts/work";
import { planYes } from "../packages/core/answerNames";
import { carriedFrom, goesAlong, wentWords } from "../packages/core/answers";
import { ownerRows } from "../packages/core/attention";
import { settledWords, wholeText } from "../packages/core/checks";
import { Drafts, keptWords } from "../packages/core/drafts";
import { waitingLine } from "../packages/core/levelPage";
import { needsYou, needWords } from "../packages/core/now";
import {
  nextPlan,
  planCovers,
  planPane,
  planSaved,
  planSettled,
  startLine,
} from "../packages/core/planPage";
import { planAsk, planChoice } from "../packages/core/plans";
import { type Request, requests } from "../packages/core/requests";
import { workspace } from "../packages/core/work";
import { goesBy } from "./fixtures/levels";
import { asBuilder, asCoordinator, bench, issue, now } from "./fixtures/requirements";
import { said } from "./fixtures/said";

/* What the owner's screens say about a plan (B63): in the pane, on the work and in the activity. */

const [question, why] = ["Swap the op-amp", "A TL072 for the 741.\nYou hear less hiss."];
/** A title inside a sentence. */
const apart = (title: string) => `“${title}”`;

function planning(key?: string) {
  const b = bench(key);
  const level = (to: ReviewLevel | null) => b.act({ type: "level", level: to });
  level("hands-on");
  const id = b.act(issue("Trim the oscillator", { description: "It drifts by a cent." }));
  const read = (request: string) => requests(b.state.p).get(request) as Request;
  const send = (on = id, as = asBuilder) =>
    b.act({ type: "ask", id: on, kind: "decide", decide: planAsk(question, why) } as WorkInput, as);
  const say = (request: string, more: object) =>
    b.act({
      type: "answer",
      id: read(request).on,
      request,
      outcome: "answered",
      ...more,
    } as WorkInput);
  const go = (request: string) => say(request, { choice: planChoice.go });
  const no = (request: string, note = "Keep the 741") =>
    say(request, { choice: planChoice.no, note });
  const part = (title: string, more: object = {}, as?: typeof asBuilder) =>
    b.act(
      { type: "create", fields: { kind: "Subtask", title, parent: id, ...more } } as WorkInput,
      as,
    );
  const claim = (on = id, as = asBuilder) =>
    b.act({ type: "claim", id: on, worker: { kind: "Agent", name: as.agent ?? "" } }, as);
  /** Tries something out on a copy, with an ID of its own since what is worked out is kept by that. */
  const trying = <T>(play: () => T) => {
    const { p } = b.state;
    b.state.p = { ...p, id: crypto.randomUUID() };
    try {
      return play();
    } finally {
      b.state.p = p;
    }
  };
  /** Whether an agent could start it now, without starting it. */
  const starts = (on = id) =>
    trying(() => {
      try {
        claim(on);
        return true;
      } catch {
        return false;
      }
    });
  const pane = (request: string, level?: ReviewLevel) => {
    const words = planPane(b.state.p, read(request), goesBy(level && { level }));
    if (!words) throw Error("No plan");
    return words;
  };
  const line = (on = id) => startLine(b.state.p, b.item(on), workspace(b.state.p).items, goesBy());
  return { b, id, level, read, send, say, go, no, part, claim, trying, starts, pane, line };
}

test("a plan's pane says who wants to start on what, and what a go-ahead also covers (B63)", () => {
  const { b, id, read, send, part, go, starts, pane } = planning();
  const early = part("Cut it");
  part("Started", { stage: "Doing" });
  // An agent's own step goes by the work it is for, and nobody starts on what the owner hasn't taken in.
  part("Measure it", {}, asBuilder);
  const idea = { kind: "Subtask", title: "Polish it", parent: id };
  b.act({ type: "create", fields: idea, suggest: true } as WorkInput, asBuilder);
  b.act({ type: "dismiss", id: part("Paint it red") });
  const request = send();
  expect(pane(request)).toEqual({
    who: "Builder",
    work: "PS-1",
    before: [],
    brief: question,
    plan: why,
    wrote: { said: "PS-1, as you wrote it", own: true },
    under: `Under it: PS-2 ${apart("Cut it")}.`,
    also: "Approving it also lets Builder start on PS-2.",
    starts: true,
    next: "If you approve, Builder can start on PS-1. You'll still review the finished work.",
    afterNo: "Agents can't start on PS-1 until you approve a new plan.",
  });
  // What an agent changes since isn't covered, so it isn't said to be. What they add is.
  b.move(early, { title: "Cut it short" }, asBuilder);
  for (const part of ["under", "also"]) expect(pane(request)).not.toHaveProperty(part);
  const more = ["Sand it", "Paint it"].map((title) => part(title));
  expect(planCovers(b.state.p, read(request)).map((i) => i.id)).toEqual(more);
  expect(pane(request).also).toBe("Approving it also lets Builder start on PS-7 and PS-8.");
  for (const title of ["Pack it", "Ship it", "Sell it", "Bill it"]) part(title);
  expect(pane(request).also).toBe("Approving it also lets Builder start on 6 issues under it.");
  expect(pane(request).under).toBe(
    `Under it: PS-7 ${apart("Sand it")}, PS-8 ${apart("Paint it")}, PS-9 ${apart("Pack it")}, PS-10 ${apart("Ship it")}, PS-11 ${apart("Sell it")} and 1 more.`,
  );
  // It is what the claim then does, for each of them.
  expect([id, early, ...more].map((on) => starts(on))).toEqual([false, false, false, false]);
  go(request);
  expect([id, early, ...more].map((on) => starts(on))).toEqual([true, false, true, true]);
});

test("a bug from a failed check needs no plan, so a go-ahead isn't said to cover it (B63)", () => {
  const { b, read, send, part, starts, pane } = planning();
  const cut = part("Cut it", { stage: "Doing" });
  b.act({ type: "claim", id: cut, worker: { kind: "Agent", name: "Builder" } }, asBuilder);
  const check = b.act({ type: "review", id: cut, note: "Ready", release: true }, asBuilder);
  const bug = { id: crypto.randomUUID(), title: "Too short" };
  b.act({ type: "return", id: cut, request: check, note: "Too short", bug });
  expect(starts(bug.id)).toBe(true);
  const request = send();
  expect(planCovers(b.state.p, read(request))).toEqual([]);
  expect(pane(request).next).toBe(
    "If you approve, Builder can start on PS-1. You'll still review the finished work.",
  );
});

test("where the owner checks less by now, a plan says that nobody waits for it (B63)", () => {
  const { b, id, level, read, send, starts, pane } = planning();
  const request = send();
  level("checkpoints");
  expect(pane(request)).toMatchObject({
    next: "You no longer have to approve plans here, so an agent may start without your answer.",
    afterNo: "You no longer have to approve plans here, so an agent may start anyway.",
  });
  expect(starts()).toBe(true);
  // By the owner's default too, once the project has no level of its own.
  level(null);
  expect(pane(request, "hands-on").next).toBe(
    "If you approve, Builder can start on PS-1. You'll still review the finished work.",
  );
  expect(pane(request, "delegated").next).toMatch(/^You no longer have to approve plans here/);
  // Another question is no plan.
  const ask = { question: "Which op-amp?", options: [], fallback: "The 741" };
  const other = b.act({ type: "ask", id, kind: "decide", decide: ask } as WorkInput, asBuilder);
  expect(planPane(b.state.p, read(other), goesBy())).toBeUndefined();
  expect(planSettled(b.state.p, read(other))).toBeUndefined();
});

test("a plan says what else keeps the work from starting, and so does the line once it's saved (B63)", () => {
  const { b, id, read, send, go, trying, starts, pane } = planning();
  const [parts, case_] = ["Order parts", "Print the case"].map((title) => b.act(issue(title)));
  const said = (request: string) => {
    const until = pane(request).next.match(/start on PS-1 once (.*?)\. You'll still review/)?.[1];
    const saved = planSaved(b.state.p, read(request), planChoice.go);
    expect(saved).toBe(`Builder can start on PS-1${until ? ` once ${until}` : ""}.`);
    // What it says is what the claim does once they say go ahead.
    const can = trying(() => {
      go(request);
      return starts();
    });
    expect(can).toBe(!until);
    // So the button promises that work starts only when it does (B149).
    expect(planYes(pane(request).starts)).toBe(until ? "Approve the plan" : "Approve and start");
    return until;
  };
  const request = send();
  expect(said(request)).toBeUndefined();
  b.move(id, { dependencies: [parts] });
  expect(said(request)).toBe("PS-2 is done");
  b.move(id, { dependencies: [parts, case_] });
  expect(said(request)).toBe("PS-2 and PS-3 are done");
  b.act({ type: "hold", id, reason: "Waiting for parts" });
  expect(said(request)).toBe("you've taken it off hold and PS-2 and PS-3 are done");
  b.act({ type: "unhold", id } as WorkInput);
  b.move(id, { dependencies: [] });
  const four = ["One", "Two"].map((title) => b.act(issue(title)));
  b.move(id, { dependencies: [parts, case_, ...four] });
  expect(said(request)).toBe("the 4 issues that block it are done");
  // Work they moved back while a question stops it waits for that answer first.
  const held = planning();
  held.b.move(held.id, { stage: "Doing" });
  held.claim();
  const ask = { question: "Which op-amp?", options: [], fallback: "The 741" };
  held.b.act(
    { type: "ask", id: held.id, kind: "decide", decide: ask, blocks: true } as WorkInput,
    asBuilder,
  );
  held.b.act({ type: "release", id: held.id }, asBuilder);
  held.b.move(held.id, { stage: "To do" });
  expect(held.pane(held.send()).next).toMatch(
    /can start on PS-1 once you've answered the question about it\./,
  );
  // A plan for a piece under it isn't in its way. One for the work above is in the way of that piece.
  const { id: piece, ...other } = planning();
  const sub = other.part("Cut it");
  const below = other.send(sub);
  const above = other.send(piece);
  expect(other.pane(above).next).toBe(
    "If you approve, Builder can start on PS-1. You'll still review the finished work.",
  );
  expect(other.pane(below).next).toBe(
    "If you approve, Builder can start on PS-2 once you've answered the plan for PS-1. You'll still review the finished work.",
  );
  other.go(below);
  expect(other.starts(sub)).toBe(false);
  // A plan sent after the one they just answered isn't called the same.
  const again = planning();
  const first = again.send();
  again.go(first);
  again.b.move(again.id, { title: "Trim it" }, asBuilder);
  again.send();
  expect(planSaved(again.b.state.p, again.read(first), planChoice.go)).toBe(
    "Builder can start on PS-1 once you've answered the new plan for it.",
  );
  expect(again.starts()).toBe(false);
});

test("the work is said to be in the words of everyone who wrote what shows (B63)", () => {
  const { b, id, send, part, pane } = planning();
  const wrote = (request: string) => pane(request).wrote;
  // An agent's title leaves the description the owner's.
  b.move(id, { title: "Trim it" }, asCoordinator);
  const early = send();
  expect(wrote(early)).toEqual({ said: "PS-1, as Coordinator changed it", own: true });
  // A change of the owner's leaves the plan, and one of an agent's before it was sent is theirs.
  b.move(id, { description: "It drifts by two cents." }, asCoordinator);
  const request = send();
  expect(wrote(request)).toEqual({ said: "PS-1, as Coordinator changed it", own: false });
  b.move(id, { priority: "High" });
  expect(wrote(request)?.own).toBe(false);
  // The title is the agent's still, and once that is the owner's too they have changed it all.
  b.move(id, { description: "It drifts." });
  expect(wrote(request)).toEqual({ said: "PS-1, as you and Coordinator wrote it", own: true });
  b.move(id, { title: "Trim the oscillator" });
  expect(wrote(request)).toEqual({ said: "PS-1, as you changed it", own: true });
  b.move(id, { description: " " });
  expect(wrote(request)).toBeUndefined();
  const theirs = b.act(
    issue("Fit the jack", { description: "Drill 6 mm." }, { suggest: true }),
    asBuilder,
  );
  b.act({ type: "accept", id: theirs });
  const filed = send(theirs);
  expect(wrote(filed)).toEqual({ said: "PS-2, as Builder wrote it", own: false });
  // The owner puts right a title over an agent's description, which isn't theirs for that.
  b.move(theirs, { title: "Fit a jack" });
  expect(wrote(filed)).toEqual({ said: "PS-2, as you and Builder wrote it", own: false });
  b.move(theirs, { title: "Fit the jack." }, asCoordinator);
  expect(wrote(send(theirs))?.said).toBe("PS-2, as Builder and Coordinator wrote it");
  // Without a description the title is all there is to go by, and an agent's doesn't pass unsaid.
  const plain = b.act(issue("Paint it"));
  expect(wrote(send(plain))).toBeUndefined();
  b.move(plain, { title: "Paint it and drop the filter" }, asBuilder);
  expect(wrote(send(plain))?.said).toBe("PS-3, as Builder changed it");
  // So does one that took the description away.
  const cleared = b.act(issue("Sand it", { description: "By hand." }));
  b.move(cleared, { description: "" }, asBuilder);
  expect(wrote(send(cleared))?.said).toBe("PS-4, as Builder changed it");
  // Nothing shows of one that only filed it, once the title is the owner's.
  const short = b.act(issue("Bend it", {}, { suggest: true }), asBuilder);
  b.act({ type: "accept", id: short });
  b.move(short, { title: "Bend the plate" });
  expect(wrote(send(short))).toBeUndefined();
  // In a project with no keys the work goes by its title.
  const bare = planning("");
  expect(bare.pane(bare.send())).toMatchObject({ work: apart("Trim the oscillator") });
  expect(part("One")).toBeTruthy();
});

test("a plan says what became of the ones before it (B63)", () => {
  const { b, id, send, go, no, pane } = planning();
  const first = send();
  no(first);
  const second = send();
  expect(pane(second).before).toEqual([
    { said: "You sent back the last plan and wrote:", note: "Keep the 741" },
  ]);
  // One they never answered comes between, and what they wanted different still counts.
  b.move(id, { description: "It drifts a lot." }, asCoordinator);
  const third = send();
  expect(pane(third).before).toEqual([
    { said: "You sent back an earlier plan and wrote:", note: "Keep the 741" },
    { said: "Coordinator changed PS-1 after the last plan, so here's a new one." },
  ]);
  go(third);
  b.move(id, { title: "Trim it" }, asBuilder);
  const fourth = send();
  expect(pane(fourth).before).toEqual([
    { said: "You approved the last plan, but Builder has changed PS-1 since." },
  ]);
  // The agent that changed it is the one that sent this plan.
  b.move(id, { title: "Trim it twice" }, asBuilder);
  send();
  b.move(id, { title: "Trim it once" }, asBuilder);
  expect(pane(send()).before.at(-1)).toEqual({
    said: "Builder changed PS-1 and sent you a new plan.",
  });
  // One that ended because they started the work themselves is nothing to say.
  const other = planning();
  other.send();
  other.b.move(other.id, { stage: "Doing" });
  other.b.move(other.id, { stage: "To do" });
  expect(other.pane(other.send()).before).toEqual([]);
});

test("a settled plan says what became of it, on the work and in the activity (B63)", () => {
  type Play = (x: ReturnType<typeof planning>, request: string) => unknown;
  const go: Play = (x, request) => x.go(request);
  const sent = "Builder sent you a plan for this";
  const cases: [Play, string, string | undefined, waits?: true][] = [
    [go, "You approved this plan.", "You approved the plan for this"],
    [(x, request) => x.no(request), "You sent this plan back.", "You sent back the plan for this"],
    [
      ({ say }, request) => say(request, { outcome: "dismissed" }),
      "You dismissed this plan.",
      undefined,
    ],
    [
      ({ b, id }) => b.move(id, { stage: "Doing" }),
      "You started PS-1, so you don't need to answer this plan.",
      undefined,
    ],
    [
      ({ b, id }) => b.move(id, { stage: "Done" }),
      "You finished PS-1, so you don't need to answer this plan.",
      undefined,
    ],
    [
      ({ b, id }) => b.act({ type: "dismiss", id }),
      "You marked PS-1 as won't do, so you don't need to answer this plan.",
      undefined,
    ],
    [
      ({ b, id }) => b.move(id, { title: "Cut it" }, asCoordinator),
      "Coordinator changed PS-1 after this plan was sent, so the plan is out of date.",
      undefined,
    ],
    // One they had said go ahead to says what has ended that, also once another has come.
    [
      (x, request) => {
        go(x, request);
        x.b.move(x.id, { title: "Cut it" }, asCoordinator);
        x.send();
      },
      "You approved this plan, but Coordinator has changed PS-1 since.",
      sent,
    ],
    [
      (x, request) => {
        go(x, request);
        x.b.move(x.id, { stage: "Done" });
        x.b.move(x.id, { stage: "To do" });
      },
      "You approved this plan, but you've finished PS-1 since.",
      undefined,
    ],
    // What is done to work that is finished says nothing new of that.
    [
      (x, request) => {
        go(x, request);
        x.b.move(x.id, { stage: "Done" });
        x.b.move(x.id, { priority: "High" });
        x.b.move(x.id, { stage: "To do" });
      },
      "You approved this plan, but you've finished PS-1 since.",
      undefined,
    ],
    [
      (x, request) => {
        go(x, request);
        x.b.move(x.id, { stage: "Done" });
        x.b.move(x.id, { title: "Cut it" }, asCoordinator);
        x.b.move(x.id, { stage: "To do" });
      },
      "You approved this plan, but Coordinator has changed PS-1 since.",
      undefined,
    ],
    // What the work was waiting for is part of what they read, if an agent takes that away.
    [
      ({ b, id }) => b.move(id, { dependencies: [] }, asCoordinator),
      "Coordinator changed what blocks PS-1 after this plan was sent, so the plan is out of date.",
      undefined,
      true,
    ],
    [
      (x, request) => {
        go(x, request);
        x.b.move(x.id, { dependencies: [] }, asCoordinator);
      },
      "You approved this plan, but Coordinator has changed what blocks PS-1 since.",
      undefined,
      true,
    ],
    // Something an agent added after the answer was never part of it, and the owner knows what they do.
    [
      (x, request) => {
        go(x, request);
        const { dependencies } = x.b.item(x.id);
        const more = x.b.act(issue("Print the case"));
        x.b.move(x.id, { dependencies: [...dependencies, more] }, asCoordinator);
        x.b.move(x.id, { dependencies }, asCoordinator);
        x.b.move(x.id, { dependencies: [] });
      },
      "You approved this plan.",
      undefined,
      true,
    ],
    // The owner's own changes don't end it, and a start makes good on it.
    [
      (x, request) => {
        go(x, request);
        x.b.move(x.id, { title: "Cut it" });
      },
      "You approved this plan.",
      undefined,
    ],
    [
      (x, request) => {
        go(x, request);
        x.b.move(x.id, { title: "Cut it" });
        x.claim();
        x.b.move(x.id, { description: "By 2 mm" }, asBuilder);
      },
      "You approved this plan.",
      undefined,
    ],
  ];
  for (const [play, words, entry, waits] of cases) {
    const x = planning();
    // An agent's change before the plan was sent is part of what they read.
    x.b.move(x.id, { description: "It drifts by two cents." }, asCoordinator);
    if (waits) x.b.move(x.id, { dependencies: [x.b.act(issue("Order parts"))] });
    const request = x.send();
    const { p: before } = x.b.state;
    expect(planSettled(before, x.read(request))).toBeUndefined();
    expect(settledWords(x.read(request), before)).toBe("waiting for you");
    expect(said(before)).toBe(sent);
    // Now's row names it as a plan, and it goes once it is settled.
    const row = () => ownerRows([x.b.state.p], now).filter((one) => one.kind === "decide");
    expect(row()).toMatchObject([{ title: question, line: "Plan for “Trim the oscillator”" }]);
    play(x, request);
    expect(planSettled(x.b.state.p, x.read(request))).toBe(words);
    expect(settledWords(x.read(request), x.b.state.p)).toBe(
      words.replace(/^You/, "you").replace(/\.$/, ""),
    );
    if (entry) expect(said(x.b.state.p)).toBe(entry);
    else expect(said(x.b.state.p)).not.toContain("plan");
    expect(row()).toHaveLength(entry === sent ? 1 : 0);
  }
  const x = planning();
  const r = x.read(x.send());
  expect(planSaved(x.b.state.p, r, planChoice.go)).toBe("Builder can start on PS-1.");
  expect(planSaved(x.b.state.p, r, planChoice.no)).toBe("Builder will get your note.");
});

test("an answer to any other question keeps its name in the activity (B63)", () => {
  const { b, id, read, send, say } = planning();
  const last = () => said(b.state.p);
  const options = [{ title: "741" }, { title: "TL072" }];
  const ask = { question: "Which op-amp?", options, fallback: "The 741" };
  const other = b.act(
    { type: "ask", id, kind: "decide", decide: { ...ask, options: [] } } as WorkInput,
    asBuilder,
  );
  expect(last()).toBe("Builder asked you about this");
  say(other, { note: "The 741", decision: { id: crypto.randomUUID() } });
  expect(last()).toBe("You answered the question about this");
  const third = b.act({ type: "ask", id, kind: "decide", decide: ask } as WorkInput, asBuilder);
  say(third, { choice: 0, decision: { id: crypto.randomUUID() } });
  expect(last()).toBe("You answered the question about this");
  const plan = send();
  expect(last()).toBe("Builder sent you a plan for this");
  say(plan, { choice: planChoice.go });
  expect(last()).toBe("You approved the plan for this");
  expect(read(plan).resolution?.decision).toBeUndefined();
});

test("the row of a plan says what it is (B63)", () => {
  const { b, send } = planning();
  send();
  const [row, ...more] = needsYou({ projects: [b.state.p], now: now.getTime() });
  if (!row) throw Error("No row");
  expect(row).toMatchObject({ kind: "plan", title: question });
  expect(more).toEqual([]);
  expect(needWords[row.kind]).toBe("Plan");
});

test("one that ended says why the answer came too late, and where the new plan is (B63)", () => {
  const { b, id, read, send, go } = planning();
  const first = send();
  b.move(id, { title: "Cut it" }, asBuilder);
  const went = () => wentWords(b.state.p, read(first), true);
  expect(went()).toEqual({ text: "Builder changed PS-1 after this plan was sent." });
  const second = send();
  expect(nextPlan(b.state.p, read(first))).toBe(second);
  expect(went()).toEqual({
    text: "Builder changed PS-1 after this plan was sent.",
    next: second,
  });
  expect(wentWords(b.state.p, read(first)).text).toBe(
    "Builder changed PS-1 after this plan was sent, so the plan is out of date.",
  );
  go(second);
  expect(went()).not.toHaveProperty("next");
  expect(wentWords(b.state.p, read(second), true)).toEqual({
    text: "You'd already answered this plan.",
  });
});

test("a note that was started on for one plan goes along to the next, and says so (B63)", () => {
  const { b, id, read, send, no } = planning();
  const check = (request: string) => ({ requests: [read(request)], requirements: [], closes: [] });
  const drafts = new Drafts();
  const first = send();
  drafts.keep(first, { form: "no", why: "Keep the 741" });
  b.move(id, { title: "Cut it" }, asBuilder);
  const second = send();
  expect(drafts.of(b.state.p, check(second))).toEqual({
    form: "no",
    why: "Keep the 741",
    earlier: true,
  });
  expect(drafts.peek(first)).toBeUndefined();
  // Another question on the same work takes nothing from a plan, nor a plan from it.
  const ask = { question: "Which op-amp?", options: [], fallback: "The 741" };
  const other = b.act({ type: "ask", id, kind: "decide", decide: ask } as WorkInput, asBuilder);
  expect(drafts.of(b.state.p, check(other))).toEqual({});
  expect(carriedFrom(b.state.p, read(other), () => true)).toBeUndefined();
  // What they had written on one that was answered, here or in another window, stays with that.
  expect([first, second].map((one) => goesAlong(read(one)))).toEqual([true, false]);
  no(second);
  expect(goesAlong(read(second))).toBe(false);
  const third = send();
  expect(carriedFrom(b.state.p, read(third), () => true)).toBe(first);
  expect(carriedFrom(b.state.p, read(third), (one) => one === second)).toBeUndefined();
  expect(keptWords({ form: "no", why: "Keep the 741" })).toBe("Keep the 741");
});

test("the work says where its plan stands, as a claim would find it (B63)", () => {
  const { b, id, send, go, no, part, starts, claim, line } = planning();
  const sub = part("Cut it");
  const says = (on: string, text: string, to?: object) => {
    expect(line(on)).toEqual({ text, ...(to ? { to } : {}) });
    // It says that they may start where a claim goes through, and nowhere else.
    expect(starts(on)).toBe(text.startsWith("You approved the plan"));
  };
  const unless = "before they start on this, unless you move it to In progress yourself.";
  says(id, `Agents have to send you a plan ${unless}`);
  says(sub, `Agents have to send you a plan ${unless}`);
  const first = send();
  says(id, "Agents can't start on this until you answer the plan.");
  says(sub, "Agents can't start on this until you answer the plan for PS-1.", {
    label: "Read the plan",
    request: first,
  });
  no(first);
  const above = { label: "Open PS-1", item: id };
  says(id, `You sent back the last plan. Agents have to send a new one ${unless}`);
  says(sub, `You sent back the last plan for PS-1. Agents have to send a new one ${unless}`, above);
  go(send());
  says(id, "You approved the plan, so agents don't have to ask again.");
  says(sub, "You approved the plan for PS-1, and this is part of it.", above);
  b.move(sub, { title: "Cut it short" }, asCoordinator);
  says(
    sub,
    `The plan you approved for PS-1 doesn't cover this. Agents have to send you a plan ${unless}`,
    above,
  );
  b.move(id, { title: "Trim it" }, asCoordinator);
  says(id, `Agents have to send you a new plan ${unless}`);
  // On hold nobody starts whatever is said, and work that has started needs none.
  b.act({ type: "hold", id, reason: "Waiting for parts" });
  expect(line()).toBeUndefined();
  b.act({ type: "unhold", id } as WorkInput);
  go(send());
  claim();
  expect(line()).toBeUndefined();
  const epic = b.act(issue("Audio", { kind: "Epic" }));
  expect(line(epic)).toBeUndefined();
  expect(line(part("Measure it", {}, asBuilder))).toBeUndefined();
});

test("no such line where the owner checks less (B63)", () => {
  const { level, send, line } = planning();
  send();
  for (const to of ["checkpoints", "delegated"] as const) {
    level(to);
    expect(line()).toBeUndefined();
  }
});

test("a choice of level says what becomes of the plans that wait, and of started work (B63)", () => {
  const { b, id, level, send, go, claim } = planning();
  const line = (own: ReviewLevel) => waitingLine(b.state.p, { own, areas: {} }, undefined, now);
  expect(line("delegated")).toBeUndefined();
  send();
  const one = "1 plan is waiting for you. An agent can start without your answer now.";
  expect(line("delegated")).toBe(one);
  expect(line("checkpoints")).toBe(one);
  expect(line("hands-on")).toBeUndefined();
  const second = b.act(issue("Fit the jack"));
  const plan = send(second);
  expect(line("delegated")).toBe(
    "2 plans are waiting for you. Agents can start without your answer now.",
  );
  go(plan);
  claim(second);
  expect(line("delegated")).toBe(one);
  // What an agent has under way of its own is no work of theirs.
  b.act(
    {
      type: "create",
      fields: { kind: "Subtask", title: "Log it", parent: second, stage: "Doing" },
    } as WorkInput,
    asBuilder,
  );
  level("delegated");
  // With nothing to check, the work that goes on is all there is to say.
  expect(line("hands-on")).toBe("Agents go on with what they've started, without asking you.");
  expect(line("checkpoints")).toBeUndefined();
  b.act({ type: "release", id: second }, asBuilder);
  b.move(second, { stage: "To do" });
  expect(line("hands-on")).toBeUndefined();
  expect(b.item(id).stage).toBe("To do");
});

test("a plan shows in full, with its runs of blank lines closed up (B63)", () => {
  const long = Array.from({ length: 60 }, (_, i) => `${i + 1}. Measure again`).join("\n");
  expect(wholeText(long)).toBe(long);
  expect(wholeText(`\n\nFirst\n\n\n \n\u3164\nThen this\r\n\n\n`)).toBe("First\n\nThen this");
});
