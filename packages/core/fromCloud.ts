import type { Project } from "../contracts";
import type { Item, WorkEvent } from "../contracts/work";
import { upFrom } from "./computerOnly";
import { withKey } from "./index";
import { perProject } from "./tiers";
import { workspace } from "./work";

/*
 * Work that was handed out in the cloud (B106, PH-23, ADR 0098). This is the one place where a
 * computer asks whether some work counts as given by the owner before an agent here acts on it. It
 * doesn't while something was made of it with a key that says what to do and that the owner hasn't
 * been at since. Agents on this computer aren't offered such work and can't start on it until the
 * owner allows that, for the project here or for that work. What another computer signed counts as
 * written there, and what fits no computer that counts never gets into this copy.
 */

export const fromCloudWords = {
  closed: (key: string) =>
    `${key} was handed out in the cloud, and the owner hasn't allowed agents on this computer to take that. Leave it, and don't do it under another name. The owner can allow it on the issue in Hub.`,
  /** Of what waits, or waited, for something, to an agent on a computer that can't go on with it. */
  wait: "This was handed out in the cloud, so you can't continue it before the owner allows that. If you know that what it waits for is over, say so with endWait.",
  over: (ended: string) =>
    `The wait ${ended}. This was handed out in the cloud, so leave it until the owner allows agents here to take it.`,
  /** For `next`, about what it leaves out. */
  left: (n: number) =>
    `${n} more ${n === 1 ? "was" : "were"} handed out in the cloud, and only the owner can open ${n === 1 ? "it" : "them"} to agents on this computer.`,
} as const;

type Items = ReadonlyMap<string, Item>;
/**
 * What changes as an agent works on something and says how it goes. Everything else of an item says
 * what to do, so a field that is added later does as well until somebody puts it here.
 */
const working = new Set<keyof Item>([
  ...(["revision", "stage", "stageId", "lease", "worker", "assignee", "reviewer"] as const),
  ...(["hold", "heldFor", "wait", "candidate", "check", "unreserved", "resources"] as const),
]);
/** The writes whose words tell somebody else what to do, whatever they change. */
const telling: ReadonlySet<WorkEvent["type"]> = new Set(["return", "answer", "handoff", "unhold"]);
/** The owner's writes that give out what they are about, as it is then. */
const giving: ReadonlySet<WorkEvent["type"]> = new Set([
  ...(["create", "edit", "accept", "assign", "return", "triage"] as const),
]);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Whether an entry that was made with a key says what is to be done, given the item before it. */
export function handsOut(work: Extract<WorkEvent, { item: Item }>, was: Item | undefined, by = "") {
  const { type, item: is } = work;
  if (!was || telling.has(type)) return true;
  const names = new Set([...Object.keys(was), ...Object.keys(is)]) as Set<keyof Item>;
  for (const name of names) if (!working.has(name) && !same(was[name], is[name])) return true;
  // To lift a hold is to say that it goes on, and to name somebody else gives it to them.
  if (was.hold && !is.hold && is.stage !== "Done") return true;
  return (["worker", "assignee"] as const).some((who) => {
    const to = is[who];
    return !!to && !same(was[who], to) && !(to.kind === "Agent" && to.name === by);
  });
}

/** For what there is of an item or a requirement: what was last said in the cloud, and by the owner. */
type Said = { cloud: number; owner: number };
/**
 * The items that count as handed out in the cloud, each with the newest entry that made it so. What
 * is above an item belongs to it, and so do its open steps and the requirements it serves, unless
 * the owner gave out the item itself after that.
 */
const handed = perProject((p): ReadonlyMap<string, number> => {
  const all = new Map<string, Said>();
  const last = new Map<string, Item>();
  const at = (id: string) => {
    const had = all.get(id) ?? { cloud: 0, owner: 0 };
    all.set(id, had);
    return had;
  };
  let any = false;
  for (const { work: now, undone, actor, agent, key, revision } of p.history) {
    // What the owner took back gives nothing out any more.
    const work = now ?? undone?.work;
    if (!work) continue;
    if (work.type === "requirement") {
      const { act, requirement } = work;
      // What a key proposes for one that is there only waits beside it.
      if (key && (act !== "propose" || !all.has(requirement.id)))
        at(requirement.id).cloud = revision;
      else if (!key) at(requirement.id);
      if (actor === "Owner" && now) at(requirement.id).owner = revision;
      any ||= !!key;
    } else if ("item" in work) {
      const { id } = work.item;
      if (key && handsOut(work, last.get(id), agent)) at(id).cloud = revision;
      else if (actor === "Owner" && now && giving.has(work.type)) at(id).owner = revision;
      any ||= !!key;
      last.set(id, work.item);
    }
  }
  const out = new Map<string, number>();
  if (!any) return out;
  const open = (id: string) => {
    const { cloud, owner } = all.get(id) ?? { cloud: 0, owner: 0 };
    return cloud > owner ? cloud : 0;
  };
  const { items } = workspace(p);
  const below = new Map<string, number>();
  for (const item of items.values()) {
    const since = item.stage === "Done" ? 0 : open(item.id);
    // An epic isn't done as one piece, so what is new in it says nothing of the rest.
    if (since)
      for (const one of upFrom(item, items))
        if (one !== item && one.kind !== "Epic" && one.kind !== "Milestone")
          below.set(one.id, Math.max(since, below.get(one.id) ?? 0));
  }
  for (const item of items.values()) {
    const above = [...upFrom(item, items)].map(({ id }) => open(id));
    const serves = (item.cites ?? []).map(open);
    const since = Math.max(...above, ...serves, below.get(item.id) ?? 0);
    if (since > (all.get(item.id)?.owner ?? 0)) out.set(item.id, since);
  }
  return out;
});

/** Since which entry this counts as handed out in the cloud, or undefined. */
export const handedAt = (p: Project, { id }: Item) => handed(p).get(id);
/** The same for as long as the owner hasn't opened it to the agents on this computer. */
export function shutHere(p: Project, item: Item, items: Items): boolean {
  const since = handedAt(p, item);
  if (since === undefined || p.cloudWork?.all) return false;
  const allowed = p.cloudWork?.items ?? {};
  // What they allowed counts for all that was in it at that moment.
  return ![...upFrom(item, items)].some(({ id }) => (allowed[id] ?? 0) >= since);
}
/**
 * Whether whoever asks is on a computer and this isn't open to them. One that holds a part of it
 * finishes that part.
 */
export function shutTo(
  p: Project,
  client: string | undefined,
  item: Item,
  items: Items,
  now: number,
): boolean {
  if (client === undefined || withKey(client) || !shutHere(p, item, items)) return false;
  for (const { lease } of upFrom(item, items))
    if (lease?.client === client && Date.parse(lease.until) > now) return false;
  return true;
}
