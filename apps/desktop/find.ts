import { type FindReply, findRequest } from "../../packages/contracts/find";
import { findable } from "../../packages/core/grantReads";
import { ownerSearch, type Readable } from "../../packages/core/ownerSearch";
import type { openCatalog } from "../../packages/sqlite";

type Store = Awaited<ReturnType<typeof openCatalog>>;
/** What was read of a project is kept so long after the last search, since the owner types on. */
const keptMs = 60_000;
/** Everything else goes first after so many milliseconds of searching. */
const turnMs = 8;

/**
 * The owner's search in all that is written (B230, PH-107). It runs beside Hub's window, so it gives
 * way every few milliseconds, and a newer search stops the one before. Nothing of it is saved.
 */
export function findDesk(
  store: Pick<Store, "get" | "all" | "discussions" | "shared" | "talked" | "notes" | "isRemoved">,
  o: { now?: () => number; keeps?: number } = {},
) {
  const now = o.now ?? (() => performance.now());
  const kept = new Map<string, Readable & { mark: string }>();
  let turn = 0;
  let timer: NodeJS.Timeout | undefined;
  function read(id: string): Readable | undefined {
    const project = store.isRemoved(id) ? undefined : store.get(id);
    if (!project) return undefined;
    const mark = `${project.revision} ${store.talked([id])}`;
    const had = kept.get(id);
    if (had?.mark === mark && had.project === project) return had;
    const { things } = findable(
      store,
      project,
      { write: true, full: true, name: null },
      // Only an agent's result says either.
      { place: () => ({ title: "", key: undefined }) as never, standing: () => undefined },
    );
    const all = { project, things, mark };
    kept.set(id, all);
    return all;
  }
  return {
    async request(input: unknown): Promise<FindReply> {
      const parsed = findRequest.safeParse(input);
      if (!parsed.success) throw Error("Invalid request");
      const { words, projects, agentWork } = parsed.data;
      const mine = ++turn;
      clearTimeout(timer);
      let since = now();
      try {
        return await ownerSearch(
          read,
          { words, agentWork, projects: projects ?? store.all().map(({ id }) => id) },
          async () => {
            if (now() - since >= turnMs) {
              await new Promise((resolve) => setImmediate(resolve));
              since = now();
            }
            return mine !== turn;
          },
        );
      } finally {
        if (mine === turn) {
          timer = setTimeout(() => kept.clear(), o.keeps ?? keptMs);
          timer.unref();
        }
      }
    },
  };
}
