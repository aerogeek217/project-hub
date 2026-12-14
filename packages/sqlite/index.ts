import { DatabaseSync } from "node:sqlite";
export function openCatalog(path: string) {
  const db = new DatabaseSync(path);
  try {
    db.exec("BEGIN IMMEDIATE");
    const version = db.prepare("PRAGMA user_version").get()?.user_version;
    if (version === 0)
      db.exec(`
 CREATE TABLE project(id TEXT PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('Active','Paused','Planned')), brief TEXT NOT NULL) STRICT;
 CREATE VIRTUAL TABLE project_search USING fts5(title,brief,content='project',content_rowid='rowid');
 CREATE TRIGGER project_insert AFTER INSERT ON project BEGIN
 INSERT INTO project_search(rowid,title,brief) VALUES(new.rowid,new.title,new.brief); END;
 CREATE TRIGGER project_delete AFTER DELETE ON project BEGIN
 INSERT INTO project_search(project_search,rowid,title,brief) VALUES('delete',old.rowid,old.title,old.brief); END;
 CREATE TRIGGER project_update AFTER UPDATE ON project BEGIN
 INSERT INTO project_search(project_search,rowid,title,brief) VALUES('delete',old.rowid,old.title,old.brief);
 INSERT INTO project_search(rowid,title,brief) VALUES(new.rowid,new.title,new.brief); END;
 PRAGMA user_version=1;`);
    else if (version !== 1) throw Error("Unsupported catalog version");
    db.exec("COMMIT");
    return {
      all: () =>
        db.prepare("SELECT id,title,status,category,brief FROM project ORDER BY title,id").all(),
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
