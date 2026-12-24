import { useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { type Availability, checks } from "../../packages/contracts/locations";
import { demo } from "./catalog";

/** How often the folders of one project on the page are checked again (ADR 0031). */
const healthEveryMs = 60_000;
/** How many projects are checked side by side. A folder on a slow drive holds up few others. */
const together = 4;

/**
 * What the folders of the projects on the page are like, each project at most once a
 * minute and in their order, through the existing per-project check. The demo has no folders to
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
    let timer: ReturnType<typeof setTimeout>;
    let live = true;
    const list = ids.split(",");
    async function check(id: string) {
      const last = checked.current.get(id);
      if (running.current.has(id) || (last && Date.now() - last < healthEveryMs)) return;
      checked.current.set(id, Date.now());
      running.current.add(id);
      try {
        const data = demo ? null : checks.parse(await window.portfolio?.checkLocations(id));
        // It counts also when other projects are on the page by now.
        if (data) setHealth((h) => ({ ...h, ...data }));
      } catch {
        // A check that failed says nothing here. The project's Details show why.
      } finally {
        running.current.delete(id);
      }
    }
    async function sweep() {
      const rest = [...list];
      const next = async () => {
        for (let id = rest.shift(); live && id; id = rest.shift()) await check(id);
      };
      await Promise.all(Array.from({ length: together }, next));
      if (live) timer = setTimeout(sweep, healthEveryMs);
    }
    void sweep();
    return () => {
      live = false;
      clearTimeout(timer);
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
