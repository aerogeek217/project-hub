/*
 * Why a call was refused that isn't in the form Hub takes (B161, ADR 0083). The list of tools gives
 * agents only what they need to call one right, so what it leaves out is said here, once it matters.
 * Pure, and in no words but Hub's own: of the agent's text only the names of its fields.
 */

type Issue = {
  code?: string | undefined;
  message: string;
  path: PropertyKey[];
  expected?: unknown;
  origin?: unknown;
  maximum?: unknown;
  minimum?: unknown;
  /** Whether the limit itself is allowed too. */
  inclusive?: unknown;
  format?: unknown;
  keys?: string[];
  values?: unknown[];
  options?: unknown[];
};
export type Wrong = { issues: Issue[] };

const listed = (all: readonly string[], last = "and") =>
  all.length > 1 ? `${all.slice(0, -1).join(", ")} ${last} ${all.at(-1)}` : (all[0] ?? "");
/** A field's name reads like one. Any other text of an agent's isn't given back. */
const name = (key: string) => /^[\w.-]{1,40}$/.test(key);
const named = (key: string) => (name(key) ? key : "a field Hub doesn't know");
/** Where it is, as one would write it: `images[1].name`. */
const at = (path: PropertyKey[]) =>
  path.reduce<string>(
    (all, step) =>
      typeof step === "number"
        ? `${all}[${step}]`
        : `${all}${all ? "." : ""}${named(String(step))}`,
    "",
  );
const count = (n: unknown) => Number(n).toLocaleString("en-US");
const kinds: Record<string, string> = {
  string: "text",
  int: "a whole number",
  number: "a number",
  boolean: "true or false",
  array: "a list",
  object: "an object",
  record: "an object",
};
const inside = (value: unknown, path: PropertyKey[]) =>
  path.reduce<unknown>(
    (all, step) => (all as Record<PropertyKey, unknown> | null | undefined)?.[step],
    value,
  );
/** So many of one call's mistakes are named. */
const namedMost = 5;
/** So many of what a field can be are named. Where there are more, `schema` has them. */
const optionsMost = 12;
/** Zod's own words, for a rule that has none of Hub's. */
const unsaid = /^Invalid /;

/** What can be seen of why a text or a list was refused by a rule that has no words of its own. */
function odd(value: unknown): string {
  if (typeof value === "string") {
    if (/[\r\n]/.test(value)) return "has to be on one line";
    if (/[\p{Cc}\p{Cf}]/u.test(value)) return "has hidden characters, such as a tab";
  }
  if (Array.isArray(value) && new Set(value.map((one) => JSON.stringify(one))).size < value.length)
    return "has something in it twice";
  return "isn't in the form Hub takes";
}

/** What is wrong with one field, in one sentence. */
function says(issue: Issue, value: unknown): string {
  const where = at(issue.path) || "This";
  // One that was left out, or that Hub doesn't know, of what decides which other fields there are.
  if (issue.options?.length)
    return issue.options.length > optionsMost
      ? `Hub doesn't know this ${where}.`
      : `${where} has to be ${listed(issue.options.map(String), "or")}.`;
  const size = typeof value === "string" || Array.isArray(value) ? value.length : undefined;
  const of = (n: unknown) =>
    issue.origin === "array" ? `${count(n)} entries` : `${count(n)} characters`;
  switch (issue.code) {
    case "invalid_type":
      return `${where} has to be ${kinds[String(issue.expected)] ?? "something else"}.`;
    case "too_big":
      return size === undefined
        ? `${where} can be ${count(issue.maximum)} at most.`
        : `${where} has at most ${of(issue.maximum)}, and yours has ${count(size)}.`;
    case "too_small":
      return size === undefined
        ? // Such a number is always a whole one here.
          `${where} has to be ${count(Number(issue.minimum) + (issue.inclusive === false ? 1 : 0))} or more.`
        : `${where} is empty.`;
    case "invalid_value":
      return `${where} has to be ${listed((issue.values ?? []).map(String), "or")}.`;
    case "invalid_format":
    case "invalid_union":
    case "custom":
      if (issue.format === "uuid") return `${where} has to be a UUID.`;
      // These are Hub's own, but for the few that have none.
      return unsaid.test(issue.message)
        ? `${where} ${odd(value)}.`
        : /[.!?]$/.test(issue.message)
          ? issue.message
          : `${issue.message}.`;
    default:
      return `${where} ${odd(value)}.`;
  }
}

/** `takes` are the fields there are, for a call that has one more. */
export function wrongInput({ issues }: Wrong, input: unknown, takes?: readonly string[]): string {
  const said: string[] = [];
  const missing = issues.filter(
    ({ code, path }) =>
      code !== "unrecognized_keys" && path.length && inside(input, path) === undefined,
  );
  if (missing.length) {
    const names = missing.slice(0, namedMost).map(({ path }) => at(path));
    said.push(`${listed(names)} ${names.length > 1 ? "are" : "is"} missing.`);
    for (const one of missing) if (one.options?.length) said.push(says(one, undefined));
  }
  const extra = issues.find(({ code }) => code === "unrecognized_keys");
  if (extra) {
    const names = listed((extra.keys ?? []).filter(name).slice(0, namedMost), "or");
    const where = at(extra.path);
    said.push(
      `Hub doesn't take ${names || "one of these fields"} ${where ? `in ${where}` : "here"}.`,
    );
    if (!where && takes?.length) said.push(`It takes ${listed(takes)}.`);
  }
  const [first] = issues;
  if (!said.length)
    said.push(first ? says(first, inside(input, first.path)) : "This isn't in the form Hub takes.");
  // The one number that an agent can't choose, and that some made up.
  if (issues.some(({ path }) => path.at(-1) === "expectedRevision"))
    said.push("expectedRevision is the project's revision, from the last reply that gave one.");
  return said.join(" ");
}
