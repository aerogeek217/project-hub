import { change, type Project } from "../../packages/contracts";
import type {
  Action,
  PlanningEntry,
  PlanningResult,
  Writer,
} from "../../packages/contracts/planning";
import { applyChange, Conflict, DiskFull, storageWhy } from "../../packages/core";
import { sortLater } from "../../packages/core/ideas";
import { isMove, preparePlan, putIn, replayPlan } from "../../packages/core/planning";
import { FormDesk } from "./form-desk";

type Write = { requestId: string; expected: number; action: Action };
/** The same desk with a journal of ideas that belong to no project (B65), by the store's rules. */
export class IdeaDesk extends FormDesk {
  entries: PlanningEntry[] = [];
  /** The disk has no room, so nothing is written to the journal. */
  full = false;
  private minute = 0;
  constructor(private readonly day: Date) {
    super(day);
  }
  /** A minute after the last entry, so the list has an order. */
  private now() {
    return new Date(this.day.getTime() + (this.minute++ - 600) * 60_000);
  }
  /** What the window's channel for the journal answers. */
  async journal(cmd: Write, by: Writer = { actor: "Owner" }): Promise<PlanningResult> {
    if (this.full) return { ok: false, reason: "storage", ...storageWhy(new DiskFull()) };
    try {
      const had = replayPlan(this.entries, cmd);
      if (had) return { ok: true, entry: had };
      let entry: PlanningEntry;
      if (isMove(cmd)) {
        const there = this.projects().find((p) => p.id === cmd.action.projectId);
        const moved = putIn(this.entries, cmd, there, this.now());
        entry = moved.entry;
        if (moved.project.id === this.p.id) this.p = moved.project;
        else this.other.p = moved.project;
      } else entry = (await preparePlan(this.entries, cmd, this.now(), by)).entry;
      this.entries = [...this.entries, entry];
      return { ok: true, entry };
    } catch (error) {
      return { ok: false, reason: error instanceof Conflict ? "conflict" : "invalid" };
    }
  }
  /** Somebody writes to the journal: the owner, or an agent by name. Gives the ID of the entry. */
  async tell(action: Action, agent?: string) {
    const requestId = crypto.randomUUID() as string;
    const by: Writer = agent ? { actor: "Agent", agent } : { actor: "Owner" };
    const sent = await this.journal({ requestId, expected: this.entries.length, action }, by);
    if (!sent.ok) throw Error(sent.reason);
    return requestId;
  }
  loose(title: string, text = title, agent?: string) {
    return this.tell({ type: "idea", title, category: "General", prompt: "", text }, agent);
  }
  /** What the window's channel for a project's own fields answers. */
  save(input: unknown): { ok: true; project: Project } | { ok: false; reason: string } {
    try {
      const command = change.parse(input);
      const at = command.id === this.other.p.id ? this.other : this;
      at.p = applyChange(at.p, command, "", this.now().toISOString());
      return { ok: true, project: at.p };
    } catch (error) {
      return { ok: false, reason: error instanceof Conflict ? "conflict" : "invalid" };
    }
  }
  /** Hub is updated, and sorts what stands in Later. */
  sort() {
    this.p = sortLater(this.p, new Set(), this.day);
  }
}
