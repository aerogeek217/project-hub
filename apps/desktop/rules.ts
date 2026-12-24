import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { RulesResult } from "../../packages/contracts/rules";
import { type RulesView, rulesIn } from "../../packages/core/rules";
import {
  type Approvals,
  answerRules,
  type RulesPlace,
  unapprovedIn,
} from "../../packages/core/rulesDesk";
import type { Unapproved } from "../../packages/core/rulesText";
import type { RulesShelf } from "../../packages/sqlite/rules";

const digests = z.string().regex(/^[a-f0-9]{64}$/);
const approvalsFile = z.strictObject({
  version: z.literal(1),
  approved: z.record(z.string(), digests.nullable().array().max(4)),
});
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * The owner's rules for agents in Hub's window (B156, PH-67, ADR 0080). What the owner approved here
 * is written down by its digest in a file of this profile, beside the data and not in it. So text
 * that came with a restored backup, or in any other way, isn't sent to agents before the owner has
 * read it. A file that can't be read counts as empty: then nothing is sent either.
 */
export function rulesHere({
  store,
  profile,
  readOnly = false,
}: {
  store: Pick<RulesShelf, "ruleEntries" | "saveRules"> & { isRemoved: (id: string) => boolean };
  profile: string;
  readOnly?: boolean;
}) {
  const file = join(profile, "rules-v1.json");
  let kept: Approvals = {};
  const approvals: RulesPlace["approvals"] = {
    // Read each time, since another Hub may work on the same data.
    read() {
      if (readOnly) return kept;
      try {
        return approvalsFile.parse(JSON.parse(readFileSync(file, "utf8"))).approved;
      } catch {
        return {};
      }
    },
    write(approved) {
      if (readOnly) {
        kept = approved;
        return;
      }
      mkdirSync(profile, { recursive: true });
      const temp = `${file}.${randomUUID()}.tmp`;
      try {
        const text = `${JSON.stringify({ version: 1, approved })}\n`;
        writeFileSync(temp, text, { mode: 0o600, flag: "wx" });
        renameSync(temp, file);
      } catch (error) {
        rmSync(temp, { force: true });
        throw error;
      }
    },
  };
  const place: RulesPlace = {
    entries: store.ruleEntries,
    save: store.saveRules,
    approvals,
    hides: store.isRemoved,
    digest: sha,
  };
  /** What was worked out last, since every reply to an agent asks for it. */
  let last:
    | { entries: unknown; approved: string; view: RulesView; unapproved: Unapproved }
    | undefined;
  return {
    /** For the owner's window alone. */
    answer: (input: unknown): RulesResult => answerRules(input, place),
    /** What there is, and what of it may not be sent, for the agents' side. It writes nothing. */
    read(): { view: RulesView; unapproved: Unapproved } {
      const entries = store.ruleEntries();
      const known = approvals.read();
      const approved = JSON.stringify(known);
      if (last?.entries !== entries || last.approved !== approved) {
        const view = rulesIn(entries);
        last = { entries, approved, view, unapproved: unapprovedIn(view, known, sha) };
      }
      return last;
    },
  };
}
export type RulesHere = ReturnType<typeof rulesHere>;
