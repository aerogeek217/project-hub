import { isDeepStrictEqual } from "node:util";
import type { Project, WorkResult } from "../../packages/contracts";
import { type WorkInput, workCommand } from "../../packages/contracts/work";
import { Conflict } from "../../packages/core";
import { whyNot } from "../../packages/core/clients";
import { fieldsOf } from "../../packages/core/control";
import { requirements } from "../../packages/core/requirements";
import { WorkError, workspace } from "../../packages/core/work";
import { knewBefore } from "./finished";
import { RequestDesk } from "./requests";

const later = 1;
/**
 * A synthetic project with requirements (B62). A stubbed desktop sends it what
 * the owner does on the page, and it answers by the rules every write follows,
 * so a test sees what Hub would do and not what the test expects of it.
 */
export class RequirementDesk extends RequestDesk {
  /** How many of the next answers get lost, each to a write that was saved now or before. */
  lost = 0;
  /** How many of the next writes never get there. */
  down = 0;
  /** While it is true, the page can't read what is stored. */
  unread = false;
  /** While it is there, the page hears what became of a write only once this is done. */
  slow?: Promise<void>;
  /** Every write the page sent, refused ones included. */
  readonly sent: WorkInput[] = [];
  /** The ID each of them went by, which names it when it is sent again. */
  readonly requests: string[] = [];
  /** Those that were saved, with the project as each left it. A refused one can be sent again. */
  private readonly made = new Map<string, { said: unknown; project: Project }>();

  /** What the desktop answers to a write of the owner's. */
  work(input: unknown): WorkResult {
    if (this.down > 0) {
      this.down--;
      return { ok: false, reason: "storage" };
    }
    const result = this.answer(input);
    if (!result.ok || this.lost <= 0) return result;
    this.lost--;
    return { ok: false, reason: "storage" };
  }
  private answer(input: unknown): WorkResult {
    const cmd = workCommand.parse(input);
    this.sent.push(cmd.action);
    this.requests.push(cmd.requestId);
    // As the store does: the same write sent again isn't made twice, and is answered with the
    // project as it was then. Its ID with another write is refused.
    const before = this.made.get(cmd.requestId);
    if (before)
      return isDeepStrictEqual(before.said, [cmd.action, cmd.part])
        ? { ok: true, project: before.project }
        : { ok: false, reason: "conflict" };
    if (cmd.expectedRevision !== this.p.revision) return { ok: false, reason: "conflict" };
    const was = this.p;
    try {
      this.act(cmd.action, later, undefined, cmd.requestId, cmd.part);
      knewBefore(was, cmd.action, this.p);
      this.made.set(cmd.requestId, { said: [cmd.action, cmd.part], project: this.p });
      return { ok: true, project: this.p };
    } catch (e) {
      if (e instanceof Conflict) return { ok: false, reason: "conflict" };
      if (!(e instanceof WorkError)) throw e;
      const why = whyNot(e.reason, e.why);
      return { ok: false, reason: e.reason, ...(why ? { why } : {}) };
    }
  }

  /** The owner writes a requirement. */
  need(title: string, more: object = {}, minutes = -280) {
    return this.act({ type: "requirement", fields: { title, ...more } }, minutes);
  }
  /** The owner changes its text. */
  rewrite(id: string, fields: object, minutes = later) {
    this.act({ type: "requirement", id, fields } as WorkInput, minutes);
  }
  set(id: string, state: "accepted" | "deferred" | "dropped", minutes = -100) {
    this.act({ type: "requirement", id, state }, minutes);
  }
  /** An agent proposes a requirement, or a change to one. */
  propose(fields: object, why: string, of?: string, minutes = -40, agent = "Builder") {
    const action = { type: "propose", ...(of ? { of } : {}), fields, why } as WorkInput;
    return this.act(action, minutes, agent);
  }
  /** Work that serves requirements. */
  piece(title: string, cites: string[], more: object = {}) {
    const fields = { kind: "Issue" as const, title, ...more };
    return this.act({ type: "create", fields, cites }, -270);
  }
  link(item: string, requirement: string, agent?: string, minutes = -60) {
    this.act({ type: "cite", id: item, add: [requirement] }, minutes, agent);
  }
  /** The owner checked them whole, as they read now. */
  check(ids: string[], minutes = -90, unmet?: number[]) {
    const views = requirements(this.p);
    const answers = ids.map((id) => ({
      id,
      wording: views.get(id)?.wording ?? 1,
      met: !unmet,
      ...(unmet ? { unmet } : {}),
    }));
    const failed = unmet
      ? { note: "It drifts", bug: { id: crypto.randomUUID(), title: "It drifts" } }
      : {};
    const action = { type: "verify", requests: [], requirements: answers, ...failed };
    this.act(action as WorkInput, minutes);
  }
  /** The owner takes work out of Done, or moves it on. */
  move(item: string, stage: string, minutes = -15) {
    const found = workspace(this.p).items.get(item);
    if (!found) throw Error("No such work");
    const fields = { ...fieldsOf(found), stage };
    this.act({ type: "edit", id: item, fields } as WorkInput, minutes);
  }
  note(title: string, body: string) {
    const fields = { kind: "Requirement" as const, title, body, source: 1 };
    return this.act({ type: "document", fields }, -200);
  }

  /** A project under way: every kind of standing, in two capabilities and outside them. */
  underWay() {
    const epic = (title: string) => this.issue(title, { kind: "Epic" });
    const [sound, power] = [epic("Sound"), epic("Power")];
    const done = { stage: "Done" };
    const tune = this.need("Stay in tune for an hour", {
      statement: "It holds its pitch from a cold start, without a hand on the knobs.",
      criteria: [
        { text: "A cold start settles within two minutes" },
        { text: "An hour later it is within three cents" },
        { text: "Battery and mains sound the same" },
      ],
      capability: sound,
    });
    const sweep = this.need("Sweep without clicks", { capability: sound });
    const split = this.need("Keep the audio code apart", { for: "technical", capability: sound });
    const day = this.need("Last a day on one charge", {
      criteria: [{ text: "Eight hours of play" }, { text: "A week switched off" }],
      capability: power,
    });
    const charge = this.need("Charge over USB-C", { capability: power });
    const glow = this.need("Glow in the dark");
    const filter = this.piece("Tune the filter", [tune], { parent: sound });
    this.piece("Tune the oscillator", [tune], { parent: sound, ...done });
    const knob = this.piece("Smooth the knob", [sweep], { parent: sound, ...done });
    this.piece("Move the mixer", [split], { parent: sound, ...done });
    this.piece("Fit a bigger cell", [day], { parent: power, ...done });
    const port = this.piece("Wire the port", [charge], { parent: power });
    const paint = this.issue("Paint the case", { parent: sound });
    this.set(glow, "dropped");
    this.check([sweep]);
    this.claim(filter, -10);
    const asked = this.deliver(port, -30);
    return {
      sound,
      power,
      tune,
      sweep,
      split,
      day,
      charge,
      glow,
      filter,
      knob,
      port,
      paint,
      asked,
    };
  }
}
