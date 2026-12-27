import type { Level } from "../../packages/contracts/server";
import { Computers } from "./computers";
import { Keys } from "./keys";
import type { Storage } from "./storage";
import { toolsOf } from "./tools";

/*
 * Who may come in (B102, ADR 0094): the keys of agents and the computers that are joined, in a store
 * apart from the projects, so that no copy of a project has access to anything in it.
 */
export class AccessStore {
  readonly computers: Computers;
  readonly keys: Keys;
  /** `setup` is the code in the settings of the host, which lets one computer in. */
  constructor(at: Storage, setup?: string) {
    const { read } = at.used;
    this.computers = new Computers(at, setup);
    this.keys = new Keys(at, (computer) => this.computers.isIn(computer), read);
  }
  /**
   * The tools of a key with that level, as the text that lists them. It is worked out here once,
   * since the way in may have only a few milliseconds for a request.
   */
  tools(level: Level, several: boolean): string {
    return toolsOf(level, several);
  }
}
