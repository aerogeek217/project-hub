import { z } from "zod";
import { session } from "./clients";
import { computerKey, keyId, moment } from "./computers";
import { agentName } from "./keys";
import { ruleAbout, ruleText } from "./rules";
import { level } from "./server";
import { home, listed, mark, projectId, saying, settled, signature } from "./sync";

/*
 * What a computer asks the server every few seconds, and what else the owner's computers share there
 * that belongs to no project (B106, ADR 0098).
 */
const count = z.int().nonnegative();
const digest = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** An agent with access on a computer, under a random ID in place of the one of its access. */
const about = {
  name: agentName,
  level,
  /** Only projects that sync. */
  projects: projectId.array().max(1_000),
  made: moment,
  last: moment.optional(),
  /** The sessions of it that said something in the last hours. */
  sessions: session.array().max(100).optional(),
};
export const agentHere = z.strictObject({ id: z.uuid(), ...about });
export type AgentHere = z.infer<typeof agentHere>;
export const asking = z.strictObject({
  /** Who has access on this computer, when that isn't what it said before. */
  agents: agentHere.array().max(200).optional(),
  mark: mark.optional(),
});
export type Asking = z.infer<typeof asking>;

/** Whose rules for agents the server gives, and which ones. */
export const rulesFrom = z.strictObject({ key: computerKey, at: moment, digest });
export type RulesFrom = z.infer<typeof rulesFrom>;
export const news = z.strictObject({
  ok: z.literal(true),
  /** By the server's clock. */
  now: moment,
  projects: listed.array().max(5_000),
  /** What is only on one computer now, with nothing of it on the server, and which copy that was. */
  left: z.strictObject({ id: projectId, home, copy: z.uuid() }).array().max(5_000),
  /** The number of the shared settings, or 0 before anybody sent some. */
  settings: count,
  /** Their signature, since a server that was put back can have others with the same number. */
  settled: signature.optional(),
  /** Moves with everything that a computer says of the others. */
  says: count,
  /** It didn't keep the mark, since it doesn't have what the computer went by. */
  unmarked: z.literal(true).optional(),
  rules: rulesFrom.optional(),
  /** Every key in force, and every agent on one of the other computers. */
  agents: z
    .strictObject({ id: z.union([keyId, z.uuid()]), ...about, computer: computerKey.optional() })
    .array()
    .max(5_000),
});
export type News = z.infer<typeof news>;

export const settingsAnswer = z.strictObject({
  ok: z.literal(true),
  ...settled.partial().shape,
});
export const saysAnswer = z.strictObject({
  ok: z.literal(true),
  lists: saying.array().max(100_000),
  marks: mark.array().max(100_000),
  /** Those that said more than fitted, with how much that is, the shortest first. */
  rest: z.strictObject({ key: computerKey, size: count }).array().max(100_000).optional(),
});
export type SaysAnswer = z.infer<typeof saysAnswer>;

/**
 * The owner's rules and documents as agents in the cloud get them: the newest version of each that
 * counts. They only go up, from one computer.
 */
export const cloudRule = z.strictObject({
  about: ruleAbout,
  /** The number of a document. */
  number: z.int().positive().optional(),
  n: z.int().positive(),
  at: z.iso.datetime(),
  text: ruleText,
});
export type CloudRule = z.infer<typeof cloudRule>;
export const cloudRules = z.strictObject({ digest, texts: cloudRule.array().max(1_100) });
export type CloudRules = z.infer<typeof cloudRules>;
