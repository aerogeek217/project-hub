import type { Row } from "./storage";

/*
 * How many rows a statement reads and writes, for a host whose SQLite doesn't say (B102, ADR 0094).
 * Cloudflare counts them itself and charges for them, so what is measured on another host may never
 * be less than there: a statement that has to look through a table counts for all of it, and one that
 * writes a row counts for each index of its table as well. A test compares it with the real count.
 */
type Database = { prepare(sql: string): { all(): Record<string, unknown>[] } };
type Plan = {
  /** The tables that are looked through as a whole. */
  scans: string[];
  /** How often each row that is given or changed is read, for the tables where an index finds it. */
  finds: number;
  /** What each row that is written counts for. */
  writes: number;
};

export function counter(db: Database) {
  const plans = new Map<string, Plan>();
  const ask = (sql: string) => db.prepare(sql).all() as Row[];
  const indexes = (table: string) =>
    // The key of a table without row IDs is the table itself.
    ask(`SELECT origin FROM pragma_index_list('${table}')`).filter(
      ({ origin }) => origin !== "pk" || hasRows(table),
    ).length;
  const hasRows = (table: string) =>
    !ask(`SELECT 1 FROM pragma_table_list('${table}') WHERE wr=1`).length;
  /** Whether what a step looks for is one row at the most, whatever else is asked of that row. */
  function one(step: string, table: string, by: string): boolean {
    if (!/^\w+=\?$/.test(by)) return false;
    const [, index] = / INDEX (\w+) /.exec(step) ?? [];
    const columns = index
      ? `pragma_index_info('${index}') WHERE '${index}' IN (SELECT name FROM pragma_index_list('${table}') WHERE "unique"=1)`
      : `pragma_table_info('${table}') WHERE pk>0`;
    return ask(`SELECT 1 FROM ${columns}`).length === 1;
  }
  function planOf(sql: string): Plan {
    const [, table = ""] =
      /^\s*(?:INSERT(?: OR \w+)? INTO|UPDATE|DELETE FROM)\s+(\w+)/i.exec(sql) ?? [];
    const plan: Plan = { scans: [], finds: 0, writes: table ? 1 + indexes(table) : 0 };
    const where = /\bWHERE\b(.*?)(?:\bORDER BY\b|\bGROUP BY\b|\bLIMIT\b|$)/is.exec(sql)?.[1] ?? "";
    const wanted = where.split(/\bAND\b|\bOR\b/i).filter((part) => part.trim()).length;
    const steps = ask(`EXPLAIN QUERY PLAN ${sql}`).map(({ detail }) => String(detail));
    const sorts = steps.some((step) => step.startsWith("USE TEMP B-TREE"));
    const sums = /\b(?:COUNT|SUM|AVG)\s*\(|\bGROUP BY\b/i.test(sql);
    for (const step of steps) {
      const [, how, name = ""] = /^(SCAN|SEARCH) (\w+)/.exec(step) ?? [];
      if (!how) continue;
      const [, by = ""] = /\(([^()]*[<>=][^()]*)\)$/.exec(step) ?? [];
      // It stops at the last row it gives when they lie in that order.
      const stops = how === "SCAN" && !where && !sorts && !sums && /\bLIMIT\b/i.test(sql);
      const least = how === "SEARCH" && !by && /\b(?:MAX|MIN)\s*\(/i.test(sql);
      const all = by.split(" AND ").length >= wanted || one(step, name, by);
      const found = how === "SEARCH" && !sums && all;
      // An index gives the place, and then the row is read.
      const index = / USING INDEX /.test(step) ? 2 : 1;
      if (stops || least || found) plan.finds += index;
      else plan.scans.push(name);
    }
    return plan;
  }
  return (sql: string, gave: number, changed: number) => {
    // What makes or drops a table is rare, and counts for a few rows of the list of tables.
    if (!/^\s*(?:SELECT|INSERT|UPDATE|DELETE)\b/i.test(sql)) return { read: 2, written: 5 };
    const plan = plans.get(sql) ?? planOf(sql);
    plans.set(sql, plan);
    const all = plan.scans.reduce(
      (sum, table) => sum + Number(ask(`SELECT COUNT(*) AS n FROM ${table}`)[0]?.n),
      0,
    );
    const each = plan.finds * Math.max(1, gave, changed);
    // A row that is written is looked for first.
    return { read: all + each + (plan.writes ? 1 : 0), written: changed * plan.writes };
  };
}
