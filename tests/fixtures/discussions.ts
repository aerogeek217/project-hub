import type { Told } from "../../packages/contracts/crew";
import type { DiscussionsWaiting, WaitingFound } from "../../packages/contracts/discussions";
import type { WorkInput } from "../../packages/contracts/work";
import { Conflict } from "../../packages/core";
import { dispatch } from "../../packages/core/clients";
import { discussionDesk, waitingForOwner } from "../../packages/core/discussionDesk";
import { listSince } from "../../packages/core/since";
import { WorkError, workspace } from "../../packages/core/work";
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
  /** What `changes` was at an agent's last write in each project, as the desktop counts it. */
  const held: Partial<Record<string, Promise<void>>> = {};
  const changedIn: Record<string, number> = {};
  const gone = new Set<string>();
  const run = discussionDesk(store);
  /** One call by an agent's session. */
  function agent(name: string, operation: string, payload: object, projectId = id) {
    const reply = dispatch(
      store,
      { client: `g-${name}/s1`, projectId, write: true, name },
      { schemaVersion: 1, requestId: crypto.randomUUID(), operation, payload },
    ) as { ok: boolean; discussion: string; message: { id: string } };
    if (!reply.ok) throw Error(JSON.stringify(reply));
    changedIn[projectId] = ++changes;
    return reply;
  }
  return {
    id,
    store,
    close: () => store.close(),
    /** Calls back once for each write that was saved, whoever made it, as the desktop does. */
    onSaved: store.onSaved,
    /** How often anything was saved. */
    saved: store.saved,
    add(title: string, key: string) {
      const other = add(title, key);
      others.push(other);
      return other;
    },
    /** The catalog, or what a window that says what it has still needs, as the desktop answers. */
    list(had: unknown = {}) {
      const { projects, order = [], ...rest } = listSince(store, had);
      const there = (one: string) => !gone.has(one);
      return { ...rest, projects: projects.filter((p) => there(p.id)), order: order.filter(there) };
    },
    /** Projects that aren't in the catalog any more. */
    gone,
    discuss: (input: unknown) => run(input),
    /**
     * The owner's own write, or one by an agent with full access, refused as the desktop refuses it.
     */
    work(input: unknown, name?: string) {
      try {
        const client = name ? `g-${name}/s1` : "desktop-owner";
        return { ok: true, project: store.work(input, client, name) };
      } catch (error) {
        const reason = error instanceof WorkError ? error.reason : "conflict";
        if (!(error instanceof WorkError || error instanceof Conflict)) throw error;
        return { ok: false, reason };
      }
    },
    /** Work the owner has, by its title. */
    issue(title: string, projectId = id, more: object = {}) {
      const action = {
        type: "create",
        fields: { kind: "Issue", title, stage: "To do", ...more },
      } as WorkInput;
      const expectedRevision = store.get(projectId)?.revision;
      const requestId = crypto.randomUUID();
      store.work({ projectId, requestId, expectedRevision, action }, "desktop-owner");
      return requestId;
    },
    /** An issue as the store has it now. */
    item: (item: string, projectId = id) => {
      const p = store.get(projectId);
      return p && workspace(p).items.get(item);
    },
    waiting: ((sure?: string) => waitingForOwner(store, store.discussedProjects(), sure)) as {
      (): DiscussionsWaiting;
      (sure: string | undefined): WaitingFound;
    },
    /** Who has access, and to which project if not to all. Hub hasn't heard from a silent one lately. */
    grants: [{ name: "Systems" }] as { name: string; projectId?: string; silent?: true }[],
    /** What agents said of themselves (B130). */
    told: [] as Told[],
    /** While true, nothing of the discussions can be read or written. */
    down: false,
    /** The next write is kept, and then the window doesn't hear of it. */
    lose: false,
    /** What each kind of request waits for, by `hold`. */
    held,
    /** Keeps every request of this kind waiting until what it returns is called. */
    hold: (type: string) => {
      let go = () => {};
      held[type] = new Promise<void>((done) => {
        go = done;
      });
      return () => {
        delete held[type];
        go();
      };
    },
    /** The projects whose discussions the window has read, in order. */
    reads: [] as string[],
    changes: () => ({ changes, changedIn: { ...changedIn }, talks: store.talks() }),
    agent,
    /** An idea an agent brings. Nobody has sorted it while no agent with full access is there. */
    idea: (title: string, projectId = id) =>
      agent("App", "idea", { title, expectedRevision: store.get(projectId)?.revision }, projectId),
    /** A problem an agent reports. It waits for the owner while no agent with full access is there. */
    report(title: string, projectId = id) {
      const says = { title, scope: "Heard on the bench", acceptance: "Gone", dependencies: [] };
      const expectedRevision = store.get(projectId)?.revision;
      return agent("App", "issue", { ...says, expectedRevision }, projectId);
    },
  };
}
