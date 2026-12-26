import {
  type RuleAbout,
  type RuleRole,
  type RuleShown,
  type RuleSuggested,
  type RulesResult,
  type RulesState,
  type RuleText,
  ruleLimits,
  ruleRoles,
} from "../contracts/rules";
import { moment } from "./dates";
import { hiddenCount, withoutHidden } from "./hiddenText";
import { listed, quoted } from "./requests";
import type { RuleField } from "./ruleChanges";
import { aboutKey, cleaned, isSet, lengthOf, limitOf } from "./rules";
import { rulesFrom, seenIn } from "./rulesDesk";

/** What the page of the owner's rules and the Inbox say of them (B156). Pure. */

export const shownAs = (state: RulesState, about: RuleAbout) =>
  state.texts.find((one) => aboutKey(one.about) === aboutKey(about));
const count = (n: number) => n.toLocaleString("en-US");
export const letters = (n: number) => `${count(n)} ${n === 1 ? "character" : "characters"}`;
/** What an agent wrote, in one of Hub's sentences. */
const title = (text: RuleText) =>
  isSet(text) ? "" : withoutHidden(text.title).replace(/\s+/g, " ").trim();

/** What a text goes by on the page. `project` is what that project is called. */
export const titleOf = (about: RuleAbout, text: RuleText | undefined, project?: string) =>
  about.kind === "shared"
    ? "Rules for every project"
    : about.kind === "project"
      ? `Rules for ${project ?? "a project"}`
      : (text && title(text)) || "Untitled";

export type SuggestionWords = {
  /** In a list, whole, with the agent's name in it. */
  row: string;
  /** Above the title of what is open: who suggests what. */
  says: string;
  title: string;
  isNew: boolean;
  yes: string;
  no: string;
  /** What a yes does. */
  next: string;
  /** What access it came with, and that a yes reaches further than that. */
  access: string;
};
/** With which access a suggestion came. `only` is what the project it was for is called. */
function accessOf({ by, about, only }: RuleSuggested, name: string | undefined) {
  if (only === undefined) return `${by} has full access.`;
  const one = `${by} has access to one project, ${name ? quoted(name) : "which isn't in Hub now"}.`;
  return about.kind === "project" && about.project === only
    ? one
    : `${one} What it suggests would count in every project.`;
}
/**
 * What an agent suggests, in a sentence. A title is only there to say which document it is.
 * `project` is what the project is called that it is for, and `only` the one it has access to.
 */
export function suggestionWords(
  one: RuleSuggested,
  state: RulesState,
  project?: string,
  only?: string,
): SuggestionWords {
  const { about, by, text } = one;
  const now = shownAs(state, about);
  const what = titleOf(about, now?.text ?? text, project);
  const access = accessOf(one, only);
  if (about.kind === "document" && !now)
    return {
      row: `${by} suggests a new document, ${quoted(what)}`,
      says: `${by} suggests a new document.`,
      ...{ title: what, isNew: true, yes: "Add the document", no: "Drop" },
      next: "If you add it, agents find it in their list and can read it.",
      access,
    };
  const document = about.kind === "document";
  const role = document && state.roles.find((one) => one.document === about.document)?.role;
  return {
    row: document
      ? `${by} suggests a change to ${quoted(what)}`
      : `${by} suggests a change to your rules`,
    says: `${by} suggests a change to ${document ? "this document" : "your rules"}.`,
    ...{ title: what, isNew: false, yes: "Approve the change", no: "Keep current text" },
    next: `If you approve it, agents get the new text from then on.${role ? ` It's also what you tell ${roleNames[role]}.` : ""}`,
    access,
  };
}
/** How much there is to read of a suggestion, since a long one goes on below what is in sight. */
export function howLong(fields: readonly RuleField[]) {
  const lines = fields.flatMap(({ is }) => is);
  const long = lines
    .flatMap(({ parts }) => parts)
    .reduce((sum, part) => sum + ("text" in part ? part.text.length : 1), 0);
  return `${letters(long)} in ${count(lines.length)} ${lines.length === 1 ? "line" : "lines"}`;
}
/** What came of the owner's answer to one, for the line that says it. */
export function answeredWords(approve: boolean, { isNew, title }: SuggestionWords, hidden = 0) {
  const what = quoted(title);
  if (!approve)
    return isNew
      ? `You dropped ${what}. Nothing was added.`
      : `You kept the current text of ${what}.`;
  const said = isNew
    ? `You added ${what}. Agents find it in their list.`
    : `You approved the change to ${what}. Agents get it from now on.`;
  return hidden ? `${said} ${leftOutSaid(hidden)}` : said;
}
/**
 * What came of taking an answer back (B166). `by` is whose suggestion it was, and `approved`
 * whether it had changed the text.
 */
export function undoneAnswer(
  reply: RulesResult,
  approved: boolean,
  { about, by }: Pick<RuleSuggested, "about" | "by">,
): { text: string; again?: true } {
  const waits = `${by}'s suggestion is waiting for you again.`;
  if (reply.ok)
    return {
      text: !approved
        ? `Undone. ${waits}`
        : `Undone. ${shownAs(reply.state, about) ? "The old text counts again, and" : "Agents don't get it any more, and"} ${waits}`,
    };
  if (reply.reason !== "changed") return { text: wentWrong(reply), again: true };
  const now = reply.state && shownAs(reply.state, about);
  const next = reply.state?.suggestions.find(
    (one) => aboutKey(one.about) === aboutKey(about) && one.base === now?.n,
  );
  return {
    text: `${next ? `${next.by} has suggested another change to it` : "You've changed it"} since, so it stays as it is. You can go back to an earlier version of it under How agents work.`,
  };
}
/** How long a text is, of what there is room for. */
export function lengthSaid(about: RuleAbout, text: RuleText) {
  const [has, most] = isSet(text)
    ? [lengthOf(text), limitOf(about)]
    : [text.body.length, ruleLimits.body];
  return { says: `${count(has)} of ${count(most)} characters`, over: has > most };
}
/** Why a text can't be saved as it is, in words for the owner, or nothing when it can. */
export function wrongWith(about: RuleAbout, given: RuleText): string | undefined {
  const { text } = cleaned(given);
  if (isSet(text)) {
    const over = lengthOf(text) - limitOf(about);
    return over > 0
      ? `This is ${letters(over)} too long. Shorten it, or put a part of it in a document.`
      : undefined;
  }
  if (!text.title) return "It needs a title.";
  if (!text.when) return "Say in one line when agents should read it.";
  if (!text.body) return "There's no text yet.";
  if (text.title.length > ruleLimits.title)
    return `The title is ${letters(text.title.length - ruleLimits.title)} too long.`;
  if (text.when.length > ruleLimits.when)
    return `The line that says when to read it is ${letters(text.when.length - ruleLimits.when)} too long.`;
  const over = text.body.length - ruleLimits.body;
  return over > 0 ? `The text is ${letters(over)} too long. Make two documents of it.` : undefined;
}
export const hiddenIn = (text: RuleText) =>
  Object.values(text).reduce((sum, part) => sum + hiddenCount(part), 0);
export const leftOutSaid = (hidden: number) =>
  `${hidden === 1 ? "One hidden character was" : `${hidden} hidden characters were`} left out.`;
/** Why a write of the owner's went wrong, in words for them. */
export function wentWrong({ reason }: Extract<RulesResult, { ok: false }>) {
  if (reason === "changed")
    return "This has changed in the meantime, so nothing is saved yet. Read what it says now.";
  if (reason === "answered") return "You've answered this already.";
  if (reason === "limited")
    return "Agents can have 50 documents at most. Archive one first, and then try again.";
  if (reason === "unconfirmed") return yesWaitsSaid;
  if (reason === "invalid")
    return "This is too long or something is missing, so Hub can't save it as it is.";
  return "Hub couldn't save this. Please try again.";
}

/** The three an owner has a message for, in a sentence. */
export const roleNames: Record<RuleRole, string> = {
  coordinator: "a coordinator",
  worker: "a worker",
  checker: "a reviewer",
};
const ofRole = (key: string) => key.startsWith("role:");
/** Whether agents miss some of the rules or documents until the owner has confirmed what is here. */
export const unconfirmed = ({ texts, missing }: RulesState) =>
  !missing.every(ofRole) || texts.some(({ waits }) => waits);
/** The same, or which document is the message for whom has yet to be confirmed. */
export const toConfirm = (state: RulesState) => !!seenIn(state).length;
/** Whether agents get nothing at all until then, and not only nothing for one project. */
export const stopsAll = (state: RulesState) => rulesFrom(state, {}).state === "waits";

/** One text or mark that has yet to be confirmed, for a list in which each can be opened. */
export type ToConfirm = {
  key: string;
  /** What the owner's yes counts for, or null for one that isn't here any more. */
  digest: string | null;
  title: string;
  /** Who wrote it last and from when it is, or what is no longer there. */
  says: string;
  /** The agent named in that. */
  name?: string;
  /** What to open to read it whole. */
  opens?: RuleAbout;
};
function writtenBy({ n, at, suggested }: RuleShown): Pick<ToConfirm, "says" | "name"> {
  const from = `Version ${n} from ${moment(at)}`;
  if (!suggested) return { says: `${from}, written by you.` };
  const name = withoutHidden(suggested.by);
  const how = suggested.edited
    ? `written by you on what ${name} suggested`
    : `suggested by ${name} and approved by you`;
  return { says: `${from}, ${how}.`, name };
}
/** All that one yes counts for, by name. `nameOf` gives what a project is called. */
export function toConfirmList(
  state: RulesState,
  nameOf: (project: string) => string | undefined,
): ToConfirm[] {
  return seenIn(state).map(({ key, digest }) => {
    if (ofRole(key)) return { key, digest, ...roleToConfirm(state, key, digest) };
    const shown = state.texts.find((one) => aboutKey(one.about) === key);
    const about = shown?.about ?? aboutOf(key);
    const project = about.kind === "project" ? nameOf(about.project) : undefined;
    const title =
      about.kind === "project" && !project
        ? "Rules for a project that isn't in Hub"
        : about.kind === "document" && !shown
          ? "A document"
          : titleOf(about, shown?.text, project);
    const more = { key, digest, title, ...(shown ? { opens: about } : {}) };
    if (shown && digest) return { ...more, ...writtenBy(shown) };
    return {
      ...more,
      says: shown?.away
        ? "It's archived here, so agents won't get it."
        : shown
          ? "They're taken back here, so there are none."
          : "You had this on this computer, and it isn't in Hub any more.",
    };
  });
}
function aboutOf(key: string): RuleAbout {
  const [kind = "", id = ""] = key.split(/:(.*)/s);
  if (kind === "project") return { kind, project: id };
  return kind === "document" ? { kind, document: id } : { kind: "shared" };
}
function roleToConfirm(state: RulesState, key: string, digest: string | null) {
  const role = ruleRoles.find((one) => key === `role:${one}`) ?? "worker";
  const title = `Your message for ${roleNames[role]}`;
  const mark = digest ? state.roles.find((one) => one.role === role) : undefined;
  if (!mark) return { title, says: "It would be Hub's default text." };
  const about = { kind: "document", document: mark.document } as const;
  const shown = shownAs(state, about);
  return shown
    ? { title, says: `It would be ${quoted(titleOf(about, shown.text))}.`, opens: about }
    : { title, says: "It would be a document that isn't here, so you'd get Hub's default text." };
}
/** What there is to say about that: why it waits, what agents do until then, and the button. */
export function confirmWords(state: RulesState, nameOf: (project: string) => string | undefined) {
  if (!unconfirmed(state))
    return {
      title: "Confirm your messages",
      says: "A restored backup has other messages for a coordinator, a worker or a reviewer than you had chosen on this computer. Until you've confirmed them, you get Hub's default text there.",
      ...{ button: "Use these messages", done: "These are your messages." },
    };
  const came = state.texts.some(({ waits }) => waits);
  const some = seenIn(state).flatMap(({ key }) => {
    const about = aboutOf(key);
    if (about.kind !== "project") return [];
    const name = nameOf(about.project);
    return [`the rules for ${name ? quoted(name) : "a project that isn't in Hub"}`];
  });
  const until = stopsAll(state)
    ? "agents get none of your rules, and they ask before every change"
    : `agents don't get ${listed(some)}, and they ask before every change there`;
  return {
    title: came ? "Confirm your rules" : "Some of your rules are missing",
    says: `${came ? "What's in Hub now isn't what you last approved on this computer" : "You had rules or documents on this computer that aren't in Hub any more"}, probably because a backup was restored. Until you've confirmed what's here, ${until}.`,
    ...(came
      ? { button: "Use these rules", done: "Agents get these rules from now on." }
      : { button: "Continue without them", done: "Agents go by what's here now." }),
  };
}
/** What the one yes counts for, beside its button. */
export function confirmHow(list: readonly ToConfirm[]) {
  const [texts, gone] = [true, false].map((is) => list.filter(({ digest }) => !!digest === is));
  const n = texts?.length ?? 0;
  if (!n) return "Your yes means that you know. Agents then go by what's here.";
  const all = n === 1 ? "it" : "each of them";
  const what = n === 1 ? "exactly this one" : `exactly these ${n}`;
  return `Open ${all} and read ${n === 1 ? "it" : "them"} first. Your yes counts for ${what}, word for word as ${n === 1 ? "it is" : "they are"} now${gone?.length ? ", and for continuing without the rest" : ""}.`;
}
/** Beside a text that is open: that agents don't get it, or get none, until the owner confirms. */
export function notConfirmedSaid(state: RulesState, shown: RuleShown | undefined) {
  if (shown?.away) return undefined;
  if (shown?.waits)
    return "You haven't confirmed this since a backup was restored, so agents don't get it.";
  return stopsAll(state)
    ? "Agents get none of your rules until you've confirmed what is here since a backup was restored."
    : undefined;
}
/** The same in one line, where a list says what each row is. */
export const confirmSays = (state: RulesState) =>
  !unconfirmed(state)
    ? "You get Hub's default text to tell them for now."
    : stopsAll(state)
      ? "Agents get none of your rules right now."
      : "Agents don't get all of your rules right now.";
/** Why a yes to a suggestion has to wait, before the owner reads on. */
export const yesWaitsSaid =
  "Some of your rules aren't confirmed yet since a backup was restored. A yes here would count for them too, so confirm those first.";

/** What came of a choice of whom a document is the message for. `state` is from before it. */
export function markedWords(state: RulesState, document: string, role: RuleRole | null) {
  const had = state.roles.find((one) => one.document === document)?.role;
  const back = had ? `What you tell ${roleNames[had]} is Hub's default text again.` : "";
  if (!role) return back || "Nobody gets this as a message.";
  const last = state.roles.find((one) => one.role === role);
  const text = last && last.document !== document ? textOf(state, last.document) : undefined;
  return [
    `This is your message for ${roleNames[role]} now.`,
    ...(text ? [`${quoted(text)} isn't any more.`] : []),
    ...(back ? [back] : []),
  ].join(" ");
}
const textOf = (state: RulesState, document: string) => {
  const about = { kind: "document", document } as const;
  return titleOf(about, shownAs(state, about)?.text);
};
