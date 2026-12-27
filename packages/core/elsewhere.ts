import type { Level } from "../contracts/server";
import type { Reach } from "./clients";
import { fold } from "./discussions";
import type { There } from "./trail";
import { thereMs } from "./waits";

/*
 * Agents that aren't on this computer (B105, B106): those with a key for the cloud, and those with
 * access on another of the owner's computers. The server knows them all, and gives them to the
 * agents it answers and to each computer. Hub goes by them only for words and for whom work waits.
 */
export type Colleague = {
  /** The key's ID, or what stands for an access on a computer. */
  key: string;
  name: string;
  level: Level;
  projects: readonly string[];
  made: number;
  /** When it was last heard from, in milliseconds, to within a minute. */
  last?: number | undefined;
  /** On a computer each session is an agent of its own, and these were heard from lately. */
  sessions?: readonly string[] | undefined;
};
/** Who is there in a project. One that coordinates is, for as long as it said something lately. */
export const thereOf = (crew: readonly Colleague[], project: string, now: number): There =>
  crew
    .filter(({ projects }) => projects.includes(project))
    .map(({ key, name, level, made, last, sessions }) => {
      const writes = level === "work" ? { writes: project } : {};
      if (sessions) {
        if (level !== "coordinate") return { name, limited: true, ...writes };
        const isThere = last !== undefined && now - last < thereMs;
        return isThere ? { name, sessions } : { name, since: last ?? made };
      }
      if (level === "coordinate")
        // Whatever is done with one key is one agent's, so its sessions don't count apart.
        return last !== undefined && now - last < thereMs
          ? { name, sessions: [], key }
          : { name, since: last ?? made, key };
      return { name, limited: true, key, ...writes };
    });
/** Whether somebody with that name could read something there. */
export const reachOf =
  (crew: readonly Colleague[]): Reach =>
  (name, project, discussions) =>
    crew.some(
      (one) =>
        (one.name === name || (discussions && fold(one.name) === fold(name))) &&
        one.projects.includes(project) &&
        (discussions || one.level !== "read"),
    );
