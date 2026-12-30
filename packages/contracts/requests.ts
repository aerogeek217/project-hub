import { z } from "zod";
import { imageType } from "./evaluation";

/**
 * Typed requests (ADR 0044, B60). A Decide is an agent's question for the
 * owner, a Verify asks the owner to check delivered work, and a Review asks a
 * named agent to look first. Approve is never stored: it stays the Gate of
 * ADR 0032. A request lives on an item event in the project's history: `raise`
 * opens it and a later event's `resolve` settles it. All text is plain and
 * capped here, so an over-long request is refused before anything is written.
 * Imports nothing from work.ts, which builds its events from this file.
 */

const id = z.uuid();
/**
 * What request text may not hold, so nothing in it is hidden from the owner:
 * a control character other than a tab or a line break, where `\r\n` counts
 * as a line break and a lone `\r` does not; a format character, which takes in
 * direction marks, embeddings, overrides and isolates, zero-width characters,
 * the word joiner and the byte-order mark; or a tag character.
 */
const hidden = /\r(?!\n)|(?![\t\n\r])\p{Cc}|\p{Cf}|[\u{E0000}-\u{E007F}]/u;
/**
 * The inert-text rule of every request (B60): plain text that hides nothing.
 * Core applies it too, at write time, to agent text that becomes a request's
 * content through a field the generic history schema still reads leniently,
 * such as a review's note.
 */
export const inert = (text: string) => !hidden.test(text);
/**
 * Every character that shows as nothing: controls and line breaks, format and
 * tag characters, half of a surrogate pair, and the letters and marks that draw
 * nothing. Request text may hold some of these, so Hub checks that a title drew
 * something; text from GitHub may hold none (pulls.ts).
 */
export const unseen = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u;
const invisible = new RegExp(unseen.source, "gu");
/** Whether text looks empty: only spaces and characters that draw nothing, whatever it holds. */
export function drawsNothing(text: string) {
  return !text.replace(invisible, "").trim();
}
/** Why text that breaks the rule is refused, in words an agent reads back. */
export const hiddenText =
  "Text for the owner can't hold control, direction or other hidden characters.";
/**
 * One line: no line break, control, direction or other format character, as
 * for `candidate` in work.ts, and no tag character.
 */
export const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u)
    .refine(inert, hiddenText);
/** Plain text with line breaks. */
export const prose = (max: number) => z.string().trim().min(1).max(max).refine(inert, hiddenText);
/** Plain text with line breaks that shows something. */
export const visible = (max: number) =>
  prose(max).refine((text) => !drawsNothing(text), "Text for the owner has to show something.");
/**
 * An agent's name: the rule of `agentName` in index.ts, which imports this
 * file through work.ts and so cannot be imported here.
 */
export const agentNamed = line(80);
/**
 * The helper an agent says did the work it closes: the agent's word, never Hub's (B63).
 * Core refuses one that reads as Hub, the owner or the agent itself.
 */
export const helperLimit = 40;
export const helperNamed = line(helperLimit).refine(
  (name) => !drawsNothing(name) && /[\p{L}\p{N}]/u.test(name),
  "A helper's name has a letter or a digit in it",
);

export const requestLimits = {
  /** Open requests in one project. */
  open: 100,
  /** Open Decides one agent raised in one project. */
  decidesPerAgent: 10,
  /** Open Decides on one item. */
  decidesPerItem: 3,
  /** Open Reviews on one item. */
  reviewsPerItem: 4,
  /** Options of one Decide. */
  options: 6,
  /** Follow-ups one Pass adds. */
  followUps: 10,
  /** Bugs one Pass closes. */
  closes: 10,
  /** Images one request names (B61). */
  images: 12,
  /** Requests one entry settles. */
  resolves: 8,
  /** Criteria of requirements one review reports on (B62). */
  criteria: 80,
} as const;
/** Characters, per field. */
export const textLimits = {
  question: 300,
  why: 4000,
  option: 120,
  argument: 1000,
  effort: 120,
  fallback: 500,
  field: 4000,
  expected: 2000,
  build: 500,
  note: 4000,
  /** Why a reviewer advises against approving some work, in one sentence (PH-80). */
  against: 200,
  /** An image's label, in `pair` (B61). */
  label: 80,
  /** How an agent knows whether one criterion is met (B62). */
  criterion: 500,
} as const;

export const requestKinds = ["decide", "verify", "review"] as const;
export type RequestKind = (typeof requestKinds)[number];
/** The agent a Review waits on. */
const name = agentNamed;
const candidate = line(200);

export const option = z.strictObject({
  title: line(textLimits.option),
  for: prose(textLimits.argument).optional(),
  against: prose(textLimits.argument).optional(),
  effort: line(textLimits.effort).optional(),
});
/**
 * A question for the owner. No options is an open question, answered in the
 * owner's note. `recommend` is the agent's pick, by index. `fallback` is what
 * happens if the owner does not answer. `plan` marks how an agent means to do
 * the work, for the owner to approve before anyone starts (B63): Hub's own two
 * options, and no pick of the agent's. `question` is the plan in one line and
 * `why` the plan itself.
 */
export const decide = z
  .strictObject({
    question: line(textLimits.question),
    why: prose(textLimits.why).optional(),
    options: option.array().max(requestLimits.options).default([]),
    recommend: z
      .int()
      .min(0)
      .max(requestLimits.options - 1)
      .optional(),
    fallback: prose(textLimits.fallback),
    plan: z.literal(true).optional(),
  })
  .refine((d) => d.recommend === undefined || (!d.plan && d.recommend < d.options.length), {
    path: ["recommend"],
  });
/**
 * What an agent says of one criterion of a requirement: its own report, which
 * the owner reads beside the criterion and which changes no status (B62).
 */
const criterionReport = z.strictObject({
  requirement: id,
  /** The number Hub gave the criterion. */
  criterion: z.int().positive(),
  met: z.enum(["yes", "no", "untested"]),
  evidence: visible(textLimits.criterion).optional(),
});
export type CriterionReport = z.infer<typeof criterionReport>;
/**
 * What a review tells the owner to check, beside its note, which says what
 * changed. `build` is where to get it: text to copy, never a link. `criteria`
 * says of each criterion whether it is met, each once.
 */
export const verifyFields = z.strictObject({
  changed: prose(textLimits.field).optional(),
  test: prose(textLimits.field).optional(),
  expected: prose(textLimits.expected).optional(),
  build: line(textLimits.build).optional(),
  evidence: prose(textLimits.field).optional(),
  checks: prose(textLimits.field).optional(),
  remaining: prose(textLimits.field).optional(),
  criteria: criterionReport
    .array()
    .min(1)
    .max(requestLimits.criteria)
    .refine((all) => new Set(all.map((c) => `${c.requirement}/${c.criterion}`)).size === all.length)
    .optional(),
});
/**
 * What an agent reports about its own review. Any concern sends the work to the
 * owner: no agent may close it. Self-reported, so what holds whatever an agent
 * says is the owner's mark (B60), the last piece of a user requirement (B62) and
 * Hands-on (B63).
 */
export const concerns = [
  "failed-tests",
  "skipped-tests",
  "security",
  "overrun",
  "requirement",
] as const;
export const concern = z.enum(concerns);
export type Concern = z.infer<typeof concern>;
export const concernList = concern
  .array()
  .min(1)
  .max(concerns.length)
  .refine((list) => new Set(list).size === list.length);
/**
 * An image an agent left in `_hub`, by project folder and file name. `digest` is
 * the SHA-256 of the bytes Hub read when the agent named it, so the owner can be
 * told when the file has changed since. Hub writes all three: an agent gives only
 * the file's name, with `side` and `pair` (B61). A before and an after with the
 * same label, or with none, are a pair; without `side`, `pair` is a caption.
 */
export const image = z.strictObject({
  folder: z.string().regex(/^(?:[A-Z][A-Z0-9]{1,5}|project-[a-z0-9]{1,8})$/),
  name: line(120).regex(/^[^\\/:.][^\\/:]*\.(?:png|jpe?g|webp)$/i),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  side: z.enum(["before", "after"]).optional(),
  pair: line(textLimits.label).optional(),
});
export type Image = z.infer<typeof image>;
/** An image kept in managed storage, by its SHA-256. */
const artifact = z.strictObject({ key: z.string().regex(/^[a-f0-9]{64}$/), type: imageType });

/** Who a Review waits on: the agent it names, or any agent that coordinates (B63). */
const reviewer = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("Agent"), name }),
  z.strictObject({ kind: z.literal("Coordinator") }),
]);
/**
 * Opens a request on the item of the event that carries it. `id` is the raising
 * write's request ID. `for` is who a Review waits on, or null for the
 * owner. `grant` is the raiser's grant, which says whose request it is and is
 * never shown to agents. `about` is the agent task a Decide was raised from.
 * `blocks` marks a Decide that holds the work. A Review keeps the worker's
 * `verify` for the owner's Verify that its approval opens. `spot` marks a Verify
 * as a spot check: a look at work an agent closed, which is Done and waits on
 * nobody. Only core sets it, on an agent's `close` (B63). `handed` is how a Verify came to the
 * owner from an agent, where they chose the one that closes what others finish: that one `left` it
 * to them, or an agent that was asked to look first `passed` it on. Only core sets it (B138).
 */
export const raise = z
  .strictObject({
    id,
    kind: z.enum(requestKinds),
    for: reviewer.nullable(),
    grant: z.string().min(1).max(128),
    about: id.optional(),
    blocks: z.literal(true).optional(),
    decide: decide.optional(),
    verify: verifyFields.extend({ candidate: candidate.optional() }).optional(),
    review: z
      .strictObject({ what: prose(textLimits.field).optional(), candidate: candidate.optional() })
      .optional(),
    images: image.array().max(requestLimits.images).optional(),
    spot: z.literal(true).optional(),
    handed: z.enum(["left", "passed"]).optional(),
  })
  .refine((r) => (!r.spot && !r.handed) || r.kind === "verify")
  .refine((r) => !r.decide?.plan || r.decide.options.length === 2)
  .refine((r) =>
    r.kind === "decide"
      ? !!r.decide && !r.verify && !r.review && r.for === null
      : !r.decide &&
        !r.blocks &&
        !r.about &&
        (r.kind === "verify" ? r.for === null && !r.review : r.for !== null),
  );
export type Raise = z.infer<typeof raise>;

export const outcomes = [
  "answered",
  "dismissed",
  "passed",
  "failed",
  "approved",
  "changes",
  "ended",
] as const;
export type Outcome = (typeof outcomes)[number];
/**
 * Why a request ended without an answer. For a check: a later review replaced it, the work
 * was closed or sent back, or it left Review otherwise. For a plan there was nothing left to
 * approve: an agent changed the work (`superseded`), it was finished or put away (`closed`),
 * or it was started (`moved`) (B63).
 */
export const endings = ["superseded", "closed", "returned", "moved"] as const;
/**
 * Settles a request. The owner's note is the settling event's note. `decision`
 * is the Decision document an answer wrote, `bug` the bug a Fail filed, `next`
 * the check an approval opened.
 */
export const resolution = z
  .strictObject({
    id,
    outcome: z.enum(outcomes),
    why: z.enum(endings).optional(),
    choice: z
      .int()
      .min(0)
      .max(requestLimits.options - 1)
      .optional(),
    decision: id.optional(),
    bug: id.optional(),
    followUps: id.array().max(requestLimits.followUps).optional(),
    closes: id.array().max(requestLimits.closes).optional(),
    next: id.optional(),
    artifacts: artifact.array().max(requestLimits.images).optional(),
  })
  .refine((r) => (r.outcome === "ended") === (r.why !== undefined));
export type Resolution = z.infer<typeof resolution>;

/**
 * The check open on an item in Review: the owner's Verify, or Reviews by the
 * named agents. With no name it waits for any agent that coordinates (B63). Kept
 * beside the hold, so an edit keeps it.
 */
export const check = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("verify") }),
  z.strictObject({
    kind: z.literal("review"),
    for: name.array().max(requestLimits.reviewsPerItem),
  }),
]);
/**
 * An image the owner kept from a request (B61): which one, and the SHA-256 and
 * type of the bytes stored, which differ from what was named if the file has
 * changed since. For a picture of a bug the owner reported, `request` is the
 * bug's own ID, which no request can have (B64).
 */
export const kept = z.strictObject({
  request: id,
  folder: image.shape.folder,
  name: image.shape.name,
  artifact: artifact.shape.key,
  type: imageType,
});
export type Kept = z.infer<typeof kept>;
