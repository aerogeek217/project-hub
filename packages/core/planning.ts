import { change, type Project } from "../contracts";
import {
  type Command,
  type Instructions,
  type PlanningEntry,
  type Proposal,
  planningEntry,
  type Turn,
} from "../contracts/planning";
import { type WorkInput, workCommand } from "../contracts/work";
import { applyChange, Conflict } from "./index";
import { applyWork } from "./work";

export class InvalidPlan extends Error {}
export function conversation(entries: PlanningEntry[], id: string) {
  const idea = entries.find((e) => e.requestId === id)?.action;
  if (idea?.type !== "idea") throw new InvalidPlan();
  const turns: Turn[] = [];
  for (const { action } of entries)
    if (action.type === "turn" && action.ideaId === id) turns.push(action);
  const promotion = entries.find((e) => e.action.type === "promote" && e.action.ideaId === id);
  return { idea, turns, promotion };
}
export function definitions(entries: PlanningEntry[]) {
  return entries.flatMap(({ requestId, action, publication }) => {
    if (!publication) return [];
    const content =
      action.type === "publish"
        ? action.content
        : action.type === "promote"
          ? action.draft.workflow
          : null;
    if (!content) throw new InvalidPlan();
    const kind = action.type === "publish" ? action.kind : "Workflow";
    return [{ id: requestId, kind, content, ...publication }];
  });
}
export type Definition = ReturnType<typeof definitions>[number];
function followUp(turn: Turn) {
  const question = {
    Note: "What would a small prototype help you learn?",
    Alternative: "Which constraint makes this preferable to the other options?",
    Research: "What evidence would contradict this finding?",
    Feasibility: "What measurable result would make this worth pursuing?",
    Requirement: "How will you verify this requirement?",
  }[turn.kind];
  return `For “${turn.text.slice(0, 90)}” — ${question}`;
}
export function preview(entries: PlanningEntry[], id: string): Proposal {
  const { idea, turns, promotion } = conversation(entries, id);
  if (promotion) throw new Conflict();
  function collect(kinds: Turn["kind"][], fallback: string) {
    const lines = turns.flatMap((t, i) =>
      kinds.includes(t.kind)
        ? [`Turn ${i + 2} · ${t.text}${t.source ? ` [${t.source}]` : ""}`]
        : [],
    );
    return lines.join("\n\n").slice(0, 4000) || fallback;
  }
  const requirement = collect(["Requirement"], idea.text);
  const prototype = collect(
    ["Feasibility", "Alternative"],
    `Test a small version of ${idea.title} and compare the outcome with the requirement.`,
  );
  const knowledge = collect(["Research", "Note", "Alternative"], idea.text);
  return {
    title: idea.title,
    brief: idea.text,
    requirement,
    prototype,
    knowledge,
    milestone: "First prototype",
    issues: [
      { title: "Confirm the requirements", lane: "Now" },
      { title: "Build the prototype", lane: "Next" },
      { title: "Review feasibility", lane: "Later" },
    ],
    workflow: {
      title: `${idea.title} · prototype review`.slice(0, 160),
      purpose: idea.text,
      steps: [
        { instruction: requirement, gate: true, evidence: "Approved acceptance criteria" },
        { instruction: prototype, gate: false, evidence: "Observations from the prototype" },
        {
          instruction: "Compare the evidence with the requirements and decide whether to proceed.",
          gate: true,
          evidence: "Recorded decision and next action",
        },
      ],
    },
  };
}
type InitialDefaults = { defaultPriority: string; defaultStatus: string };
function projectVersions(
  draft: Proposal,
  category: string,
  projectId: string,
  now: Date,
  prefs?: InitialDefaults,
) {
  const initial = change.parse({
    version: 2,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    fields: {
      title: draft.title,
      status: prefs?.defaultStatus,
      priority: prefs?.defaultPriority,
      brief: draft.brief,
      categories: [category],
      nextAction: draft.issues[0]?.title,
    },
  });
  let current = applyChange(undefined, initial, projectId, now.toISOString());
  const versions = [current],
    children: string[] = [];
  function append(action: WorkInput) {
    const requestId = crypto.randomUUID();
    const cmd = workCommand.parse({
      requestId,
      projectId,
      expectedRevision: current.revision,
      action,
    });
    current = applyWork(current, cmd, "desktop-owner", now);
    versions.push(current);
    children.push(requestId);
    return requestId;
  }
  for (const [kind, title, body] of [
    ["Requirement", "Requirements", draft.requirement],
    ["Design", "Prototype plan", draft.prototype],
    ["Research", "Idea notes", draft.knowledge],
  ] as const) {
    append({ type: "document", fields: { kind, title, body, source: 1 } });
  }
  const milestone = append({
    type: "create",
    fields: { kind: "Milestone", title: draft.milestone },
  });
  let previous: string | undefined;
  for (const issue of draft.issues) {
    previous = append({
      type: "create",
      fields: { kind: "Issue", ...issue, milestone, dependencies: previous ? [previous] : [] },
    });
  }
  return { versions, children };
}
async function publish(
  entries: PlanningEntry[],
  id: string,
  kind: "Skill" | "Workflow",
  content: Instructions,
  previous?: string,
) {
  const all = definitions(entries);
  const base = all.find((d) => d.id === previous);
  if (
    previous &&
    (!base ||
      base.kind !== kind ||
      all.filter((d) => d.series === base.series).at(-1)?.id !== previous)
  )
    throw new Conflict();
  for (const step of content.steps) {
    if (
      step.skillId &&
      (kind !== "Workflow" || !all.some((d) => d.id === step.skillId && d.kind === "Skill"))
    )
      throw new InvalidPlan();
  }
  const metadata = {
    schemaVersion: 1 as const,
    owner: "Owner" as const,
    series: base?.series ?? id,
    version: `${base ? Number.parseInt(base.version, 10) + 1 : 1}.0.0`,
  };
  const input = JSON.stringify({ ...metadata, kind, content });
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  const digest = Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, "0")).join("");
  return { ...metadata, digest };
}
export function replayPlan(entries: PlanningEntry[], cmd: Command) {
  const prior = entries[cmd.expected];
  if (
    prior &&
    prior.requestId === cmd.requestId &&
    JSON.stringify(prior.action) === JSON.stringify(cmd.action)
  )
    return prior;
  if (entries.length !== cmd.expected || entries.some((e) => e.requestId === cmd.requestId))
    throw new Conflict();
}
export async function preparePlan(
  entries: PlanningEntry[],
  cmd: Command,
  now: Date,
  prefs?: InitialDefaults,
) {
  const entry: PlanningEntry = { ...cmd, at: now.toISOString() };
  const { action: a, requestId: id } = cmd;
  let versions: Project[] = [];
  if (a.type === "idea") {
    if (a.templateId) conversation(entries, a.templateId);
    entry.reply = a.prompt || "What problem would this solve, and what alternatives could work?";
  } else if (a.type === "publish") {
    entry.publication = await publish(entries, id, a.kind, a.content, a.previous);
  } else {
    const { idea, promotion } = conversation(entries, a.ideaId);
    if (promotion) throw new Conflict();
    if (a.type === "turn") {
      if (a.kind === "Research" && !a.source) throw new InvalidPlan();
      entry.reply = followUp(a);
    } else {
      entry.projectId = crypto.randomUUID();
      const built = projectVersions(a.draft, idea.category, entry.projectId, now, prefs);
      versions = built.versions;
      entry.children = built.children;
      entry.publication = await publish(entries, id, "Workflow", a.draft.workflow);
    }
  }
  return { entry: planningEntry.parse(entry), versions };
}
