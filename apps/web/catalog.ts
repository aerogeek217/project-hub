import {
  type Change,
  type Portfolio,
  type Project,
  result,
  snapshot,
} from "../../packages/contracts";
import { applyChange, Conflict } from "../../packages/core";
import { samples } from "./fixtures";

declare global {
  interface Window {
    portfolio?: Portfolio;
  }
}
export const demo = location.protocol !== "file:" && !window.portfolio;
const key = "hub.demo.v2";
export async function load(): Promise<Project[]> {
  if (!demo) return snapshot.parse(await window.portfolio?.list()).projects;
  const stored = localStorage.getItem(key);
  return stored ? snapshot.parse(JSON.parse(stored)).projects : samples;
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
    localStorage.setItem(
      key,
      JSON.stringify({
        version: 2,
        projects: [project, ...projects.filter((p) => p.id !== project.id)],
      }),
    );
    return { ok: true, project } as const;
  } catch (error) {
    if (error instanceof Conflict) return { ok: false, reason: "conflict" } as const;
    throw error;
  }
}
