import {
  type RuleAbout,
  type RuleRole,
  type RuleSuggested,
  type RulesResult,
  type RulesState,
  type RuleText,
  ruleLimits,
  ruleRoles,
} from "../contracts/rules";
import { hiddenCount, withoutHidden } from "./hiddenText";
import { quoted } from "./requests";
import { aboutKey, cleaned, isEmpty, isSet, lengthOf, limitOf } from "./rules";

/** What the page of the owner's rules and the Inbox say of them (B156). Pure. */

export const shownAs = (state: RulesState, about: RuleAbout) =>
  state.texts.find((one) => aboutKey(one.about) === aboutKey(about));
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
};
/** What an agent suggests, in a sentence. A title is only there to say which document it is. */
export function suggestionWords(
  one: RuleSuggested,
  state: RulesState,
  project?: string,
): SuggestionWords {
  const { about, by, text } = one;
  const now = shownAs(state, about);
  const what = titleOf(about, now?.text ?? text, project);
  if (about.kind === "document" && !now)
    return {
      row: `${by} suggests a new document, ${quoted(what)}`,
      says: `${by} suggests a new document.`,
      ...{ title: what, isNew: true, yes: "Add the document", no: "Drop" },
      next: "If you add it, agents find it in their list and can read it.",
    };
  const document = about.kind === "document";
  const role = document && state.roles.find((one) => one.document === about.document)?.role;
  return {
    row: document
      ? `${by} suggests a change to ${quoted(what)}`
      : `${by} suggests a change to your rules`,
    says: `${by} suggests a change to ${document ? "this document" : "your rules"}.`,
    ...{ title: what, isNew: false, yes: "Approve the change", no: "Keep the old text" },
    next: `If you approve it, agents get the new text from then on.${role ? ` It's also what you tell ${roleNames[role]}.` : ""}`,
  };
}
/** What came of the owner's answer to one, for the line that says it. */
export function answeredWords(approve: boolean, { isNew }: SuggestionWords, hidden = 0) {
  if (!approve) return isNew ? "Dropped. Nothing was added." : "The old text stays.";
  const said = isNew
    ? "Added. Agents find it in their list."
    : "Changed. Agents get it from now on.";
  return hidden ? `${said} ${leftOutSaid(hidden)}` : said;
}
const count = (n: number) => n.toLocaleString("en-US");
export const letters = (n: number) => `${count(n)} ${n === 1 ? "character" : "characters"}`;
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
    return "Agents can have 50 documents at most. Put one away first, and then try again.";
  if (reason === "invalid")
    return "This is too long or something is missing, so Hub can't save it as it is.";
  return "Hub couldn't save this. Please try again.";
}

/** The three an owner has a message for, in a sentence. */
export const roleNames: Record<RuleRole, string> = {
  coordinator: "a coordinator",
  worker: "a worker",
  checker: "a checker",
};
const ofRole = (key: string) => key.startsWith("role:");
/** Whether agents get none of it until the owner has confirmed what is here. */
export const unconfirmed = ({ texts, missing }: RulesState) =>
  !missing.every(ofRole) || texts.some(({ waits }) => waits);
/** The same, or which document is the message for whom has yet to be confirmed. */
export const toConfirm = (state: RulesState) =>
  unconfirmed(state) || !!state.missing.length || state.roles.some(({ waits }) => waits);
/** What there is to say about that: what came, or what is no longer there. */
export function unconfirmedWords(state: RulesState) {
  if (!unconfirmed(state))
    return {
      says: "A restored backup has other messages for a coordinator, a worker or a checker than you had chosen on this computer. Until you've confirmed them, Hub gives you its own text there.",
      button: "Use these messages",
    };
  const came = state.texts.some(({ waits }) => waits);
  const less = !state.missing.every(ofRole)
    ? came
      ? " Some of the rules you had on this computer aren't among them."
      : ""
    : "";
  return came
    ? {
        says: `These rules came with a restored backup.${less} Read them, then choose Use these rules. Until then agents get none.`,
        button: "Use these rules",
      }
    : {
        says: "Some of the rules you had on this computer aren't in Hub any more, probably because a backup was restored. Until you've seen this, agents get no rules at all.",
        button: "Go on without them",
      };
}
/** Whether there is nothing at all, for the page that says what it is for. */
export const nothingYet = ({ texts, suggestions, missing }: RulesState) =>
  !missing.length && !suggestions.length && texts.every(({ text }) => isSet(text) && isEmpty(text));
/** Whom a document is the owner's message for, or was on this computer, as far as that has yet to be confirmed. */
export function toConfirmRoles({ roles, texts, missing }: RulesState) {
  const of = (document: string) =>
    texts.find(({ about }) => about.kind === "document" && about.document === document);
  return [
    ...roles.flatMap(({ role, document, waits }) => {
      const one = of(document);
      const what = one ? quoted(titleOf(one.about, one.text)) : "A document that isn't here";
      return waits ? [`${what} would be your message for ${roleNames[role]}.`] : [];
    }),
    ...ruleRoles
      .filter((role) => missing.includes(`role:${role}`))
      .map((role) => `Your message for ${roleNames[role]} would be Hub's own text.`),
  ];
}
/** What came of a choice of whom a document is the message for. `state` is from before it. */
export function markedWords(state: RulesState, document: string, role: RuleRole | null) {
  const had = state.roles.find((one) => one.document === document)?.role;
  const back = had ? `What you tell ${roleNames[had]} is Hub's own text again.` : "";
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
