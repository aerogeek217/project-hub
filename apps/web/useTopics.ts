import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { AccessState } from "../../packages/contracts/clients";
import type { DiscussionResult } from "../../packages/contracts/discussions";
import { guestsOf, type Talk, takeIn, topicRows, type Waiting } from "../../packages/core/topics";
import { type Discussed, demo, discuss, discussed } from "./catalog";

/** While another page is open, only the note in the menu needs them, which can wait a little. */
const restMs = 15_000;
/** Reading that takes longer than this is said. */
const slowMs = 500;
type Read = Extract<DiscussionResult, { ok: true }>;
/** What agents changed: how often, and in which projects. */
type Changes = Pick<AccessState, "changes" | "changedIn">;
/** Something about a topic that the owner has gone on from. */
export type TopicNote = {
  /** The topic, or the form for a new one. */
  id: string;
  subject: string;
  project: string;
  /**
   * What it was that they did: sent a form, or pressed a button, which has no form to say why it
   * was refused. That a topic of theirs was started is good news.
   */
  what: "started" | "start" | "reply" | "change" | "press";
  /** Why it wasn't saved. */
  why?: string;
  /** Hub can't tell whether it was. */
  unsure?: boolean;
  /** The bar has said it already, on another page. */
  told?: boolean;
};

/**
 * The topics of every project (B135, W21), read one project at a time. When an agent changes
 * something, only that project is read again, and the one whose topic is open. `open` says that
 * Messages shows, which then keeps up at once. A write of this window's brings its project along, so
 * that needs no other read.
 */
export function useTopics(
  projects: Project[] | undefined,
  waiting: readonly Waiting[],
  {
    state: { changes, changedIn },
    look,
  }: { state: Changes; look: () => Promise<Changes | undefined> },
  open: boolean,
) {
  const [talks, setTalks] = useState<ReadonlyMap<string, Talk>>();
  const [failed, setFailed] = useState(false);
  const [reading, setReading] = useState(false);
  const [at, setAt] = useState(0);
  const [notes, setNotes] = useState<readonly TopicNote[]>([]);
  const latest = useRef({ projects, changes, changedIn, talks });
  latest.current = { projects, changes, changedIn, talks };
  /** The project of the topic that is open. */
  const first = useRef<string>(undefined);
  const state = useRef({ busy: false, again: false, look: false, at: 0, live: true, asked: 0 });
  /** What each project shows was asked for as this one, so a slow read puts back nothing older. */
  const shown = useRef(new Map<string, number>());
  /** How often agents had changed something when each project was read last. */
  const readAt = useRef(new Map<string, number>());
  const take = useCallback((results: ReadonlyMap<string, { read: Read; asked: number }>) => {
    const fresh = [...results].filter(([id, { asked }]) => asked > (shown.current.get(id) ?? 0));
    for (const [id, { asked }] of fresh) shown.current.set(id, asked);
    setTalks((had) => {
      const next = new Map(had);
      for (const [id, { read }] of fresh) next.set(id, takeIn(had?.get(id), read));
      return next;
    });
  }, []);
  /** The projects something has changed in since they were read, the one that is open first. */
  const due = useCallback(() => {
    const { projects = [], changes, changedIn, talks } = latest.current;
    const last = (id: string) => Math.max(changedIn?.[id] ?? 0, changedIn?.[""] ?? 0);
    const old = ({ id }: Project) => {
      const had = readAt.current.get(id);
      if (had === undefined) return true;
      // Who read a message counts as no change, and shows only in the one that is open.
      if (!changedIn || id === first.current) return changes > had;
      const talk = talks?.get(id);
      return [id, ...(talk ? guestsOf(talk) : [])].some((one) => last(one) > had);
    };
    const ids = projects.filter(old).map((p) => p.id);
    return ids.sort((a, b) => Number(b === first.current) - Number(a === first.current));
  }, []);
  const refresh = useCallback(async () => {
    const s = state.current;
    if (s.busy) {
      s.again = true;
      return;
    }
    s.busy = true;
    const slow = setTimeout(() => setReading(true), slowMs);
    do {
      s.again = false;
      if (s.look) {
        s.look = false;
        const now = await look();
        if (now) Object.assign(latest.current, { changes: now.changes, changedIn: now.changedIn });
      }
      const next = new Map<string, { read: Read; asked: number }>();
      let missed = false;
      for (const id of due()) {
        if (!s.live) break;
        const { changes } = latest.current;
        const asked = ++s.asked;
        const read = await discuss({ type: "read", projectId: id });
        if (!read.ok) {
          missed = true;
          continue;
        }
        readAt.current.set(id, changes);
        // The one that is open shows at once, the others together, so that the list changes once.
        const alone = id === first.current && shown.current.size;
        if (!alone) next.set(id, { read, asked });
        else if (s.live) take(new Map([[id, { read, asked }]]));
      }
      if (!s.live) break;
      s.at = Date.now();
      // What could not be read keeps what was shown.
      take(next);
      setFailed(missed);
      if (!s.again) setAt(s.at);
    } while (s.again);
    clearTimeout(slow);
    setReading(false);
    s.busy = false;
  }, [take, due, look]);
  /** One project as it is now, for whoever has to see it before they go on. Undefined when it can't be read. */
  const readOne = useCallback(
    async (id: string) => {
      const asked = ++state.current.asked;
      const read = await discuss({ type: "read", projectId: id });
      if (read.ok && state.current.live) take(new Map([[id, { read, asked }]]));
      return read.ok ? read : undefined;
    },
    [take],
  );
  const available = demo || !!window.portfolio?.discuss;
  const ids = projects?.map((p) => p.id).join(" ");
  // What the page shows as it opens is what Hub has now, and not a few seconds ago.
  useEffect(() => {
    if (open) state.current.look = true;
  }, [open]);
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
    /** When all of them were as they are in Hub last. */
    at,
    loading: available && !!projects?.length && !talks,
    /** A read takes long enough to say so. */
    reading,
    refresh,
    readOne,
    /** The project of the topic that is open, which is read before the others from now on. */
    prefer: useCallback((id: string | undefined) => {
      first.current = id;
    }, []),
    notes,
    /** Says something about a topic, in the place of what was said of it before. */
    say: useCallback(
      (note: TopicNote) => setNotes((had) => [...had.filter((one) => one.id !== note.id), note]),
      [],
    ),
    hush: useCallback(
      (id: string) =>
        setNotes((had) =>
          had.some((one) => one.id === id) ? had.filter((one) => one.id !== id) : had,
        ),
      [],
    ),
  };
}
export type Topics = ReturnType<typeof useTopics>;
