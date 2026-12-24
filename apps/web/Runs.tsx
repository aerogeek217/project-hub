import { useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Run, runRoles } from "../../packages/contracts/runs";
import { lately } from "../../packages/core/dates";
import { limitedUntil, runSays, runStands } from "../../packages/core/runs";
import { workspace } from "../../packages/core/work";
import { agoFrom } from "./time";
import "./running.css";

const shownAtFirst = 6;
const roleWords: Record<(typeof runRoles)[number], string> = {
  worker: "Worker",
  reviewer: "Reviewer",
  coordinator: "Coordinator",
};
/** A service by the name its makers give it, or as it was reported. */
export const serviceName = (id: string) =>
  ({ claude: "Claude", codex: "Codex" })[id] ?? id.charAt(0).toUpperCase() + id.slice(1);
/** Which services wait for their usage limit, and until when. Empty when none does. */
const limitWords = (runs: readonly Run[], now: number) =>
  [...new Set(runs.map((r) => r.service))].flatMap((service) => {
    const until = limitedUntil(runs, service, now);
    return until
      ? [`${serviceName(service)} at its usage limit until ${lately(until, { now })}`]
      : [];
  });
type Since = { all: readonly Run[] } & Record<"going" | "silent" | "ended", readonly Run[]>;
/** "1 running, 1 stopped reporting, Codex at its usage limit until 1:30 PM" */
export function runWords({ all, going, silent, ended }: Since, now: number) {
  const open = [
    going.length && `${going.length} running`,
    silent.length && `${silent.length} stopped reporting`,
  ].filter(Boolean);
  const count = open.join(", ") || `${ended.length} since yesterday`;
  const limits = limitWords(all, now);
  return [count, ...limits].join(", ");
}
/** How one stands, and since when: "Running, started 5 min ago", "Finished 2 h ago". */
function standsSince(r: Run, now: number) {
  const says = runSays(r, now);
  return r.ended === undefined
    ? `${says}, started ${agoFrom(r.started, now)}`
    : `${says} ${agoFrom(r.ended, now)}`;
}
/** Agent runs as whatever starts them reports them (B116, ADR 0065), those that go on first. */
export function Runs({
  runs: { going, silent, ended },
  index,
  now,
  open,
}: {
  runs: { going: readonly Run[]; silent: readonly Run[]; ended: readonly Run[] };
  /** Each item's project and key, by its ID. */
  index: ReadonlyMap<string, { project: Project; key?: string }>;
  now: number;
  open: (p: Project, item?: string) => void;
}) {
  const [all, setAll] = useState(false);
  const first = [...going, ...silent];
  const rows = [...first, ...ended];
  const shown = all ? rows : rows.slice(0, Math.max(shownAtFirst, first.length));
  return (
    <div className="runs">
      <ul aria-label="Agent runs">
        {shown.map((r) => {
          const at = r.item ? index.get(r.item) : undefined;
          const item = at && r.item ? workspace(at.project).items.get(r.item) : undefined;
          const stands = runStands(r, now);
          return (
            <li key={r.run} data-state={stands}>
              <span className="runs-who">
                {roleWords[r.role]} on {serviceName(r.service)}
              </span>
              {at && item ? (
                <button
                  type="button"
                  className="text-link"
                  onClick={() => open(at.project, r.item)}
                >
                  <code>{at.key}</code> {item.title}
                </button>
              ) : (
                <span className="muted">Up next and the backlog</span>
              )}
              <small>{standsSince(r, now)}</small>
            </li>
          );
        })}
      </ul>
      {rows.length > shown.length && (
        <button type="button" className="text-link" onClick={() => setAll(true)}>
          Show all {rows.length}
        </button>
      )}
    </div>
  );
}
