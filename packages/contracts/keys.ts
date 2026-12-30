import { z } from "zod";
import { computerKey, keyId, moment } from "./computers";
import { unseen } from "./requests";
import { level } from "./server";

/*
 * The keys of agents in the cloud (B105, ADR 0096), as a joined computer and the server speak of
 * them. The computer makes a key and sends the server its hash, so the key itself is in no message
 * between them.
 */

export { keyId } from "./computers";

/** What the server is called in an agent's app. Another name than Hub's on a computer has there. */
export const cloudServerName = "project-hub-cloud";

const bitsOf = (part: string, base: 10 | 16, most: number) => {
  const digits = base === 10 ? /^\d{1,3}$/ : /^[0-9a-f]{1,4}$/i;
  const value = digits.test(part) ? Number.parseInt(part, base) : Number.NaN;
  return value <= most ? BigInt(value) : undefined;
};
/** An address of the internet as a number, with how many bits it has. Undefined for any other text. */
function numberOf(text: string): { value: bigint; bits: 32 | 128 } | undefined {
  const joined = (parts: string[], base: 10 | 16, size: bigint, most: number) =>
    parts.reduce<bigint | undefined>((all, part) => {
      const one = bitsOf(part, base, most);
      return all === undefined || one === undefined ? undefined : (all << size) | one;
    }, 0n);
  const four = text.split(".");
  if (four.length === 4 && !text.includes(":")) {
    const value = joined(four, 10, 8n, 255);
    return value === undefined ? undefined : { value, bits: 32 };
  }
  // The older kind in the newer one's clothes, as some hosts write it.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(text)?.[1];
  if (mapped) return numberOf(mapped);
  const halves = text.split("::");
  if (halves.length > 2 || !text.includes(":")) return undefined;
  const [before = [], after = []] = halves.map((half) => (half ? half.split(":") : []));
  const missing = 8 - before.length - after.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return undefined;
  const value = joined([...before, ...Array(missing).fill("0"), ...after], 16, 16n, 0xffff);
  return value === undefined ? undefined : { value, bits: 128 };
}
const rangeOf = (text: string) => {
  const [, address = "", size = ""] = /^([0-9a-f.:]+)\/(\d{1,3})$/i.exec(text) ?? [];
  const from = numberOf(address);
  return from && Number(size) <= from.bits && Number(size) > 0
    ? { ...from, rest: BigInt(from.bits - Number(size)) }
    : undefined;
};
/** Whether an address is in one of these ranges. One that isn't an address is in none. */
export function isWithin(address: string | undefined, ranges: readonly string[]): boolean {
  const one = address === undefined ? undefined : numberOf(address);
  return ranges.some((text) => {
    const range = rangeOf(text);
    return (
      !!one && range?.bits === one.bits && range.value >> range.rest === one.value >> range.rest
    );
  });
}
/** Several addresses at once, such as 192.0.2.0/24. Never all there are. */
export const addressRange = z
  .string()
  .max(50)
  .refine((text) => rangeOf(text) !== undefined);

/** How an agent is called. It goes by this wherever Hub names it. */
export const agentName = z
  .string()
  .trim()
  .min(1)
  .max(50)
  .refine((name) => !unseen.test(name));
/** A name as people read it: whoever sees two that look alike takes them for one. */
export const plainName = (name: string) =>
  name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
/** A key itself, which only the owner's window and the agent ever have. */
export const keyText = z.string().regex(/^hub_[A-Za-z0-9_-]{43}$/);
/** SHA-256 of a key, as base64url. */
export const keyHash = z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
const projectId = z.string().min(1).max(200);
export const eachOnce = (all: readonly string[]) => new Set(all).size === all.length;
/** So many projects a key can be for. */
export const mostProjects = 50;
export const projectIds = projectId.array().min(1).max(mostProjects).refine(eachOnce);
const about = {
  name: agentName,
  level,
  /** The projects it is for, by ID. It finds nothing of any other. */
  projects: projectIds,
  /** When it ends by itself, in milliseconds. */
  ends: moment,
  /** The only addresses it works from, where the owner chose some. */
  addresses: addressRange.array().min(1).max(20).optional(),
};
export const newKey = z.strictObject({
  hash: keyHash,
  ...about,
  /** The key that ends in the same step, whose name this one can have. */
  replaces: keyId.optional(),
});
export type NewKey = z.infer<typeof newKey>;
export const endingKey = z.strictObject({ id: keyId });
/** The projects that a key gets and loses. */
export const projectChange = {
  add: projectId.array().max(mostProjects).refine(eachOnce),
  remove: projectId.array().max(mostProjects).refine(eachOnce),
};
type Change = { add: readonly string[]; remove: readonly string[] };
export const changesSome = ({ add, remove }: Change) =>
  add.length + remove.length > 0 && !add.some((id) => remove.includes(id));
/**
 * What changes about the projects of a key (PH-181), and not what they all are then: so another
 * computer's change at the same moment stays, and the same one sent twice is one.
 */
export const changingKey = z.strictObject({ id: keyId, ...projectChange }).refine(changesSome);
export type ChangingKey = z.infer<typeof changingKey>;
/** A key as the server lists it. */
export const agentKey = z.strictObject({
  id: keyId,
  ...about,
  made: moment,
  /** The computer that made it. */
  by: computerKey,
  ended: moment.optional(),
  endedBy: computerKey.optional(),
  /** When an agent last came with it, to within a minute. */
  last: moment.optional(),
});
export type AgentKey = z.infer<typeof agentKey>;
const when = z.strictObject({ at: moment, by: computerKey });
/** When a key last got a project and last lost it, by a computer's change. */
export const keyChange = z.strictObject({
  id: keyId,
  project: projectId,
  added: when.optional(),
  removed: when.optional(),
});
export type KeyChange = z.infer<typeof keyChange>;
/** The same with the last change that the owner knows of on this computer. */
export const knownChange = keyChange.extend({ seen: moment.optional() });
export type KnownChange = z.infer<typeof knownChange>;
export const lastChange = ({ added, removed }: KeyChange) =>
  Math.max(added?.at ?? 0, removed?.at ?? 0);
export const madeAnswer = z.strictObject({ ok: z.literal(true), id: keyId });
/** The projects the key has now, and what is known of the ones that the change named. */
export const changedAnswer = z.strictObject({
  ok: z.literal(true),
  projects: projectIds,
  changes: keyChange.array().max(2 * mostProjects),
});
/**
 * `changes` comes from a server that can change the projects of a key, and only to a computer that
 * asks for them, since a Hub from before that takes no answer with more in it than it knows.
 */
export const keysAnswer = z.strictObject({
  ok: z.literal(true),
  keys: agentKey.array().max(500),
  changes: keyChange.array().max(10_000).optional(),
});
/** Where a computer asks for the keys with their changes. An older server gives the keys alone. */
export const keysPath = "/v1/keys?changes=1";
/** The projects that are on the server, by ID. */
export const projectsAnswer = z.strictObject({
  ok: z.literal(true),
  projects: projectId.array().max(10_000),
});
