import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { DiscussionResult } from "../../packages/contracts/discussions";
import { type Talk, takeIn, topicRows, type Waiting } from "../../packages/core/topics";
import { type Discussed, demo, discuss, discussed } from "./catalog";

/** While another page is open, only the note in the menu needs them, which can wait a little. */
const restMs = 15_000;
type Read = Extract<DiscussionResult, { ok: true }>;

/**
 * The topics of every project (B135, W21), read one project at a time, again when a project or an
 * agent moves on. `open` says that Messages shows, which then keeps up at once. A write of this
 * window's brings its project along, so that needs no other read.
 */
export function useTopics(
  projects: Project[] | undefined,
  waiting: readonly Waiting[],
  changes: number,
  open: boolean,
) {
  const [talks, setTalks] = useState<ReadonlyMap<string, Talk>>();
  const [failed, setFailed] = useState(false);
  const [at, setAt] = useState(0);
  const latest = useRef<Project[]>([]);
  latest.current = projects ?? [];
  /** The project that is read first, since the owner has a topic of it open. */
  const first = useRef<string>(undefined);
  const state = useRef({ busy: false, again: false, at: 0, live: true, asked: 0 });
  /** What each project shows was asked for as this one, so a slow read puts back nothing older. */
  const shown = useRef(new Map<string, number>());
  const take = useCallback((results: ReadonlyMap<string, { read: Read; asked: number }>) => {
    const fresh = [...results].filter(([id, { asked }]) => asked > (shown.current.get(id) ?? 0));
    for (const [id, { asked }] of fresh) shown.current.set(id, asked);
    setTalks((had) => {
      const next = new Map(had);
      for (const [id, { read }] of fresh) next.set(id, takeIn(had?.get(id), read));
      return next;
    });
  }, []);
  const refresh = useCallback(async () => {
    const s = state.current;
    if (s.busy) {
      s.again = true;
      return;
    }
    s.busy = true;
    do {
      s.again = false;
      const next = new Map<string, { read: Read; asked: number }>();
      let missed = false;
      const ids = latest.current.map(({ id }) => id);
      const start = shown.current.size ? first.current : undefined;
      if (start && ids.includes(start)) {
        const asked = ++s.asked;
        const read = await discuss({ type: "read", projectId: start });
        if (s.live && read.ok) take(new Map([[start, { read, asked }]]));
        else missed = !read.ok;
      }
      for (const id of ids) {
        if (!s.live) break;
        if (id === start) continue;
        const asked = ++s.asked;
        const read = await discuss({ type: "read", projectId: id });
        if (read.ok) next.set(id, { read, asked });
        else missed = true;
      }
      if (!s.live) break;
      s.at = Date.now();
      setAt(s.at);
      // What could not be read keeps what was shown.
      take(next);
      setFailed(missed);
    } while (s.again);
    s.busy = false;
  }, [take]);
  /** One project as it is now, for whoever has to see it before they go on. */
  const readOne = useCallback(
    async (id: string) => {
      const asked = ++state.current.asked;
      const read = await discuss({ type: "read", projectId: id });
      if (read.ok && state.current.live) take(new Map([[id, { read, asked }]]));
      return read.ok;
    },
    [take],
  );
  const available = demo || !!window.portfolio?.discuss;
  const ids = projects?.map((p) => `${p.id}:${p.revision}`).join(" ");
  useEffect(() => {
    if (!available || !ids) return;
    const wait = open ? 0 : Math.max(0, state.current.at + restMs - Date.now());
    const timer = setTimeout(refresh, wait);
    return () => clearTimeout(timer);
  }, [available, ids, changes, open, refresh]);
  useEffect(() => {
    if (!available) return;
    const s = state.current;
    s.live = true;
    const wrote = (event: Event) => {
      const { projectId, discussion, result } = (event as CustomEvent<Discussed>).detail;
      take(new Map([[projectId, { read: result, asked: ++s.asked }]]));
      const home = result.shared?.find(({ entries: [one] }) => one?.id === discussion)?.projectId;
      if (home) void readOne(home);
    };
    window.addEventListener(discussed, wrote);
    return () => {
      s.live = false;
      window.removeEventListener(discussed, wrote);
    };
  }, [available, readOne, take]);
  const rows = useMemo(
    () =>
      topicRows(
        (projects ?? []).flatMap((project) => {
          const talk = talks?.get(project.id);
          return talk ? [{ project, talk }] : [];
        }),
        waiting,
      ),
    [projects, talks, waiting],
  );
  return {
    rows,
    talks,
    failed,
    /** When all of them were read last. */
    at,
    loading: available && !!projects?.length && !talks,
    refresh,
    readOne,
    /** Reads this project before the others from now on. */
    prefer: useCallback((id: string | undefined) => {
      first.current = id;
    }, []),
  };
}
export type Topics = ReturnType<typeof useTopics>;
