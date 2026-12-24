import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { ReviewSetting } from "../../packages/contracts/work";
import type { Standard } from "../../packages/core/levels";
import { nextMoment } from "../../packages/core/moments";
import type { Now } from "../../packages/core/whatNext";
import { openPackage } from "../../packages/core/workSession";
import { onReturn } from "./keepUp";
import { Config } from "./Settings";
import { Connected } from "./Waiting";

const tickMs = 15_000;
const woken = new Set<() => void>();
/** Moves every clock of the window on now, because something is over at this moment. */
export const wakeClock = () => {
  for (const run of [...woken]) run();
};

/** The clock for ages and quiet agents, moved on every 15 seconds and when something is over. */
export function useNow() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const look = () => setNow(Date.now());
    const timer = setInterval(look, tickMs);
    const off = onReturn(look);
    woken.add(look);
    return () => {
      clearInterval(timer);
      off();
      woken.delete(look);
    };
  }, []);
  return now;
}

/** The longest a browser can wait for, with room. */
const farMs = 24 * 60 * 60 * 1000;
/** Moves the clocks on the moment a work session or a claim is over, which no write says (B141). */
export function useMoments(projects: readonly Project[] | undefined, now: number) {
  const next = useMemo(() => nextMoment(projects ?? [], now), [projects, now]);
  useEffect(() => {
    if (next === undefined) return;
    // A little after it, so that it is over by any reading of the clock.
    const timer = setTimeout(wakeClock, Math.min(Math.max(next - Date.now(), 0) + 20, farMs));
    return () => clearTimeout(timer);
  }, [next]);
}

/**
 * How much the owner checks by default, and the time it is asked for. What a level goes by changes
 * with the time only when a work session with a package of its own starts or ends (B138), so this
 * is a new object only then, or once the owner chooses differently: a lot is worked out from it.
 */
export function useStandard(
  projects: readonly Project[],
  review: ReviewSetting | undefined,
  now: number,
): Standard {
  const open = projects.map((p) => openPackage(p, now)?.session ?? "").join();
  const kept = useRef({ open, standard: { review, now } });
  if (kept.current.open !== open || kept.current.standard.review !== review)
    kept.current = { open, standard: { review, now } };
  return kept.current.standard;
}
/** What it takes to say of some finished work who checks it, and what an answer does (B138, B139). */
export function useStands(project: Project): Now {
  const { review } = useContext(Config);
  const there = useContext(Connected);
  const standard = useStandard([project], review, useNow());
  return useMemo(() => ({ standard, there }), [standard, there]);
}
