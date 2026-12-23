import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Run,
  type RunReport,
  run,
  type WorkflowChange,
  type WorkflowSettings,
  workflowSettings,
} from "../../packages/contracts/runs";
import { keptRuns, withReport } from "../../packages/core/runs";

/**
 * What the owner switched on for working with agents, and the runs reported to Hub (B116 to
 * B118, ADR 0065). Both are files of this device's profile, and neither is in the catalog. A
 * file that can't be read counts as nothing: every setting is then off.
 */
export function workflowStore({
  profile,
  readOnly = false,
  now = Date.now,
}: {
  profile: string;
  readOnly?: boolean;
  now?: () => number;
}) {
  const settingsFile = join(profile, "workflow-v1.json");
  const runsFile = join(profile, "runs-v1.json");
  const read = (path: string): unknown => {
    if (readOnly) return undefined;
    try {
      return JSON.parse(readFileSync(path, "utf8"));
    } catch {
      return undefined;
    }
  };
  const write = (path: string, value: unknown) => {
    if (readOnly) return;
    mkdirSync(profile, { recursive: true });
    const temp = `${path}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temp, `${JSON.stringify(value)}\n`, { mode: 0o600, flag: "wx" });
      renameSync(temp, path);
    } catch (error) {
      rmSync(temp, { force: true });
      throw error;
    }
  };
  const found = workflowSettings.safeParse(read(settingsFile) ?? {});
  let settings: WorkflowSettings = found.success ? found.data : workflowSettings.parse({});
  const list = run.array().safeParse(read(runsFile) ?? []);
  let runs: Run[] = list.success ? list.data : [];
  /** When a sign of life was last written to the disk. Between those it is only in memory. */
  let written = 0;
  return {
    settings: () => settings,
    change(change: WorkflowChange) {
      let next = settings;
      if ("stayOpen" in change) next = { ...settings, stayOpen: change.stayOpen };
      else {
        const { [change.projectId]: _before, ...others } = settings.returns;
        next = {
          ...settings,
          returns:
            change.returns === null ? others : { ...others, [change.projectId]: change.returns },
        };
      }
      write(settingsFile, next);
      settings = next;
      return settings;
    },
    /** After how many returns the owner wants to see a project's work themselves, if they do. */
    returnLimit: (projectId: string): number | undefined =>
      Object.hasOwn(settings.returns, projectId) ? settings.returns[projectId] : undefined,
    runs: () => {
      runs = keptRuns(runs, now());
      return runs;
    },
    /** Takes a report by a grant's name. False when that run is another agent's. */
    report(report: RunReport, by: string) {
      const before = runs.find((r) => r.run === report.run);
      const next = withReport(runs, report, by, now());
      if (!next) return false;
      const after = next.find((r) => r.run === report.run);
      // A sign of life every few seconds needn't reach the disk each time. What can't be written
      // isn't taken either, so the same report sent again is news once more.
      if (!before || before.state !== after?.state || now() - written > 60_000) {
        write(runsFile, next);
        written = now();
      }
      runs = next;
      return true;
    },
  };
}
export type WorkflowStore = ReturnType<typeof workflowStore>;
