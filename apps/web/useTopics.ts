import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { AccessState } from "../../packages/contracts/clients";
import type { DiscussionResult } from "../../packages/contracts/discussions";
import { fold } from "../../packages/core/discussions";
import { guestsOf, type Talk, takeIn, topicRows, type Waiting } from "../../packages/core/topics";
import { type Discussed, demo, discuss, discussed } from "./catalog";
import { besideMs, CatchUp } from "./keepUp";
import { useSame } from "./useCrew";

/** Reading that takes longer than this is said. */
const slowMs = 500;
type Read = Extract<DiscussionResult, { ok: true }>;
/** What agents changed and what was said, and in which projects that was last. */
type Changes = Pick<AccessState, "changes" | "changedIn" | "talks">;
/** The count of the last thing that was said anywhere. */
const newest = (said: Changes["talks"]) => Math.max(0, ...Object.values(said ?? {}));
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

export type Grant = {
  name: string;
  scope?: { projectId: string } | undefined;
  heard?: readonly string[] | undefined;
};
/** The access an agent has to a project now. */
export const accessOf = (grants: readonly Grant[], name: string, project: string) =>
  grants.filter((g) => fold(g.name) === fold(name) && (!g.scope || g.scope.projectId === project));

/**
 * The topics of every project (B135, W21), read one project at a time. When something is said, only
 * that project is read again, and the one whose topic is open. They keep up at once on every page,
 * since the menu counts what is new and an issue names what is about it (B141), with a few reads a
 * second at most. A write of this window's brings its project along, so that needs no other read.
 */
export function useTopics(
  projects: Project[] | undefined,
  waiting: readonly Waiting[],
  {
    state: { changes, changedIn, talks: said, grants },
    look,
  }: { state: Changes & { grants: readonly Grant[] }; look: () => Promise<Changes | undefined> },
  open: boolean,
) {
  const [talks, setTalks] = useState<ReadonlyMap<string, Talk>>();
  /** The projects that couldn't be read the last time. */
  const [missed, setMissed] = useState<readonly string[]>([]);
  const [reading, setReading] = useState(false);
  const [at, setAt] = useState(0);
  const [notes, setNotes] = useState<readonly TopicNote[]>([]);
  const latest = useRef({ projects, changes, changedIn, said, talks });
  latest.current = { projects, changes, changedIn, said, talks };
  /** The project of the topic that is open. */
  const first = useRef<string>(undefined);
  const state = useRef({ look: false, live: true, asked: 0 });
  /** What each project shows was asked for as this one, so a slow read puts back nothing older. */
  const shown = useRef(new Map<string, number>());
  /** How often something had changed when each project was read last. */
  const readAt = useRef(new Map<string, { changes: number; said: number }>());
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
    const { projects = [], changes, changedIn, said, talks } = latest.current;
    // Without a count of what was said, any write of an agent's can be one.
    const all = said ?? changedIn;
    const last = (id: string) => Math.max(all?.[id] ?? 0, all?.[""] ?? 0);
    const old = ({ id }: Project) => {
      const had = readAt.current.get(id);
      if (had === undefined) return true;
      // Who read a message counts as no change, and shows only in the one that is open.
      if ((!all || id === first.current) && changes > had.changes) return true;
      const read = said ? had.said : had.changes;
      const talk = talks?.get(id);
      return [id, ...(talk ? guestsOf(talk) : [])].some((one) => last(one) > read);
    };
    const ids = projects.filter(old).map((p) => p.id);
    return ids.sort((a, b) => Number(b === first.current) - Number(a === first.current));
  }, []);
  const read = useCallback(async () => {
    const s = state.current;
    const began = Date.now();
    if (s.look) {
      s.look = false;
      const now = await look();
      if (now) {
        const { changes, changedIn, talks: said } = now;
        Object.assign(latest.current, { changes, changedIn, said });
      }
    }
    const next = new Map<string, { read: Read; asked: number }>();
    const missed: string[] = [];
    for (const id of due()) {
      if (!s.live) break;
      const { changes, said } = latest.current;
      const asked = ++s.asked;
      const read = await discuss({ type: "read", projectId: id });
      if (!read.ok) {
        missed.push(id);
        continue;
      }
      readAt.current.set(id, { changes, said: newest(said) });
      // The one that is open shows at once, the others together, so that the list changes once.
      const alone = id === first.current && shown.current.size;
      if (!alone) next.set(id, { read, asked });
      else if (s.live) take(new Map([[id, { read, asked }]]));
    }
    return () => {
      // What could not be read keeps what was shown.
      take(next);
      setMissed((had) => (had.join() === missed.join() ? had : missed));
      setAt(began);
    };
  }, [take, due, look]);
  const catchUp = useRef<CatchUp>(undefined);
  const refresh = useCallback(async () => catchUp.current?.again(), []);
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
  const ready = available && !!ids;
  useEffect(() => {
    if (!ready) return;
    const one = new CatchUp({
      read: async () => {
        const slow = setTimeout(() => setReading(true), slowMs);
        return read().finally(() => {
          clearTimeout(slow);
          setReading(false);
        });
      },
      tell: () => {},
      rest: besideMs,
    });
    catchUp.current = one;
    return () => {
      one.stop();
      catchUp.current = undefined;
    };
  }, [ready, read]);
  // What the page shows as it opens is what Hub has now, and not a moment ago.
  useEffect(() => {
    if (!open) return;
    state.current.look = true;
    catchUp.current?.look();
  }, [open]);
  const last = said && newest(said);
  useEffect(() => catchUp.current?.look(), [ready, ids, changes, last]);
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
  const failed = missed.length > 0;
  const names = useSame((projects ?? []).map(({ id, title }) => ({ id, title })));
  const access = useSame(grants.map(({ name, scope }) => ({ name, scope })));
  return {
    rows,
    talks,
    /** What a project is called. */
    title: useCallback(
      (id: string) => names.find((p) => p.id === id)?.title ?? "another project",
      [names],
    ),
    /** Whether an agent has access to a project now. */
    reaches: useCallback(
      (name: string, project: string) => accessOf(access, name, project).length > 0,
      [access],
    ),
    failed,
    /** In which projects that was, so that what waits there may be missing. */
    missed,
    /** When all of them were as they were in Hub. */
    at,
    loading: available && !!projects?.length && !talks,
    /** Whether they were read since then, or no read is to come. */
    readSince: (time: number) => at >= time || failed || !ready,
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
/** Goes to a topic where it is: on its issue, or in Messages. At one message of it when that is named. */
export type OpenTopic = (project: string, topic: string, message?: string) => void;
