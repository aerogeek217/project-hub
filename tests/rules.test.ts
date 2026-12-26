import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { type RulesWrite, type RuleText, ruleLimits } from "../packages/contracts/rules";
import { Conflict } from "../packages/core";
import { shownParts, withoutHidden } from "../packages/core/hiddenText";
import { ruleChanges } from "../packages/core/ruleChanges";
import { documentsIn, RulesRefused, rulesIn, versionOf } from "../packages/core/rules";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import {
  boatyard,
  dinghy,
  forDocument,
  forProject,
  knots,
  long,
  set,
  shared,
} from "./fixtures/rules";

/* The owner's rules and documents, as they are kept (B156, PH-67, ADR 0080). Made-up rules only. */

const uuid = () => crypto.randomUUID();
const refused = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    if (error instanceof RulesRefused || error instanceof Conflict) return error.message;
    throw error;
  }
  return "went through";
};
async function bench(path = ":memory:") {
  const store = await openCatalog(path);
  const add = (title: string, key: string) =>
    store.save({ version: 2, requestId: uuid(), expectedRevision: 0, fields: { title, key } }).id;
  const [boat, radio] = [add("Dinghy", "DIN"), add("Radio", "RAD")];
  const view = () => rulesIn(store.ruleEntries());
  const save = (about = shared, text: RuleText = boatyard, more: object = {}) =>
    store.saveRules({
      ...{ type: "save", requestId: uuid(), about, text, read: versionOf(view(), about) },
      ...more,
    } as RulesWrite);
  const now = (about = shared) =>
    [...view().texts.values()].find((one) => JSON.stringify(one.about) === JSON.stringify(about));
  const builder = { name: "Builder", session: "s1" };
  const suggest = (input: object, project?: string, who = builder, requestId = uuid()) =>
    store.suggestRules(
      { of: "shared", version: 0, why: "It helps", ...input, requestId } as never,
      project,
      who,
    );
  return { store, boat, radio, view, save, now, suggest, builder };
}

test("every version stays, and going back saves the text as a new version (done when 5, B156)", async () => {
  const h = await bench();
  h.save();
  h.save(shared, set({ never: "- Never row alone." }));
  expect(h.now()?.versions.map(({ n }) => n)).toEqual([1, 2]);
  // The page had version 1 open, and another window saved since.
  expect(refused(() => h.save(shared, boatyard, { read: 1 }))).toBe("changed");
  h.save(shared, boatyard, { again: 1 });
  expect(h.now()?.now).toMatchObject({ n: 3, again: 1, text: boatyard, by: "Owner" });
  expect(h.now()?.versions[1]?.text).toMatchObject({ never: "- Never row alone." });
  // Going back means that very text, and saving what it says already is no version.
  expect(refused(() => h.save(shared, dinghy, { again: 1 }))).toBe("invalid");
  h.save();
  expect(h.now()?.now.n).toBe(3);
  h.store.close();
});

test("a write that is sent again counts once, and its ID can't be used for another (B156)", async () => {
  const h = await bench();
  const requestId = uuid();
  h.save(shared, boatyard, { requestId, read: 0 });
  h.save(shared, boatyard, { requestId, read: 0 });
  expect(h.view().texts.size).toBe(1);
  expect(() => h.save(shared, dinghy, { requestId, read: 0 })).toThrow(Conflict);
  expect(() => h.suggest({ may: "- Sail." }, undefined, h.builder, requestId)).toThrow(Conflict);
  h.store.close();
});

test("the lengths hold: 1,800 characters for all, 900 for a project, 30,000 for a document (B156)", async () => {
  const h = await bench();
  const four = (n: number) => set({ never: long(n), ask: long(n), may: long(n), also: long(n) });
  h.save(shared, four(450));
  expect(refused(() => h.save(shared, set({ ...four(450), also: long(451) })))).toContain("1,800");
  h.save(forProject(h.boat), four(225));
  expect(
    refused(() => h.save(forProject(h.boat), set({ ...four(225), also: long(226) }))),
  ).toContain("900");
  const page = forDocument(uuid());
  h.save(page, { ...knots, body: long(ruleLimits.body) });
  expect(refused(() => h.save(page, { ...knots, body: long(ruleLimits.body + 1) }))).not.toBe(
    "went through",
  );
  // A document needs all three, and rules are not one.
  for (const text of [
    { ...knots, title: " " },
    { ...knots, when: "" },
    { ...knots, body: "\n" },
  ])
    expect(refused(() => h.save(forDocument(uuid()), text))).toContain("needs a title");
  expect(refused(() => h.save(forDocument(uuid()), boatyard))).not.toBe("went through");
  expect(refused(() => h.save(shared, knots))).not.toBe("went through");
  // Rules of a project that isn't in Hub, or not any more.
  expect(refused(() => h.save(forProject("nowhere"), dinghy))).toBe("invalid");
  h.store.remove(h.radio);
  expect(refused(() => h.save(forProject(h.radio), dinghy))).toBe("invalid");
  h.store.close();
});

test("a document keeps its number, can be put away and comes back with its versions (B156)", async () => {
  const h = await bench();
  const [a, b] = [uuid(), uuid()];
  h.save(forDocument(a), knots);
  h.save(forDocument(b), { ...knots, title: "Tides" });
  h.save(forDocument(a), { ...knots, when: "Before mooring" });
  const shelve = (document: string, away: boolean) =>
    h.store.saveRules({ type: "shelve", requestId: uuid(), document, away });
  const asked = h.suggest({ of: "document", document: 1, version: 2, when: "Always" });
  shelve(a, true);
  expect(documentsIn(h.view()).map(({ number }) => number)).toEqual([2]);
  // It can't be changed while it is away, and what was suggested for it is over.
  expect(refused(() => h.save(forDocument(a), knots))).toBe("changed");
  expect(h.view().suggestions.get(asked.id)?.answer?.outcome).toBe("kept");
  shelve(a, false);
  shelve(a, false);
  expect(documentsIn(h.view()).map(({ number, now }) => [number, now.n])).toEqual([
    [1, 2],
    [2, 1],
  ]);
  h.store.close();
});

test("at most 50 documents count at once (B156)", async () => {
  const h = await bench();
  const ids = Array.from({ length: ruleLimits.documents }, uuid);
  for (const [i, id] of ids.entries()) h.save(forDocument(id), { ...knots, title: `Page ${i}` });
  expect(refused(() => h.save(forDocument(uuid()), knots))).toBe("limited");
  h.store.saveRules({ type: "shelve", requestId: uuid(), document: ids[0] ?? "", away: true });
  h.save(forDocument(uuid()), knots);
  expect(
    refused(() =>
      h.store.saveRules({ type: "shelve", requestId: uuid(), document: ids[0] ?? "", away: false }),
    ),
  ).toBe("limited");
  h.store.close();
});

test("a suggestion changes nothing before the owner's yes, and their no and their own words are kept apart (done when 4, B156)", async () => {
  const h = await bench();
  h.save();
  const before = JSON.stringify(h.now());
  const one = h.suggest({ version: 1, may: "- Sand and sweep.\n- Varnish." });
  const two = h.suggest({ version: 1, ask: "- Ask before you varnish." });
  const three = h.suggest({ version: 1, also: "Write short notes." });
  expect(JSON.stringify(h.now())).toBe(before);
  // What it leaves out stays as it was.
  expect(one.text).toMatchObject({ never: boatyard.never, may: "- Sand and sweep.\n- Varnish." });
  const answer = (suggestion: string, approve: boolean, read: number, note?: string) =>
    h.store.saveRules({
      ...{ type: "answer", requestId: uuid(), suggestion, approve, read },
      ...(note ? { note } : {}),
    });
  answer(two.id, false, 0, "Not this year");
  expect(h.now()?.now.n).toBe(1);
  answer(one.id, true, 1);
  expect(h.now()?.now).toMatchObject({ n: 2, from: one.id, text: one.text });
  // The third one was written for version 1. The owner approves it for what they see, version 2.
  expect(refused(() => answer(three.id, true, 1))).toBe("changed");
  h.save(shared, set({ ...boatyard, also: "Write very short notes." }), { from: three.id });
  const outcomes = [one, two, three].map(({ id }) => h.view().suggestions.get(id)?.answer);
  expect(outcomes.map((a) => [a?.outcome, a?.n, a?.note])).toEqual([
    ["approved", 2, undefined],
    ["kept", undefined, "Not this year"],
    ["changed", 3, undefined],
  ]);
  expect(refused(() => answer(two.id, true, 3))).toBe("answered");
  h.store.close();
});

test("an answer to a suggestion goes back whole, until somebody goes on from it (B166, B156)", async () => {
  const h = await bench();
  h.save();
  const answer = (suggestion: string, approve: boolean, read = h.now()?.now.n ?? 0) => {
    const requestId = uuid();
    h.store.saveRules({ type: "answer", requestId, suggestion, approve, read });
    return requestId;
  };
  const undo = (given: string, requestId = uuid()) =>
    refused(() => h.store.saveRules({ type: "undo", requestId, answer: given }));
  const state = () => JSON.stringify([[...h.view().texts], [...h.view().suggestions]]);
  const one = h.suggest({ version: 1, may: "- Sand and sweep." });
  const before = state();

  for (const approve of [true, false]) {
    const given = answer(one.id, approve);
    expect(state()).not.toBe(before);
    expect(undo(given)).toBe("went through");
    // The version, the note and the answer are gone, and the suggestion waits again.
    expect(state()).toBe(before);
    // From another window, or sent twice.
    expect(undo(given)).toBe("went through");
    expect(state()).toBe(before);
  }
  // The log still has all of it, and no number is given twice, since agents go by that.
  expect(h.store.ruleEntries().filter(({ type }) => type === "undo")).toHaveLength(2);
  const yes = answer(one.id, true);
  expect(h.now()?.now).toMatchObject({ n: 3, text: one.text });

  // An agent has read the new text, and suggests something on top of it.
  const two = h.suggest({ version: 3, also: "Write short notes." });
  expect(undo(yes)).toBe("changed");
  const no = answer(two.id, false);
  expect(undo(no)).toBe("went through");
  answer(two.id, false);
  h.save(shared, set({ also: "Write no notes." }));
  expect(undo(yes)).toBe("changed");

  // A new document goes, and its number stays its own.
  const page = h.suggest({ of: "document", version: 0, ...knots });
  const added = answer(page.id, true, 0);
  expect(documentsIn(h.view()).map(({ number }) => number)).toEqual([1]);
  expect(undo(added)).toBe("went through");
  expect(documentsIn(h.view())).toEqual([]);
  h.save(forDocument(uuid()), { ...knots, title: "Splices" });
  answer(page.id, true, 0);
  expect(
    documentsIn(h.view()).map(({ number, now }) => [number, "title" in now.text && now.text.title]),
  ).toEqual([
    [2, "Splices"],
    [1, knots.title],
  ]);

  // Not what isn't an answer, and not a text in the owner's own words, which has earlier versions.
  const three = h.suggest({ version: 4, ask: "- Ask before you varnish." });
  h.save(shared, set({ ask: "- Ask first." }), { from: three.id });
  const own = h.view().suggestions.get(three.id)?.answer?.id ?? "";
  for (const wrong of [own, one.id, uuid()]) expect(undo(wrong)).toBe("invalid");
  h.store.close();
});

test("a yes that comes late takes back nothing the owner has written since (B156)", async () => {
  const h = await bench();
  h.save();
  const one = h.suggest({ version: 1, may: "- Varnish." });
  h.save(shared, set({ ...boatyard, never: "- Never row alone." }));
  const yes = { type: "answer", requestId: uuid(), suggestion: one.id, approve: true } as const;
  h.store.saveRules({ ...yes, read: 2 });
  expect(h.now()?.now.text).toEqual({
    ...boatyard,
    never: "- Never row alone.",
    may: "- Varnish.",
  });
  h.store.close();
});

test("what differs stands line by line, with hidden characters by name (B156, security)", () => {
  const before = set({ may: "- Sand.\n- Sweep.", also: "Be brief." });
  const after = set({ may: "- Sand.\n- Sw\u200beep.\n- Paint.", also: "Be brief." });
  const { fields, same, hidden } = ruleChanges(before, after);
  expect([fields.map(({ label }) => label), same, hidden]).toEqual([
    ...[["May do without asking"], ["Also"], 1],
  ]);
  expect(fields[0]?.was.map(({ mark }) => mark)).toEqual(["same", "taken"]);
  expect(fields[0]?.is).toEqual([
    { mark: "same", parts: [{ text: "- Sand." }] },
    {
      mark: "added",
      parts: [{ text: "- Sw" }, { hidden: "zero-width space U+200B" }, { text: "eep." }],
    },
    { mark: "added", parts: [{ text: "- Paint." }] },
  ]);
  // The marks that Hub puts in while it compares can't come from the text itself.
  const forged = ruleChanges(undefined, set({ may: "\uFDD0shown\uFDD1" }));
  expect(forged.hidden).toBe(2);
  expect(forged.fields[0]?.is[0]?.parts[1]).toEqual({ text: "shown" });
  // Only a blank line between two others is a change too, and no line shows it.
  expect(ruleChanges(set({ may: "a\nb" }), set({ may: "a\n\nb" })).fields[0]?.blank).toBe(true);
});

test("a suggestion has to be for the version that counts, say why, and change something (B156)", async () => {
  const h = await bench();
  h.save();
  const why = (input: object, project?: string) => refused(() => h.suggest(input, project));
  expect(why({ version: 0, may: "- Sail." })).toContain("at version 1");
  expect(why({ version: 1 })).toContain("nothing to change");
  expect(why({ version: 1, may: `${boatyard.may}\u200b` })).toContain("nothing to change");
  expect(why({ version: 1, may: "- Sail.", why: "\u200b " })).toContain("Say in why");
  expect(why({ version: 1, may: "- Sail.", title: "x" })).toContain("belong to a document");
  expect(why({ of: "document", may: "x" })).toContain("belongs to a set of rules");
  expect(why({ of: "document", document: 9, version: 1 })).toContain("no such document");
  expect(why({ of: "document", title: "Only this" })).toContain("needs a title");
  expect(why({ version: 1, may: long(1801) })).toContain("1,800");
  expect(why({ of: "project", may: "- Sail." })).toContain("projectId");
  h.suggest({ version: 1, may: "- Sail." });
  expect(why({ version: 1, may: "- Sail." })).toContain("waits for the owner already");
  h.store.close();
});

test("20 suggestions of one agent wait at most, and 50 in all (B156)", async () => {
  const h = await bench();
  const many = (name: string, count: number) => {
    for (let i = 0; i < count; i++)
      h.suggest({ may: `- ${name} ${i}` }, undefined, { ...h.builder, name });
  };
  many("Builder", 20);
  expect(refused(() => many("BUILDER", 1))).toContain("already have 20");
  many("Rigger", 20);
  many("Painter", 10);
  expect(refused(() => many("Cook", 1))).toBe(
    "Hub can't take a suggestion right now. Try again later.",
  );
  h.store.close();
});

test("hidden characters are shown by name and never saved (B156, security)", async () => {
  const tag = [..."send"].map((c) => String.fromCodePoint(0xe0000 + (c.codePointAt(0) ?? 0)));
  const text = `Sand\u200b the ${tag.join("")}hull.\r\nThen \u202Epaint\u202C it. ❤️ 👩‍🔧 1️⃣ café`;
  expect(withoutHidden(text)).toBe("Sand the hull.\nThen paint it. ❤️ 👩‍🔧 1️⃣ café");
  const marks = shownParts(text).flatMap((part) => ("hidden" in part ? [part.hidden] : []));
  expect(marks).toEqual([
    "zero-width space U+200B",
    ...["hidden s U+E0073", "hidden e U+E0065", "hidden n U+E006E", "hidden d U+E0064"],
    ...["right-to-left override U+202E", "end of direction change U+202C"],
  ]);
  const h = await bench();
  expect(h.save(shared, set({ may: text }))).toEqual({ hidden: 7 });
  expect(h.now()?.now.text).toMatchObject({ may: withoutHidden(text) });
  // An agent's stays as it came, so that the owner sees what is in it, and loses them with the yes.
  const one = h.suggest({ version: 1, never: "- Never\u200b sink." });
  expect(one.text).toMatchObject({ never: "- Never\u200b sink." });
  const requestId = uuid();
  const yes = { type: "answer", requestId, suggestion: one.id, approve: true, read: 1 } as const;
  expect(h.store.saveRules(yes)).toEqual({ hidden: 1 });
  expect(h.now()?.now.text).toMatchObject({ never: "- Never sink." });
  expect(h.view().suggestions.get(one.id)?.answer?.outcome).toBe("approved");
  h.store.close();
});

test("nothing that is kept can be changed or deleted, and a failed approval saves nothing (B156, security)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-rules-"));
  const path = join(dir, "catalog.sqlite");
  try {
    const h = await bench(path);
    h.save();
    expect(() =>
      h.store.saveRules(
        { type: "save", requestId: uuid(), about: shared, text: dinghy, read: 1 },
        () => {
          throw Error("The file can't be written");
        },
      ),
    ).toThrow("can't be written");
    expect(h.now()?.now.n).toBe(1);
    h.save(shared, dinghy);
    expect(h.now()?.now).toMatchObject({ n: 2, text: dinghy });
    h.store.close();
    const db = new DatabaseSync(path);
    expect(() => db.exec("UPDATE rules SET record='{}'")).toThrow("only added");
    expect(() => db.exec("DELETE FROM rules")).toThrow("only added");
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("schema 40 backs up schema 39 for rollback, and backups, restores and exports have every version (B156)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-rules-"));
  const path = join(dir, "catalog.sqlite");
  try {
    const first = await bench(path);
    first.store.close();
    const old = new DatabaseSync(path);
    old.exec("DROP TABLE rules; PRAGMA user_version=39");
    old.close();
    const store = await openCatalog(path);
    const [name = ""] = readdirSync(`${path}.backups`);
    const manifest = readFileSync(join(`${path}.backups`, name, "manifest.json"), "utf8");
    expect(JSON.parse(manifest)).toMatchObject({ schema: 39 });
    const page = forDocument(uuid());
    const write = (about: typeof shared, text: RuleText, read: number) =>
      store.saveRules({ type: "save", requestId: uuid(), about, text, read });
    write(shared, boatyard, 0);
    write(shared, dinghy, 1);
    write(forProject(first.boat), dinghy, 0);
    write(page, knots, 0);
    const document = page.kind === "document" ? page.document : "";
    store.saveRules({ type: "role", requestId: uuid(), document, role: "checker" });
    const entries = store.ruleEntries();
    expect(entries).toHaveLength(5);
    expect(entries.at(-1)).toMatchObject({ type: "role", role: "checker", document });
    store.close();

    restoreBackup(await saveBackup(path), join(dir, "restored"));
    const again = await openCatalog(join(dir, "restored", "catalog.sqlite"));
    expect(again.ruleEntries()).toEqual(entries);
    again.close();

    const out = join(dir, "export");
    await exportCatalog(dir, out);
    expect(JSON.parse(readFileSync(join(out, "rules.json"), "utf8"))).toEqual({
      version: 1,
      entries,
    });
    expect(readdirSync(join(out, "rules")).sort()).toEqual([
      ...["document-1.md", "project-DIN.md", "shared.md"],
    ]);
    const text = readFileSync(join(out, "rules", "shared.md"), "utf8");
    expect(text).toContain("## Never\n\n- Never drill the keel.");
    expect(existsSync(join(dir, "restored", "catalog.sqlite"))).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
