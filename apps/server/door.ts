import type { z } from "zod";
import type { agentCall } from "../../packages/contracts/server";
import type { AccessStore } from "./access";
import type { Turned } from "./keys";
import { prices } from "./limits";
import type { Paid } from "./meter";
import type { Agent, ProjectStore } from "./project";

/*
 * The way into one project (B106, ADR 0098). Whoever asks was let in by the store for access before
 * they got here. A project can be busy for a second or more, though, and a key that the owner revoked
 * meanwhile does nothing any more. So it's asked again here, once its turn comes.
 */
type Maybe<T> = T | Promise<T>;
export type Asks = {
  spend(...said: Parameters<AccessStore["keys"]["spend"]>): Maybe<{ ok: true } | Turned>;
};
export function doorOf(store: ProjectStore, access: Asks) {
  return {
    stands: () => store.stands(),
    keyed: (prefix: string) => store.keyed(prefix),
    page: (...said: Parameters<ProjectStore["page"]>) => store.page(...said),
    /** `seen` is when the store for access last said that the key is good. */
    asks: (agent: Agent, said: z.infer<typeof agentCall>, paid: Paid | undefined, seen: number) =>
      store.asks(agent, said, paid, {
        seen,
        again: () => access.spend(agent.key, prices.again, Date.now()),
      }),
    add: (input: unknown, key: string) => store.add(input, key),
    copy: (...said: Parameters<ProjectStore["copy"]>) => store.copy(...said),
    finish: (...said: Parameters<ProjectStore["finish"]>) => store.finish(...said),
    moves: (...said: Parameters<ProjectStore["moves"]>) => store.moves(...said),
    leaves: (key: string) => store.leaves(key),
  };
}
export type ProjectDoor = ReturnType<typeof doorOf>;
