import { defaults } from "../../packages/contracts/preferences";
import type { WorkInput } from "../../packages/contracts/work";
import { fieldsOf } from "../../packages/core/control";
import { planAsk } from "../../packages/core/plans";
import { configure } from "../../packages/core/preferences";
import { workspace } from "../../packages/core/work";
import { RequirementDesk } from "./requirements-desk";
import { WholeCheckDesk } from "./whole-check-desk";
import { ownZone } from "./zones";

/** The same desk with a second project, and with definitions it keeps as the desktop does (B63). */
export class LevelsDesk extends WholeCheckDesk {
  prefs = defaults();
  /** How many of the next writes to the definitions never get there. */
  refuses = 0;
  /** How many of the next answers about the definitions get lost, each to a write that was saved. */
  forgets = 0;
  /** Whether an agent with full access is connected, which the page asks the desktop too. */
  connected = false;
  /** Whether the page gets no answer about that, as before Hub knows it. */
  silent = false;
  /** A project that has its own setting from the start. */
  readonly other = new RequirementDesk(new Date(2026, 11, 22, 12));

  constructor(at: Date) {
    super(at);
    this.other.p = { ...this.other.p, id: "radio", title: "Radio", key: "RA" };
    this.other.act({ type: "level", level: "hands-on" }, -200);
  }
  projects() {
    return [this.p, this.other.p];
  }
  /** Reads the definitions, or saves them by the rules every write to them follows. */
  settings(input?: unknown) {
    if (input === undefined) return this.prefs;
    if (this.refuses > 0) {
      this.refuses--;
      throw Error("Nothing answers");
    }
    this.prefs = configure(this.prefs, input, this.projects(), () => {}, undefined);
    if (this.forgets > 0) {
      this.forgets--;
      throw Error("The answer is lost");
    }
    return this.prefs;
  }
  /** The owner leaves the project to agents. */
  delegate(minutes = -290) {
    this.act({ type: "level", level: "delegated" }, minutes);
  }
  /** The owner starts a work session of so many minutes, and gives agents some work in it. */
  session(
    minutes: number,
    length: number,
    work: [id: string, agent: string][],
    timeZone = ownZone,
  ) {
    const objectives = ["Ship it"];
    const start = {
      type: "start" as const,
      objectives,
      coordinator: null,
      timeZone,
      length: { type: "minutes" as const, minutes: length },
    };
    const session = this.act({ type: "session", action: start }, minutes);
    const says = { objective: "Try it", verification: "It plays for an hour" };
    const terms = { session, ...says, minutes: length, checkpoint: length };
    for (const [id, name] of work) {
      const to = { kind: "Agent" as const, name };
      this.act({ type: "assign", id, to, was: null, terms }, minutes);
    }
  }
  /** An agent that could check others' work connects, or its access ends. */
  connect(connected = true) {
    this.connected = connected;
    this.judged = { ...this.judged, coordinator: connected };
  }
  /** Who is connected: Builder for this project alone, and a coordinator for everything. */
  grants(): { id: string; name: string; started: number; scope?: object; heard?: string[] }[] {
    if (this.silent) throw Error("Nothing answers");
    const expires = Date.now() + 100 * 365 * 86_400_000;
    const scope = { projectId: this.p.id, write: true, expires };
    const builder = { id: "builder", name: "Builder", started: 0, scope };
    const lead = { id: "coordinator", name: "Coordinator", started: 0, heard: [] };
    return this.connected ? [builder, lead] : [builder];
  }
  /**
   * Work that Builder sent and Coordinator closed, which Hub picked for the owner to look at
   * unless `pick` is false: the work and its spot check. The project has to be Delegated.
   */
  closed(
    title: string,
    minutes: number,
    verify: object = {},
    cites: string[] = [],
    pick = true,
    images: object[] = [],
  ) {
    const id = cites.length ? this.piece(title, cites) : this.issue(title);
    this.send(id, "Builder", minutes - 5, verify, images.length ? { images } : {});
    this.judged = { ...this.judged, pick };
    const note = "Played it for an hour, and it holds.";
    const spot = this.act({ type: "close", id, note }, minutes, "Coordinator");
    this.judged = { ...this.judged, pick: false };
    return { id, spot };
  }
  /** The owner checks everything, and approves plans before agents start. */
  handsOn(minutes = -290) {
    this.act({ type: "level", level: "hands-on" }, minutes);
  }
  /** Builder sends a plan for some work. The project has to be Hands-on. */
  plan(id: string, question: string, why: string, minutes = -20, images: object[] = []) {
    const decide = planAsk(question, why);
    const more = images.length ? { images } : {};
    return this.act(
      { type: "ask", id, kind: "decide", decide, ...more } as WorkInput,
      minutes,
      "Builder",
    );
  }
  /** An agent gives some work another title. */
  reword(id: string, title: string, minutes = 1, agent = "Coordinator") {
    const found = workspace(this.p).items.get(id);
    if (!found) throw Error("No such work");
    this.act({ type: "edit", id, fields: { ...fieldsOf(found), title } }, minutes, agent);
  }
  /** Sound with three pieces that wait for the owner and one an agent closed, and Power with none. */
  levels() {
    const [sound, power] = ["Sound", "Power"].map((title) => this.issue(title, { kind: "Epic" }));
    if (!sound || !power) throw Error("No areas");
    const [filter = "", ...rest] = ["Tune the filter", "Smooth the knob", "Move the mixer"].map(
      (title) => this.issue(title, { parent: sound }),
    );
    for (const id of [filter, ...rest]) this.deliver(id, -60);
    const jack = this.issue("Label the jack", { parent: sound });
    this.deliver(jack, -90);
    this.act({ type: "close", id: jack, note: "Read the label" }, -80, "Coordinator");
    this.issue("Fit a bigger cell", { parent: power });
    return { sound, power, filter };
  }
}
