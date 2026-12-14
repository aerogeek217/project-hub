import type { DatabaseSync } from "node:sqlite";
import { dailyCap, type Ledger } from "../core/inference";
export const ledgerSchema = `CREATE TABLE inference_usage(
 id TEXT PRIMARY KEY,day TEXT NOT NULL,task TEXT NOT NULL,model TEXT NOT NULL,
 maximum INTEGER NOT NULL CHECK(maximum>0),actual INTEGER CHECK(actual>=0 AND actual<=maximum),
 status TEXT NOT NULL CHECK(status IN ('reserved','completed','interrupted'))
 ) STRICT;
 CREATE INDEX usage_day ON inference_usage(day);
 PRAGMA user_version=7;`;
export function budget(db: DatabaseSync, now = () => new Date()) {
  const day = () => now().toISOString().slice(0, 10);
  const total =
    "SELECT COALESCE(SUM(COALESCE(actual,maximum)),0) AS used FROM inference_usage WHERE day=?";
  const ledger: Ledger = {
    reserve(id, task, model, maximum) {
      if (!Number.isSafeInteger(maximum) || maximum <= 0 || maximum > dailyCap) return false;
      const date = day();
      // The cap test and insert share a single SQLite write statement.
      return (
        db
          .prepare(`INSERT INTO inference_usage
 SELECT ?,?,?,?,?,NULL,'reserved' WHERE (${total})+?<=?`)
          .run(id, date, task, model, maximum, date, maximum, dailyCap).changes === 1
      );
    },
    settle(id, actual, interrupted) {
      if (!Number.isSafeInteger(actual) || actual < 0) throw Error("Invalid usage");
      const updated = db
        .prepare("UPDATE inference_usage SET status=?,actual=? WHERE id=? AND status='reserved'")
        .run(interrupted ? "interrupted" : "completed", actual, id);
      if (updated.changes !== 1) throw Error("Unknown reservation");
    },
  };
  return {
    ...ledger,
    used: () => Number(db.prepare(total).get(day())?.used),
    recover: () =>
      db.exec(
        "UPDATE inference_usage SET status='interrupted',actual=maximum WHERE status='reserved'",
      ),
  };
}
