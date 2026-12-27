import { DatabaseSync } from "node:sqlite";
import { storageOf as onCloudflare } from "../../../apps/server/cloudflare";
import { storageOf as onNode } from "../../../apps/server/node";
import type { Storage } from "../../../apps/server/storage";

/** Cloudflare's limits, as its docs have them, which the stand-in keeps so that a test meets them. */
const most = { row: 2_000_000, values: 100, statement: 100_000 };
const sizeOf = (value: unknown) =>
  typeof value === "string"
    ? Buffer.byteLength(value)
    : value instanceof Uint8Array || value instanceof ArrayBuffer
      ? value.byteLength
      : 8;
/**
 * What an object on Cloudflare has as its storage, over Node's SQLite: bytes come back as an
 * ArrayBuffer, a statement can't begin or end a transaction, and nothing is larger than it may be
 * there. The real one is tried too, in workerd (docs/adr/0094).
 */
export function object(db = new DatabaseSync(":memory:")) {
  let inside = false;
  return {
    sql: {
      exec(query: string, ...values: (string | number | null | ArrayBuffer | Uint8Array)[]) {
        if (/^\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|PRAGMA|ATTACH)\b/i.test(query))
          throw Error("not authorized: SQLITE_AUTH");
        if (values.length > most.values || query.length > most.statement)
          throw Error("too many SQL variables: SQLITE_ERROR");
        if (values.reduce<number>((sum, value) => sum + sizeOf(value), 0) > most.row)
          throw Error("string or blob too big: SQLITE_TOOBIG");
        const statement = db.prepare(query);
        const given = values.map((one) => (one instanceof ArrayBuffer ? new Uint8Array(one) : one));
        const rows = statement.columns().length ? statement.all(...given) : [];
        const changes = statement.columns().length ? 0 : Number(statement.run(...given).changes);
        for (const row of rows)
          for (const [name, value] of Object.entries(row))
            if (value instanceof Uint8Array)
              (row as Record<string, unknown>)[name] = value.slice().buffer;
        return {
          toArray: () => rows as Record<string, string | number | null | ArrayBuffer>[],
          rowsRead: rows.length,
          rowsWritten: changes,
        };
      },
    },
    transactionSync<T>(run: () => T): T {
      if (inside) throw Error("One in another isn't tried on the real one");
      inside = true;
      db.exec("BEGIN");
      try {
        const done = run();
        db.exec("COMMIT");
        return done;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      } finally {
        inside = false;
      }
    },
  };
}
/** Both storage parts, by name. Whatever is tested of a store is tested over each of them. */
export const parts: [name: string, make: (db?: DatabaseSync) => Storage][] = [
  ["Node", (db = new DatabaseSync(":memory:")) => onNode(db)],
  ["Cloudflare", (db) => onCloudflare(object(db))],
];
