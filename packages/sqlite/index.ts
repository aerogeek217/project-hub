import { randomInt, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { change, type Differing, fields, type Had, type Project, project } from "../contracts";
import type { Remote, Selection } from "../contracts/discovery";
import {
  type DiscussionEntry,
  discussionCommand,
  discussionEntry,
  type Voice,
} from "../contracts/discussions";
import { format } from "../contracts/format";
import { type Location, location, locationAction } from "../contracts/locations";
import { type PlanningEntry, planningCommand, planningEntry } from "../contracts/planning";
import {
  defaults,
  type Group,
  inProgress,
  type Preferences,
  preferences,
  upgradePreferences,
} from "../contracts/preferences";
import type { Image } from "../contracts/requests";
import type { Numbered } from "../contracts/sync";
import { standing } from "../contracts/takenBack";
import { wholeNote, workCommand } from "../contracts/work";
import { applyChange, by, Conflict, checked, DiskFull } from "../core";
import { apart } from "../core/computer";
import { imported, recordRemote } from "../core/discovery";
import { namesIn as namesInTalk } from "../core/discussionInbox";
import { applyDiscussion, readDiscussion, Unreadable } from "../core/discussions";
import { sortLater, texts } from "../core/ideas";
import { keptOf, picturesOn } from "../core/images";
import { agentsWrote, waitsForOwner } from "../core/issueTalk";
import { itemNumbers, namesIn, PrefixTaken, suggestPrefix } from "../core/keys";
import { ideaWrong, spotEvery } from "../core/levels";
import type { Entry } from "../core/light";
import { applyLocation, locationKeys } from "../core/locations";
import { isWhole, noteOn, uncut } from "../core/notes";
import { isMove, preparePlan, putIn, replayPlan } from "../core/planning";
import {
  bothLists,
  checkFields,
  checkItem,
  configure,
  joinLists,
  references,
  refit,
  sameLists,
} from "../core/preferences";
import { asRead, readAnew } from "../core/readings";
import { usesOf } from "../core/removedUses";
import { atOnce, SyncClosed, type Through } from "../core/syncing";
import { Talks } from "../core/talks";
import { asksOwner } from "../core/toOwner";
import type { There } from "../core/trail";
import { applyWork, endClaimWaits, refused, WorkError, workspace } from "../core/work";
import { asWritten, sameDiscussion, sameWork, workOf, writeWork } from "../core/writes";
import { computerTable, elsewhere, keeper, moveDetails } from "./computer";
import { readCover, writeCover } from "./covers";
import { ofSqlite, unreadable } from "./damage";
import { readKept, readPicture, takePicture, writeKept } from "./pictures";
import { keepReplaced, saveBackup } from "./recovery";
import { rulesShelf, rulesTable } from "./rules";
import { buildStates, markStates, mendStates, savedState, wholeHistory } from "./state";
import { syncShelf, syncTables } from "./synced";
import { around, listeners, settled, transaction } from "./transaction";

/** The draw for a spot check. It leaves no seed or count in the catalog, which agents can read (B63). */
export const drawn = () => randomInt(spotEvery) === 0;
/** How many projects keep what was read of them, so that a big catalog doesn't fill the memory. */
const keptMost = 4;
/** After how many entries the rest waits for the next question of a window that reads the catalog. */
const entriesAtOnce = 10_000;
const projectTable = `CREATE TABLE project (
 key INTEGER PRIMARY KEY,id TEXT UNIQUE NOT NULL, revision INTEGER NOT NULL,
 title TEXT NOT NULL, status TEXT NOT NULL,
 brief TEXT NOT NULL, priority TEXT NOT NULL, nextAction TEXT NOT NULL,
 resumeConditions TEXT NOT NULL, revisitDate TEXT, cover TEXT
) STRICT;
`;
const triggers = `CREATE TRIGGER project_insert AFTER INSERT ON project BEGIN
 INSERT INTO project_search(rowid,title,brief) VALUES(new.key,new.title,new.brief); END;
CREATE TRIGGER project_delete AFTER DELETE ON project BEGIN
 INSERT INTO project_search(project_search,rowid,title,brief) VALUES('delete',old.key,old.title,old.brief); END;
CREATE TRIGGER project_update AFTER UPDATE ON project BEGIN
 INSERT INTO project_search(project_search,rowid,title,brief) VALUES('delete',old.key,old.title,old.brief);
 INSERT INTO project_search(rowid,title,brief) VALUES(new.key,new.title,new.brief); END;
`;
const schema = `
${projectTable}
CREATE TABLE label(id INTEGER PRIMARY KEY,kind TEXT NOT NULL,name TEXT NOT NULL,UNIQUE(kind,name)) STRICT;
CREATE TABLE membership(projectId TEXT REFERENCES project(id),labelId INTEGER REFERENCES label(id),position INTEGER NOT NULL,PRIMARY KEY(projectId,labelId)) STRICT;
CREATE TABLE history(projectId TEXT REFERENCES project(id),revision INTEGER NOT NULL,record TEXT NOT NULL,requestId TEXT UNIQUE,command TEXT,PRIMARY KEY(projectId,revision)) STRICT;
CREATE VIRTUAL TABLE project_search USING fts5(title,brief,content='project',content_rowid='key');
${triggers}
PRAGMA user_version=3;`;

// One current prefix per project; retired prefixes stay as aliases (ADR 0029).
const keyTable = `CREATE TABLE IF NOT EXISTS project_key(
 key TEXT PRIMARY KEY,projectId TEXT NOT NULL REFERENCES project(id),current INTEGER NOT NULL CHECK(current IN (0,1))
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS project_key_current ON project_key(projectId) WHERE current=1;`;
/**
 * One row for each entry of a discussion, apart from project history, so that
 * talking about work makes no other write stale (PH-12, ADR 0052). Rows are
 * only added.
 */
const discussionTable = `CREATE TABLE IF NOT EXISTS discussion(
 requestId TEXT PRIMARY KEY,discussionId TEXT NOT NULL,projectId TEXT NOT NULL REFERENCES project(id),
 revision INTEGER NOT NULL CHECK(revision>0),record TEXT NOT NULL,command TEXT NOT NULL,
 UNIQUE(discussionId,revision)
) STRICT;
CREATE INDEX IF NOT EXISTS discussion_project ON discussion(projectId,discussionId,revision);`;
/**
 * Schema 49: an entry's ID counts within its project, and so does a topic's (B106). What comes from
 * the server can have one that another project has too, by chance or because somebody chose it, and
 * that has to change nothing for either of them. The requests of this computer still name one write
 * in all projects (`refuseUsed`). What was given to whom goes first, since it named an entry alone.
 */
const receiptByProject = `CREATE TABLE replacement(
 projectId TEXT NOT NULL REFERENCES project(id),entry TEXT NOT NULL,reader TEXT NOT NULL,
 discussionId TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision>0),at TEXT NOT NULL,PRIMARY KEY(projectId,entry,reader)
) STRICT,WITHOUT ROWID;
INSERT INTO replacement SELECT projectId,entry,reader,discussionId,revision,at FROM discussion_receipt;
DROP TABLE discussion_receipt;
ALTER TABLE replacement RENAME TO discussion_receipt;`;
const discussionByProject = `CREATE TABLE replacement(
 requestId TEXT NOT NULL,discussionId TEXT NOT NULL,projectId TEXT NOT NULL REFERENCES project(id),
 revision INTEGER NOT NULL CHECK(revision>0),record TEXT NOT NULL,command TEXT NOT NULL,place INTEGER NOT NULL UNIQUE,
 PRIMARY KEY(projectId,requestId),UNIQUE(projectId,discussionId,revision)
) STRICT;
INSERT INTO replacement SELECT requestId,discussionId,projectId,revision,record,command,place FROM discussion ORDER BY place;
DROP TABLE discussion;
ALTER TABLE replacement RENAME TO discussion;
CREATE INDEX discussion_request ON discussion(requestId);
CREATE INDEX discussion_share ON discussion(json_extract(record,'$.guest.project'),projectId,discussionId) WHERE json_extract(record,'$.type')='share';`;
/** The order entries were stored in, over the whole catalog (PH-13). Rows are never removed or moved. */
const discussionPlaces = `ALTER TABLE discussion ADD COLUMN place INTEGER NOT NULL DEFAULT 0;
UPDATE discussion SET place=rowid;
CREATE UNIQUE INDEX discussion_place ON discussion(place);`;
/**
 * Which agent has dealt with which event of a project's feed, by name (PH-7,
 * ADR 0053). Apart from project history for the same reason. `event` is the
 * revision of a history entry, and `client` the grant and session that wrote it.
 */
const acknowledgementTable = `CREATE TABLE IF NOT EXISTS acknowledgement(
 requestId TEXT PRIMARY KEY,projectId TEXT NOT NULL REFERENCES project(id),event INTEGER NOT NULL CHECK(event>0),
 agent TEXT NOT NULL,client TEXT NOT NULL,at TEXT NOT NULL,UNIQUE(projectId,event,agent)
) STRICT;`;
/**
 * The same for alerts, which are not entries (PH-8, ADR 0056). `item` is the
 * item or the work session, and `event` the alert's name.
 */
const alertTable = `CREATE TABLE IF NOT EXISTS alert_acknowledgement(
 requestId TEXT PRIMARY KEY,projectId TEXT NOT NULL REFERENCES project(id),item TEXT NOT NULL,event TEXT NOT NULL,
 agent TEXT NOT NULL,client TEXT NOT NULL,at TEXT NOT NULL,UNIQUE(projectId,item,event,agent)
) STRICT;`;
/**
 * What Hub gave to whom, once for each entry of a discussion and each reader, and
 * who follows or mutes which discussion (PH-15, ADR 0059). `reader` is the owner,
 * an agent's name, or for a while one of its sessions (B150). `revision` is how far the discussion
 * was at that time.
 */
const readerTables = `CREATE TABLE IF NOT EXISTS discussion_receipt(
 projectId TEXT NOT NULL REFERENCES project(id),entry TEXT NOT NULL REFERENCES discussion(requestId),reader TEXT NOT NULL,
 discussionId TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision>0),at TEXT NOT NULL,PRIMARY KEY(projectId,entry,reader)
) STRICT,WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS discussion_watch(
 projectId TEXT NOT NULL REFERENCES project(id),discussionId TEXT NOT NULL,reader TEXT NOT NULL,
 how TEXT NOT NULL CHECK(how IN ('follow','mute')),revision INTEGER NOT NULL CHECK(revision>0),at TEXT NOT NULL,
 PRIMARY KEY(projectId,discussionId,reader)
) STRICT,WITHOUT ROWID;`;
/** How many of the owner's last levels for all projects Hub remembers, for whoever waits. */
const levelsKept = 10;
/** How long Hub keeps what one session was given, beside its name (B150, ADR 0079). */
const sessionsKept = 30 * 24 * 60 * 60 * 1000;
/**
 * The projects the owner took out of Hub, and when (B145, ADR 0072). A row here is all there is to
 * it: nothing of the project is changed or deleted, and putting it back takes the row away.
 */
const removedTable = `CREATE TABLE IF NOT EXISTS removed_project(
 projectId TEXT PRIMARY KEY NOT NULL REFERENCES project(id),at TEXT NOT NULL
) STRICT;`;
/** What a statement has to say of `id` so that a removed project isn't in what it finds. */
const inHub = (id: string) => `${id} NOT IN (SELECT projectId FROM removed_project)`;
/** Make `p.key` current, or keep the current prefix, or suggest one for a project without. */
function syncKey(db: DatabaseSync, p: Pick<Project, "id" | "title" | "key">) {
  const current = db
    .prepare("SELECT key FROM project_key WHERE projectId=? AND current=1")
    .get(p.id)?.key;
  const wanted =
    p.key ??
    (typeof current === "string"
      ? current
      : suggestPrefix(
          p.title,
          (k) => !!db.prepare("SELECT 1 FROM project_key WHERE key=?").get(k),
        ));
  if (wanted === current) return;
  const owner = db.prepare("SELECT projectId FROM project_key WHERE key=?").get(wanted)?.projectId;
  if (owner !== undefined && owner !== p.id) throw new PrefixTaken(wanted, String(owner));
  db.prepare("UPDATE project_key SET current=0 WHERE projectId=?").run(p.id);
  db.prepare("INSERT INTO project_key VALUES(?,?,1) ON CONFLICT(key) DO UPDATE SET current=1").run(
    wanted,
    p.id,
  );
}
/**
 * Writes the project row once and a history row for each revision after
 * `previous`: one for most writes, several for a composed work write (B60).
 * The request and its command go on the last row, which a retry finds.
 */
function persist(
  db: DatabaseSync,
  p: Project,
  requestId: string | null,
  command: string | null,
  previous = p.revision - 1,
  /** Takes the lines of what is added (B160). Without it, as in an upgrade, they are worked out later. */
  state?: ReturnType<typeof savedState>,
  /** They came from the server, so of what belongs to another computer they have the marker (B106). */
  foreign = false,
) {
  stand(db, p);
  const added = p.history.slice(previous - p.revision);
  if (previous >= p.revision || added.length !== p.revision - previous)
    throw Error("Missing history");
  const insert = db.prepare("INSERT INTO history VALUES(?,?,?,?,?)");
  const keep = keeper(db);
  for (const [i, entry] of added.entries()) {
    const revision = previous + 1 + i;
    if (entry.revision !== revision) throw Error("Missing history");
    // The history has every note whole (B160).
    uncut(noteOn(entry));
    // And nothing of what belongs to the computer (B104).
    const { entry: sent, kind, detail } = apart(entry);
    if (entry.computer && !foreign) throw Error("Only the marker of this entry was read");
    const last = revision === p.revision;
    insert.run(
      p.id,
      revision,
      JSON.stringify(sent),
      last ? requestId : null,
      last ? command : null,
    );
    if (kind) keep(p.id, revision, kind, detail);
    else if (entry.computer) keep(p.id, revision, entry.computer, elsewhere);
  }
  state?.append(p.id, p.history.slice(0, previous), added);
}
/** Writes a project's own row, its short name and its labels, as the last entry has them. */
function stand(db: DatabaseSync, p: Project) {
  db.prepare(`INSERT INTO project(id,revision,title,status,brief,priority,nextAction,resumeConditions,revisitDate,cover)
 VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,title=excluded.title,
 status=excluded.status,brief=excluded.brief,priority=excluded.priority,nextAction=excluded.nextAction,
 resumeConditions=excluded.resumeConditions,revisitDate=excluded.revisitDate,cover=excluded.cover`).run(
    p.id,
    p.revision,
    p.title,
    p.status,
    p.brief,
    p.priority,
    p.nextAction,
    p.resumeConditions,
    p.revisitDate,
    p.cover ?? null,
  );
  syncKey(db, p);
  db.prepare("DELETE FROM membership WHERE projectId=?").run(p.id);
  for (const kind of ["categories", "tags"] as const) {
    p[kind].forEach((name, i) => {
      db.prepare("INSERT INTO label(kind,name) VALUES(?,?) ON CONFLICT DO NOTHING").run(kind, name);
      db.prepare("INSERT INTO membership SELECT ?,id,? FROM label WHERE kind=? AND name=?").run(
        p.id,
        i,
        kind,
        name,
      );
    });
  }
}
function migrate(db: DatabaseSync, version: number) {
  const legacy =
    version === 1 ? db.prepare("SELECT id,title,status,brief,category FROM project").all() : [];
  if (version === 1) db.exec("DROP TABLE project_search; DROP TABLE project;");
  if (version === 2) db.exec("ALTER TABLE project ADD COLUMN cover TEXT; PRAGMA user_version=3");
  else if (version < 2) db.exec(schema);
  if (version < 4)
    db.exec(`CREATE TABLE project_location(
 id TEXT PRIMARY KEY,projectId TEXT NOT NULL REFERENCES project(id),position INTEGER NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('folder','git')),path TEXT NOT NULL,platform TEXT NOT NULL,
 rootDevice TEXT NOT NULL,device TEXT NOT NULL,fileId TEXT NOT NULL,
 UNIQUE(projectId,platform,device,fileId),UNIQUE(projectId,platform,path),UNIQUE(projectId,position)
 ) STRICT; PRAGMA user_version=4;`);
  // What the old drafting used of its made-up money. Nothing writes it any more (B170).
  if (version < 7)
    db.exec(`CREATE TABLE inference_usage(
 id TEXT PRIMARY KEY,day TEXT NOT NULL,task TEXT NOT NULL,model TEXT NOT NULL,
 maximum INTEGER NOT NULL CHECK(maximum>0),actual INTEGER CHECK(actual>=0 AND actual<=maximum),
 status TEXT NOT NULL CHECK(status IN ('reserved','completed','interrupted'))
 ) STRICT;
 CREATE INDEX usage_day ON inference_usage(day);
 PRAGMA user_version=7;`);
  if (version < 8)
    db.exec(`CREATE TABLE planning(
 position INTEGER PRIMARY KEY,requestId TEXT NOT NULL UNIQUE,record TEXT NOT NULL,
 promotedIdea TEXT UNIQUE,projectId TEXT UNIQUE REFERENCES project(id)
 ) STRICT; PRAGMA user_version=8;`);

  if (version < 10)
    db.exec(
      "CREATE TABLE operations(projectId TEXT PRIMARY KEY REFERENCES project(id), revision INTEGER NOT NULL, record TEXT NOT NULL) STRICT; PRAGMA user_version=10",
    );
  // Preserve primary keys and FTS rowids while replacing the old status CHECK.
  if (version >= 2) {
    db.exec(projectTable.replace("TABLE project ", "TABLE replacement "));
    db.exec(
      "INSERT INTO replacement SELECT * FROM project; DROP TABLE project; ALTER TABLE replacement RENAME TO project;",
    );
    db.exec(triggers);
  }
  db.exec(
    "CREATE TABLE definitions(id INTEGER PRIMARY KEY CHECK(id=1), record TEXT NOT NULL) STRICT; PRAGMA user_version=13",
  );
  db.prepare("INSERT INTO definitions VALUES(1,?)").run(JSON.stringify(defaults()));
  for (const { id, category, ...row } of legacy) {
    const after = fields.parse({ ...row, categories: [category] });
    const initial = {
      actor: "Migration",
      at: new Date().toISOString(),
      before: null,
      after,
      revision: 1,
    };
    persist(db, project.parse({ ...after, id, revision: 1, history: [initial] }), null, null);
  }
  if (
    db.prepare("PRAGMA foreign_key_check").get() ||
    db.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok"
  )
    throw Error("Migration failed");
}
// Aggregate ordered children in SQLite so that reading the rows of the portfolio costs one
// statement regardless of the number of projects. Validate at the boundary.
const select = `
      SELECT p.id, p.revision, p.title, p.status, p.brief, p.priority,
        (SELECT k.key FROM project_key k WHERE k.projectId=p.id AND k.current=1) key,
        p.nextAction, p.resumeConditions, p.revisitDate, p.cover,
        (SELECT json_group_array(name ORDER BY position)
          FROM membership m JOIN label l ON m.labelId=l.id
          WHERE m.projectId=p.id AND l.kind='categories') categories,
        (SELECT json_group_array(name ORDER BY position)
          FROM membership m JOIN label l ON m.labelId=l.id
          WHERE m.projectId=p.id AND l.kind='tags') tags,
        (SELECT json_group_array(json_object('id',id,'path',path,'kind',kind,'platform',platform,'rootDevice',rootDevice,'device',device,'fileId',fileId) ORDER BY position)
          FROM project_location r WHERE r.projectId=p.id) locations
      FROM project p`;
const bare = project.omit({ history: true });
/** What a row of `select` says of a project, which is all but its history. */
function rowOf(row: Record<string, unknown>) {
  return bare.parse({
    ...row,
    cover: row.cover ?? undefined,
    key: row.key ?? undefined,
    categories: JSON.parse(String(row.categories)),
    tags: JSON.parse(String(row.tags)),
    locations: JSON.parse(String(row.locations)),
  });
}
/**
 * Schema 36: what never was anything but an idea in Later is parked, and the rest of Later counts
 * as planned from now on (B65, ADR 0064). Called once, in the transaction that sets the number,
 * after every table is as this build has it. What `sortLater` can't see in a project's history is
 * looked up here: what is said of an item elsewhere, and which entries an agent wrote.
 */
function sortIdeas(db: DatabaseSync) {
  const linked = new Set<string>();
  const add = (sql: string) => {
    for (const { item } of db.prepare(sql).iterate()) if (item) linked.add(String(item));
  };
  // A discussion that is shared can link another project's item.
  add("SELECT json_extract(record,'$.item') item FROM discussion");
  // Up to schema 16 an agent's entry has the owner as its author. The command that is stored
  // beside it starts with the grant it came with, and the owner's own with "desktop-owner".
  add(`SELECT json_extract(record,'$.work.item.id') item FROM history
 WHERE command LIKE '["%' AND command NOT LIKE '["desktop-owner",%' AND json_extract(record,'$.actor')='Owner'`);
  const homes = new Map(
    db
      .prepare("SELECT key,projectId FROM project_key")
      .all()
      .map((row) => [String(row.key), String(row.projectId)]),
  );
  /** What a text outside its project names, by ID, and by project with the number in its key. */
  const mentioned = new Set<string>();
  const keyed = new Map<string, Set<number>>();
  const read = (sql: string) => {
    for (const { record, home } of db.prepare(sql).iterate()) {
      const { before: _before, ...entry } = JSON.parse(String(record));
      for (const text of texts(entry))
        for (const name of namesIn(text)) {
          if (typeof name === "string") {
            // An ID that is a value by itself is Hub's own, such as an entry's.
            if (text.length > name.length && name !== entry.work?.item?.id) mentioned.add(name);
            continue;
          }
          const at = homes.get(name.prefix);
          // `sortLater` reads the project's own history, and knows whose text it is.
          if (at === undefined || at === home) continue;
          keyed.set(at, (keyed.get(at) ?? new Set()).add(name.number));
        }
    }
  };
  read("SELECT record,projectId home FROM history");
  for (const table of ["discussion", "planning", "operations"])
    read(`SELECT record,NULL home FROM ${table}`);
  const now = new Date();
  const one = db.prepare(`${select} WHERE p.key=?`);
  // One at a time, so that no more than one project's history is in memory.
  for (const { key } of db.prepare("SELECT key FROM project ORDER BY key").all()) {
    const row = rowOf(one.get(Number(key)) ?? {});
    const p = { ...row, history: wholeHistory(db, row.id) };
    const named = keyed.get(p.id);
    if (named) for (const [id, n] of itemNumbers(p)) if (named.has(n)) mentioned.add(id);
    const sorted = sortLater(p, linked, now, mentioned);
    if (sorted !== p) persist(db, sorted, null, null, p.revision);
  }
}
/** Schema 46, for the lists in Settings. Hub keeps no earlier ones, so there are no others to change. */
function nameInProgress(db: DatabaseSync) {
  const { record } = db.prepare("SELECT record FROM definitions WHERE id=1").get() ?? {};
  const had = preferences.parse(JSON.parse(String(record)));
  const next = inProgress(had);
  if (next !== had)
    db.prepare("UPDATE definitions SET record=? WHERE id=1").run(JSON.stringify(next));
}
/**
 * On macOS, fsync leaves writes in the drive's cache; F_FULLFSYNC flushes them
 * (ADR 0034). Other platforms keep SQLite's defaults.
 */
export function durability(db: DatabaseSync, platform: string) {
  if (platform === "darwin") db.exec("PRAGMA fullfsync=ON; PRAGMA checkpoint_fullfsync=ON");
}
/** Discussions shared with project `?1` at some time. The expressions are the index's. */
const sharedIds =
  "SELECT projectId,discussionId FROM discussion WHERE json_extract(record,'$.type')='share' AND json_extract(record,'$.guest.project')=?1";
/** Whether a project can have read an entry's topic: its own, or one that was shared with it. */
const readBy = (project: string) =>
  `(projectId=${project} OR (projectId,discussionId) IN (${sharedIds.replace("?1", project)}))`;
const shareIndex =
  "CREATE INDEX IF NOT EXISTS discussion_share ON discussion(json_extract(record,'$.guest.project'),discussionId) WHERE json_extract(record,'$.type')='share'";
function entryIn(record: string) {
  try {
    return discussionEntry.parse(JSON.parse(record));
  } catch (e) {
    throw new Unreadable(e);
  }
}
/** Rows in the order of discussion and revision, as each discussion's entries. */
function threads(rows: Record<string, unknown>[]) {
  const all = new Map<string, { home: string; entries: DiscussionEntry[] }>();
  for (const row of rows) {
    const id = String(row.discussionId);
    const entry = entryIn(String(row.record));
    const thread = all.get(id);
    if (thread) thread.entries.push(entry);
    else all.set(id, { home: String(row.projectId), entries: [entry] });
  }
  return [...all.values()];
}
/**
 * `coordinator` says whether an agent with full access is connected, at the time of a write.
 * Without it none is, and finished work goes to the owner to check (B63).
 */
export async function openCatalog(
  path: string,
  platform: string = process.platform,
  coordinator: (projectId: string) => boolean = () => false,
  /** After how many returns by agents a project's work goes to the owner, if they said so (B117). */
  returns: (projectId: string) => number | undefined = () => undefined,
  /** Who with full access Hub has heard from, for whom something in triage waits for (B129). */
  there: (projectId?: string) => There = () => [],
  /**
   * The folders of this computer that a whole path can begin with, which never leave it (B106). Those
   * that a project links to are among them anyway.
   */
  folders: () => readonly string[] = () => [],
) {
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000");
    durability(db, platform);
    const version = () => db.prepare("PRAGMA user_version").get()?.user_version;
    const initial = version();
    if (typeof initial === "number" && initial >= 1 && initial < 49)
      await saveBackup(path, "migration");
    // SQLite table rebuild procedure. Check all references before commit.
    if (typeof initial !== "number" || initial < 13 || initial > 49)
      db.exec("PRAGMA foreign_keys=OFF");
    transaction(db, () => {
      const v = version();
      if (typeof v === "number" && v < 15) db.exec(keyTable);
      if (typeof v === "number" && v < 27) db.exec(discussionTable);
      if (typeof v === "number" && v < 28) db.exec(acknowledgementTable);
      if (typeof v === "number" && v < 30) db.exec(alertTable);
      // Also in a catalog that lost the table, so that it opens and says of which projects that is.
      if (typeof v === "number" && v <= 49) db.exec(computerTable);
      if (typeof v === "number" && v <= 49) db.exec(syncTables);
      if (typeof v === "number" && v >= 0 && v < 13 && v === initial) migrate(db, v);
      else if (v === 13 && v === initial) {
        const prefs = upgradePreferences(
          JSON.parse(String(db.prepare("SELECT record FROM definitions WHERE id=1").get()?.record)),
        );
        db.prepare("UPDATE definitions SET record=? WHERE id=1").run(JSON.stringify(prefs));
      } else if (
        v !== 14 &&
        v !== 15 &&
        v !== 16 &&
        v !== 17 &&
        v !== 18 &&
        v !== 19 &&
        v !== 20 &&
        v !== 21 &&
        v !== 22 &&
        v !== 23 &&
        v !== 24 &&
        v !== 25 &&
        v !== 26 &&
        v !== 27 &&
        v !== 28 &&
        v !== 29 &&
        v !== 30 &&
        v !== 31 &&
        v !== 32 &&
        v !== 33 &&
        v !== 34 &&
        v !== 35 &&
        v !== 36 &&
        v !== 37 &&
        v !== 38 &&
        v !== 39 &&
        v !== 40 &&
        v !== 41 &&
        v !== 42 &&
        v !== 43 &&
        v !== 44 &&
        v !== 45 &&
        v !== 46 &&
        v !== 47 &&
        v !== 48 &&
        v !== 49
      )
        throw Error("Unsupported catalog version");
      if (typeof v === "number" && v < 15) {
        // Schema 15: prefixes for existing projects in creation order (ADR 0029).
        for (const row of db
          .prepare(
            "SELECT p.id,p.title FROM project p WHERE NOT EXISTS (SELECT 1 FROM project_key k WHERE k.projectId=p.id AND k.current=1) ORDER BY p.key",
          )
          .all())
          syncKey(db, { id: String(row.id), title: String(row.title) });
        if (db.prepare("PRAGMA foreign_key_check").get()) throw Error("Migration failed");
      }
      // Schema 16 adds agent idea, accept, dismiss and Next up order events (ADR 0027).
      // No table changes: the bump makes older binaries refuse history they cannot read.
      // Schema 17 names the agent on history entries it made (ADR 0041). Also no
      // table changes; the bump keeps older binaries from rejecting those entries.
      // Schema 18 records the agent's session on its work entries (B55, ADR 0043).
      // No table changes, for the same reason.
      // Schema 19 adds retests and holds on items, and their hold and unhold
      // events (B70, ADR 0046). No table changes, for the same reason. Older
      // dependencies need no rewrite: they wait for Done from now on.
      // Schema 20 adds resources on items, a reservation released by hand, and
      // the unreserve and scope events (B72, ADR 0047). No table changes, for
      // the same reason. Older items declare nothing and reserve nothing.
      // Schema 21 adds the return and close events (B73). No table changes, for
      // the same reason.
      // Schema 22 adds the candidate a review delivers (B74). No table changes,
      // for the same reason.
      // 23: typed requests (B60), no table change. Requests ride on item events,
      // and one write may store several entries. Nothing is converted.
      // 24: requirements and the items' links to them (B62), no table change.
      // Nothing is converted: notes marked Requirement stay notes.
      // Schema 25 adds the retest and writes events (B75). No table changes, for
      // the same reason.
      // Schema 26 adds the work session event (PH-2). No table changes, for the
      // same reason.
      // Schema 27 adds the discussion table (PH-12, ADR 0052). Nothing is converted.
      // Schema 28 adds the acknowledgement table (PH-7, ADR 0053). Nothing is converted.
      // Schema 29 adds assignments on items and their assign event (PH-3, ADR 0054).
      // No table changes: the bump keeps older binaries from rejecting those entries.
      // Schema 30 adds the table of alerts dealt with (PH-8, ADR 0056). Nothing is converted.
      // Schema 31 numbers discussion entries in the order they were stored, so an
      // agent can read what is new (PH-13, ADR 0058).
      // SQLite has no ADD COLUMN IF NOT EXISTS, so look first, as the tables above do.
      const placed = db.prepare("SELECT 1 FROM pragma_table_info('discussion') WHERE name='place'");
      if (typeof v === "number" && v < 31 && !placed.get()) db.exec(discussionPlaces);
      // Schema 32 adds what was given to whom, and who follows or mutes what in
      // discussions (PH-15, ADR 0059). Nothing is converted.
      if (typeof v === "number" && v < 32) db.exec(readerTables);
      // Schema 33 adds the entries that share a discussion with another project, and
      // the project of an agent or item from there (PH-14, ADR 0060). Nothing is
      // converted. The index finds what is shared with a project.
      if (typeof v === "number" && v < 33) db.exec(shareIndex);
      // Schema 34: how much the owner checks (B63), no table change. A v33 build would
      // skip a Hands-on level it found and check less than the owner asked.
      // Schema 35: a parked item, what became of a report or an idea, and the owner's
      // pictures of a bug (B64), no table change. A v34 build can't read "parked" or a
      // `triage` entry, and would fail on the first project that has one.
      // Schema 36: moving, dropping and putting back an idea with no project, who wrote each
      // entry of the journal, and ideas in Later kept as such (B65), no table change. A v35
      // build can't read such a journal. The sorting comes last and happens once, with the number.
      if (typeof v === "number" && v < 36) sortIdeas(db);
      // Schema 37: the one agent that may close work, in the default, a project's levels and a
      // work session with a package of its own (B138), no table change. A v36 build can't read
      // any of them, and would let other agents close work there if it could.
      // Schema 38 adds the table of removed projects (B145, ADR 0072). Nothing is converted. A v37
      // build doesn't know it, and would show those to the owner and to agents again.
      if (typeof v === "number" && v < 38) db.exec(removedTable);
      // Schema 39: a project status that agents leave alone (B154, ADR 0078), no table change. A v38
      // build can't read one, and would send agents to those projects if it could.
      // Schema 40 adds the owner's rules for agents, with all versions and suggestions (B156, ADR
      // 0080). Nothing is converted. A v39 build would work without a word of them to any agent.
      if (typeof v === "number" && v < 40) db.exec(rulesTable);
      // Schema 41: a topic on an issue, and moving one there or back (B150, ADR 0079), no table
      // change. A v40 build can't read such an entry, and would fail on the whole list of topics.
      // Schema 42: an answer the owner took back, and which entries are one answer (B166, ADR 0082),
      // no table change. A v41 build can't read either, and would go on with the answer if it could.
      // Schema 43: what some work waits for, and that this is over (B182, ADR 0089), no table change.
      // A v42 build can't read such an entry, and would fail on the first project that has one.
      // Schema 44 adds the saved state of each project (B160, ADR 0091), worked out from its history
      // and compared with it. The history stays as it is. A v43 build would add to that alone, and
      // the state would be behind.
      // Schema 45 moves folders and launches from the histories to a table of the computer (B104,
      // ADR 0092), before the states are worked out from those. No other entry changes. A v44 build
      // would write folders into the history again, and can't read an entry with the marker.
      if (typeof v === "number" && v < 45) moveDetails(db);
      if (typeof v === "number" && v < 44) buildStates(db);
      else if (v === 44 || v === 45 || v === 46 || v === 47 || v === 48 || v === 49) mendStates(db);
      if (v === 44) markStates(db);
      // Schema 46: the status Doing is called In progress, where the owner has given it no name of
      // their own (B183). Its ID and every history stay. The number is what makes it happen once: a
      // name they choose after that is theirs, also Doing. A v45 build could read it, and would call
      // it by the new name too.
      if (typeof v === "number" && v < 46) nameInProgress(db);
      // Schema 47: the end of a wait can say how it came out, and that a program said it (B186, ADR
      // 0089). No table changes and nothing to convert. A v46 build can't read such an entry.
      // Schema 48: an issue that only agents on the owner's computer take (B191, ADR 0097). No table
      // changes and nothing to convert. A v47 build would read such an issue, not know the mark, and
      // offer it to agents in the cloud. Only the number keeps it from that.
      // Schema 49 adds the tables of the projects that sync (B106, ADR 0098). Nothing is converted,
      // and none syncs until the owner says so. A v48 build doesn't know them, and would change a
      // project that syncs without the server. An entry's ID counts within its project from here on.
      // Receipts pointed at one entry of all projects, so they come first. A table that this build
      // made is as it should be.
      const stillBefore = [
        [
          `SELECT 1 FROM pragma_foreign_key_list('discussion_receipt') WHERE "table"='discussion'`,
          receiptByProject,
        ],
        [
          "SELECT 1 FROM pragma_table_info('discussion') WHERE name='requestId' AND pk=1",
          discussionByProject,
        ],
      ] as const;
      if (typeof v === "number" && v < 49)
        for (const [old, anew] of stillBefore) if (db.prepare(old).get()) db.exec(anew);
      if (v !== 49) db.exec("PRAGMA user_version=49");
    });
    db.exec("PRAGMA foreign_keys=ON");
    // What a session was given matters while it runs. Its name keeps it for good (B150).
    try {
      db.prepare(
        "DELETE FROM discussion_receipt WHERE reader IN (SELECT reader FROM discussion_receipt WHERE reader LIKE 'session:%' GROUP BY reader HAVING MAX(at)<?)",
      ).run(new Date(Date.now() - sessionsKept).toISOString());
    } catch {
      // Hub opens all the same, with a few rows too many until the next time.
    }
    function readPreferences() {
      return preferences.parse(
        JSON.parse(String(db.prepare("SELECT record FROM definitions WHERE id=1").get()?.record)),
      );
    }
    /** The owner's last levels for all projects, and since when, as far as Hub saw since it started. */
    let levels = [{ at: Number.NEGATIVE_INFINITY, review: readPreferences().review }];
    /** Says so where the level for all projects isn't the last one any more. */
    function relevel() {
      const { review } = readPreferences();
      const was = levels.at(-1)?.review;
      if (was?.level !== review?.level || was?.coordinator !== review?.coordinator)
        levels = [...levels.slice(1 - levelsKept), { at: Date.now(), review }];
    }
    const linkId = db.prepare("SELECT 1 FROM project_location WHERE id=?");
    /** The folder with an ID that no project's link has. One the owner removed keeps its own (B145). */
    const freshLink = (r: Location) => (linkId.get(r.id) ? { ...r, id: randomUUID() } : r);
    /** Writes where a project's folders are, in place of what was there. */
    function placeAt({ id, locations }: Project) {
      sync.writer.placed(id, locations);
      db.prepare("DELETE FROM project_location WHERE projectId=?").run(id);
      const add = db.prepare("INSERT INTO project_location VALUES(?,?,?,?,?,?,?,?,?)");
      for (const [i, r] of locations.entries())
        add.run(r.id, id, i, r.kind, r.path, r.platform, r.rootDevice, r.device, r.fileId);
    }
    /**
     * What was read of the projects that were used last. An entry never changes once it is saved, so
     * a write to a project with a long history reads and checks only what is new in it (B141).
     */
    const kept = new Map<string, Project["history"]>();
    // Where nothing else is written with it, those who show the projects hear of it by this.
    const state = savedState(db, (projectId) => {
      // It can have come from there, and so can all that was worked out of it.
      kept.delete(projectId);
      readAnew(projectId);
      if (!db.isTransaction) listeners.get(db)?.();
    });
    around.set(db, state);
    /** Saves a project with what a write added to it, and the lines of that in its saved state. */
    function record(
      p: Project,
      requestId: string | null,
      command: string | null,
      previous = p.revision - 1,
      foreign = false,
    ) {
      sync.writer.allows(p.id);
      persist(db, p, requestId, command, previous, state, foreign);
      const entries = p.history.slice(previous);
      sync.writer.wrote({ id: p.id, previous, requestId, command, entries });
    }
    const linkedPaths = db.prepare("SELECT DISTINCT path FROM project_location ORDER BY path");
    /** What syncs, and what every write to that has to know (B106). */
    const sync = syncShelf(
      db,
      {
        ...{ transaction, get, placeAt, persist: record },
        folders: () => [...folders(), ...linkedPaths.all().map(({ path }) => String(path))],
        stand: (p) => stand(db, p),
        rebuild(id) {
          kept.delete(id);
          readAnew(id);
          state.rebuild(id);
        },
        talked: (id) => talks.changed(id),
        relisted: relevel,
        remembers() {
          const had = levels;
          return () => {
            levels = had;
          };
        },
        now: () => new Date().toISOString(),
      },
      format,
    );
    // Read only the four identity columns once per review. No project history crosses IPC.
    function insertCandidate(
      r: Location,
      input: Selection,
      linked = linkedLocations(),
      prefs = readPreferences(),
    ) {
      if (linked(r, true)) throw new Conflict();
      const { initial, linked: next } = imported(
        freshLink(r),
        {
          ...input,
          status: input.status ?? prefs.defaultStatus,
          priority: input.priority ?? prefs.defaultPriority,
        },
        new Date().toISOString(),
      );
      checkFields(prefs, initial);
      record(initial, null, null);
      record(next, null, null);
      placeAt(next);
      if (input.cover) writeCover(path, next.cover, input.cover.jpeg);
      return get(next.id) ?? next;
    }
    /** The folders projects have, by what tells one from another. */
    function linkedKeys() {
      const linked = new Set<string>();
      for (const row of db
        .prepare(
          `SELECT platform,path,device,fileId FROM project_location WHERE ${inHub("projectId")}`,
        )
        .iterate()) {
        const [id, path] = locationKeys({
          platform: String(row.platform),
          path: String(row.path),
          device: String(row.device),
          fileId: String(row.fileId),
        });
        linked.add(id);
        linked.add(path);
      }
      return linked;
    }
    function linkedLocations() {
      const linked = linkedKeys();
      return (r: Location, reserve = false) => {
        const [id, path] = locationKeys(r);
        if (linked.has(id) || linked.has(path)) return true;
        if (reserve) {
          linked.add(id);
          linked.add(path);
        }
        return false;
      };
    }
    const byId = db.prepare(`${select} WHERE p.id=?`);
    const portfolio = db.prepare(`${select} WHERE ${inHub("p.id")} ORDER BY p.title,p.id`);
    /** Removed ones too: only for the definitions, which go on for them, and for the export. */
    const everything = db.prepare(`${select} ORDER BY p.title,p.id`);
    const away = db.prepare(`${select} WHERE NOT (${inHub("p.id")}) ORDER BY p.title,p.id`);
    const out = db.prepare(`SELECT p.id,p.title,x.at,
        (SELECT k.key FROM project_key k WHERE k.projectId=p.id AND k.current=1) key,
        (SELECT COUNT(DISTINCT json_extract(h.record,'$.work.item.id')) FROM history h
          WHERE h.projectId=p.id) issues
      FROM removed_project x JOIN project p ON p.id=x.projectId ORDER BY x.at DESC,p.title,p.id`);
    const placesOf = db.prepare(
      "SELECT id,kind,path,platform,rootDevice,device,fileId FROM project_location WHERE projectId=? ORDER BY position",
    );
    const gone = db.prepare("SELECT at FROM removed_project WHERE projectId=?");
    /** When the owner took a project out of Hub, if they did. For everyone it isn't there (B145). */
    const removedAt = (id: string) => gone.get(id)?.at;
    const exists = db.prepare("SELECT 1 FROM project WHERE id=?");
    const titleOf = db.prepare("SELECT title FROM project WHERE id=?");
    const revisions = db.prepare(
      `SELECT id,title,revision FROM project WHERE ${inHub("id")} ORDER BY title,id`,
    );
    let saves = 0;
    let told = () => {};
    listeners.set(db, () => {
      saves++;
      told();
    });
    // It moves with the writes of others only, such as another program that has the file open.
    const writtenElsewhere = db.prepare("PRAGMA data_version");
    let others = writtenElsewhere.get()?.data_version;
    const talks = new Talks(() => writtenElsewhere.get()?.data_version);
    /**
     * The whole history of a project that has so many entries: what is kept of it with what came
     * since, from its saved state, or from the history itself where that says something else.
     * `saved` has those that were read whole already.
     */
    function historyOf(id: string, revision: number, saved?: ReadonlyMap<string, Entry[]>) {
      const before = kept.get(id);
      if (before?.length === revision) return before;
      const read = saved?.get(id);
      // It has fewer entries only when someone else brought back an older one.
      let had = !read && before && before.length < revision ? before : [];
      const known = state.isWrong(id);
      let news = read ?? state.read(id, revision, had);
      if (!news) {
        // What was kept can have come from the saved state too, until that was found to differ.
        if (!known) had = [];
        news = state.whole(id, revision, had);
      }
      // What is new can take back what was read before (B166).
      const history = standing([...had, ...news]);
      // Every write adds one entry, so this has to fit.
      if (history.length !== revision) throw Error("Missing history");
      return asRead(id, history);
    }
    /** A project but for its history, with what agents here may take from the cloud in it (B106). */
    function bare(row: Parameters<typeof rowOf>[0]) {
      const p = rowOf(row);
      const cloudWork = sync.writer.cloudWork(p.id);
      return { ...p, ...(cloudWork ? { cloudWork } : {}) };
    }
    function get(id: string): Project | undefined {
      if (removedAt(id) !== undefined) {
        kept.delete(id);
        return undefined;
      }
      const row = byId.get(id);
      if (!row) return undefined;
      const p = bare(row);
      const history = historyOf(id, p.revision);
      // What a write that is under way has added may still be taken back.
      const keep = settled(db) ? history : kept.get(id);
      kept.delete(id);
      if (keep) kept.set(id, keep);
      for (const oldest of kept.keys()) if (kept.size > keptMost) kept.delete(oldest);
      return { ...p, history: [...history] };
    }
    /** Whose claims last no longer than any other, whatever they wait for, as Hub said last (B182). */
    let barred = (_client: string) => false;
    const claimWaits = '"wait":{"kind":"claim"';
    /** Ends each wait in a project that no longer holds. Undefined when all of them do. */
    function cutWaits(p: Project | undefined) {
      const next = p && endClaimWaits(p, new Date(), barred);
      if (next) record(next, null, null, p.revision);
      return next;
    }
    // CROSS JOIN makes SQLite look up each revision, and not go through the list for each entry.
    const noteRows = db.prepare(
      "SELECT h.revision,h.record FROM json_each(?2) r CROSS JOIN history h ON h.projectId=?1 AND h.revision=r.value",
    );
    /**
     * The whole notes of these entries of a project, by revision, from its history (B160). Where one
     * isn't there, or begins in another way than the state has it, the two differ, and what the
     * history says counts.
     */
    function notes(projectId: string, asked: readonly number[]) {
      const out = new Map<number, string>();
      const history = get(projectId)?.history;
      if (!history) return out;
      for (const row of noteRows.iterate(projectId, JSON.stringify(asked))) {
        // As the contract reads it, which the state has it from.
        const { data: note } = wholeNote.safeParse(JSON.parse(String(row.record)).work?.note);
        if (note !== undefined) out.set(Number(row.revision), note);
      }
      const off = asked.find((revision) => {
        const entry = history[revision - 1];
        const start = entry && noteOn(entry);
        return typeof start === "object" && !isWhole(start, out.get(revision));
      });
      if (off) state.differAt(projectId, off);
      return out;
    }
    /** All projects of a statement, whose saved states are read together. */
    function every(rows: ReturnType<typeof portfolio.all>): Project[] {
      const all = rows.map(bare);
      const saved = state.readAll(
        new Map(
          all.flatMap(({ id, revision }) =>
            kept.get(id)?.length === revision ? [] : [[id, revision] as const],
          ),
        ),
      );
      return all.map((p) => {
        const history = [...historyOf(p.id, p.revision, saved)];
        return checked({ ...p, history });
      });
    }
    /** `comparable` reduces a stored or new payload to what must match for a replay. */
    function replay(requestId: string, payload: string, comparable = (s: string) => s) {
      sync.writer.isHeld(requestId);
      const previous = db
        .prepare("SELECT projectId,command,revision FROM history WHERE requestId=?")
        .get(requestId);
      if (previous) {
        if (comparable(String(previous.command)) !== comparable(payload))
          throw new Conflict("replayed");
        // Whoever sent it hears what everyone hears of a project that isn't in Hub (B145).
        if (removedAt(String(previous.projectId)) !== undefined) throw new Conflict("unknown");
        const p = get(String(previous.projectId));
        if (!p) throw Error("Missing history");
        return asWritten(p, Number(previous.revision));
      }
      refuseUsed(requestId, "discussion", "acknowledgement", "alert_acknowledgement");
    }
    /** What agents wrote on the issues of a project. A topic that can't be read says nothing (B166). */
    function wroteOn(p: Project) {
      const rows = db.prepare(
        "SELECT projectId,discussionId,record FROM discussion WHERE projectId=? ORDER BY discussionId,revision",
      );
      const byTopic = new Map<string, Record<string, unknown>[]>();
      for (const row of rows.all(p.id)) {
        const id = String(row.discussionId);
        byTopic.set(id, [...(byTopic.get(id) ?? []), row]);
      }
      const topics = [...byTopic.values()].flatMap((one) => {
        try {
          return threads(one).map(({ entries }) => readDiscussion(entries));
        } catch {
          return [];
        }
      });
      return agentsWrote(p, topics);
    }
    /** A request ID names one write, whichever of the tables below holds it (PH-12, PH-7, PH-8). */
    function refuseUsed(
      requestId: string,
      ...tables: ("history" | "discussion" | "acknowledgement" | "alert_acknowledgement")[]
    ) {
      for (const table of tables)
        if (db.prepare(`SELECT 1 FROM ${table} WHERE requestId=?`).get(requestId))
          throw new Conflict("replayed");
    }
    function planning() {
      return db
        .prepare("SELECT record FROM planning ORDER BY position")
        .all()
        .map((row) => planningEntry.parse(JSON.parse(String(row.record))));
    }
    const compareStates = (rest: number, which?: string[]) =>
      state.compareAll(async () => {
        await new Promise((done) => setTimeout(done, rest));
        return db.isOpen;
      }, which);
    /**
     * Those whose saved state isn't what their history gives, without the ones that are out of Hub.
     * `lost` says that details of a folder or a launch are what is missing (B104), `changed` that it
     * is most likely the history that isn't as it was (PH-141), and `damaged` that it can't be read.
     */
    function differs(): Differing[] {
      return state.differs().flatMap(({ projectId: id, lost, damaged, changed }) => {
        const title = nameOf(id);
        const how = {
          ...(lost ? { lost } : {}),
          ...(damaged ? { damaged } : {}),
          // Without those details nothing can be rebuilt, so the window says that alone.
          ...(changed && !lost ? { changed } : {}),
        };
        return title === undefined ? [] : [{ id, title, ...how }];
      });
    }
    /** What a project is called, unless it is out of Hub. */
    function nameOf(id: string): string | undefined {
      const title = removedAt(id) === undefined && titleOf.get(id)?.title;
      return typeof title === "string" ? title : undefined;
    }
    const { writer: _, ...syncs } = sync;
    return {
      ...{ get, titleOf: nameOf },
      /** The projects that sync, for whoever sends and receives (B106). */
      sync: syncs,
      ...rulesShelf(db, transaction, (id) => !!exists.get(id) && removedAt(id) === undefined),
      /** Project holding a prefix, current or retired. A removed one keeps its own, and nobody finds it by them. */
      keyOwner(prefix: string) {
        const row = db
          .prepare(`SELECT projectId FROM project_key WHERE key=? AND ${inHub("projectId")}`)
          .get(prefix);
        return row ? String(row.projectId) : undefined;
      },
      prefixes: () =>
        db
          .prepare(
            "SELECT key,projectId,current FROM project_key ORDER BY projectId,current DESC,key",
          )
          .all()
          .map((r) => ({
            key: String(r.key),
            projectId: String(r.projectId),
            current: r.current === 1,
          })),
      preferences: readPreferences,
      there,
      /** `agent` names who writes, or is undefined for the owner, as in `work` (B63). */
      configure(input: unknown, agent: string | undefined) {
        return transaction(db, () => {
          sync.writer.uses("definitions");
          const next = configure(
            readPreferences(),
            input,
            // A removed project's labels go on with the rest, so that it fits when it is put back.
            every(everything.all()),
            // One that is somewhere else for now keeps what it has until it's back (`refits`).
            (p) => sync.writer.isClosed(p.id) || record(p, null, null),
            agent,
          );
          db.prepare("UPDATE definitions SET record=? WHERE id=1").run(JSON.stringify(next));
          sync.writer.listed();
          relevel();
          return next;
        });
      },
      /**
       * Takes over the owner's lists as another computer has them (B106). What a project here still
       * needs stays, and then they aren't the same as there, which `ownLists` says. `numbered` is
       * which of the lists on the server these are. With `all`, everything of this computer stays.
       */
      takeLists(theirs: Preferences, numbered: Numbered, all = false, before?: Preferences) {
        return transaction(db, () => {
          sync.writer.uses("definitions");
          const ours = readPreferences();
          const used = references(every(everything.all()));
          const needs = (group: Group, id: string) => all || !!used.get(group)?.has(id);
          // Where both come from the same lists, what was changed on either of the two counts.
          const both = before ? bothLists(before, theirs, ours) : theirs;
          const next = { ...joinLists(both, ours, needs), revision: ours.revision + 1 };
          if (!sameLists(next, ours))
            db.prepare("UPDATE definitions SET record=? WHERE id=1").run(JSON.stringify(next));
          const changed = !sameLists(next, theirs);
          sync.writer.took({ lists: numbered, ...(changed ? { changed } : {}) });
          relevel();
          return readPreferences();
        });
      },
      /**
       * Gives the projects here what took the place of a status or a priority they still have, since
       * they or the lists were on another computer when the owner replaced it (B106).
       */
      refits(projectId: string) {
        return transaction(db, () => {
          sync.writer.uses("definitions");
          const p = sync.writer.isClosed(projectId) ? undefined : get(projectId);
          if (p) refit(readPreferences(), p, (next) => record(next, null, null));
        });
      },
      /** The projects that need that. Each is a write of its own, so one that can't be made stops no other. */
      unfit(): string[] {
        const now = readPreferences();
        if (!now.retired.length) return [];
        return every(everything.all()).flatMap((p) => {
          let needs = false;
          if (!sync.writer.isClosed(p.id))
            refit(now, p, () => {
              needs = true;
            });
          return needs ? [p.id] : [];
        });
      },
      /** The level for all projects as it was at a time, which no project's history says (B180). */
      reviewAt: (at: number) => (levels.filter((one) => one.at <= at).at(-1) ?? levels[0])?.review,
      planning,
      /**
       * `agent` names who writes, or is undefined for the owner, as in `work` (B63). `session` is
       * that agent's, when it had one.
       */
      async plan(
        input: unknown,
        agent: string | undefined,
        authorize?: () => void,
        session?: string,
        /** An idea can go into a project that syncs (B106). */
        through: Through = atOnce,
      ) {
        const cmd = planningCommand.parse(input);
        const entries = planning();
        const prior = replayPlan(entries, cmd);
        if (prior) return prior;
        // By who writes and not by the level, so nothing can change before the transaction (B65).
        const wrong = agent !== undefined && ideaWrong(cmd.action);
        if (wrong) throw refused("forbidden", wrong);
        const store = (entry: PlanningEntry, ended: string | null) => {
          sync.writer.uses("planning");
          db.prepare("INSERT INTO planning VALUES(?,?,?,?,?)").run(
            cmd.expected,
            cmd.requestId,
            JSON.stringify(entry),
            ended,
            entry.projectId ?? null,
          );
          return entry;
        };
        if (isMove(cmd)) {
          return through(() => {
            authorize?.();
            return transaction(db, () => {
              const latest = planning();
              const replayed = replayPlan(latest, cmd);
              if (replayed) return replayed;
              // The project is read here, so what is written goes on from how it is now. The item,
              // its comments and the entry that ends the idea are written together (B65).
              const current = get(cmd.action.projectId);
              const { entry, fields, project: next } = putIn(latest, cmd, current, new Date());
              checkItem(readPreferences(), fields);
              record(next, null, null, current?.revision);
              return store(entry, cmd.action.ideaId);
            });
          });
        }
        // Hash definitions outside the write lock, then recheck the sequence under BEGIN IMMEDIATE.
        const { entry, versions } = await preparePlan(
          entries,
          cmd,
          new Date(),
          by(agent, session),
          readPreferences(),
        );
        authorize?.();
        return transaction(db, () => {
          const replayed = replayPlan(planning(), cmd);
          if (replayed) return replayed;
          if (entry.projectId && exists.get(entry.projectId)) throw new Conflict();
          if (versions[0]) checkFields(readPreferences(), versions[0]);
          for (const p of versions) record(p, null, null);
          return store(entry, cmd.action.type === "promote" ? cmd.action.ideaId : null);
        });
      },
      /** What Tools & runs left for a project, as it is stored. Nothing writes it, and the export reads it (ADR 0067). */
      readOperations(id: string): object | undefined {
        const row = db.prepare("SELECT record FROM operations WHERE projectId=?").get(id);
        return row && JSON.parse(String(row.record));
      },
      linkedKeys,
      linkedLocations,
      locationList: () =>
        db
          .prepare(
            `SELECT id,kind,path,platform,rootDevice,device,fileId FROM project_location WHERE ${inHub("projectId")}`,
          )
          .all()
          .map((row) => location.parse(row)),
      importCandidate(r: Location, input: Selection) {
        return transaction(db, () => insertCandidate(r, input));
      },
      importBatch(rows: ({ location: Location } & Omit<Selection, "cover">)[]) {
        return transaction(db, () => {
          const linked = linkedLocations(),
            prefs = readPreferences();
          return rows.map(({ location, title, category, categories, tags, status, priority }) =>
            insertCandidate(
              location,
              { title, category, categories, tags, status, priority },
              linked,
              prefs,
            ),
          );
        });
      },
      /** `agent` is the one that linked it by itself, without the owner's yes (PH-186). */
      recordRemote(id: string, revision: number, value: Remote | null, agent?: string) {
        return transaction(db, () => {
          const next = recordRemote(get(id), revision, value, new Date().toISOString(), agent);
          record(next, null, null);
          return next;
        });
      },
      /**
       * `check` refuses a new request by throwing; a replayed one skips it (B59).
       * `images` are those Hub read for this write (B61), or wrote for it (B64). A command
       * can't bring its own. `full` says that the agent has full access. Without it what it
       * decides in triage is kept as advice (B64).
       */
      work(
        input: unknown,
        client: string,
        agent?: string,
        check?: (p: Project) => void,
        images?: readonly Image[],
        full = false,
      ) {
        const cmd = workOf(input, agent, images);
        const payload = JSON.stringify([client, cmd]);
        return transaction(db, () => {
          const previous = replay(cmd.requestId, payload, sameWork);
          if (previous) return previous;
          const current = get(cmd.projectId);
          if (!current) throw new Conflict("unknown");
          check?.(current);
          const prefs = readPreferences();
          // The default is read in this transaction, so none can change between, and the draw
          // is made in it for every agent's write, whatever it is: by now the agent has sent
          // it, and sent again it gets its first result (B63).
          const next = writeWork(current, cmd, {
            ...{ client, agent, full, now: new Date(), lists: prefs, wrote: wroteOn },
            pick: agent !== undefined && drawn(),
            coordinator: agent !== undefined && coordinator(current.id),
            there: agent === undefined ? undefined : there(current.id),
            returns: agent === undefined ? undefined : returns(current.id),
          });
          record(next, cmd.requestId, payload, current.revision);
          // What it brings back can be the wait of an agent that may not go on with its work (B182).
          return (cmd.action.type === "undo" && cutWaits(get(next.id))) || next;
        });
      },
      /**
       * Agents keep their work no longer than any other claim lasts, whatever they said they wait for:
       * those whose claims `whose` names, by who holds them (B182). It is one write, or one for each
       * project where that can't be saved, so that a project that is damaged keeps no other from it.
       * One that syncs is a write of its own, with its `projectId`, since that goes to the server.
       */
      endWaits(whose: (client: string) => boolean, projectId?: string) {
        barred = whose;
        if (projectId !== undefined) return void transaction(db, () => cutWaits(get(projectId)));
        const all = state.having(claimWaits).filter(sync.isHereAlone);
        const end = (ids: readonly string[]) =>
          transaction(db, () => {
            for (const projectId of ids) cutWaits(get(projectId));
          });
        /** The error, unless the file is busy, which the next one would only wait for again. */
        const failed = (run: () => unknown): unknown => {
          try {
            run();
            return undefined;
          } catch (error) {
            if (ofSqlite(error) && !unreadable(error)) throw error;
            return error;
          }
        };
        if (!all.length || !failed(() => end(all))) return;
        // Nobody goes on with work in a project that can't be read.
        const those = () => all.filter((projectId) => !failed(() => get(projectId)));
        const again = those().filter((projectId) => failed(() => end([projectId])));
        const [error] = again.flatMap((projectId) => failed(() => end([projectId])) ?? []);
        if (error) throw error;
      },
      /** The projects that sync in which an agent keeps its work for a wait (B106). */
      syncedWaits: () => state.having(claimWaits).filter((id) => !sync.isHereAlone(id)),
      /** Whoever sends a request again first waits for what comes of it, where that is under way (B106). */
      settles: (requestId: string) => sync.writer.isHeld(requestId),
      /** A project's discussions, each as its entries in order (PH-12), or `only` one of them. */
      discussions(projectId: string, only: string | null = null) {
        return threads(
          db
            .prepare(
              `SELECT projectId,discussionId,record FROM discussion WHERE projectId=?1 AND ${inHub("projectId")} AND (?2 IS NULL OR discussionId=?2) ORDER BY discussionId,revision`,
            )
            .all(projectId, only),
        ).map(({ entries }) => entries);
      },
      /**
       * Other projects' discussions that were ever shared with a project, whole and
       * each with its own project. What may be read of them is for `seenFrom` (PH-14). Those of a
       * project that is out of Hub aren't there until it is back (B145).
       */
      shared(projectId: string, only: string | null = null) {
        return threads(
          db
            .prepare(
              `SELECT projectId,discussionId,record FROM discussion WHERE projectId<>?1 AND ${inHub("projectId")} AND ${inHub("?1")} AND (projectId,discussionId) IN (${sharedIds}) AND (?2 IS NULL OR discussionId=?2) ORDER BY discussionId,revision`,
            )
            .all(projectId, only),
        );
      },
      /** When something last changed in the discussions of each project, for who shows them (B141). */
      talks: () => talks.all(),
      /** Moves with anything that changed in those of these projects, also who read what. */
      talked: (projects: Iterable<string>) => talks.of(projects),
      /** The projects that have discussions (PH-15). */
      discussedProjects: () =>
        db
          .prepare(
            `SELECT DISTINCT projectId FROM discussion WHERE ${inHub("projectId")} ORDER BY projectId`,
          )
          .all()
          .map((row) => String(row.projectId)),
      /**
       * The ID of the last entry in a project's discussions, or of `others` if one of
       * those is later. Null before the first (PH-13). Another project's items are left
       * out: a follow-up's ID is its item's (PH-14).
       */
      lastDiscussed(projectId: string, others: readonly string[] = []) {
        const row = db
          .prepare(
            `SELECT requestId FROM discussion WHERE ${inHub("projectId")} AND ((projectId=?1 AND json_extract(record,'$.project') IS NULL) OR (requestId IN (SELECT value FROM json_each(?2)) AND ${readBy("?1")})) ORDER BY place DESC LIMIT 1`,
          )
          .get(projectId, JSON.stringify(others));
        return row ? String(row.requestId) : null;
      },
      /** The discussion that an entry is in, of those a project can ever have read (PH-14). */
      discussionWith(entry: string, projectId: string) {
        const row = db
          .prepare(
            `SELECT discussionId FROM discussion WHERE requestId=?2 AND ${inHub("projectId")} AND ${readBy("?1")}`,
          )
          .get(projectId, entry);
        return row ? String(row.discussionId) : null;
      },
      /** These entries that a project has read, in the order in which they were stored (B171). */
      stored: (entries: readonly string[], projectId: string) =>
        db
          .prepare(
            `SELECT requestId FROM discussion WHERE requestId IN (SELECT value FROM json_each(?2)) AND ${readBy("?1")} ORDER BY place`,
          )
          .all(projectId, JSON.stringify(entries))
          .map((row) => String(row.requestId)),
      /**
       * The first `limit` entries stored after one of them, or from the start for
       * null, in that order: of a project's discussions, and of others' that were ever
       * shared with it. `only` leaves out other discussions. Undefined when there is
       * no such entry, as after a restore (PH-13) or in a project that is out of Hub (B145).
       */
      discussedSince(
        projectId: string,
        after: string | null,
        limit: number,
        only: string | null = null,
      ) {
        const from =
          after === null
            ? 0
            : db
                .prepare(
                  `SELECT place FROM discussion WHERE requestId=?2 AND ${inHub("projectId")} AND ${inHub("?1")} AND ${readBy("?1")}`,
                )
                .get(projectId, after)?.place;
        if (from === undefined) return undefined;
        return db
          .prepare(
            `SELECT discussionId,record FROM discussion WHERE ${inHub("projectId")} AND ${inHub("?1")} AND ${readBy("?1")} AND place>?2 AND (?4 IS NULL OR discussionId=?4) ORDER BY place LIMIT ?3`,
          )
          .all(projectId, from, limit, only)
          .map((row) => ({
            discussion: String(row.discussionId),
            entry: discussionEntry.parse(JSON.parse(String(row.record))),
          }));
      },
      /** The same the other way round: those stored before one of them, or the last ones for null. */
      discussedBefore(projectId: string, before: string | null, limit: number) {
        return db
          .prepare(
            `SELECT discussionId,record FROM discussion WHERE ${inHub("projectId")} AND ${inHub("?1")} AND ${readBy("?1")} AND (?2 IS NULL OR place<(SELECT place FROM discussion WHERE requestId=?2 AND ${readBy("?1")})) ORDER BY place DESC LIMIT ?3`,
          )
          .all(projectId, before, limit)
          .map((row) => ({
            discussion: String(row.discussionId),
            entry: discussionEntry.parse(JSON.parse(String(row.record))),
          }));
      },
      /**
       * Writes one entry, with a follow-up's item in the same transaction. A
       * request sent again gives its first entry and writes nothing (PH-12). `full` is an
       * agent's full access, with which it can move any topic (B150).
       */
      discuss(input: unknown, client: string, by: Voice, full = false) {
        const cmd = discussionCommand.parse(input);
        const payload = JSON.stringify([client, cmd]);
        return transaction(db, () => {
          sync.writer.isHeld(cmd.requestId);
          const sent = db
            .prepare(
              "SELECT projectId,record,command FROM discussion WHERE requestId=? ORDER BY command='' LIMIT 1",
            )
            .get(cmd.requestId);
          const current = get(cmd.projectId);
          if (sent) {
            // One that came from the server has no command, and nobody here sent it (B106).
            if (sent.command === "") throw new Conflict("replayed");
            if (sameDiscussion(String(sent.command)) !== sameDiscussion(payload))
              throw new Conflict("replayed");
            // Its project, or the one whose discussion it is in, is out of Hub by now (B145).
            if (!current || removedAt(String(sent.projectId)) !== undefined)
              throw new Conflict("unknown");
            const entry = discussionEntry.parse(JSON.parse(String(sent.record)));
            return { entry, ...(cmd.item ? { project: current } : {}) };
          }
          if (!current) throw new Conflict("unknown");
          refuseUsed(cmd.requestId, "history", "acknowledgement", "alert_acknowledgement");
          // Its own comes first. One of another project is found too, and refused in its words below.
          // The entry that began a topic has its ID, which the index is on.
          const [thread] = threads(
            db
              .prepare(
                `SELECT projectId,discussionId,record FROM discussion WHERE discussionId=?1 AND projectId=(
                  SELECT projectId FROM discussion WHERE requestId=?1 AND discussionId=?1 AND ${inHub("projectId")}
                  ORDER BY projectId=?2 DESC,(projectId,discussionId) IN (${sharedIds.replace("?1", "?2")}) DESC LIMIT 1
                ) ORDER BY revision`,
              )
              .all(cmd.discussion, cmd.projectId),
          );
          const home = thread?.home ?? cmd.projectId;
          const prefs = readPreferences();
          if (cmd.item) checkItem(prefs, cmd.item.fields);
          // From another project it is written only where that one may read it (PH-14).
          const written = applyDiscussion(current, thread?.entries ?? [], cmd, {
            client,
            by,
            now: new Date(),
            guest: home !== cmd.projectId,
            full,
            known: (id) => !!get(id),
            waits(d, about) {
              const p = get(home);
              return !!p && waitsForOwner(p, d, about);
            },
            asksOwner(text) {
              const here = db
                .prepare(
                  "SELECT DISTINCT json_extract(record,'$.by.name') AS name FROM discussion WHERE projectId=? AND json_extract(record,'$.by.kind')='Agent'",
                )
                .all(home);
              const at = workspace(current).items.values();
              return asksOwner(text, [
                ...namesInTalk([], at),
                ...here.map(({ name }) => String(name)),
                ...(by.kind === "Agent" ? [by.name] : []),
              ]);
            },
            // New work closes nothing, so there is no draw to make (B63).
            judged: { standard: prefs.review, pick: false },
          });
          const { entry, project: next } = written;
          const topic = cmd.discussion ?? cmd.requestId;
          const said = JSON.stringify(entry);
          sync.writer.said({
            ...{ home, request: cmd.requestId, topic, revision: entry.revision },
            ...{ record: said, command: payload },
          });
          db.prepare(
            "INSERT INTO discussion VALUES(?,?,?,?,?,?,(SELECT COALESCE(MAX(place),0)+1 FROM discussion))",
          ).run(cmd.requestId, topic, home, entry.revision, said, payload);
          if (next)
            // The same ID and command, so no other work write can take the ID.
            record(next, cmd.requestId, payload, current.revision);
          talks.changed(home);
          if (cmd.action.type === "share") talks.changed(cmd.action.guest.project);
          return written;
        });
      },
      /** What Hub gave out of a project's discussions, or of `only` one of them (PH-15). */
      receipts(projectId: string, only: string | null = null) {
        return db
          .prepare(
            `SELECT entry,reader,revision,at FROM discussion_receipt WHERE projectId=?1 AND ${inHub("projectId")} AND (?2 IS NULL OR discussionId=?2) AND reader NOT LIKE 'session:%' ORDER BY at,entry,reader`,
          )
          .all(projectId, only)
          .map((row) => ({
            entry: String(row.entry),
            reader: String(row.reader),
            revision: Number(row.revision),
            at: String(row.at),
          }));
      },
      /**
       * What sessions were given of a project's discussions, which is kept beside what their names
       * were (B150). For another session than this one it only says that there was one.
       */
      heard(projectId: string, session: string) {
        return db
          .prepare(
            `SELECT entry,MAX(CASE WHEN reader=?2 THEN revision END) revision,MAX(CASE WHEN reader=?2 THEN at END) at FROM discussion_receipt WHERE projectId=?1 AND ${inHub("projectId")} AND reader LIKE 'session:%' GROUP BY entry`,
          )
          .all(projectId, session)
          .map((row) => ({
            entry: String(row.entry),
            revision: row.revision === null ? null : Number(row.revision),
            at: row.at === null ? null : String(row.at),
          }));
      },
      /**
       * Records that Hub gave entries to a reader. The first time stands, so
       * giving one again writes nothing (PH-15).
       */
      receive(
        projectId: string,
        reader: string,
        given: { discussion: string; entry: string; revision: number }[],
      ) {
        const known = db.prepare(
          "SELECT 1 FROM discussion_receipt WHERE projectId=? AND entry=? AND reader=?",
        );
        const fresh = given.filter((g) => !known.get(projectId, g.entry, reader));
        if (!fresh.length || removedAt(projectId) !== undefined) return;
        transaction(db, () => {
          const add = db.prepare("INSERT OR IGNORE INTO discussion_receipt VALUES(?,?,?,?,?,?)");
          const at = new Date().toISOString();
          for (const { entry, discussion, revision } of fresh)
            add.run(projectId, entry, reader, discussion, revision, at);
          // The window shows who has read what by name, so this changes nothing there.
          if (!reader.startsWith("session:")) talks.read(projectId);
        });
      },
      /** What a reader follows and mutes in a project (PH-15). */
      watches(projectId: string, reader: string) {
        return db
          .prepare(
            `SELECT discussionId,how,revision FROM discussion_watch WHERE projectId=? AND ${inHub("projectId")} AND reader=? ORDER BY discussionId`,
          )
          .all(projectId, reader)
          .map((row) => ({
            discussion: String(row.discussionId),
            how: row.how === "mute" ? ("mute" as const) : ("follow" as const),
            from: Number(row.revision),
          }));
      },
      /**
       * Everything kept for readers of discussions, as stored, for an export (PH-15). What a session
       * was given is there by its name.
       */
      readers: () => ({
        receipts: db
          .prepare(
            "SELECT projectId,entry,reader,discussionId,revision,at FROM discussion_receipt WHERE reader NOT LIKE 'session:%' ORDER BY projectId,at,entry,reader",
          )
          .all()
          .map((row) => ({ ...row })),
        watches: db
          .prepare(
            "SELECT projectId,discussionId,reader,how,revision,at FROM discussion_watch ORDER BY projectId,discussionId,reader",
          )
          .all()
          .map((row) => ({ ...row })),
      }),
      /** Follows or mutes a discussion for a reader, or puts it back to the usual with null. */
      watch(projectId: string, reader: string, discussion: string, how: "follow" | "mute" | null) {
        transaction(db, () => {
          const last = db
            .prepare(
              `SELECT MAX(revision) last FROM discussion WHERE projectId=? AND ${inHub("projectId")} AND discussionId=?`,
            )
            .get(projectId, discussion)?.last;
          if (typeof last !== "number") throw new Conflict("unknown");
          if (how)
            // Following again keeps where it started, so nothing between is lost.
            db.prepare(
              "INSERT INTO discussion_watch VALUES(?,?,?,?,?,?) ON CONFLICT DO UPDATE SET how=excluded.how,revision=excluded.revision,at=excluded.at WHERE how<>excluded.how",
            ).run(projectId, discussion, reader, how, last, new Date().toISOString());
          else
            db.prepare(
              "DELETE FROM discussion_watch WHERE projectId=? AND discussionId=? AND reader=?",
            ).run(projectId, discussion, reader);
          talks.changed(projectId);
        });
      },
      /** Who has dealt with which events of a project's feed, in the order of the events (PH-7). */
      acknowledgements(projectId: string) {
        return db
          .prepare(
            `SELECT event,agent,at FROM acknowledgement WHERE projectId=? AND ${inHub("projectId")} ORDER BY event,at,agent`,
          )
          .all(projectId)
          .map((row) => ({
            event: Number(row.event),
            agent: String(row.agent),
            at: String(row.at),
          }));
      },
      /**
       * Records that an agent has dealt with an event. The agent's first record
       * stands: sending it again, or from another session or grant of that name,
       * gives it back and writes nothing (PH-7). `anew` says that the event has waited
       * again since that one, so this takes its place (B166).
       */
      acknowledge(
        input: { requestId: string; projectId: string; event: number },
        client: string,
        agent: string,
        anew = false,
      ) {
        const { requestId, projectId, event } = input;
        return transaction(db, () => {
          const sent = db
            .prepare("SELECT projectId,event,agent FROM acknowledgement WHERE requestId=?")
            .get(requestId);
          if (
            sent &&
            (sent.projectId !== projectId || sent.event !== event || sent.agent !== agent)
          )
            throw new Conflict("replayed");
          if (removedAt(projectId) !== undefined) throw new Conflict("unknown");
          const kept = db
            .prepare("SELECT at FROM acknowledgement WHERE projectId=? AND event=? AND agent=?")
            .get(projectId, event, agent);
          if (kept && (!anew || sent)) return { event, agent, at: String(kept.at) };
          refuseUsed(requestId, "history", "discussion", "alert_acknowledgement");
          if (
            !db
              .prepare("SELECT 1 FROM history WHERE projectId=? AND revision=?")
              .get(projectId, event)
          )
            throw new Conflict("unknown");
          const at = new Date().toISOString();
          db.prepare("DELETE FROM acknowledgement WHERE projectId=? AND event=? AND agent=?").run(
            projectId,
            event,
            agent,
          );
          db.prepare("INSERT INTO acknowledgement VALUES(?,?,?,?,?,?)").run(
            requestId,
            projectId,
            event,
            agent,
            client,
            at,
          );
          return { event, agent, at };
        });
      },
      /** Who has dealt with which alerts in a project (PH-8). */
      alertAcknowledgements(projectId: string) {
        return db
          .prepare(
            `SELECT item,event,agent,at FROM alert_acknowledgement WHERE projectId=? AND event NOT LIKE 'mentions@%' AND ${inHub("projectId")} ORDER BY at,item,event,agent`,
          )
          .all(projectId)
          .map((row) => ({
            id: String(row.item),
            event: String(row.event),
            agent: String(row.agent),
            at: String(row.at),
          }));
      },
      /** Who has dealt with what in one discussion of a project, also from others that read it (PH-14). */
      dealtIn(discussion: string, home: string) {
        return db
          .prepare(
            `SELECT projectId,event,agent,at FROM alert_acknowledgement WHERE item=?1 AND ${inHub("projectId")} AND (projectId=?2 OR projectId IN (
              SELECT json_extract(record,'$.guest.project') FROM discussion WHERE projectId=?2 AND discussionId=?1 AND json_extract(record,'$.type')='share'
            )) ORDER BY at,event,agent`,
          )
          .all(discussion, home)
          .map((row) => ({
            projectId: String(row.projectId),
            id: discussion,
            event: String(row.event),
            agent: String(row.agent),
            at: String(row.at),
          }));
      },
      /**
       * Records that an agent has dealt with an alert, as `acknowledge` does for
       * an event. The caller has checked that the alert holds, or was recorded
       * before (PH-8).
       */
      acknowledgeAlert(
        input: { requestId: string; projectId: string; id: string; event: string },
        client: string,
        agent: string,
      ) {
        const { requestId, projectId, id, event } = input;
        return transaction(db, () => {
          const sent = db
            .prepare(
              "SELECT projectId,item,event,agent FROM alert_acknowledgement WHERE requestId=?",
            )
            .get(requestId);
          if (
            sent &&
            (sent.projectId !== projectId ||
              sent.item !== id ||
              sent.event !== event ||
              sent.agent !== agent)
          )
            throw new Conflict("replayed");
          if (removedAt(projectId) !== undefined) throw new Conflict("unknown");
          const kept = db
            .prepare(
              "SELECT at FROM alert_acknowledgement WHERE projectId=? AND item=? AND event=? AND agent=?",
            )
            .get(projectId, id, event, agent);
          if (kept) return { id, event, agent, at: String(kept.at) };
          refuseUsed(requestId, "history", "discussion", "acknowledgement");
          const at = new Date().toISOString();
          db.prepare("INSERT INTO alert_acknowledgement VALUES(?,?,?,?,?,?,?)").run(
            requestId,
            projectId,
            id,
            event,
            agent,
            client,
            at,
          );
          talks.changed(projectId);
          return { id, event, agent, at };
        });
      },
      /**
       * The same for several at once, all or none (B188). The request has a row too, which is about
       * no message. It says until when it was and what came of it, so that a retry gets that answer.
       */
      acknowledgeMentions(
        input: {
          requestId: string;
          projectId: string;
          until: string;
          all: readonly { id: string; event: string }[];
          left: number;
        },
        client: string,
        agent: string,
      ): { marked: number; left: number } {
        const { requestId, projectId, until, all, left } = input;
        const asked = `mentions@${new Date(until).toISOString()}@`;
        return transaction(db, () => {
          const sent = db
            .prepare("SELECT projectId,event,agent FROM alert_acknowledgement WHERE requestId=?")
            .get(requestId);
          if (sent) {
            const event = String(sent.event);
            if (sent.projectId !== projectId || sent.agent !== agent || !event.startsWith(asked))
              throw new Conflict("replayed");
            const [marked = 0, left = 0] = event.slice(asked.length).split("/").map(Number);
            return { marked, left };
          }
          if (removedAt(projectId) !== undefined) throw new Conflict("unknown");
          refuseUsed(requestId, "history", "discussion", "acknowledgement");
          const at = new Date().toISOString();
          const write = db.prepare("INSERT INTO alert_acknowledgement VALUES(?,?,?,?,?,?,?)");
          for (const { id, event } of all)
            write.run(randomUUID(), projectId, id, event, agent, client, at);
          const came = `${asked}${all.length}/${left}`;
          write.run(requestId, projectId, requestId, came, agent, client, at);
          if (all.length) talks.changed(projectId);
          return { marked: all.length, left };
        });
      },
      /**
       * Keeps an image a request names (B61), or a bug the owner reported (B64), for
       * the owner: its entry and its bytes in one write. A retry returns the first
       * result and looks at no bytes. Keeping the same bytes again adds no entry, and
       * mends their file if it is missing or damaged. The file goes in before the entry
       * is committed, so a write that fails after that leaves a whole file no entry
       * names, which backups carry without harm.
       */
      keep(input: unknown, bytes: Uint8Array) {
        const cmd = workCommand.parse(input);
        const { action } = cmd;
        if (action.type !== "keep") throw new WorkError("invalid");
        const client = "desktop-owner";
        const payload = JSON.stringify([client, cmd]);
        return transaction(db, () => {
          const previous = replay(cmd.requestId, payload, sameWork);
          if (previous) return previous;
          const current = get(cmd.projectId);
          if (!current) throw new Conflict("unknown");
          const { request, artifact, type } = action.kept;
          const already = keptOf(current, request, action.kept);
          if (
            already?.artifact === artifact &&
            already.type === type &&
            picturesOn(current, request)?.on === action.id
          ) {
            writeKept(path, already, bytes);
            return current;
          }
          const next = applyWork(current, cmd, client, new Date());
          record(next, cmd.requestId, payload, current.revision);
          writeKept(path, action.kept, bytes);
          return next;
        });
      },
      /** A kept image by its digest, from the entry `keptOf` finds, or null when its file is missing or damaged (B61). */
      kept: (key: string) => readKept(path, key),
      /** A cover or kept image by its digest, for a project that syncs (B106), and one that came. */
      picture: (key: string) => (path === ":memory:" ? undefined : readPicture(path, key)),
      takePicture: (key: string, bytes: Uint8Array) => takePicture(path, key, bytes),
      /**
       * `request` names a change that something else depends on, such as where a folder is by then.
       * Whoever asks for that one again hears whether it was made or can still be (B106). `check`
       * refuses a new one by throwing. `agent` is the one that linked it by itself, without the
       * owner's yes (PH-186).
       */
      setLocation(
        input: unknown,
        candidate: Location | null,
        request?: string,
        check?: () => void,
        agent?: string,
      ) {
        const action = locationAction.parse(input);
        const payload = JSON.stringify({ location: action });
        return transaction(db, () => {
          const previous = request && replay(request, payload);
          if (previous) return previous;
          check?.();
          const current = get(action.projectId);
          if (!current) throw new Conflict();
          const next = applyLocation(current, action, candidate, new Date().toISOString(), agent);
          record(next, request ?? null, request ? payload : null);
          placeAt(next);
          return next;
        });
      },
      /** Whether a change of a project was made that came with this request. */
      wasMade: (request: string) =>
        !!db.prepare("SELECT 1 FROM history WHERE requestId=?").get(request),
      all: () => every(portfolio.all()),
      notes,
      /** Each project with its revision, for whoever only asks whether anything changed. */
      revisions: () =>
        revisions.all().map((row): [string, number] => [String(row.id), Number(row.revision)]),
      /** The projects whose saved state isn't what their history gives. They are read from that (B160). */
      differs,
      /** Says that one differs from an entry on. */
      differ: state.differ,
      /**
       * Compares every saved state with its history, or only those of `which`, in pieces with `rest`
       * milliseconds between them, so that Hub goes on with everything else meanwhile.
       */
      compareStates,
      /**
       * One that differs was found in a copy of this catalog, as a backup makes it. It can have been
       * rebuilt since, so what is here now is compared too, and only that counts.
       */
      doubt: (projectId: string) => compareStates(0, [projectId]).catch(() => {}),
      /**
       * Makes a project's saved state anew, and says why that didn't work: there is no room for it,
       * or a part of the file is damaged, and then only a backup helps, as it does when the details
       * of a folder or a launch are what is missing. What was there is kept in a file beside the
       * backups, since it can be the better one of the two, and without that nothing is replaced (PH-141).
       */
      rebuildState(projectId: string): true | "full" | "damaged" | "lost" | "failed" {
        try {
          const rows = state.rows(projectId);
          transaction(db, () => {
            state.rebuild(projectId);
            if (!rows.length || path === ":memory:") return;
            const key = db
              .prepare("SELECT key FROM project_key WHERE projectId=? AND current=1")
              .get(projectId)?.key;
            const project = { id: projectId, title: titleOf.get(projectId)?.title, key };
            keepReplaced(path, project, rows, state.against(projectId, rows));
          });
        } catch (error) {
          // Nothing brings that back, so it is said in place of what the rebuild was for (B104).
          if (state.foundLost(projectId, error)) return "lost";
          const full = error instanceof DiskFull || (error as { code?: string }).code === "ENOSPC";
          return full ? "full" : unreadable(error) ? "damaged" : "failed";
        }
        state.right(projectId);
        return true;
      },
      /** Calls `run` after each write that was saved here. */
      onSaved(run: () => void) {
        told = run;
      },
      /** Moves with every write that was saved, also one that someone else made in the file. */
      saved() {
        const now = writtenElsewhere.get()?.data_version;
        if (now !== others) saves++;
        others = now;
        return saves;
      },
      /**
       * The projects that aren't as `had` says, each with the entries after that revision. A big
       * catalog comes in several answers, so that Hub goes on doing other things in between.
       */
      since(had: Had, bad: ReadonlyMap<string, number> = new Map(), room = entriesAtOnce) {
        let more = false;
        const unread: { id: string; title: string }[] = [];
        const rows = revisions.all().map((row) => ({
          ...{ id: String(row.id), title: String(row.title), revision: Number(row.revision) },
        }));
        const whole = new Map<string, number>();
        const projects = rows.flatMap(({ id, title, revision }) => {
          const from = Object.hasOwn(had, id) ? had[id] : undefined;
          if (from === revision) return [];
          if (bad.get(id) === revision) {
            unread.push({ id, title });
            return [];
          }
          if (room <= 0) {
            more = true;
            return [];
          }
          // Whoever has more than there is, as after a backup was brought back, reads it whole.
          const after = from !== undefined && from < revision ? from : 0;
          room -= revision - after;
          if (!after && kept.get(id)?.length !== revision) whole.set(id, revision);
          return [{ id, title, revision, after }];
        });
        const saved = state.readAll(whole);
        return {
          projects: projects.map(({ after, ...one }) => ({
            ...one,
            read() {
              const p = bare(byId.get(one.id) ?? {});
              return { ...p, history: historyOf(p.id, p.revision, saved).slice(after) };
            },
          })),
          ...{ unread, order: rows.map(({ id }) => id) },
          ...(more ? { more } : {}),
        };
      },
      cover(id: string, key: string) {
        if (
          !db
            .prepare(`SELECT 1 FROM project WHERE id=? AND ${inHub("id")} AND cover=?`)
            .get(id, key)
        )
          return null;
        return readCover(path, key);
      },
      /**
       * Takes a project out of Hub's sight (B145). Nothing of it is changed or deleted, and its
       * history says nothing of it. When it is out already, that stands.
       */
      remove(id: string) {
        transaction(db, () => {
          if (!exists.get(id)) throw new Conflict("unknown");
          // The owner moves it to this computer first, or the others would wait for it (B106).
          if (!sync.isHereAlone(id)) throw new SyncClosed(id, "synced");
          db.prepare("INSERT INTO removed_project VALUES(?,?) ON CONFLICT DO NOTHING").run(
            id,
            new Date().toISOString(),
          );
          // Another project can have shared a discussion with it, or has one from it.
          talks.changed("");
        });
      },
      /** Puts a removed project back as it was, and gives it. */
      putBack(id: string) {
        return transaction(db, () => {
          db.prepare("DELETE FROM removed_project WHERE projectId=?").run(id);
          talks.changed("");
          const p = get(id);
          if (!p) throw new Conflict("unknown");
          return cutWaits(p) ?? p;
        });
      },
      /** Whether the owner took this project out of Hub. For Hub's own housekeeping, and never for an agent. */
      isRemoved: (id: string) => removedAt(id) !== undefined,
      /**
       * The projects that are out of Hub, the last one first, each with how many issues it has. Only
       * for the owner's window and for what Hub must leave alone. No agent gets any of it (B145).
       */
      removed: () =>
        out.all().map((row) => ({
          id: String(row.id),
          title: String(row.title),
          at: String(row.at),
          ...(row.key ? { key: String(row.key) } : {}),
          issues: Number(row.issues),
          locations: placesOf.all(String(row.id)).map((r) => location.parse(r)),
        })),
      /** What each of them still uses of the definitions, by title. Only for the owner's Settings. */
      removedUses: () => every(away.all()).map((p) => usesOf(p)),
      /** The projects that have a folder, by title. `removed` says since when one is out of Hub (B145). */
      holders(folder: Location) {
        const [id, place] = locationKeys(folder);
        const found = new Set<string>();
        for (const row of db
          .prepare("SELECT projectId,platform,path,device,fileId FROM project_location")
          .iterate()) {
          const [platform, path] = [String(row.platform), String(row.path)];
          const [device, fileId] = [String(row.device), String(row.fileId)];
          const keys = locationKeys({ platform, path, device, fileId });
          if (keys[0] === id || keys[1] === place) found.add(String(row.projectId));
        }
        return db
          .prepare("SELECT id,title FROM project ORDER BY title,id")
          .all()
          .flatMap((row) => {
            const at = removedAt(String(row.id));
            const removed = at === undefined ? {} : { removed: String(at) };
            return found.has(String(row.id))
              ? [{ id: String(row.id), title: String(row.title), ...removed }]
              : [];
          });
      },
      /**
       * For an export, which opens a store of its own: from here on this one hides nothing. A table
       * of the same name that only this connection has, and that is empty, stands before the real
       * one in every statement. Gives which projects are out of Hub, and since when.
       */
      showRemoved() {
        db.exec("CREATE TEMP TABLE removed_project(projectId TEXT,at TEXT)");
        return db
          .prepare("SELECT projectId,at FROM main.removed_project ORDER BY at,projectId")
          .all()
          .map((row) => ({ projectId: String(row.projectId), at: String(row.at) }));
      },
      /** `folder` is one the owner chose for a new project, which is linked in the same write (B145). */
      save(input: unknown, jpeg?: string, agent?: string, folder?: Location) {
        const command = change.parse(input);
        const payload = JSON.stringify(command);
        return transaction(db, () => {
          const previous = replay(command.requestId, payload);
          if (previous) return previous;
          const prefs = readPreferences();
          if (
            !command.id &&
            input &&
            typeof input === "object" &&
            "fields" in input &&
            input.fields &&
            typeof input.fields === "object"
          ) {
            if (!("status" in input.fields)) command.fields.status = prefs.defaultStatus;
            if (!("priority" in input.fields)) command.fields.priority = prefs.defaultPriority;
          }
          checkFields(prefs, command.fields);
          const at = new Date().toISOString();
          const saved = applyChange(
            command.id ? get(command.id) : undefined,
            command,
            randomUUID(),
            at,
            agent,
          );
          let next = saved;
          if (folder) {
            if (command.id || linkedLocations()(folder)) throw new Conflict();
            const link = { action: "attach", kind: folder.kind, projectId: saved.id } as const;
            next = applyLocation(saved, { ...link, expectedRevision: 1 }, freshLink(folder), at);
          }
          record(next, command.requestId, payload, saved.revision - 1);
          if (folder) placeAt(next);
          if (jpeg !== undefined) writeCover(path, next.cover, jpeg);
          else if (saved.cover && saved.history.at(-1)?.before?.cover !== saved.cover)
            throw Error("Missing cover data");
          // Return the assigned prefix when the owner left it blank.
          return get(next.id) ?? next;
        });
      },
      close() {
        try {
          state.settle();
        } finally {
          db.close();
        }
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
