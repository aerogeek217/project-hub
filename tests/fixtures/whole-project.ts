import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectsDesk, saveReply } from "../../apps/desktop/projects";
import { PrefixTaken } from "../../packages/core/keys";
import { scan } from "../../packages/platform/discovery";
import type { hub } from "./discussions";

/**
 * What only Hub's window asks for about a whole project (B145), as the desktop answers it, on the
 * catalog of a stubbed desktop. The folders are made up, in the system's temporary folder.
 */
export function wholeDesk({ store }: Awaited<ReturnType<typeof hub>>) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "hub-window-")));
  let next: string | undefined;
  const inspect = async (task: { root?: string; depth?: number }) =>
    scan(task.root ?? "", [], undefined, undefined, task.depth);
  const desk = projectsDesk({ store, inspect: inspect as never });
  let last: string | undefined;
  return {
    async projects(input: unknown) {
      const reply = await desk.answer(input, { authorize() {}, choose: async () => next });
      if (reply.type === "folder") last = reply.folder.id;
      return reply;
    },
    /** The ID of the folder the page heard of last, and whether Hub still knows a folder by one. */
    chosen: () => last,
    knows: (id: string) => desk.folder(id) !== undefined,
    save(input: unknown) {
      return saveReply(() => {
        try {
          return store.save(input);
        } catch (error) {
          // The store came with modules of its own, so its error is another class of that name.
          throw (error as Error).constructor.name === "PrefixTaken" ? new PrefixTaken() : error;
        }
      });
    },
    preferences: (input: unknown) =>
      input ? store.configure(input, undefined) : store.preferences(),
    /** Makes a folder, with these files in it. */
    folder(name: string, ...files: string[]) {
      const path = join(dir, name);
      mkdirSync(path, { recursive: true });
      for (const file of files) writeFileSync(join(path, file), "made up");
      return path;
    },
    /** The folder that the system's window gives from now on, or none, which is Cancel. */
    choose: (path: string | undefined) => {
      next = path;
    },
    gone: (path: string) => rmSync(path, { recursive: true, force: true }),
    end: () => rmSync(dir, { recursive: true, force: true }),
  };
}
