import { z } from "zod";
import { drawsNothing } from "./requests";

/**
 * The owner's rules and documents for agents (B156, PH-67, ADR 0080). They belong to no project,
 * but for the few rules a project can have of its own. This is the one text in Hub that agents are
 * meant to follow, so only the owner's window writes it, over a channel no agent has. An agent can
 * suggest a change. Every record is only ever added, and a version keeps its number.
 */

const id = z.uuid();
const at = z.iso.datetime();
const versionNumber = z.int().positive();

/** Characters, and how many of each. What agent programs show at connect sets the first two. */
export const ruleLimits = {
  /** The four parts of the shared rules together. */
  shared: 1800,
  /** The four parts of one project's rules together. */
  project: 900,
  /** Documents that aren't put away. */
  documents: 50,
  title: 120,
  when: 200,
  body: 30_000,
  why: 1000,
  note: 1000,
  /** Suggestions that wait for the owner: of one agent, and of all of them. */
  waitingPerAgent: 20,
  waiting: 50,
} as const;

/** The parts of a set of rules, in the order agents get them. */
export const ruleParts = ["never", "ask", "may", "also"] as const;
export type RulePart = (typeof ruleParts)[number];

const part = z.string().max(ruleLimits.shared);
/** One set of rules, each part Markdown. All of them empty means that there are none. */
export const ruleSet = z.strictObject({ never: part, ask: part, may: part, also: part });
export type RuleSet = z.infer<typeof ruleSet>;
const oneLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\r\n]+$/)
    .refine((text) => !drawsNothing(text));
/** A longer page for every project, with when an agent should read it. */
export const ruleDocument = z.strictObject({
  title: oneLine(ruleLimits.title),
  when: oneLine(ruleLimits.when),
  body: z
    .string()
    .max(ruleLimits.body)
    .refine((text) => !drawsNothing(text)),
});
export type RuleDocument = z.infer<typeof ruleDocument>;

/** What a text is about: every project, one project, or a document, by the ID it was made with. */
export const ruleAbout = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("shared") }),
  z.strictObject({ kind: z.literal("project"), project: z.string().min(1) }),
  z.strictObject({ kind: z.literal("document"), document: id }),
]);
export type RuleAbout = z.infer<typeof ruleAbout>;
export const ruleText = z.union([ruleSet, ruleDocument]);
export type RuleText = z.infer<typeof ruleText>;
/**
 * Whom a document can be the message for: what the owner copies from Hub into the chat of an agent
 * that takes that part. Hub sends the mark to no agent, and none can suggest one.
 */
export const ruleRoles = ["coordinator", "worker", "checker"] as const;
export type RuleRole = (typeof ruleRoles)[number];
const role = z.enum(ruleRoles);
const sent = z.string().max(100_000);
/** A text as somebody sent it, with what is hidden in it. Core says what is wrong with it in words. */
const rawText = z.union([
  z.strictObject({ never: sent, ask: sent, may: sent, also: sent }),
  z.strictObject({ title: sent, when: sent, body: sent }),
]);

/** What came of a suggestion. `changed` is that the owner saved their own words from it. */
export const ruleOutcomes = ["approved", "changed", "kept"] as const;
export type RuleOutcome = (typeof ruleOutcomes)[number];

/** One record of the table. Nothing in it is ever changed or taken away. */
export const ruleEntry = z.discriminatedUnion("type", [
  /** The owner saved a text. `from` is the suggestion it came from, `again` the version it brings back. */
  z.strictObject({
    type: z.literal("version"),
    id,
    at,
    by: z.literal("Owner"),
    about: ruleAbout,
    n: versionNumber,
    text: ruleText,
    from: id.optional(),
    again: versionNumber.optional(),
  }),
  /** The owner put a document away, or brought it back. Its versions stay either way. */
  z.strictObject({
    type: z.literal("shelf"),
    id,
    at,
    by: z.literal("Owner"),
    document: id,
    away: z.boolean(),
  }),
  /** The owner chose the document that is their message for one of the three, or none. */
  z.strictObject({
    type: z.literal("role"),
    id,
    at,
    by: z.literal("Owner"),
    role,
    document: id.optional(),
  }),
  /**
   * An agent suggests a text, whole, for the version it read, or 0 where there was none. `only` is
   * the project its access was for, when it was for one. The text is as it came: what is hidden in
   * it is shown to the owner, and left out when they save it.
   */
  z.strictObject({
    type: z.literal("suggestion"),
    id,
    at,
    by: z.string().min(1).max(80),
    session: z.string().max(64).optional(),
    only: z.string().optional(),
    about: ruleAbout,
    base: z.int().nonnegative(),
    text: rawText,
    why: z.string().min(1).max(ruleLimits.why),
  }),
  z.strictObject({
    type: z.literal("answer"),
    id,
    at,
    by: z.literal("Owner"),
    suggestion: id,
    outcome: z.enum(ruleOutcomes),
    /** The version it became. */
    n: versionNumber.optional(),
    note: z.string().min(1).max(ruleLimits.note).optional(),
  }),
  /** The owner took an answer back (B166): that, and the version it made, count as never written. */
  z.strictObject({ type: z.literal("undo"), id, at, by: z.literal("Owner"), answer: id }),
]);
export type RuleEntry = z.infer<typeof ruleEntry>;
export type RuleVersion = Extract<RuleEntry, { type: "version" }>;
export type RuleSuggestion = Extract<RuleEntry, { type: "suggestion" }>;
export type RuleAnswer = Extract<RuleEntry, { type: "answer" }>;

const requestId = id;
/** The version the owner had in front of them, or 0 for none. Another one by now stops the write. */
const read = z.int().nonnegative();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
/** What only the owner's window does. No agent has a way to this channel. */
export const rulesRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("read") }),
  /** One version whole, by its number. */
  z.strictObject({ type: z.literal("version"), about: ruleAbout, n: versionNumber }),
  /** `from` is the suggestion that the text began as, and `again` the version it is from. */
  z.strictObject({
    type: z.literal("save"),
    requestId,
    about: ruleAbout,
    text: rawText,
    read,
    from: id.optional(),
    again: versionNumber.optional(),
    note: z.string().max(ruleLimits.note).optional(),
    /** For a document: whom it is the message for from now on, or null for nobody. */
    role: role.nullable().optional(),
  }),
  z.strictObject({ type: z.literal("shelve"), requestId, document: id, away: z.boolean() }),
  /** The same for a document that stays as it is. */
  z.strictObject({ type: z.literal("role"), requestId, document: id, role: role.nullable() }),
  z.strictObject({
    type: z.literal("answer"),
    requestId,
    suggestion: id,
    approve: z.boolean(),
    read,
    note: z.string().max(ruleLimits.note).optional(),
  }),
  /** Takes back an answer to a suggestion, by the ID of the write that gave it (B166). */
  z.strictObject({ type: z.literal("undo"), requestId, answer: id }),
  /**
   * The owner has read what came with a restored backup. `seen` is what the page showed them, whole:
   * each text or mark with its digest, or null for one that isn't there any more. It counts for
   * exactly that, or for nothing.
   */
  z.strictObject({
    type: z.literal("use"),
    seen: z
      .strictObject({ key: z.string().max(200), digest: digest.nullable() })
      .array()
      .max(5000),
  }),
]);
export type RulesRequest = z.infer<typeof rulesRequest>;
export type RulesWrite = Extract<RulesRequest, { requestId: string }>;

/** A version without its text, for the list of earlier ones. */
const past = z.strictObject({
  n: versionNumber,
  at,
  from: id.optional(),
  again: versionNumber.optional(),
});
/** What counts now of one text, and its versions, the newest first. */
export const ruleShown = z.strictObject({
  about: ruleAbout,
  /** The number of a document, by which agents open it. */
  number: z.int().positive().optional(),
  n: versionNumber,
  at,
  text: ruleText,
  versions: past.array(),
  /** Since when a document is put away. */
  away: at.optional(),
  /** Hub doesn't send it: it isn't the text the owner last approved on this computer. */
  waits: z.literal(true).optional(),
  /** The agent whose suggestion this text was, and whether the owner had edited it. */
  suggested: z.strictObject({ by: z.string(), edited: z.literal(true).optional() }).optional(),
  digest,
});
export type RuleShown = z.infer<typeof ruleShown>;
export const ruleSuggested = z.strictObject({
  id,
  at,
  by: z.string(),
  /** The one project its access was for. Without it, it came with full access. */
  only: z.string().optional(),
  about: ruleAbout,
  /** The version it was written for. */
  base: z.int().nonnegative(),
  /** What a yes makes of the text as it is now, with what is hidden in it. */
  text: rawText,
  why: z.string(),
});
export type RuleSuggested = z.infer<typeof ruleSuggested>;
export const rulesState = z.strictObject({
  texts: ruleShown.array(),
  /** The document that is the owner's message for each of the three, where there is one. */
  roles: z
    .strictObject({
      role,
      document: id,
      /** It isn't what the owner last chose on this computer. */
      waits: z.literal(true).optional(),
      digest,
    })
    .array(),
  /** Those that wait for the owner, the oldest first. */
  suggestions: ruleSuggested.array(),
  /** What the owner approved on this computer and this data lacks: `shared`, or `project:`, `document:` or `role:` and which. */
  missing: z.string().array(),
});
export type RulesState = z.infer<typeof rulesState>;
/** `unconfirmed`: a yes to a suggestion would also count for text the owner has yet to confirm. */
export const rulesReasons = [
  "invalid",
  "changed",
  "answered",
  "limited",
  "unconfirmed",
  "storage",
] as const;
export const rulesResult = z.discriminatedUnion("ok", [
  z.strictObject({
    ok: z.literal(true),
    state: rulesState,
    /** The version that was asked for, or that a write left. */
    version: z.strictObject({ about: ruleAbout, n: versionNumber, at, text: ruleText }).optional(),
    /** How many hidden characters were left out of what was saved. */
    hidden: z.int().nonnegative().optional(),
  }),
  z.strictObject({
    ok: z.literal(false),
    reason: z.enum(rulesReasons),
    state: rulesState.optional(),
  }),
]);
export type RulesResult = z.infer<typeof rulesResult>;

const short = z.string().max(4000);
/**
 * The tool that reads them. Loose on purpose, like the others: core says what is wrong in words.
 * `document` is a number from the list, or its title.
 */
export const readRules = z.strictObject({
  document: z.union([z.int().positive(), z.string().min(1).max(200)]).optional(),
  projectId: z.string().min(1).optional(),
});
/**
 * The tool that suggests a change. `of` says to what. What is left out of a set of rules or a
 * document stays as it is. Without `document` it is a new one.
 */
export const suggestRules = z.strictObject({
  of: z.enum(["shared", "project", "document"]),
  version: z.int().nonnegative(),
  document: z.union([z.int().positive(), z.string().min(1).max(200)]).optional(),
  never: short.optional(),
  ask: short.optional(),
  may: short.optional(),
  also: short.optional(),
  title: short.optional(),
  when: short.optional(),
  body: z.string().max(100_000).optional(),
  why: short,
  projectId: z.string().min(1).optional(),
});
export type SuggestRules = z.infer<typeof suggestRules>;
/**
 * What the connector sends by itself while a program connects, in the payload of `rules`. It is no
 * argument of the tool. `folder` is where the program works, which only full access needs.
 */
export const connecting = z.strictObject({
  connecting: z.strictObject({ folder: z.string().max(4096).optional() }),
});
