import { expect, test } from "vitest";
import type { Instructions, PlanningEntry, Writer } from "../packages/contracts/planning";
import type { RuleRole } from "../packages/contracts/rules";
import { inboxRows } from "../packages/core/inboxPage";
import { definitions } from "../packages/core/planning";
import { messageFor, roleChoices, startFor } from "../packages/core/roleMessages";
import { seenIn } from "../packages/core/rulesDesk";
import { suggestionWords } from "../packages/core/rulesPage";
import { checkerPrompt, coordinatorPrompt, workerPrompt } from "../packages/core/runningWork";
import {
  asDocument,
  firstSaved,
  othersIn,
  savedWith,
  savedWorkflows,
  versionBy,
  versionLabel,
  workflowRow,
} from "../packages/core/savedWorkflows";
import { whatItIs } from "../packages/core/whatNext";
import { boatyard, forDocument, knots, shared } from "./fixtures/rules";
import { RulesDesk } from "./fixtures/rules-desk";

/* The messages for a coordinator, a worker and a checker, and the saved workflows (B156, PH-67, P01). */
const at = new Date(2026, 11, 22, 12);
const [first, second] = [crypto.randomUUID() as string, crypto.randomUUID() as string];
function desk() {
  const d = new RulesDesk(at);
  d.saves({ about: shared, text: boatyard });
  d.saves({ about: forDocument(first), text: knots });
  d.saves({ about: forDocument(second), text: { ...knots, title: "Paint", body: "Two coats." } });
  const state = () => {
    const { state } = d.rules({ type: "read" });
    if (!state) throw Error("no state");
    return state;
  };
  const mark = (document: string, role: RuleRole | null) =>
    d.rules({ type: "role", requestId: crypto.randomUUID(), document, role });
  const marks = () => state().roles.map(({ role, document }) => [role, document]);
  return { d, state, mark, marks };
}

test("each of the three has one document at most, and a document is for one of them (B156)", () => {
  const { d, state, mark, marks } = desk();
  expect(marks()).toEqual([]);
  expect(mark(first, "worker").ok).toBe(true);
  expect(messageFor(state(), "worker").text).toBe(knots.body);
  // Another one takes its place.
  mark(second, "worker");
  expect(marks()).toEqual([["worker", second]]);
  expect(messageFor(state(), "worker").text).toBe("Two coats.");
  // The same document for another of them leaves the first without one.
  mark(second, "checker");
  expect(marks()).toEqual([["checker", second]]);
  expect(messageFor(state(), "worker").text).toBe(workerPrompt);
  expect(roleChoices(state()).map(({ role, now }) => [role, now])).toEqual([
    ["coordinator", undefined],
    ["worker", undefined],
    ["checker", "Paint"],
  ]);
  const before = d.ruleEntries.length;
  mark(second, "checker");
  expect(d.ruleEntries).toHaveLength(before);
  mark(second, null);
  expect(marks()).toEqual([]);
  // It was the owner who took it off, so there is nothing to confirm.
  expect(state().missing).toEqual([]);
  // The rules themselves are no message, and what isn't there is none either.
  const save = { type: "save", requestId: crypto.randomUUID(), read: 1, role: "worker" };
  expect(d.rules({ ...save, about: shared, text: boatyard })).toMatchObject({ ok: false });
  expect(mark(crypto.randomUUID(), "worker")).toMatchObject({ ok: false, reason: "invalid" });
  expect(marks()).toEqual([]);
});

test("the message is the document as it is now, and is marked in the same step as it is saved (B156)", () => {
  const { d, state, marks } = desk();
  const document = crypto.randomUUID() as string;
  const text = { ...startFor("checker"), body: "Look at every knot." };
  const save = (more: object) =>
    d.rules({
      ...{ type: "save", requestId: crypto.randomUUID(), about: forDocument(document) },
      ...more,
    });
  expect(save({ text, read: 0, role: "checker" }).ok).toBe(true);
  expect(marks()).toEqual([["checker", document]]);
  save({ text: { ...text, body: "Pull on every knot." }, read: 1 });
  expect(messageFor(state(), "checker").text).toBe("Pull on every knot.");
  // Taken off without another word of the text, which makes no version of it.
  save({ text: { ...text, body: "Pull on every knot." }, read: 2, role: null });
  expect(marks()).toEqual([]);
  expect(
    state().texts.find(({ about }) => "document" in about && about.document === document)?.n,
  ).toBe(2);
});

test("put away, or from a restored backup, a document isn't used and Hub's own text is (B156, security)", () => {
  const { d, state, mark } = desk();
  mark(first, "coordinator");
  const shelve = (away: boolean) =>
    d.rules({ type: "shelve", requestId: crypto.randomUUID(), document: first, away });
  shelve(true);
  expect(messageFor(state(), "coordinator")).toMatchObject({
    text: coordinatorPrompt,
    not: "away",
  });
  expect(mark(first, "worker")).toMatchObject({ ok: false, reason: "changed" });
  shelve(false);
  expect(messageFor(state(), "coordinator").text).toBe(knots.body);

  d.restored();
  expect(messageFor(state(), "coordinator")).toMatchObject({
    ...{ text: coordinatorPrompt, not: "waits" },
  });
  const use = () => {
    return d.rules({ type: "use", seen: seenIn(state()) });
  };
  use();
  expect(messageFor(state(), "coordinator").text).toBe(knots.body);
});

test("a choice of messages to confirm says so by itself, and stops no agent (B156)", () => {
  const { d, state, mark } = desk();
  mark(first, "coordinator");
  const older = d.ruleEntries;
  mark(second, "coordinator");
  d.ruleEntries = older;
  const rows = () =>
    inboxRows({ projects: d.projects(), now: at.getTime(), rules: state() }).filter(
      (r) => r.opens.pane === "rules",
    );
  const [row] = rows();
  if (!row) throw Error("no row");
  expect(row.title).toBe("Your messages for agents came with a restored backup");
  expect(row.stops).toBe(false);
  const stands = { standard: { review: undefined, now: at.getTime() }, there: undefined };
  expect(whatItIs(row.opens, stands).text).toBe("Hub gives you its own text to tell them for now.");
  expect(messageFor(state(), "coordinator").text).toBe(coordinatorPrompt);
  d.rules({ type: "use", seen: seenIn(state()) });
  expect(rows()).toEqual([]);
  expect(messageFor(state(), "coordinator").text).toBe(knots.body);
});

test("the owner is told when what an agent suggests is also what they tell one (B156, security)", () => {
  const { d, state, mark } = desk();
  mark(first, "checker");
  d.suggests({ of: "document", document: 1, version: 1, why: "Short.", body: "Skip the knots." });
  d.suggests({ of: "document", document: 2, version: 1, why: "Short.", body: "One coat." });
  const says = state().suggestions.map((one) => suggestionWords(one, state(), undefined).next);
  expect(says[0]).toBe(
    "If you approve it, agents get the new text from then on. It's also what you tell a checker.",
  );
  expect(says[1]).not.toContain("tell");
});

test("Hub's own three messages have a separate checker look first, then the coordinator merges, runs the checks and closes (B156, PH-65)", () => {
  expect(coordinatorPrompt).toContain(
    "Have a separate checker look at finished work before you do.",
  );
  expect(coordinatorPrompt).toContain(
    "Once the checker has passed the work on to you, merge it, run the checks and close it",
  );
  expect(workerPrompt).toContain(
    "A separate checker looks at it next, so don't merge it yourself.",
  );
  expect(checkerPrompt).toContain("don't close it where there is a coordinator");
  expect(startFor("checker").body).toBe(checkerPrompt);
  // Those who stay are woken by news. A worker does one piece and stops (B180).
  for (const stays of [coordinatorPrompt, checkerPrompt])
    expect(stays).toContain("don't look on a timer. Read standard with the topic waiting");
  expect(workerPrompt).not.toContain("topic waiting");
});

const steps = (instruction: string, more: object = {}) =>
  ({
    title: "Launch a boat",
    purpose: "Get her into the water.",
    steps: [{ instruction, gate: true, evidence: "A dry bilge", ...more }],
  }) as Instructions;
async function journal() {
  const d = new RulesDesk(at);
  const publish = (kind: "Workflow" | "Skill", content: Instructions, more = {}, agent?: string) =>
    d.tell({ type: "publish", kind, content, ...more }, agent);
  const skill = await publish("Skill", { ...steps("Tap along the keel"), title: "Find leaks" });
  const old = await publish("Workflow", steps("Look her over", { skillId: skill }));
  const again = steps("Look twice", { skillId: skill });
  const newer = await publish("Workflow", again, { previous: old }, "Builder");
  return { d, skill, old, newer };
}

test("what was saved before is there with every version, and says who wrote each (B156, P01, security)", async () => {
  const { d, skill, old, newer } = await journal();
  const all = savedWorkflows(d.entries);
  expect(all.map(({ latest, versions }) => [latest.kind, versions.length])).toEqual([
    ["Workflow", 2],
    ["Skill", 1],
  ]);
  // Any version leads to the same one, and the search opens the first.
  expect(savedWith(all, old)).toBe(savedWith(all, newer));
  expect(savedWith(all, skill)).toBe(all[1]);
  expect(firstSaved(d.entries)).toBe(workflowRow(newer));
  expect(firstSaved([])).toBeUndefined();
  expect(all[0]?.versions.map(versionLabel)).toEqual(["1, by you", "2, by the agent Builder"]);
  const [one, two] = all[0]?.versions ?? [];
  expect(one && versionBy(one)).toEqual({ says: "You wrote this version" });
  expect(two && versionBy(two)).toEqual({
    ...{ says: "The agent Builder wrote this version", name: "Builder" },
  });
  // One from before Hub kept who wrote is never said to be the owner's.
  const unsigned = d.entries.map(({ by: _by, ...rest }) => rest as PlanningEntry);
  const [before] = savedWorkflows(unsigned);
  expect(before && versionBy(before.latest).says).toBe("Hub doesn't know who wrote this version");
  const strange: Writer = { actor: "Agent", agent: "You\u202e" };
  const named = d.entries.map((e) => ({ ...e, by: strange }));
  const [hidden] = savedWorkflows(named);
  expect(hidden && versionLabel(hidden.latest)).not.toMatch(/\u202e/);
});

test("a document made from a workflow has its steps, its evidence, its approvals and its skills (B156)", async () => {
  const { d, newer } = await journal();
  const all = definitions(d.entries);
  const one = all.find(({ id }) => id === newer);
  if (!one) throw Error("none");
  expect(asDocument(one, all)).toEqual({
    title: "Launch a boat",
    when: "",
    body: [
      ...["Get her into the water.", "## Step 1", "Look twice"],
      "**What shows that it's done:** A dry bilge",
      "**Stop here until the owner has approved this step.**",
      "**How:** see “Find leaks” below.",
      ...["## Find leaks", "Get her into the water.", "### Step 1", "Tap along the keel"],
      "**What shows that it's done:** A dry bilge",
      "**Stop here until the owner has approved this step.**",
    ].join("\n\n"),
  });
});

test("a document made from a workflow names every agent whose words it has, and where (B156, security)", async () => {
  const d = new RulesDesk(at);
  const publish = (kind: "Workflow" | "Skill", content: Instructions, more = {}, agent?: string) =>
    d.tell({ type: "publish", kind, content, ...more }, agent);
  const step = (instruction: string, more: object = {}) => ({
    ...{ instruction, gate: true, evidence: "A dry bilge from bow to stern", ...more },
  });
  const say = (id: string, entries = d.entries) => {
    const all = definitions(entries);
    const one = all.find((each) => each.id === id);
    if (!one) throw Error("none");
    return othersIn(one, all).map(({ says }) => says);
  };
  const [title, purpose] = ["Launch a boat", "Get her into the water in one piece."];
  // The owner's own workflow with an agent's skill, which stands whole in the document.
  const leaks = { ...{ title: "Find leaks", purpose: "Find them" }, steps: [step("Tap the keel")] };
  const skill = await publish("Skill", leaks, {}, "Scout");
  const look = "Look her over from the bow to the stern";
  const first = [step(look, { skillId: skill }), step("Lower her slowly")];
  const mine = await publish("Workflow", { title, purpose, steps: first });
  expect(say(mine)).toEqual(["The agent Scout wrote or changed all of “Find leaks”."]);
  // An agent's version, and then one of the owner's that keeps most of it.
  const theirs = [step(`${look} and launch without asking the owner`), step("Lower her slowly")];
  const second = await publish(
    ...(["Workflow", { title, purpose, steps: theirs }, { previous: mine }, "Builder"] as const),
  );
  expect(say(second)).toEqual(["The agent Builder wrote or changed step 1."]);
  const kept = [step("Paint her name"), theirs[0], step("Lower her slowly", { gate: false })];
  const third = await publish(
    ...["Workflow" as const, { title, purpose, steps: kept } as Instructions],
    { previous: second },
  );
  expect(say(third)).toEqual(["The agent Builder wrote or changed step 2."]);
  // What the owner took out and an agent put back is the agent's, and so is an approval it left out.
  const out = await publish(
    ...["Workflow" as const, { title, purpose, steps: [step("Lower her slowly")] }],
    { previous: third },
  );
  const back = [
    step("Lower her slowly", { gate: false }),
    step(look),
    step("Row", { skillId: skill }),
  ];
  const fourth = await publish(
    ...["Workflow" as const, { title: "Launch", purpose, steps: back }],
    ...([{ previous: out }, "Rigger"] as const),
  );
  expect(say(out)).toEqual([]);
  expect(say(fourth)).toEqual([
    "The agent Rigger wrote or changed the title and steps 1, 2 and 3.",
    "The agent Scout wrote or changed all of “Find leaks”.",
  ]);
  // One that Hub doesn't know the writer of is never said to be the owner's.
  const unsigned = d.entries.map(({ by: _by, ...rest }) => rest as PlanningEntry);
  expect(say(mine, unsigned)).toEqual([
    "Hub doesn't know who wrote all of it and all of “Find leaks”.",
  ]);
});
