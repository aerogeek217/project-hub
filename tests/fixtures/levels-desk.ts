import { defaults } from "../../packages/contracts/preferences";
import { configure } from "../../packages/core/preferences";
import { RequirementDesk } from "./requirements-desk";

/** The same desk with a second project, and with definitions it keeps as the desktop does (B63). */
export class LevelsDesk extends RequirementDesk {
  prefs = defaults();
  /** How many of the next writes to the definitions never get there. */
  refuses = 0;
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
    return this.prefs;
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
