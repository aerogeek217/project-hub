import { change, type Project, project } from "../contracts";
import {
  type Action,
  type Command,
  type Instructions,
  messageMost,
  type PlanningEntry,
  type Proposal,
  planningEntry,
  type Turn,
  type Writer,
} from "../contracts/planning";
import {
  commentMost,
  descriptionMost,
  type WorkInput,
  workCommand,
  workFields,
} from "../contracts/work";
import { applyChange, author, by, Conflict, details } from "./index";
import { agentName, listed, quoted } from "./requests";
import { applyWork } from "./work";

export class InvalidPlan extends Error {}
const endings = { promote: "promoted", move: "moved", drop: "dropped" } as const;
/** What became of an idea that belongs to no project, and the entry that did it (B65). */
export type Ended = { how: (typeof endings)[keyof typeof endings]; entry: PlanningEntry };
/** How an idea ended, or undefined while it is open. Only a drop is ever undone. */
function endOf(entries: PlanningEntry[], id: string) {
  let ended: Ended | undefined;
  for (const entry of entries) {
    const { action: a } = entry;
    if (!("ideaId" in a) || a.ideaId !== id || a.type === "turn") continue;
    if (a.type !== "back") ended = { how: endings[a.type], entry };
    else if (ended?.how === "dropped") ended = undefined;
  }
  return ended;
}
/**
 * What can still be done with an idea: once it became a project or was put in one nothing, and
 * once it was dropped only putting it back.
 */
export function stillTo(ended: Ended | undefined): readonly Action["type"][] {
  if (ended) return ended.how === "dropped" ? ["back"] : [];
  return ["turn", "promote", "move", "drop"];
}
export function conversation(entries: PlanningEntry[], id: string) {
  const idea = entries.find((e) => e.requestId === id)?.action;
  if (idea?.type !== "idea") throw new InvalidPlan();
  const turns: Turn[] = [];
  for (const { action } of entries)
    if (action.type === "turn" && action.ideaId === id) turns.push(action);
  const promotion = entries.find((e) => e.action.type === "promote" && e.action.ideaId === id);
  return { idea, turns, promotion, ended: endOf(entries, id) };
}
/**
 * What the journal has of each idea, by its ID and in order. A list of ideas goes by this, since
 * asking the whole journal about each one takes seconds once there are a few thousand.
 */
export function byIdea(entries: readonly PlanningEntry[]): ReadonlyMap<string, PlanningEntry[]> {
  const of = new Map<string, PlanningEntry[]>();
  for (const entry of entries) {
    const { action: a, requestId } = entry;
    const id = a.type === "idea" ? requestId : "ideaId" in a ? a.ideaId : undefined;
    if (id === undefined) continue;
    const had = of.get(id);
    if (had) had.push(entry);
    else of.set(id, [entry]);
  }
  return of;
}
export function definitions(entries: PlanningEntry[]) {
  return entries.flatMap(({ requestId, action, publication, at, by }) => {
    if (!publication) return [];
    const content =
      action.type === "publish"
        ? action.content
        : action.type === "promote"
          ? action.draft.workflow
          : null;
    if (!content) throw new InvalidPlan();
    const kind = action.type === "publish" ? action.kind : "Workflow";
    return [{ id: requestId, kind, content, ...publication, at, ...(by ? { by } : {}) }];
  });
}
export type Definition = ReturnType<typeof definitions>[number];
const about = (turn: Turn) => `For “${turn.text.slice(0, 90)}” — `;
function followUp(turn: Turn) {
  const question = {
    Note: "What would a small prototype help you learn?",
    Alternative: "Which constraint makes this preferable to the other options?",
    Research: "What evidence would contradict this finding?",
    Feasibility: "What measurable result would make this worth pursuing?",
    Requirement: "How will you verify this requirement?",
  }[turn.kind];
  return `${about(turn)}${question}`;
}
/** Who wrote a message, for the line above it. An agent is said to be one, whatever it calls itself. */
export const wroteWords = (by: PlanningEntry["by"]) =>
  by && (by.actor === "Owner" ? "You" : by.agent ? agentName(by.agent) : author(by));
/**
 * What stands under a message, and whose it is (B65). Only what Hub asks is the Guide's: without
 * the start of the message it repeats, since that could be an agent's words in Hub's voice. The
 * question an idea was given is that of who wrote the idea.
 */
export function underMessage({ action: a, by, reply = "" }: PlanningEntry) {
  if (a.type === "idea" && a.prompt)
    return {
      label: `Opening question${by?.actor === "Agent" ? ` from ${wroteWords(by)}` : ""}`,
      text: a.prompt,
    };
  const again = a.type === "turn" ? about(a) : "";
  return { label: "Hub", text: reply.startsWith(again) ? reply.slice(again.length) : reply };
}
/**
 * What was written, with a mark before every line of it. Any control character but a tab counts
 * as a line break, since something somewhere may show it as one. Nothing is taken away.
 */
const quote = (text: string) => `> ${text.replace(/\r\n|[\p{Zl}\p{Zp}]|(?!\t)\p{Cc}/gu, "$&> ")}`;
/** A title or a source has one line, whatever was sent for it. */
const oneLine = (text: string) => text.replace(/[\p{Zl}\p{Zp}\p{Cc}]+/gu, " ").trim();
/** An agent's name stands as code, so nothing in it is formatted. */
const agentCalled = (name: string) => `the agent \`${oneLine(name.replace(/`/g, "'"))}\``;
/** Who wrote an entry, for the line above it. */
function writer(by: PlanningEntry["by"]) {
  if (!by) return ". Hub didn't record who wrote this.";
  return by.actor === "Owner" ? ", by the owner" : `, by ${agentCalled(by.agent)}`;
}
const [titleMost, reviews] = [160, ", prototype review"];
/** The title of an idea in Hub's own words. One the owner didn't write says whose it is. */
function titled(title: string, by: PlanningEntry["by"]) {
  const test = (what: string) =>
    `Test a small version of ${what} and compare the outcome with the requirement.`;
  if (by?.actor === "Owner")
    return { prototype: test(title), workflow: `${title}${reviews}`.slice(0, titleMost) };
  const theirs = quoted(title, titleMost);
  return {
    prototype: by
      ? test(`what ${agentCalled(by.agent)} calls ${theirs}`)
      : `${test(theirs)} Hub didn't record who wrote that title.`,
    // A long one is cut before the mark that closes it.
    workflow: `${quoted(title, titleMost - reviews.length - 3)}${reviews}`,
  };
}
/**
 * What a new project starts with. Only the owner's words stand as they are. All others are in a
 * quote, below a line that says whose they are, so none can pass for the owner's, for Hub's or for
 * another message.
 */
export function preview(entries: PlanningEntry[], id: string): Proposal {
  const { idea, ended } = conversation(entries, id);
  if (ended) throw new Conflict();
  const said = messagesIn(entries, id);
  const whose = (by: PlanningEntry["by"], text: string, what: string, own: string) =>
    by?.actor === "Owner"
      ? `${own}${text}`
      : `${what}${writer(by).replace(/\.$/, "")}:\n${quote(text)}`;
  const first = whose(said[0]?.by, idea.text, "The idea", "").slice(0, messageMost);
  const title = oneLine(idea.title);
  const named = titled(title, said[0]?.by);
  function collect(kinds: Turn["kind"][], fallback: string) {
    const lines = said.flatMap(({ action: a, by }, i) => {
      if (a.type !== "turn" || !kinds.includes(a.kind)) return [];
      const text = `${a.text}${a.source ? ` [${oneLine(a.source)}]` : ""}`;
      return [whose(by, text, `Message ${i + 1}`, `Message ${i + 1}: `)];
    });
    return lines.join("\n\n").slice(0, messageMost) || fallback;
  }
  const requirement = collect(["Requirement"], first);
  const prototype = collect(["Feasibility", "Alternative"], named.prototype);
  const knowledge = collect(["Research", "Note", "Alternative"], first);
  return {
    title,
    brief: first,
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
      title: named.workflow,
      purpose: first,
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
/**
 * Which of the messages of an idea the owner didn't write, or nobody knows who did, for the form
 * that makes a project of them (B91). It goes by the journal, since a message can say anything.
 */
export function notYours(messages: readonly PlanningEntry[]) {
  const of = new Map<string | undefined, number[]>();
  for (const [i, { by }] of messages.entries())
    if (by?.actor !== "Owner") of.set(wroteWords(by), [...(of.get(wroteWords(by)) ?? []), i + 1]);
  if (!of.size) return undefined;
  const lines = [...of].map(([who, places]) => {
    const rest = places.filter((n) => n > 1);
    const named = `${rest.length > 1 ? "messages" : "message"} ${listed(rest.map(String))}`;
    const what = [
      ...(rest.length < places.length ? ["the idea"] : []),
      ...(rest.length > 6 ? [`${rest.length} of the messages`] : rest.length ? [named] : []),
    ].join(" and ");
    return who ? `${who} wrote ${what}.` : `Hub didn't record who wrote ${what}.`;
  });
  const then = "In the project all of this is recorded as yours, so read it first.";
  return {
    text: `${lines.join(" ")} ${then}`,
    /** The agents in it, in their order. */
    names: [...of.keys()].filter((who) => who !== undefined),
  };
}
/** The entries that are messages of an idea, the first one included, as they were written. */
export const messagesIn = (entries: PlanningEntry[], id: string) =>
  entries.filter(
    ({ requestId, action: a }) => requestId === id || (a.type === "turn" && a.ideaId === id),
  );
/** Each message of an idea as the copy has it: Hub's line, then what was written in quotes. */
function messages(entries: PlanningEntry[], id: string) {
  return messagesIn(entries, id).map(({ action: a, at, by }, i) => {
    if (a.type !== "idea" && a.type !== "turn") throw new InvalidPlan();
    const [kind, label, more] =
      a.type === "idea"
        ? ["Idea", "The question it began with:", a.prompt]
        : [a.kind, "Source:", a.source];
    const time = `${at.slice(0, 16).replace("T", " ")} UTC`;
    const line = `**${i + 1}. ${kind}, ${time}${writer(by)}**`;
    return [line, quote(a.text), ...(more ? [label, quote(more)] : [])].join("\n\n");
  });
}
/**
 * An idea as it goes into a project: its title, a description, and as many comments as the rest
 * needs. The owner puts it there, so the history has all of it as theirs. That is why the text
 * itself says what isn't, in a line of Hub's own before everything else and one above each
 * message. No message is ever cut or split: the longest fits in a comment with every line marked,
 * and one that doesn't fit in the description is in the comments instead (SECURITY, "Ideas").
 */
export function copied(entries: PlanningEntry[], id: string) {
  const { idea } = conversation(entries, id);
  const from = "Hub copied this from an idea that was in no project";
  const how = "Each message stands in a quote, below who wrote it.";
  const [first = "", ...rest] = messages(entries, id);
  const more = rest.length ? " The rest is in the comments." : "";
  const whole = `${from}. ${how}${more}\n\n${first}`;
  const fits = whole.length <= descriptionMost;
  const left = fits ? rest : [first, ...rest];
  const head = (part: number, of: number) =>
    `${from}${of > 1 ? ` (part ${part} of ${of})` : ""}. ${how}`;
  const most = commentMost - head(left.length, left.length).length;
  const parts: string[] = [];
  for (const message of left) {
    const text = `\n\n${message}`;
    const last = parts.length - 1;
    const had = parts[last];
    if (had !== undefined && had.length + text.length <= most) parts[last] = had + text;
    else parts.push(text);
  }
  return {
    title: idea.title,
    description: fits
      ? whole
      : `${from}. Its first message is too long to stand here, so the whole conversation is in the comments.`,
    comments: parts.map((text, i) => head(i + 1, parts.length) + text),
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
/**
 * Any entry but a move, which `putIn` makes. Hashing takes a moment, so a catalog does this before
 * it locks, and then sees that the journal is as it was.
 */
export async function preparePlan(
  entries: PlanningEntry[],
  cmd: Command,
  now: Date,
  writer: Writer,
  prefs?: InitialDefaults,
) {
  const entry: PlanningEntry = { ...cmd, at: now.toISOString(), by: writer };
  const { action: a, requestId: id } = cmd;
  let versions: Project[] = [];
  if (a.type === "idea") {
    if (a.templateId) conversation(entries, a.templateId);
    entry.reply = a.prompt || "What problem would this solve, and what alternatives could work?";
  } else if (a.type === "publish") {
    entry.publication = await publish(entries, id, a.kind, a.content, a.previous);
  } else {
    const { idea, ended } = conversation(entries, a.ideaId);
    if (!stillTo(ended).includes(a.type)) throw new Conflict();
    if (a.type === "turn") {
      if (a.kind === "Research" && !a.source) throw new InvalidPlan();
      entry.reply = followUp(a);
    } else if (a.type === "promote") {
      entry.projectId = crypto.randomUUID();
      const built = projectVersions(a.draft, idea.category, entry.projectId, now, prefs);
      versions = built.versions;
      entry.children = built.children;
      entry.publication = await publish(entries, id, "Workflow", a.draft.workflow);
    } else if (a.type === "move") throw new InvalidPlan();
  }
  return { entry: planningEntry.parse(entry), versions };
}
/** What stands for an idea that an agent has no part in any more. */
const gone = "This idea isn't here any more.";
/**
 * The journal as agents read it once an idea in it became a project that is out of Hub, or went
 * into one (B145): that idea reads as a dropped one with nothing in it, and no project is named.
 * Every entry keeps its place, since the next one is counted from there.
 */
export function journalFor(entries: PlanningEntry[], removed: (projectId: string) => boolean) {
  const hidden = new Set(
    entries.flatMap(({ action, projectId, into }) => {
      const at = projectId ?? into?.projectId;
      return at !== undefined && "ideaId" in action && removed(at) ? [action.ideaId] : [];
    }),
  );
  return entries.map((entry): PlanningEntry => {
    const { action: a, requestId, expected, at, by } = entry;
    const ideaId = a.type === "idea" ? requestId : "ideaId" in a ? a.ideaId : undefined;
    if (ideaId === undefined || !hidden.has(ideaId)) return entry;
    const said = { requestId, expected, at, ...(by ? { by } : {}) };
    if (a.type === "idea")
      return {
        ...said,
        action: { type: "idea", title: gone, category: "General", prompt: "", text: gone },
      };
    if (a.type === "turn")
      return { ...said, action: { type: "turn", ideaId, kind: a.kind, text: gone, source: "" } };
    return { ...said, action: { type: a.type === "back" ? "back" : "drop", ideaId } };
  });
}
/** The first write of an idea in the project it goes to, with what of it goes into comments. */
function firstIn(entries: PlanningEntry[], ideaId: string, p: Project, now: Date, id: string) {
  const { title, description, comments } = copied(entries, ideaId);
  const fields = workFields.parse({ kind: "Issue", title, description });
  const create = workCommand.parse({
    requestId: id,
    projectId: p.id,
    expectedRevision: p.revision,
    action: { type: "create", fields, suggest: "park", origin: "idea" },
  });
  const made = applyWork(p, create, "desktop-owner", now);
  const work = made.history.at(-1)?.work;
  if (work?.type !== "create") throw Error("Missing item");
  return { made, item: work.item, fields, comments };
}
/**
 * A project as it would be with a free idea in it, for saying what a yes would do before anything
 * is saved (B153). Undefined when it can't go there. Nothing keeps it.
 */
export function asPutIn(entries: PlanningEntry[], ideaId: string, p: Project, now: Date) {
  try {
    const { made, item } = firstIn(entries, ideaId, p, now, ideaId);
    return { project: made, item };
  } catch {
    return undefined;
  }
}
export type Move = Command & { action: Extract<Action, { type: "move" }> };
export const isMove = (cmd: Command): cmd is Move => cmd.action.type === "move";
/**
 * An idea put in a project the owner has (B65): the project with a parked idea and the whole
 * conversation in it, and the entry that ends the free one. `p` is the project as it is when
 * both are written, so read it under the same lock. Nothing here goes by a revision the owner saw:
 * all it does is add an item. The project's history has it as theirs, since only they move one.
 */
export function putIn(entries: PlanningEntry[], cmd: Move, p: Project | undefined, now: Date) {
  const { ideaId } = cmd.action;
  const { ended } = conversation(entries, ideaId);
  if (!p || !stillTo(ended).includes("move")) throw new Conflict();
  const { made, item, fields, comments } = firstIn(entries, ideaId, p, now, crypto.randomUUID());
  // Each is what a comment of the owner's writes. All at once, because a write of its own for
  // each would read the whole project as often as the conversation is long.
  const facts = details(made);
  const at = now.toISOString();
  const said = comments.map((note, i) => {
    const revision = made.revision + 1 + i;
    const work = { type: "comment", item: { ...item, revision }, note };
    return { ...by(), at, before: facts, after: facts, work, revision };
  });
  const entry = { ...cmd, at, by: by(), into: { projectId: p.id, item: item.id } };
  return {
    entry: planningEntry.parse(entry),
    /** What the item was made of, for the definitions to look at as for any other. */
    fields,
    project: project.parse({
      ...made,
      revision: made.revision + said.length,
      history: [...made.history, ...said],
    }),
  };
}
