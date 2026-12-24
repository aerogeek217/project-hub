import { createHash } from "node:crypto";
import type {
  RuleEntry,
  RulesResult,
  RulesWrite,
  SuggestRules,
} from "../../packages/contracts/rules";
import { applyRules, suggestRule } from "../../packages/core/rules";
import { type Approvals, answerRules, type RulesPlace } from "../../packages/core/rulesDesk";
import { IdeaDesk } from "./idea-desk";

/** The app with the owner's rules for agents (B156), which are answered as Hub answers them. */
export class RulesDesk extends IdeaDesk {
  ruleEntries: readonly RuleEntry[] = [];
  private approved: Approvals = {};
  private minutes = 0;
  private place: RulesPlace = {
    entries: () => this.ruleEntries,
    save: (cmd, before) => {
      const { added, hidden } = applyRules(this.ruleEntries, cmd, this.clock());
      const after = [...this.ruleEntries, ...added];
      before(after);
      this.ruleEntries = after;
      return { hidden };
    },
    approvals: {
      read: () => this.approved,
      write: (next) => {
        this.approved = next;
      },
    },
    hides: () => false,
    digest: (text) => createHash("sha256").update(text).digest("hex"),
  };
  private clock = () => ({
    now: new Date(Date.UTC(2026, 11, 22, 9, this.minutes++)),
    id: () => crypto.randomUUID() as string,
  });
  /** What a window of the owner's asks and does. */
  rules = (input: unknown): RulesResult => answerRules(input, this.place);
  /** Another window of the owner's saves. */
  saves({ about, text }: Pick<Extract<RulesWrite, { type: "save" }>, "about" | "text">) {
    const now = this.rules({ type: "read" }).state?.texts.find(
      (one) => JSON.stringify(one.about) === JSON.stringify(about),
    );
    const read = now?.n ?? 0;
    const done = this.rules({ type: "save", requestId: crypto.randomUUID(), about, text, read });
    if (!done.ok) throw Error(done.reason);
  }
  /** `only` is the project its access is for, when it is for one. */
  suggests(input: SuggestRules, name = "Builder", only?: string) {
    const { projectId, ...rest } = input;
    const requestId = crypto.randomUUID();
    const { now } = this.clock();
    const entry = suggestRule(
      this.ruleEntries,
      { ...rest, requestId },
      projectId,
      { name, only },
      now,
    );
    this.ruleEntries = [...this.ruleEntries, entry];
    return entry.id;
  }
  /** The same data on a computer where the owner has approved none of it. */
  restored() {
    this.approved = {};
  }
}
