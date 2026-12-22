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
  const { id } = store.save({
    version: 2,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    fields: { title: "Radio", key: "RA" },
  });
  let changes = 0;
  const run = discussionDesk(store);
  return {
    id,
    close: () => store.close(),
    list: () => ({ version: 2, projects: [store.get(id) as Project] }),
    discuss: (input: unknown) => run(input),
    waiting: () => waitingForOwner(store, store.discussedProjects()),
    grants: ["Systems"],
    changes: () => changes,
    /** One call by an agent's session. */
    agent(name: string, operation: string, payload: object) {
      const reply = dispatch(
        store,
        { client: `g-${name}/s1`, projectId: id, write: true, name },
        { schemaVersion: 1, requestId: crypto.randomUUID(), operation, payload },
      ) as { ok: boolean; discussion: string; message: { id: string } };
      if (!reply.ok) throw Error(JSON.stringify(reply));
      changes++;
      return reply;
    },
  };
}
