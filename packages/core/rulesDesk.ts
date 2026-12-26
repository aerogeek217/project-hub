import {
  type RuleAbout,
  type RuleEntry,
  type RuleRole,
  type RuleShown,
  type RulesResult,
  type RulesState,
  type RulesWrite,
  rulesRequest,
} from "../contracts/rules";
import {
  aboutKey,
  digestText,
  isEmpty,
  isSet,
  type RuleRecord,
  RulesRefused,
  type RulesView,
  rulesIn,
  suggestedText,
  waitingSuggestions,
} from "./rules";
import { type RulesNow, type RulesReader, rulesNow, type Unapproved } from "./rulesText";

/**
 * What the owner's window reads and does with the rules for agents, and which of them the owner has
 * approved on this computer (B156, PH-67, ADR 0080). Hub sends agents nothing else. Pure: the files
 * and the digest come from outside.
 */

/** The digest of each text and mark that counts, by what it is about. There is only ever the newest. */
export type Approvals = Record<string, string>;
type Digest = (text: string) => string;

/** What an agent would get of a text: nothing, when it is put away or has no word in it. */
const counting = ({ now, away }: RuleRecord, digest: Digest) =>
  away || (isSet(now.text) && isEmpty(now.text)) ? null : digest(digestText(now.about, now.text));
const roleDigest = (role: RuleRole, document: string, digest: Digest) =>
  digest(JSON.stringify(["role", role, document]));
const countingIn = (view: RulesView, digest: Digest) =>
  new Map([
    ...[...view.texts].map(([key, record]) => [key, counting(record, digest)] as const),
    // Which document is the message for whom is the owner's word as well, and approved like a text.
    ...[...view.roles].map(
      ([role, document]) => [`role:${role}`, roleDigest(role, document, digest)] as const,
    ),
  ]);
/** What is in Hub's data and not approved, or approved and no longer there, by what it is about. */
function odd(view: RulesView, approvals: Approvals, digest: Digest) {
  const now = countingIn(view, digest);
  const keys = new Set([...now.keys(), ...Object.keys(approvals)]);
  return new Map(
    [...keys].flatMap((key) => {
      const has = now.get(key) ?? null;
      const known = Object.hasOwn(approvals, key) ? approvals[key] : null;
      return known === has ? [] : [[key, has] as const];
    }),
  );
}
/** Whether a text may not be sent. `document` alone asks after any of the documents. */
export function unapprovedIn(view: RulesView, approvals: Approvals, digest: Digest): Unapproved {
  return among(new Set(odd(view, approvals, digest).keys()));
}
function among(keys: ReadonlySet<string>): Unapproved {
  const documents = [...keys].some((key) => key.startsWith("document:"));
  return (key) => (key === "document" ? documents : keys.has(key));
}
/** What an agent would get, from what the page has. It is worked out as it is for agents. */
export function rulesFrom({ texts, missing }: RulesState, reader: RulesReader): RulesNow {
  const view: RulesView = {
    ...{ texts: new Map(), suggestions: new Map(), roles: new Map(), last: new Map() },
  };
  const waits = new Set(missing);
  for (const { about, number, n, at, text, away, waits: waiting } of texts) {
    const now = { type: "version", id: "", by: "Owner", about, n, at, text } as const;
    const more = { ...(number ? { number } : {}), ...(away ? { away } : {}) };
    view.texts.set(aboutKey(about), { about, versions: [now], now, ...more });
    if (waiting) waits.add(aboutKey(about));
  }
  return rulesNow(view, reader, among(waits));
}

/** The project a key is about, when it is about one. */
const projectIn = (key: string) =>
  key.startsWith("project:") ? key.slice("project:".length) : undefined;
/** The agent whose suggestion the text that counts was, if it was one. */
function suggestedBy(view: RulesView, { versions, now }: RuleRecord): RuleShown["suggested"] {
  // A version the owner went back to is by whoever wrote it then.
  let one: typeof now | undefined = now;
  while (one?.again !== undefined) {
    const { again, n }: typeof now = one;
    one = again < n ? versions.find((other) => other.n === again) : undefined;
  }
  const suggested = one?.from === undefined ? undefined : view.suggestions.get(one.from);
  if (!suggested) return undefined;
  const { entry, answer } = suggested;
  return { by: entry.by, ...(answer?.outcome === "changed" ? { edited: true as const } : {}) };
}
/**
 * What has yet to be confirmed, all of it: each text and mark with its digest, or null for one that
 * isn't there any more. The owner's yes counts for exactly this.
 */
export const seenIn = ({ texts, roles, missing }: RulesState) => [
  ...texts.flatMap(({ about, digest, waits }) => (waits ? [{ key: aboutKey(about), digest }] : [])),
  ...roles.flatMap(({ role, digest, waits }) => (waits ? [{ key: `role:${role}`, digest }] : [])),
  ...missing.map((key) => ({ key, digest: null })),
];
/**
 * Whether a yes to a suggestion has to wait: a text that it changes, or one that agents would get
 * beside it, isn't confirmed. The owner would say yes to words that nobody showed them.
 */
export function yesWaits(state: RulesState, about: RuleAbout) {
  const now = rulesFrom(state, about.kind === "project" ? { project: { id: about.project } } : {});
  return now.state === "waits" || !!now.ownWaits;
}

export function rulesState(
  view: RulesView,
  approvals: Approvals,
  digest: Digest,
  /** A project that is out of Hub: the page shows nothing of it until it is back. */
  hides: (project: string) => boolean,
): RulesState {
  const keys = odd(view, approvals, digest);
  const shows = ({ about }: Pick<RuleRecord, "about">) =>
    about.kind !== "project" || !hides(about.project);
  const texts = [...view.texts.values()].filter(shows).map((record): RuleShown => {
    const { about, number, now, versions, away } = record;
    const suggested = suggestedBy(view, record);
    return {
      about,
      ...(number === undefined ? {} : { number }),
      ...{ n: now.n, at: now.at, text: now.text },
      versions: versions
        .map(({ n, at, from, again }) => ({
          ...{ n, at },
          ...(from ? { from } : {}),
          ...(again === undefined ? {} : { again }),
        }))
        .reverse(),
      ...(away ? { away } : {}),
      ...(keys.get(aboutKey(about)) ? { waits: true as const } : {}),
      ...(suggested ? { suggested } : {}),
      digest: digest(digestText(about, now.text)),
    };
  });
  return {
    texts,
    roles: [...view.roles].map(([role, document]) => ({
      ...{ role, document },
      ...(keys.has(`role:${role}`) ? { waits: true as const } : {}),
      digest: roleDigest(role, document, digest),
    })),
    suggestions: waitingSuggestions(view)
      .filter(shows)
      .map((entry) => {
        const { id, at, by, only, about, base, why } = entry;
        const access = only === undefined ? {} : { only };
        return { id, at, by, ...access, about, base, text: suggestedText(view, entry), why };
      }),
    missing: [...keys].flatMap(([key, has]) => {
      const project = projectIn(key);
      return has === null && (project === undefined || !hides(project)) ? [key] : [];
    }),
  };
}

export type RulesPlace = {
  entries: () => readonly RuleEntry[];
  /** Saves a write. `before` hears of the journal with it in, before it is kept, and may fail. */
  save: (cmd: RulesWrite, before: (after: readonly RuleEntry[]) => void) => { hidden: number };
  approvals: { read: () => Approvals; write: (next: Approvals) => void };
  hides: (project: string) => boolean;
  digest: Digest;
};
export function answerRules(input: unknown, place: RulesPlace): RulesResult {
  const { digest, approvals } = place;
  const view = () => rulesIn(place.entries());
  const state = () => rulesState(view(), approvals.read(), digest, place.hides);
  const parsed = rulesRequest.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const cmd = parsed.data;
  if (cmd.type === "read") return { ok: true, state: state() };
  if (cmd.type === "version") {
    const found = view()
      .texts.get(aboutKey(cmd.about))
      ?.versions.find(({ n }) => n === cmd.n);
    if (!found) return { ok: false, reason: "invalid", state: state() };
    const { about, n, at, text } = found;
    return { ok: true, state: state(), version: { about, n, at, text } };
  }
  try {
    if (cmd.type === "use") {
      use(view(), cmd.seen, place);
      return { ok: true, state: state() };
    }
    const from =
      cmd.type === "save" ? cmd.from : cmd.type === "answer" && cmd.approve && cmd.suggestion;
    const yes = from ? view().suggestions.get(from) : undefined;
    if (yes && !yes.answer && yesWaits(state(), yes.entry.about))
      throw new RulesRefused("unconfirmed");
    if (cmd.type === "undo" && comesBack(cmd.answer, place)) throw new RulesRefused("unconfirmed");
    return { ok: true, ...saved(cmd, place), state: state() };
  } catch (error) {
    const reason = error instanceof RulesRefused ? error.reason : "storage";
    return { ok: false, reason, state: state() };
  }
}

/**
 * Whether taking back an answer would have agents read text that the owner has yet to confirm here:
 * the one from before a yes counts again (B166).
 */
function comesBack(answer: string, { entries, approvals, digest, hides }: RulesPlace) {
  const view = rulesIn(entries());
  const found = [...view.suggestions.values()].find((one) => one.answer?.id === answer);
  if (!found || found.answer?.outcome === "kept") return false;
  return yesWaits(rulesState(view, approvals.read(), digest, hides), found.entry.about);
}
/**
 * The owner confirms what came from elsewhere. It counts for exactly what they were shown: when one
 * of it is another by now, or there is more or less of it, nothing is confirmed.
 */
function use(
  view: RulesView,
  seen: readonly { key: string; digest: string | null }[],
  { digest, approvals, hides }: RulesPlace,
) {
  const had = approvals.read();
  const waits = [...odd(view, had, digest)].filter(([key]) => {
    const project = projectIn(key);
    return project === undefined || !hides(project);
  });
  const shown = new Map(seen.map((one) => [one.key, one.digest]));
  if (shown.size !== waits.length || waits.some(([key, has]) => shown.get(key) !== has))
    throw new RulesRefused("changed");
  approvals.write(replaced(had, waits));
}
function replaced(had: Approvals, changed: readonly (readonly [string, string | null])[]) {
  const next = { ...had };
  for (const [key, has] of changed)
    if (has === null) delete next[key];
    else next[key] = has;
  return next;
}
/**
 * Saves a write of the owner's, and with it what they approved. The digest is written first and in
 * place of the old one. So the text from before never counts beside the new one, and whatever stops
 * Hub in between, the worst is that the owner confirms their own text once more.
 */
function saved(cmd: RulesWrite, { entries, save, approvals, digest }: RulesPlace) {
  const had = approvals.read();
  const was = countingIn(rulesIn(entries()), digest);
  let written = false;
  try {
    return save(cmd, (after) => {
      const is = countingIn(rulesIn(after), digest);
      // A mark that was taken off is in the first and not in the second.
      const changed = [...new Set([...was.keys(), ...is.keys()])].flatMap((key) => {
        const has = is.get(key) ?? null;
        return has === (was.get(key) ?? null) ? [] : [[key, has] as const];
      });
      if (!changed.length) return;
      approvals.write(replaced(had, changed));
      written = true;
    });
  } catch (error) {
    if (written) quietly(() => approvals.write(had));
    throw error;
  }
}
function quietly(run: () => void) {
  try {
    run();
  } catch {
    // Then the text that is still there waits for the owner to confirm it.
  }
}
