import { useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Run, runRoles } from "../../packages/contracts/runs";
import { limitedUntil, runSays, runStands } from "../../packages/core/runs";
import { localDay, workspace } from "../../packages/core/work";
import { age, ago } from "./time";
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
/** The time, with the day when that isn't today. */
const clock = (at: number, now: number) => {
  const time = { hour: "2-digit", minute: "2-digit" } as const;
  const today = localDay(new Date(at)) === localDay(new Date(now));
  return today
    ? new Date(at).toLocaleTimeString(undefined, time)
    : new Date(at).toLocaleString(undefined, {
        weekday: "short",
        day: "numeric",
        month: "short",
        ...time,
      });
};

/** Those that go on, and those that ended or were last heard from since then. */
export function runsSince(runs: readonly Run[], since: number) {
  const going = runs.filter((r) => r.ended === undefined);
  const ended = runs.filter((r) => r.ended !== undefined && r.ended >= since);
  return { going, ended };
}
/** Which services wait for their usage limit, and until when. Empty when none does. */
export const limitWords = (runs: readonly Run[], now: number) =>
  [...new Set(runs.map((r) => r.service))]
    .flatMap((service) => {
      const until = limitedUntil(runs, service, now);
      return until
        ? [`${serviceName(service)} waits for its usage limit until ${clock(until, now)}.`]
        : [];
    })
    .join(" ");
/** Agent runs as whatever starts them reports them (B116, ADR 0065), those that go on first. */
export function Runs({
  runs,
  index,
  since,
  now,
  open,
}: {
  runs: readonly Run[];
  /** Each item's project and key, by its ID. */
  index: ReadonlyMap<string, { project: Project; key?: string }>;
  since: number;
  now: number;
  open: (p: Project, item?: string) => void;
}) {
  const [all, setAll] = useState(false);
  const { going, ended } = runsSince(runs, since);
  const rows = [...going, ...ended];
  const shown = all ? rows : rows.slice(0, Math.max(shownAtFirst, going.length));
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
                {roleWords[r.role]} · {serviceName(r.service)}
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
              <small>
                {runSays(r, now)} ·{" "}
                {r.ended === undefined
                  ? `started ${ago(age(r.started, now))}`
                  : ago(age(r.ended, now))}
              </small>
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
