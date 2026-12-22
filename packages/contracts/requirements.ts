import { z } from "zod";
import { agentNamed, drawsNothing, line, prose, textLimits, visible } from "./requests";

/**
 * Requirements (ADR 0044, B62): what a project must do, with criteria the owner
 * can check. A requirement is a record in the project's history, like an item or
 * a document: each entry holds the whole of it. Links to work live on the items
 * (`cites`), and status is worked out from both, never stored. Text follows the
 * inert rule of requests. Imports nothing from work.ts, which builds its events
 * and actions from this file.
 */

const id = z.uuid();
const revision = z.number().int().positive();

export const requirementLimits = {
  /** Requirements in one project that the owner wrote or accepted and hasn't dropped. */
  perProject: 500,
  /** Proposals waiting for the owner in one project: new requirements, and changes to one. */
  proposals: 50,
  proposalsPerAgent: 20,
  /** Criteria of one requirement. */
  criteria: 20,
  /** Requirements one item cites, and how many of those an agent can bring it to. */
  cites: 16,
  citesByAgents: 8,
  /** Requirements one check covers, and the checks on work it settles. */
  together: 4,
  pieces: 10,
} as const;
/** Characters, per field. */
export const requirementText = {
  title: 160,
  statement: 4000,
  criterion: 1000,
  why: 1000,
  ownId: 16,
} as const;
/** What an agent may write in one proposal. The owner reads all of it, so it is short. */
export const proposalLimits = { criteria: 8, criterion: 200, statement: 1000 } as const;

/**
 * An ID the owner's own documents use, such as H33. Letters, digits and dots
 * only: a Hub key has a hyphen, so neither can pass for the other. Nor can it
 * read like the end of one, as R3 would beside PS-R3. Compared without regard
 * to case.
 */
export const ownId = z
  .string()
  .trim()
  .max(requirementText.ownId)
  .regex(/^(?!r[0-9]+$)[a-z0-9](?:[a-z0-9.]*[a-z0-9])?$/i);
/** Requirements an item cites, each once. */
export const cited = id
  .array()
  .min(1)
  .max(requirementLimits.cites)
  .refine((ids) => new Set(ids).size === ids.length);

/** Who it is for: the person using the product, or the people building it. */
export const requirementFor = ["user", "technical"] as const;
/** What the owner has said of it. How far its work has come is worked out, not stored. */
export const requirementStates = ["proposed", "accepted", "deferred", "dropped"] as const;
/** Hub gives each criterion a number and never uses it twice, so "criterion 2 of PS-R3" stays true. */
const criterion = z.strictObject({
  n: z.int().positive(),
  text: visible(requirementText.criterion),
});
/** Numbers of criteria, each once. */
const numbers = z
  .int()
  .positive()
  .array()
  .min(1)
  .max(requirementLimits.criteria)
  .refine((list) => new Set(list).size === list.length);
/** Whether every number in a list is there once. One without a number is new. */
const once = (list: { n?: number | undefined }[]) => {
  const given = list.flatMap((c) => c.n ?? []);
  return new Set(given).size === given.length;
};
const criteria = criterion.array().max(requirementLimits.criteria).refine(once);
/** One line that shows something. The separators break a line too, and `line` lets them by. */
const title = line(requirementText.title).refine(
  (text) => !/[\u2028\u2029]/.test(text) && !drawsNothing(text),
  "A title is one line that shows something.",
);
const statement = visible(requirementText.statement);
/** The note or the work a requirement was made from. */
const from = z.strictObject({ type: z.enum(["document", "item"]), id });

/**
 * A change an agent proposes to an accepted requirement, waiting for the owner.
 * It holds only what the agent would change. Of the criteria, those are the ones
 * it rewrites, by number, the new ones, which get a number when they are
 * accepted, and the numbers it `removes`. All others stay as the owner has them,
 * also those the owner changed, added or took out since. A title or a statement
 * is one piece, and accepting a new one replaces what is there: the owner's
 * answer names the revision it was given on, so nothing changes in between. A
 * null statement or capability takes it away.
 */
const pending = z.strictObject({
  title: title.optional(),
  statement: statement.nullable().optional(),
  criteria: criterion
    .partial({ n: true })
    .array()
    .min(1)
    .max(requirementLimits.criteria)
    .refine(once)
    .optional(),
  removes: numbers.optional(),
  for: z.enum(requirementFor).optional(),
  capability: id.nullable().optional(),
  why: visible(requirementText.why),
  by: agentNamed,
  revision,
});
export const requirement = z.strictObject({
  id,
  revision,
  ref: ownId.optional(),
  title,
  statement: statement.optional(),
  criteria,
  for: z.enum(requirementFor),
  /** A top-level epic, or none. */
  capability: id.nullable(),
  state: z.enum(requirementStates),
  from: from.optional(),
  pending: pending.optional(),
});
export type Requirement = z.infer<typeof requirement>;

/**
 * One entry about a requirement: the owner wrote it, an agent proposed it or a
 * change to it, or the owner settled a proposal. `same` says the owner changed
 * only the wording, so an earlier check still counts. `verify` and `fail` are
 * the owner's check of the whole requirement, with the checks on its work that
 * the same write settled. A failed one names the criteria not met, unless the
 * requirement has none, and a passed one none.
 */
export const requirementEvent = z
  .strictObject({
    type: z.literal("requirement"),
    act: z.enum(["write", "propose", "settle", "verify", "fail"]),
    requirement,
    note: prose(textLimits.note).optional(),
    same: z.literal(true).optional(),
    check: z
      .strictObject({
        requests: id.array().max(requirementLimits.pieces),
        unmet: numbers.optional(),
      })
      .optional(),
  })
  .refine((e) => (e.act === "verify" || e.act === "fail") === (e.check !== undefined))
  .refine(({ act, check, requirement: r }) =>
    act === "fail" && r.criteria.length
      ? check?.unmet?.every((n) => r.criteria.some((c) => c.n === n))
      : !check?.unmet,
  )
  .refine((e) => !e.same || e.act === "write" || e.act === "settle");
export type RequirementEvent = z.infer<typeof requirementEvent>;

/** Criteria as someone writes them: a new one has text, and one named by its number keeps what it isn't given. */
const written = (max: number) =>
  z
    .strictObject({ n: z.int().positive().optional(), text: visible(max).optional() })
    .refine((c) => c.n !== undefined || c.text !== undefined)
    .array()
    .max(requirementLimits.criteria)
    .refine(once);
/**
 * What the owner writes. Anything left out stays as it is, so a client that
 * doesn't know a field can't drop it. Null takes a statement, a capability or an
 * own ID away. A list of criteria replaces the list.
 */
const fields = z.strictObject({
  title: title.optional(),
  statement: statement.nullable().optional(),
  criteria: written(requirementText.criterion).optional(),
  for: z.enum(requirementFor).optional(),
  capability: id.nullable().optional(),
  ref: ownId.nullable().optional(),
});
export type RequirementFields = z.infer<typeof fields>;
/** What an agent proposes, by the same rule. Only the text it writes itself counts against its limits. */
const proposed = z.strictObject({
  title: title.optional(),
  statement: visible(proposalLimits.statement).nullable().optional(),
  criteria: written(proposalLimits.criterion)
    .refine((list) => list.filter((c) => c.text !== undefined).length <= proposalLimits.criteria)
    .optional(),
  for: z.enum(requirementFor).optional(),
  capability: id.nullable().optional(),
});

/**
 * The owner writes a requirement, which is then accepted, or with `id` changes
 * one, defers or drops it, or brings it back.
 */
export const requirementAction = z
  .strictObject({
    type: z.literal("requirement"),
    id: id.optional(),
    fields: fields.optional(),
    state: z.enum(["accepted", "deferred", "dropped"]).optional(),
    same: z.literal(true).optional(),
    from: from.optional(),
    note: prose(textLimits.note).optional(),
  })
  .refine((a) =>
    a.id
      ? (a.fields !== undefined || a.state !== undefined) && a.from === undefined
      : a.fields?.title !== undefined && a.state === undefined && a.same === undefined,
  )
  .describe("Only the owner writes requirements. Agents use propose.");
/**
 * An agent proposes a requirement, or with `of` a change to one. Nothing changes
 * until the owner accepts it.
 */
export const proposeAction = z
  .strictObject({
    type: z.literal("propose"),
    of: id.optional(),
    fields: proposed,
    why: visible(requirementText.why),
  })
  .refine((a) => a.of !== undefined || a.fields.title !== undefined);
/**
 * The owner's answer to a proposal. `proposal` is the revision it was made at,
 * so an answer never settles another one. An accept also gives `read`, the
 * revision of the requirement the owner read, so it never undoes a change made
 * since. A new requirement is accepted or dropped. A change is accepted, or the
 * text is kept. `fields` accepts it with the owner's own changes on top.
 */
export const settleAction = z
  .strictObject({
    type: z.literal("settle"),
    id,
    proposal: revision,
    outcome: z.enum(["accept", "drop", "keep"]),
    read: revision.optional(),
    fields: fields.optional(),
    same: z.literal(true).optional(),
    note: prose(textLimits.note).optional(),
  })
  .refine((a) =>
    a.outcome === "accept" ? a.read !== undefined : a.fields === undefined && a.same === undefined,
  )
  .describe("Only the owner settles a proposal.");
/**
 * The owner's word on one requirement in a check of whole ones. `wording` is the
 * revision its text dates from as the owner read it, so a check never speaks for
 * another text. One that isn't met names the criteria that aren't, by number,
 * when it has any.
 */
export const requirementAnswer = z
  .strictObject({ id, wording: revision, met: z.boolean(), unmet: numbers.optional() })
  .refine((a) => !a.met || a.unmet === undefined);
export type RequirementAnswer = z.infer<typeof requirementAnswer>;
/**
 * Links work to requirements, or removes links. Its own write, because an edit
 * is refused while someone else holds the work. Only the owner removes one.
 */
export const citeAction = z
  .strictObject({
    type: z.literal("cite"),
    id,
    add: cited.optional(),
    remove: cited.optional(),
  })
  .refine((a) => a.add !== undefined || a.remove !== undefined)
  .refine((a) => !a.add?.some((one) => a.remove?.includes(one)));
