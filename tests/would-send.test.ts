import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test } from "vitest";
import { moveSession } from "../apps/desktop/moves";
import { event, type Project } from "../packages/contracts";
import type { Location } from "../packages/contracts/locations";
import { inspectLocation } from "../packages/platform/locations";
import { openCatalog } from "../packages/sqlite";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import { wouldSend } from "../packages/sqlite/send";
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
/** Which of these a value has, as it is and in what it holds. */
function foundIn(value: unknown, wanted: Iterable<string>) {
  const texts = [...new Set([JSON.stringify(value), ...wordsIn(value)])].map(plain);
  return [...wanted].filter((one) => texts.some((text) => text.includes(plain(one))));
}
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
      const sent = wouldSend(db, id);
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
      expect(sent?.history.map((row) => row.revision)).toEqual(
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
  expect(raw((db) => wouldSend(db, loom))).toBeUndefined();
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

test("a new field of an entry stays on the computer until somebody has thought about it", async () => {
  // Every field that an entry can have is one that goes, or one of these three.
  const stays = ["launch", "location", "undone"];
  const goes = Object.keys(event.shape).filter((key) => !stays.includes(key));
  expect(goes.sort()).toEqual(
    [
      ...["actor", "after", "agent", "at", "before", "computer", "github", "part", "revision"],
      ...["session", "work"],
    ].sort(),
  );
  copyFileSync(join(__dirname, "fixtures/format-43.sqlite"), path);
  (await openCatalog(path)).close();
  raw((db) => {
    const id = String(db.prepare("SELECT id FROM project").get()?.id);
    db.exec("BEGIN");
    const add = "UPDATE state_block SET lines=json_set(lines,'$[4].folder','D:\\Quince')";
    db.exec(`${add}`);
    expect(() => wouldSend(db, id)).toThrow();
    db.exec("ROLLBACK");
    expect(wouldSend(db, id)?.keys).toEqual([{ key: "GS", current: 1 }]);
    expect(wouldSend(db, "nobody")).toBeUndefined();
  });
});
