import type { Project } from "../../packages/contracts";
import { dispatch } from "../../packages/core/clients";
import { discussionDesk, waitingForOwner } from "../../packages/core/discussionDesk";
import { openCatalog } from "../../packages/sqlite";

/**
 * A synthetic catalog in memory with the real rules, for a page whose desktop
 * bridge calls into the test (PH-15). Agents write through their own tools.
 */
export async function hub() {
  const store = await openCatalog(":memory:");
  const add = (title: string, key: string) =>
    store.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title, key },
    }).id;
  const id = add("Radio", "RA");
  /** Projects a discussion can be shared with, which most tests do without (PH-14). */
  const others: string[] = [];
  let changes = 0;
  const run = discussionDesk(store);
  return {
    id,
    close: () => store.close(),
    add(title: string, key: string) {
      const other = add(title, key);
      others.push(other);
      return other;
    },
    list: () => ({
      version: 2,
      projects: [id, ...others].map((one) => store.get(one) as Project),
    }),
    discuss: (input: unknown) => run(input),
    waiting: () => waitingForOwner(store, store.discussedProjects()),
    grants: ["Systems"],
    changes: () => changes,
    /** One call by an agent's session. */
    agent(name: string, operation: string, payload: object, projectId = id) {
      const reply = dispatch(
        store,
        { client: `g-${name}/s1`, projectId, write: true, name },
        { schemaVersion: 1, requestId: crypto.randomUUID(), operation, payload },
      ) as { ok: boolean; discussion: string; message: { id: string } };
      if (!reply.ok) throw Error(JSON.stringify(reply));
      changes++;
      return reply;
    },
  };
}
