import { useMemo, useRef } from "react";
import type { Project } from "../../packages/contracts";
import type { AccessState } from "../../packages/contracts/clients";
import type { PendingRequest } from "../../packages/contracts/inbox";
import type { CrewInput } from "../../packages/core/crew";

const nobody: readonly never[] = [];
/** The same value for as long as it says the same, since Hub answers with a new one each time. */
export function useSame<T>(value: T): T {
  const held = useRef(value);
  if (held.current !== value && JSON.stringify(held.current) !== JSON.stringify(value))
    held.current = value;
  return held.current;
}
/**
 * What Hub knows of its agents, once for the menu and for Agents, so that both say the same. It is
 * the same object until something in it changes, or the clock the pages share moves on. An app
 * that may connect but hasn't said anything lately isn't listed for that alone.
 */
export function useCrew(
  projects: Project[] | undefined,
  { crew, runs, grants, pause: last }: AccessState,
  pending: readonly PendingRequest[],
  now: number,
): CrewInput {
  const said = {
    told: useSame(crew ?? nobody),
    runs: useSame(runs ?? nobody),
    grants: useSame(grants.filter(({ heard }) => heard)),
    held: useSame(pending.map(({ agent, created }) => ({ agent, created }))),
  };
  const { told, held } = said;
  const pause = useSame(last);
  return useMemo(
    () => ({
      ...{ projects: projects ?? [], told, held, runs: said.runs, grants: said.grants, now },
      ...(pause ? { pause } : {}),
      today: new Date(now).setHours(0, 0, 0, 0),
    }),
    [projects, told, held, said.runs, said.grants, pause, now],
  );
}
