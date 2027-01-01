import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { z } from "zod";
import type { Project } from "../../packages/contracts";
import type { DiscussionEntry } from "../../packages/contracts/discussions";
import { type PlanReply, planRequest } from "../../packages/contracts/plans";
import type { Preferences } from "../../packages/contracts/preferences";
import { type Notes, whatIsLeft, wholeNotes } from "../../packages/core/notes";
import { type Plan, planText, withFolder } from "../../packages/core/planText";

const suggested = "HUB-PLAN.md";
/** So many folders with another's files in them are passed over before it gives up. */
const mostTried = 50;

/**
 * Writes a project's plan where the owner says, in the system's own window for saving a file
 * (B228, PH-144, ADR 0206). That window is their yes, each time, and it asks before a file is
 * replaced. Nothing that is there already is replaced beside it. No agent gets here.
 */
export function planDesk(o: {
  project(id: string): Project | undefined;
  lists(): Preferences;
  discussions(id: string): DiscussionEntry[][];
  notes: Notes;
  /** The bytes of a picture that the owner kept, or nothing where its file is missing or damaged. */
  picture(key: string): Uint8Array | undefined;
  /** Where the system's window starts when the project has no folder here. */
  documents: string;
  save(at: string): Promise<string | undefined>;
  show(file: string): void;
  now?: () => number;
}) {
  let last: string | undefined;
  /** What the window shows, until it asks again. */
  let read: { id: string; plan: Plan } | undefined;
  function plan(p: Project): Plan {
    return planText({
      ...{ project: p, lists: o.lists(), discussions: o.discussions(p.id) },
      note: wholeNotes(p, p.history, whatIsLeft(p, o.notes)),
      now: (o.now ?? Date.now)(),
    });
  }
  async function start(p: Project) {
    for (const { path } of p.locations) {
      if (/^[\\/]{2}/.test(path)) continue;
      const is = await stat(path).catch(() => undefined);
      if (is?.isDirectory()) return join(path, suggested);
    }
    return join(o.documents, suggested);
  }
  /** The bytes of each file, and how many pictures can't be read any more. */
  function contents(files: Plan["files"]) {
    const all: { name: string; bytes: Uint8Array }[] = [];
    let lost = 0;
    for (const file of files) {
      const bytes = "text" in file ? new TextEncoder().encode(file.text) : o.picture(file.artifact);
      if (bytes) all.push({ name: file.name, bytes });
      else lost++;
    }
    return { all, lost };
  }
  /** A folder beside the plan that is new, or has nothing else under any of these names. */
  async function folderFor(file: string, all: { name: string; bytes: Uint8Array }[]) {
    const base = basename(file, extname(file));
    for (let n = 1; n <= mostTried; n++) {
      const name = `${base}-files${n > 1 ? `-${n}` : ""}`;
      const folder = join(dirname(file), name);
      const there = await stat(folder).catch(() => undefined);
      if (!there) return { name, folder, has: new Set() };
      if (!there.isDirectory()) continue;
      const has = new Set<string>();
      let free = true;
      for (const one of all) {
        const old = await readFile(join(folder, one.name)).catch((e) =>
          e.code === "ENOENT" ? undefined : null,
        );
        if (old === undefined) continue;
        if (old && Buffer.compare(old, one.bytes) === 0) has.add(one.name);
        else free = false;
        if (!free) break;
      }
      if (free) return { name, folder, has };
    }
    throw Error("No free folder");
  }
  async function save(p: Project): Promise<PlanReply> {
    const file = await o.save(await start(p));
    if (!file) return {};
    // Just what the owner read. An agent can have written something since, and where this goes
    // others may read it.
    const now = read?.id === p.id ? read.plan : plan(p);
    const { all, lost } = contents(now.files);
    const beside = all.length ? await folderFor(file, all) : undefined;
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      if (beside) {
        await mkdir(beside.folder, { recursive: true });
        for (const { name, bytes } of all)
          if (!beside.has.has(name))
            await writeFile(join(beside.folder, name), bytes, { flag: "wx" });
      }
      await writeFile(temp, withFolder(now, beside?.name), { flag: "wx" });
      await rename(temp, file);
    } catch {
      // Another program can have it open for a moment on Windows. Only with `recursive` rm tries again.
      const again = { recursive: true, maxRetries: 8, retryDelay: 100 };
      const left = await rm(temp, { force: true, ...again }).then(
        () => false,
        // A drive that went away fails here too, and then there may never have been a file.
        () =>
          stat(temp).then(
            () => true,
            () => false,
          ),
      );
      return { problem: "failed", ...(left ? { left: temp } : {}) };
    }
    last = file;
    return {
      saved: { file, ...(beside ? { folder: beside.name } : {}), files: all.length, lost },
    };
  }
  return {
    async request(input: unknown): Promise<PlanReply> {
      const parsed = planRequest.safeParse(input);
      if (!parsed.success) throw Error("Invalid request");
      const request = parsed.data;
      if (request.do === "show") {
        if (!last || !(await stat(last).catch(() => undefined))) return { problem: "gone" };
        o.show(last);
        return {};
      }
      const p = o.project(request.projectId);
      if (!p) return { problem: "gone" };
      try {
        if (request.do === "save") return await save(p);
        read = { id: p.id, plan: plan(p) };
        const { text, files, ...counts } = read.plan;
        const linked = p.history.filter(({ github }) => github !== undefined).at(-1)?.github;
        return { look: { text, ...counts, files: files.length, github: !!linked } };
      } catch (error) {
        if (error instanceof z.ZodError) throw error;
        return { problem: "failed" };
      }
    },
  };
}
