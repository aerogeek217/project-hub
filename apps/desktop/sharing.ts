import { createHash } from "node:crypto";
import type { SessionInfo } from "../../packages/contracts/clients";
import {
  type AgentHere,
  agentHere,
  type CloudRule,
  type CloudRules,
} from "../../packages/contracts/desk";
import { isEmpty, isSet, type RulesView } from "../../packages/core/rules";
import type { Unapproved } from "../../packages/core/rulesText";

/*
 * What the owner's server gets of this computer beside its projects (B106): which agents have access
 * here, and the owner's rules for agents. Both name only projects that sync.
 */

/** Hub says again when an agent was last there only once it is this much later, in milliseconds. */
const roughly = 5 * 60_000;

/**
 * The agents with access on this computer, for the other computers and for agents in the cloud.
 * `alias` gives what stands for an access, whose own ID stays here.
 */
export function agentsHere(
  grants: readonly SessionInfo[],
  synced: readonly string[],
  alias: (access: string) => string,
): AgentHere[] {
  return grants.flatMap(({ id, name, started, scope, heard, last }) => {
    const projects = scope ? synced.filter((one) => one === scope.projectId) : [...synced];
    if (!projects.length) return [];
    const one = agentHere.safeParse({
      ...{ id: alias(id), name, projects, made: started },
      level: scope ? (scope.write ? "work" : "read") : "coordinate",
      ...(last === undefined ? {} : { last: Math.max(started, last - (last % roughly)) }),
      ...(heard?.length ? { sessions: heard.slice(-100) } : {}),
    });
    return one.success ? [one.data] : [];
  });
}

/** The newest version of each of the owner's rules and documents that they said yes to here. */
export function rulesFor(
  { view, unapproved }: { view: RulesView; unapproved: Unapproved },
  isSynced: (id: string) => boolean,
): CloudRules {
  const texts = [...view.texts].flatMap(([key, { about, number, now, away }]): CloudRule[] => {
    const { n, at, text } = now;
    const isFor = about.kind !== "project" || isSynced(about.project);
    if (!isFor || away || unapproved(key) || (isSet(text) && isEmpty(text))) return [];
    return [{ about, ...(number === undefined ? {} : { number }), n, at, text }];
  });
  const digest = createHash("sha256").update(JSON.stringify(texts)).digest("base64url");
  return { digest, texts };
}
