import type { ReviewLevel } from "../../packages/contracts/work";
import { fieldsOf } from "../../packages/core/control";
import { workspace } from "../../packages/core/work";
import { LevelsDesk } from "./levels-desk";

/** The same desk with agents that have a name of their own, one of which the owner lets finish work (B138). */
export class CoordinatorDesk extends LevelsDesk {
  /** Who has full access, and whether Hub has heard from them in the last hours. */
  private agents: Record<string, boolean> = {};

  who(agents: Record<string, boolean>) {
    this.agents = agents;
    const heard = Object.keys(agents).filter((name) => agents[name]);
    const there = heard.map((name) => ({ name, sessions: [] }));
    this.judged = { ...this.judged, coordinator: Object.keys(agents).length > 0, there };
  }
  override grants() {
    if (this.silent) throw Error("Nothing answers");
    return Object.entries(this.agents).map(([name, heard]) => ({
      ...{ id: name.toLowerCase(), name, started: 0 },
      ...(heard ? { heard: [] } : {}),
    }));
  }
  /** An epic with nine open issues, one the owner checks themselves, and one more in no epic. */
  checkout() {
    const redesign = this.issue("Checkout redesign", { kind: "Epic" });
    const titles = ["Shorten the address form", "Show the total sooner", "Keep the cart on reload"];
    titles.push("Explain why a card failed", "Remember the last address", "Pay with one button");
    titles.push("Say when it arrives", "Offer a receipt by email");
    const ids = titles.map((title) => this.issue(title, { parent: redesign }));
    const mine = this.issue("Word the refund text", { parent: redesign });
    this.act({ type: "ownerCheck", id: mine, on: true }, -290);
    const search = this.issue("Search", { kind: "Epic" });
    this.issue("Find a product by its colour", { parent: search });
    const loose = this.issue("Tidy the footer");
    return { redesign, ids, mine, search, loose };
  }
  /** Somebody changes some fields of an item by hand: the owner, or an agent by name. */
  edit(id: string, more: object, minutes: number, agent?: string) {
    const item = workspace(this.p).items.get(id);
    if (!item) throw Error("Nothing goes by that");
    this.act({ type: "edit", id, fields: { ...fieldsOf(item), ...more } }, minutes, agent);
  }
  /** How far some work is. */
  stage(id: string) {
    return workspace(this.p).items.get(id)?.stage;
  }
  /** Planner checks what an agent sent some minutes before, and finishes it. */
  finish(id: string, agent: string, minutes: number) {
    const request = this.send(id, agent, minutes);
    const note = "Tried it on the shop; tests pass";
    this.act({ type: "close", id, request, note }, minutes + 5, "Planner");
  }
  /** The owner leaves some work to an agent for so many minutes: the ID of the session. */
  leave(items: string[], minutes: number, length: number, level: ReviewLevel = "delegated") {
    return this.act(
      {
        type: "session",
        action: {
          type: "start",
          objectives: ["Checkout redesign"],
          coordinator: { kind: "Agent", name: "Planner" },
          timeZone: "UTC",
          length: { type: "minutes", minutes: length },
          package: { level, items },
        },
      },
      minutes,
    );
  }
}
