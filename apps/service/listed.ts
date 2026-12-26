import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

type Json = Record<string, unknown>;
/**
 * What a program needs to call a tool right, and no more (B161, ADR 0083). An agent reads this for
 * every tool before it does anything, so what is the same everywhere or can't be read is left out:
 * the dialect, patterns, bounds that hardly anything reaches, and that no other field is taken. Hub
 * checks all of that itself, and says in `why` what is wrong.
 */
const same = new Set([
  ...["$schema", "pattern", "additionalProperties", "exclusiveMinimum", "minimum", "maximum"],
  ...["minItems", "maxItems", "minLength"],
]);
/** The limit of a path, a name or words to look for, which nobody makes that long. */
const unreached = 200;
function brief(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(brief);
  if (!value || typeof value !== "object") return value;
  const kept = Object.entries(value).filter(
    ([key, one]) =>
      !same.has(key) &&
      !(key === "maxLength" && (Number(one) === unreached || Number(one) >= 4_000)),
  );
  const made: Json = Object.fromEntries(kept.map(([key, one]) => [key, brief(one)]));
  if (!Array.isArray(made.anyOf)) return made;
  // An ID is a text like any other, so beside a key it says nothing more.
  const text = made.anyOf.some((one) => isDeepStrictEqual(one, { type: "string" }));
  const each = made.anyOf.filter(
    (one, i, all) =>
      (!text || !Reflect.has(one, "format")) &&
      all.findIndex((other) => isDeepStrictEqual(other, one)) === i,
  );
  const { anyOf: _all, ...rest } = made;
  return each.length > 1 ? { ...rest, anyOf: each } : Object.assign(rest, each[0]);
}
/** A tool's input as programs list it. */
export const listed = (schema: z.ZodType) => brief(z.toJSONSchema(schema)) as Json;
