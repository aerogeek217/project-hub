import type { Project } from "../contracts";
import type { Preferences } from "../contracts/preferences";
import { lasting, type RemovedUses } from "../contracts/projects";
import { references } from "./preferences";
import { titled } from "./projectRemoval";
import { listed, quoted } from "./requests";
import { workspace } from "./work";

/* What removed projects go on using of the definitions in Settings, where no page shows them (B145). */

/** A project's labels, and the priorities of the issues an agent still counts as working on. */
export function usesOf(p: Project, now = new Date()): RemovedUses {
  const used = references([p]);
  const held = new Set<string>();
  for (const { lease, priority } of workspace(p).items.values())
    if (priority && lease && Date.parse(lease.until) > now.getTime()) held.add(priority);
  const uses = Object.fromEntries(lasting.map((key) => [key, [...(used.get(key) ?? [])]]));
  return { title: p.title, uses: uses as RemovedUses["uses"], held: [...held] };
}
/** Why the owner can't have the definitions as they want them, when that is for a removed project. */
export function stillUsed(
  was: Preferences,
  next: Preferences,
  removed: readonly RemovedUses[],
): string | undefined {
  for (const key of lasting) {
    const kept = new Set(next[key].map(({ id }) => id));
    for (const { id, name } of was[key]) {
      const by = kept.has(id) ? [] : removed.filter(({ uses }) => uses[key].includes(id));
      if (!by.length) continue;
      const [still, back] = by.length > 1 ? ["they still use", "them"] : ["it still uses", "it"];
      return `You removed ${listed(by.map(titled))} from Hub, but ${still} ${quoted(name)}. Restore ${back} first, or keep ${quoted(name)}.`;
    }
  }
  for (const { group, id, name } of next.retired.slice(was.retired.length)) {
    const by = group === "priorities" && removed.find(({ held }) => held.includes(id));
    // Nobody can go on with the work there, so the claim runs out by itself.
    if (by)
      return `An agent was working on an issue with the priority ${quoted(name)} when you removed ${titled(by)}. Hub gives that agent up to half an hour, so wait until then to replace the priority.`;
  }
  return undefined;
}
