import type { WorkResult } from "../../packages/contracts";
import type { Item, WorkInput } from "../../packages/contracts/work";
import { fieldsOf } from "../../packages/core/control";
import { reportPictures } from "../../packages/core/images";
import type { TriageCall } from "../../packages/core/triage";
import { workspace } from "../../packages/core/work";
import { LevelsDesk } from "./levels-desk";
import type { RequestDesk } from "./requests";

type Filed = {
  minutes?: number;
  agent?: string;
  cites?: string[];
  fields?: object;
  /** How many pictures the owner adds to it. */
  pictures?: number;
  /** Where it is filed: this project unless it says other. */
  in?: RequestDesk;
};
/** The same desk with reports and ideas in triage, from agents and from the owner (B64). */
export class TriageDesk extends LevelsDesk {
  constructor(at: Date) {
    super(at);
    // IDs of their own, since what is worked out of a project is kept by ID and revision.
    this.p = { ...this.p, id: crypto.randomUUID() };
    this.other.p = { ...this.other.p, id: crypto.randomUUID() };
  }
  override act(
    action: WorkInput,
    minutes: number,
    agent?: string,
    requestId?: string,
    part?: string,
  ) {
    const had = this.judged;
    this.judged = { ...had, full: agent === "Coordinator" };
    try {
      return super.act(action, minutes, agent, requestId, part);
    } finally {
      this.judged = had;
    }
  }
  /** The page writes to either project. */
  override work(input: unknown): WorkResult {
    const { projectId } = input as { projectId: string };
    return projectId === this.other.p.id ? this.other.work(input) : super.work(input);
  }
  private file(
    origin: "report" | "idea",
    title: string,
    description: string,
    { minutes = -60, agent = "Builder", cites, fields = {}, pictures = 0, in: desk = this }: Filed,
  ) {
    const id = crypto.randomUUID();
    const images = Array.from({ length: pictures }, (_, n) => ({
      type: "png" as const,
      digest: `${n + 1}`.padStart(64, "0"),
    }));
    const action = {
      type: "create",
      fields: { kind: "Issue", title, description, lane: "Later", ...fields },
      suggest: true,
      origin,
      ...(agent ? { creator: { kind: "Agent", name: agent } } : {}),
      ...(cites ? { cites } : {}),
      ...(pictures ? { images: reportPictures(desk.p, id, images) } : {}),
    } as WorkInput;
    return desk.act(action, minutes, agent || undefined, id);
  }
  /** A bug an agent reports. */
  bug(title: string, text = "", more: Filed = {}) {
    return this.file("report", title, text, more);
  }
  idea(title: string, text = "", more: Filed = {}) {
    return this.file("idea", title, text, more);
  }
  /** A bug the owner reports, which waits in triage like any other. */
  mine(title: string, text = "", more: Filed = {}) {
    return this.file("report", title, text, { ...more, agent: "" });
  }
  /** What somebody says should become of one: a coordinator, unless `agent` names another or nobody. */
  decide(id: string, call: TriageCall, minutes = -10, agent = "Coordinator") {
    this.act({ type: "triage", id, ...call } as WorkInput, minutes, agent || undefined);
  }
  /** An agent gives its own report another text while it waits. */
  retell(id: string, description: string, minutes = 1, agent = "Builder") {
    const item = this.item(id);
    this.act({ type: "edit", id, fields: { ...fieldsOf(item), description } }, minutes, agent);
  }
  /** The owner changes some work by hand. */
  change(id: string, fields: Partial<Item>, minutes = -8, agent?: string) {
    const action = { type: "edit", id, fields: { ...fieldsOf(this.item(id)), ...fields } };
    this.act(action as WorkInput, minutes, agent);
  }
  item(id: string) {
    const item = workspace(this.p).items.get(id);
    if (!item) throw Error("No such work");
    return item;
  }
}
