import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { computerWords, markedTo } from "./computerOnly";
import { fromCloudWords, shutTo } from "./fromCloud";
import { itemKeys } from "./keys";
import { workspace } from "./work";

/*
 * What an agent can't start on because of where it runs: in the cloud what is only for the owner's
 * computer (B191), and on a computer what was handed out in the cloud (B106).
 */
type About = [
  p: Project,
  client: string | undefined,
  item: Item,
  items: ReadonlyMap<string, Item>,
  now: number,
];
export function closedTo(...about: About): "computer" | "cloud" | undefined {
  const [, client, item, items, now] = about;
  if (markedTo(client, item, items, now)) return "computer";
  return shutTo(...about) ? "cloud" : undefined;
}
/**
 * Which work isn't offered to whoever asks, nor told as given to it. What is only for an agent on
 * the owner's computer goes to one that plans, and what was handed out in the cloud to nobody here,
 * since to check that is to run it.
 */
export const notFor =
  (p: Project, client: string, full: boolean, now: number) =>
  (id: string): boolean => {
    const { items } = workspace(p);
    const item = items.get(id);
    const closed = item && closedTo(p, client, item, items, now);
    return closed === "cloud" || (!!closed && !full);
  };
/** Why whoever asks can't start on this, or undefined. */
export function closedSays(...about: About): string | undefined {
  const [p, , item] = about;
  const closed = closedTo(...about);
  if (!closed) return undefined;
  const says = closed === "computer" ? computerWords : fromCloudWords;
  return says.closed(itemKeys(p).get(item.id) ?? "This");
}
