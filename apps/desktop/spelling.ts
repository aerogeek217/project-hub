import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Session } from "electron";

/*
 * The spelling checker on Windows and Linux (S01, B90). Electron would fetch its dictionary from a
 * server of Google's the first time Hub starts, so Hub brings the English one along. macOS checks
 * spelling with its own.
 */
/** The one Electron looks for, by its version. The start test says so when that changes. */
export const dictionary = "en-US-10-2.bdic";
/** Goes nowhere: Electron knows no such kind of address, so nothing leaves the computer. */
const nowhere = "hub-has-its-own:///";

/** Puts the dictionary where Electron looks for it, before it looks. False when that doesn't work. */
export function bringDictionary(from: string, profile: string) {
  const folder = join(profile, "Dictionaries");
  const at = join(folder, dictionary);
  const next = `${at}.${process.pid}`;
  try {
    const ours = readFileSync(join(from, dictionary));
    try {
      if (readFileSync(at).equals(ours)) return true;
    } catch {
      // Not there yet.
    }
    mkdirSync(folder, { recursive: true });
    writeFileSync(next, ours);
    renameSync(next, at);
    return true;
  } catch {
    try {
      rmSync(next, { force: true });
    } catch {
      // There is no folder for it to be in.
    }
    return false;
  }
}
/** Checks spelling with that one alone, and not at all without it. */
export function checkSpelling(
  session: Pick<
    Session,
    "setSpellCheckerDictionaryDownloadURL" | "setSpellCheckerLanguages" | "setSpellCheckerEnabled"
  >,
  has: boolean,
) {
  session.setSpellCheckerDictionaryDownloadURL(nowhere);
  if (has) session.setSpellCheckerLanguages(["en-US"]);
  else session.setSpellCheckerEnabled(false);
}
