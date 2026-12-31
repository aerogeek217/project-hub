import { z } from "zod";
import { me, type Told } from "./crew";
import {
  discussionKinds,
  madeId,
  move,
  otherWrites,
  replying,
  starting,
  watching,
} from "./discussionActions";
import { groomFields } from "./groom";
import { commandClient, sessionPattern, waitOutcomes } from "./news";
import {
  concernList,
  helperNamed,
  line,
  option,
  prose,
  requestLimits,
  textLimits,
  visible,
} from "./requests";
import { requirementFor } from "./requirements";
import { readRules, suggestRules } from "./rules";
import { type Run, runReport, type WorkflowSettings, workflowChange } from "./runs";
import {
  candidate,
  keepsWaiting,
  resources,
  triageOutcomes,
  waitBegan,
  waitLimits,
  wantsWaking,
} from "./work";

const id = z.uuid();
/** An item ID or its issue key, such as PS-12 (ADR 0029). The owner resolves keys in scope. */
const ref = z.union(
  [id, z.string().regex(/^[A-Za-z][A-Za-z0-9]{1,5}-[1-9][0-9]{0,5}$/)],
  "An item is named by its key, such as PS-12, or by its ID",
);
const write = { id: ref, expectedRevision: z.number().int().positive() };
const note = z.string().trim().min(1).max(2000);
/** A link to a message, as Hub writes it. */
const messageAddress = z
  .string()
  .toLowerCase()
  .regex(/^hub:discussion\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
/**
 * The name of an alert: its kind, and the time it is about, or the revision that freed the work or
 * with which it last went on (PH-8, B163).
 */
const alertName = z
  .string()
  .regex(
    /^(?:(?:late|cutoff|deadline|reassess|look)@\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z|(?:ready|stopped)@\d{1,15})$/,
  );
/** The name of what waits in a discussion, or of news there: its kind and the entry it is about (PH-15). */
export const noticeName = z
  .string()
  .toLowerCase()
  .regex(
    /^(?:question|decision|mention|answer|reply|outcome|reopened|message|shared)@[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/,
  );
/**
 * A requirement by its key, such as PS-R3, or by the owner's own ID for it, such as
 * H33 (B62). Loose, like all an agent sends about requirements: core says that a
 * name isn't found, and which limit some text breaks, instead of a bare `invalid`.
 */
const requirement = z.string();
/**
 * Pictures an agent names, by file name in the folder `images` gives, with a side
 * and a label (B61). Loose on purpose: core says what is wrong with a name or a
 * label, instead of a bare `invalid`. No folder and no digest: Hub supplies both.
 */
const images = z
  .strictObject({
    name: z.string().max(4000),
    side: z.enum(["before", "after"]).optional(),
    pair: z.string().max(4000).optional(),
  })
  .array()
  .max(requestLimits.images)
  .optional();
export const operations = {
  /**
   * The project's items. The filters go together, and without a `stage` finished work is left out
   * (B161, ADR 0083). They are loose on purpose: core says which stages and epics there are.
   */
  list: z.strictObject({
    offset: z.number().int().nonnegative().optional(),
    /** A stage by Hub's name or the owner's, or `Triage` for what isn't planned. */
    stage: z.string().max(200).optional(),
    /** What is in this epic, by its key or ID. */
    epic: z.string().max(200).optional(),
    /** Who has it: a name, `me` or `nobody`. */
    who: z.string().max(200).optional(),
    /** Only what `next` gives as ready. */
    ready: z.boolean().optional(),
    /** Rows with the key, the title, the stage and who has it. */
    short: z.boolean().optional(),
    /** Only finished issues with work that isn't merged or pushed, or where Hub can't tell (B164). */
    unmerged: z.boolean().optional(),
  }),
  /** Finds what a few words are in, best first and finished work included (B162, ADR 0084). */
  search: z.strictObject({
    words: z.string().trim().min(1).max(200),
    offset: z.int().nonnegative().optional(),
  }),
  /** Without a topic it is the whole guide. A topic is one page of its own (B155, B180). */
  standard: z.strictObject({ topic: z.enum(["coordinating", "waiting"]).optional() }),
  /**
   * `before` pages back through activity: pass the previous reply's `earlier` (B51).
   * `revision` returns the one note written at that revision, whole (B71).
   * `since` leaves out what the caller has from its last look, at that revision (B171).
   */
  inspect: z.strictObject({
    id: ref,
    before: z.number().int().positive().optional(),
    revision: z.number().int().positive().optional(),
    since: z.number().int().positive().optional(),
  }),
  issue: z.strictObject({
    expectedRevision: write.expectedRevision,
    title: z.string().trim().min(1).max(160),
    scope: note,
    acceptance: note,
    dependencies: ref.array().max(64),
    /** Prerequisites this issue only retests, each with its candidate (B70). */
    retests: z.strictObject({ dependency: ref, candidate }).array().max(64).optional(),
    /** What the work writes: paths or names. Empty for read-only work (B72). */
    resources: resources.optional(),
    /** The requirements the work serves (B62). */
    requirements: requirement.array().max(100).optional(),
  }),
  /**
   * Add a task, a step of the caller's own work, under an issue it holds or a
   * subtask of that issue (B59, ADR 0044). The owner sees it rolled up.
   */
  task: z.strictObject({
    expectedRevision: write.expectedRevision,
    parent: ref,
    title: z.string().trim().min(1).max(160),
    note: note.optional(),
    dependencies: ref.array().max(64).optional(),
  }),
  /** Suggest something the product could do. It waits in triage like an `issue` (ADR 0027). */
  idea: z.strictObject({
    expectedRevision: write.expectedRevision,
    title: z.string().trim().min(1).max(160),
    note: note.optional(),
  }),
  /**
   * Answer a report or an idea in triage (H37, B64, ADR 0063): `accept` it, `under` other work or
   * alone, `merge` it `into` work that covers it, `park` or `drop` it, or put it `back`. `leave`
   * leaves it to the owner. It is the same call at every level: where agents don't decide, Hub
   * keeps it as advice. What goes with what, and who may, core says in words.
   */
  triage: z.strictObject({
    ...write,
    outcome: z.enum(triageOutcomes).optional(),
    into: ref.optional(),
    under: ref.optional(),
    note: visible(textLimits.note).optional(),
    leave: z.boolean().optional(),
    doneBy: helperNamed.optional(),
  }),
  /**
   * `resources` declares what this claim will write, replacing the issue's list (B72).
   * `note` is a kickoff note recorded with the claim (B73).
   */
  claim: z.strictObject({ ...write, resources: resources.optional(), note: note.optional() }),
  /** `wait` keeps the claim while a long test or the like runs, with no report in between (B182). */
  progress: z.strictObject({ ...write, note, wait: keepsWaiting.optional() }),
  /**
   * `release` ends the claim in the same write (B73). `candidate` is the exact
   * commit or digest delivered, which retests of this issue are tied to (B74).
   * On the owner's work the review opens a check: `test`, `expected` and
   * `build` tell the owner how to check it, and `concerns` send it to the
   * owner whoever reviews (B60). `images` show it (B61). `criteria` says of each
   * criterion of the requirements the work serves whether it is met (B62).
   */
  review: z.strictObject({
    ...write,
    note,
    evidence: note,
    verification: note,
    remaining: note,
    release: z.boolean().optional(),
    candidate: candidate.optional(),
    test: prose(textLimits.field).optional(),
    expected: prose(textLimits.expected).optional(),
    build: line(textLimits.build).optional(),
    concerns: concernList.optional(),
    criteria: z
      .strictObject({
        requirement,
        criterion: z.int().positive(),
        met: z.enum(["yes", "no", "untested"]),
        evidence: z.string().optional(),
      })
      .array()
      .optional(),
    images,
  }),
  handoff: z.strictObject({
    ...write,
    note,
    recipient: z.string().trim().min(1).max(80),
    kind: z.enum(["Agent", "Human"]),
  }),
  /**
   * `note` is a checkpoint recorded with the release (B73). `wait` says what has to be over before
   * someone can go on, and who wakes an agent then (B182).
   */
  release: z.strictObject({ ...write, note: note.optional(), wait: wantsWaking.optional() }),
  /**
   * What some released work waits for is over (B182, ADR 0089), and with `outcome` how it came out.
   * `since` is the one wait that is meant. The revision may be left out, since what else changed in
   * the project doesn't matter here (B186).
   */
  endWait: z.strictObject({
    id: ref,
    expectedRevision: write.expectedRevision.optional(),
    note: visible(waitLimits.note),
    outcome: z.enum(waitOutcomes).optional(),
    since: waitBegan.optional(),
  }),
  /**
   * Planned work in the order of the backlog (B153), each with whether it can start and
   * what is in the way (B114). One project, or every project the grant reads. Read-only.
   */
  next: z.strictObject({ offset: z.int().nonnegative().optional() }),
  /**
   * Groom the backlog, one small change at a time (B115): `place` moves an item in the backlog, and
   * `change` sets one field, given what the caller read. Full access only. `note` is why, and the
   * owner reads it. Loose on purpose: core says what is wrong, instead of a bare `invalid`.
   */
  groom: z.strictObject({
    ...write,
    place: z
      .union([z.literal("top"), z.strictObject({ before: ref }), z.strictObject({ after: ref })])
      .optional(),
    change: z
      .strictObject({
        field: z.enum(groomFields),
        from: z.union([z.string(), ref.array().max(64), z.boolean(), z.null()]),
        to: z.union([z.string(), ref.array().max(64), z.boolean(), z.null()]),
      })
      .optional(),
    note,
  }),
  /** Open items the owner dispatched to this agent, oldest first (ADR 0033). Read-only. */
  queue: z.strictObject({}),
  /**
   * Ask the owner a question on an item (B60). `default` is what happens if the
   * owner does not answer, and `recommend` the index of the option the agent
   * would pick. `blocks` holds the work until the owner answers, and needs the
   * caller's live claim on the item, or a question asked from the task it holds.
   * With `plan` it is how the agent means to do the work, for the owner to approve
   * before anyone starts: `question` in one line and `why` in full, and Hub writes
   * the answers and the default. A question without `plan` needs a `default` (B63).
   */
  decide: z.strictObject({
    ...write,
    question: line(textLimits.question),
    why: prose(textLimits.why).optional(),
    options: option.array().max(requestLimits.options).optional(),
    recommend: z
      .int()
      .min(0)
      .max(requestLimits.options - 1)
      .optional(),
    default: prose(textLimits.fallback).optional(),
    blocks: z.boolean().optional(),
    plan: z.boolean().optional(),
    images,
  }),
  /**
   * A project's requests, open ones first, or with `id` one request in full,
   * with the Decision document an answer wrote (B60). Read-only.
   */
  requests: z.strictObject({
    id: z.uuid().optional(),
    offset: z.int().nonnegative().optional(),
  }),
  /**
   * What happened to the work in a project, oldest first, for an agent that
   * coordinates others (PH-7, ADR 0053). `after` is the last reply's cursor, or
   * a revision. `waiting` leaves only what still waits and the caller has not
   * acknowledged, `mine` only what waits on the caller, and `progress` adds
   * claims, notes and other routine entries. Every reply also gives the alerts
   * the caller has not dealt with (PH-8, ADR 0056); `lead` is how many minutes
   * before a cutoff or a deadline they start. Read-only.
   */
  feed: z.strictObject({
    after: z.union([z.int().nonnegative(), z.string().regex(/^\d{1,15}:\d{1,15}$/)]).optional(),
    waiting: z.boolean().optional(),
    mine: z.boolean().optional(),
    progress: z.boolean().optional(),
    lead: z.int().min(1).max(1440).optional(),
  }),
  /**
   * Record that the caller has dealt with one event on an item (PH-7), or with
   * one alert, by its name (PH-8), or with one thing in a discussion, whose ID is
   * then `id` (PH-15). `mentionsUntil`, alone, is every message up to that time that
   * names the caller (B188). It takes no project revision and changes nothing about
   * the work or the discussion.
   */
  acknowledge: z.strictObject({
    id: ref.optional(),
    event: z.union([z.int().positive(), alertName, noticeName]).optional(),
    mentionsUntil: z.iso.datetime().optional(),
  }),
  /**
   * The closing handoff of a work session that has ended (PH-9, ADR 0057): the
   * latest, or the one named. Read-only.
   */
  closing: z.strictObject({
    session: id.optional(),
    offset: z.int().nonnegative().optional(),
  }),
  /**
   * Find, read and follow a project's discussions (PH-13, ADR 0058). `id` reads
   * one, from a message on. `after`, a cursor from an earlier reply, gives what
   * was written since. Otherwise it lists. Read-only.
   */
  discussions: z.strictObject({
    id: z.union([madeId, messageAddress]).optional(),
    from: z.int().positive().optional(),
    after: z.union([madeId, z.literal("start")]).optional(),
    text: z.string().trim().min(1).max(200).optional(),
    show: z.enum(["open", "resolved"]).optional(),
    kind: z.enum(discussionKinds).optional(),
    /** Discussions this item is linked to. */
    item: ref.optional(),
    /** Discussions put to this name, or to `owner`. */
    to: z.string().trim().min(1).max(80).optional(),
    /** Open, without an answer, and put to the caller's name or to nobody. */
    waiting: z.boolean().optional(),
    offset: z.int().nonnegative().optional(),
  }),
  /** Write in a discussion, or start one by leaving `discussion` out (PH-13). */
  discuss: z.strictObject({
    discussion: madeId.optional(),
    action: z.discriminatedUnion("type", [
      starting(ref),
      z.strictObject(replying),
      ...otherWrites,
      z.strictObject({ type: z.literal("link"), item: ref }),
      /** The issue it stands on from now on, or null for none (B150). */
      z.strictObject({ ...move, item: ref.nullable() }),
      /** The caller's name follows or mutes it. Nothing is written in it (PH-15). */
      z.strictObject({ type: z.literal("watch"), how: watching.nullable() }),
    ]),
  }),
  /**
   * The folder to save pictures in for the owner, with the limits (B61). It needs
   * write access, since the path holds the owner's user name. It may make the
   * folder, and changes nothing in the catalog.
   */
  images: z.strictObject({}),
  /**
   * A project's requirements, or with `id` one in full, by key or the owner's own ID
   * (B62). Read-only. A grant that can only read gets the list.
   */
  requirements: z.strictObject({
    id: requirement.optional(),
    offset: z.int().nonnegative().optional(),
  }),
  /**
   * Propose a requirement to the owner, or with `of` a change to one (B62). Nothing
   * changes until the owner accepts it. What is left out stays, except that a list of
   * criteria replaces the list: one that stays is named by its number `n`, and only
   * new and rewritten ones have text. Null takes a statement or a capability away.
   */
  propose: z.strictObject({
    expectedRevision: write.expectedRevision,
    of: requirement.optional(),
    title: z.string().optional(),
    statement: z.string().nullable().optional(),
    criteria: z
      .strictObject({ n: z.int().positive().optional(), text: z.string().optional() })
      .array()
      .optional(),
    for: z.enum(requirementFor).optional(),
    /** A top-level epic. */
    capability: ref.nullable().optional(),
    why: z.string(),
  }),
};
/** Operations that change nothing in the catalog; they stay answered while agents are paused. */
export const reads = new Set<string>([
  "list",
  "search",
  "standard",
  "inspect",
  "queue",
  "next",
  "requests",
  "feed",
  "closing",
  "discussions",
  "images",
  "requirements",
]);
export const envelope = z.strictObject({
  schemaVersion: z.literal(1),
  requestId: id,
  operation: z.enum(
    Object.keys(operations) as [keyof typeof operations, ...(keyof typeof operations)[]],
  ),
  payload: z.unknown(),
});
const name = z
  .string()
  .trim()
  .min(1)
  .max(50)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const projectId = z.string().min(1);
const method = z.enum([
  "preferences",
  "save",
  "cover",
  "planning",
  "plan",
  "work",
  "discover",
  "manageLocation",
  "checkLocations",
  "shortcut",
  "backup",
  "publish",
]);
export type Method = z.infer<typeof method>;
/**
 * The desktop methods that can take minutes: they wait for the owner or look through a disk. A
 * connection to Hub stays open for as long.
 */
export const longMethods: ReadonlySet<unknown> = new Set<Method>([
  "discover",
  "manageLocation",
  "shortcut",
  "backup",
  "publish",
]);
/** What an agent hears when too many of its requests are open for another one to be taken. */
export const manyWait =
  "Several requests already wait for the owner, who finds them in the Inbox. Hub didn't take this one. Send it again once the owner has answered some of them.";
export const tools = {
  ...operations,
  projects: z.strictObject({ offset: z.int().nonnegative().optional() }),
  /**
   * With `since`, history after that revision in brief, without the project (B51). `revision`
   * returns the one change made at that revision, with its note whole (B171).
   */
  project: z.strictObject({
    projectId,
    since: z.int().nonnegative().optional(),
    revision: z.int().positive().optional(),
  }),
  /**
   * Report an agent run to the owner: that it started, still runs, or how it ended (B116). It
   * changes no project, so it is taken while agents are paused, too. Full access only.
   */
  run: runReport,
  /**
   * What an agent says of itself: its model, and who coordinates it (B130). For display only. It
   * changes no project, and the reply lists the agents of the grant's own project.
   */
  me,
  /** The owner's rules and documents, the one text here that agents follow (B156). */
  rules: readRules,
  /** Suggests a change to them. The owner answers it, and nothing changes before that. */
  suggest: suggestRules,
  schema: z.strictObject({ method }),
  desktop: z.strictObject({
    method,
    input: z.unknown().optional(),
    jpeg: z.string().max(1000000).optional(),
  }),
};
/**
 * The harness session a client process speaks for (ADR 0043). Sessions on one
 * grant hold their own claims. It separates cooperating sessions; it is not a credential.
 */
export const session = z.string().regex(sessionPattern);
/** The release these sources build. A test keeps it equal to package.json. */
export const release = "0.19.0";
/**
 * Raise this when a tool, an argument, a reply field or a rule of the agent
 * tools changes. A connector started before an app update keeps its old level,
 * and the app tells it that it is outdated (B71). Releases alone cannot: the
 * owner installs several builds of one version.
 */
export const toolsLevel = 45;
/** From this level on `list` takes a `stage`, and leaves out what is finished without one (B161). */
export const stageLevel = 32;
/** From this level on `project` takes a `revision`, to read a note whole that it cut (B171). */
export const wholeLevel = 36;
const runnerMark = "+runner";
/**
 * What the runner says it is. It looks at an issue under the session of the agent that it starts,
 * and Hub mustn't take such a look for that agent's own, or the agent misses what it is told once
 * (B156). A Hub from before takes the mark for a part of the version.
 */
export const runnerClient = { version: `${release}${runnerMark}`, tools: toolsLevel };
export const isRunner = (client: { version: string } | undefined) =>
  !!client?.version.endsWith(runnerMark);
/** Whether a program calls with the command that ends a wait, and no agent with its connector (B186). */
export const isCommand = (client: { version: string } | undefined) =>
  client?.version === commandClient.version;
export const agentEnvelope = envelope.extend({
  operation: z.enum(Object.keys(tools) as [keyof typeof tools, ...(keyof typeof tools)[]]),
  payload: z.record(z.string(), z.unknown()),
  session: session.optional(),
  /** What the connector was built from. One from before B71 sends nothing. */
  client: z
    .strictObject({
      version: z.string().regex(/^[0-9A-Za-z.+-]{1,32}$/),
      tools: z.int().nonnegative(),
    })
    .optional(),
});
export const access = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("session"), name }),
  /** Full access for a desktop app, kept across restarts until revoked (ADR 0038). */
  z.strictObject({ type: z.literal("remember"), name }),
  /** Copy a remembered app's setup, which holds no secret, to the clipboard. */
  z.strictObject({
    type: z.literal("setup"),
    id,
    host: z.enum(["claude", "codex", "claude-code", "antigravity"]),
    /** Where the setup counts: the whole app, one folder or one run (B119). */
    reach: z.enum(["app", "folder", "run"]).optional(),
  }),
  z.strictObject({ type: z.literal("grant"), name, projectId, write: z.boolean() }),
  z.strictObject({ type: z.literal("revoke"), id: id.optional() }),
  z.strictObject({ type: z.literal("status") }),
  /** Pause or resume every agent's writes and held requests (ADR 0033). */
  z.strictObject({ type: z.literal("pause"), paused: z.boolean() }),
  /** What the owner switches on for working with agents on this computer (B117, B118). */
  z.strictObject({ type: z.literal("workflow"), change: workflowChange }),
]);
export type Access = z.infer<typeof access>;
export type Permission = { projectId: string; write: boolean; expires: number };
/**
 * `full` marks full access, which a project grant never has (B60). `tools` is the level of the
 * connector that asks. It opens nothing, and only says which questions that one knows.
 */
export type Grant = {
  projectId: string;
  write: boolean;
  client: string;
  name?: string;
  full?: boolean;
  /** It reads what is written in and on work though it can't write: a key in the cloud (B105). */
  reads?: true;
  tools?: number;
  /** A program calls and not the agent, so what only that would do or hear is left out (B186). */
  command?: true;
  /** When the access ends, in milliseconds, where it does. */
  ends?: number;
};
export type SessionInfo = {
  id: string;
  name: string;
  started: number;
  scope?: Permission;
  /** Kept across restarts; its client reads the grant from this file (ADR 0038). */
  grantFile?: string;
  /**
   * The sessions Hub heard from under it in the last hours, the newest last. Left out when it
   * heard from none: a remembered app is open whether it runs or not (B129).
   */
  heard?: string[];
  /**
   * When Hub last heard from it, in milliseconds, for a remembered app also before Hub started
   * (B89). Left out when it hasn't since `started` and Hub doesn't know of any time before.
   */
  last?: number;
  /**
   * Whether the connector it uses has the tools of this Hub, or fewer (PH-124). Left out until one
   * calls: only then does Hub know.
   */
  tools?: "old" | "current";
};
export type Activity = {
  id: string;
  name: string;
  action: string;
  project?: string;
  started: number;
  status:
    | "Running"
    | "Completed"
    | "Denied"
    | "Cancelled"
    | "Failed"
    | "Revoked"
    | "Expired"
    | "Paused";
};
/** When the owner paused all agents, and when they let them go on. */
export type AgentPause = { from: number; to?: number };
export type AccessState = {
  grants: SessionInfo[];
  events: Activity[];
  /** How often agents changed something. */
  changes: number;
  /**
   * How often they had when they last changed something in each project, by its ID, so that a page
   * reads only those again. Under "" is the last change that names no project.
   */
  changedIn?: Record<string, number>;
  /**
   * When something last changed in the discussions of each project, whoever wrote it, in a count of
   * their own. Under "" is what can be in any of them (B141).
   */
  talks?: Record<string, number>;
  /** Moves with every write to the catalog that was saved, whoever made it (B141). */
  saved?: number;
  /** Moves with everything that is added to the owner's rules, suggestions too (B156). */
  rules?: number;
  script?: string;
  /** Hub's own executable, which runs the client with ELECTRON_RUN_AS_NODE=1 (ADR 0038). */
  runtime?: string;
  /** Agents may read but not write until the owner resumes. */
  paused?: boolean;
  /** When the last pause began, and when it ended once it has. Only for as long as Hub runs. */
  pause?: AgentPause;
  /** Since when agents could work: Hub ran, the computer was awake, and they weren't paused (B163). */
  upSince?: number;
  /** Agent runs, the newest first, as whatever started them reported them (B116). */
  runs?: Run[];
  /** What the owner switched on for working with agents (B117, B118). */
  workflow?: WorkflowSettings;
  /** What agents said of themselves, which `crew` reads, the newest first (B130). */
  crew?: Told[];
};
