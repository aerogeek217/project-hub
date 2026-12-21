import { type Project, project } from "../../packages/contracts";
import { type WorkInput, workCommand } from "../../packages/contracts/work";
import { applyWork } from "../../packages/core/work";

/**
 * A synthetic project whose questions and checks are written by the rules every
 * write follows (B60), so a stubbed desktop can show the catalog as it stood at
 * any step: keep `p` after each one.
 */
export class RequestDesk {
  p: Project;
  constructor(private at: Date) {
    const fields = { title: "Synth", key: "SY", status: "Active" };
    this.p = project.parse({
      ...fields,
      id: "synth",
      revision: 1,
      history: [{ before: null, after: fields, revision: 1, actor: "Owner", at: this.time(-6000) }],
    });
  }
  private time(minutes: number) {
    return new Date(this.at.getTime() + minutes * 60_000).toISOString();
  }
  /** Write as the owner, or as an agent by name, some minutes before or after `at`. */
  act(action: WorkInput, minutes: number, agent?: string) {
    const requestId = crypto.randomUUID();
    const cmd = workCommand.parse({
      projectId: this.p.id,
      requestId,
      expectedRevision: this.p.revision,
      action,
    });
    this.p = applyWork(
      this.p,
      cmd,
      agent ? `${agent.toLowerCase()}/one` : "desktop-owner",
      new Date(this.time(minutes)),
      agent,
    );
    return requestId;
  }
  issue(title: string, more: object = {}) {
    const fields = { kind: "Issue" as const, title, ...more };
    return this.act({ type: "create", fields }, -300);
  }
  /** Builder claims the work and sends it to review, which opens a check: the check's ID. */
  deliver(id: string, minutes: number, more: object = {}) {
    const worker = { kind: "Agent" as const, name: "Builder" };
    this.act({ type: "claim", id, worker }, minutes - 1, "Builder");
    const review = { type: "review", id, note: "Ready", release: true, ...more } as WorkInput;
    return this.act(review, minutes, "Builder");
  }
}
