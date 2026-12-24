import type { Signal } from "../contracts/discovery";
import type { Holder } from "../contracts/projects";
import { listed, quoted } from "./requests";

/* A project's folder, for the owner who starts one from it or took it out of Hub (B145). */

/** What says something of a project by itself. A readme and a few photos can be in anything. */
const telling = (signal: Signal) => signal !== "Readme" && signal !== "Photos";
/**
 * What Hub recognises in the one folder the owner chose, whose own files come first. When those say
 * nothing, as with a folder that has the firmware in one folder and the board in another, it is what
 * the folders in it have.
 */
export function signalsIn([own, ...inside]: readonly { signals: Signal[] }[]): Signal[] {
  if (!own || own.signals.some(telling)) return own?.signals ?? [];
  return [...new Set([own, ...inside].flatMap(({ signals }) => signals))];
}
/** What the owner is told when a removed project had the folder that a new one is to have. */
export function hadFolder(holders: readonly Holder[]) {
  const had = holders.filter(({ removed }) => removed).map(({ title }) => quoted(title));
  const [one = "", ...more] = had;
  if (!one) return undefined;
  const [have, back] = more.length ? ["they have", "one of them"] : ["it has", one];
  return `You removed ${listed(had)} from Hub, and ${have} this folder. This adds a new project. To get ${back} back instead, open Projects, then More, then Removed projects.`;
}
