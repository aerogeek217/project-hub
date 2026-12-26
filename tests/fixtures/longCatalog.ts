import { DatabaseSync } from "node:sqlite";
import { openCatalog } from "../../packages/sqlite";
import { longLog } from "./long-log";
import { resaved } from "./saved";

/**
 * A catalog whose one project has so many entries (B160). They are put in the history without the
 * rules of a write, which would take minutes, and the saved state is worked out from them as in an
 * upgrade. Everything in it is made up.
 */
export async function longCatalog(path: string, entries: number) {
  const store = await openCatalog(path);
  const { p } = longLog({ issues: Math.ceil(entries / 25), entries, topics: 0 });
  const fields = { title: p.title, key: p.key };
  const [requestId, expectedRevision] = [crypto.randomUUID(), 0];
  const { id } = store.save({ version: 2, requestId, expectedRevision, fields });
  store.close();
  const db = new DatabaseSync(path);
  try {
    db.exec("BEGIN; DELETE FROM history");
    const add = db.prepare("INSERT INTO history VALUES(?,?,?,NULL,NULL)");
    for (const entry of p.history) add.run(id, entry.revision, JSON.stringify(entry));
    db.prepare("UPDATE project SET revision=?").run(p.revision);
    db.exec("COMMIT");
  } finally {
    db.close();
  }
  resaved(path);
  return id;
}
