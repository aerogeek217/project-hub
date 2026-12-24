import {
  type Run,
  type RunReport,
  type RunState,
  runSilentMs,
  runsKept,
  runsKeptMs,
} from "../contracts/runs";

/** Agent runs as whatever starts them reports them (B116, ADR 0065). Pure. */
const over = (r: Run) => r.ended !== undefined;
/** What was kept, without runs that ended long ago or were never heard of again. Newest first. */
export function keptRuns(runs: readonly Run[], now: number): Run[] {
  return runs
    .filter((r) => now - (r.ended ?? r.seen) < runsKeptMs)
    .sort((a, b) => b.started - a.started)
    .slice(0, runsKept);
}
/**
 * The runs after a report. The same report again only renews the sign of life, and one that has
 * ended stays as it ended: a late or repeated report never starts it again. A run keeps the
 * grant, the item and the role it began with, so no other agent can speak for it: such a report
 * changes nothing and gives undefined.
 */
export function withReport(
  runs: readonly Run[],
  report: RunReport,
  by: string,
  now: number,
): Run[] | undefined {
  const { state, until, model: _model, ...about } = report;
  const before = runs.find((r) => r.run === report.run);
  if (
    before &&
    (before.by !== by ||
      before.projectId !== about.projectId ||
      before.item !== about.item ||
      before.role !== about.role ||
      before.service !== about.service)
  )
    return undefined;
  if (before && over(before)) return keptRuns(runs, now);
  const next: Run = {
    ...about,
    by,
    state,
    started: before?.started ?? now,
    seen: now,
    ...(state === "running" ? {} : { ended: now }),
    ...(state === "limited" && until ? { until } : {}),
  };
  return keptRuns([next, ...runs.filter((r) => r.run !== report.run)], now);
}
/** How a run stands now: one that has said nothing for too long is silent, whatever it last said. */
export function runStands(r: Run, now: number): RunState {
  return r.state === "running" && now - r.seen > runSilentMs ? "silent" : r.state;
}
/**
 * Those that go on, those whose silence counts (`silentRuns`), and those that are over: they ended
 * since then, or were last heard from since then and nobody waits for them any more.
 */
export function runsSince(
  runs: readonly Run[],
  silent: { has: (r: Run) => boolean },
  since: number,
  now: number,
) {
  const open = runs.filter((r) => !over(r));
  const goes = (r: Run) => runStands(r, now) === "running";
  return {
    going: open.filter(goes),
    silent: open.filter((r) => !goes(r) && silent.has(r)),
    ended: runs.filter((r) =>
      over(r) ? (r.ended ?? 0) >= since : !goes(r) && !silent.has(r) && r.seen >= since,
    ),
  };
}
/** The state in the owner's words. */
export function runSays(r: Run, now: number): string {
  const stands = runStands(r, now);
  if (stands === "silent")
    return r.ended === undefined ? "Stopped reporting" : "Stopped without reporting";
  if (stands === "limited") return "Stopped at its usage limit";
  return { running: "Running", finished: "Finished", stopped: "Stopped", failed: "Failed" }[stands];
}
/**
 * The latest time a service said its usage limit lifts, while that is still ahead. A run that
 * started since and met no limit shows that it has lifted already.
 */
export function limitedUntil(runs: readonly Run[], service: string, now: number) {
  const own = runs.filter((r) => r.service === service);
  const latest = own
    .filter((r) => r.until && Date.parse(r.until) > now)
    .filter((r) => !own.some((o) => o.state !== "limited" && o.started > (r.ended ?? r.seen)))
    .map((r) => Date.parse(r.until ?? ""));
  return latest.length ? Math.max(...latest) : undefined;
}
