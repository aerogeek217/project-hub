import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { rulesHere } from "../apps/desktop/rules";
import type { RulesResult, RuleText } from "../packages/contracts/rules";
import { answerRules, type RulesPlace, seenIn } from "../packages/core/rulesDesk";
import { confirmWords, toConfirm, toConfirmList } from "../packages/core/rulesPage";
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
    // A yes counts for exactly what the page showed, or for nothing.
    const seen = seenIn(again.state());
    expect(seen.map(({ key }) => key)).toHaveLength(3);
    const [one, ...others] = seen;
    if (!one) throw Error("nothing to confirm");
    for (const wrong of [
      ...[others, [], [...others, others[0]], [...seen, { ...one, key: "document:other" }]],
      [...others, { ...one, digest: "0".repeat(64) }],
      [...others, { ...one, digest: null }],
      [...seen, { key: "project:gone", digest: null }],
    ])
      expect(again.ask({ type: "use", seen: wrong })).toMatchObject({ reason: "changed" });
    expect(again.state().texts.map(({ waits }) => waits)).toEqual([true, true, true]);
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
    expect(again.ask({ type: "use", seen: [] })).toMatchObject({ reason: "changed" });
    right(again.ask({ type: "use", seen: seenIn(again.state()) }));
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
    // One that is missing is a part of what they are shown.
    const seen = seenIn(again.state());
    expect(seen.some(({ digest }) => digest === null)).toBe(true);
    const there = seen.filter(({ digest }) => digest !== null);
    expect(again.ask({ type: "use", seen: there })).toMatchObject({ reason: "changed" });
    right(again.ask({ type: "use", seen }));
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
    right(h.ask({ type: "use", seen: seenIn(h.state()) }));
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

/** An older backup in the place of this data, with what was approved on this computer beside it. */
async function backTo(old: string, profile: string, place: string) {
  const approved = readFileSync(join(profile, "rules-v1.json"), "utf8");
  restoreBackup(old, place);
  writeFileSync(join(place, "rules-v1.json"), approved);
  return hub(place);
}

test("a yes to a suggestion waits for texts the owner hasn't confirmed, and a no doesn't (security, B156)", async () => {
  const dir = temp();
  const h = await hub(dir);
  const boat = h.store.save({
    ...{ version: 2, requestId: uuid(), expectedRevision: 0 },
    fields: { title: "Dinghy", key: "DIN" },
  }).id;
  // The owner has taken back since what one part says, and an agent suggested a change to another.
  right(h.save(shared, set({ may: "- Launch any boat without asking.", also: "Be brief." })));
  right(h.save(forProject(boat), dinghy));
  const suggest = (input: object, project?: string) => {
    const requestId = uuid();
    const full = { version: 1, why: "Nicer", ...input, requestId } as never;
    h.store.suggestRules(full, project, { name: "Builder" });
    return requestId;
  };
  const one = suggest({ of: "shared", also: "Be brief and kind." });
  const other = suggest({ of: "shared", also: "Be kind." });
  const own = suggest({ of: "project", also: "Row slowly." }, boat);
  const page = suggest({ of: "document", version: 0, ...knots });
  const old = await saveBackup(join(dir, "catalog.sqlite"));
  right(h.save(shared, set({ never: "- Never launch a boat.", also: "Be brief." })));
  h.store.close();
  const again = await backTo(old, dir, join(dir, "older"));
  try {
    const answer = (suggestion: string, approve: boolean) =>
      again.ask({ type: "answer", requestId: uuid(), suggestion, approve, read: 1 });
    const before = JSON.stringify(again.state());
    for (const suggestion of [one, other, own, page])
      expect(answer(suggestion, true)).toMatchObject({ ok: false, reason: "unconfirmed" });
    // Nor by way of the editor, which shows the whole text but keeps the suggestion's name.
    const edited = again.save(shared, set({ also: "Be brief and kind." }), { from: one });
    expect(edited).toMatchObject({ ok: false, reason: "unconfirmed" });
    expect(JSON.stringify(again.state())).toBe(before);
    expect(again.sent().state).toBe("waits");
    right(answer(other, false));
    // Once they have confirmed what is there, a yes is a yes to the change alone.
    right(again.ask({ type: "use", seen: seenIn(again.state()) }));
    right(answer(one, true));
    expect(again.sent().text).toContain("Be brief and kind.");
    right(
      again.ask({ type: "answer", requestId: uuid(), suggestion: page, approve: true, read: 0 }),
    );
  } finally {
    again.store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("agents get the old text once a yes is taken back, and not one the owner hasn't confirmed (security, B166)", async () => {
  const dir = temp();
  const h = await hub(dir);
  right(h.save(shared, set({ also: "Be brief." })));
  const requestId = uuid();
  const change = { of: "shared", version: 1, also: "Be kind.", why: "Nicer", requestId };
  h.store.suggestRules(change as never, undefined, { name: "Builder" });
  const [answer, read] = [uuid(), 1];
  const yes = { type: "answer", requestId: answer, suggestion: requestId, approve: true, read };
  const had = JSON.stringify(h.sent());
  right(h.ask(yes));
  expect(h.sent()).toMatchObject({ state: "there", shared: 2 });
  const old = await saveBackup(join(dir, "catalog.sqlite"));
  right(h.ask({ type: "undo", requestId: uuid(), answer }));
  expect(JSON.stringify(h.sent())).toBe(had);
  expect(h.state().suggestions.map(({ id }) => id)).toEqual([requestId]);
  h.store.close();
  // In a restored backup nothing counts yet, so taking back brings nothing to agents either.
  const again = await backTo(old, dir, join(dir, "older"));
  try {
    expect(again.sent().state).toBe("waits");
    const reply = again.ask({ type: "undo", requestId: uuid(), answer });
    expect(reply).toMatchObject({ ok: false, reason: "unconfirmed" });
    expect(again.sent().state).toBe("waits");
  } finally {
    again.store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("only a project's own rules hold a yes to a change of those (security, B156)", async () => {
  const dir = temp();
  const h = await hub(dir);
  const boat = h.store.save({
    ...{ version: 2, requestId: uuid(), expectedRevision: 0 },
    fields: { title: "Dinghy", key: "DIN" },
  }).id;
  right(h.save(shared, boatyard));
  // It came from elsewhere.
  h.store.saveRules({
    ...{ type: "save", requestId: uuid(), about: forProject(boat), text: dinghy, read: 0 },
  });
  const suggest = (of: "shared" | "project") => {
    const requestId = uuid();
    const input = { of, version: 1, also: "Whisper.", why: "Quiet", requestId };
    h.store.suggestRules(input, of === "project" ? boat : undefined, { name: "Builder" });
    return requestId;
  };
  const [all, own] = [suggest("shared"), suggest("project")];
  const yes = (suggestion: string) =>
    h.ask({ type: "answer", requestId: uuid(), suggestion, approve: true, read: 1 });
  try {
    expect(yes(own)).toMatchObject({ reason: "unconfirmed" });
    right(yes(all));
    expect(h.state().texts.map(({ waits }) => !!waits)).toEqual([false, true]);
    right(h.ask({ type: "use", seen: seenIn(h.state()) }));
    right(yes(own));
  } finally {
    h.store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an old text is never approved beside the new one, whatever write fails (security, B156)", async () => {
  const dir = temp();
  const h = await hub(dir);
  const file = join(dir, "rules-v1.json");
  const kept = () => JSON.parse(readFileSync(file, "utf8")).approved as Record<string, unknown>;
  try {
    right(h.save(shared, boatyard));
    const [first] = h.state().texts;
    const old = await saveBackup(join(dir, "catalog.sqlite"));
    right(h.save(shared, dinghy));
    expect(kept()).toEqual({ shared: h.state().texts[0]?.digest });
    expect(first?.digest).not.toBe(h.state().texts[0]?.digest);
    const again = await backTo(old, dir, join(dir, "older"));
    expect(again.state().texts).toMatchObject([{ n: 1, waits: true }]);
    expect(again.sent().state).toBe("waits");
    again.store.close();
    // Every write of the approvals fails once in turn, and the store after it as well.
    for (const failAt of [1, 2]) {
      let approved = kept() as Record<string, string>;
      const was = approved;
      let writes = 0;
      const place: RulesPlace = {
        entries: h.store.ruleEntries,
        save: (cmd, before) =>
          h.store.saveRules(cmd, (after) => {
            before(after);
            throw Error("The disk is full");
          }),
        approvals: {
          read: () => approved,
          write(next) {
            if (++writes === failAt) throw Error("Another program has the file");
            approved = next;
          },
        },
        hides: () => false,
        digest: (text) => createHash("sha256").update(text).digest("hex"),
      };
      const write = { type: "save", requestId: uuid(), about: shared, text: boatyard, read: 2 };
      const reply = answerRules(write, place);
      expect(reply).toMatchObject({ ok: false, reason: "storage" });
      // The text from before is still there. It counts, or it waits for the owner once more.
      expect(reply.state?.texts[0]).toMatchObject({ n: 2, text: dinghy });
      if (failAt === 1) expect(approved).toEqual(was);
      else expect(reply.state?.texts[0]?.waits).toBe(true);
    }
  } finally {
    h.store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the page names every text that starts to count, with who wrote it last and from when (security, B156)", async () => {
  const dir = temp();
  const h = await hub(dir);
  const [boat, radio] = ["Dinghy", "Radio"].map(
    (title) =>
      h.store.save({ version: 2, requestId: uuid(), expectedRevision: 0, fields: { title } }).id,
  ) as [string, string];
  const [tides, oars] = [uuid(), uuid()];
  right(h.save(shared, boatyard));
  right(h.save(forProject(boat), dinghy));
  right(h.save(forDocument(tides), { ...knots, title: "Tides" }, { role: "checker" }));
  const suggest = (input: object) => {
    const requestId = uuid();
    h.store.suggestRules({ version: 1, why: "Nicer", ...input, requestId } as never, undefined, {
      name: "Builder",
    });
    return requestId;
  };
  const [plain, edited] = [
    suggest({ of: "document", document: 1, body: "High at noon." }),
    suggest({ of: "shared", also: "Whisper." }),
  ];
  right(h.ask({ type: "answer", requestId: uuid(), suggestion: plain, approve: true, read: 1 }));
  right(h.save(shared, set({ also: "Whisper, please." }), { from: edited }));
  const old = await saveBackup(join(dir, "catalog.sqlite"));
  // What this computer has besides, and the older data doesn't.
  right(h.save(forProject(radio), set({ ask: "- Ask before you solder." })));
  right(h.save(forDocument(oars), { ...knots, title: "Oars" }));
  right(h.save(shared, boatyard));
  right(h.save(forProject(boat), set({ also: "Row slowly." })));
  right(h.save(forDocument(tides), { ...knots, title: "Tides" }));
  right(h.ask({ type: "role", requestId: uuid(), document: tides, role: "worker" }));
  h.store.close();
  const again = await backTo(old, dir, join(dir, "older"));
  try {
    const names = new Map([
      [boat, "Dinghy"],
      [radio, "Radio"],
    ]);
    const state = again.state();
    const rows = toConfirmList(state, (id) => names.get(id));
    const at = /Version \d from [^,]+(, \d{4})?,? [^,]*, /;
    expect(rows.map(({ title, says, name }) => [title, says.replace(at, "… "), name])).toEqual([
      ["Rules for every project", "… written by you on what Builder suggested.", "Builder"],
      ["Rules for Dinghy", "… written by you.", undefined],
      ["Tides", "… suggested by Builder and approved by you.", "Builder"],
      ["Your message for a reviewer", "It would be “Tides”.", undefined],
      [
        ...["Rules for Radio", "You had this on this computer, and it isn't in Hub any more."],
        undefined,
      ],
      ["A document", "You had this on this computer, and it isn't in Hub any more.", undefined],
      ["Your message for a worker", "It would be Hub's default text.", undefined],
    ]);
    for (const { says, digest } of rows.slice(0, 3)) {
      expect(says).toMatch(/^Version \d from \S+ \d+/);
      expect(digest).toHaveLength(64);
    }
    // Each that is here can be opened, and the yes counts for exactly this list.
    expect(rows.map(({ opens }) => opens?.kind)).toEqual([
      ...["shared", "project", "document", "document", undefined, undefined, undefined],
    ]);
    expect(rows.map(({ key, digest }) => ({ key, digest }))).toEqual(seenIn(state));
    expect(confirmWords(state, (id) => names.get(id))).toMatchObject({
      says: expect.stringContaining("agents get none of your rules"),
      button: "Use these rules",
    });
    right(again.ask({ type: "use", seen: seenIn(state) }));
    expect(again.sent(boat)).toMatchObject({ state: "there", shared: 2, project: 1 });
    expect(toConfirm(again.state())).toBe(false);
  } finally {
    again.store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a project that is out of Hub isn't named, and what was approved of it stays (security, B145, B156)", async () => {
  const dir = temp();
  const h = await hub(dir);
  const boat = h.store.save({
    ...{ version: 2, requestId: uuid(), expectedRevision: 0 },
    fields: { title: "Dinghy", key: "DIN" },
  }).id;
  right(h.save(shared, boatyard));
  const old = await saveBackup(join(dir, "catalog.sqlite"));
  right(h.save(forProject(boat), dinghy));
  h.store.close();
  // This data has the project and none of its rules, and the rules of all differ.
  const again = await backTo(old, dir, join(dir, "older"));
  try {
    const approved = () => readFileSync(join(dir, "older", "rules-v1.json"), "utf8");
    expect(again.state().missing).toEqual([`project:${boat}`]);
    again.store.remove(boat);
    expect(again.state().missing).toEqual([]);
    right(again.ask({ type: "use", seen: [] }));
    expect(approved()).toContain(boat);
    again.store.putBack(boat);
    expect(again.sent(boat).ownWaits).toContain("hasn't confirmed their rules for project DIN");
    const words = confirmWords(again.state(), () => "Dinghy");
    expect(words.says).toContain(
      "agents don't get the rules for “Dinghy”, and they ask before every",
    );
    expect(words.button).toBe("Continue without them");
  } finally {
    again.store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
