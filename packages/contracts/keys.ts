import { z } from "zod";
import { computerKey, moment } from "./computers";
import { unseen } from "./requests";
import { level } from "./server";

/*
 * The keys of agents in the cloud (B105, ADR 0096), as a joined computer and the server speak of
 * them. The computer makes a key and sends the server its hash, so the key itself is in no message
 * between them.
 */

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
export const keyId = z.string().regex(/^key-[0-9a-f-]{36}$/);
/** A key itself, which only the owner's window and the agent ever have. */
export const keyText = z.string().regex(/^hub_[A-Za-z0-9_-]{43}$/);
/** SHA-256 of a key, as base64url. */
export const keyHash = z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
export const projectIds = z
  .string()
  .min(1)
  .max(200)
  .array()
  .min(1)
  .max(50)
  .refine((all) => new Set(all).size === all.length);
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
export const madeAnswer = z.strictObject({ ok: z.literal(true), id: keyId });
export const keysAnswer = z.strictObject({ ok: z.literal(true), keys: agentKey.array().max(500) });
/** The projects that are on the server, by ID. */
export const projectsAnswer = z.strictObject({
  ok: z.literal(true),
  projects: z.string().min(1).max(200).array().max(10_000),
});
