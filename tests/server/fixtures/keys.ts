import type { AccessStore } from "../../../apps/server/access";
import { format } from "../../../packages/contracts/format";
import type { NewKey } from "../../../packages/contracts/keys";
import { hashOf, newAgentKey } from "../../../packages/platform/agentKeys";
import { sampleCopy } from "./computer";

const day = 24 * 60 * 60_000;
let made = 0;
/** What a computer sends for a new key, with the key itself, which it keeps. */
export function keyWith(now: number, more: Partial<NewKey> = {}) {
  const key = newAgentKey();
  const ends = now + 90 * day;
  const about = { name: `Builder ${++made}`, level: "work" as const, projects: ["p"], ends };
  return { key, sent: { hash: hashOf(key), ...about, ...more } };
}
/** A made-up project in the list of what the server has. */
export function isThere({ desk }: Pick<AccessStore, "desk">, id: string) {
  const at = { revision: 1, chain: "", said: 0, saidChain: "" };
  desk.lists({ id, title: `Project ${id}`, copy: sampleCopy, at, format, n: 1 });
}
/** A key that a joined computer made, for projects that are there. */
export function keyIn(
  access: AccessStore,
  by: string,
  now: number,
  more: Partial<NewKey> = {},
): { id: string; key: string } {
  const { key, sent } = keyWith(now, more);
  for (const project of sent.projects) isThere(access, project);
  const done = access.keys.make(sent, by, now);
  if (!done.ok) throw Error(done.why);
  return { id: done.id, key };
}
