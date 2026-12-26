import { useEffect, useState } from "react";
import type { Project } from "../../packages/contracts";
import { ofItem } from "../../packages/core/activity";

/** Up to where the owner has read the steps of each issue, on this device alone. */
const key = "hub.steps.v1";
/** So many issues are remembered. For an older one it starts anew. */
const most = 400;
function kept(): Record<string, number> {
  try {
    const had: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    return had && typeof had === "object" ? (had as Record<string, number>) : {};
  } catch {
    return {};
  }
}
function keep(one: string, to: number) {
  const { [one]: _, ...rest } = kept();
  const rows = [...Object.entries(rest), [one, to] as const].slice(-most);
  try {
    localStorage.setItem(key, JSON.stringify(Object.fromEntries(rows)));
  } catch {
    // Without room for it the mark comes again, which is no harm.
  }
}

/**
 * How many steps agents took on an issue since the owner last looked at its Details (B181). An issue
 * they open for the first time has none: all of it is new to them, and they are about to read it.
 */
export function useNewSteps(project: Project, id: string, looks: boolean) {
  const at = `${project.id}:${id}`;
  const [from, setFrom] = useState(() => kept()[at] ?? project.revision);
  useEffect(() => {
    if (looks) setFrom(project.revision);
  }, [looks, project.revision]);
  useEffect(() => keep(at, from), [at, from]);
  if (looks) return 0;
  return project.history
    .filter(({ revision, actor }) => revision > from && actor === "Agent")
    .filter(ofItem)
    .filter(({ work }) => work.item.id === id).length;
}
