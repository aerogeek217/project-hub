import { afterEach, expect, test, vi } from "vitest";
import { type Project, project, type WorkResult } from "../packages/contracts";
import { requestLimits } from "../packages/contracts/requests";
import type { WorkInput } from "../packages/contracts/work";
import {
  type AnswerInput,
  answerAbout,
  answerWords,
  type Draft,
  type Entry,
  Outbox,
  undoMs,
  type Went,
} from "../packages/core/answers";
import { ownerRows } from "../packages/core/attention";
import { type Check, checksOf } from "../packages/core/checks";
import { contextPages } from "../packages/core/context";
import { Drafts, goneWords, keptWords, splitWords } from "../packages/core/drafts";
import { itemKeys } from "../packages/core/keys";
import { landed, needsYou, projectLines } from "../packages/core/now";
import { requirements } from "../packages/core/requirements";
import { requirementSearch } from "../packages/core/shell";
import {
  aboutWhole,
  failWords,
  goingBack,
  needsNote,
  reveal,
  uncover,
  unsaid,
  wasClear,
  wholeFail,
  wholePass,
} from "../packages/core/wholeAnswer";
import {
  askedApart,
  changesSince,
  checkNow,
  criteriaOf,
  doneBefore,
  doubts,
  endedCheck,
  inShort,
  partsOf,
  readOf,
  sameRead,
  sentEarlier,
  shares,
  wholeBugs,
} from "../packages/core/wholeCheck";
import { WorkError, workspace } from "../packages/core/work";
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
  texts,
} from "./fixtures/requirements";

/* What the owner's screens say of a check of whole requirements. Synthetic projects only (B62). */

afterEach(() => {
  vi.useRealTimers();
});
const third: As = { client: "d/one", agent: "Third" };
type Bench = ReturnType<typeof bench>;
type Report = { requirement: string; criterion: number; met: string; evidence?: string };
/** An agent claims the work and sends it with what it says of the criteria. */
function send(b: Bench, id: string, criteria: Report[], as = asBuilder, more: object = {}) {
  b.act({ type: "claim", id, worker: { kind: "Agent", name: as.agent ?? "" } }, as);
  return b.act(
    {
      type: "review",
      id,
      note: "Ready",
      release: true,
      verify: {
        changed: `Changed ${b.item(id).title}`,
        ...(criteria.length ? { criteria } : {}),
      },
      ...more,
    } as WorkInput,
    as,
  );
}
/** A requirement with two criteria and three pieces of work, each sent by an agent. */
function three() {
  const b = bench();
  const tune = b.need("Stay in tune", {
    criteria: texts("Within 3 cents at 15 °C", "Within 3 cents at 30 °C", "All day"),
  });
  const work = ["Trim the oscillator", "Warm-up test", "Log the drift"].map((title) =>
    b.act(issue(title, {}, { cites: [tune] })),
  ) as [string, string, string];
  const say = (criterion: number, met: string, evidence?: string) => ({
    requirement: tune,
    criterion,
    met,
    ...(evidence ? { evidence } : {}),
  });
  const checks = [
    send(b, work[0], [say(1, "yes", "Measured 2 cents")]),
    send(b, work[1], [say(2, "yes", "Held at 30"), say(3, "untested")], third),
    send(b, work[2], []),
  ] as [string, string, string];
  return { ...b, b, tune, work, checks, say };
}
const only = (b: Bench) => checksOf(b.state.p)[0] as Check;
const views = (b: Bench, id: string) => b.view(id);

/* Rows */

test("one row covers every piece of a requirement, named for it (B62)", () => {
  const { b, checks, work } = three();
  const plain = b.act(issue("Label the box"));
  const own = b.deliver(plain);
  const rows = ownerRows([b.state.p], now);
  expect(rows.map((r) => [r.kind, r.id, r.key, r.title, r.requester, r.line])).toEqual([
    [
      "verify",
      `${b.state.p.id}:${checks[0]}`,
      "PS-R1",
      "Stay in tune",
      "Builder and Third",
      "3 pieces: Trim the oscillator, Warm-up test, Log the drift",
    ],
    ["verify", `${b.state.p.id}:${own}`, "PS-4", "Label the box", "Builder", "Ready"],
  ]);
  expect(rows[0]?.check).toBe(only(b));
  // Work for nothing in particular reads as before, with its own request and nothing more to say.
  expect(rows[1]).toMatchObject({ item: { id: plain }, request: { id: own } });
  expect(rows[1]?.part).toBeUndefined();
  const needs = needsYou({ projects: [b.state.p], now: now.getTime() });
  expect(needs.map((r) => [r.kind, r.key, r.title])).toEqual([
    ["verify", "PS-R1", "Stay in tune"],
    ["verify", "PS-4", "Label the box"],
  ]);
  // One piece reads as what it changed.
  b.act({ type: "close", id: work[1], request: checks[1] });
  b.act({ type: "close", id: work[2], request: checks[2] });
  expect(ownerRows([b.state.p], now)[0]).toMatchObject({
    key: "PS-R1",
    requester: "Builder",
    line: "Changed Trim the oscillator",
  });
});

test("a check of several requirements names the first and says how many more (B62)", () => {
  const b = bench();
  const [tune, quiet] = [b.need("Stay in tune"), b.need("Quiet when idle", { ref: "H33" })];
  b.deliver(b.act(issue("Trim", {}, { cites: [tune, quiet] })));
  expect(ownerRows([b.state.p], now)[0]).toMatchObject({
    key: "PS-R1 and H33",
    title: "Stay in tune and 1 more",
  });
});

test("a piece with others to come keeps its own check and says what it is part of (B62)", () => {
  const b = bench();
  const tune = b.need("Stay in tune");
  const [first, second] = ["One", "Two", "Three"].map((t) =>
    b.act(issue(t, {}, { cites: [tune] })),
  ) as [string, string];
  const request = b.deliver(first);
  const row = () => ownerRows([b.state.p], now)[0];
  expect(row()).toMatchObject({ key: "PS-1", title: "One", request: { id: request } });
  expect(row()?.part).toBe("Part of PS-R1, 1 of 3 issues built");
  b.act({ type: "close", id: first, request });
  b.deliver(second);
  expect(partsOf(b.state.p, only(b)).map((part) => part.text)).toEqual([
    "Part of PS-R1, 2 of 3 issues built",
  ]);
  // One they have checked already is no longer waiting for pieces.
  const c = bench();
  const done = c.need("Quiet when idle");
  c.verify([done]);
  c.deliver(c.act(issue("Tidy the code", {}, { cites: [done] })));
  expect(partsOf(c.state.p, only(c)).map((part) => part.text)).toEqual([
    "Part of PS-R1, which you've already checked",
  ]);
  // One set aside asks for nothing.
  c.set(done, "deferred");
  expect(partsOf(c.state.p, only(c))).toEqual([]);
});

/* What the pane says */

test("each criterion has what the agents say of it, by piece (B62)", () => {
  const { b, tune, work, checks } = three();
  const said = () =>
    criteriaOf(b.state.p, only(b), views(b, tune)).map((c) => [
      c.n,
      c.text,
      c.reports.map((r) => [r.key, r.text, r.evidence]),
      c.untested,
    ]);
  expect(said()).toEqual([
    [
      1,
      "Within 3 cents at 15 °C",
      [["PS-1", "Builder says it's met", "Measured 2 cents"]],
      undefined,
    ],
    [2, "Within 3 cents at 30 °C", [["PS-2", "Third says it's met", "Held at 30"]], undefined],
    [3, "All day", [], "Third didn't test this"],
  ]);
  // What was said of work that is done already still counts as said.
  b.act({ type: "close", id: work[0], request: checks[0] });
  b.act({ type: "close", id: work[1], request: checks[1] });
  expect(said().map((c) => c[2])).toEqual([
    [["PS-1", "Builder says it's met", "Measured 2 cents"]],
    [["PS-2", "Third says it's met", "Held at 30"]],
    [],
  ]);
  expect(doneBefore(b.state.p, only(b)).map(({ item }) => item.id)).toEqual([work[0], work[1]]);
  // An agent that says one isn't met is told as it is, and one nobody mentions wasn't tested.
  const c = bench();
  const quiet = c.need("Quiet", { criteria: texts("No hiss", "No hum") });
  const one = c.act(issue("Filter", {}, { cites: [quiet] }));
  send(c, one, [{ requirement: quiet, criterion: 1, met: "no", evidence: "A bit" }]);
  expect(criteriaOf(c.state.p, only(c), c.view(quiet))).toMatchObject([
    { reports: [{ text: "Builder says it isn't met", evidence: "A bit" }] },
    { reports: [], untested: "Builder didn't test this" },
  ]);
  // With no work there is nobody to say anything of.
  const bare = c.need("Bare", { criteria: texts("It works") });
  const none = { requests: [], requirements: [c.view(bare)], closes: [] };
  expect(criteriaOf(c.state.p, none, c.view(bare))).toEqual([
    { n: 1, text: "It works", reports: [] },
  ]);
});

test("only the round that was accepted speaks for work that is done (B62)", () => {
  const { b, tune, work, checks, say } = three();
  const reports = () =>
    criteriaOf(b.state.p, only(b), b.view(tune)).map((c) => c.reports.map((r) => r.text));
  // The owner failed this round, whatever its agent said of it, and the next one says nothing.
  b.act({ type: "return", id: work[0], request: checks[0], note: "It drifts" });
  const next = send(b, work[0], []);
  expect(reports()[0]).toEqual([]);
  b.act({ type: "close", id: work[0], request: next });
  expect(reports()[0]).toEqual([]);
  expect(criteriaOf(b.state.p, only(b), b.view(tune))[0]?.untested).toContain("didn't test this");
  // Taken up again and accepted once more, it is the last one that counts.
  b.move(work[0], { stage: "Doing" });
  const last = send(b, work[0], [say(1, "no", "5 cents")]);
  b.act({ type: "close", id: work[0], request: last }, asCoordinator);
  expect(reports()[0]).toEqual(["Builder says it isn't met"]);
  // Open again, it has nothing to show for it, and the others are still asked.
  const read = readOf(b.state.p, only(b));
  b.move(work[0], { stage: "Doing" });
  const left = checkNow(b.state.p, read);
  expect(left.requests).toHaveLength(2);
  expect(criteriaOf(b.state.p, left, b.view(tune))[0]?.reports).toEqual([]);
  // Moved to Done by hand, nobody sent it.
  b.move(work[0], { stage: "Done" });
  expect(criteriaOf(b.state.p, only(b), b.view(tune))[0]?.reports).toEqual([]);
});

test("work an agent closed unchecked says so where the owner checks the rest (B62)", () => {
  const { b, work, checks } = three();
  b.act({ type: "close", id: work[0], request: checks[0] }, asCoordinator);
  b.act({ type: "close", id: work[1], request: checks[1] });
  const before = doneBefore(b.state.p, only(b));
  expect(before.map(({ item, unchecked }) => [item.id, unchecked])).toEqual([
    [work[0], "Closed by Coordinator, not checked by you"],
    [work[1], undefined],
  ]);
});

test("what the agents say against a Pass is said above it, in a line (B62)", () => {
  const { b, tune, work, say } = three();
  const said = (one = b) => doubts(one.state.p, only(one));
  // Three pieces and three criteria: one nobody tested.
  expect(said()).toBe("Nobody tested criterion 3.");
  send(b, work[2], [say(2, "no", "8 cents"), say(3, "yes")], third);
  // One says it is met and another that it isn't, so it isn't settled.
  expect(said()).toBe("Third says criterion 2 isn't met.");
  send(b, work[0], [say(1, "no"), say(2, "no")]);
  expect(said()).toBe(
    "Builder says criteria 1 and 2 aren't met. Third says criterion 2 isn't met.",
  );
  // The owner has changed what was tested, so nobody has tested what it says now.
  b.change(tune, { criteria: [{ n: 1 }, { n: 2 }, { n: 3, text: "All week" }] });
  expect(said()).toContain("Nobody tested criterion 3 as it reads now.");
  // With several requirements each is named, and with many they are counted.
  const c = shared();
  expect(said(c.b)).toBe("Nobody tested criterion 1 of PS-R1 and criteria 1 and 2 of PS-R2.");
  const d = bench();
  const many = d.need("Many", { criteria: texts(..."abcdefgh".split("")) });
  const one = d.act(issue("All of it", {}, { cites: [many] }));
  const tell = (list: string[]) =>
    send(
      d,
      one,
      list.map((met, i) => ({ requirement: many, criterion: i + 1, met })),
    );
  tell(["no", "no", "no", "no", "yes"]);
  expect(said(d)).toBe(
    "Builder says 4 of 8 criteria aren't met. Nobody tested criteria 6, 7 and 8.",
  );
  tell([]);
  expect(said(d)).toBe("Nobody tested any of the 8 criteria.");
  tell(Array(8).fill("no"));
  expect(said(d)).toBe("Builder says that none of the 8 criteria are met.");
  // All of it met, or nobody who could say, is nothing to doubt.
  tell(Array(8).fill("yes"));
  expect(said(d)).toBeUndefined();
  const bare = {
    requests: [],
    requirements: [d.view(d.need("Bare", { criteria: texts("It works") }))],
    closes: [],
  };
  expect(doubts(d.state.p, bare)).toBeUndefined();
});

test("who didn't test a criterion is said until someone reports on it as it reads now (B62)", () => {
  const { b, tune, work, say } = three();
  const first = () => criteriaOf(b.state.p, only(b), b.view(tune))[2];
  expect(first()?.untested).toBe("Third didn't test this");
  send(b, work[0], [say(1, "yes"), say(3, "yes", "A whole day")]);
  expect(first()).toMatchObject({ reports: [{ text: "Builder says it's met", said: "yes" }] });
  expect(first()?.untested).toBeUndefined();
  // That was of the earlier text, so nobody has tested this one, and Third still says so.
  b.change(tune, { criteria: [{ n: 1 }, { n: 2 }, { n: 3, text: "All week" }] });
  expect(first()).toMatchObject({
    reports: [{ text: "Builder says the earlier text is met" }],
    untested: "Third didn't test this",
  });
  // One who says how it came has said it, and is not named twice.
  send(b, work[1], [say(3, "untested", "The oven broke")], third);
  expect(first()?.reports.map((r) => r.text)).toEqual([
    "Builder says the earlier text is met",
    "Third didn't test this",
  ]);
  expect(first()?.untested).toBeUndefined();
});

test("text that changed after the work was sent says so, and what was said is of the earlier text (B62)", () => {
  const { b, tune } = three();
  const p = () => b.state.p;
  expect(sentEarlier(p(), only(b), b.view(tune))).toBeUndefined();
  const had = readOf(b.state.p, only(b));
  b.change(tune, { criteria: [{ n: 1, text: "Within 1 cent at 15 °C" }, { n: 2 }, { n: 3 }] });
  expect(sentEarlier(p(), only(b), b.view(tune))).toEqual({
    text: "You changed this after PS-1, PS-2 and PS-3 were finished, so they may still follow the earlier text.",
    parts: [
      { part: "Criterion 1", before: "Within 3 cents at 15 °C", after: "Within 1 cent at 15 °C" },
    ],
  });
  // What the page shows above already isn't listed again. Anything else said there leaves it be.
  const since = changesSince(p(), had);
  expect(since).toMatchObject([{ of: tune, parts: [{ part: "Criterion 1" }] }]);
  const [listed, said] = [undefined, since].map((above) =>
    sentEarlier(p(), only(b), b.view(tune), above),
  );
  expect(said).toEqual({ text: listed?.text, parts: [] });
  const linked = [{ text: "Coordinator linked PS-9 to PS-R1, and it isn't done yet." }];
  expect(sentEarlier(p(), only(b), b.view(tune), linked)).toEqual(listed);
  const other = since.map((one) => ({ ...one, of: "another" }));
  expect(sentEarlier(p(), only(b), b.view(tune), other)).toEqual(listed);
  const [first, second] = criteriaOf(p(), only(b), b.view(tune));
  expect(first?.reports).toMatchObject([
    { text: "Builder says the earlier text is met", earlier: true },
  ]);
  expect(second?.reports[0]?.earlier).toBeUndefined();
  // Changing the wording alone leaves it be.
  const c = bench();
  const need = c.need("Quiet", { criteria: texts("No hiss") });
  c.deliver(c.act(issue("Filter", {}, { cites: [need] })));
  c.change(need, { title: "Quiet when idle" }, { same: true });
  expect(sentEarlier(c.state.p, only(c), c.view(need))).toBeUndefined();
  // Work sent before there was a requirement to build to.
  const d = bench();
  const work = d.act(issue("Filter"));
  d.deliver(work);
  const late = d.need("Quiet");
  d.cite(work, [late]);
  expect(sentEarlier(d.state.p, only(d), d.view(late))).toEqual({
    text: "PS-1 was finished before you wrote this.",
    parts: [],
  });
});

test("what doesn't fit in a check is named (B62)", () => {
  const b = bench();
  const needs = Array.from({ length: 5 }, (_, i) => b.need(`Need ${i + 1}`));
  b.deliver(b.act(issue("Everything", {}, { cites: needs })));
  expect(only(b).requirements).toHaveLength(4);
  expect(partsOf(b.state.p, only(b)).map((part) => part.text)).toEqual([
    "Also part of PS-R5. One check covers up to 4 requirements, so check PS-R5 on its page after this",
  ]);
  const c = bench();
  const big = c.need("Big");
  for (let i = 0; i < 11; i++) c.deliver(c.act(issue(`Piece ${i}`, {}, { cites: [big] })));
  expect(partsOf(c.state.p, only(c)).map((part) => part.text)).toEqual([
    "Part of PS-R1, 11 of 11 issues built. That's too much for one check, so each issue has its own",
  ]);
  // A list with a row for each of them doesn't say why eleven times.
  const rows = ownerRows([c.state.p], now);
  expect(rows).toHaveLength(11);
  expect(new Set(rows.map((r) => r.part))).toEqual(
    new Set(["Part of PS-R1, 11 of 11 issues built"]),
  );
});

test("bugs a requirement waits for close with a Pass, and the others can stay open (B62)", () => {
  const { b, tune, work, checks } = three();
  b.verify([{ id: tune, met: false, unmet: [2] }], checks, {
    note: "It drifts",
    back: [checks[1]],
    bug: { id: crypto.randomUUID(), title: "Drifts when warm" },
  });
  const again = b.deliver(work[1], third);
  const check = only(b);
  expect(check.closes).toHaveLength(1);
  const bugs = wholeBugs(b.state.p, check);
  expect(bugs.needed.map((i) => i.title)).toEqual(["Drifts when warm"]);
  expect([bugs.open, bugs.fixed, bugs.stays, bugs.more]).toEqual([[], [], [], 0]);
  b.act(wholePass(b.state.p, check, {}));
  expect(b.status(tune)).toBe("verified");
  expect(b.request(again).resolution?.outcome).toBe("passed");
});

/* The answer */

test("a Pass names every piece and the text the owner read (B62)", () => {
  const { b, tune, checks } = three();
  const check = only(b);
  const action = wholePass(b.state.p, check, {
    form: "followUps",
    followUps: "- Log it for a week\n",
  });
  expect(action).toMatchObject({
    type: "verify",
    requests: checks,
    requirements: [{ id: tune, wording: b.view(tune).wording, met: true }],
    followUps: [{ title: "Log it for a week", cites: [tune] }],
  });
  b.act(action);
  expect(b.status(tune)).toBe("verified");
});

test("a Fail sends back the piece whose evidence covers what isn't met, unless the owner says other (B62)", () => {
  const { b, tune, work, checks } = three();
  const p = () => b.state.p;
  const back = (draft: object) => [...goingBack(p(), only(b), draft)];
  expect(back({ unmet: [`${tune}:2`] })).toEqual([checks[1]]);
  expect(back({ unmet: [`${tune}:1`, `${tune}:2`] })).toEqual([checks[0], checks[1]]);
  // The one that says it didn't test this is the best guess when nobody did.
  expect(back({ unmet: [`${tune}:3`] })).toEqual([checks[1]]);
  expect(back({ unmet: [`${tune}:2`], back: { [checks[2]]: true, [checks[1]]: false } })).toEqual([
    checks[2],
  ]);
  const draft = { unmet: [`${tune}:2`] };
  expect(failWords(p(), only(b), draft)).toBe(
    "PS-2 goes back to Third, and Hub adds a bug for it. PS-1 and PS-3 are approved.",
  );
  const none = { unmet: [`${tune}:2`], back: { [checks[1]]: false } };
  expect(failWords(p(), only(b), none)).toBe(
    "Nothing goes back, and Hub adds the bug as an issue of its own. PS-1, PS-2 and PS-3 are approved.",
  );
  // A ticked criterion is enough: it says what went wrong.
  const action = wholeFail(p(), only(b), draft);
  expect(action).toMatchObject({
    requirements: [{ id: tune, met: false, unmet: [2] }],
    note: "Not met: Within 3 cents at 30 °C",
    back: [checks[1]],
    bug: { title: "Not met: Within 3 cents at 30 °C" },
  });
  b.act(action as WorkInput);
  expect(work.map((id) => b.item(id).stage)).toEqual(["Done", "Doing", "Done"]);
  expect(b.view(tune).failed?.unmet).toEqual([2]);
});

test("what the owner writes comes first, and is needed where there are no criteria (B62)", () => {
  const { b, tune } = three();
  const wrong = "Drifts 5 cents\nafter an hour";
  expect(wholeFail(b.state.p, only(b), { unmet: [`${tune}:2`], wrong })).toMatchObject({
    note: wrong,
    bug: { title: "Drifts 5 cents" },
  });
  const c = bench();
  const quiet = c.need("Quiet");
  const request = c.deliver(c.act(issue("Filter", {}, { cites: [quiet] })));
  expect(wholeFail(c.state.p, only(c), { unmet: [quiet] })).toBeUndefined();
  const action = wholeFail(c.state.p, only(c), { unmet: [quiet], wrong: "It hums" });
  // With one piece there is nothing to choose.
  expect(action).toMatchObject({
    requirements: [{ id: quiet, met: false }],
    note: "It hums",
    back: [request],
  });
  c.act(action as WorkInput);
  // Nothing ticked yet, where there are criteria, is no answer either.
  expect(wholeFail(b.state.p, only(b), { form: "fail", wrong })).toBeUndefined();
});

test("one requirement of several fails, and the bugs the others wait for still close (B62)", () => {
  const b = bench();
  const [tune, quiet] = [
    b.need("Stay in tune", { criteria: texts("At 30 °C") }),
    b.need("Quiet when idle"),
  ];
  const both = b.act(issue("Trim", {}, { cites: [tune, quiet] }));
  const hum = b.act(issue("Filter", {}, { cites: [quiet] }));
  const first = [b.deliver(both), b.deliver(hum)] as [string, string];
  b.verify([tune, { id: quiet, met: false }], first, {
    note: "It hums",
    back: [first[1]],
    bug: { id: crypto.randomUUID(), title: "Hum" },
  });
  b.deliver(hum);
  // Trim is Done, so this check is about the hum alone.
  expect(only(b).requirements.map((v) => v.record.id)).toEqual([quiet]);
  // Without a word on which, a check of several has nothing to fail.
  const c = bench();
  const [one, two] = [c.need("One"), c.need("Two")];
  const request = c.deliver(c.act(issue("Both", {}, { cites: [one, two] })));
  const wrong = "No";
  expect(wholeFail(c.state.p, only(c), { form: "fail", wrong })).toBeUndefined();
  const action = wholeFail(c.state.p, only(c), { unmet: [two], wrong });
  expect(action).toMatchObject({
    requirements: [
      { id: one, met: true },
      { id: two, met: false },
    ],
    back: [request],
  });
  c.act(action as WorkInput);
  expect(c.view(two).failed).toBeDefined();
});

/* What moved while the owner read */

test("text that moved is shown as it was and as it is, and needs another look (B62)", () => {
  const { b, tune, checks } = three();
  const read = readOf(b.state.p, only(b));
  expect(changesSince(b.state.p, read)).toEqual([]);
  b.change(tune, {
    title: "Stay in tune all day",
    criteria: [{ n: 1 }, { n: 2, text: "Within 5 cents at 30 °C" }, { text: "In the rain" }],
  });
  expect(changesSince(b.state.p, read)).toEqual([
    {
      text: "You changed PS-R1.",
      stops: "any",
      of: tune,
      parts: [
        { part: "Title", before: "Stay in tune", after: "Stay in tune all day" },
        {
          part: "Criterion 2",
          before: "Within 3 cents at 30 °C",
          after: "Within 5 cents at 30 °C",
        },
        { part: "Criterion 3", before: "All day" },
        { part: "Criterion 4", after: "In the rain" },
      ],
    },
  ]);
  const next = checkNow(b.state.p, read);
  expect(next.requests.map((r) => r.id)).toEqual(checks);
  expect(changesSince(b.state.p, readOf(b.state.p, next))).toEqual([]);
  // Set aside, there is nothing to check whole, and each piece is still there on its own.
  b.set(tune, "deferred");
  expect(changesSince(b.state.p, read)).toMatchObject([
    { text: "You kept PS-R1 for later.", stops: "any" },
  ]);
  expect(checkNow(b.state.p, read)).toMatchObject({
    requests: checks.map((id) => ({ id })),
    requirements: [],
  });
});

test("open work that turns up stops a Pass, not a Fail, and says whose doing it is (B62)", () => {
  const { b, tune, work, checks } = three();
  const read = readOf(b.state.p, only(b));
  const late = b.act(issue("Calibrate again", {}, { cites: [tune] }), asCoordinator);
  const said = () => changesSince(b.state.p, read).map((c) => [c.text, c.stops]);
  expect(said()).toEqual([["Coordinator linked PS-4 to PS-R1, and it isn't done yet.", "pass"]]);
  // Every piece is still in what the owner can fail, though Requests has them one by one.
  const next = checkNow(b.state.p, read);
  expect(next.requests.map((r) => r.id)).toEqual(checks);
  expect(refusal(() => b.act(wholePass(b.state.p, next, {}))).why).toContain("PS-4");
  // Delivered, it joins.
  const more = b.deliver(late, asCoordinator);
  expect(said()).toEqual([["Coordinator finished PS-4 for PS-R1 as well.", "pass"]]);
  expect(checkNow(b.state.p, read).requests.map((r) => r.id)).toEqual([...checks, more]);
  // Work the owner opened themselves.
  b.act({ type: "cite", id: late, remove: [tune] });
  b.act(issue("Mine", {}, { cites: [tune] }));
  expect(said()).toEqual([["PS-R1 also needs PS-5, which isn't done yet.", "pass"]]);
  // The Fail goes through, and what was accepted stays so.
  b.act(wholeFail(b.state.p, checkNow(b.state.p, read), { unmet: [`${tune}:2`] }) as WorkInput);
  expect(b.view(tune).failed?.unmet).toEqual([2]);
  expect(work.map((id) => b.item(id).stage)).toEqual(["Done", "Doing", "Done"]);
});

test("a linked report that an agent accepts meanwhile says who accepted it (B64)", () => {
  const { b, tune } = three();
  b.act({ type: "level", level: "delegated" });
  const more = { cites: [tune], suggest: true, origin: "report" };
  const late = b.act(issue("It drifts when warm", {}, more), asBuilder);
  const read = readOf(b.state.p, only(b));
  b.act({ type: "triage", id: late, outcome: "accept", note: "It does" }, asCoordinator);
  expect(changesSince(b.state.p, read).map((c) => [c.text, c.stops])).toEqual([
    ["Coordinator accepted PS-4 for PS-R1, and it isn't done yet.", "pass"],
  ]);
});

test("open work an agent links to a requirement that is met can't stop the Fail of another (B62)", () => {
  const { b, quiet, tune, trim, request, link } = shared();
  const more = b.act(issue("Shield", {}, { cites: [quiet] }));
  const sent = b.deliver(more);
  const check = only(b);
  const read = readOf(b.state.p, check);
  link(quiet);
  const p = () => b.state.p;
  expect(changesSince(p(), read).map((c) => [c.text, c.stops])).toEqual([
    ["Coordinator linked PS-3 to PS-R1, and it isn't done yet.", "pass"],
  ]);
  const draft = { unmet: [`${tune}:2`], back: { [request]: false } };
  // Said before the press: what is met has something left to wait for.
  expect(failWords(p(), check, draft)).toBe(
    "Nothing goes back, and Hub adds the bug as an issue of its own. PS-1 and PS-2 are approved. PS-R1 isn't met yet, because PS-3 isn't done.",
  );
  const [before, action] = [p(), wholeFail(p(), check, draft) as WorkInput];
  b.act(action);
  expect(b.view(tune).failed?.unmet).toEqual([2]);
  // Nothing is said of the other: no check of it stands in the history, met or not.
  expect([b.view(quiet).checked, b.view(quiet).failed, b.status(quiet)]).toEqual([
    undefined,
    undefined,
    "inWork",
  ]);
  const entries = p().history.slice(before.history.length);
  expect(
    entries.flatMap(({ work: w }) =>
      w?.type === "requirement" ? [[w.act, w.requirement.id, w.check?.requests]] : [],
    ),
  ).toEqual([["fail", tune, [request]]]);
  expect([trim, more].map((id) => b.item(id).stage)).toEqual(["Done", "Done"]);
  expect(b.request(sent).resolution?.outcome).toBe("passed");
  // With nothing that isn't met, it is refused as before.
  const c = shared();
  const all = only(c.b);
  c.link(c.quiet);
  expect(refusal(() => c.b.act(wholePass(c.b.state.p, all, {}))).why).toBe(
    "PS-R1 still has open work: PS-2. It can't be checked as met yet.",
  );
  // A piece that goes back keeps the other waiting as well, in the same words.
  expect(failWords(c.b.state.p, all, { unmet: [`${c.tune}:1`] })).toBe(
    "PS-1 goes back to Builder, and Hub adds a bug for it. PS-R1 isn't met yet, because PS-1 and PS-2 aren't done.",
  );
});

test("a link that is taken away is said, and stops what can't be answered (B62)", () => {
  const { b, tune, work, checks } = three();
  const read = readOf(b.state.p, only(b));
  const said = (of: Parameters<typeof changesSince>[1] = read) =>
    changesSince(b.state.p, of).map((c) => [c.text, c.stops]);
  const [pass, fail] = [
    wholePass(b.state.p, only(b), {}),
    wholeFail(b.state.p, only(b), { unmet: [`${tune}:1`] }) as WorkInput,
  ];
  b.act({ type: "cite", id: work[2], remove: [tune] });
  expect(said()).toEqual([["PS-3 isn't part of PS-R1 any more.", "any"]]);
  for (const one of [pass, fail])
    expect(refusal(() => b.act(one)).why).toBe("PS-3 isn't work on what you checked.");
  // A refused answer doesn't know what work it was about, and the history does.
  expect(said(pass as never)).toEqual([["PS-3 isn't part of PS-R1 any more.", "any"]]);
  // Shown as it is, it is a check of the two that are left.
  const next = checkNow(b.state.p, read);
  expect(next.requests.map((r) => r.id)).toEqual(checks.slice(0, 2));
  expect(said(readOf(b.state.p, next))).toEqual([]);
  // For one that is Done there is nothing in the answer to refuse, and it is said all the same.
  b.act({ type: "close", id: work[0], request: checks[0] });
  const later = readOf(b.state.p, only(b));
  b.act({ type: "cite", id: work[0], remove: [tune] });
  expect(said(later)).toEqual([["PS-1 isn't part of PS-R1 any more.", undefined]]);
  expect(sameRead(readOf(b.state.p, only(b)), later)).toBe(false);
  // Work that was Done elsewhere and is linked now is news too, and stops nothing.
  const then = readOf(b.state.p, only(b));
  b.cite(work[0], [tune]);
  expect(said(then)).toEqual([["PS-1 is done, and it's part of PS-R1 as well now.", undefined]]);
  // It serves another requirement of the check still, so only the one link is gone.
  const c = shared();
  const both = readOf(c.b.state.p, only(c.b));
  c.b.act({ type: "cite", id: c.trim, remove: [c.quiet] });
  expect(changesSince(c.b.state.p, both)).toEqual([{ text: "PS-1 isn't part of PS-R1 any more." }]);
  // One that is in the check already can come to serve another requirement of it.
  c.b.deliver(c.b.act(issue("Shield", {}, { cites: [c.quiet, c.tune] })));
  const one = readOf(c.b.state.p, only(c.b));
  c.b.cite(c.trim, [c.quiet]);
  expect(changesSince(c.b.state.p, one)).toEqual([{ text: "PS-1 is part of PS-R1 as well now." }]);
});

test("a bug to close with the check is said when it comes, goes or can't be closed (B62)", () => {
  const { b, tune, work, checks } = three();
  b.verify([{ id: tune, met: false, unmet: [2] }], checks, {
    note: "It drifts",
    back: [checks[1]],
    bug: { id: crypto.randomUUID(), title: "Drifts when warm" },
  });
  b.deliver(work[1], third);
  const p = () => b.state.p;
  const check = only(b);
  const [bug] = check.closes as [string];
  const read = readOf(p(), check);
  const said = (of = read) => changesSince(p(), of).map((c) => [c.text, c.stops]);
  const same = () => sameRead(readOf(p(), checkNow(p(), read)), read);
  expect([said(), same()]).toEqual([[], true]);
  // Closed by its agent, there is one less to close, and opened again it is one more.
  b.move(bug, { stage: "Done" });
  expect([said(), same()]).toEqual([[["PS-4 is already closed.", undefined]], false]);
  expect(wholePass(p(), check, {}).closes).toBeUndefined();
  const without = readOf(p(), only(b));
  b.move(bug, { stage: "Doing" }, asCoordinator);
  expect(said(without)).toEqual([["Coordinator reopened PS-4, and it isn't done yet.", "pass"]]);
  const next = checkNow(p(), without);
  expect(sameRead(readOf(p(), next), without)).toBe(false);
  expect(next.closes).toEqual([bug]);
  expect(said(readOf(p(), next))).toEqual([]);
  // One the owner holds keeps the Pass from going through, and is said before the press.
  b.act({ type: "hold", id: bug, reason: "Parts are late" });
  expect(said()).toEqual([["PS-4 is on hold, so your approval can't close it.", "pass"]]);
  expect(refusal(() => b.act(wholePass(p(), check, {}))).reason).toBe("held");
  b.act({ type: "unhold", id: bug });
  // Moved under other work, it can't be closed with this one.
  b.move(bug, { parent: work[0] });
  expect(said()).toEqual([["PS-4 was moved, so your approval can't close it.", "pass"]]);
  b.move(bug, { parent: work[1] });
  // One the owner checks themselves comes with a check of its own, and that is asked as well.
  b.act({ type: "ownerCheck", id: bug, on: true });
  b.deliver(bug, third);
  expect(said()).toEqual([["Third finished PS-4 for PS-R1 as well.", "pass"]]);
});

test("a Pass of the whole leaves a bug as it is that was put away or parked (B64)", () => {
  for (const [suggestion, how, stays] of [
    ["dismissed", "was dropped", "dropped, stays that way"],
    ["parked", "is kept for later", "kept for later, stays open"],
  ] as const) {
    const { b, tune, work, checks } = three();
    const bug = crypto.randomUUID();
    b.verify([{ id: tune, met: false, unmet: [2] }], checks, {
      note: "It drifts",
      back: [checks[1]],
      bug: { id: bug, title: "Drifts when warm" },
    });
    b.deliver(work[1], third);
    const p = () => b.state.p;
    const check = only(b);
    expect(check.closes).toEqual([bug]);
    const read = readOf(p(), check);
    b.act({ type: "dismiss", id: bug });
    // No write parks planned work, so this puts it in the history past the rules.
    if (suggestion === "parked") {
      const entry = p().history.at(-1);
      const { work: w } = entry ?? {};
      if (!entry || !w || !("item" in w)) throw Error("No such entry");
      const at = new Date(Date.parse(entry.at) + 1).toISOString();
      const parked = { ...entry, at, work: { ...w, item: { ...w.item, suggestion } } };
      b.state.p = project.parse({ ...p(), history: [...p().history.slice(0, -1), parked] });
    }
    // On the page that was open it is said, and a Pass that names it closes nothing.
    expect(changesSince(p(), read)).toEqual([
      { text: "PS-4 isn't part of PS-R1 any more." },
      { text: `PS-4 ${how}, so your approval can't close it.`, stops: "pass" },
    ]);
    expect(refusal(() => b.act(wholePass(p(), check, {})))).toEqual({
      reason: "invalid",
      why: "PS-4 isn't an open bug under work you checked here, so it can't be closed with it.",
    });
    // Read again, the whole can be met without it.
    const next = checkNow(p(), read);
    expect(next.closes).toEqual([]);
    expect(wholeBugs(p(), next)).toMatchObject({ open: [], stays: [{ why: stays }] });
    b.act(wholePass(p(), next, {}));
    expect(b.status(tune)).toBe("verified");
    expect(b.item(bug)).toMatchObject({ suggestion, stage: "To do" });
  }
});

test("a bug the requirement doesn't wait for is said as well when it is opened again (B62)", () => {
  const { b, tune, work, checks } = three();
  const bug = crypto.randomUUID();
  b.verify([{ id: tune, met: false, unmet: [2] }], checks, {
    note: "It drifts",
    back: [checks[1]],
    bug: { id: bug, title: "Drifts when warm" },
  });
  b.act({ type: "cite", id: bug, remove: [tune] });
  b.move(bug, { stage: "Done" });
  b.deliver(work[1], third);
  const p = () => b.state.p;
  const check = only(b);
  const fixed = readOf(p(), check);
  expect([wholeBugs(p(), check).fixed.map(({ id }) => id), check.closes]).toEqual([[bug], []]);
  const said = (of = fixed) => changesSince(p(), of).map((c) => [c.text, c.stops]);
  const same = (of = fixed) => sameRead(readOf(p(), checkNow(p(), of)), of);
  expect([said(), same()]).toEqual([[], true]);
  // A Pass would close it, and the owner has read that it is fixed.
  b.move(bug, { stage: "Doing" }, asCoordinator);
  expect([said(), same()]).toEqual([[["Coordinator reopened PS-4.", "pass"]], false]);
  const open = readOf(p(), checkNow(p(), fixed));
  expect(said(open)).toEqual([]);
  expect(wholePass(p(), only(b), {}).closes).toEqual([bug]);
  // One that a Pass leaves open stops nothing, unless it was read as fixed.
  b.act({ type: "hold", id: bug, reason: "Parts are late" });
  expect(said(open)).toEqual([["PS-4 is on hold, so your approval can't close it.", undefined]]);
  expect(said()).toEqual([["Coordinator reopened PS-4.", "pass"]]);
  expect(wholePass(p(), only(b), {}).closes).toBeUndefined();
  const held = readOf(p(), checkNow(p(), fixed));
  b.act({ type: "unhold", id: bug });
  expect(said(held)).toEqual([["Your approval would now close PS-4 as well.", "pass"]]);
  // Fixed again it is less to close, and the owner may open it again too.
  b.move(bug, { stage: "Done" });
  expect(said(open)).toEqual([["PS-4 is already closed.", undefined]]);
  expect([said(), same()]).toEqual([[], true]);
  b.move(bug, { stage: "Doing" });
  expect(said()).toEqual([["PS-4 is open again.", "pass"]]);
  // Linked again, the requirement waits for it, and it is said once.
  b.act({ type: "cite", id: bug, add: [tune] }, asCoordinator);
  expect(said()).toEqual([["Coordinator linked PS-4 to PS-R1, and it isn't done yet.", "pass"]]);
  expect(same()).toBe(false);
});

test("a bug the page only counted is said as well once it is closed", () => {
  const { b, tune, work, checks } = three();
  const bugs: string[] = [];
  // Eleven failed checks of one piece: one bug more than a Pass closes.
  let last: string = checks[1];
  for (let n = 0; n <= requestLimits.closes; n++) {
    const bug = { id: crypto.randomUUID(), title: `Drifts ${n}` };
    b.act({ type: "return", id: work[1], request: last, note: "It drifts", bug });
    b.act({ type: "cite", id: bug.id, remove: [tune] });
    bugs.push(bug.id);
    last = b.deliver(work[1], third);
  }
  const p = () => b.state.p;
  const check = only(b);
  const read = readOf(p(), check);
  expect(wholeBugs(p(), check)).toMatchObject({ more: 1, fixed: [] });
  b.move(bugs.at(-1) as string, { stage: "Done" });
  // It comes into the list as fixed, so the page offers to show that and has to say what it is.
  expect(sameRead(readOf(p(), checkNow(p(), read)), read)).toBe(false);
  const key = itemKeys(p()).get(bugs.at(-1) as string);
  expect(changesSince(p(), read)).toEqual([{ text: `${key} is already closed.` }]);
});

test("work done earlier that goes another round is said, and stops a Pass (B62)", () => {
  const { b, tune, work, checks, say } = three();
  b.act({ type: "close", id: work[0], request: checks[0] }, asCoordinator);
  const p = () => b.state.p;
  const read = readOf(p(), only(b));
  const said = (of = read) => changesSince(p(), of).map((c) => [c.text, c.stops]);
  const same = (of = read) => sameRead(readOf(p(), checkNow(p(), of)), of);
  const reports = () => criteriaOf(p(), only(b), b.view(tune))[0]?.reports.map((r) => r.text);
  expect(reports()).toEqual(["Builder says it's met"]);
  // Out and back it is the same round, and says the same.
  b.act({ type: "cite", id: work[0], remove: [tune] });
  b.cite(work[0], [tune]);
  b.move(work[0], { priority: "High" }, third);
  expect([said(), same()]).toEqual([[], true]);
  // Another agent sends it again, as not met, and it is closed before the owner looks up.
  const round = (met: string) => {
    b.move(work[0], { stage: "Doing" }, third);
    const request = send(b, work[0], [say(1, met)], third);
    b.act({ type: "close", id: work[0], request }, asCoordinator);
  };
  round("no");
  expect(reports()).toEqual(["Third says it isn't met"]);
  expect([said(), same()]).toEqual([[["Coordinator closed PS-1 again.", "pass"]], false]);
  // Shown as it is, there is nothing more to say, until the owner closes it by hand themselves.
  const next = readOf(p(), checkNow(p(), read));
  expect([said(next), same(next)]).toEqual([[], true]);
  b.move(work[0], { stage: "Doing" });
  b.move(work[0], { stage: "Done" });
  expect(said(next)).toEqual([["You closed PS-1 again.", "pass"]]);
});

test("a tick is cleared once work done earlier has gone another round (B62)", () => {
  const { b, tune, work, checks } = three();
  b.act({ type: "close", id: work[0], request: checks[0] }, asCoordinator);
  const drafts = new Drafts();
  const draft = { form: "fail" as const, unmet: [`${tune}:1`], wrong: "Drifts" };
  drafts.keep(tune, { ...draft, about: readOf(b.state.p, only(b)) });
  expect(drafts.of(b.state.p, only(b))).toMatchObject(draft);
  b.move(work[0], { stage: "Doing" }, third);
  b.act({ type: "close", id: work[0], request: b.deliver(work[0], third) }, asCoordinator);
  const { about: _about, ...left } = drafts.of(b.state.p, only(b));
  expect(left).toEqual({ wrong: "Drifts", cleared: "all" });
});

test("what an agent task under a piece reports while its check waits is said (B62)", () => {
  const { b, work } = three();
  const p = () => b.state.p;
  const read = readOf(p(), only(b));
  const said = (of = read) => changesSince(p(), of).map((c) => [c.text, c.stops]);
  const same = (of = read) => sameRead(readOf(p(), checkNow(p(), of)), of);
  const task = trouble(b, work[1]);
  const told = "PS-2: An agent's own issue under it reported failed tests.";
  expect([said(), same()]).toEqual([[[told, "pass"]], false]);
  const next = readOf(p(), checkNow(p(), read));
  expect([said(next), same(next)]).toEqual([[], true]);
  // Another one reports the same, which is news though it reads almost the same.
  const more = trouble(b, work[1]);
  expect(said(next)).toEqual([
    ["PS-2: Agents' own issues under it reported failed tests.", "pass"],
  ]);
  const both = readOf(p(), checkNow(p(), next));
  const again = (id: string) => {
    b.move(id, { stage: "Doing" }, third);
    send(b, id, [], third);
  };
  again(more);
  expect([said(both), same(both)]).toEqual([
    [["Fewer problems are reported with PS-2 now.", undefined]],
    false,
  ]);
  // Its agent sends it again without any.
  again(task);
  expect([said(), same()]).toEqual([[], true]);
  expect([said(next), same(next)]).toEqual([
    [["No problem is reported with PS-2 any more.", undefined]],
    false,
  ]);
});

test("what a check shows differently is always said: a bug under another piece, no work left (B62)", () => {
  const { b, tune, work, checks } = three();
  b.verify([{ id: tune, met: false, unmet: [2] }], checks, {
    note: "It drifts",
    back: [checks[1], checks[2]],
    bug: { id: crypto.randomUUID(), title: "Drifts when warm" },
  });
  b.deliver(work[2]);
  b.deliver(work[1], third);
  const p = () => b.state.p;
  const read = readOf(p(), only(b));
  const [bug] = read.closes as [string];
  const other = work.find((id) => id !== b.item(bug).parent && b.item(id).stage === "Review");
  // Both pieces are in the check, and a Pass closes it only with the one that failed.
  b.move(bug, { parent: other }, asCoordinator);
  expect(changesSince(p(), read)).toEqual([
    { text: "PS-4 was moved, so your approval can't close it.", stops: "pass" },
  ]);
  // One of two requirements loses its only piece. It has nothing to check, now or later.
  const c = shared();
  const shield = c.b.act(issue("Shield", {}, { cites: [c.quiet] }));
  c.b.deliver(shield);
  c.b.act({ type: "cite", id: c.trim, remove: [c.quiet] });
  c.b.cite(shield, [c.tune]);
  const both = readOf(c.b.state.p, only(c.b));
  expect(both.requirements).toHaveLength(2);
  c.b.act({ type: "cite", id: shield, remove: [c.quiet] });
  expect(changesSince(c.b.state.p, both)).toEqual([{ text: "PS-2 isn't part of PS-R1 any more." }]);
  c.link(c.tune);
  const left = checkNow(c.b.state.p, both);
  expect(left.requirements.map((view) => view.record.id)).toEqual([c.tune]);
  expect(left.requests).toHaveLength(2);
});

test("a bug with a check of its own that was closed first is told once (B62)", () => {
  const { b, tune, work, checks } = three();
  const bug = crypto.randomUUID();
  b.verify([{ id: tune, met: false, unmet: [2] }], checks, {
    note: "It drifts",
    back: [checks[1]],
    bug: { id: bug, title: "Drifts when warm" },
  });
  b.act({ type: "ownerCheck", id: bug, on: true });
  const own = b.deliver(bug, third);
  b.deliver(work[1], third);
  const read = readOf(b.state.p, only(b));
  expect(read.requests).toContain(own);
  b.act({ type: "ownerCheck", id: bug, on: false });
  b.act({ type: "close", id: bug, request: own });
  b.act({ type: "cite", id: bug, remove: [tune] });
  // It was a piece of the check, so what became of that says it.
  expect(changesSince(b.state.p, read)).toEqual([
    { text: "PS-4 was already checked.", stops: "any" },
    { text: "PS-4 isn't part of PS-R1 any more." },
  ]);
});

test("a Fail says first which bug of another requirement it closes, and leaves one that is held (B62)", () => {
  const { b, quiet, tune } = shared();
  const shield = b.act(issue("Shield", {}, { cites: [quiet] }));
  const sent = b.deliver(shield);
  const bug = crypto.randomUUID();
  b.verify(
    [{ id: quiet, met: false, unmet: [1] }, tune],
    only(b).requests.map((r) => r.id),
    {
      note: "It hums",
      back: [sent],
      bug: { id: bug, title: "Hum" },
    },
  );
  // The hum is fixed under the shield, and both requirements are asked again through a new piece.
  b.deliver(b.act(issue("Trim again", {}, { cites: [quiet, tune] })));
  b.change(tune, { title: "Stay in tune all day" });
  const again = b.deliver(shield);
  const check = only(b);
  expect([check.closes, check.requirements.length]).toEqual([[bug], 2]);
  const draft = { unmet: [`${tune}:1`], back: { [again]: false } };
  const newest = check.requests.find((r) => r.id !== again)?.id as string;
  const kept = { ...draft, back: { ...draft.back, [newest]: false } };
  expect(failWords(b.state.p, check, kept)).toBe(
    "Hub closes bug PS-3, which PS-R1 is waiting for. Nothing goes back, and Hub adds the bug as an issue of its own. PS-4 and PS-2 are approved.",
  );
  expect(wholeFail(b.state.p, check, kept)?.closes).toEqual([bug]);
  b.act({ type: "hold", id: bug, reason: "Parts are late" });
  expect(failWords(b.state.p, check, kept)).toBe(
    "Nothing goes back, and Hub adds the bug as an issue of its own. PS-4 and PS-2 are approved. PS-R1 isn't met yet, because PS-3 isn't done.",
  );
  b.act(wholeFail(b.state.p, check, kept) as WorkInput);
  expect(b.item(bug).stage).toBe("To do");
  expect(b.view(tune).failed).toBeDefined();
});

test("a correction of the wording and a proposed change are said, and stop nothing (B62)", () => {
  const { b, tune } = three();
  const read = readOf(b.state.p, only(b));
  const same = () => sameRead(readOf(b.state.p, checkNow(b.state.p, read)), read);
  b.propose({ title: "Stay in tune for a day" }, tune);
  expect(changesSince(b.state.p, read)).toEqual([{ text: "Builder suggested a change to PS-R1." }]);
  expect(same()).toBe(false);
  const later = readOf(b.state.p, only(b));
  expect(changesSince(b.state.p, later)).toEqual([]);
  b.settle(tune, "keep");
  expect(changesSince(b.state.p, later)).toEqual([
    { text: "The change suggested to PS-R1 has been answered." },
  ]);
  expect([changesSince(b.state.p, read), same()]).toEqual([[], true]);
  b.change(tune, { title: "Stays in tune" }, { same: true });
  expect(changesSince(b.state.p, read)).toEqual([
    {
      text: "You corrected the wording of PS-R1.",
      of: tune,
      parts: [{ part: "Title", before: "Stay in tune", after: "Stays in tune" }],
    },
  ]);
  expect(same()).toBe(false);
  // The answer is about the same requirement still, so it goes through.
  b.act(wholePass(b.state.p, checkNow(b.state.p, read), {}));
  expect(b.status(tune)).toBe("verified");
});

test("however much an agent changes, three changes are said and the rest are counted (B62)", () => {
  const { b, tune, work } = three();
  const check = only(b);
  const read = readOf(b.state.p, check);
  for (let i = 0; i < 40; i++) b.act(issue(`Late ${i}`, {}, { cites: [tune] }), asCoordinator);
  b.act({ type: "hold", id: work[1], reason: "Parts are late" });
  const moved = changesSince(b.state.p, read);
  expect(moved).toHaveLength(41);
  const { first, more } = inShort(moved);
  // What stops every answer comes before what stops a Pass.
  expect(first.map((c) => c.text)).toEqual([
    "PS-2 is on hold.",
    "Coordinator linked PS-4 to PS-R1, and it isn't done yet.",
    "Coordinator linked PS-5 to PS-R1, and it isn't done yet.",
  ]);
  expect(more).toBe(38);
  expect(endedCheck(b.state.p, check).text).toMatch(/^PS-2 is on hold\. .* And 38 more\.$/);
  expect(inShort(moved.slice(0, 3)).more).toBe(0);
});

test("a piece that was settled, taken back or held says so (B62)", () => {
  const { b, work, checks } = three();
  const read = readOf(b.state.p, only(b));
  const said = () => changesSince(b.state.p, read).map((c) => [c.text, c.stops]);
  b.act({ type: "hold", id: work[0], reason: "Parts are late" });
  expect(said()).toEqual([["PS-1 is on hold.", "any"]]);
  expect(checkNow(b.state.p, read).requests.map((r) => r.id)).toEqual(checks.slice(1));
  b.act({ type: "unhold", id: work[0] });
  b.act({ type: "close", id: work[0], request: checks[0] }, asCoordinator);
  expect(said()).toEqual([["Coordinator closed PS-1 before you checked it.", "any"]]);
  expect(checkNow(b.state.p, read).requests.map((r) => r.id)).toEqual(checks.slice(1));
  const again = b.deliver(work[1], third);
  expect(said()[1]).toEqual(["Third finished PS-2 again.", "any"]);
  expect(checkNow(b.state.p, read).requests.map((r) => r.id)).toEqual([checks[2], again]);
  // Answered whole somewhere else.
  const now = checkNow(b.state.p, read);
  b.act(wholePass(b.state.p, now, {}));
  expect(changesSince(b.state.p, readOf(b.state.p, now)).map((c) => c.text)).toEqual([
    "You've already checked PS-R1.",
  ]);
  expect(checkNow(b.state.p, read).requests).toEqual([]);
});

test("another requirement that is ready too doesn't stop the answer (B62)", () => {
  const { b, work } = three();
  const read = readOf(b.state.p, only(b));
  b.cite(work[0], [b.need("Quiet when idle")]);
  expect(changesSince(b.state.p, read)).toEqual([
    { text: "PS-R2 is ready for your check as well." },
  ]);
  expect(checkNow(b.state.p, read).requirements).toHaveLength(2);
});

test("a check of finished work with no request is answered the same way (B62)", () => {
  const b = bench();
  const tune = b.need("Stay in tune", { criteria: texts("At 15 °C") });
  const done = b.act(issue("Trim", { worker: builder }, { cites: [tune] }));
  b.move(done, { stage: "Done" });
  const check: Check = { requests: [], requirements: [b.view(tune)], closes: [] };
  const read = readOf(b.state.p, check);
  expect(changesSince(b.state.p, read)).toEqual([]);
  expect(failWords(b.state.p, check, { unmet: [`${tune}:1`] })).toBe(
    "Nothing goes back, and Hub adds the bug as an issue of its own.",
  );
  expect(wholeFail(b.state.p, check, { unmet: [`${tune}:1`] })).not.toHaveProperty("back");
  b.act(wholePass(b.state.p, check, {}));
  expect(b.status(tune)).toBe("verified");
  expect(changesSince(b.state.p, read)).toMatchObject([
    { text: "You've already checked PS-R1.", stops: "any" },
  ]);
  expect(requirements(b.state.p).size).toBe(1);
});

/* The answer on its way */

/**
 * The window's queue over a project in memory. The window reads its own copy, `seen`,
 * which goes stale when an agent writes. A write is replayed by its ID, as the catalog does.
 */
function desk(b: Bench) {
  const written = new Map<string, Project>();
  const sent: { id: string; action: WorkInput }[] = [];
  const next: ("lost" | "dropped" | "hang")[] = [];
  const left: string[] = [];
  const window_ = { seen: b.state.p };
  const outbox = new Outbox({
    send: async (p, action, id): Promise<WorkResult> => {
      sent.push({ id, action });
      const how = next.shift();
      if (how === "hang") return new Promise(() => {});
      if (how === "dropped") throw Error("never arrived");
      const before = written.get(id);
      if (before) return { ok: true, project: before };
      if (p.revision !== b.state.p.revision) return { ok: false, reason: "conflict" };
      try {
        b.act(action, owner, id);
      } catch (e) {
        if (!(e instanceof WorkError)) throw e;
        return { ok: false, reason: e.reason, ...(e.why ? { why: e.why } : {}) };
      }
      written.set(id, b.state.p);
      if (how === "lost") throw Error("the reply was lost");
      return { ok: true, project: b.state.p };
    },
    project: () => window_.seen,
    reload: async () => {
      window_.seen = b.state.p;
    },
    saved: (p) => {
      window_.seen = p;
    },
    changed: () => {},
    leave: (how) => {
      left.push(how);
    },
  });
  const give = (check: Check, action: WorkInput | undefined) =>
    outbox.post(window_.seen, {
      id: crypto.randomUUID(),
      ...aboutWhole(check),
      action: action as AnswerInput,
    });
  const words = () => outbox.list().map((e) => answerWords(e, window_.seen).text);
  return { outbox, sent, next, left, give, words, window: window_ };
}

test("one entry waits for every piece of a check, and one write settles them all (B62)", async () => {
  vi.useFakeTimers();
  const { b, tune, checks } = three();
  const check = only(b);
  const d = desk(b);
  expect(d.give(check, wholePass(b.state.p, check, {}))).toBe("posted");
  expect(d.words()).toEqual(["You approved PS-R1. Hub saves this in 5 seconds."]);
  // Any piece of it, and the requirement, is the same answer.
  for (const id of [...checks, tune]) expect(d.outbox.of(id)?.state).toBe("waiting");
  expect(d.give(check, wholePass(b.state.p, check, {}))).toBe("busy");
  const piece = { type: "close", id: b.request(checks[1]).on, request: checks[1] } as const;
  expect(
    d.outbox.post(b.state.p, { id: crypto.randomUUID(), request: checks[1], action: piece }),
  ).toBe("busy");
  // Undo from any of them takes all of it back.
  expect(d.outbox.undo(checks[2])).toBe(true);
  await vi.advanceTimersByTimeAsync(undoMs * 2);
  expect(d.sent).toEqual([]);
  d.give(check, wholePass(b.state.p, check, {}));
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.sent).toHaveLength(1);
  expect(d.words()).toEqual(["PS-R1 is met. PS-1, PS-2 and PS-3 are closed."]);
  for (const id of checks) expect(d.outbox.savedHere(id)).toBe(true);
  // It may be asked again some day, so the requirement itself is not said to be answered.
  expect(d.outbox.savedHere(tune)).toBe(false);
});

test("a piece that is on its way comes first, and is no answer to its whole (B62)", async () => {
  vi.useFakeTimers();
  const { b, work, checks } = three();
  const check = only(b);
  const d = desk(b);
  const piece = { type: "close", id: work[0], request: checks[0] } as const;
  d.outbox.post(b.state.p, { id: crypto.randomUUID(), request: checks[0], action: piece });
  expect(d.give(check, wholePass(b.state.p, check, {}))).toBe("busy");
  // The page can say which one it waits for.
  const first = d.outbox.before(aboutWhole(check));
  expect(first && answerAbout(first, b.state.p).key).toBe("PS-1");
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.outbox.before(aboutWhole(check))).toBeUndefined();
  expect([d.outbox.savedHere(checks[0]), d.outbox.wholeHere(checks)]).toEqual([true, false]);
  // What is left is answered whole, by an answer of its own.
  const left = only(b);
  d.give(left, wholePass(b.state.p, left, {}));
  await vi.advanceTimersByTimeAsync(undoMs);
  expect([d.outbox.wholeHere(checks.slice(1)), d.outbox.wholeHere(checks)]).toEqual([true, false]);
  expect(d.outbox.wholeHere([])).toBe(false);
});

test("the bar says what a Fail leaves unchecked, and three of what moved (B62)", async () => {
  vi.useFakeTimers();
  const { b, tune, link } = shared();
  const check = only(b);
  const d = desk(b);
  link(check.requirements[0]?.record.id as string);
  d.give(check, wholeFail(b.state.p, check, { unmet: [`${tune}:1`] }));
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.words()).toEqual([
    "PS-R2 isn't met. PS-1 is back with Builder, with bug PS-3. PS-R1 isn't met yet, because PS-1 and PS-2 aren't done.",
  ]);
  const c = three();
  const e = desk(c.b);
  e.give(only(c.b), wholePass(c.b.state.p, only(c.b), {}));
  for (let i = 0; i < 9; i++) c.b.act(issue(`Late ${i}`, {}, { cites: [c.tune] }), asCoordinator);
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(e.words()).toEqual([
    "Coordinator linked PS-4 to PS-R1, and it isn't done yet. Coordinator linked PS-5 to PS-R1, and it isn't done yet. Coordinator linked PS-6 to PS-R1, and it isn't done yet. And 6 more. Your answer wasn't saved.",
  ]);
});

test("a lost reply, a stale copy and a closing window save a whole check once (B62)", async () => {
  vi.useFakeTimers();
  const { b, tune, checks } = three();
  const check = only(b);
  const d = desk(b);
  d.next.push("lost");
  const draft = { unmet: [`${tune}:2`], wrong: "Drifts" };
  d.give(check, wholeFail(b.state.p, check, draft));
  expect(d.words()).toEqual(["You sent back PS-R1. Hub saves this in 5 seconds."]);
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.sent).toHaveLength(1);
  expect(d.words()).toEqual([
    "PS-R1 isn't met. PS-2 is back with Third, with bug PS-4. PS-1 and PS-3 are closed.",
  ]);
  // A plain Pass has no ID of its own, and is known by what the history says.
  const c = three();
  const e = desk(c.b);
  e.next.push("lost");
  e.give(only(c.b), wholePass(c.b.state.p, only(c.b), {}));
  await vi.advanceTimersByTimeAsync(undoMs);
  expect([e.sent.length, e.words()]).toEqual([
    1,
    ["PS-R1 is met. PS-1, PS-2 and PS-3 are closed."],
  ]);
  // An agent wrote something else meanwhile: the same write goes again on the newer copy.
  const f = three();
  const g = desk(f.b);
  g.give(only(f.b), wholePass(f.b.state.p, only(f.b), {}));
  f.b.act(issue("Unrelated"), asCoordinator);
  expect(g.outbox.leaving("close")).toBe(true);
  await vi.advanceTimersByTimeAsync(1);
  expect(new Set(g.sent.map((s) => s.id)).size).toBe(1);
  expect(g.sent).toHaveLength(2);
  expect(f.b.status(f.tune)).toBe("verified");
  expect(g.left).toEqual(["close"]);
  expect(checks).toHaveLength(3);
});

test("text that moved while the answer waited is not answered, and the owner is told what (B62)", async () => {
  vi.useFakeTimers();
  const { b, tune, checks } = three();
  const check = only(b);
  const d = desk(b);
  d.give(check, wholePass(b.state.p, check, {}));
  b.change(tune, { criteria: [{ n: 1 }, { n: 2, text: "Within 1 cent" }, { n: 3 }] });
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(b.status(tune)).toBe("delivered");
  const [entry] = d.outbox.list();
  expect(entry?.state).toBe("refused");
  expect(answerWords(entry as Entry, d.window.seen)).toEqual({
    text: "You changed PS-R1. Your answer wasn't saved.",
    open: { request: checks[0], label: "Read it again" },
    retry: false,
  });
  expect(answerAbout(entry as Entry, d.window.seen)).toEqual({ key: "PS-R1", said: "Approve" });
  // The refused answer still says what they had read, so the page can show both.
  expect(changesSince(b.state.p, (entry as Entry).action as never)).toMatchObject([
    { parts: [{ part: "Criterion 2", after: "Within 1 cent" }] },
  ]);
  // Answered again, as it reads now, it takes the place of the refused one.
  d.give(only(b), wholePass(b.state.p, only(b), {}));
  expect(d.outbox.list()).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(b.status(tune)).toBe("verified");
});

test("work that is reopened or settled while the answer waits is told, not sent over (B62)", async () => {
  vi.useFakeTimers();
  const { b, work, checks } = three();
  b.act({ type: "close", id: work[0], request: checks[0] });
  const check = only(b);
  const d = desk(b);
  d.give(check, wholePass(b.state.p, check, {}));
  b.move(work[0], { stage: "Doing" });
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.words()).toEqual([
    "PS-R1 also needs PS-1, which isn't done yet. Your answer wasn't saved.",
  ]);
  expect(b.item(work[1]).stage).toBe("Review");
  // Someone else closed a piece, so the answer has less to settle than the owner read.
  const c = three();
  const e = desk(c.b);
  const ups = { form: "followUps", followUps: "Log it" } as const;
  e.give(only(c.b), wholePass(c.b.state.p, only(c.b), ups));
  c.b.act({ type: "close", id: c.work[1], request: c.checks[1] }, asCoordinator);
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(e.words()).toEqual([
    "Coordinator closed PS-2 before you checked it. Your answer wasn't saved. What you wrote is kept.",
  ]);
  // A Fail from another window is no word on this Pass.
  const f = three();
  const g = desk(f.b);
  g.give(only(f.b), wholePass(f.b.state.p, only(f.b), {}));
  f.b.verify([{ id: f.tune, met: false, unmet: [1] }], f.checks, { note: "No", back: f.checks });
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(g.outbox.list()[0]?.state).toBe("refused");
  expect(g.words()[0]).toContain("Your answer wasn't saved");
  expect(f.b.view(f.tune).failed?.unmet).toEqual([1]);
});

/** A step an agent takes under some work, sent with a problem it found. */
function trouble(b: Bench, parent: string, as = third, concerns = ["failed-tests"]) {
  const step = b.act(
    { type: "create", fields: { kind: "Subtask", title: "Run the bench", parent } } as WorkInput,
    as,
  );
  send(b, step, [], as, { concerns });
  return step;
}
test("a problem reported while a Pass waits is not closed unread (B60)", async () => {
  vi.useFakeTimers();
  const b = bench();
  const id = b.act(issue("Trim the oscillator"));
  const request = b.deliver(id);
  const d = desk(b);
  const post = (action: object) =>
    d.outbox.post(d.window.seen, {
      id: crypto.randomUUID(),
      request,
      action: { id, request, ...action } as AnswerInput,
    });
  const out = () => vi.advanceTimersByTimeAsync(undoMs);
  const followUps = [{ id: crypto.randomUUID(), title: "Sand the edge" }];
  post({ type: "close", followUps });
  const step = trouble(b, id);
  // The window hasn't seen it yet: the write itself finds that the project moved on.
  await out();
  const entry = () => d.outbox.of(request) as Entry;
  expect([b.item(id).stage, d.outbox.busy]).toEqual(["Review", false]);
  expect(answerWords(entry(), b.state.p)).toEqual({
    text: "Third reported a problem with PS-1 in the meantime, so your answer wasn't saved. What you wrote is kept.",
    open: { request, label: "Read it again" },
    retry: false,
  });
  // It is the same answer still, so it can't be sent again as it is.
  d.outbox.retry(request);
  await out();
  expect(b.item(id).stage).toBe("Review");
  // Read now, what was reported before is no news, also when the step is sent again with it.
  post({ type: "close", followUps });
  b.move(step, { stage: "Doing" }, third);
  send(b, step, [], third, { concerns: ["failed-tests"] });
  await out();
  expect([b.item(id).stage, d.words()]).toEqual([
    "Done",
    ["PS-1 is approved and closed. 1 follow-up added."],
  ]);
});

test("a Fail goes ahead whatever is reported meanwhile, but for what it would close (B60)", async () => {
  vi.useFakeTimers();
  const { b, tune, work, checks } = three();
  const d = desk(b);
  const out = () => vi.advanceTimersByTimeAsync(undoMs);
  const fail = () => {
    const back = { [checks[0]]: true, [checks[1]]: false, [checks[2]]: false };
    d.give(only(b), wholeFail(b.state.p, only(b), { unmet: [`${tune}:1`], back, wrong: "Flat" }));
  };
  fail();
  trouble(b, work[1]);
  trouble(b, work[2], asBuilder, ["security"]);
  await out();
  expect(d.words()).toEqual([
    "Third and Builder reported problems with PS-2 and PS-3 in the meantime, so your answer wasn't saved. What you wrote is kept.",
  ]);
  // About the piece that goes back it is no reason to wait: its agent looks at it again anyway.
  fail();
  trouble(b, work[0]);
  await out();
  expect(work.map((one) => b.item(one).stage)).toEqual(["Doing", "Done", "Done"]);
});

test("a whole check that wasn't saved for a problem says which when it is read again (B62)", async () => {
  vi.useFakeTimers();
  const { b, tune, work } = three();
  const d = desk(b);
  d.give(only(b), wholePass(b.state.p, only(b), {}));
  trouble(b, work[1]);
  await vi.advanceTimersByTimeAsync(undoMs);
  const said = "Third reported a problem with PS-2 in the meantime, so your answer wasn't saved.";
  expect(d.words()).toEqual([said]);
  const { action, concerns } = d.outbox.of(tune) as Entry;
  // The page they gave it on, and the one it opens as, both have it as changed.
  const read = { ...(action as Extract<AnswerInput, { type: "verify" }>), concerns };
  expect(changesSince(b.state.p, read)).toEqual([
    { text: "PS-2: An agent's own issue under it reported failed tests.", stops: "pass" },
  ]);
});

test("a refused answer goes from the bar once a later one on the same work is saved (B62)", async () => {
  vi.useFakeTimers();
  const { b, tune, work, checks } = three();
  const other = b.act(issue("Fit the jack"));
  const alone = b.deliver(other);
  const options = [{ title: "A" }, { title: "B" }];
  const decide = { question: "Which one?", options, fallback: "A" };
  const [ask, more] = [work[0], other].map((id) =>
    b.act({ type: "ask", id, kind: "decide", decide } as WorkInput, asBuilder),
  ) as [string, string];
  const decision = { id: crypto.randomUUID() };
  const first = { type: "answer", outcome: "answered", choice: 0, decision };
  const d = desk(b);
  const post = (request: string, action: object) =>
    d.outbox.post(d.window.seen, {
      id: crypto.randomUUID(),
      request,
      action: { id: b.request(request).on, request, ...action } as AnswerInput,
    });
  const out = () => vi.advanceTimersByTimeAsync(undoMs);
  const state = () => d.outbox.list().map((e) => [e.request, e.state]);
  // Three that never arrive: about one piece, about other work, and a question on that piece.
  for (const [request, action] of [
    [checks[0], { type: "return", note: "It hums" }],
    [alone, { type: "close" }],
    [ask, first],
  ] as const) {
    d.next.push("dropped");
    post(request, action);
    await out();
  }
  expect(state()).toEqual([checks[0], alone, ask].map((id) => [id, "refused"]));
  // The piece goes another round, and the whole fails with what was written for the first one.
  b.deliver(work[0]);
  d.window.seen = b.state.p;
  d.give(only(b), wholeFail(b.state.p, only(b), { unmet: [`${tune}:1`], wrong: "It hums" }));
  await out();
  expect(state()).toEqual([
    [alone, "refused"],
    [ask, "refused"],
    [tune, "saved"],
  ]);
  // An answer to a question isn't the last word on the work it is about.
  post(more, first);
  await out();
  expect(state()).toContainEqual([more, "saved"]);
  expect(state()).toContainEqual([alone, "refused"]);
});

test("I've checked it goes by the same queue, though there is no request (B62)", async () => {
  vi.useFakeTimers();
  const b = bench();
  const tune = b.need("Stay in tune", { criteria: texts("At 15 °C") });
  const check = (): Check => ({ requests: [], requirements: [b.view(tune)], closes: [] });
  const d = desk(b);
  d.give(check(), wholeFail(b.state.p, check(), { unmet: [`${tune}:1`] }));
  expect(d.outbox.of(tune)?.state).toBe("waiting");
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.words()).toEqual(["PS-R1 isn't met. Hub made bug PS-1 for it."]);
  b.act({ type: "dismiss", id: [...workspace(b.state.p).items.keys()][0] as string });
  d.window.seen = b.state.p;
  d.next.push("dropped");
  d.give(check(), wholePass(b.state.p, check(), {}));
  await vi.advanceTimersByTimeAsync(undoMs);
  // It never arrived, and the check before this one is no sign that it did.
  expect(d.words()).toEqual([
    "Hub can't tell whether your answer was saved. It's still here, so try again.",
  ]);
  d.outbox.retry(tune);
  await vi.advanceTimersByTimeAsync(1);
  expect(d.words()).toEqual(["PS-R1 is met."]);
  expect(b.status(tune)).toBe("verified");
});

/* What was typed and not sent */

/** What the page keeps as the owner ticks and types: that, and what it was about. */
const typed = (b: Bench, check: Check, draft: Draft): Draft => ({
  ...draft,
  about: readOf(b.state.p, check),
});

test("what was typed for a piece moves to the whole it joins, and back when that splits (B62)", () => {
  const { b, tune, checks } = three();
  const drafts = new Drafts();
  const p = () => b.state.p;
  const alone = (id: string): Check => ({
    requests: [b.request(id)],
    requirements: [],
    closes: [],
  });
  drafts.keep(checks[1], { form: "fail", wrong: "Drifts", bug: "Warm drift" });
  drafts.keep(checks[2], { form: "followUps", followUps: "Log it" });
  expect(drafts.of(p(), only(b))).toEqual({
    wrong: "Drifts",
    bug: "Warm drift",
    followUps: "Log it",
  });
  // Nothing stays behind that could turn up in a later check of the piece.
  expect([drafts.peek(checks[1]), drafts.peek(checks[2])]).toEqual([undefined, undefined]);
  // While the whole is asked, what is written about it stays with it, whichever piece is opened.
  expect(drafts.of(p(), alone(checks[1]))).toEqual({});
  // Its own words come first, and what was typed for the piece stays there.
  drafts.keep(checks[1], { form: "fail", wrong: "Too warm" });
  expect(drafts.of(p(), only(b)).wrong).toBe("Drifts");
  expect(drafts.peek(checks[1])?.wrong).toBe("Too warm");
  drafts.drop([checks[1]]);
  // Open work splits it up, and the piece that is opened has the words. The ticks wait for the whole.
  drafts.keep(tune, typed(b, only(b), { unmet: [`${tune}:2`], wrong: "Drifts", form: "fail" }));
  const late = b.act(issue("Calibrate", {}, { cites: [tune] }), asCoordinator);
  expect(checksOf(p())).toHaveLength(3);
  expect(drafts.of(p(), alone(checks[1]))).toEqual({ wrong: "Drifts" });
  expect(drafts.of(p(), alone(checks[2]))).toEqual({});
  expect(drafts.peek(tune)).toMatchObject({ unmet: [`${tune}:2`] });
  expect(drafts.peek(tune)?.wrong).toBeUndefined();
  b.act({ type: "cite", id: late, remove: [tune] });
  expect(drafts.of(p(), only(b))).toMatchObject({ unmet: [`${tune}:2`], wrong: "Drifts" });
  expect(drafts.peek(checks[1])).toBeUndefined();
  // What is only an open form, or a line said once, is nothing to keep.
  drafts.keep(tune, { form: "fail", cleared: "all" });
  expect(drafts.peek(tune)).toBeUndefined();
});

/** Two requirements that share a piece of work, which was sent: the second has one more criterion. */
function shared(criteria = true) {
  const b = bench();
  const [quiet, tune] = [
    b.need("Quiet when idle", criteria ? { criteria: texts("No hum") } : {}),
    b.need("Stay in tune", criteria ? { criteria: texts("At 15 °C", "At 30 °C") } : {}),
  ];
  const trim = b.act(issue("Trim", {}, { cites: [quiet, tune] }));
  const request = b.deliver(trim);
  /** An agent links open work to one of them, which then isn't ready any more. */
  const link = (to: string) => b.act(issue("Late", {}, { cites: [to] }), asCoordinator);
  return { b, quiet, tune, trim, request, link };
}

test("a draft goes along when the first requirement of a check leaves or joins (B62)", () => {
  const { b, quiet, tune, link } = shared();
  const drafts = new Drafts();
  const p = () => b.state.p;
  const said = { form: "fail" as const, unmet: [`${tune}:2`], wrong: "Drifts" };
  drafts.keep(quiet, typed(b, only(b), said));
  const late = link(quiet);
  expect(only(b).requirements.map((view) => view.record.id)).toEqual([tune]);
  // It was kept under the one that left, and its ticks are of the one that stays.
  expect(drafts.of(p(), only(b))).toMatchObject(said);
  expect([drafts.peek(quiet), drafts.peek(tune)?.wrong]).toEqual([undefined, "Drifts"]);
  // Back again, it is the first one, and it finds what was kept under the other.
  b.act({ type: "cite", id: late, remove: [quiet] });
  expect(only(b).requirements).toHaveLength(2);
  expect(drafts.of(p(), only(b))).toMatchObject(said);
  expect([drafts.peek(tune), drafts.peek(quiet)?.unmet]).toEqual([undefined, said.unmet]);
  // Two that had a draft each become one check, with what was said in both.
  const joined = new Drafts();
  const views = only(b);
  const half = (id: string): Check => ({
    ...views,
    requirements: views.requirements.filter((view) => view.record.id === id),
  });
  joined.keep(quiet, typed(b, half(quiet), { unmet: [`${quiet}:1`], wrong: "It hums" }));
  joined.keep(tune, typed(b, half(tune), said));
  expect(joined.of(p(), only(b))).toMatchObject({
    form: "fail",
    unmet: [`${quiet}:1`, `${tune}:2`],
    wrong: "It hums\n\nDrifts",
  });
  expect(joined.peek(tune)).toBeUndefined();
});

/** A desk with the drafts beside it, as the window has them. */
function writing(b: Bench) {
  const d = desk(b);
  const drafts = new Drafts(
    (id) => !!d.outbox.before({ request: id }),
    (id) => d.outbox.edited(id),
  );
  /** Lets the answer that waits go out, and drops what was saved. */
  const out = async () => {
    await vi.advanceTimersByTimeAsync(undoMs);
    for (const e of d.outbox.list())
      if (e.state === "saved") drafts.drop([e.request, ...(e.with ?? [])]);
  };
  return { ...d, drafts, out };
}

test("what goes out with a piece stays out of its whole, until the owner takes it back (B62)", async () => {
  vi.useFakeTimers();
  const { b, tune, work, checks } = three();
  const { outbox, drafts, out, next, words, window } = writing(b);
  const p = () => b.state.p;
  const alone: Check = { requests: [b.request(checks[0])], requirements: [], closes: [] };
  const post = (more: object) => {
    const action = { id: work[0], request: checks[0], ...more } as AnswerInput;
    const about = { id: crypto.randomUUID(), request: checks[0] };
    expect(outbox.post(window.seen, { ...about, action })).toBe("posted");
  };
  const ups = { form: "followUps" as const, followUps: "Sand the edge" };
  const pass = {
    type: "close",
    followUps: [{ id: crypto.randomUUID(), title: "Sand the edge" }],
  };
  drafts.keep(checks[0], ups);
  post(pass);
  expect(drafts.of(p(), only(b))).toEqual({});
  expect(drafts.of(p(), alone)).toEqual(ups);
  // Undone, it is theirs to say again: here, and then only here.
  outbox.undo(checks[0]);
  expect(drafts.of(p(), only(b))).toEqual({ followUps: "Sand the edge" });
  expect(drafts.peek(checks[0])).toBeUndefined();
  // A note and a title for the bug go the same way.
  drafts.drop([tune]);
  const wrong = { form: "fail" as const, wrong: "Flat after an hour", bug: "Flat" };
  drafts.keep(checks[0], wrong);
  post({ type: "return", note: "Flat after an hour" });
  expect(drafts.of(p(), only(b))).toEqual({});
  outbox.undo(checks[0]);
  expect(drafts.of(p(), only(b))).toEqual({ wrong: "Flat after an hour", bug: "Flat" });
  // One that couldn't be saved says no more once its words are in the whole, or both would be sent.
  drafts.drop([tune]);
  drafts.keep(checks[0], ups);
  next.push("dropped");
  post(pass);
  await out();
  expect(words()).toEqual([
    "Hub can't tell whether your answer was saved. It's still here, so try again.",
  ]);
  expect(drafts.of(p(), only(b))).toEqual({ followUps: "Sand the edge" });
  expect(words()[0]).toContain(
    "Hub can't tell whether your answer was saved. It's still here, so try again. You changed your answer since, so send it again.",
  );
  outbox.retry(checks[0]);
  await out();
  expect(b.item(work[0]).stage).toBe("Review");
  // Sent and saved, it is nowhere.
  drafts.drop([tune]);
  drafts.keep(checks[0], ups);
  post(pass);
  expect(drafts.of(p(), only(b))).toEqual({});
  await out();
  expect(b.item(work[0]).stage).toBe("Done");
  expect(drafts.of(p(), only(b))).toEqual({});
});

test("what goes out with a whole stays out of its pieces, and a piece on its way takes nothing (B62)", async () => {
  vi.useFakeTimers();
  const { b, tune, checks } = three();
  const { drafts, give, outbox } = writing(b);
  const p = () => b.state.p;
  const alone = (id: string): Check => ({
    requests: [b.request(id)],
    requirements: [],
    closes: [],
  });
  const check = only(b);
  const draft = typed(b, check, { form: "fail", unmet: [`${tune}:2`], wrong: "Drifts" });
  drafts.keep(tune, draft);
  // Meanwhile an agent's link leaves each piece asked by itself.
  give(check, wholeFail(p(), check, draft));
  b.act(issue("Calibrate", {}, { cites: [tune] }), asCoordinator);
  expect(checksOf(p())).toHaveLength(3);
  expect(drafts.of(p(), alone(checks[1]))).toEqual({});
  // Nor does one that came in since take them.
  const late = b.deliver(b.act(issue("Shield it", {}, { cites: [tune] })));
  expect(checksOf(p())).toHaveLength(4);
  expect(drafts.of(p(), alone(late))).toEqual({});
  expect(drafts.of(p(), check)).toMatchObject({ unmet: [`${tune}:2`], wrong: "Drifts" });
  outbox.undo(tune);
  // What a piece got while its answer is out would go with that and be lost.
  outbox.post(p(), {
    id: crypto.randomUUID(),
    request: checks[0],
    action: { type: "close", id: b.request(checks[0]).on, request: checks[0] },
  });
  expect(drafts.of(p(), alone(checks[0]))).toEqual({});
  expect(drafts.of(p(), alone(checks[1]))).toEqual({ wrong: "Drifts" });
});

test("a draft that split goes with what is ticked in it (B62)", () => {
  const { b, quiet, tune, trim } = shared();
  const drafts = new Drafts();
  drafts.keep(quiet, typed(b, only(b), { unmet: [`${tune}:1`], wrong: "Drifts" }));
  const both = readOf(b.state.p, only(b));
  // Each has a piece of its own now, and is asked by itself.
  b.act({ type: "cite", id: trim, remove: [quiet] });
  b.deliver(b.act(issue("Shield", {}, { cites: [quiet] })));
  const about = (id: string) =>
    checksOf(b.state.p).find((one) => one.requirements[0]?.record.id === id) as Check;
  const went = drafts.of(b.state.p, about(quiet));
  expect(went).toEqual({ went: { ticks: { all: true, to: [tune] }, words: tune } });
  expect(splitWords(b.state.p, went.went ?? {})).toBe(
    "What you ticked and wrote is with PS-R2 now.",
  );
  expect(drafts.of(b.state.p, about(tune))).toMatchObject({
    unmet: [`${tune}:1`],
    wrong: "Drifts",
  });
  // It is said once: nothing is kept where nothing is left.
  expect(drafts.of(b.state.p, about(quiet))).toEqual({});
  // A note with no tick goes to the one that is opened first, and stays with it.
  const loose = new Drafts();
  loose.keep(quiet, { ...drafts.peek(tune), unmet: [], about: both });
  expect(loose.of(b.state.p, about(tune)).wrong).toBe("Drifts");
  expect(loose.of(b.state.p, about(quiet))).toEqual({});
  expect(loose.of(b.state.p, about(tune)).wrong).toBe("Drifts");
  // With a tick on both sides each keeps its own. The words are in the half that is opened first,
  // and the other one says so for as long as it has none, or they would come back once sent.
  const ticks = [`${quiet}:1`, `${tune}:1`, `${tune}:2`];
  for (const [one, other] of [
    [quiet, tune],
    [tune, quiet],
  ] as const) {
    const both_ = new Drafts();
    const of = (id: string) => both_.of(b.state.p, about(id));
    const own = (id: string) => ticks.filter((tick) => tick.startsWith(id));
    both_.keep(quiet, { form: "fail", unmet: ticks, wrong: "Flat, and it hums", about: both });
    const first = of(one);
    expect(first).toMatchObject({ form: "fail", unmet: own(one), wrong: "Flat, and it hums" });
    expect(first.cleared).toBeUndefined();
    const second = of(other);
    expect(second).toMatchObject({ form: "fail", unmet: own(other), went: { words: one } });
    expect([second.wrong, second.cleared]).toEqual([undefined, undefined]);
    const key = one === quiet ? "PS-R1" : "PS-R2";
    expect(splitWords(b.state.p, second.went ?? {})).toBe(`What you wrote is with ${key} now.`);
    // Whatever is opened again, and also once the first half is answered.
    expect([of(one), of(other)]).toMatchObject([{ unmet: own(one) }, { unmet: own(other) }]);
    both_.drop([one]);
    expect(of(other)).toMatchObject({ unmet: own(other), went: { words: one } });
    expect(of(one)).toEqual({});
    both_.keep(other, { ...second, wrong: "It is flat" });
    expect(of(other).went).toBeUndefined();
    expect(of(other)).toMatchObject({ unmet: own(other), wrong: "It is flat" });
  }
  // Nothing goes to a half that is being answered, or it would be gone once that is saved.
  const busy = new Drafts((id) => id === tune);
  busy.keep(quiet, { form: "fail", unmet: ticks.slice(1), wrong: "Flat", about: both });
  expect(busy.of(b.state.p, about(quiet))).toMatchObject({ wrong: "Flat", cleared: "all" });
  expect(busy.peek(tune)).toBeUndefined();
  // The pane that goes on with one half says which ticks aren't in it any more.
  const kept = new Drafts();
  const now = { request: quiet, draft: { form: "fail" as const, unmet: ticks, about: both } };
  const here = kept.of(b.state.p, about(quiet), now);
  expect(here.unmet).toEqual([`${quiet}:1`]);
  expect(splitWords(b.state.p, here.went ?? {})).toBe("Some of what you ticked is with PS-R2 now.");
});

test("a half read while the whole is on its way says nothing is cleared, and gets its own after Undo", () => {
  const { b, quiet, tune, trim } = shared();
  let sending = true;
  const drafts = new Drafts(() => sending);
  const ticks = [`${quiet}:1`, `${tune}:1`];
  drafts.keep(quiet, typed(b, only(b), { form: "fail", unmet: ticks, wrong: "Flat, and it hums" }));
  b.act({ type: "cite", id: trim, remove: [quiet] });
  b.deliver(b.act(issue("Shield", {}, { cites: [quiet] })));
  const of = (id: string) => {
    const check = checksOf(b.state.p).find((one) => one.requirements[0]?.record.id === id);
    return drafts.of(b.state.p, check as Check);
  };
  // All of it was sent, so nothing is lost while it is.
  expect(of(quiet)).toMatchObject({ unmet: ticks.slice(0, 1), wrong: "Flat, and it hums" });
  expect([of(quiet).cleared, of(quiet).went, of(tune)]).toEqual([undefined, undefined, {}]);
  sending = false;
  expect(of(quiet)).toMatchObject({ unmet: ticks.slice(0, 1), went: { ticks: { to: [tune] } } });
  expect(of(tune)).toMatchObject({ form: "fail", unmet: ticks.slice(1), went: { words: quiet } });
});

test("ticks that are cleared and ticks that went elsewhere are told together (B62)", () => {
  const { b, tune } = shared();
  const said = (cleared: "some" | "all" | undefined, went: Went | undefined, wrote = false) =>
    goneWords(b.state.p, { ...(cleared ? { cleared } : {}), ...(went ? { went } : {}) }, wrote);
  const changed = "since it was about something that changed.";
  const some = { ticks: { all: false, to: [tune] } };
  expect(said(undefined, undefined, true)).toEqual([]);
  expect(said("all", undefined, true)).toEqual([
    `What you ticked is cleared, ${changed} What you wrote is kept.`,
  ]);
  expect(said("some", { words: tune })).toEqual([
    `Some of what you ticked is cleared, ${changed}`,
    "What you wrote is with PS-R2 now.",
  ]);
  expect(said(undefined, some, true)).toEqual(["Some of what you ticked is with PS-R2 now."]);
  expect(said("all", some, true)).toEqual([
    `Some of what you ticked is with PS-R2 now. The rest is cleared, ${changed} What you wrote is kept.`,
  ]);
  expect(said("some", some)).toEqual([
    `Some of what you ticked is with PS-R2 now, and some is cleared, ${changed}`,
  ]);
  // Drafts that came together can have lost ticks beside the one that went whole.
  expect(said("all", { ticks: { all: true, to: [tune] }, words: tune })).toEqual([
    `Some of what you ticked is with PS-R2 now. The rest is cleared, ${changed}`,
    "What you wrote is with PS-R2 now.",
  ]);
});

test("all the owner wrote is there to copy, the bug's title as well (B62)", () => {
  expect(keptWords({ form: "fail", wrong: "It drifts when warm ", bug: " Drift" })).toBe(
    "It drifts when warm\n\nBug title: Drift",
  );
  expect(keptWords({ why: "Cheaper", dismissal: "Not now", followUps: "Sand it" })).toBe(
    "Cheaper\n\nNot now\n\nSand it",
  );
  expect([keptWords({}), keptWords({ form: "fail", bug: " ", unmet: ["x:1"] })]).toEqual(["", ""]);
});

test("a Fail never speaks for a requirement the owner didn't tick (B62)", () => {
  const { b, quiet, tune, link } = shared(false);
  const drafts = new Drafts();
  const draft = typed(b, only(b), { form: "fail", unmet: [tune], wrong: "Drifts" });
  drafts.keep(quiet, draft);
  link(tune);
  const left = only(b);
  expect(left.requirements.map((view) => view.record.id)).toEqual([quiet]);
  // The one they ticked is gone: so are the tick and the form, and their note is not.
  const now = drafts.of(b.state.p, left);
  expect(now).toEqual({ about: draft.about, wrong: "Drifts", cleared: "all" });
  // Nothing makes a Fail of that, also with the form still open.
  for (const one of [now, draft, { ...now, form: "fail" as const }])
    expect(wholeFail(b.state.p, left, one)).toBeUndefined();
  // An open form that nothing was ticked in closes too, or its note would be about the one that is left.
  const open = { request: quiet, draft: { ...draft, unmet: [] } };
  expect(new Drafts().of(b.state.p, left, open).form).toBeUndefined();
});

test("a tick stays while it says what it said, and what was written always does (B62)", () => {
  const { b, tune, work, checks, say } = three();
  const drafts = new Drafts();
  const p = () => b.state.p;
  const ticks = { form: "fail" as const, unmet: [`${tune}:2`, `${tune}:3`] };
  const draft = typed(b, only(b), { ...ticks, wrong: "Drifts", back: { [checks[1]]: true } });
  const of = () => {
    drafts.keep(tune, draft);
    const { about: _about, ...said } = drafts.of(p(), only(b));
    return said;
  };
  const all = { ...ticks, wrong: "Drifts", back: { [checks[1]]: true } };
  expect(of()).toEqual(all);
  // Another piece comes in, and one is accepted by itself: what they saw is still so.
  const late = b.act(issue("Calibrate", {}, { cites: [tune] }));
  send(b, late, [], third);
  expect(of()).toEqual(all);
  b.act({ type: "close", id: work[0], request: checks[0] });
  expect(of()).toEqual(all);
  // A criterion they changed is another one, and the title is no part of any.
  b.change(tune, { title: "In tune", criteria: [{ n: 1 }, { n: 2, text: "At 40 °C" }, { n: 3 }] });
  expect(of()).toEqual({ ...all, unmet: [`${tune}:3`], cleared: "some" });
  // Fixed and sent again, nothing they said of the last round is said of this one.
  const again = send(b, work[1], [say(2, "yes")], third);
  expect(again).not.toBe(checks[1]);
  expect(of()).toEqual({ wrong: "Drifts", cleared: "all" });
  // A requirement without criteria is its title and its text.
  const other = shared(false);
  const kept = new Drafts();
  kept.keep(other.quiet, typed(other.b, only(other.b), { unmet: [other.quiet], wrong: "Hum" }));
  expect(kept.of(other.b.state.p, only(other.b))).toMatchObject({ unmet: [other.quiet] });
  other.b.change(other.quiet, { statement: "In every room" });
  expect(kept.of(other.b.state.p, only(other.b))).toMatchObject({ wrong: "Hum", cleared: "all" });
});

test("a whole that can't be answered any more leaves each piece its own check (B62)", () => {
  const { b, tune, checks, work } = three();
  const read = only(b);
  expect(askedApart(b.state.p, read)).toEqual([]);
  b.act(issue("Calibrate it", {}, { cites: [tune] }));
  expect(changesSince(b.state.p, readOf(b.state.p, read)).map((one) => one.stops)).toEqual([
    "pass",
  ]);
  expect(askedApart(b.state.p, read).map((one) => one.requests[0]?.id)).toEqual(checks);
  // Each row that asks about its work now is one the owner's pane may stay on.
  expect(checksOf(b.state.p).every((one) => shares(one, read))).toBe(true);
  b.act({ type: "close", id: work[0], request: checks[0] });
  expect(askedApart(b.state.p, read).map((one) => one.requests[0]?.id)).toEqual(checks.slice(1));
  // One that serves another requirement as well is asked with that.
  const loud = b.need("Loud");
  b.cite(work[1], [loud]);
  expect(
    askedApart(b.state.p, read).map((one) => one.requirements.map((v) => v.record.id)),
  ).toEqual([[loud], []]);
});

test("a whole that ended says what became of it, and where it is asked now (B62)", () => {
  const b = bench();
  const tune = b.need("Stay in tune");
  const trim = b.act(issue("Trim it", {}, { cites: [tune] }));
  const first = send(b, trim, []);
  const read = only(b);
  const again = send(b, trim, []);
  expect(again).not.toBe(first);
  expect(endedCheck(b.state.p, read)).toEqual({
    text: "Builder finished PS-1 again.",
    next: again,
  });
  b.act({ type: "close", id: trim, request: again });
  expect(endedCheck(b.state.p, only(b) ?? read).next).toBeUndefined();
});

test("a Fail waits for a box, or for a note where no criterion says what is wrong (B62)", () => {
  const { b, tune } = three();
  const one = only(b);
  expect([unsaid(one, { form: "fail" }), needsNote(one, { form: "fail" })]).toEqual(["box", false]);
  const ticked = { unmet: [`${tune}:2`] };
  expect([unsaid(one, ticked), needsNote(one, ticked)]).toEqual([undefined, false]);
  const other = bench();
  const [quiet, loud] = [
    other.need("Quiet when idle"),
    other.need("Loud", { criteria: texts("Yes") }),
  ];
  send(other, other.act(issue("Shield it", {}, { cites: [quiet, loud] })), []);
  const both = only(other);
  expect(unsaid(both, { form: "fail" })).toBe("box");
  expect(unsaid(both, { unmet: [`${loud}:1`] })).toBeUndefined();
  expect([unsaid(both, { unmet: [quiet] }), needsNote(both, { unmet: [quiet] })]).toEqual([
    "note",
    true,
  ]);
  expect(unsaid(both, { unmet: [quiet], wrong: "It hums" })).toBeUndefined();
  // A single requirement without criteria is named as well, or a Fail could land on what is left of two.
  const alone = { requests: [], requirements: [views(other, quiet)], closes: [] };
  expect(unsaid(alone, { form: "fail", wrong: "It hums" })).toBe("box");
  expect(wholeFail(other.state.p, alone, { form: "fail", wrong: "It hums" })).toBeUndefined();
  expect(unsaid(alone, { unmet: [quiet] })).toBe("note");
});

test("what has the focus is scrolled clear of the answer below it, and only then (B62)", () => {
  // The room above an answer 100 high in a window of 900, and 12 to spare on both sides.
  const room = { top: 12, bottom: 788 };
  expect(uncover({ top: 700, bottom: 764 }, room)).toBe(0);
  expect(uncover({ top: 724, bottom: 788 }, room)).toBe(0);
  // Partly behind it, wholly behind it, and by less than a pixel.
  expect(uncover({ top: 775, bottom: 839 }, room)).toBe(51);
  expect(uncover({ top: 850, bottom: 914 }, room)).toBe(126);
  expect(uncover({ top: 724.3, bottom: 788.3 }, room)).toBe(1);
  // One taller than the room shows its top, and one that starts above it stays where it is.
  expect(uncover({ top: 100, bottom: 1000 }, room)).toBe(88);
  expect(uncover({ top: 12, bottom: 1000 }, room)).toBe(0);
  expect(uncover({ top: -300, bottom: 900 }, room)).toBe(0);
  // The answer grew by 60 to where its top is now, 740. Only what it came over moves the page.
  expect(wasClear({ top: 720, bottom: 784 }, 740, 60)).toBe(true);
  expect(wasClear({ top: 736.6, bottom: 800.6 }, 740, 60)).toBe(true);
  // Below it already, or partly so, the owner had scrolled to read something above.
  expect(wasClear({ top: 760, bottom: 824 }, 740, 60)).toBe(false);
  expect(wasClear({ top: 1160, bottom: 1224 }, 740, 60)).toBe(false);
  // In a part that scrolls by itself a control can be out of sight above as well.
  expect(reveal({ top: 700, bottom: 734 }, { top: 740, bottom: 800 })).toBe(-40);
  expect(reveal({ top: 790, bottom: 824 }, { top: 740, bottom: 800 })).toBe(24);
  expect(reveal({ top: 750, bottom: 784 }, { top: 740, bottom: 800 })).toBe(0);
});

/* Now, the folder and the palette */

test("a proposed requirement, or a change to one, waits with triage (B62)", () => {
  const b = bench();
  const tune = b.need("Stay in tune");
  const drift = b.propose({ title: "No drift", criteria: texts("At 30 °C") });
  b.propose({ title: "Stay in tune all day" }, tune, asCoordinator);
  const rows = needsYou({ projects: [b.state.p], now: now.getTime() });
  const id = b.state.p.id;
  expect(rows.map((r) => [r.kind, r.id, r.key, r.title, r.who, r.line])).toEqual([
    [
      "triage",
      `triage:${id}:${tune}`,
      "PS-R1",
      "Stay in tune",
      "Coordinator",
      "A change to it: It came up",
    ],
    ["triage", `triage:${id}:${drift}`, "PS-R2", "No drift", "Builder", "It came up"],
  ]);
  expect(rows[1]).toMatchObject({ requirement: drift });
  expect(rows[1]?.itemId).toBeUndefined();
  b.settle(drift, "drop");
  b.settle(tune, "keep");
  expect(needsYou({ projects: [b.state.p], now: now.getTime() })).toEqual([]);
});

test("a verified requirement lands once, with the pieces that one answer closed (B62)", () => {
  const { b, tune, work, checks } = three();
  b.act({ type: "close", id: work[0], request: checks[0] });
  b.act(wholePass(b.state.p, only(b), {}));
  b.verify([b.need("Quiet when idle")]);
  const week = landed([b.state.p], now.getTime());
  expect(week.rows.map((r) => [r.key, r.title, r.by, r.pieces])).toEqual([
    ["PS-R1", "Stay in tune", "you", 2],
    ["PS-R2", "Quiet when idle", "you", 0],
    ["PS-1", "Trim the oscillator", "you", undefined],
  ]);
  expect([week.total, week.work, week.verified]).toEqual([3, 3, 2]);
  expect(week.rows[0]?.requirement?.record.id).toBe(tune);
  // Reopened since, it isn't verified any more, and the work it closed stands for itself.
  b.move(work[1], { stage: "Doing" });
  expect(landed([b.state.p], now.getTime()).rows.map((r) => r.key)).toEqual([
    "PS-R2",
    "PS-1",
    "PS-3",
  ]);
});

test("Projects counts verified requirements, and work where there are none (B62)", () => {
  const { b } = three();
  b.verify([b.need("Quiet when idle")]);
  b.set(b.need("Later"), "deferred");
  b.set(b.need("Never"), "dropped");
  b.propose({ title: "Maybe", criteria: texts("Yes") });
  const plain = bench();
  plain.act(issue("Label the box"));
  const line = (p: Project) =>
    projectLines([p], {
      now,
      rank: () => 0,
      completed: () => false,
      needs: [],
      moving: [],
    })[0];
  expect(line(b.state.p)?.requirements).toEqual({ verified: 1, total: 2 });
  expect(line(plain.state.p)).toMatchObject({ done: 0, total: 1 });
  expect(line(plain.state.p)?.requirements).toBeUndefined();
});

test("the folder lists requirements and how far each is (B62)", () => {
  const { b, checks, work } = three();
  b.verify([b.need("Quiet when idle", { ref: "H33" })]);
  b.set(b.need("Later"), "deferred");
  b.set(b.need("Never"), "dropped");
  b.propose({ title: "Maybe ## Not a heading", criteria: texts("Yes") });
  const pages = contextPages([b.state.p], { now });
  const page = [...pages].find(([path]) => path.endsWith("context.md"))?.[1] ?? "";
  const listed = page.split("## Requirements\n\n")[1]?.split("\n\n## ")[0];
  expect(listed).toBe(
    [
      "1 of 2 verified.",
      "",
      "- **PS-R1** Stay in tune · Delivered, 3 of 3 pieces done",
      "- **PS-R5** Maybe ## Not a heading · Proposed",
      "- **PS-R3** Later · Deferred",
      "- **H33** Quiet when idle · Verified",
      "",
    ]
      .join("\n")
      .trimEnd(),
  );
  const nowPage = pages.get("NOW.md") ?? "";
  expect(nowPage).toContain("· 1 of 2 requirements verified");
  expect(nowPage).toContain(
    "- Verify: **PS-R1** Stay in tune · Pocket Synth · from Builder and Third — 3 pieces: ",
  );
  expect(work).toHaveLength(checks.length);
  // A project without any reads as it did.
  const plain = contextPages([bench().state.p], { now });
  expect([...plain.values()].join("\n")).not.toMatch(/## Requirements|requirements verified/);
});

test("the palette finds a requirement by key, own ID or title (B62)", () => {
  const { b } = three();
  b.need("Quiet when idle", { ref: "H33" });
  const gone = b.need("Quiet when loud");
  b.set(gone, "dropped");
  const find = (query: string) =>
    requirementSearch([bench().state.p, b.state.p], query).map((h) => [h.key, h.title, h.text]);
  expect(find("ps-r1")).toEqual([["PS-R1", "Stay in tune", "Built"]]);
  expect(find("h33")).toEqual([["H33", "Quiet when idle", "Not started yet"]]);
  // Its Hub key still finds one that has an ID of its own.
  expect(find("PS-R2")[0]?.[0]).toBe("H33");
  expect(find("quiet idle")).toEqual([["H33", "Quiet when idle", "Not started yet"]]);
  // One the owner dropped is found by its key alone.
  expect(find("quiet")).toHaveLength(1);
  expect(find("ps-r3")).toEqual([["PS-R3", "Quiet when loud", "Dropped"]]);
  expect(find("ps-r")).toHaveLength(2);
  expect(find(" ")).toEqual([]);
  expect(requirementSearch([b.state.p], "ps-r", 1)).toHaveLength(1);
});
