import type { WorkResult } from "../../packages/contracts";
import type { WorkInput } from "../../packages/contracts/work";
import { fieldsOf } from "../../packages/core/control";
import { requirements } from "../../packages/core/requirements";
import { workspace } from "../../packages/core/work";
import { RequirementDesk } from "./requirements-desk";

type Report = { requirement: string; criterion: number; met: string; evidence?: string };
/** The same project with work agents send to be checked (B62). */
export class WholeCheckDesk extends RequirementDesk {
  /** What the desktop answers to the next writes instead of making them. */
  readonly refuse: WorkResult[] = [];

  override work(input: unknown): WorkResult {
    return this.refuse.shift() ?? super.work(input);
  }

  /** What an agent says of a criterion. */
  report(requirement: string, criterion: number, met: string, evidence?: string): Report {
    return { requirement, criterion, met, ...(evidence ? { evidence } : {}) };
  }
  /** An agent claims work and sends it for review: the check's ID. */
  send(id: string, agent: string, minutes: number, verify: object = {}, more: object = {}) {
    const worker = { kind: "Agent" as const, name: agent };
    this.act({ type: "claim", id, worker }, minutes - 1, agent);
    const says = Object.keys(verify).length ? { verify } : {};
    const review = { type: "review" as const, id, note: "Ready", release: true, ...says, ...more };
    return this.act(review, minutes, agent);
  }
  /** The owner says that work isn't for a requirement. */
  unlink(item: string, requirement: string, minutes = 1) {
    this.act({ type: "cite", id: item, remove: [requirement] }, minutes);
  }
  /** The owner puts the text of a requirement right, which asks for nothing new. */
  correct(id: string, fields: object, minutes = 1) {
    this.act({ type: "requirement", id, fields, same: true } as WorkInput, minutes);
  }
  /** The owner fails one requirement for its first criterion, and sends the piece back: the bug's ID. */
  fail(id: string, request: string, title: string, minutes: number) {
    const wording = requirements(this.p).get(id)?.wording ?? 1;
    const bug = { id: crypto.randomUUID(), title };
    const answer = { id, wording, met: false, unmet: [1] };
    const back = { requests: [request], back: [request] };
    this.act({ type: "verify", ...back, requirements: [answer], note: title, bug }, minutes);
    return bug.id;
  }
  /** An agent closes work it sent before the owner has checked it. */
  shut(item: string, request: string, agent: string, minutes: number) {
    this.act({ type: "close", id: item, request, note: "Looked at it" }, minutes, agent);
  }
  /** An agent takes work out of Done and has it in hand again. */
  reopen(id: string, agent: string, minutes = 1) {
    const item = workspace(this.p).items.get(id);
    if (!item) throw Error("No such work");
    const fields = { ...fieldsOf(item), stage: "Doing" as const };
    this.act({ type: "edit", id, fields }, minutes, agent);
    this.act({ type: "claim", id, worker: { kind: "Agent", name: agent } }, minutes, agent);
  }
  /** An agent takes a step under some work, and reports a problem with it. */
  trouble(parent: string, agent: string, minutes = 1) {
    const step = { kind: "Subtask" as const, title: "Run the bench", parent };
    const id = this.act({ type: "create", fields: step }, minutes, agent);
    this.send(id, agent, minutes, {}, { concerns: ["failed-tests"] });
    return id;
  }
  /** One requirement with three pieces of work, all sent, by two agents. */
  three() {
    const tune = this.need("Stay in tune for an hour", {
      statement: "It holds its pitch from a cold start, without a hand on the knobs.",
      criteria: [
        { text: "A cold start settles within two minutes" },
        { text: "An hour later it is within three cents" },
        { text: "Battery and mains sound the same" },
      ],
    });
    const trim = this.piece("Trim the oscillator", [tune]);
    const warm = this.piece("Warm up in the box", [tune]);
    const log = this.piece("Log the drift", [tune]);
    const checks = [
      this.send(trim, "Builder", -50, {
        changed: "The trimmer sits on the board, so the case can stay shut.",
        test: "Turn it on cold and count to 120.",
        expected: "The tuner stops moving before you are done.",
        criteria: [this.report(tune, 1, "yes", "Settled after 80 seconds, three times.")],
      }),
      this.send(warm, "Third", -40, {
        changed: "The heater holds 40 degrees.",
        test: "Leave it on for an hour and play an A.",
        criteria: [
          this.report(tune, 2, "yes", "Two cents after an hour."),
          this.report(tune, 3, "untested"),
        ],
      }),
      this.send(log, "Builder", -30, { changed: "The drift goes to a file on the card." }),
    ];
    return { tune, trim, warm, log, checks };
  }
  /** Two requirements without criteria that share a piece of work, sent, and an issue that is still open. */
  shared() {
    const [tune, quiet] = [this.need("Stay in tune"), this.need("Quiet when idle")];
    const trim = this.piece("Trim it", [tune, quiet]);
    const extra = this.issue("Calibrate it");
    this.send(trim, "Builder", -30, { changed: "The trimmer sits on the board." });
    return { tune, quiet, trim, extra };
  }
  /** One requirement with one piece of work, sent by Builder, and one done before it. */
  one() {
    const day = this.need("Last a day on one charge", {
      statement: "A full day of play from one charge.",
      criteria: [{ text: "Eight hours of play" }, { text: "A week switched off" }],
    });
    const cell = this.piece("Fit a bigger cell", [day], { stage: "Done" });
    const sleep = this.piece("Sleep when idle", [day]);
    const check = this.send(sleep, "Builder", -20, {
      changed: "It sleeps after five minutes without a key.",
      test: "Leave it alone for five minutes, then press a key.",
      expected: "The light goes out, and comes back at the key.",
      evidence: "Ran it for nine hours.",
      criteria: [
        this.report(day, 1, "yes", "Nine hours, with the light on."),
        this.report(day, 2, "no", "Three days at most, so far."),
      ],
    });
    return { day, cell, sleep, check };
  }
}
