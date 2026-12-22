import { afterEach, expect, test, vi } from "vitest";
import type { Project, WorkResult } from "../packages/contracts";
import type { WorkInput } from "../packages/contracts/work";
import {
  type AnswerInput,
  answerAbout,
  answerWords,
  type Draft,
  type Entry,
  Outbox,
  undoMs,
} from "../packages/core/answers";
import { ownerRows } from "../packages/core/attention";
import { type Check, checksOf } from "../packages/core/checks";
import { contextPages } from "../packages/core/context";
import { landed, needsYou, projectLines, summary } from "../packages/core/now";
import { requirements } from "../packages/core/requirements";
import { requirementSearch } from "../packages/core/shell";
import {
  aboutWhole,
  borrowed,
  failWords,
  goingBack,
  needsNote,
  uncover,
  unsaid,
  wholeFail,
  wholePass,
} from "../packages/core/wholeAnswer";
import {
  changesSince,
  checkNow,
  criteriaOf,
  doneBefore,
  endedCheck,
  onTheirOwn,
  partsOf,
  readOf,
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
  expect(row()?.part).toBe("Part of PS-R1, 1 of 3 pieces done");
  b.act({ type: "close", id: first, request });
  b.deliver(second);
  expect(partsOf(b.state.p, only(b)).map((part) => part.text)).toEqual([
    "Part of PS-R1, 2 of 3 pieces done",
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
  expect(doneBefore(b.state.p, only(b)).map((i) => i.id)).toEqual([work[0], work[1]]);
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

test("text that changed after the work was sent says so, and what was said is of the earlier text (B62)", () => {
  const { b, tune } = three();
  const p = () => b.state.p;
  expect(sentEarlier(p(), only(b), b.view(tune))).toBeUndefined();
  const had = readOf(only(b));
  b.change(tune, { criteria: [{ n: 1, text: "Within 1 cent at 15 °C" }, { n: 2 }, { n: 3 }] });
  expect(sentEarlier(p(), only(b), b.view(tune))).toEqual({
    text: "You changed this after PS-1, PS-2 and PS-3 were sent, so they may follow the earlier text.",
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
    text: "PS-1 was sent before this was written.",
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
    "Part of PS-R1, 11 of 11 pieces done. It doesn't fit in one check, so each piece has its own",
  ]);
  // A list with a row for each of them doesn't say why eleven times.
  const rows = ownerRows([c.state.p], now);
  expect(rows).toHaveLength(11);
  expect(new Set(rows.map((r) => r.part))).toEqual(
    new Set(["Part of PS-R1, 11 of 11 pieces done"]),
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
    "Sends PS-2 back to Third and files a bug. PS-1 and PS-3 are accepted.",
  );
  const none = { unmet: [`${tune}:2`], back: { [checks[1]]: false } };
  expect(failWords(p(), only(b), none)).toBe(
    "Files a bug as an issue of its own. PS-1, PS-2 and PS-3 are accepted.",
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
  expect(wholeFail(c.state.p, only(c), { form: "fail" })).toBeUndefined();
  const action = wholeFail(c.state.p, only(c), { form: "fail", wrong: "It hums" });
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
  const read = readOf(only(b));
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
  expect(changesSince(b.state.p, readOf(next))).toEqual([]);
  // Set aside, there is nothing to check whole, and each piece is still there on its own.
  b.set(tune, "deferred");
  expect(changesSince(b.state.p, read)).toMatchObject([
    { text: "You set PS-R1 aside.", stops: "any" },
  ]);
  expect(checkNow(b.state.p, read)).toMatchObject({
    requests: checks.map((id) => ({ id })),
    requirements: [],
  });
});

test("open work that turns up stops a Pass, not a Fail, and says whose doing it is (B62)", () => {
  const { b, tune, work, checks } = three();
  const read = readOf(only(b));
  const late = b.act(issue("Calibrate again", {}, { cites: [tune] }), asCoordinator);
  const said = () => changesSince(b.state.p, read).map((c) => [c.text, c.stops]);
  expect(said()).toEqual([["Coordinator linked PS-4 to PS-R1, and it isn't done yet.", "pass"]]);
  // Every piece is still in what the owner can fail, though Requests has them one by one.
  const next = checkNow(b.state.p, read);
  expect(next.requests.map((r) => r.id)).toEqual(checks);
  expect(refusal(() => b.act(wholePass(b.state.p, next, {}))).why).toContain("PS-4");
  // Delivered, it joins.
  const more = b.deliver(late, asCoordinator);
  expect(said()).toEqual([["Coordinator sent PS-4 for PS-R1 as well.", "pass"]]);
  expect(checkNow(b.state.p, read).requests.map((r) => r.id)).toEqual([...checks, more]);
  // Work the owner opened themselves.
  b.act({ type: "cite", id: late, remove: [tune] });
  b.act(issue("Mine", {}, { cites: [tune] }));
  expect(said()).toEqual([["PS-R1 also needs PS-5, which isn't done yet.", "pass"]]);
  expect(work).toHaveLength(3);
});

test("a piece that was settled, taken back or held says so (B62)", () => {
  const { b, work, checks } = three();
  const read = readOf(only(b));
  const said = () => changesSince(b.state.p, read).map((c) => [c.text, c.stops]);
  b.act({ type: "hold", id: work[0], reason: "Parts are late" });
  expect(said()).toEqual([["PS-1 is on hold.", "any"]]);
  expect(checkNow(b.state.p, read).requests.map((r) => r.id)).toEqual(checks.slice(1));
  b.act({ type: "unhold", id: work[0] });
  b.act({ type: "close", id: work[0], request: checks[0] }, asCoordinator);
  expect(said()).toEqual([["Coordinator closed PS-1 before you checked it.", "any"]]);
  expect(checkNow(b.state.p, read).requests.map((r) => r.id)).toEqual(checks.slice(1));
  const again = b.deliver(work[1], third);
  expect(said()[1]).toEqual(["Third sent PS-2 for review again.", "any"]);
  expect(checkNow(b.state.p, read).requests.map((r) => r.id)).toEqual([checks[2], again]);
  // Answered whole somewhere else.
  const now = checkNow(b.state.p, read);
  b.act(wholePass(b.state.p, now, {}));
  expect(changesSince(b.state.p, readOf(now)).map((c) => c.text)).toEqual([
    "You already checked PS-R1.",
  ]);
  expect(checkNow(b.state.p, read).requests).toEqual([]);
});

test("another requirement that is ready too doesn't stop the answer (B62)", () => {
  const { b, work } = three();
  const read = readOf(only(b));
  b.cite(work[0], [b.need("Quiet when idle")]);
  expect(changesSince(b.state.p, read)).toEqual([{ text: "PS-R2 is ready to check as well." }]);
  expect(checkNow(b.state.p, read).requirements).toHaveLength(2);
});

test("a check of finished work with no request is answered the same way (B62)", () => {
  const b = bench();
  const tune = b.need("Stay in tune", { criteria: texts("At 15 °C") });
  const done = b.act(issue("Trim", { worker: builder }, { cites: [tune] }));
  b.move(done, { stage: "Done" });
  const check: Check = { requests: [], requirements: [b.view(tune)], closes: [] };
  const read = readOf(check);
  expect(changesSince(b.state.p, read)).toEqual([]);
  expect(failWords(b.state.p, check, { unmet: [`${tune}:1`] })).toBe(
    "Files a bug as an issue of its own.",
  );
  expect(wholeFail(b.state.p, check, { unmet: [`${tune}:1`] })).not.toHaveProperty("back");
  b.act(wholePass(b.state.p, check, {}));
  expect(b.status(tune)).toBe("verified");
  expect(changesSince(b.state.p, read)).toMatchObject([
    { text: "You already checked PS-R1.", stops: "any" },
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
  expect(d.words()).toEqual(["PS-R1 passed. Saving in 5 seconds."]);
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
  expect(d.words()).toEqual(["PS-R1 is verified. PS-1, PS-2 and PS-3 are closed."]);
  for (const id of checks) expect(d.outbox.savedHere(id)).toBe(true);
  // It may be asked again some day, so the requirement itself is not said to be answered.
  expect(d.outbox.savedHere(tune)).toBe(false);
});

test("a lost reply, a stale copy and a closing window save a whole check once (B62)", async () => {
  vi.useFakeTimers();
  const { b, tune, checks } = three();
  const check = only(b);
  const d = desk(b);
  d.next.push("lost");
  const draft = { unmet: [`${tune}:2`], wrong: "Drifts" };
  d.give(check, wholeFail(b.state.p, check, draft));
  expect(d.words()).toEqual(["PS-R1 failed. Saving in 5 seconds."]);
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
    ["PS-R1 is verified. PS-1, PS-2 and PS-3 are closed."],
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
  expect(answerAbout(entry as Entry, d.window.seen)).toEqual({ key: "PS-R1", said: "Pass" });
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

test("I've checked it goes by the same queue, though there is no request (B62)", async () => {
  vi.useFakeTimers();
  const b = bench();
  const tune = b.need("Stay in tune", { criteria: texts("At 15 °C") });
  const check = (): Check => ({ requests: [], requirements: [b.view(tune)], closes: [] });
  const d = desk(b);
  d.give(check(), wholeFail(b.state.p, check(), { unmet: [`${tune}:1`] }));
  expect(d.outbox.of(tune)?.state).toBe("waiting");
  await vi.advanceTimersByTimeAsync(undoMs);
  expect(d.words()).toEqual(["PS-R1 isn't met. PS-1 is filed for it."]);
  b.act({ type: "dismiss", id: [...workspace(b.state.p).items.keys()][0] as string });
  d.window.seen = b.state.p;
  d.next.push("dropped");
  d.give(check(), wholePass(b.state.p, check(), {}));
  await vi.advanceTimersByTimeAsync(undoMs);
  // It never arrived, and the check before this one is no sign that it did.
  expect(d.words()).toEqual(["Couldn't confirm your answer was saved."]);
  d.outbox.retry(tune);
  await vi.advanceTimersByTimeAsync(1);
  expect(d.words()).toEqual(["PS-R1 is verified."]);
  expect(b.status(tune)).toBe("verified");
});

test("what was typed for a piece is there when it joins a whole, and the other way (B62)", () => {
  const { b, tune, work, checks } = three();
  const drafted = new Map<string, Draft>([[checks[1], { form: "fail", wrong: "Drifts" }]]);
  expect(borrowed(b.state.p, only(b), (id) => drafted.get(id))).toEqual({ wrong: "Drifts" });
  // Its own comes first.
  drafted.set(tune, { unmet: [`${tune}:2`] });
  expect(borrowed(b.state.p, only(b), (id) => drafted.get(id))).toBeUndefined();
  // Open work splits it up, and each piece can still be answered with what was written.
  drafted.clear();
  drafted.set(tune, { unmet: [`${tune}:2`], wrong: "Drifts", followUps: "Log it" });
  b.act(issue("Calibrate", {}, { cites: [tune] }), asCoordinator);
  expect(checksOf(b.state.p)).toHaveLength(3);
  expect(borrowed(b.state.p, only(b), (id) => drafted.get(id))).toEqual({
    wrong: "Drifts",
    followUps: "Log it",
  });
  expect(work).toHaveLength(3);
});

test("a whole that can't be answered any more leaves each piece its own check (B62)", () => {
  const { b, tune, checks, work } = three();
  const read = only(b);
  expect(onTheirOwn(b.state.p, read)).toEqual([]);
  b.act(issue("Calibrate it", {}, { cites: [tune] }));
  expect(changesSince(b.state.p, readOf(read)).map((one) => one.stops)).toEqual(["pass"]);
  expect(onTheirOwn(b.state.p, read).map((r) => r.id)).toEqual(checks);
  // Each row that asks about its work now is one the owner's pane may stay on.
  expect(checksOf(b.state.p).every((one) => shares(one, read))).toBe(true);
  b.act({ type: "close", id: work[0], request: checks[0] });
  expect(onTheirOwn(b.state.p, read).map((r) => r.id)).toEqual(checks.slice(1));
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
    text: "Builder sent PS-1 for review again.",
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
  // A single requirement without criteria has no box, only the note.
  const alone = { requests: [], requirements: [views(other, quiet)], closes: [] };
  expect(unsaid(alone, { form: "fail" })).toBe("note");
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
  const say = { needs: 0, working: 0, lapsed: 0 };
  expect(summary({ ...say, landed: 3, verified: 2 })).toBe(
    "Nothing needs you, no agents are working, 2 requirements were verified and 3 pieces of work landed this week.",
  );
  expect(summary({ ...say, landed: 0, verified: 1 })).toBe(
    "Nothing needs you, no agents are working and 1 requirement was verified this week.",
  );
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
  expect(find("ps-r1")).toEqual([["PS-R1", "Stay in tune", "Delivered"]]);
  expect(find("h33")).toEqual([["H33", "Quiet when idle", "Accepted"]]);
  // Its Hub key still finds one that has an ID of its own.
  expect(find("PS-R2")[0]?.[0]).toBe("H33");
  expect(find("quiet idle")).toEqual([["H33", "Quiet when idle", "Accepted"]]);
  // One the owner dropped is found by its key alone.
  expect(find("quiet")).toHaveLength(1);
  expect(find("ps-r3")).toEqual([["PS-R3", "Quiet when loud", "Dropped"]]);
  expect(find("ps-r")).toHaveLength(2);
  expect(find(" ")).toEqual([]);
  expect(requirementSearch([b.state.p], "ps-r", 1)).toHaveLength(1);
});
