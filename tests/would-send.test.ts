import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test } from "vitest";
import { z } from "zod";
import { moveSession } from "../apps/desktop/moves";
import { event, type Project } from "../packages/contracts";
import type { Location } from "../packages/contracts/locations";
import { inspectLocation } from "../packages/platform/locations";
import { openCatalog } from "../packages/sqlite";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import { mayHoldPath, wouldSend } from "../packages/sqlite/send";
import { keepsHere } from "./fixtures/keeps";
import { resaved } from "./fixtures/saved";

/*
 * What would leave this computer of a project holds no path from a location and no launch (B104,
 * PH-21, S04, ADR 0092). Whatever sends projects one day takes them from `wouldSend`, so searching
 * that is searching what is sent.
 */
let dir = "";
let path = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hub-send-"));
  path = join(dir, "catalog.sqlite");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

type Row = Record<string, unknown>;
function raw<T>(run: (db: DatabaseSync) => T, file = path): T {
  const db = new DatabaseSync(file);
  try {
    return run(db);
  } finally {
    db.close();
  }
}
const uuid = () => crypto.randomUUID();

/** Every text and every key in a value, also those in JSON that it has as a text. */
function* wordsIn(value: unknown): Generator<string> {
  if (typeof value === "string") {
    yield value;
    if (/^[[{]/.test(value)) yield* wordsIn(JSON.parse(value));
  } else if (value && typeof value === "object")
    for (const [key, one] of Object.entries(value)) {
      if (!Array.isArray(value)) yield key;
      yield* wordsIn(one);
    }
  else yield String(value);
}
function* keysIn(value: unknown): Generator<string> {
  if (typeof value === "string" && /^[[{]/.test(value)) yield* keysIn(JSON.parse(value));
  else if (value && typeof value === "object")
    for (const [key, one] of Object.entries(value)) {
      yield key;
      yield* keysIn(one);
    }
}
/** However it is written: with slashes turned or doubled, once or twice, and in any case. */
const plain = (text: string) => text.toLowerCase().replace(/[\\/]+/g, "/");
/**
 * Which of these a value has, as it is and in what it holds. The number of a disk can have two
 * digits, and any ID or time can have those as well, so a short number counts as a whole value.
 */
function foundIn(value: unknown, wanted: Iterable<string>) {
  const words = new Set([JSON.stringify(value), ...wordsIn(value)].map(plain));
  const texts = [...words];
  return [...wanted].filter((one) =>
    /^\d{1,5}$/.test(one) ? words.has(one) : texts.some((text) => text.includes(plain(one))),
  );
}
test("the short number of a disk is found as a value, and not in an ID", () => {
  expect(foundIn({ entry: JSON.stringify({ disk: "28" }) }, ["28"])).toEqual(["28"]);
  expect(foundIn({ id: "1a28f0c4", at: "2026-12-28", disk: "6502428" }, ["28"])).toEqual([]);
  expect(foundIn({ note: "on disk 6502428" }, ["6502428"])).toEqual(["6502428"]);
});
/** Said in a project as well, so it says nothing of a folder or a launch. */
const common = new Set(["users", "c:", "d:", "e:", ".", "tmp", "parts", "guide", "plan"]);
/**
 * All that tells of a folder or a launch: each path and its parts, the numbers of its disk and of
 * the folder itself, its ID, and every text of a launch. Hub's words for the kinds are none of it.
 */
function secretsOf(db: DatabaseSync, id: string) {
  const secrets = new Set<string>();
  const say = (text: unknown) => {
    if (typeof text === "string" && !common.has(text.toLowerCase())) secrets.add(text);
  };
  const title = String(db.prepare("SELECT title FROM project WHERE id=?").get(id)?.title);
  const place = ({ path: at, ...r }: Row) => {
    for (const one of [at, r.id, r.rootDevice, r.device, r.fileId]) say(one);
    // The folder can have the name of the project, which the owner chose for it.
    for (const part of String(at).split(/[\\/]+/)) if (part && part !== title) say(part);
  };
  for (const row of db.prepare("SELECT * FROM project_location WHERE projectId=?").all(id))
    place(row);
  for (const row of db.prepare("SELECT * FROM computer_entry WHERE projectId=?").all(id)) {
    const kept = JSON.parse(String(row.record));
    if (row.kind === "location") {
      for (const one of [kept.before, kept.after]) if (one) place(one);
      continue;
    }
    const { action: _a, origin: _o, exit: _e, ...rest } = kept;
    for (const value of [rest.name, rest.locationId, rest.digest]) say(value);
    for (const one of rest.data?.launches ?? [])
      for (const value of [one.name, one.adapter, one.cwd, ...one.argv]) say(value);
  }
  return secrets;
}
const never = ["location", "locations", "launch", "launches", "argv", "cwd", "device", "fileId"];
/** Each project of a catalog: nothing of what the computer keeps is in what would be sent. */
function searched(file = path) {
  return raw((db) => {
    const ids = db.prepare("SELECT id FROM project ORDER BY id").all();
    return ids.map(({ id: one }) => {
      const id = String(one);
      const sent = wouldSend(db, id, keepsHere());
      const secrets = secretsOf(db, id);
      // The search finds all of it where it is, or it would prove nothing.
      const here = ["project_location", "computer_entry"].map((table) =>
        db.prepare(`SELECT * FROM ${table} WHERE projectId=?`).all(id),
      );
      expect(foundIn(here, secrets)).toEqual([...secrets]);
      expect(foundIn(sent, secrets)).toEqual([]);
      const keys = new Set(keysIn(sent));
      expect(never.filter((key) => keys.has(key))).toEqual([]);
      // The rest is there, with every revision.
      const { revision } = db.prepare("SELECT revision FROM project WHERE id=?").get(id) ?? {};
      expect(sent?.entries.map((text) => JSON.parse(text).revision)).toEqual(
        Array.from({ length: Number(revision) }, (_, i) => i + 1),
      );
      return { id, sent, secrets };
    });
  }, file);
}
/** The same once more in a backup that was brought back. */
async function alsoRestored() {
  const here = searched();
  restoreBackup(await saveBackup(path), join(dir, "back"));
  const back = join(dir, "back", "catalog.sqlite");
  (await openCatalog(back)).close();
  expect(searched(back)).toEqual(here);
  return here;
}

const place = (at: string, fileId: string, kind: Location["kind"] = "folder"): Location => ({
  ...{ id: uuid(), kind, path: at, platform: "win32", fileId },
  ...{ rootDevice: "7700413", device: "7700414" },
});

test("the search finds a path however it is written", () => {
  const at = "D:\\Quince Lane\\Loom";
  const ways = [
    at,
    at.replaceAll("\\", "\\\\"),
    at.replaceAll("\\", "\\\\\\\\"),
    at.replaceAll("\\", "/"),
    at.toUpperCase(),
    JSON.stringify({ record: JSON.stringify({ note: `see ${at}` }) }),
  ];
  for (const way of ways) expect(foundIn([{ deep: way }], [at])).toEqual([at]);
  expect(foundIn({ "D:\\Quince Lane\\Loom": 1 }, ["Quince Lane"])).toEqual(["Quince Lane"]);
  expect(foundIn({ record: '{"launch":{"exit":7700414}}' }, ["7700414"])).toEqual(["7700414"]);
  expect(foundIn("D:\\Quince", [at])).toEqual([]);
});

test("a new catalog would send nothing of its folders and launches", async () => {
  const store = await openCatalog(path);
  const now = (id: string) => store.get(id) as Project;
  const work = (id: string, action: object, agent?: string) => {
    const requestId = uuid();
    const cmd = { projectId: id, requestId, expectedRevision: now(id).revision, action };
    store.work(cmd, agent ? "grant-1/session-1" : "desktop-owner", agent);
    return requestId;
  };
  const move = (id: string, action: object, to: Location | null) =>
    store.setLocation({ projectId: id, expectedRevision: now(id).revision, ...action }, to);

  // It begins with a folder, which then gets another place. A second one comes and goes.
  const loom = store.save(
    { version: 2, requestId: uuid(), expectedRevision: 0, fields: { title: "Loom" } },
    ...[undefined, undefined, place("C:\\Users\\Pat Example\\Loom", "8800151")],
  ).id;
  const first = { locationId: now(loom).locations[0]?.id };
  move(loom, { action: "relink", ...first }, place("D:\\Quince Lane\\Loom", "8800152"));
  move(loom, { action: "attach", kind: "git" }, place("E:\\Zither\\cloth", "8800153", "git"));
  move(loom, { action: "detach", locationId: now(loom).locations[1]?.id }, null);
  // An agent hands in, the owner approves and takes that back, and the project goes and comes back.
  const issue = work(loom, { type: "create", fields: { kind: "Issue", title: "Warp" } });
  work(
    loom,
    { type: "claim", id: issue, note: "On it", worker: { kind: "Agent", name: "B" } },
    "B",
  );
  work(loom, { type: "comment", id: issue, note: "Take the red one" });
  const verify = { test: "Weave a hand", expected: "No knots" };
  work(loom, { type: "review", id: issue, note: "Sealed", release: true, verify }, "B");
  const last = now(loom).history.at(-1)?.work;
  const request = last && "raise" in last ? last.raise?.id : undefined;
  work(loom, { type: "close", id: issue, ...(request ? { request } : {}), note: "Fine" });
  work(loom, { type: "undo", event: now(loom).revision });
  expect(now(loom).history.at(-2)?.undone).toBeDefined();
  store.remove(loom);
  expect(raw((db) => wouldSend(db, loom, keepsHere()))).toBeUndefined();
  store.putBack(loom);
  move(loom, { action: "relink", ...first }, place("\\\\nas\\Marzipan\\Loom", "8800154"));

  // Another one is found in a folder on this disk, and Hub moves that folder.
  const root = join(dir, "Working cabinet", "Radio");
  mkdirSync(root, { recursive: true });
  mkdirSync(join(dir, "Archive cabinet"));
  writeFileSync(join(root, "notes.txt"), "made up");
  const [radio] = store.importBatch([
    { title: "Radio", location: await inspectLocation(root, "folder"), status: "Active" },
  ]);
  const prompts = {
    authorize() {},
    choose: async () => join(dir, "Archive cabinet"),
    confirm: async () => true,
  };
  const call = moveSession(store, join(dir, "profile"));
  mkdirSync(join(dir, "profile"));
  const places = await call({ action: "add", name: "Attic", statuses: ["Completed"] }, prompts);
  if (places.kind !== "places" || !radio) throw Error("No place");
  const moved = await call(
    {
      ...{ action: "move", id: places.places[0]?.location.id, projectId: radio.id },
      ...{ locationId: radio.locations[0]?.id, expectedRevision: radio.revision },
    },
    prompts,
  );
  expect(moved).toMatchObject({ kind: "moved" });
  expect(store.differs()).toEqual([]);
  store.close();
  // As the writes left it, before anything is worked out again.
  expect(searched()).toHaveLength(2);

  // What launches left, which nothing writes any more.
  raw((db) => {
    const last = db
      .prepare("SELECT * FROM history WHERE projectId=? ORDER BY revision DESC LIMIT 1")
      .get(loom);
    const { at, after } = JSON.parse(String(last?.record));
    let revision = Number(last?.revision);
    const launch = { name: "Bobbin check", adapter: "builtin.check-files" };
    const data = { launches: [{ ...launch, argv: ["treadle.csv"], cwd: "Shuttle\\box" }] };
    for (const one of [
      {
        action: "add",
        origin: "local",
        locationId: first.locationId,
        digest: "ab".repeat(32),
        data,
      },
      { action: "run", name: "Bobbin check", exit: 1 },
      { action: "remove", name: "Bobbin check" },
    ]) {
      const entry = { revision: ++revision, at, launch: one, actor: "Owner", before: after, after };
      db.prepare("INSERT INTO history VALUES(?,?,?,NULL,NULL)").run(
        ...([loom, revision, JSON.stringify(entry)] as const),
      );
    }
    db.prepare("UPDATE project SET revision=? WHERE id=?").run(revision, loom);
  });
  resaved(path);

  const rows = await alsoRestored();
  const of = (id: string) => [...(rows.find((one) => one.id === id)?.secrets ?? [])];
  expect(of(loom)).toEqual(
    expect.arrayContaining([
      ...["C:\\Users\\Pat Example\\Loom", "D:\\Quince Lane\\Loom", "E:\\Zither\\cloth"],
      ...["\\\\nas\\Marzipan\\Loom", "Pat Example", "Quince Lane", "Zither", "Marzipan"],
      ...["7700413", "7700414", "8800151", "8800152", "8800153", "8800154"],
      ...["Bobbin check", "treadle.csv", "Shuttle\\box", "ab".repeat(32), first.locationId],
    ]),
  );
  expect(of(radio.id)).toEqual(expect.arrayContaining(["Working cabinet", "Archive cabinet"]));
  // The owner's words go along, as people wrote them.
  const sent = rows.find((one) => one.id === loom)?.sent;
  expect(foundIn(sent, ["Take the red one", "Warp"])).toHaveLength(2);
});

for (const format of [40, 42, 43, 44])
  test(`neither would a catalog of format ${format}`, async () => {
    copyFileSync(join(__dirname, `fixtures/format-${format}.sqlite`), path);
    (await openCatalog(path)).close();
    const [row, ...others] = await alsoRestored();
    expect(others).toEqual([]);
    const secrets = [...(row?.secrets ?? [])];
    expect(secrets).toEqual(
      expect.arrayContaining([
        ...["C:\\Users\\Pat Example\\Garden shed", "D:\\Moved here\\Garden shed", "Moved here"],
        ...["77001", "88001", "88002", "88003", "builtin.check-files", "parts.csv"],
      ]),
    );
    // The backup from before has all of it, and stays on this computer.
    const before = raw(
      (db) => db.prepare("SELECT record FROM history").all(),
      join(__dirname, `fixtures/format-${format}.sqlite`),
    );
    expect(foundIn(before, secrets)).toEqual(secrets);
  });

/** The names of the fields that have this text, wherever they are. Of a retest with where it is. */
function fieldsWith(value: unknown, text: string, at = ""): string[] {
  if (typeof value === "string")
    return /^[[{]/.test(value)
      ? fieldsWith(JSON.parse(value), text, at)
      : value.includes(text)
        ? [at]
        : [];
  if (Array.isArray(value)) return value.flatMap((one) => fieldsWith(one, text, at));
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, one]) =>
    fieldsWith(one, text, at === "retest" ? `${at}.${key}` : key),
  );
}

/** Every field in there that can hold any text, by its name and that of what it is in. */
function textsIn(kind: z.ZodType, without: readonly string[] = []) {
  type Shape = Record<string, unknown> & { properties?: Record<string, Shape> };
  /** These can't hold what somebody wrote. An address can, and anything else that has a form. */
  const sure = new Set(["uuid", "date-time", "date"]);
  const found = new Set<string>();
  const look = (shape: Shape, path: string[]) => {
    const inside = ["anyOf", "oneOf", "allOf", "prefixItems"].flatMap(
      (one) => (shape[one] ?? []) as Shape[],
    );
    for (const one of [...inside, shape.items, shape.additionalProperties])
      if (one && typeof one === "object") look(one as Shape, path);
    // What a list of names has as its names.
    if (shape.propertyNames) look(shape.propertyNames as Shape, [...path, "(name)"]);
    for (const [key, one] of Object.entries(shape.properties ?? {})) look(one, [...path, key]);
    const fixed = shape.enum ?? shape.const ?? sure.has(String(shape.format));
    const { $schema: _, ...rest } = shape;
    // One that says nothing takes anything.
    if ((shape.type === "string" && fixed === false) || !Object.keys(rest).length)
      found.add(path.slice(-2).join("."));
  };
  const all = z.toJSONSchema(kind, { unrepresentable: "any", reused: "inline" }) as Shape;
  for (const [key, one] of Object.entries(all.properties ?? {}))
    if (!without.includes(key)) look(one, [key]);
  return [...found].sort();
}
/** The same of an entry. These three stay on the computer (see the test at the end). */
const textFields = () => textsIn(event, ["launch", "location", "undone"]);

test("a new text is found wherever it is", () => {
  const kind = z.strictObject({
    ...{
      plain: z.string(),
      list: z.string().array(),
      address: z.url(),
      some: z.string().optional(),
    },
    ...{ named: z.record(z.string(), z.strictObject({ text: z.string() })) },
    ...{ known: z.record(z.uuid(), z.string()), two: z.tuple([z.int(), z.string()]) },
    ...{ rest: z.tuple([z.int()], z.string()), any: z.unknown(), made: z.custom<string>() },
    ...{ either: z.union([z.int(), z.strictObject({ words: z.string() })]), mail: z.email() },
    // None of these can hold one.
    ...{
      id: z.uuid(),
      at: z.iso.datetime(),
      n: z.int(),
      one: z.enum(["a", "b"]),
      it: z.literal("a"),
    },
    ...{ day: z.iso.date(), yes: z.boolean(), none: z.null() },
  });
  expect(textsIn(kind)).toEqual([
    ...["address", "any", "either.words", "known", "list", "made", "mail", "named.(name)"],
    ...["named.text", "plain", "rest", "some", "two"],
  ]);
});

test("each field of an entry that can hold a text is a text, a name, an ID, or on the list for B106", () => {
  /** What people and agents write as text. It goes as it was written. */
  const texts = [
    ...["brief", "nextAction", "resumeConditions", "title"].flatMap((one) => [
      ...[`after.${one}`, `before.${one}`],
    ]),
    ...["assignment.objective", "assignment.verification", "attachment.content"],
    ...["criteria.evidence", "criteria.text", "decide.fallback", "decide.question", "decide.why"],
    ...["document.body", "document.title", "item.description", "item.hold", "item.title"],
    ...["options.against", "options.effort", "options.for", "options.title", "over.note"],
    ...["pending.statement", "pending.title", "pending.why", "requirement.statement"],
    ...["requirement.title", "review.what", "session.objectives", "verify.changed"],
    ...["verify.checks", "verify.evidence", "verify.expected", "verify.remaining", "verify.test"],
    ...["note.start", "wait.for", "work.note"],
  ];
  /** Names of people, agents, files and branches, and words for sorting. */
  const names = [
    ...["categories", "tags"].flatMap((one) => [`after.${one}`, `before.${one}`]),
    ...["agent", "assignee.name", "attachment.name", "by.name", "check.for", "coordinator.name"],
    ...["creator.name", "for.name", "from.name", "github.branch", "github.repo", "images.name"],
    ...["images.pair", "kept.name", "pending.by", "reviewer.name", "session.timeZone"],
    ...["work.coordinator", "work.doneBy", "worker.name"],
  ];
  /** IDs, keys and hashes, which nobody types. A folder here is that of a picture. */
  const ids = [
    ...["cover", "key"].flatMap((one) => [`after.${one}`, `before.${one}`]),
    ...["artifacts.key", "from.session", "images.digest", "images.folder", "item.ref"],
    ...["kept.artifact", "kept.folder", "lease.client", "raise.grant"],
    ...["requirement.ref", "session", "key"],
  ];
  const known = new Set([...texts, ...names, ...ids]);
  const paths = textFields().filter((one) => !known.has(one));
  const isListed = (one: string) =>
    mayHoldPath.some((field) => one === field || one.endsWith(`.${field}`));
  expect(paths.filter((one) => !isListed(one))).toEqual([]);
  // And nothing is on a list that isn't there any longer.
  expect([...known].filter((one) => !textFields().includes(one))).toEqual([]);
  expect(
    mayHoldPath.filter((field) => !paths.some((one) => `.${one}`.endsWith(`.${field}`))),
  ).toEqual([]);
});

test("where agents give whole paths besides their texts is on the list for B106, and their session goes along", async () => {
  const store = await openCatalog(path);
  const loom = store.save({
    ...{ version: 2, requestId: uuid(), expectedRevision: 0, fields: { title: "Loom" } },
  }).id;
  const session = "5a1f0c3e-session";
  const work = (action: object, agent?: string) => {
    const [requestId, revision] = [uuid(), store.get(loom)?.revision ?? 0];
    const cmd = { projectId: loom, requestId, expectedRevision: revision, action };
    store.work(cmd, agent ? `grant-1/${session}` : "desktop-owner", agent);
    return requestId;
  };
  const at = "/Volumes/Quince/loom";
  const candidate = `${at}/loom.zip`;
  const warp = work({ type: "create", fields: { kind: "Issue", title: "Warp" } });
  const weft = work({
    type: "create",
    fields: {
      ...{ kind: "Issue", title: "Weft", dependencies: [warp] },
      retests: [{ dependency: warp, candidate: `${at}/old.zip` }],
    },
  });
  const was = `${at}/old.zip`;
  work({ type: "retest", id: weft, dependency: warp, was, candidate });
  for (const id of [warp, weft]) {
    const worker = { kind: "Agent", name: "B" };
    work({ type: "claim", id, note: "On it", worker, resources: [`${at}/${id}`] }, "B");
    const verify = { test: "Weave a hand", expected: "No knots", build: `${at}/loom.app` };
    work({ type: "review", id, note: "Sealed", release: true, verify, candidate }, "B");
  }
  store.close();
  const sent = raw((db) => wouldSend(db, loom, keepsHere()));
  // They are in these fields, and in none that somebody hasn't thought about.
  const stored = raw((db) => db.prepare("SELECT record FROM history WHERE projectId=?").all(loom));
  const here = stored.map(({ record }) => JSON.parse(String(record)));
  expect([...new Set(fieldsWith(here, "Quince"))].sort()).toEqual([...mayHoldPath]);
  // What goes has none of it, and says that something was there.
  expect(
    fieldsWith(
      sent?.entries.map((text) => JSON.parse(text)),
      "Quince",
    ),
  ).toEqual([]);
  expect(sent?.entries.join()).toContain("a path on another computer, left out by Hub");
  // Which session it was goes along with each entry: the server needs it to know that agent again.
  const entries = sent?.entries.map((text) => JSON.parse(text)) ?? [];
  const agents = entries.filter(({ actor }) => actor === "Agent");
  expect(agents.map((one) => one.session)).toEqual(Array(4).fill(session));
});

test("a new field of an entry stays on the computer until someone has thought about it", async () => {
  // Every field that an entry can have is one that goes, or one of these three.
  const stays = ["launch", "location", "undone"];
  const goes = Object.keys(event.shape).filter((key) => !stays.includes(key));
  expect(goes.sort()).toEqual(
    [
      ...["actor", "after", "agent", "at", "before", "computer", "github", "part", "revision"],
      ...["key", "session", "work"],
    ].sort(),
  );
  copyFileSync(join(__dirname, "fixtures/format-43.sqlite"), path);
  (await openCatalog(path)).close();
  raw((db) => {
    const id = String(db.prepare("SELECT id FROM project").get()?.id);
    db.exec("BEGIN");
    const add = "UPDATE state_block SET lines=json_set(lines,'$[4].folder','D:\\Quince')";
    db.exec(`${add}`);
    expect(() => wouldSend(db, id, keepsHere())).toThrow();
    db.exec("ROLLBACK");
    expect(wouldSend(db, id, keepsHere())).toMatchObject({ former: [], messages: [] });
    expect(wouldSend(db, "nobody", keepsHere())).toBeUndefined();
  });
});
