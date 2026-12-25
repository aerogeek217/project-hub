import { type Project, project } from "../../packages/contracts";
import { type WorkInput, workCommand } from "../../packages/contracts/work";
import type { Judged } from "../../packages/core/levels";
import { applyWork } from "../../packages/core/work";
import { noDefault } from "./levels";

const builder = { kind: "Agent" as const, name: "Builder" };
/**
 * A synthetic project whose questions and checks are written by the rules every
 * write follows (B60), so a stubbed desktop can show the catalog as it stood at
 * any step: keep `p` after each one.
 */
export class RequestDesk {
  p: Project;
  /** How agents' writes are judged: the default for every project, and whether Hub picks a close (B63). */
  judged: Judged = noDefault;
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
  /**
   * Write as the owner, or as an agent by name, some minutes before or after `at`. `part` is the
   * answer of the owner's that it is part of, with others (B166).
   */
  act(
    action: WorkInput,
    minutes: number,
    agent?: string,
    requestId: string = crypto.randomUUID(),
    part?: string,
  ) {
    const cmd = workCommand.parse({
      projectId: this.p.id,
      requestId,
      expectedRevision: this.p.revision,
      ...(part ? { part } : {}),
      action,
    });
    this.p = applyWork(
      this.p,
      cmd,
      agent ? `${agent.toLowerCase()}/${agent.toLowerCase()}` : "desktop-owner",
      new Date(this.time(minutes)),
      agent,
      this.judged,
    );
    return requestId;
  }
  issue(title: string, more: object = {}) {
    const fields = { kind: "Issue" as const, title, ...more };
    return this.act({ type: "create", fields }, -300);
  }
  /** Builder claims the work: its claim lasts 30 minutes. */
  claim(id: string, minutes: number) {
    this.act({ type: "claim", id, worker: builder }, minutes, "Builder");
  }
  /** Builder asks the owner to choose, and with `blocks` holds the work until they do. */
  ask(id: string, question: string, minutes: number, blocks = false) {
    const options = [{ title: "Yes" }, { title: "No" }];
    const decide = { question, options, fallback: "No" };
    const ask = { type: "ask", id, kind: "decide", decide, ...(blocks ? { blocks } : {}) };
    return this.act(ask as WorkInput, minutes, "Builder");
  }
  /** A step of Builder's own under work it holds. */
  task(parent: string, title: string, minutes: number) {
    const fields = { kind: "Subtask" as const, title, parent };
    return this.act({ type: "create", fields }, minutes, "Builder");
  }
  /** Builder claims the work and sends it to review, which opens a check: the check's ID. */
  deliver(id: string, minutes: number, more: object = {}) {
    this.claim(id, minutes - 1);
    const review = { type: "review", id, note: "Ready", release: true, ...more } as WorkInput;
    return this.act(review, minutes, "Builder");
  }
  /**
   * Two pieces of work that wait for a decision (B60): one Builder has in hand,
   * and one back in To do, held by a question from a task under it, so it is also
   * the next thing to do.
   */
  decisions() {
    const sound = this.issue("Sound", { kind: "Epic" });
    const alex = { kind: "Human", name: "Alex" };
    const jack = this.issue("Wire jack", { parent: sound, reviewer: alex });
    const knobs = this.issue("Pick knobs", { parent: sound, lane: "Next" });
    this.claim(knobs, -20);
    const step = this.task(knobs, "Measure", -19);
    const fields = { kind: "Issue" as const, title: "Pick knobs", parent: sound, worker: builder };
    this.act({ type: "edit", id: knobs, fields: { ...fields, lane: "Next" } }, -18, "Builder");
    this.claim(step, -10);
    this.ask(step, "Metal or plastic?", -9, true);
    this.claim(jack, -8);
    this.ask(jack, "Mono or stereo?", -7, true);
    return { sound, jack, knobs, step };
  }
}
