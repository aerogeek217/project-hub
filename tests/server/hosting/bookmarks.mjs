import { HubAccess, HubPictures, HubProject as Project } from "./server.mjs";

/*
 * The server with a made-up way back for a project, for the test of apps/hosting/goes-back.mjs (B107).
 * Workerd has none on a computer. Asking for a bookmark copies every table here, and going back to it
 * happens as the object starts anew, as on Cloudflare. It shows that our side of it works, and nothing
 * about Cloudflare's.
 */
export { HubAccess, HubPictures };

const mark = /^0{8}-0{8}-([0-9]+)$/;
const rows = (sql, query, ...values) => sql.exec(query, ...values).toArray();
const tables = (sql) =>
  rows(sql, "SELECT name FROM sqlite_master WHERE type='table'")
    .map(({ name }) => name)
    .filter((name) => !/^(_|sqlite_|mark)/.test(name));

export class HubProject extends Project {
  constructor(ctx, env) {
    const { storage } = ctx;
    const { sql } = storage;
    sql.exec("CREATE TABLE IF NOT EXISTS mark(n INTEGER PRIMARY KEY,at INTEGER,next INTEGER)");
    const [next] = rows(sql, "SELECT n FROM mark WHERE next=1");
    if (next)
      storage.transactionSync(() => {
        for (const name of tables(sql)) {
          sql.exec(`DELETE FROM "${name}"`);
          if (rows(sql, "SELECT 1 FROM sqlite_master WHERE name=?", `mark ${next.n} ${name}`).length)
            sql.exec(`INSERT INTO "${name}" SELECT * FROM "mark ${next.n} ${name}"`);
        }
        sql.exec("UPDATE mark SET next=0");
      });
    const now = () => {
      const [{ n }] = rows(sql, "SELECT count(*)+1 AS n FROM mark");
      sql.exec("INSERT INTO mark VALUES(?,?,0)", n, Date.now());
      for (const name of tables(sql))
        sql.exec(`CREATE TABLE "mark ${n} ${name}" AS SELECT * FROM "${name}"`);
      return `00000000-00000000-${n}`;
    };
    const own = {
      getCurrentBookmark: async () => now(),
      async getBookmarkForTime(at) {
        const [one] = rows(sql, "SELECT max(n) AS n FROM mark WHERE at<=?", Number(at));
        if (!one?.n) throw Error("There is no bookmark from before that time");
        return `00000000-00000000-${one.n}`;
      },
      async onNextSessionRestoreBookmark(bookmark) {
        const [, n] = mark.exec(bookmark) ?? [];
        const undo = now();
        sql.exec("UPDATE mark SET next=1 WHERE n=?", Number(n));
        return undo;
      },
    };
    for (const [name, value] of Object.entries(own)) Object.defineProperty(storage, name, { value });
    super(ctx, env);
  }
}
