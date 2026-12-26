import {
  type RuleDocument,
  type RuleRole,
  type RuleShown,
  type RulesState,
  ruleRoles,
} from "../contracts/rules";
import { isSet } from "./rules";
import { roleNames, shownAs, titleOf } from "./rulesPage";
import { checkerPrompt, coordinatorPrompt, workerPrompt } from "./runningWork";

/**
 * What the owner tells an agent in a chat that is to coordinate, take work or review it (B156). It is
 * the document they marked for that, whole and as it is now. Without one it is Hub's default text.
 * Hub sends it to nobody: the owner copies it. Pure.
 */

const hubs: Record<RuleRole, RuleDocument> = {
  coordinator: {
    title: "What I tell a coordinator",
    when: "When you coordinate the work of others",
    body: coordinatorPrompt,
  },
  worker: {
    title: "What I tell a worker",
    when: "When you take the next piece of work",
    body: workerPrompt,
  },
  checker: {
    title: "What I tell a reviewer",
    when: "When you review what another agent finished",
    body: checkerPrompt,
  },
};
/** Hub's default text as a document, for an owner who writes theirs from it. */
export const startFor = (role: RuleRole): RuleDocument => ({ ...hubs[role] });

export type RoleMessage = {
  text: string;
  /** The document the owner marked for it. */
  document?: RuleShown;
  /** Why the text is Hub's own, though there is one. */
  not?: "away" | "waits";
};
export function messageFor(state: RulesState | undefined, role: RuleRole): RoleMessage {
  const { body } = hubs[role];
  const mark = state?.roles.find((one) => one.role === role);
  const document = state && mark && shownAs(state, { kind: "document", document: mark.document });
  if (!mark || !document || isSet(document.text)) return { text: body };
  if (document.away) return { text: body, document, not: "away" };
  if (mark.waits || document.waits) return { text: body, document, not: "waits" };
  return { text: document.text.body, document };
}
/** Whom a document is the message for, as the owner chose it, also while it isn't used. */
export const roleIn = (state: RulesState, document: string) =>
  state.roles.find((one) => one.document === document)?.role;
/** Each of the three with what is the message for it now, for the choice. */
export const roleChoices = (state: RulesState) =>
  ruleRoles.map((role) => {
    const { document } = messageFor(state, role);
    return {
      role,
      name: roleNames[role],
      now: document ? titleOf(document.about, document.text) : undefined,
      document: document?.about.kind === "document" ? document.about.document : undefined,
    };
  });
