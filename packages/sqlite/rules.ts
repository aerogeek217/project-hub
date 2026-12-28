import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  type RuleEntry,
  type RuleSuggestion,
  type RulesWrite,
  ruleEntry,
  rulesRequest,
  type SuggestRules,
} from "../contracts/rules";
import { Conflict } from "../core";
import { applyRules, RulesRefused, type Suggester, suggestRule } from "../core/rules";
import { settled } from "./transaction";

/**
 * The owner's rules and documents for agents, with every version, what agents suggest and what came
 * of that (B156, PH-67, ADR 0080). A table of its own, since agents may write in the journal of
 * ideas. Rows are only added, and SQLite itself refuses to change or delete one.
 */
export const rulesTable = `CREATE TABLE IF NOT EXISTS rules(
 position INTEGER PRIMARY KEY,id TEXT NOT NULL UNIQUE,record TEXT NOT NULL,command TEXT
) STRICT;
CREATE TRIGGER IF NOT EXISTS rules_changed BEFORE UPDATE ON rules BEGIN SELECT RAISE(ABORT,'rules are only added'); END;
CREATE TRIGGER IF NOT EXISTS rules_deleted BEFORE DELETE ON rules BEGIN SELECT RAISE(ABORT,'rules are only added'); END;`;
export const rulesColumns = "SELECT position,id,record,command FROM rules";

export function rulesShelf(
  db: DatabaseSync,
  transaction: <T>(db: DatabaseSync, run: () => T) => T,
  /** Whether a project is in Hub, and not taken out of it. */
  inHub: (projectId: string) => boolean,
) {
  const after = db.prepare("SELECT position,record FROM rules WHERE position>? ORDER BY position");
  const sent = db.prepare("SELECT command FROM rules WHERE id=?");
  const add = db.prepare("INSERT INTO rules(id,record,command) VALUES(?,?,?)");
  /** What was read. A row never changes, so only new ones are read again. */
  const read: { entries: RuleEntry[]; last: number } = { entries: [], last: 0 };
  function entries(): readonly RuleEntry[] {
    const rows = after.all(read.last);
    // What a write that is under way has added may still be taken back.
    const fresh = rows.map((row) => ruleEntry.parse(JSON.parse(String(row.record))));
    if (!fresh.length) return read.entries;
    const all = [...read.entries, ...fresh];
    if (settled(db)) {
      read.entries = all;
      read.last = Number(rows.at(-1)?.position);
    }
    return all;
  }
  /** Whether this very write is here already. The same ID for another one is refused. */
  function replayed(id: string, command: string) {
    const row = sent.get(id);
    if (!row) return false;
    if (row.command !== command) throw new Conflict("replayed");
    return true;
  }
  const store = (entry: RuleEntry, id: string, command: string) =>
    add.run(entry.id, JSON.stringify(entry), entry.id === id ? command : null);
  const count = db.prepare("SELECT max(position) AS last FROM rules");
  return {
    /** The whole journal, the oldest first. */
    ruleEntries: entries,
    /** Moves with everything that is added, whoever adds it. */
    rulesAt: () => Number(count.get()?.last ?? 0),
    /**
     * A write of the owner's. It takes nobody's name, so an agent's call has nothing to pass: only
     * the channel of Hub's window leads here. `before` hears of the journal with the write in it,
     * before that is kept, and when it fails nothing is. Gives how many hidden characters were left
     * out.
     */
    saveRules(input: RulesWrite, before?: (after: readonly RuleEntry[]) => void) {
      const cmd = rulesRequest.parse(input);
      if (!("requestId" in cmd)) throw new RulesRefused("invalid");
      const command = JSON.stringify(["owner", cmd]);
      return transaction(db, () => {
        if (replayed(cmd.requestId, command)) return { hidden: 0 };
        if (cmd.type === "save" && cmd.about.kind === "project" && !inHub(cmd.about.project))
          throw new RulesRefused("invalid");
        const { added, hidden } = applyRules(entries(), cmd, { now: new Date(), id: randomUUID });
        for (const entry of added) store(entry, cmd.requestId, command);
        before?.(entries());
        return { hidden };
      });
    },
    /** An agent's suggestion. It can add nothing else, whoever calls it and whatever is sent. */
    suggestRules(
      input: Omit<SuggestRules, "projectId"> & { requestId: string },
      project: string | undefined,
      who: Suggester,
    ): RuleSuggestion {
      const command = JSON.stringify([who.name, who.only ?? null, project ?? null, input]);
      return transaction(db, () => {
        if (replayed(input.requestId, command)) {
          const had = entries().find(({ id }) => id === input.requestId);
          if (had?.type === "suggestion") return had;
          throw new Conflict("replayed");
        }
        if (project !== undefined && !inHub(project)) throw new Conflict("unknown");
        const entry = suggestRule(entries(), input, project, who, new Date());
        store(entry, input.requestId, command);
        return entry;
      });
    },
  };
}
export type RulesShelf = ReturnType<typeof rulesShelf>;
