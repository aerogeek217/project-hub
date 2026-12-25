import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { bringDictionary, checkSpelling, dictionary } from "../apps/desktop/spelling";

/* The dictionary Hub brings along, so that a start fetches none (B90, S01). tests/start.mjs starts
   the app itself and reads what it asked the network for. */
const from = "apps/desktop/dictionaries";
const ours = readFileSync(join(from, dictionary));
let profile: string;
beforeEach(() => {
  profile = mkdtempSync(join(tmpdir(), "hub-spelling-"));
});
afterEach(() => rmSync(profile, { recursive: true, force: true }));
const there = () => join(profile, "Dictionaries", dictionary);

test("the dictionary is the one that came with Electron, and its terms go along (B90)", () => {
  expect(createHash("sha256").update(ours).digest("hex")).toBe(
    "b0d80e6b6c5491879365e176ecbd98074602a663429bcfcfb0a5a8375c051f13",
  );
  const { build } = JSON.parse(readFileSync("package.json", "utf8"));
  const terms = "en-US-LICENSE.txt";
  expect(build.extraResources).toContainEqual({
    from: `dist/${terms}`,
    to: `dictionaries/${terms}`,
  });
  expect(readFileSync("build.mjs", "utf8")).toContain(`"${dictionary}", "${terms}"`);
  const text = readFileSync(join(from, terms), "utf8");
  for (const owner of [
    "Kevin Atkinson",
    "Princeton University",
    "J Ross Beresford",
    "Geoff Kuenning",
  ])
    expect(text).toContain(owner);
});

test("it is put where Electron looks, and a broken one is replaced (B90)", () => {
  expect(bringDictionary(from, profile)).toBe(true);
  expect(readFileSync(there()).equals(ours)).toBe(true);
  writeFileSync(there(), ours.subarray(0, 1000));
  expect(bringDictionary(from, profile)).toBe(true);
  expect(readFileSync(there()).equals(ours)).toBe(true);
  expect(readdirSync(join(profile, "Dictionaries"))).toEqual([dictionary]);
});

test("without a dictionary the checker is off, and nothing is fetched either way (B90)", () => {
  // Something else is where the folder should be.
  writeFileSync(join(profile, "Dictionaries"), "");
  expect(bringDictionary(from, profile)).toBe(false);
  rmSync(join(profile, "Dictionaries"));
  mkdirSync(there(), { recursive: true });
  expect(bringDictionary(from, profile)).toBe(false);
  expect(readdirSync(join(profile, "Dictionaries"))).toEqual([dictionary]);
  expect(bringDictionary(join(from, "none"), profile)).toBe(false);
  for (const has of [true, false]) {
    const session = {
      setSpellCheckerDictionaryDownloadURL: vi.fn(),
      setSpellCheckerLanguages: vi.fn(),
      setSpellCheckerEnabled: vi.fn(),
    };
    checkSpelling(session, has);
    const url = session.setSpellCheckerDictionaryDownloadURL.mock.calls[0]?.[0];
    expect(url).not.toMatch(/^(https?|ftp|wss?|file):/);
    expect(session.setSpellCheckerLanguages.mock.calls).toEqual(has ? [[["en-US"]]] : []);
    expect(session.setSpellCheckerEnabled.mock.calls).toEqual(has ? [] : [[false]]);
  }
});
