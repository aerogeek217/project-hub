import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { AccessState } from "../../packages/contracts/clients";
import {
  type ContextResult,
  contextResult,
  type DroppedNote,
} from "../../packages/contracts/context";
import type { DiscussionsWaiting } from "../../packages/contracts/discussions";
import { harnessOn } from "../../packages/contracts/harness";
import {
  type InboxRequest,
  type InboxResult,
  inboxResult,
  type PendingRequest,
} from "../../packages/contracts/inbox";
import type { PlanningEntry } from "../../packages/contracts/planning";
import type { RulesState } from "../../packages/contracts/rules";
import type { ReviewSetting } from "../../packages/contracts/work";
import { type OwnerRow, ownerRows } from "../../packages/core/attention";
import { leftWaiting, type OwnersNow, ownersNow } from "../../packages/core/coordinatorPage";
import { isOver } from "../../packages/core/discussions";
import { type SessionHold, sessionRows } from "../../packages/core/harness";
import { putTo } from "../../packages/core/issueTalk";
import { moving, needsYou } from "../../packages/core/now";
import { type KeptHere, oldIdeas } from "../../packages/core/oldIdeas";
import { ideasOf } from "../../packages/core/picture";
import type { Topic } from "../../packages/core/topics";
import type { There } from "../../packages/core/trail";
import { triageRows, waitedLong } from "../../packages/core/triagePage";
import { localDay } from "../../packages/core/work";
import { discussed, loadDiscussionsWaiting } from "./catalog";
import type { HarnessView } from "./Harness";
import { besideMs, CatchUp, onReturn } from "./keepUp";
import { useStandard } from "./useNow";

const pollMs = 1000;
/** What was there, as long as it is no different, so that nothing is worked out again for it. */
const same = <T>(had: T, now: T) => (JSON.stringify(had) === JSON.stringify(now) ? had : now);

/**
 * Agent requests held by the desktop (ADR 0032), polled while a window is open. A request is saved
 * nowhere, so Hub says nothing when one comes. The demo has no agents, so it has no approvals.
 */
export function useInbox() {
  const [pending, setPending] = useState<PendingRequest[]>([]);
  const [drops, setDrops] = useState<DroppedNote[]>([]);
  const [error, setError] = useState(false);
  const available = !!window.portfolio?.inbox;
  const folder = !!window.portfolio?.context;
  /** Notes dropped in the context folder's handoffs folders (ADR 0037, B43). */
  async function note(
    request: { type: "status" } | { type: "accept" | "dismiss" | "back"; id: string },
  ): Promise<ContextResult | undefined> {
    try {
      const result = contextResult.parse(await window.portfolio?.context?.(request));
      setDrops((had) => same(had, result.state.drops));
      return result;
    } catch {
      return undefined;
    }
  }
  const noting = useRef(note);
  noting.current = note;
  useEffect(() => {
    if (!folder) return;
    void noting.current({ type: "status" });
    const ask = () => void noting.current({ type: "status" });
    const timer = setInterval(ask, pollMs * 4);
    const off = onReturn(ask);
    return () => {
      clearInterval(timer);
      off();
    };
  }, [folder]);
  async function send(request: InboxRequest): Promise<InboxResult | undefined> {
    try {
      const result = inboxResult.parse(await window.portfolio?.inbox?.(request));
      // Asked every second, it is mostly the same as before.
      setPending((had) => same(had, result.state.pending));
      setError(false);
      return result;
    } catch {
      setError(true);
      return undefined;
    }
  }
  const sending = useRef(send);
  sending.current = send;
  useEffect(() => {
    if (!available) return;
    void sending.current({ type: "list" });
    const ask = () => void sending.current({ type: "list" });
    const timer = setInterval(ask, pollMs);
    const off = onReturn(ask);
    return () => {
      clearInterval(timer);
      off();
    };
  }, [available]);
  return { pending, drops, error, send, note, available };
}

export function useOwnerRows(projects: Project[] | undefined) {
  const [day, setDay] = useState(() => localDay(new Date()));
  useEffect(() => {
    const timer = setInterval(() => setDay(localDay(new Date())), 60_000);
    return () => clearInterval(timer);
  }, []);
  // Recomputed when the day changes, so a revisit due today appears.
  return useMemo(() => ownerRows(projects ?? [], new Date()), [projects, day]);
}

const none: Project[] = [];
/**
 * What waits on the owner in discussions (PH-15). It is read again when something changed in one,
 * one read at a time and a few a second at most, however much agents write (B141).
 */
export function useDiscussionsWaiting(
  projects: Project[] | undefined,
  { changes, talks }: Pick<AccessState, "changes" | "talks">,
) {
  const [waiting, setWaiting] = useState<DiscussionsWaiting>([]);
  const catchUp = useRef<CatchUp>(undefined);
  useEffect(() => {
    const one = new CatchUp({
      read: async () => {
        const next = await loadDiscussionsWaiting();
        return () => setWaiting((had) => same(had, next));
      },
      // What could not be read keeps what was shown.
      tell: () => {},
      rest: besideMs,
    });
    catchUp.current = one;
    // What the owner has just answered is out of the list at once.
    const look = () => void one.again();
    window.addEventListener(discussed, look);
    return () => {
      window.removeEventListener(discussed, look);
      one.stop();
    };
  }, []);
  // It says the names of the projects too. Without `talks` any write can be one in a discussion.
  const moved = JSON.stringify([
    talks ?? [changes, projects?.map((p) => p.revision)],
    projects?.map((p) => [p.id, p.title]),
  ]);
  useEffect(() => {
    if (moved) catchUp.current?.look();
  }, [moved]);
  return [waiting, useCallback(() => void catchUp.current?.look(), [])] as const;
}
/**
 * Whom an open question on an issue is for can change with who has that issue, and nobody writes a
 * message then (B150). So what waits is read again when that is somebody else.
 */
export function useAskedOf(rows: readonly Topic[], look: () => void) {
  const now = JSON.stringify(
    rows.flatMap(({ id, on, d, waits }) =>
      on && (waits || (d.kind !== "update" && !isOver(d)))
        ? [[id, on.spot.item.id, putTo(d, on.spot), on.spot.away]]
        : [],
    ),
  );
  useEffect(() => {
    if (now !== "[]") look();
  }, [now, look]);
}
/**
 * What was an agent's to check and is the owner's by now (B138). The clock alone can make it so,
 * and it is the same list until something in it changes, since the needs are worked out from it.
 */
function useOwners(
  list: Project[],
  { standard, there, now }: Parameters<typeof ownersNow>[1],
): OwnersNow[] {
  const latest = useMemo(
    () => ownersNow(list, { standard, there, now }),
    [list, standard, there, now],
  );
  const kept = useRef(latest);
  const same = latest.every(({ id, project, waits }, i) => {
    const was = kept.current[i];
    if (was?.id !== id || was.project !== project) return false;
    return was.waits.kind === waits.kind && was.waits.name === waits.name;
  });
  if (!same || latest.length !== kept.current.length) kept.current = latest;
  return kept.current;
}
/**
 * What needs the owner and what is moving, computed once for the menu, the Inbox, Issues and every
 * project page, so they count the same (B58). Needs use the one rule: held requests and dropped
 * notes where the desktop has them, harness sessions where a source is on, then the catalog's
 * reviews, ideas, handoffs and revisits. They change only with those inputs. What is moving goes
 * with the clock.
 */
export function useNowData({
  projects,
  inbox,
  owner,
  now,
  harness,
  holds,
  discussions,
  standard,
  coordinator,
  there,
  entries,
  kept,
  rules,
}: {
  projects: Project[] | undefined;
  inbox: ReturnType<typeof useInbox>;
  owner: OwnerRow[];
  now: number;
  harness: HarnessView;
  /** Linked sessions by project, so a session that needs you marks its work. */
  holds: Map<string, SessionHold[]>;
  /** What waits on the owner in discussions (PH-15). */
  discussions: DiscussionsWaiting;
  /** How much the owner checks by default (B63). */
  standard: ReviewSetting | undefined;
  /** Whether an agent that could check finished work is connected, once that is known (B63). */
  coordinator: boolean | undefined;
  /** Who could sort what waits in triage, once that is known (B129). */
  there: There | undefined;
  /** The ideas that belong to no project, and which of them the owner has kept since. */
  entries: PlanningEntry[] | undefined;
  kept: KeptHere;
  /** The owner's rules for agents, and what agents suggest for them (B156). */
  rules: RulesState | undefined;
}) {
  const list = projects ?? none;
  const sessions = useMemo(
    () =>
      harnessOn(harness.state) ? sessionRows(harness.state, harness.links, harness.now) : undefined,
    [harness.state, harness.links, harness.now],
  );
  // All of it, also what a coordinator decides on, which is in none of the needs (B64).
  const goesBy = useStandard(list, standard, now);
  const triage = useMemo(
    () => triageRows(list, { standard: goesBy, there }),
    [list, goesBy, there],
  );
  const owners = useOwners(list, { standard, there, now });
  const needs = useMemo(
    () =>
      needsYou({
        projects: list,
        owner,
        triage,
        owners,
        // Dropped notes come from the context folder, which works without the approvals bridge.
        ...(inbox.available ? { pending: inbox.pending } : {}),
        drops: inbox.drops,
        ...(sessions ? { sessions } : {}),
        discussions,
        rules,
        standard: goesBy.review,
        there,
        now: goesBy.now,
      }),
    [
      ...[list, owner, triage, owners, inbox.available, inbox.pending, inbox.drops],
      ...[sessions, discussions, rules, goesBy, there],
    ],
  );
  // Apart from the needs, since it waits for a coordinator and nothing counts it (B63).
  const left = useMemo(
    () => leftWaiting(list, { standard, coordinator, now }),
    [list, standard, coordinator, now],
  );
  // The owner's ideas that nobody has touched for a month, for the Inbox (B153).
  const ideas = useMemo(
    () => ideasOf({ projects: list, entries, needs, triage }).ideas,
    [list, entries, needs, triage],
  );
  const old = useMemo(() => oldIdeas(ideas, { entries, kept, now }), [ideas, entries, kept, now]);
  const late = useMemo(() => waitedLong(triage, now), [triage, now]);
  const moves = useMemo(() => moving(list, now, holds), [list, now, holds]);
  return {
    needs,
    triage,
    owners,
    left,
    old,
    late,
    sessions,
    moves,
  };
}
