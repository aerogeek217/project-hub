import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { type Me, type Told, told } from "../../packages/contracts/crew";
import {
  type Run,
  type RunReport,
  run,
  type WorkflowChange,
  type WorkflowSettings,
  workflowSettings,
} from "../../packages/contracts/runs";
import { keptTold, toldAlready, withTold } from "../../packages/core/crew";
import { type SaidBack, saidLately } from "../../packages/core/hearsBack";
import { keptRuns, withReport } from "../../packages/core/runs";

/** How often the time is written down for an access that goes on calling. */
export const heardEvery = 5 * 60 * 1000;
/** By the ID Hub gave the access, with the time in milliseconds and nothing else. */
const heardTimes = z.record(z.uuid(), z.number().int().nonnegative());
/** Which undos the sessions of each remembered access were told of, and when (B166). */
const saidBacks = z.record(
  z.uuid(),
  z
    .strictObject({
      project: z.string(),
      event: z.string(),
      session: z.string(),
      at: z.number().int().nonnegative(),
    })
    .array(),
);

/**
 * What the owner switched on for working with agents, the runs reported to Hub (B116 to B118,
 * ADR 0065), what agents say of themselves (B130), when Hub last heard from each remembered
 * access (B89) and which undos it told that of (B166). Each is a file of this device's profile, and none is in the catalog. A file that
 * can't be read counts as nothing: every setting is then off, and nobody was heard from.
 */
export function workflowStore({
  profile,
  readOnly = false,
  now = Date.now,
  saved = () => {},
}: {
  profile: string;
  readOnly?: boolean;
  now?: () => number;
  /** Hears of each of them that was saved (B141). */
  saved?: () => void;
}) {
  const settingsFile = join(profile, "workflow-v1.json");
  const runsFile = join(profile, "runs-v1.json");
  const crewFile = join(profile, "crew-v1.json");
  const heardFile = join(profile, "heard-v1.json");
  const saidFile = join(profile, "told-back-v1.json");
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
    saved();
  };
  const found = workflowSettings.safeParse(read(settingsFile) ?? {});
  let settings: WorkflowSettings = found.success ? found.data : workflowSettings.parse({});
  const list = run.array().safeParse(read(runsFile) ?? []);
  let runs: Run[] = list.success ? list.data : [];
  const words = told.array().safeParse(read(crewFile) ?? []);
  let crew: Told[] = words.success ? keptTold(words.data, now()) : [];
  const times = heardTimes.safeParse(read(heardFile) ?? {});
  let heard: Record<string, number> = times.success ? times.data : {};
  const backs = saidBacks.safeParse(read(saidFile) ?? {});
  /** For every access, also one that ends with Hub, and `lasting` are those that don't. */
  let said: Record<string, SaidBack[]> = backs.success ? backs.data : {};
  const lasting = new Set(Object.keys(said));
  const writeSaid = () =>
    write(saidFile, Object.fromEntries(Object.entries(said).filter(([id]) => lasting.has(id))));
  /** When a sign of life was last written to the disk. Between those it is only in memory. */
  let written = 0;
  const tell = (
    who: Pick<Told, "by" | "session" | "from">,
    said: Pick<Me, "model" | "coordinator">,
  ) => {
    if (toldAlready(crew, who, said, now())) return;
    const next = withTold(crew, who, said, now());
    write(crewFile, next);
    crew = next;
  };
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
    /** The same for all projects at once, as another computer of the owner's has them (B106). */
    limits(returns: Record<string, number>) {
      const next = workflowSettings.parse({ ...settings, returns });
      write(settingsFile, next);
      settings = next;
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
      // The program's settings name it, so it is news of the run and not the agent's own word.
      if (report.model)
        try {
          tell({ by, session: report.run, from: "run" }, { model: report.model });
        } catch {
          // The run is taken all the same: a model is only for display.
        }
      return true;
    },
    /** What agents said of themselves, the newest first (B130). */
    crew: () => {
      crew = keptTold(crew, now());
      return crew;
    },
    /** Keeps what an agent says of itself. What it leaves out stays. */
    tell,
    /**
     * When Hub last heard from a remembered access, before it was opened now. The clock can have been
     * set back since. Then a time that is still to come says nothing, but for one so close that it was
     * just now.
     */
    heardAt(id: string): number | undefined {
      const at = Object.hasOwn(heard, id) ? heard[id] : undefined;
      if (at === undefined || at - now() > heardEvery) return undefined;
      return Math.min(at, now());
    },
    /** Writes down when Hub heard from some of them. How often is up to whoever hears them. */
    keepHeard(times: Record<string, number>) {
      const next = { ...heard, ...times };
      write(heardFile, next);
      heard = next;
    },
    /** What the sessions of an access were told of answers that the owner took back. */
    saidBack: (id: string): readonly SaidBack[] =>
      Object.hasOwn(said, id) ? (said[id] ?? []) : [],
    /** Written down only for an access that outlasts Hub, and only when someone was told. */
    keepSaidBack(id: string, all: readonly SaidBack[], lasts: boolean) {
      said = { ...said, [id]: saidLately(all, now()) };
      if (!lasts) return;
      lasting.add(id);
      try {
        writeSaid();
      } catch {
        // After the next start it is told once more.
      }
    },
    /** For those the owner took the access from. A time that can't be removed belongs to nobody. */
    forgetHeard(ids: readonly string[]) {
      if (ids.some((id) => lasting.has(id))) {
        said = Object.fromEntries(Object.entries(said).filter(([id]) => !ids.includes(id)));
        for (const id of ids) lasting.delete(id);
        try {
          writeSaid();
        } catch {
          // It goes with the next one that is written.
        }
      }
      if (!ids.some((id) => Object.hasOwn(heard, id))) return;
      heard = Object.fromEntries(Object.entries(heard).filter(([id]) => !ids.includes(id)));
      try {
        write(heardFile, heard);
      } catch {
        // It goes with the next one that is written.
      }
    },
  };
}
export type WorkflowStore = ReturnType<typeof workflowStore>;
