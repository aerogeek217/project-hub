import type { WorkResult } from "../../packages/contracts";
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
