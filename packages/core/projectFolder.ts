import type { Signal } from "../contracts/discovery";
import type { ChosenFolder, Holder } from "../contracts/projects";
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
/** The labels in a field of a project's form, which holds them with commas between. */
export const labelsIn = (text: string) => text.split(",").flatMap((one) => one.trim() || []);
/** The field without some of its labels and with others, which stand where the first of those stood. */
export function swapLabels(text: string, out: readonly string[], put: readonly string[] = []) {
  const now = labelsIn(text);
  const kept = now.filter((one) => !out.includes(one));
  const has = new Set(kept.map((one) => one.toLowerCase()));
  const at = now.findIndex((one) => out.includes(one));
  const come = put.filter((one) => !has.has(one.toLowerCase()));
  kept.splice(at < 0 ? kept.length : at, 0, ...come);
  return kept.join(", ");
}
/** What the owner is told when a removed project had the folder that a new one is to have. */
export function hadFolder(holders: readonly Holder[]) {
  const had = holders.filter(({ removed }) => removed).map(({ title }) => quoted(title));
  const [one = "", ...more] = had;
  if (!one) return undefined;
  const [have, back] = more.length
    ? ["they're still linked", "one of them"]
    : ["it's still linked", one];
  return `You removed ${listed(had)} from Hub, but ${have} to this folder. This adds a new project. To get ${back} back instead, open Projects, press the three dots and choose Removed projects.`;
}
/**
 * Whether the folder can be the new project's: `held` when a project in Hub has it, and `removed`
 * when only one the owner took out of Hub has, which is for them to say.
 */
export const folderIs = ({ holders }: Pick<ChosenFolder, "holders">) =>
  holders.some(({ removed }) => !removed) ? "held" : holders.length ? "removed" : "free";
/** Who has the folder already, in the form for a new project. */
export function heldWords({ holders }: Pick<ChosenFolder, "holders">) {
  const names = listed(holders.map(({ title }) => quoted(title, 60)));
  if (folderIs({ holders }) === "held")
    return `${names} already ${holders.length > 1 ? "have" : "has"} this folder, so you can't start a new project from it.`;
  return `You removed ${names} from Hub, but ${holders.length > 1 ? "they're still linked" : "it's still linked"} to this folder.`;
}
