import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { change, fields, type Project, project } from "../contracts";
import { applyChange, Conflict } from "../core";
import { readCover, writeCover } from "./covers";
import { saveBackup } from "./recovery";

function transaction<T>(db: DatabaseSync, run: () => T) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = run();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
const schema = `
CREATE TABLE project (
 key INTEGER PRIMARY KEY,id TEXT UNIQUE NOT NULL, revision INTEGER NOT NULL,
 title TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('Active','Paused','Planned')),
 brief TEXT NOT NULL, priority TEXT NOT NULL, nextAction TEXT NOT NULL,
 resumeConditions TEXT NOT NULL, revisitDate TEXT, cover TEXT
) STRICT;
CREATE TABLE label(id INTEGER PRIMARY KEY,kind TEXT NOT NULL,name TEXT NOT NULL,UNIQUE(kind,name)) STRICT;
CREATE TABLE membership(projectId TEXT REFERENCES project(id),labelId INTEGER REFERENCES label(id),position INTEGER NOT NULL,PRIMARY KEY(projectId,labelId)) STRICT;
CREATE TABLE history(projectId TEXT REFERENCES project(id),revision INTEGER NOT NULL,record TEXT NOT NULL,requestId TEXT UNIQUE,command TEXT,PRIMARY KEY(projectId,revision)) STRICT;
CREATE VIRTUAL TABLE project_search USING fts5(title,brief,content='project',content_rowid='key');
CREATE TRIGGER project_insert AFTER INSERT ON project BEGIN
 INSERT INTO project_search(rowid,title,brief) VALUES(new.key,new.title,new.brief); END;
CREATE TRIGGER project_delete AFTER DELETE ON project BEGIN
 INSERT INTO project_search(project_search,rowid,title,brief) VALUES('delete',old.key,old.title,old.brief); END;
CREATE TRIGGER project_update AFTER UPDATE ON project BEGIN
 INSERT INTO project_search(project_search,rowid,title,brief) VALUES('delete',old.key,old.title,old.brief);
 INSERT INTO project_search(rowid,title,brief) VALUES(new.key,new.title,new.brief); END;
PRAGMA user_version=3;`;

function persist(db: DatabaseSync, p: Project, requestId: string | null, command: string | null) {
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
  db.prepare("INSERT INTO history VALUES(?,?,?,?,?)").run(
    p.id,
    p.revision,
    JSON.stringify(p.history.at(-1)),
    requestId,
    command,
  );
}
function migrate(db: DatabaseSync, version: number) {
  const legacy =
    version === 1 ? db.prepare("SELECT id,title,status,brief,category FROM project").all() : [];
  if (version === 1) db.exec("DROP TABLE project_search; DROP TABLE project;");
  if (version === 2) db.exec("ALTER TABLE project ADD COLUMN cover TEXT; PRAGMA user_version=3");
  else db.exec(schema);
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
export async function openCatalog(path: string) {
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000");
    const version = () => db.prepare("PRAGMA user_version").get()?.user_version;
    if (version() === 1 || version() === 2) await saveBackup(path, "migration");
    transaction(db, () => {
      const v = version();
      if (v === 0 || v === 1 || v === 2) migrate(db, v);
      else if (v !== 3) throw Error("Unsupported catalog version");
    });
    // Aggregate ordered children in SQLite so loading the portfolio costs one
    // statement regardless of the number of projects. Validate at the boundary.
    const query = `
      SELECT p.id, p.revision, p.title, p.status, p.brief, p.priority,
        p.nextAction, p.resumeConditions, p.revisitDate, p.cover,
        (SELECT json_group_array(name ORDER BY position)
          FROM membership m JOIN label l ON m.labelId=l.id
          WHERE m.projectId=p.id AND l.kind='categories') categories,
        (SELECT json_group_array(name ORDER BY position)
          FROM membership m JOIN label l ON m.labelId=l.id
          WHERE m.projectId=p.id AND l.kind='tags') tags,
        (SELECT json_group_array(json(record) ORDER BY revision)
          FROM history h WHERE h.projectId=p.id) history
      FROM project p`;
    const byId = db.prepare(`${query} WHERE p.id=?`);
    const portfolio = db.prepare(`${query} ORDER BY p.title,p.id`);
    function unpack(row: Record<string, unknown>) {
      return {
        ...row,
        cover: row.cover ?? undefined,
        categories: JSON.parse(String(row.categories)),
        tags: JSON.parse(String(row.tags)),
        history: JSON.parse(String(row.history)),
      };
    }
    function get(id: string) {
      const row = byId.get(id);
      return row ? project.parse(unpack(row)) : undefined;
    }
    return {
      all: () => portfolio.all().map(unpack),
      cover(id: string, key: string) {
        if (!db.prepare("SELECT 1 FROM project WHERE id=? AND cover=?").get(id, key)) return null;
        return readCover(path, key);
      },
      save(input: unknown, jpeg?: string) {
        const command = change.parse(input);
        const payload = JSON.stringify(command);
        return transaction(db, () => {
          const previous = db
            .prepare("SELECT projectId,command,revision FROM history WHERE requestId=?")
            .get(command.requestId);
          if (previous) {
            if (previous.command !== payload) throw new Conflict();
            const p = get(String(previous.projectId));
            const revision = Number(previous.revision);
            const item = p?.history[revision - 1];
            if (!p || !item) throw Error("Missing history");
            return project.parse({
              ...item.after,
              id: p.id,
              revision,
              history: p.history.slice(0, revision),
            });
          }
          const next = applyChange(
            command.id ? get(command.id) : undefined,
            command,
            randomUUID(),
            new Date().toISOString(),
          );
          persist(db, next, command.requestId, payload);
          if (jpeg !== undefined) writeCover(path, next.cover, jpeg);
          else if (next.cover && next.history.at(-1)?.before?.cover !== next.cover)
            throw Error("Missing cover data");
          return next;
        });
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
