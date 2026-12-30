import {
  type RuleAbout,
  type RuleAnswer,
  type RuleDocument,
  type RuleEntry,
  type RuleRole,
  type RuleSet,
  type RuleSuggestion,
  type RulesWrite,
  type RuleText,
  type RuleVersion,
  ruleDocument,
  ruleEntry,
  ruleLimits,
  ruleParts,
  ruleSet,
  type SuggestRules,
} from "../contracts/rules";
import { fold } from "./discussions";
import { hiddenCount, withoutHidden } from "./hiddenText";

/**
 * What counts now of the owner's rules and documents, and what a write adds (B156, PH-67, ADR
 * 0080). It reads a journal that only grows. The owner's writes and an agent's suggestion are two
 * functions, so that no command of an agent's can come out as a version. Pure.
 */

/** Why a write was refused: a word for the page, and `why` in a sentence for an agent. */
export class RulesRefused extends Error {
  constructor(
    readonly reason: "invalid" | "changed" | "answered" | "limited" | "unconfirmed",
    readonly why?: string,
  ) {
    super(why ?? reason);
  }
}

export const aboutKey = (about: RuleAbout) =>
  about.kind === "shared"
    ? "shared"
    : about.kind === "project"
      ? `project:${about.project}`
      : `document:${about.document}`;
/** What is approved: a text, and what it is for. The same words for something else are not. */
export const digestText = (about: RuleAbout, text: RuleText) =>
  JSON.stringify([
    aboutKey(about),
    isSet(text) ? ruleParts.map((part) => text[part]) : [text.title, text.when, text.body],
  ]);

export const isSet = (text: RuleText): text is RuleSet => "never" in text;
export const noRules = (): RuleSet => ({ never: "", ask: "", may: "", also: "" });
export const isEmpty = (set: RuleSet) => ruleParts.every((part) => !set[part].trim());
/** The characters of the four parts together, which is what is limited. */
export const lengthOf = (set: RuleSet) =>
  ruleParts.reduce((sum, part) => sum + set[part].length, 0);
export const limitOf = (about: RuleAbout) =>
  about.kind === "shared" ? ruleLimits.shared : ruleLimits.project;

/** The text as it is saved: without hidden characters and without blank ends. */
export function cleaned(text: RuleText): { text: RuleText; hidden: number } {
  const parts = Object.entries(text);
  return {
    text: Object.fromEntries(
      parts.map(([name, value]) => [name, withoutHidden(value).trim()]),
    ) as RuleText,
    hidden: parts.reduce((sum, [, value]) => sum + hiddenCount(value), 0),
  };
}
const same = (about: RuleAbout, a: RuleText, b: RuleText) =>
  digestText(about, a) === digestText(about, b);

export type RuleRecord = {
  about: RuleAbout;
  /** A document's number, which it keeps. */
  number?: number;
  /** The oldest first. */
  versions: RuleVersion[];
  now: RuleVersion;
  /** Since when the owner has put a document away. */
  away?: string;
};
export type Suggested = { entry: RuleSuggestion; answer?: RuleAnswer };
export type RulesView = {
  texts: Map<string, RuleRecord>;
  suggestions: Map<string, Suggested>;
  /** The document that is the owner's message for one of the three. */
  roles: Map<RuleRole, string>;
  /** The highest number a text has had, also of a version that was taken back since. */
  last: Map<string, number>;
};
/** What an answer to a suggestion wrote, by the suggestion and the version it made. */
const madeBy = (suggestion: string | undefined, n: number | undefined) => `${suggestion}:${n}`;
export function rulesIn(entries: readonly RuleEntry[]): RulesView {
  const texts: RulesView["texts"] = new Map();
  const suggestions: RulesView["suggestions"] = new Map();
  const roles: RulesView["roles"] = new Map();
  const last: RulesView["last"] = new Map();
  const undone = new Set(entries.flatMap((e) => (e.type === "undo" ? [e.answer] : [])));
  const gone = new Set(
    entries.flatMap((e) =>
      e.type === "answer" && undone.has(e.id) ? [madeBy(e.suggestion, e.n)] : [],
    ),
  );
  const numbers = new Map<string, number>();
  for (const entry of entries) {
    if (entry.type === "version") {
      const key = aboutKey(entry.about);
      last.set(key, entry.n);
      // Its number is never given to another text, so agents can tell the two apart.
      if (entry.about.kind === "document" && !numbers.has(key)) numbers.set(key, numbers.size + 1);
      if (entry.from && gone.has(madeBy(entry.from, entry.n))) continue;
      const had = texts.get(key);
      const number = numbers.get(key);
      if (had) {
        had.versions.push(entry);
        had.now = entry;
      } else
        texts.set(key, {
          about: entry.about,
          ...(number === undefined ? {} : { number }),
          versions: [entry],
          now: entry,
        });
    } else if (entry.type === "shelf") {
      const record = texts.get(aboutKey({ kind: "document", document: entry.document }));
      if (!record) continue;
      if (entry.away) record.away = entry.at;
      else delete record.away;
    } else if (entry.type === "role") {
      if (entry.document === undefined) roles.delete(entry.role);
      else roles.set(entry.role, entry.document);
    } else if (entry.type === "suggestion") suggestions.set(entry.id, { entry });
    else if (entry.type === "answer" && !undone.has(entry.id)) {
      const suggested = suggestions.get(entry.suggestion);
      if (suggested) suggested.answer = entry;
    }
  }
  return { texts, suggestions, roles, last };
}
/** Whom a document is the owner's message for. */
export const roleOf = ({ roles }: RulesView, document: string) =>
  [...roles].find(([, one]) => one === document)?.[0];
export const versionOf = (view: RulesView, about: RuleAbout) =>
  view.texts.get(aboutKey(about))?.now.n ?? 0;
/** The documents agents get, by number. */
export const documentsIn = (view: RulesView) =>
  [...view.texts.values()].filter((one) => one.about.kind === "document" && !one.away);
const waitingIn = (view: RulesView) =>
  [...view.suggestions.values()].filter(({ answer }) => !answer).map(({ entry }) => entry);

export { waitingIn as waitingSuggestions };

/** Whether an agent has suggested a change to a version, and so read it and gone on from it (B166). */
export const goneOn = (view: RulesView, { about, n }: Pick<RuleVersion, "about" | "n">) =>
  waitingIn(view).find((one) => one.base === n && aboutKey(one.about) === aboutKey(about));

/** A text written on top of `read`, put on what it says by now: what the writer left alone stays as it is. */
export function onNow(read: RuleText, written: RuleText, now: RuleText): RuleText {
  const was: Record<string, string> = read;
  const changed = Object.entries(written).filter(([name, value]) => value !== was[name]);
  return { ...now, ...Object.fromEntries(changed) } as RuleText;
}
/**
 * What a yes to a suggestion makes of the text. The agent changed parts of the version it had read.
 * What the owner has written since in the others stays, so a late yes takes nothing of theirs back.
 */
export function suggestedText(
  view: RulesView,
  { about, base, text }: Pick<RuleSuggestion, "about" | "base" | "text">,
): RuleText {
  const record = view.texts.get(aboutKey(about));
  const read = record?.versions.find(({ n }) => n === base)?.text;
  return !record || !read || record.now.n === base ? text : onNow(read, text, record.now.text);
}

/** What fits: the right kind of text for what it is about, within its length. */
function checked(about: RuleAbout, text: RuleText): RuleText {
  const parsed = (about.kind === "document" ? ruleDocument : ruleSet).safeParse(text);
  if (!parsed.success) throw new RulesRefused("invalid", wrongText(about, text));
  const set = parsed.data;
  if (isSet(set) && lengthOf(set) > limitOf(about))
    throw new RulesRefused("invalid", wrongText(about, set));
  return set;
}
/** What is wrong with a text, in words an agent can act on. */
function wrongText(about: RuleAbout, text: RuleText) {
  const count = (n: number) => n.toLocaleString("en-US");
  if (isSet(text))
    return `The four parts together can have ${count(limitOf(about))} characters, and these have ${count(lengthOf(text))}. Longer text belongs in a document.`;
  const { title, when, body } = text;
  if (!title.trim() || !when.trim() || !body.trim())
    return "A document needs a title, one line in when that says when to read it, and a body.";
  return `A document has a title of up to ${ruleLimits.title} characters, when in one line of up to ${ruleLimits.when}, and a body of up to ${count(ruleLimits.body)}. This has ${count(title.length)}, ${count(when.length)} and ${count(body.length)}.`;
}

type Now = { now: Date; id: () => string };
/**
 * What a write of the owner's adds to the journal, and how many hidden characters it leaves out.
 * Nobody else's write comes here: the function takes no name, because there is none to give.
 */
export function applyRules(
  entries: readonly RuleEntry[],
  cmd: RulesWrite,
  { now, id }: Now,
): { added: RuleEntry[]; hidden: number } {
  const view = rulesIn(entries);
  const stamp = { at: now.toISOString(), by: "Owner" as const };
  const room = () => {
    if (documentsIn(view).length >= ruleLimits.documents) throw new RulesRefused("limited");
  };
  const waiting = (suggestion: string) => {
    const found = view.suggestions.get(suggestion);
    if (!found) throw new RulesRefused("invalid");
    if (found.answer) throw new RulesRefused("answered");
    return found.entry;
  };
  const noteOf = (note = "") => {
    const kept = withoutHidden(note).trim();
    return kept ? { note: kept } : {};
  };

  /** A document is the message for one of the three at most, and each has one document at most. */
  const marked = (document: string, role: RuleRole | null, own: string): RuleEntry[] => {
    const had = roleOf(view, document);
    if ((had ?? null) === role) return [];
    const mark = { type: "role" as const, ...stamp };
    const off = had && { ...mark, id: role ? id() : own, role: had };
    return [...(off ? [off] : []), ...(role ? [{ ...mark, id: own, role, document }] : [])];
  };

  if (cmd.type === "undo") {
    const given = entries.find(({ id }) => id === cmd.answer);
    // A text that the owner saved in their own words has its earlier versions to go back to.
    if (given?.type !== "answer" || given.outcome === "changed") throw new RulesRefused("invalid");
    // Another window was faster.
    if (entries.some((e) => e.type === "undo" && e.answer === given.id))
      return { added: [], hidden: 0 };
    const { about } = view.suggestions.get(given.suggestion)?.entry ?? {};
    const record = about && view.texts.get(aboutKey(about));
    const made = record?.versions.find(({ n, from }) => n === given.n && from === given.suggestion);
    /** A document that is new with it goes, which it can't as the owner's message for someone. */
    const marked =
      about?.kind === "document" && record?.versions.length === 1 && roleOf(view, about.document);
    // What it made goes only while that is what counts, and nobody has gone on from it.
    const on = made && (record?.now !== made || marked || goneOn(view, made));
    if (on || record?.away) throw new RulesRefused("changed");
    const { requestId, answer } = cmd;
    return { added: [{ type: "undo", id: requestId, ...stamp, answer }], hidden: 0 };
  }
  if (cmd.type === "role") {
    const { document, role, requestId } = cmd;
    const record = view.texts.get(aboutKey({ kind: "document", document }));
    if (!record) throw new RulesRefused("invalid");
    if (record.away) throw new RulesRefused("changed");
    return { added: marked(document, role, requestId), hidden: 0 };
  }
  if (cmd.type === "shelve") {
    const record = view.texts.get(aboutKey({ kind: "document", document: cmd.document }));
    if (!record) throw new RulesRefused("invalid");
    if (!!record.away === cmd.away) return { added: [], hidden: 0 };
    if (!cmd.away) room();
    const { document, away } = cmd;
    const shelf: RuleEntry = { type: "shelf", id: cmd.requestId, ...stamp, document, away };
    // A change to a page that no agent gets any more has nothing left to change.
    const over = away
      ? waitingIn(view).filter((one) => aboutKey(one.about) === aboutKey(record.about))
      : [];
    return {
      added: [
        shelf,
        ...over.map(
          (one): RuleEntry => ({
            ...{ type: "answer", id: id(), ...stamp },
            ...{ suggestion: one.id, outcome: "kept" },
          }),
        ),
      ],
      hidden: 0,
    };
  }

  const suggested =
    cmd.type === "answer" ? waiting(cmd.suggestion) : cmd.from ? waiting(cmd.from) : undefined;
  const about = cmd.type === "answer" ? suggested?.about : cmd.about;
  if (!about || (suggested && aboutKey(suggested.about) !== aboutKey(about)))
    throw new RulesRefused("invalid");
  const answer = (outcome: RuleAnswer["outcome"], own: string, n?: number): RuleEntry[] =>
    suggested
      ? [
          {
            ...{ type: "answer", id: own, ...stamp, suggestion: suggested.id, outcome },
            ...(n === undefined ? {} : { n }),
            ...noteOf(cmd.note),
          },
        ]
      : [];
  if (cmd.type === "answer" && !cmd.approve)
    return { added: answer("kept", cmd.requestId), hidden: 0 };

  const record = view.texts.get(aboutKey(about));
  const last = record?.now.n ?? 0;
  if (cmd.read !== last) throw new RulesRefused("changed");
  if (record?.away) throw new RulesRefused("changed");
  const given = cmd.type === "save" ? cmd.text : suggested && suggestedText(view, suggested);
  if (!given) throw new RulesRefused("invalid");
  const clean = cleaned(given);
  const text = checked(about, clean.text);
  const again = cmd.type === "save" ? cmd.again : undefined;
  if (again !== undefined) {
    const was = record?.versions.find(({ n }) => n === again);
    if (!was || !same(about, was.text, text)) throw new RulesRefused("invalid");
  }
  // Saving what it says already is no change, so no agent has to read it again.
  const none = !record && isSet(text) && isEmpty(text);
  const role = cmd.type === "save" ? cmd.role : undefined;
  if (role !== undefined && about.kind !== "document") throw new RulesRefused("invalid");
  const marks = (own: string) =>
    role === undefined || about.kind !== "document" ? [] : marked(about.document, role, own);
  if (none || (record && same(about, record.now.text, text))) {
    const said = answer(
      ...([cmd.type === "answer" ? "approved" : "kept", cmd.requestId, last || undefined] as const),
    );
    return {
      added: [...said, ...marks(said.length ? id() : cmd.requestId)],
      hidden: clean.hidden,
    };
  }
  if (!record && about.kind === "document") room();
  const n = (view.last.get(aboutKey(about)) ?? 0) + 1;
  const approves = cmd.type === "answer";
  const version: RuleEntry = {
    ...{ type: "version", id: approves ? id() : cmd.requestId, ...stamp, about, n, text },
    ...(suggested ? { from: suggested.id } : {}),
    ...(again === undefined ? {} : { again }),
  };
  const asked = suggested && cleaned(suggestedText(view, suggested)).text;
  const own = asked && !approves && !same(about, asked, text);
  return {
    added: [
      version,
      ...answer(own ? "changed" : "approved", approves ? cmd.requestId : id(), n),
      ...marks(id()),
    ].map((entry) => ruleEntry.parse(entry)),
    hidden: clean.hidden,
  };
}

/** Who suggests: the name of its access, its session, and the one project that is for, if it is. */
export type Suggester = { name: string; session?: string | undefined; only?: string | undefined };
/** Whether a suggestion is of this access: the same name, for the same project or for all of them. */
const sameAccess = (one: Pick<RuleSuggestion, "by" | "only">, who: Suggester) =>
  fold(one.by) === fold(who.name) && one.only === who.only;
/** A document an agent names, by number or title, among those it can read. */
export function findDocument(view: RulesView, name: number | string) {
  const all = documentsIn(view);
  const number =
    typeof name === "number" ? name : /^\d{1,6}$/.test(name) ? Number(name) : undefined;
  const byNumber = all.find((one) => number !== undefined && one.number === number);
  if (byNumber || typeof name === "number") return byNumber;
  const titled = all.filter(
    ({ now }) => !isSet(now.text) && fold(now.text.title) === fold(name.trim()),
  );
  return titled.length === 1 ? titled[0] : undefined;
}
/** What an agent's suggestion adds: that alone. The owner answers it, and nothing changes before. */
export function suggestRule(
  entries: readonly RuleEntry[],
  { requestId, ...input }: Omit<SuggestRules, "projectId"> & { requestId: string },
  project: string | undefined,
  who: Suggester,
  now: Date,
): RuleSuggestion {
  const view = rulesIn(entries);
  const wrong = (why: string) => new RulesRefused("invalid", why);
  const inSet = ruleParts.filter((part) => input[part] !== undefined);
  const inDocument = (["title", "when", "body"] as const).filter((f) => input[f] !== undefined);
  let about: RuleAbout;
  let record: RuleRecord | undefined;
  if (input.of === "document") {
    if (inSet.length)
      throw wrong(`${inSet[0]} belongs to a set of rules. A document has title, when and body.`);
    record = input.document === undefined ? undefined : findDocument(view, input.document);
    if (input.document !== undefined && !record)
      throw wrong("There is no such document. rules lists them with their numbers.");
    about = record?.about ?? { kind: "document", document: requestId };
  } else {
    if (inDocument.length || input.document !== undefined)
      throw wrong(
        "title, when, body and document belong to a document. Rules have never, ask, may and also.",
      );
    if (input.of === "project" && project === undefined)
      throw wrong("Say which project with projectId.");
    about =
      input.of === "project" && project !== undefined
        ? { kind: "project", project }
        : { kind: "shared" };
    record = view.texts.get(aboutKey(about));
  }
  const base = record?.now.n ?? 0;
  if (input.version !== base)
    throw new RulesRefused(
      "changed",
      base
        ? `It's at version ${base} by now. Read it again with rules, and suggest a change to that.`
        : "There is no such text yet, so version is 0.",
    );
  const was =
    record?.now.text ?? (about.kind === "document" ? { title: "", when: "", body: "" } : noRules());
  const fields = Object.fromEntries(
    [...inSet, ...inDocument].map((name) => [name, (input[name] ?? "").replace(/\r\n/g, "\n")]),
  );
  const text = { ...was, ...fields } as RuleText;
  const clean = checked(about, cleaned(text).text);
  if (record ? same(about, record.now.text, clean) : isSet(clean) && isEmpty(clean))
    throw wrong("That's what it says already, so there is nothing to change.");
  const why = input.why.trim();
  if (!withoutHidden(why).trim() || why.length > ruleLimits.why)
    throw wrong(
      `Say in why, in up to ${ruleLimits.why} characters, what the change is good for. The owner reads it first.`,
    );
  const waiting = waitingIn(view);
  // Nothing here says a word of what others have suggested.
  const own = waiting.filter((one) => sameAccess(one, who));
  if (own.some((one) => same(about, cleaned(one.text).text, clean) && one.base === base))
    throw wrong("The same change of yours waits for the owner already.");
  if (waiting.length >= ruleLimits.waiting)
    throw new RulesRefused("limited", "Hub can't take a suggestion right now. Try again later.");
  if (own.length >= ruleLimits.waitingPerAgent)
    throw new RulesRefused(
      "limited",
      `You already have ${ruleLimits.waitingPerAgent} suggestions waiting for the owner.`,
    );
  const parsed = ruleEntry.safeParse({
    ...{ type: "suggestion", id: requestId, at: now.toISOString(), by: who.name },
    ...(who.session ? { session: who.session } : {}),
    ...(who.only === undefined ? {} : { only: who.only }),
    ...{ about, base, text: { ...text }, why },
  });
  if (!parsed.success || parsed.data.type !== "suggestion") throw wrong(wrongText(about, text));
  return parsed.data;
}

/** What became of the suggestions of one access, the newest first. */
export function suggestionsOf(
  view: RulesView,
  who: Suggester,
  hides: (project: string) => boolean,
) {
  return [...view.suggestions.values()]
    .filter(({ entry }) => sameAccess(entry, who))
    .filter(({ entry: { about } }) => about.kind !== "project" || !hides(about.project))
    .slice(-20)
    .reverse()
    .map(({ entry, answer }) => {
      const { about, text } = entry;
      const record = view.texts.get(aboutKey(about));
      return {
        id: entry.id,
        of: about.kind,
        ...(about.kind === "project" ? { projectId: about.project } : {}),
        ...(record?.number === undefined ? {} : { document: record.number }),
        ...(isSet(text) ? {} : { title: withoutHidden(text.title) }),
        state: answer?.outcome ?? ("waiting" as const),
        ...(answer?.n === undefined ? {} : { version: answer.n }),
        ...(answer?.note === undefined ? {} : { note: answer.note }),
        at: answer?.at ?? entry.at,
      };
    });
}
/** Those of one access that wait for the owner, and when each of the others was answered. */
export function answersOf(view: RulesView, who: Suggester, hides: (project: string) => boolean) {
  const own = [...view.suggestions.values()].filter(
    ({ entry }) =>
      sameAccess(entry, who) && (entry.about.kind !== "project" || !hides(entry.about.project)),
  );
  return own.map(({ entry: { id, about, session }, answer }) => ({
    ...{ id, about, session, at: answer?.at },
    document: view.texts.get(aboutKey(about))?.number,
  }));
}
export type { RuleDocument };
