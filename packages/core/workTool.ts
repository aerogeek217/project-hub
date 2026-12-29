import type { Project, WorkResult } from "../contracts";
import { type WorkCommand, workCommand } from "../contracts/work";
import {
  claimLost,
  hiddenIn,
  keyForId,
  keyOf,
  namesImages,
  type Owner,
  refusalWords,
  whyNot,
} from "./clients";
import { closedSays } from "./coordinators";
import { openQuestionsOn, ownOnly, readable } from "./discussionReading";
import { Conflict, storageWhy } from "./index";
import { isSpot, requestRef, requests } from "./requests";
import { requirements } from "./requirements";
import { citedKeys, proposedReply } from "./requirementTools";
import { grantOf } from "./rounds";
import { type There, withAsker } from "./trail";
import { stageSaid, triageReply } from "./triageTools";
import { whoChecks } from "./whoChecks";
import { WorkError, workspace } from "./work";
import { wrongInput } from "./wrongInput";

/*
 * The method `work` of the tool `desktop`, with which an agent that coordinates hands out, returns
 * and closes work: what is wrong with a call, what a write comes to, and what the reply says of it.
 * The app has it for agents with full access, and the server for keys that coordinate (B105).
 */

/** Said with what is wrong in the input of a desktop method. */
export const lookUp = "schema gives all that this method takes.";
const at = (value: unknown, key: string): unknown =>
  value && typeof value === "object" && Object.hasOwn(value, key)
    ? Reflect.get(value, key)
    : undefined;

/** What is wrong with what an agent sent, or undefined. */
export function workWrong(value: unknown): string | undefined {
  // Images go through review and decide, where Hub reads and checks them (B61).
  if (namesImages(value)) return refusalWords.imagesInWork;
  const { data, error } = workCommand.safeParse(value);
  // Hub says it itself, of the command that ends a wait (B186).
  if (at(at(data, "action"), "command") !== undefined) return refusalWords.notCommand;
  if (!error) return undefined;
  return hiddenIn(error) ?? keyForId(value, error) ?? `${wrongInput(error, value)} ${lookUp}`;
}

/**
 * The reply to a work write that failed: the reason, and why in plain words where the reason alone
 * doesn't say what to do. They reach an agent through `desktop` as they reach it through the issue
 * tools (B60). The owner's window has words of its own for a reason that comes without.
 */
export function workFailure(e: unknown, agent = true): WorkResult {
  if (e instanceof Conflict) return { ok: false, reason: "conflict" };
  if (!(e instanceof WorkError)) return { ok: false, reason: "storage", ...storageWhy(e, agent) };
  const why = agent ? whyNot(e.reason, e.why) : e.why;
  return { ok: false, reason: e.reason, ...(why ? { why } : {}) };
}

/**
 * What a work write comes to, from the owner, who has no name here, or from an agent that
 * coordinates. An agent whose claim is no longer its own is told so, as by the `claim` tool, though
 * the write that made it stands (PH-6).
 */
export function agentWork(
  store: Pick<Owner, "get" | "work">,
  { holder, name }: { holder: string; name: string | undefined },
  command: WorkCommand,
): WorkResult {
  try {
    // An agent comes here only with full access, which settling something in triage needs (B64).
    const full = name !== undefined;
    const project = store.work(command, holder, name, undefined, undefined, full);
    const { action, projectId } = command;
    const lost =
      full && action.type === "claim"
        ? claimLost(store.get(projectId) ?? project, action.id, holder)
        : null;
    return lost ? { ok: false, ...lost } : { ok: true, project };
  } catch (e) {
    // A refusal an agent can't act on from its reason alone says why (B60).
    return workFailure(e, name !== undefined);
  }
}

/**
 * An agent gets a summary of the project it changed and the item it touched,
 * not the whole project and its history; `project` reads the rest (B47). A
 * work write also says which request it opened, whether it closed the owner's
 * work without the owner's check (B60), what requirements the item serves,
 * which requirement it proposed or would change, and that a review with
 * `criteria` closed the item without a check, so nobody reads them (B62).
 * `more` is what else a write came to: an answer in triage (B64), and who checks work that was
 * filed, claimed or changed (B155).
 */
export function compact(
  result: unknown,
  itemId?: string,
  requestId?: string,
  criteria = false,
  more?: (changed: Project) => object | undefined,
) {
  const p = at(result, "project");
  if (!p || typeof p !== "object" || !Array.isArray(at(p, "history"))) return result;
  const changed = p as Project;
  const item = itemId ? workspace(changed).items.get(itemId) : undefined;
  const raised = requestId ? requests(changed).get(requestId) : undefined;
  // It isn't told that Hub picked its close for the owner to look at. `requests` shows it (B63).
  const opened = raised && !isSpot(raised) ? raised : undefined;
  const last = changed.history.at(-1)?.work;
  const about =
    requestId && last?.type === "requirement"
      ? requirements(changed).get(last.requirement.id)
      : undefined;
  return {
    ...(result as object),
    project: {
      id: changed.id,
      title: changed.title,
      key: changed.key,
      revision: changed.revision,
    },
    ...(item && itemId
      ? {
          item: {
            id: itemId,
            key: keyOf(changed, itemId),
            title: item.title,
            ...stageSaid(item),
            ...(item.kind === "Epic" ? { lane: item.lane } : {}),
            ...citedKeys(changed, item),
          },
        }
      : {}),
    // An agent only proposes, so what it touched waits for the owner.
    ...(about ? { requirement: proposedReply(changed, about) } : {}),
    ...(opened ? { request: requestRef(opened) } : {}),
    // Closed by this agent, not checked by the owner. That its own check counts it is told too.
    ...(last && "unchecked" in last && last.unchecked ? { unchecked: true, says: closedSays } : {}),
    ...(criteria && !opened ? { criteriaNote: refusalWords.criteriaNowhere } : {}),
    ...more?.(changed),
  };
}

/**
 * The reply to a work write of an agent that coordinates: the project and what it touched, and what
 * else the write came to, in the words that the other tools have.
 */
export function workSaid(
  db: Owner,
  { name, holder }: { name: string; holder: string },
  there: There | undefined,
  { action, requestId }: WorkCommand,
  result: unknown,
) {
  const touched =
    "id" in action && typeof action.id === "string"
      ? action.id
      : action.type === "create"
        ? requestId
        : undefined;
  const criteria = action.type === "review" && !!action.verify?.criteria?.length;
  // The same words as from the `triage` tool: whether Hub settled it or kept it as advice.
  const asker = { agent: name, client: holder, full: true };
  const more = (changed: Project) => {
    const standard = { review: db.preferences().review, now: Date.now() };
    const { type } = action;
    if (type === "triage") return triageReply(changed, asker, standard);
    // Closing an issue answers nothing that was asked there (B150).
    if (type === "close" && touched) {
      const as = { kind: "Agent" as const, name, grant: grantOf(holder), client: holder };
      const place = () => ({ key: changed.key ?? null, title: changed.title });
      // It is closed by now, so the reply says so also when Hub can't read this.
      try {
        return openQuestionsOn(
          changed,
          readable(ownOnly(db), changed.id, name),
          touched,
          as,
          place,
        );
      } catch {
        return { talkFailed: refusalWords.noTalk };
      }
    }
    if (type !== "create" && type !== "claim" && type !== "edit") return undefined;
    const { items } = workspace(changed);
    const item = touched ? items.get(touched) : undefined;
    const now = { standard, there: withAsker(there, asker) };
    const says = item && whoChecks(changed, item, items, now, asker);
    return says ? { whoChecks: says } : undefined;
  };
  return compact(result, touched, requestId, criteria, more);
}
