import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { change, fields, type Project, project } from "../contracts";
import { applyChange, Conflict } from "../core";
import { saveBackup } from "./recovery";

function transaction<T>(db: DatabaseSync, run: () => T, mode: "read" | "write" = "write") {
  db.exec(mode === "read" ? "BEGIN" : "BEGIN IMMEDIATE");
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
 resumeConditions TEXT NOT NULL, revisitDate TEXT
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
PRAGMA user_version=2;`;

function persist(db: DatabaseSync, p: Project, requestId: string | null, command: string | null) {
  db.prepare(`INSERT INTO project(id,revision,title,status,brief,priority,nextAction,resumeConditions,revisitDate)
 VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,title=excluded.title,
 status=excluded.status,brief=excluded.brief,priority=excluded.priority,nextAction=excluded.nextAction,
 resumeConditions=excluded.resumeConditions,revisitDate=excluded.revisitDate`).run(
    p.id,
    p.revision,
    p.title,
    p.status,
    p.brief,
    p.priority,
    p.nextAction,
    p.resumeConditions,
    p.revisitDate,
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
  db.exec(schema);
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
    if (version() === 1) await saveBackup(path, "migration");
    transaction(db, () => {
      const v = version();
      if (v === 0 || v === 1) migrate(db, v);
      else if (v !== 2) throw Error("Unsupported catalog version");
    });
    function get(id: string) {
      const row = db
        .prepare(
          "SELECT id,revision,title,status,brief,priority,nextAction,resumeConditions,revisitDate FROM project WHERE id=?",
        )
        .get(id);
      if (!row) return undefined;
      const names = (kind: string) =>
        db
          .prepare(
            "SELECT name FROM membership JOIN label ON labelId=label.id WHERE projectId=? AND kind=? ORDER BY position",
          )
          .all(id, kind)
          .map((r) => r.name);
      const history = db
        .prepare("SELECT record FROM history WHERE projectId=? ORDER BY revision")
        .all(id)
        .map((r) => JSON.parse(String(r.record)));
      return project.parse({
        ...row,
        categories: names("categories"),
        tags: names("tags"),
        history,
      });
    }
    return {
      all: () =>
        transaction(
          db,
          () =>
            db
              .prepare("SELECT id FROM project ORDER BY title,id")
              .all()
              .map((r) => get(String(r.id))),
          "read",
        ),
      save(input: unknown) {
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
