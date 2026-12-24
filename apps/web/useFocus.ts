import { useContext, useMemo } from "react";
import type { Project } from "../../packages/contracts";
import { type Focus, focus } from "../../packages/core/focus";
import { useHolds } from "./Harness";
import { Config } from "./Settings";

/** A project's areas and open work, with the owner's priorities and its linked sessions. */
export function useFocus(project: Project): Focus {
  const prefs = useContext(Config);
  const holds = useHolds(project.id);
  return useMemo(() => {
    const order = prefs.priorities.map((r) => r.id);
    const rank = (id: string) => {
      const i = order.indexOf(id);
      return i < 0 ? order.length : i;
    };
    return focus(project, rank, new Date(), holds);
  }, [project, prefs, holds]);
}
