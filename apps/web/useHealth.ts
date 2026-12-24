import { useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { type Availability, checks } from "../../packages/contracts/locations";
import { demo } from "./catalog";

/** How often the folders of one project on screen are checked again (ADR 0031). */
const healthEveryMs = 60_000;

/**
 * What the folders of the projects on screen are like, each project at most once a
 * minute, through the existing per-project check. The demo has no folders to
 * check, so it reports every location available.
 */
export function useHealth() {
  const [shown, setShown] = useState<Project[]>([]);
  const [health, setHealth] = useState<Record<string, Availability>>({});
  const checked = useRef(new Map<string, number>());
  const running = useRef(new Set<string>());
  const ids = shown
    .filter((p) => p.locations.length)
    .map((p) => p.id)
    .join(",");
  useEffect(() => {
    if (!ids) return;
    let live = true;
    const list = ids.split(",");
    async function check(id: string) {
      const last = checked.current.get(id);
      if (running.current.has(id) || (last && Date.now() - last < healthEveryMs)) return;
      checked.current.set(id, Date.now());
      running.current.add(id);
      try {
        const data = demo ? null : checks.parse(await window.portfolio?.checkLocations(id));
        if (live && data) setHealth((h) => ({ ...h, ...data }));
      } catch {
        // A check that failed says nothing here. The project's Details show why.
      } finally {
        running.current.delete(id);
      }
    }
    const sweep = () => {
      for (const id of list) void check(id);
    };
    sweep();
    const timer = setInterval(sweep, healthEveryMs);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [ids]);
  const value = useMemo(() => {
    if (!demo) return health;
    return Object.fromEntries(
      shown.flatMap((p) => p.locations.map((l) => [l.id, "available" as Availability])),
    );
  }, [health, shown]);
  return [value, setShown] as const;
}
