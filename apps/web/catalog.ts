import {
  type Change,
  type LaunchResult,
  type LocationResult,
  launchResult,
  locationResult,
  type Portfolio,
  type Project,
  result,
  snapshot,
  type WorkResult,
  workResult,
} from "../../packages/contracts";
import type { LaunchAction } from "../../packages/contracts/launches";
import {
  type Location,
  type LocationAction,
  LocationError,
} from "../../packages/contracts/locations";
import {
  type Action,
  type PlanningEntry,
  type PlanningResult,
  planningCommand,
  planningEntry,
  planningResult,
} from "../../packages/contracts/planning";
import { type WorkInput, workCommand } from "../../packages/contracts/work";
import { applyChange, Conflict } from "../../packages/core";
import { applyLaunch, prepare } from "../../packages/core/launches";
import { applyLocation } from "../../packages/core/locations";
import { InvalidPlan, preparePlan, replayPlan } from "../../packages/core/planning";
import { applyWork, WorkError } from "../../packages/core/work";
import { samples } from "./fixtures";

declare global {
  interface Window {
    portfolio?: Portfolio;
  }
}
export const demo = location.protocol !== "file:" && !window.portfolio;
const key = "hub.demo.v2";
const browserData = snapshot.extend({ planning: planningEntry.array().default([]) });
function readDemo() {
  const raw = localStorage.getItem(key);
  return raw
    ? browserData.parse(JSON.parse(raw))
    : { version: 2 as const, projects: samples, planning: [] };
}
function writeDemo(projects: Project[], planning = readDemo().planning) {
  localStorage.setItem(key, JSON.stringify({ version: 2, projects, planning }));
}
export async function loadPlanning() {
  return demo
    ? readDemo().planning
    : planningEntry.array().parse(await window.portfolio?.planning());
}
export async function storePlan(entries: PlanningEntry[], action: Action): Promise<PlanningResult> {
  const request = planningCommand.safeParse({
    requestId: crypto.randomUUID(),
    expected: entries.length,
    action,
  });
  if (!request.success) return { ok: false, reason: "invalid" };
  try {
    if (!demo) return planningResult.parse(await window.portfolio?.plan(request.data));
    const { entry, versions } = await preparePlan(entries, request.data, new Date());
    const latest = readDemo();
    const previous = replayPlan(latest.planning, request.data);
    if (previous) return { ok: true, entry: previous };
    const project = versions.at(-1);
    writeDemo(project ? [project, ...latest.projects] : latest.projects, [
      ...latest.planning,
      entry,
    ]);
    return { ok: true, entry };
  } catch (error) {
    return {
      ok: false,
      reason:
        error instanceof Conflict
          ? "conflict"
          : error instanceof InvalidPlan
            ? "invalid"
            : "storage",
    };
  }
}
export async function load(): Promise<Project[]> {
  if (!demo) return snapshot.parse(await window.portfolio?.list()).projects;
  // Older demo fixtures had no initial revision to cite.
  return readDemo().projects.map((p) => {
    if (p.history.length || p.revision !== 1) return p;
    const sample = samples.find((row) => row.id === p.id);
    return sample ? { ...p, history: sample.history } : p;
  });
}
export async function coverData(id: string, digest: string) {
  return demo ? localStorage.getItem(`hub.cover.${digest}`) : window.portfolio?.cover(id, digest);
}
export async function submit(command: Change, jpeg?: string) {
  if (!demo) return result.parse(await window.portfolio?.save(command, jpeg));
  const projects = await load();
  try {
    const project = applyChange(
      projects.find((p) => p.id === command.id),
      command,
      crypto.randomUUID(),
      new Date().toISOString(),
    );
    if (jpeg && project.cover) localStorage.setItem(`hub.cover.${project.cover}`, jpeg);
    writeDemo([project, ...projects.filter((p) => p.id !== project.id)]);
    return { ok: true, project } as const;
  } catch (error) {
    if (error instanceof Conflict) return { ok: false, reason: "conflict" } as const;
    throw error;
  }
}

export async function changeLocation(
  action: LocationAction,
  sample?: Location,
): Promise<LocationResult> {
  if (!demo) return locationResult.parse(await window.portfolio?.manageLocation(action));
  const projects = await load();
  const current = projects.find((p) => p.id === action.projectId);
  if (!current) return { ok: false, reason: "conflict" };
  try {
    const project = applyLocation(current, action, sample ?? null, new Date().toISOString());
    writeDemo(projects.map((p) => (p.id === project.id ? project : p)));
    return { ok: true, project };
  } catch (error) {
    if (error instanceof Conflict) return { ok: false, reason: "conflict" };
    if (error instanceof LocationError && error.code !== "available")
      return { ok: false, reason: error.code };
    throw error;
  }
}

export async function changeLaunch(action: LaunchAction): Promise<LaunchResult> {
  if (!demo) return launchResult.parse(await window.portfolio?.launch(action));
  if (action.action === "run") return { ok: false, reason: "unavailable" };
  try {
    const event =
      action.action === "add"
        ? await prepare(action)
        : { action: "remove" as const, name: action.name };
    const projects = await load();
    const p = projects.find((p) => p.id === action.projectId);
    if (!p) return { ok: false, reason: "conflict" };
    const project = applyLaunch(p, action.expectedRevision, event);
    writeDemo(projects.map((p) => (p.id === project.id ? project : p)));
    return { ok: true, project };
  } catch (error) {
    return { ok: false, reason: error instanceof Conflict ? "conflict" : "invalid" };
  }
}

export async function submitWork(p: Project, action: WorkInput): Promise<WorkResult> {
  const parsed = workCommand.safeParse({
    action,
    projectId: p.id,
    expectedRevision: p.revision,
    requestId: crypto.randomUUID(),
  });
  if (!parsed.success) return { ok: false, reason: "invalid" };
  try {
    if (!demo) return workResult.parse(await window.portfolio?.work(parsed.data));
    const projects = await load();
    const current = projects.find((row) => row.id === p.id);
    if (!current) return { ok: false, reason: "conflict" };
    const project = applyWork(current, parsed.data, "demo-owner", new Date());
    writeDemo(projects.map((row) => (row.id === p.id ? project : row)));
    return { ok: true, project };
  } catch (error) {
    return {
      ok: false,
      reason:
        error instanceof Conflict
          ? "conflict"
          : error instanceof WorkError
            ? error.reason
            : "storage",
    };
  }
}
