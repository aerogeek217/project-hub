import type { Asking, News } from "../../packages/contracts/desk";
import type { Level } from "../../packages/contracts/server";
import { Computers } from "./computers";
import { Desk } from "./desk";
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
  readonly desk: Desk;
  /** `setup` is the code in the settings of the host, which lets one computer in. */
  constructor(at: Storage, setup?: string) {
    const { read } = at.used;
    this.computers = new Computers(at, setup);
    const isIn = (computer: string) => this.computers.isIn(computer);
    this.desk = new Desk(at, isIn);
    this.keys = new Keys(at, isIn, this.desk, read);
  }
  /** What is new for a computer that says this of itself. */
  news(said: Asking, by: string, address: string, now: number): News {
    return this.desk.news(said, by, address, this.keys.there(now), now);
  }
  /**
   * The tools of a key with that level, as the text that lists them. It is worked out here once,
   * since the way in may have only a few milliseconds for a request.
   */
  tools(level: Level, several: boolean): string {
    return toolsOf(level, several);
  }
}
