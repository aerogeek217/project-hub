import type { z } from "zod";
import type { agentCall } from "../../packages/contracts/server";
import type { AccessStore } from "./access";
import { computerWords } from "./computers";
import type { Good, Turned } from "./keys";
import { prices } from "./limits";
import type { Paid } from "./meter";
import type { Agent, ProjectStore } from "./project";

/*
 * The way into one project (B106, ADR 0098). Whoever asks was let in by the store for access before
 * they got here. A project can be busy for a second or more, though, and somebody the owner shut out
 * meanwhile changes nothing any more. So it's asked again here, right before a change is made.
 */
type Maybe<T> = T | Promise<T>;
export type Asks = {
  isIn(computer: string): Maybe<boolean>;
  spend(...said: Parameters<AccessStore["keys"]["spend"]>): Maybe<Good | Turned>;
};
const removed = { ok: false, reason: "removed", why: computerWords.removed } as const;

export function doorOf(store: ProjectStore, access: Asks) {
  /** A change of a computer, for as long as that one is joined. */
  const ifIn = async <T>(computer: string, run: () => T) =>
    (await access.isIn(computer)) ? run() : removed;
  return {
    stands: () => store.stands(),
    listed: () => store.listed(),
    keyed: (prefix: string) => store.keyed(prefix),
    page: (...said: Parameters<ProjectStore["page"]>) => store.page(...said),
    /** `seen` is when the store for access last said that the key is good, and for this project. */
    asks: (agent: Agent, said: z.infer<typeof agentCall>, paid: Paid | undefined, seen: number) =>
      store.asks(agent, said, paid, {
        seen,
        again: () => access.spend(agent.key, prices.again, Date.now(), [store.id]),
      }),
    add: (input: unknown, key: string) => ifIn(key, () => store.add(input, key)),
    copy: (...said: Parameters<ProjectStore["copy"]>) =>
      ifIn(said[4]?.key ?? "", () => store.copy(...said)),
    finish: (input: unknown, key: string, address: string) =>
      ifIn(key, () => store.finish(input, key, address)),
    moves: (input: unknown, by: Parameters<ProjectStore["moves"]>[1]) =>
      ifIn(by.key, () => store.moves(input, by)),
    stops: (key: string) => ifIn(key, () => store.stops()),
    leaves: (key: string) => ifIn(key, () => store.leaves(key)),
  };
}
export type ProjectDoor = ReturnType<typeof doorOf>;
