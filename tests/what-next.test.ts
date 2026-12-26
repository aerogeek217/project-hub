import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import type { DroppedNote } from "../packages/contracts/context";
import type { DiscussionsWaiting } from "../packages/contracts/discussions";
import type { PendingRequest } from "../packages/contracts/inbox";
import { defaults } from "../packages/contracts/preferences";
import type { ReviewLevel, WorkInput } from "../packages/contracts/work";
import { answerAction, dismissAction, goAction, noAction } from "../packages/core/answers";
import { backlogOf } from "../packages/core/backlog";
import { checksOf, foundBugs } from "../packages/core/checks";
import { noteWork } from "../packages/core/context";
import { queueFor } from "../packages/core/control";
import { leftWaiting } from "../packages/core/coordinatorPage";
import type { SessionRow } from "../packages/core/harness";
import { type InboxInput, inboxRows, type Opens } from "../packages/core/inboxPage";
import { issueBoard } from "../packages/core/issuesBoard";
import { issueList, noFilters } from "../packages/core/issuesPage";
import { itemKeys } from "../packages/core/keys";
import { rankBy } from "../packages/core/next";
import { doneDays, pictureOf } from "../packages/core/picture";
import { planPane, planSaved } from "../packages/core/planPage";
import { planAsk, planChoice } from "../packages/core/plans";
import { openPulls } from "../packages/core/pulls";
import { requests } from "../packages/core/requests";
import { requirements } from "../packages/core/requirements";
import { trailOf } from "../packages/core/trail";
import { ownerTriage, type TriageCall } from "../packages/core/triage";
import { callWords, triageRows } from "../packages/core/triagePage";
import { alsoReported, outcomeOf, reportsOf } from "../packages/core/triageTools";
import {
  allowNext,
  backNext,
  checkNext,
  decideNext,
  entryNext,
  handoffNext,
  noteNext,
  otherAnswer,
  proposalNext,
  replyNext,
  requestIs,
  reviewerNext,
  revisitNext,
  sessionNext,
  spotNext,
  waitsOn,
  whatItIs,
  wholeNext,
} from "../packages/core/whatNext";
import { closesWith, wholePass } from "../packages/core/wholeAnswer";
import { WorkError, workspace } from "../packages/core/work";
import { thereWhen } from "./fixtures/requirements";
import { TriageDesk } from "./fixtures/triage-desk";

/*
 * What the owner approves and what comes of it (B139, W26). Each sentence is held against the rules
 * every write follows: the answer is given, and what became of the work has to be what was said.
 * Synthetic projects in memory only.
 */
const at = new Date(2026, 11, 22, 12);
const ms = (minutes: number) => at.getTime() + minutes * 60_000;
const agent = (name: string) => ({ kind: "Agent" as const, name });
const alex = { kind: "Human" as const, name: "Alex" };
type Desk = TriageDesk | TriageDesk["other"];
const itemOf = ({ p }: Desk, id: string) => {
  const item = workspace(p).items.get(id);
  if (!item) throw Error("No such work");
  return item;
};
const stage = (d: Desk, id: string) => itemOf(d, id).stage;
const asked = ({ p }: Desk, id: string) => {
  const r = requests(p).get(id);
  if (!r) throw Error("No such request");
  return r;
};
/** What the lines go by at a moment, in minutes from noon. */
const now = (d: TriageDesk, minutes = 0) => ({
  standard: { review: d.judged.standard, now: ms(minutes) },
  there: thereWhen(d.connected),
});
const read = (d: TriageDesk, more: Partial<InboxInput> = {}) => {
  const projects = d.projects();
  const { standard } = d.judged;
  return inboxRows({
    projects,
    now: ms(0),
    standard,
    triage: triageRows(projects, now(d)),
    left: leftWaiting(projects, { standard, coordinator: d.connected, now: ms(0) }),
    ...more,
  });
};
/** The line for each row that waits, by its title. */
const lines = (d: TriageDesk, more?: Partial<InboxInput>) =>
  Object.fromEntries(read(d, more).map((r) => [r.title, whatItIs(r.opens, now(d)).text]));
/** Pictures an agent sends with some work, named for it as Hub asks. */
const pictures = ({ p }: Desk, id: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({
    folder: "SY",
    name: `${itemKeys(p).get(id)}-scope-${i + 1}.png`,
    digest: `${i + 1}`.padStart(64, "0"),
  }));

const approval: PendingRequest = {
  id: crypto.randomUUID(),
  agent: "Scout",
  action: "Bash",
  message: "Run the tests",
  detail: "",
  projectId: null,
  project: null,
  created: ms(-3),
  expires: ms(7),
  confirming: false,
};
const session = (more: object = {}) =>
  ({
    session: {
      id: "asking",
      source: "lookout",
      name: "asking",
      cwd: null,
      status: "needs-you",
      startedAt: ms(-8),
      statusSince: ms(-8),
      stale: false,
      ...more,
    },
    presence: { text: "Needs you", needsYou: true },
    harness: "Claude Code",
    quietMs: null,
  }) as SessionRow;
const talk = (projectId: string, event: string, subject: string): DiscussionsWaiting[number] => ({
  projectId,
  event,
  discussion: crypto.randomUUID(),
  message: crypto.randomUUID(),
  subject,
  line: "Steel or oak?",
  who: "Planner",
  since: new Date(ms(-10)).toISOString(),
});

test("every kind says in one line what it is and who it is from (B139)", () => {
  const d = new TriageDesk(at);
  const { other } = d;
  d.delegate();
  d.closed("Label the jack", -100);
  d.connect();
  d.send(d.piece("Sleep when idle", [d.need("Quiet when idle")]), "Builder", -90);
  const mine = { lane: "Later", reviewer: alex };
  const trim = d.issue("Trim the oscillator", mine);
  d.send(trim, "Builder", -80, {}, { images: pictures(d, trim, 2) });
  d.send(d.issue("Warm up in the box", { lane: "Later" }), "Builder", -70);
  d.ask(d.issue("Find the hiss", { lane: "Later" }), "Metal or plastic?", -55);
  d.idea("Second voice");
  const later = (title: string, more: object = {}) =>
    other.issue(title, { lane: "Later", ...more });
  other.act(
    {
      type: "ask",
      id: later("Swap the tuner"),
      kind: "decide",
      decide: planAsk("Use the smaller one", "Solder it in"),
    } as WorkInput,
    -50,
    "Builder",
  );
  later("Check the dial", { stage: "Review" });
  const glass = later("Order the glass", { stage: "Doing" });
  other.claim(glass, -48);
  other.act({ type: "handoff", id: glass, worker: alex, note: "Needs a card" }, -47, "Builder");
  d.bug("Loud hum", "", { in: other });
  d.mine("Dead key", "", { in: other });
  other.propose({ title: "Play in the rain" }, "It gets wet");
  const dry = other.need("Stay dry");
  other.propose({ title: "Stay dry outside" }, "It rains", dry);
  other.p = { ...other.p, status: "Paused", revisitDate: "2026-12-20" } as Project;
  const drop: DroppedNote = {
    id: "a".repeat(32),
    projectId: d.p.id,
    project: "Synth",
    file: "solder.md",
    text: "The joint is cold",
    size: 17,
    receivedAt: ms(-20),
  };
  const got = lines(d, {
    pending: [approval],
    sessions: [session()],
    drops: [drop],
    discussions: [
      talk(d.p.id, "question@4", "Which case fits?"),
      talk(d.p.id, "reply@5", "About the case"),
    ],
  });
  expect(got).toEqual({
    "Run the tests": "Scout wants to do something that needs your permission.",
    asking: "A session in Claude Code is waiting for you.",
    "Metal or plastic?": "A question from Builder.",
    "Which case fits?": "A question from Planner in Messages.",
    "About the case": "A message from Planner.",
    "Plan: Swap the tuner": "A plan from Builder to approve. Nothing is built yet.",
    "Quiet when idle": "A finished requirement to review, with 1 issue from Builder.",
    "Trim the oscillator": "Finished work from Builder to review, with 2 pictures.",
    "Check the dial": "Finished work to review.",
    "New requirement: Play in the rain":
      "The wording of a new requirement, from Builder. Nobody works on it yet.",
    "Change to a requirement: Stay dry": "A change to a requirement, from Builder.",
    "Dead key": "A new bug you reported, not planned yet.",
    "Order the glass": "Work Builder handed to Alex.",
    "Note: solder.md": "A note someone left for you. Hub doesn't know who wrote it.",
    "Look at Radio again": "A reminder you set for December 20.",
    "Warm up in the box": "Finished work from Builder. You can look, but you don't have to.",
    "Label the jack": "Already closed by Coordinator. You can look, but you don't have to.",
    "Loud hum": "A new bug from Builder, not planned yet.",
    "Idea: Second voice": "An idea from Builder, not planned yet.",
  });
});

/**
 * A minute no other write has. Some tests go back to try another answer, and what is worked out of
 * a project is kept by its revision and the time of its last write.
 */
let clock = 1;
const tick = () => (clock += 0.01);
/** Whether an agent can start on some work as things stand. */
function starts(d: Desk, id: string, name = "Builder") {
  const { p } = d;
  try {
    d.act({ type: "claim", id, worker: agent(name) }, tick(), name);
    return true;
  } catch (e) {
    if (e instanceof WorkError) return false;
    throw e;
  } finally {
    d.p = p;
  }
}
/**
 * Where the owner finds some work, by what each page shows of its own accord: the views of Issues,
 * and its number typed into the search there.
 */
function found({ p }: Desk, id: string, now = at) {
  const { stages, priorities, statuses, lanes } = defaults();
  const projects = [p];
  const words = itemKeys(p).get(id) ?? "";
  const input = {
    ...{ projects, choice: new Set<string>(), steps: false, stages, priorities },
    ...{ today: "2026-12-22", now: now.getTime(), doing: new Map() },
  };
  const has = (rows: readonly { item?: { id: string } }[]) =>
    rows.some(({ item }) => item?.id === id);
  const list = (more: object) =>
    issueList({ ...input, filters: { ...noFilters, ...more } }, { by: "key", down: false });
  const typed = list({ words });
  const picture = pictureOf({ projects, needs: [], triage: [], moves: [], lanes });
  const { columns } = issueBoard({ ...input, filters: noFilters });
  return {
    list: has(list({}).rows),
    number: typed.asked?.text ?? has(typed.rows),
    board: columns.find(({ cards }) => has(cards))?.name,
    backlog: backlogOf({ ...input, statuses, most: () => 100 }).groups.some((g) => has(g.rows)),
    ideas: has(picture.ideas),
  };
}
/** Does the owner's answer. */
const does = (d: Desk, action: unknown) => d.act(action as WorkInput, tick());
const mustCheck = (d: Desk, id: string) =>
  checksOf(d.p).some((check) => check.requests.some((r) => r.on === id));

test("approving a plan lets its agent start, and sending it back doesn't (B139)", () => {
  const d = new TriageDesk(at);
  d.handsOn();
  const first = d.issue("Draw the board");
  const trim = d.issue("Trim the oscillator", { dependencies: [first] });
  const said = (id: string, choice: number) => {
    const { p } = d;
    const plan = d.plan(id, "Use the smaller one", "Solder it in", tick());
    const r = asked(d, plan);
    const pane = planPane(d.p, r, now(d).standard);
    const before = starts(d, id);
    does(d, choice === planChoice.go ? goAction(r) : noAction(r, "Too small"));
    const got = [
      choice === planChoice.go ? pane?.next : pane?.afterNo,
      before,
      starts(d, id),
      planSaved(d.p, r, choice),
    ];
    d.p = p;
    return got;
  };
  expect(said(first, planChoice.go)).toEqual([
    "If you approve, Builder can start on SY-1. You review the result before it's done.",
    false,
    true,
    "Builder can start on SY-1.",
  ]);
  // What it waits for first still has to be done, so approving alone starts nothing.
  expect(said(trim, planChoice.go)).toEqual([
    "If you approve, Builder can start on SY-2 once SY-1 is done. You review the result before it's done.",
    false,
    false,
    "Builder can start on SY-2 once SY-1 is done.",
  ]);
  expect(said(first, planChoice.no)).toEqual([
    "No agent starts on SY-1 until you've approved a new plan.",
    false,
    false,
    "Builder gets your note.",
  ]);
  // The result really does come to them.
  const r = asked(d, d.plan(first, "Use the smaller one", "Solder it in", tick()));
  does(d, goAction(r));
  d.send(first, "Builder", 7);
  expect([stage(d, first), mustCheck(d, first)]).toEqual(["Review", true]);
  // Where they check less now an agent needn't wait for them, and nothing says that it does.
  d.act({ type: "level", level: "checkpoints" }, 8);
  const jack = d.issue("Wire the jack");
  d.handsOn(9);
  const late = asked(d, d.plan(jack, "Use a socket", "It fits", 10));
  d.act({ type: "level", level: "checkpoints" }, 11);
  expect([planPane(d.p, late, now(d, 11).standard)?.next, starts(d, jack)]).toEqual([
    "You review less here now, so an agent may start without your answer.",
    true,
  ]);
});

test("a plan says that nothing is built only while that is so (B139)", () => {
  const d = new TriageDesk(at);
  const line = (id: string) => {
    const row = read(d).find(({ opens }) => opens.pane === "plan" && opens.row.item?.id === id);
    return row && whatItIs(row.opens, now(d)).text;
  };
  const fresh = d.issue("Draw the board");
  // Someone began on it, or on a part of it, while the owner checked less.
  const begun = d.issue("Trim the oscillator");
  const whole = d.issue("Sound", { kind: "Epic" });
  const part = d.issue("Wire the jack", { parent: whole });
  for (const id of [begun, part]) {
    d.claim(id, -200);
    d.act({ type: "handoff", id, worker: agent("Builder"), note: "Later" }, -199, "Builder");
    d.change(id, { stage: "To do", worker: null }, -198);
  }
  d.handsOn(-100);
  for (const id of [fresh, begun]) d.plan(id, "Do it", "It helps");
  expect(line(fresh)).toBe("A plan from Builder to approve. Nothing is built yet.");
  expect(line(begun)).toBe("A plan from Builder to approve.");
});

test("approving finished work closes it with the bugs that are ticked, and nothing else (B139)", () => {
  const d = new TriageDesk(at);
  const trim = d.issue("Trim the oscillator");
  const first = d.send(trim, "Builder", -90);
  const one = crypto.randomUUID();
  const back = { type: "return", id: trim, request: first, note: "It hums" };
  const { p } = d;
  expect(backNext(p, itemOf(d, trim), true).text).toBe(
    "SY-1 goes back to Builder, and Hub adds a bug for it.",
  );
  does(d, { ...back, bug: { id: one, title: "It hums" } });
  expect(itemOf(d, trim)).toMatchObject({ stage: "Doing", worker: agent("Builder") });
  expect(itemOf(d, one)).toMatchObject({ title: "It hums", stage: "To do" });
  const again = asked(d, d.send(trim, "Builder", 7));
  const { open } = foundBugs(d.p, again);
  expect(open.map((bug) => bug.id)).toEqual([one]);
  const next = [checkNext(d.p, trim, open).text, checkNext(d.p, trim).text];
  expect(next).toEqual([
    "If you approve, SY-1 is done, and so is the bug SY-2.",
    "If you approve, SY-1 is done.",
  ]);
  const sent = d.p;
  does(d, { type: "close", id: trim, request: again.id, closes: [one] });
  expect([stage(d, trim), stage(d, one)]).toEqual(["Done", "Done"]);
  d.p = sent;
  does(d, { type: "close", id: trim, request: again.id });
  expect([stage(d, trim), stage(d, one)]).toEqual(["Done", "To do"]);
  // Two are named, and many are counted.
  const bug = itemOf(d, one);
  expect(checkNext(d.p, trim, [bug, itemOf(d, trim)]).text).toBe(
    "If you approve, SY-1 is done, and so are the bugs SY-2 and SY-1.",
  );
  expect(checkNext(d.p, trim, Array(4).fill(bug)).text).toBe(
    "If you approve, SY-1 is done, and so are 4 bugs.",
  );
});

test("work that is done stays on the board for a week, and in the list after that (B139)", () => {
  const d = new TriageDesk(at);
  const trim = d.issue("Trim the oscillator");
  const request = d.send(trim, "Builder", -90);
  expect(checkNext(d.p, trim).text).toBe("If you approve, SY-1 is done.");
  does(d, { type: "close", id: trim, request });
  const done = { list: false, backlog: false, ideas: false };
  const number = "SY-1 is done, so the filters leave it out.";
  expect(found(d, trim)).toEqual({ ...done, number, board: "Done" });
  const later = new Date(ms((doneDays + 1) * 24 * 60));
  expect(found(d, trim, later)).toEqual({ ...done, number, board: undefined });
});

test("approving says that a pull request stays open only while Hub knows of an open one (B139)", () => {
  const d = new TriageDesk(at);
  const tune = d.need("Stay in tune");
  const trim = d.piece("Trim the oscillator", [tune]);
  d.piece("Warm up in the box", [tune]);
  const pull = (number: number, state?: "open" | "draft" | "merged" | "closed") => ({
    ...{ number, url: `https://github.com/demo/synth/pull/${number}`, linked: {} },
    ...(state ? { pull: { number, state } } : { missing: true }),
  });
  const rows = [pull(9, "open"), pull(8, "draft"), pull(7, "merged"), pull(6, "closed"), pull(5)];
  expect(openPulls(rows as Parameters<typeof openPulls>[0])).toEqual([9, 8]);
  const says = (n: number) => checkNext(d.p, trim, [], n).text;
  expect([0, 1, 2].map(says)).toEqual([
    "If you approve, SY-1 is done.",
    "If you approve, SY-1 is done. Its pull request stays open until someone merges it.",
    "If you approve, SY-1 is done. Its 2 pull requests stay open until someone merges them.",
  ]);

  const whole = new TriageDesk(at);
  whole.three();
  const [check] = checksOf(whole.p);
  if (!check) throw Error("No check");
  expect(wholeNext(whole.p, check, [], 1).text).toBe(
    "If you approve, SY-R1 is met and these 3 issues are done. Their pull request stays open until someone merges it.",
  );
  const single = new TriageDesk(at);
  single.one();
  const [alone] = checksOf(single.p);
  if (!alone) throw Error("No check");
  expect(wholeNext(single.p, alone, [], 2).text).toBe(
    "If you approve, SY-R1 is met and SY-2 is done. Its 2 pull requests stay open until someone merges them.",
  );
});

test("work that serves a requirement that isn't finished yet meets nothing by itself (B139)", () => {
  const d = new TriageDesk(at);
  const tune = d.need("Stay in tune");
  const [trim, warm] = ["Trim the oscillator", "Warm up in the box"].map((t) => d.piece(t, [tune]));
  const request = asked(d, d.send(trim ?? "", "Builder", -50));
  expect(checkNext(d.p, trim ?? "").text).toBe("If you approve, SY-1 is done.");
  does(d, { type: "close", id: trim, request: request.id });
  const { status } = requirements(d.p).get(tune) ?? {};
  expect([stage(d, trim ?? ""), stage(d, warm ?? ""), status]).toEqual([
    "Done",
    "To do",
    expect.not.stringMatching(/^verified$/),
  ]);
});

test("approving a whole requirement does all that is said of it (B139)", () => {
  const d = new TriageDesk(at);
  const { tune, trim, warm, log } = d.three();
  const [check] = checksOf(d.p);
  if (!check) throw Error("No check");
  const { opens } = read(d).find((r) => r.opens.pane === "verify") ?? {};
  expect(opens && whatItIs(opens, now(d)).text).toBe(
    "A finished requirement to review, with 3 issues from Builder and Third.",
  );
  expect(wholeNext(d.p, check, closesWith(d.p, check, {})).text).toBe(
    "If you approve, SY-R1 is met and these 3 issues are done.",
  );
  does(d, wholePass(d.p, check, {}));
  expect([trim, warm, log].map((id) => stage(d, id))).toEqual(["Done", "Done", "Done"]);
  expect(requirements(d.p).get(tune)?.status).toBe("verified");
});

test("a requirement that still has open work isn't said to be met (B139)", () => {
  const d = new TriageDesk(at);
  const { day, sleep } = d.one();
  const [check] = checksOf(d.p);
  if (!check) throw Error("No check");
  // A bug it waits for closes with it, and one the owner unticks doesn't.
  const text = wholeNext(d.p, check, []).text;
  expect(text).toBe("If you approve, SY-R1 is met and SY-2 is done.");
  // Something new is planned for it while they look.
  const more = d.piece("Fit a switch", [day]);
  expect(wholeNext(d.p, check, []).text).toBe(
    "If you approve, SY-2 is done. SY-R1 isn't met yet, because SY-3 isn't done.",
  );
  does(d, { type: "close", id: sleep, request: check.requests[0]?.id });
  expect([stage(d, sleep), stage(d, more)]).toEqual(["Done", "To do"]);
  expect(requirements(d.p).get(day)?.status).not.toBe("verified");
});

test("work an agent closed stays closed unless it is sent back (B139)", () => {
  const d = new TriageDesk(at);
  d.delegate();
  const { id, spot } = d.closed("Label the jack", -20);
  expect(spotNext(d.p, id).text).toBe(
    "SY-1 stays closed, whether you say it looks good or do nothing.",
  );
  const { p } = d;
  expect(stage(d, id)).toBe("Done");
  does(d, { type: "close", id, request: spot });
  expect(stage(d, id)).toBe("Done");
  d.p = p;
  const title = "It fell off";
  does(d, {
    type: "return",
    id,
    request: spot,
    note: title,
    bug: { id: crypto.randomUUID(), title },
  });
  expect(stage(d, id)).not.toBe("Done");
  const bug = itemOf(d, id);
  expect(spotNext(d.p, id, [bug]).text).toBe(
    "SY-1 stays closed, whether you say it looks good or do nothing. If it looks good, the bug SY-1 is done too.",
  );
});

test("approving in a coordinator's place leaves the requirement to the owner (B139)", () => {
  const d = new TriageDesk(at);
  d.delegate();
  d.connect();
  const need = d.need("Stay in tune");
  const [trim = "", warm = ""] = ["Trim the oscillator", "Warm up in the box"].map((title) =>
    d.piece(title, [need]),
  );
  d.send(trim, "Builder", -50);
  const r = [...requests(d.p).values()].find((one) => one.on === trim);
  expect(r?.kind).toBe("review");
  expect(backNext(d.p, itemOf(d, trim), false).text).toBe("SY-1 goes back to Builder.");
  const { p } = d;
  does(d, { type: "return", id: trim, request: r?.id, note: "Too loud" });
  // It goes back without a bug.
  expect(itemOf(d, trim)).toMatchObject({ stage: "Doing", worker: agent("Builder") });
  expect(workspace(d.p).items.size).toBe(2);
  d.p = p;
  d.change(warm, { stage: "Done" }, tick());
  expect(checkNext(d.p, trim).text).toBe(
    "If you approve, SY-1 is done. SY-R1 still needs your review after that.",
  );
  does(d, { type: "close", id: trim, request: r?.id });
  expect(stage(d, trim)).toBe("Done");
  expect(requirements(d.p).get(need)).toMatchObject({ status: "delivered", unchecked: true });
});

test("the agent that asked gets the answer, and also hears of a dismissal (B139)", () => {
  const d = new TriageDesk(at);
  const jack = d.issue("Wire the jack");
  d.claim(jack, -50);
  const r = asked(d, d.ask(jack, "Mono or stereo?", -40, true));
  expect(decideNext(r).text).toBe(
    "Builder gets your answer, and Hub keeps it in Docs. If you dismiss the question, the agent hears that instead.",
  );
  const gets = () => {
    const [row] = queueFor([d.p], "Builder", "builder/builder", undefined, ms(10));
    return row?.answered?.map(({ outcome, choice, note }) => ({ outcome, choice, note }));
  };
  const { p } = d;
  const document = { id: crypto.randomUUID() };
  does(d, answerAction(r, { choice: 1, why: "It's cheaper" }, document.id));
  expect(gets()).toEqual([{ outcome: "answered", choice: "No", note: "It's cheaper" }]);
  const written = d.p.history.flatMap(({ work: w }) => (w?.type === "document" ? w.document : []));
  expect(written).toMatchObject([{ id: document.id, kind: "Decision" }]);
  d.p = p;
  does(d, dismissAction(r));
  expect(gets()).toEqual([{ outcome: "dismissed" }]);
});

test("accepting a requirement or a change to one does what is said, and makes no issue (B139)", () => {
  const d = new TriageDesk(at);
  const view = (id: string) => {
    const found = requirements(d.p).get(id);
    if (!found) throw Error("No such requirement");
    return found;
  };
  const settle = (id: string, more: object = {}) => {
    const { record, proposal } = view(id);
    const read = { read: record.revision, proposal: proposal?.revision };
    does(d, { type: "settle", id, outcome: "accept", ...read, ...more });
  };
  const rain = d.propose({ title: "Play in the rain" }, "It gets wet");
  expect(proposalNext(d.p, view(rain)).text).toBe(
    "If you approve it, SY-R1 counts as agreed. Nobody starts before there's an issue for it.",
  );
  settle(rain);
  expect([view(rain).record.state, workspace(d.p).items.size]).toEqual(["accepted", 0]);
  // One that some work names already says so, and then nobody can be said to wait.
  const dry = d.propose({ title: "Stay dry" }, "It gets wet");
  const seal = d.issue("Seal the case");
  d.link(seal, dry, "Builder", -30);
  expect(proposalNext(d.p, view(dry)).text).toBe(
    "If you approve it, SY-R2 counts as agreed. SY-1 is for it already.",
  );
  d.link(d.issue("Seal the jack"), dry, "Builder", -29);
  expect(proposalNext(d.p, view(dry)).text).toMatch(/2 issues are for it already\.$/);
  // A change is made as it is shown, and one they checked before has to be checked again.
  const tune = d.need("Stay in tune");
  const trim = d.piece("Trim it", [tune]);
  const text = () => proposalNext(d.p, view(tune)).text;
  d.propose({ title: "Stay in tune for an hour" }, "It drifts", tune, -20);
  expect(text()).toBe("If you approve it, SY-R3 changes as shown.");
  settle(tune);
  expect(view(tune).record.title).toBe("Stay in tune for an hour");
  d.send(trim, "Builder", 7);
  const [check] = checksOf(d.p);
  if (!check) throw Error("No check");
  does(d, wholePass(d.p, check, {}));
  expect(view(tune).status).toBe("verified");
  d.propose({ title: "Stay in tune for a day" }, "They play longer", tune, 8);
  expect(text()).toBe(
    "If you approve it, SY-R3 changes as shown. You have to review it again then.",
  );
  expect(proposalNext(d.p, view(tune), { same: true }).text).toBe(
    "If you approve it, SY-R3 changes as shown.",
  );
  const { p } = d;
  settle(tune);
  expect(view(tune).status).not.toBe("verified");
  d.p = p;
  settle(tune, { same: true });
  expect(view(tune).status).toBe("verified");
  expect(proposalNext(p, view(tune), { nothing: true }).text).toBe(
    "If you keep the old text, nothing about SY-R3 changes.",
  );
});

const rank = rankBy([{ id: "High" }, { id: "Normal" }, { id: "Low" }]);
/** What an answer to a new bug says it does, and what it did, at a level of checking. */
function answers(level: ReviewLevel) {
  const d = new TriageDesk(at);
  d.act({ type: "level", level }, -290);
  const later = { lane: "Later" };
  const sound = d.issue("Sound", { kind: "Epic", lane: "Next" });
  const other = d.issue("Find the hiss", later);
  const first = d.issue("Order parts", later);
  const id = d.bug("Loud hum", "It hums", { agent: "Scout" });
  const start = d.p;
  const give = (call: TriageCall, before?: () => void) => {
    d.p = start;
    before?.();
    const next = entryNext(d.p, itemOf(d, id), call, d.judged.standard, rank, at).text;
    does(d, { type: "triage", id, ...call });
    return { next, item: itemOf(d, id), starts: starts(d, id) };
  };
  return { d, id, sound, other, first, give };
}
test("accepting a new bug plans it, and says rightly who can start on it (B139)", () => {
  for (const [level, who, can] of [
    ["hands-on", "An agent has to send you a plan first.", false],
    ["checkpoints", "Agents can start on it then.", true],
    ["delegated", "Agents can start on it then.", true],
  ] as const) {
    const { d, sound, first, give, id } = answers(level);
    // It isn't planned before, whatever the owner's own work may do.
    expect(starts(d, id)).toBe(false);
    const got = give({ outcome: "accept" });
    expect([got.next, got.starts]).toEqual([`It'll be 3rd in the backlog. ${who}`, can]);
    expect(got.item).toMatchObject({ suggestion: "accepted", lane: "Next", stage: "To do" });
    expect(found(d, id)).toEqual({
      ...{ list: true, number: true, board: "To do", backlog: true, ideas: false },
    });
    const under = give({ outcome: "accept", under: sound });
    expect([under.next, under.starts]).toEqual([`It'll be 3rd in the backlog. ${who}`, can]);
    expect(under.item.parent).toBe(sound);
    // While the epic is under Later agents leave it alone, whatever the level (B153).
    const rests = give({ outcome: "accept", under: sound }, () =>
      d.change(sound, { lane: "Later" }, tick()),
    );
    expect([rests.next, rests.starts]).toEqual([
      "SY-1 is under Later, so agents leave this alone until you move it to Now or Next.",
      false,
    ]);
    const waits = give({ outcome: "accept" }, () =>
      d.change(id, { dependencies: [first] }, tick()),
    );
    expect([waits.next, waits.starts]).toEqual([
      "It'll be 3rd in the backlog. Nobody starts on it until SY-3 is done.",
      false,
    ]);
    const held = give({ outcome: "accept" }, () =>
      does(d, { type: "hold", id, reason: "Parts are late" }),
    );
    expect([held.next, held.starts]).toEqual([
      "It'll be 3rd in the backlog. Nobody starts on it while it's on hold.",
      false,
    ]);
  }
});

test("the other answers to a new bug leave it where they say, and nobody starts on it (B139)", () => {
  const { d, id, other, give } = answers("delegated");
  const merge = give({ outcome: "merge", into: other });
  expect(merge).toMatchObject({
    next: "If you merge this, SY-4 becomes part of SY-2. Whoever works on SY-2 sees it too.",
    item: { into: { type: "item", id: other } },
    starts: false,
  });
  expect(alsoReported(d.p, itemOf(d, other))).toMatchObject({
    alsoReported: [{ key: "SY-4", description: "It hums" }],
  });
  const park = give({ outcome: "park" });
  expect(park).toMatchObject({
    next: "If you keep this for later, nobody works on SY-4. You'll find it under Ideas on the board.",
    item: { suggestion: "parked" },
    starts: false,
  });
  expect(found(d, id)).toEqual({
    ...{ list: false, board: undefined, backlog: false, ideas: true },
    number: "SY-4 is an idea, so the filters leave it out.",
  });
  const drop = give({ outcome: "drop" });
  expect(drop).toMatchObject({
    next: "If you say no to this, nobody works on SY-4. You can still find it in Issues by its number.",
    item: { suggestion: "dismissed" },
    starts: false,
  });
  expect(found(d, id)).toEqual({
    ...{ list: false, board: undefined, backlog: false, ideas: false },
    number: "SY-4 won't be done, so the filters leave it out.",
  });
  // Into something that waits itself, nobody works on that yet either.
  const more = d.bug("Soft hiss", "", { minutes: -30 });
  expect(
    entryNext(d.p, itemOf(d, id), { outcome: "merge", into: more }, undefined, rank, at).text,
  ).toBe(
    "If you merge this, SY-4 becomes part of SY-5. SY-5 is still waiting for an answer itself.",
  );
  expect(entryNext(d.p, itemOf(d, id), { outcome: "merge" }, undefined, rank, at).text).toBe(
    "If you merge this, SY-4 becomes part of the issue you choose here.",
  );
});

test("an answer that can't be given says why instead of what it would do (B139)", () => {
  const { d, id } = answers("checkpoints");
  const gone = d.issue("Old thing", { stage: "Done" });
  const call = { outcome: "accept", under: gone } as const;
  const refused = ownerTriage(d.p, itemOf(d, id), call, workspace(d.p).items, at);
  expect(refused?.why).toBeTruthy();
  expect(entryNext(d.p, itemOf(d, id), call, undefined, rank, at).text).toBe(refused?.why);
});

test("who reported it can see what the owner chose, and why (B139)", () => {
  const { d, id } = answers("hands-on");
  d.decide(id, { outcome: "drop", note: "Same as SY-2" });
  // It said what it would do, and the owner answers.
  expect(itemOf(d, id).suggestion).toBe("open");
  expect([otherAnswer("Coordinator", "Scout"), otherAnswer("Scout", "Scout")]).toEqual([
    {
      text: "Not what you want? Choose another answer. Coordinator and Scout can see what you chose, and why if you add a reason.",
      names: ["Coordinator", "Scout"],
    },
    {
      text: "Not what you want? Choose another answer. Scout can see what you chose, and why if you add a reason.",
      names: ["Scout"],
    },
  ]);
  does(d, { type: "triage", id, outcome: "accept", note: "I hear it every day" });
  // Hub tells the one that reported it without being asked.
  expect(reportsOf([d.p], "Scout", ms(10))).toMatchObject([
    { key: "SY-4", outcome: "accepted", note: "I hear it every day" },
  ]);
  // Any other agent gets the same with the issue.
  const { answer } = trailOf(d.p, id) ?? {};
  expect(answer && outcomeOf(d.p, itemOf(d, id), answer)).toMatchObject({
    outcome: "accepted",
    note: "I hear it every day",
  });
});

test("the button for an answer has its real name (B139)", () => {
  const { d, sound, other } = answers("checkpoints");
  const box = d.issue("Print the case", { kind: "Epic", lane: "Later" });
  const calls: TriageCall[] = [
    { outcome: "accept" },
    { outcome: "accept", under: sound },
    // Agents leave the issues of such an epic alone, so the backlog doesn't have them.
    { outcome: "accept", under: box },
    { outcome: "merge", into: other },
    { outcome: "park" },
    { outcome: "drop" },
  ];
  expect(calls.map((call) => callWords(d.p, itemOf(d, other), call, at.getTime()))).toEqual([
    "Add to backlog",
    "Add to backlog",
    "Add to epic",
    "Merge into SY-2",
    "Keep for later",
    "Won't do",
  ]);
});

test("a note becomes a comment, or an issue of its own (B139)", () => {
  const d = new TriageDesk(at);
  const jack = d.issue("Wire the jack");
  const note = { file: "solder.md", text: "The joint is cold" };
  expect([noteNext({ key: "SY-1" }).text, noteNext({ key: undefined }).text]).toEqual([
    "If you add it, the note becomes a comment on SY-1.",
    "If you make it an issue, its title comes from the first line of the note.",
  ]);
  does(d, noteWork(note, jack));
  const { work: last } = d.p.history.at(-1) ?? {};
  expect(last).toMatchObject({ type: "comment", item: { id: jack } });
  const made = does(d, noteWork(note));
  expect(itemOf(d, made)).toMatchObject({ kind: "Issue", stage: "To do" });
  // It is planned at once, not a suggestion to sort first.
  expect(itemOf(d, made).suggestion).toBeUndefined();
});

test("work that was handed over leaves the Inbox once somebody works on it or changes it (B139)", () => {
  const d = new TriageDesk(at);
  const glass = d.issue("Order the glass");
  d.claim(glass, -48);
  d.act({ type: "handoff", id: glass, worker: alex, note: "Needs a card" }, -47, "Builder");
  const asks = () => read(d).filter(({ opens }) => opens.pane === "handoff").length;
  expect(handoffNext(d.p, glass).text).toBe(
    "SY-1 leaves the Inbox once somebody works on it or changes it.",
  );
  const { p } = d;
  expect(asks()).toBe(1);
  d.change(glass, { stage: "Doing" }, tick());
  expect(asks()).toBe(0);
  d.p = p;
  does(d, { type: "claim", id: glass, worker: alex });
  expect(asks()).toBe(0);
});

test("a reminder stays until it has another date (B139)", () => {
  const d = new TriageDesk(at);
  d.p = { ...d.p, status: "Paused", revisitDate: "2026-12-20" } as Project;
  const asks = () => read(d).filter(({ opens }) => opens.pane === "revisit").length;
  expect([revisitNext(d.p).text, asks()]).toEqual([
    "Synth stays in the Inbox until you set another date.",
    1,
  ]);
  d.issue("Something else");
  expect(asks()).toBe(1);
  does(d, { type: "snooze", date: "2026-12-29" });
  expect(asks()).toBe(0);
});

test("what Hub can't do itself says who does, at awkward values too (B139)", () => {
  expect([allowNext("Scout"), allowNext("Scout", true)].map((one) => one.text)).toEqual([
    "If you allow it, Hub asks you again in a separate window. Nothing runs before that. You can't undo either answer.",
    "If you deny it, nothing runs. Scout is told, with your comment if you add one. You can't undo that.",
  ]);
  const places = [session(), session({ surface: "vscode", machine: "Studio" })];
  expect(places.map((one) => sessionNext(one).text)).toEqual([
    "Answer in Claude Code. Once it continues, you won't see it here any more.",
    "Answer in Claude Code, in VS Code on Studio. Once it continues, you won't see it here any more.",
  ]);
  expect(replyNext({ who: "Planner" }).text).toBe(
    "Planner gets your reply. A reply doesn't approve any work.",
  );
  const d = new TriageDesk(at);
  const jack = d.issue("Wire the jack");
  expect(reviewerNext(d.p, jack, "Tester").text).toBe(
    "Tester is reviewing this. If that takes too long, open SY-1 and approve it or send it back yourself.",
  );
  // An agent that gave no name, and work nobody has in hand.
  d.claim(jack, -50);
  const { by, ...r } = asked(d, d.ask(jack, "Mono or stereo?", -40));
  expect(
    decideNext({ ...r, by: { ...by, agent: undefined } } as typeof r & { by: typeof by }).text,
  ).toBe(
    "The agent gets your answer, and Hub keeps it in Docs. If you dismiss the question, the agent hears that instead.",
  );
  expect(backNext(d.p, { ...itemOf(d, jack), worker: null }, true).text).toBe(
    "SY-1 goes back, and Hub adds a bug for it.",
  );
});

test("many names and many pieces are counted, and a requirement that shares work is named (B139)", () => {
  const d = new TriageDesk(at);
  d.shared();
  const row = read(d).find((r) => r.opens.pane === "verify");
  const [check] = checksOf(d.p);
  if (!row || !check) throw Error("No check");
  expect(whatItIs(row.opens, now(d)).text).toBe(
    "2 finished requirements to review, with 1 issue from Builder.",
  );
  expect(wholeNext(d.p, check, []).text).toBe(
    "If you approve, SY-R1 and SY-R2 are met and SY-1 is done.",
  );
  const three = new TriageDesk(at);
  const need = three.need("Stay in tune");
  for (const name of ["Builder", "Third", "Scout"])
    three.send(three.piece(`Tune it, ${name}`, [need]), name, -50);
  const [only] = read(three).filter((r) => r.opens.pane === "verify");
  const { opens } = only ?? {};
  const said = opens && whatItIs(opens as Opens, now(three));
  expect(said).toEqual({
    text: "A finished requirement to review, with 3 issues from 3 agents.",
    names: [],
  });
});

test("an issue's panel says of it what the Inbox says, and nothing when nothing waits (W26, B139)", () => {
  const d = new TriageDesk(at);
  const calm = d.issue("Paint the case");
  const filter = d.issue("Choose the filter");
  const jack = d.issue("Wire the jack");
  d.claim(jack, -50);
  d.ask(jack, "Mono or stereo?", -40);
  const lamp = d.issue("Fit the lamp");
  d.deliver(lamp, -30, { images: pictures(d, lamp, 1) });
  d.handsOn(-28);
  d.plan(filter, "Fit a low-pass", "1. Fit it.");
  // Many of one project are one row, and each still says what it is in its own panel.
  const hums = [1, 2, 3, 4].map((n) => d.bug(`Hum ${n}`, "", { minutes: -20 + n }));
  const later = d.idea("A second voice");
  d.decide(later, { outcome: "park" }, -5, "");
  const says = (id: string) => waitsOn(read(d), id, now(d))?.text;
  expect([filter, jack, lamp, ...hums].map(says)).toEqual([
    "A plan from Builder to approve. Nothing is built yet.",
    "A question from Builder.",
    "Finished work from Builder to review, with 1 picture.",
    ...hums.map(() => "A new bug from Builder, not planned yet."),
  ]);
  expect([calm, later].map(says)).toEqual([undefined, undefined]);

  // A piece of a whole requirement is finished work by itself there.
  const whole = new TriageDesk(at);
  whole.three();
  const [check] = checksOf(whole.p);
  const pieces = check?.requests ?? [];
  expect(pieces).toHaveLength(3);
  for (const piece of pieces) {
    const said = waitsOn(read(whole), piece.on, now(whole));
    expect(said).toEqual(requestIs(whole.p, piece, now(whole)));
    expect(said?.text).toMatch(/^Finished work from (Builder|Third) to review\.$/);
  }
});
