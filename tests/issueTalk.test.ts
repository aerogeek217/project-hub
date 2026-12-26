import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { tools } from "../packages/contracts/clients";
import {
  type DiscussionEntry,
  type DiscussionInput,
  discussionAction,
  discussionEntry,
  type Voice,
} from "../packages/contracts/discussions";
import { discussionDesk } from "../packages/core/discussionDesk";
import {
  findDiscussions,
  nextEntry,
  readDiscussion,
  seenFrom,
  untitled,
} from "../packages/core/discussions";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import { setClock, bench as timed, uuid } from "./timed";

/* Talk about an issue is on the issue (B150, W28, ADR 0079): what is written and kept. */
setClock();
const start = Date.parse("2026-12-22T09:00:00.000Z");
const owner: Voice = { kind: "Owner" };
const agent = (name: string): Voice => ({
  kind: "Agent",
  name,
  grant: `grant-${name.toLowerCase()}`,
  session: "one",
});
const app = agent("App");
const systems = agent("Systems");
const pump = "11111111-1111-4111-8111-111111111111";
const lid = "22222222-2222-4222-8222-222222222222";
/** One discussion, written by the rules a minute apart and read back as stored. */
function bench() {
  const entries: DiscussionEntry[] = [];
  const act = (input: DiscussionInput, by: Voice, more: object = {}) => {
    const id = uuid();
    const at = new Date(start + entries.length * 60_000);
    const write = { id, at, by, items: new Set([pump, lid]), ...more };
    const stored = JSON.stringify(nextEntry(entries, discussionAction.parse(input), write));
    entries.push(discussionEntry.parse(JSON.parse(stored)));
    return id;
  };
  return { entries, act, read: () => readDiscussion(entries) };
}
const refused = (reason: string) => expect.objectContaining({ reason });
const topic: DiscussionInput = {
  type: "start",
  kind: "question",
  subject: "Which seal?",
  body: "Rubber or cork?",
  to: null,
  audience: "project",
};

test("a remark on an issue needs only the issue and what it says (B150)", () => {
  const { entries, act, read } = bench();
  const id = act({ type: "start", item: pump, body: "\n  The seal leaks.  \nSeen twice." }, app);
  expect(read()).toMatchObject({
    id,
    about: pump,
    kind: "update",
    // Its first line, worked out when it is read.
    subject: "The seal leaks.",
    to: null,
    audience: "project",
    state: "none",
    items: [{ id: pump, created: false, project: null }],
  });
  expect(entries[0]).not.toHaveProperty("subject");
  const long = bench();
  long.act({ type: "start", item: pump, kind: "question", body: `${"Seal ".repeat(60)}?` }, app);
  expect(long.read().subject.length).toBeLessThanOrEqual(100);
  expect(long.read().state).toBe("open");
});

test("without an issue everything is still asked for (B150)", () => {
  for (const missing of ["kind", "subject", "to", "audience"]) {
    const { [missing]: _, ...rest } = topic as Record<string, unknown>;
    expect(discussionAction.safeParse(rest).success, missing).toBe(false);
    expect(tools.discuss.safeParse({ action: rest }).success, missing).toBe(false);
    const on = { ...rest, item: missing === "kind" ? pump : "DE-1" };
    expect(tools.discuss.safeParse({ action: on }).success, missing).toBe(true);
  }
  expect(discussionAction.safeParse(topic).success).toBe(true);
});

test("a choice for the owner isn't a topic on an issue (B150)", () => {
  const { act } = bench();
  expect(() => act({ type: "start", item: pump, kind: "decision", body: "Cork?" }, app)).toThrow(
    refused("decide"),
  );
  expect(() =>
    act({ type: "start", item: "33333333-3333-4333-8333-333333333333", body: "Hm." }, app),
  ).toThrow(refused("invalid"));
});

test("a topic moves to an issue and back, and nothing in it changes (B150)", () => {
  const { act, read } = bench();
  const id = act(topic, app);
  const reply = act({ type: "reply", to: null, body: "Cork.", answer: true }, systems);
  const before = read();
  expect(before.about).toBeNull();
  // Whoever started it, the owner, or an agent with full access.
  expect(() => act({ type: "move", item: pump }, systems)).toThrow(refused("mover"));
  act({ type: "move", item: pump }, app);
  const on = read();
  expect(on).toMatchObject({ id, about: pump, subject: "Which seal?", answered: true });
  expect(on.messages).toEqual(before.messages);
  // Moving is no writing, so the topic doesn't come up again.
  expect(on.last).toBe(before.last);
  expect(on.items).toMatchObject([{ id: pump, created: false }]);
  expect(() => act({ type: "move", item: pump }, owner)).toThrow(refused("invalid"));
  act({ type: "move", item: lid }, systems, { full: true });
  expect(read()).toMatchObject({ about: lid, items: [{ id: lid }] });
  act({ type: "move", item: null }, owner);
  expect(read()).toMatchObject({ about: null, items: [], subject: "Which seal?" });
  expect(read().messages).toEqual(before.messages);
  expect(read().messages[1]?.id).toBe(reply);
  expect(() => act({ type: "move", item: null }, owner)).toThrow(refused("invalid"));
});

test("an answered question on an issue is over, and one elsewhere still waits for its asker (B150)", () => {
  const [on, off] = [bench(), bench()];
  on.act({ type: "start", item: pump, kind: "question", body: "Rubber or cork?" }, app);
  off.act(topic, app);
  for (const { act } of [on, off])
    act({ type: "reply", to: null, body: "Cork.", answer: true }, systems);
  const all = [on.read(), off.read()];
  const found = (show: "open" | "resolved") =>
    findDiscussions(all, { show }).map(({ discussion }) => discussion.about);
  expect(found("open")).toEqual([null]);
  expect(found("resolved")).toEqual([pump]);
});

test("another project sees neither the issue nor a line it wasn't given (B150)", () => {
  const { act, entries, read } = bench();
  act({ type: "start", item: pump, body: "The buyer is Example Corp." }, app);
  act({ type: "move", item: lid }, owner);
  act({ type: "share", guest: { project: "other", name: null }, from: null, seen: 2 }, owner, {
    others: () => true,
  });
  act({ type: "reply", to: null, body: "Which seal do you use?", audience: "shared" }, app);
  const guest = seenFrom(read(), { project: "other", name: "Nav" });
  expect(guest).toMatchObject({ about: null, items: [], subject: untitled });
  for (const theirs of ["Example Corp", pump, lid])
    expect(JSON.stringify(guest)).not.toContain(theirs);
  expect(findDiscussions(guest ? [guest] : [], { text: "Example" })).toEqual([]);
  // Whoever gets the first message gets its first line, too.
  act(
    {
      type: "share",
      guest: { project: "third", name: null },
      from: entries[0]?.id ?? null,
      seen: 4,
    },
    owner,
    { others: () => true },
  );
  expect(seenFrom(read(), { project: "third", name: null })).toMatchObject({
    about: null,
    subject: "The buyer is Example Corp.",
  });
  // And a guest moves nothing, whatever its access.
  expect(() =>
    act({ type: "move", item: null }, agent("Nav"), { guest: "other", full: true }),
  ).toThrow(refused("invalid"));
});

const folder = () => mkdtempSync(join(tmpdir(), "hub-issue-talk-"));
const version = (path: string) => {
  const db = new DatabaseSync(path, { readOnly: true });
  const found = db.prepare("PRAGMA user_version").get()?.user_version;
  db.close();
  return found;
};
/** A catalog in which an issue has talk, with one topic that was moved there. */
async function written(path?: string) {
  const b = await timed(path);
  const { p, store, ask, issue } = b;
  const id = issue("Pump housing");
  const step = ask(p, "Builder/x", "claim", { id }).ok
    ? ask(p, "Builder/x", "task", { parent: id, title: "Cut the seal" })
    : undefined;
  const say = (who: string, action: object, discussion?: string, more: object = {}) =>
    ask(p, who, "discuss", { ...(discussion ? { discussion } : {}), action }, more);
  const desk = (request: object) => discussionDesk(store as never)(request);
  const mine = (action: object, discussion: string | null = null) =>
    desk({ type: "write", command: { requestId: uuid(), projectId: p, discussion, action } });
  return { ...b, id, step, say, mine };
}

test("it is written by the issue's key, and a step's talk is on the owner's issue (B150)", async () => {
  const { store, p, id, step, say } = await written();
  const first = say("Nav/z", { type: "start", item: "DE-1", body: "The seal leaks." });
  expect(first).toMatchObject({ ok: true, state: "none", message: { number: 1 } });
  expect(step).toMatchObject({ ok: true, key: "DE-2" });
  say("Nav/z", { type: "start", item: "DE-2", kind: "question", body: "Which seal?" });
  expect(store.discussions(p).map((d) => readDiscussion(d).about)).toEqual([id, id]);
  expect(say("Nav/z", { type: "start", item: "DE-9", body: "Hm." })).toMatchObject({
    ok: false,
    reason: "unavailable",
  });
  const why = say("Nav/z", { type: "start", item: "DE-1", kind: "decision", body: "Cork?" }).why;
  expect(why).toContain("decide");
  store.close();
});

test("a restart, a backup and an export keep issue talk and moves (B150)", async () => {
  const dir = folder();
  const path = join(dir, "catalog.sqlite");
  try {
    const { store, p, id, say, mine } = await written(path);
    const on = say("Nav/z", { type: "start", item: "DE-1", body: "The seal leaks." });
    const old = say("App/one", { ...topic, subject: "Seals" });
    expect(mine({ type: "move", item: id }, old.discussion)).toMatchObject({ ok: true });
    const all = store.discussions(p);
    expect(all.map((d) => d.at(-1)?.type).sort()).toEqual(["move", "start"]);
    store.close();
    const again = await timed(path);
    expect(again.store.discussions(p)).toEqual(all);
    // Its links go on working, by the same IDs.
    const link = on.message.link;
    expect(again.ask(p, "App/one", "discussions", { id: link }).discussion).toMatchObject({
      id: on.discussion,
      messages: [{ link, body: "The seal leaks." }],
    });
    again.store.close();
    expect(version(path)).toBe(43);
    const saved = await saveBackup(path);
    expect(JSON.parse(readFileSync(join(saved, "manifest.json"), "utf8"))).toMatchObject({
      schema: 43,
    });
    restoreBackup(saved, join(dir, "restored"));
    const restored = await timed(join(dir, "restored", "catalog.sqlite"));
    expect(restored.store.discussions(p)).toEqual(all);
    restored.store.close();
    const out = join(dir, "export");
    mkdirSync(join(dir, "profile"));
    await exportCatalog(dir, out);
    const kept = JSON.parse(readFileSync(join(out, "discussions.json"), "utf8"));
    expect(kept.discussions.map((d: { entries: unknown }) => d.entries)).toEqual(all);
    const page = readdirSync(out).find((n) => n.endsWith(".md")) as string;
    const text = readFileSync(join(out, page), "utf8");
    expect(text).toContain("update · The seal leaks. · on DE-1");
    expect(text).toContain("question · Seals · open · on DE-1");
    expect(text).toMatch(/moved to DE-1 · Owner · /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a schema 40 catalog upgrades after a checked backup, and keeps its topics (B150)", async () => {
  const dir = folder();
  const path = join(dir, "catalog.sqlite");
  try {
    const made = await timed(path);
    const { p } = made;
    made.issue("Pump housing");
    made.ask(p, "App/one", "discuss", { action: topic });
    const all = made.store.discussions(p);
    const project = made.get(p);
    made.store.close();
    const old = new DatabaseSync(path);
    old.exec("PRAGMA user_version=40");
    old.close();
    const upgraded = await timed(path);
    expect(upgraded.store.discussions(p)).toEqual(all);
    expect(upgraded.get(p)).toEqual(project);
    const id = all[0]?.[0]?.id;
    expect(
      upgraded.ask(p, "App/one", "discuss", {
        discussion: id,
        action: { type: "move", item: "DE-1" },
      }),
    ).toMatchObject({ ok: true, discussion: id });
    upgraded.store.close();
    expect(version(path)).toBe(43);
    const backups = readdirSync(`${path}.backups`).filter((n) => n.includes("-migration-"));
    expect(backups).toHaveLength(1);
    restoreBackup(join(`${path}.backups`, backups[0] as string), join(dir, "back"));
    expect(version(join(dir, "back", "catalog.sqlite"))).toBe(40);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
