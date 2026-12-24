import {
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

/**
 * The digests of what counts, by what it is about, or null where nothing does. There are two of a
 * kind only while one is being replaced, so that a stop in between leaves the owner's rules in force.
 */
export type Approvals = Record<string, (string | null)[]>;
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
      const known = Object.hasOwn(approvals, key) ? approvals[key] : undefined;
      return (known ?? [null]).includes(has) ? [] : [[key, has] as const];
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
  const view: RulesView = { texts: new Map(), suggestions: new Map(), roles: new Map() };
  const waits = new Set(missing);
  for (const { about, number, n, at, text, away, waits: waiting } of texts) {
    const now = { type: "version", id: "", by: "Owner", about, n, at, text } as const;
    const more = { ...(number ? { number } : {}), ...(away ? { away } : {}) };
    view.texts.set(aboutKey(about), { about, versions: [now], now, ...more });
    if (waiting) waits.add(aboutKey(about));
  }
  return rulesNow(view, reader, among(waits));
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
        const { id, at, by, about, base, why } = entry;
        return { id, at, by, about, base, text: suggestedText(view, entry), why };
      }),
    missing: [...keys].flatMap(([key, has]) => {
      const project = key.startsWith("project:") ? key.slice("project:".length) : undefined;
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
    return { ok: true, ...saved(cmd, place), state: state() };
  } catch (error) {
    const reason = error instanceof RulesRefused ? error.reason : "storage";
    return { ok: false, reason, state: state() };
  }
}

/** The owner confirms what came from elsewhere, as far as they were shown it. */
function use(view: RulesView, seen: readonly string[], { digest, approvals, hides }: RulesPlace) {
  const had = approvals.read();
  const next = { ...had };
  for (const [key, has] of odd(view, had, digest)) {
    const about = view.texts.get(key)?.about;
    if (about?.kind === "project" && hides(about.project)) continue;
    if (has === null) delete next[key];
    else if (seen.includes(has)) next[key] = [has];
    else throw new RulesRefused("changed");
  }
  approvals.write(next);
}
/**
 * Saves a write of the owner's, and with it what they approved. The digest is written first and next
 * to the old one. So whatever stops Hub in between, what the owner last saved is sent, and nothing
 * else is.
 */
function saved(cmd: RulesWrite, { entries, save, approvals, digest }: RulesPlace) {
  const had = approvals.read();
  const was = countingIn(rulesIn(entries()), digest);
  const changed = new Map<string, string | null>();
  let written = false;
  try {
    const { hidden } = save(cmd, (after) => {
      for (const [key, has] of countingIn(rulesIn(after), digest))
        if (has !== (was.get(key) ?? null)) changed.set(key, has);
      if (!changed.size) return;
      const next = { ...had };
      for (const [key, has] of changed) next[key] = [...(had[key] ?? [null]), has].slice(-4);
      approvals.write(next);
      written = true;
    });
    if (written) settle(had, changed, approvals);
    return { hidden };
  } catch (error) {
    if (written) quietly(() => approvals.write(had));
    throw error;
  }
}
function settle(
  had: Approvals,
  changed: ReadonlyMap<string, string | null>,
  approvals: RulesPlace["approvals"],
) {
  const next = { ...had };
  for (const [key, has] of changed)
    if (has === null) delete next[key];
    else next[key] = [has];
  // The write is kept by now. With both digests in the file it counts just the same.
  quietly(() => approvals.write(next));
}
function quietly(run: () => void) {
  try {
    run();
  } catch {
    // Said above, where it is called.
  }
}
