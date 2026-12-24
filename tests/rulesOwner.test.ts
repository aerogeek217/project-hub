import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { rulesHere } from "../apps/desktop/rules";
import type { RulesResult, RuleText } from "../packages/contracts/rules";
import { rulesNow } from "../packages/core/rulesText";
import { openCatalog } from "../packages/sqlite";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import { boatyard, dinghy, forDocument, forProject, knots, set, shared } from "./fixtures/rules";

/* What only the owner's window does with the rules for agents (B156, PH-67, ADR 0080). */

const uuid = () => crypto.randomUUID();
async function hub(profile: string) {
  const store = await openCatalog(join(profile, "catalog.sqlite"));
  const desk = rulesHere({ store, profile });
  const ask = (input: object) => desk.answer(input);
  const state = () => {
    const reply = ask({ type: "read" });
    if (!reply.ok) throw Error(reply.reason);
    return reply.state;
  };
  const save = (about: ReturnType<typeof forProject>, text: RuleText, more: object = {}) => {
    const now = state().texts.find((one) => JSON.stringify(one.about) === JSON.stringify(about));
    return ask({
      ...{ type: "save", requestId: uuid(), about, text, read: now?.n ?? 0 },
      ...more,
    });
  };
  /** What an agent would get, about one project or about none. */
  const sent = (project?: string) => {
    const { view, unapproved } = desk.read();
    return rulesNow(view, project ? { project: { id: project, key: "DIN" } } : {}, unapproved);
  };
  return { store, desk, ask, state, save, sent };
}
const temp = () => mkdtempSync(join(tmpdir(), "hub-rules-owner-"));
const right = (reply: RulesResult) => {
  if (!reply.ok) throw Error(reply.reason);
  return reply;
};

test("the owner writes, reads and changes rules and documents that belong to no project (done when 1, B156)", async () => {
  const profile = temp();
  const h = await hub(profile);
  try {
    expect(h.state()).toEqual({ texts: [], roles: [], suggestions: [], missing: [] });
    expect(h.sent().state).toBe("none");
    right(h.save(shared, boatyard));
    right(h.save(forDocument(uuid()), knots));
    const [rules, page] = h.state().texts;
    expect(rules).toMatchObject({ about: shared, n: 1, text: boatyard });
    expect(page).toMatchObject({ number: 1, n: 1, text: knots });
    expect(rules).not.toHaveProperty("waits");
    expect(h.sent()).toMatchObject({ state: "there", shared: 1, documents: [{ document: 1 }] });
    // An old version is read on its own, and comes back as a new one.
    right(h.save(shared, dinghy));
    const old = right(h.ask({ type: "version", about: shared, n: 1 })).version;
    expect(old?.text).toEqual(boatyard);
    right(h.save(shared, boatyard, { again: 1 }));
    expect(h.state().texts[0]?.versions.map(({ n, again }) => [n, again])).toEqual([
      ...[
        [3, 1],
        [2, undefined],
        [1, undefined],
      ],
    ]);
    // Hidden characters are left out, and the reply says how many.
    expect(right(h.save(shared, set({ may: "- Sweep\u200b\u200b." })))).toMatchObject({
      hidden: 2,
    });
    // Whatever isn't one of the page's requests changes nothing.
    for (const wrong of [{}, { type: "save" }, { type: "version", about: shared, n: 9 }, null])
      expect(h.desk.answer(wrong)).toMatchObject({ ok: false, reason: "invalid" });
  } finally {
    h.store.close();
    rmSync(profile, { recursive: true, force: true });
  }
});

test("rules from a restored backup wait until the owner has read them (security, B156)", async () => {
  const [first, second] = [temp(), temp()];
  const h = await hub(first);
  const { id: boat } = h.store.save({
    ...{ version: 2, requestId: uuid(), expectedRevision: 0 },
    fields: { title: "Dinghy", key: "DIN" },
  });
  const page = forDocument(uuid());
  right(h.save(shared, boatyard));
  right(h.save(forProject(boat), dinghy));
  right(h.save(page, knots));
  h.store.close();
  const backup = await saveBackup(join(first, "catalog.sqlite"));
  const place = join(second, "restored");
  restoreBackup(backup, place);
  const again = await hub(place);
  try {
    // Nothing of it reaches an agent, not even a title.
    expect(again.sent(boat)).toMatchObject({ state: "waits", documents: [] });
    expect(JSON.stringify(again.sent(boat))).not.toContain("Never");
    const { texts, missing } = again.state();
    expect(texts.map(({ waits }) => waits)).toEqual([true, true, true]);
    expect(missing).toEqual([]);
    // A yes counts only for what the page showed.
    const seen = texts.map(({ digest }) => digest);
    expect(again.ask({ type: "use", seen: seen.slice(1) })).toMatchObject({ reason: "changed" });
    expect(again.sent().state).toBe("waits");
    right(again.ask({ type: "use", seen }));
    expect(again.sent(boat)).toMatchObject({ state: "there", shared: 1, project: 1 });
    expect(again.state().texts.some(({ waits }) => waits)).toBe(false);
  } finally {
    again.store.close();
    for (const dir of [first, second]) rmSync(dir, { recursive: true, force: true });
  }
});

test("which document is the owner's message for whom comes with a backup, and counts once they confirm it (security, B156)", async () => {
  const [first, second] = [temp(), temp()];
  const h = await hub(first);
  const [knotsPage, tides] = [uuid(), uuid()];
  right(h.save(forDocument(knotsPage), knots, { role: "checker" }));
  right(h.save(forDocument(tides), { ...knots, title: "Tides" }));
  const roles = () => h.state().roles.map(({ role, document, waits }) => [role, document, waits]);
  expect(roles()).toEqual([["checker", knotsPage, undefined]]);
  const old = await saveBackup(join(first, "catalog.sqlite"));
  right(h.ask({ type: "role", requestId: uuid(), document: tides, role: "checker" }));
  const approved = readFileSync(join(first, "rules-v1.json"), "utf8");
  h.store.close();
  const place = join(second, "restored");
  restoreBackup(old, place);
  // The same computer still has what the owner chose since.
  writeFileSync(join(place, "rules-v1.json"), approved);
  const again = await hub(place);
  try {
    const { texts, roles } = again.state();
    expect(roles).toMatchObject([{ role: "checker", document: knotsPage, waits: true }]);
    expect(texts.some(({ waits }) => waits)).toBe(false);
    // It's only for the owner to copy, so agents still get their rules and documents.
    expect(again.sent()).toMatchObject({ state: "there", documents: [{}, {}] });
    const seen = texts.map(({ digest }) => digest);
    expect(again.ask({ type: "use", seen })).toMatchObject({ reason: "changed" });
    right(again.ask({ type: "use", seen: [...seen, ...roles.map(({ digest }) => digest)] }));
    expect(again.state().roles[0]).not.toHaveProperty("waits");
  } finally {
    again.store.close();
    for (const dir of [first, second]) rmSync(dir, { recursive: true, force: true });
  }
});

test("older data in the place of newer sends no rule the owner has changed or put away since (security, B156)", async () => {
  const profile = temp();
  const path = join(profile, "catalog.sqlite");
  const h = await hub(profile);
  const page = forDocument(uuid());
  right(h.save(shared, boatyard));
  right(h.save(page, knots));
  const old = await saveBackup(path);
  right(h.save(shared, dinghy));
  right(
    h.ask({
      type: "shelve",
      requestId: uuid(),
      document: page.kind === "document" && page.document,
      away: true,
    }),
  );
  const extra = forDocument(uuid());
  right(h.save(extra, { ...knots, title: "Tides" }));
  const approved = readFileSync(join(profile, "rules-v1.json"), "utf8");
  h.store.close();
  // The file of approvals holds digests alone, and none of what is put away.
  expect(approved).not.toContain("keel");
  expect(approved).not.toContain(page.kind === "document" ? page.document : "");
  const place = join(profile, "older");
  restoreBackup(old, place);
  writeFileSync(join(place, "rules-v1.json"), approved);
  const again = await hub(place);
  try {
    expect(again.sent().state).toBe("waits");
    const { texts, missing } = again.state();
    expect(texts.every(({ waits }) => waits)).toBe(true);
    // The newest document isn't in this data, and the page can say so.
    expect(missing).toEqual([extra.kind === "document" && `document:${extra.document}`]);
    // Saving one of them is a yes to that one alone.
    right(again.save(shared, set({ also: "Write short notes." })));
    expect(again.state().texts[0]).not.toHaveProperty("waits");
    expect(again.sent().state).toBe("waits");
    right(again.ask({ type: "use", seen: again.state().texts.map(({ digest }) => digest) }));
    expect(again.sent()).toMatchObject({ state: "there", shared: 2 });
    expect(again.state().missing).toEqual([]);
  } finally {
    again.store.close();
    rmSync(profile, { recursive: true, force: true });
  }
});

test("without a word of what was approved, or when it can't be written, nothing new is sent (security, B156)", async () => {
  const profile = temp();
  const file = join(profile, "rules-v1.json");
  const h = await hub(profile);
  try {
    right(h.save(shared, boatyard));
    writeFileSync(file, "not json");
    expect(h.sent().state).toBe("waits");
    right(h.ask({ type: "use", seen: h.state().texts.map(({ digest }) => digest) }));
    expect(h.sent().state).toBe("there");
    // A folder in its place can't be replaced by the file.
    rmSync(file);
    mkdirSync(join(file, "in the way"), { recursive: true });
    expect(h.save(shared, dinghy)).toMatchObject({ ok: false, reason: "storage" });
    expect(h.state().texts[0]).toMatchObject({ n: 1, text: boatyard, waits: true });
    rmSync(file, { recursive: true });
    expect(h.sent().state).toBe("waits");
  } finally {
    h.store.close();
    rmSync(profile, { recursive: true, force: true });
  }
});

test("taking all rules back leaves none, and that needs no confirming after a restore (B156)", async () => {
  const profile = temp();
  const h = await hub(profile);
  try {
    right(h.save(shared, boatyard));
    right(h.save(shared, set()));
    expect(h.sent()).toMatchObject({ state: "none", shared: 2 });
    expect(JSON.parse(readFileSync(join(profile, "rules-v1.json"), "utf8")).approved).toEqual({});
  } finally {
    h.store.close();
    rmSync(profile, { recursive: true, force: true });
  }
});
