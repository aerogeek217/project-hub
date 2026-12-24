import { realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Project } from "../../packages/contracts";
import { type PlaceResult, placeRequest } from "../../packages/contracts/places";
import { checkText } from "../../packages/core/checks";
import { placeKind, placesIn } from "../../packages/core/places";
import { requests } from "../../packages/core/requests";

/** A path on another computer. Looking at one makes this computer ask that one, and sign in to it. */
const remote = (path: string) => /^[\\/]{2}/.test(path) || /^\/(net|network)\//i.test(path);

/**
 * Opens a file an agent named in where to get its work, or shows it in its folder (B140, W24,
 * ADR 0069). The window says which request and which of its paths, and the path itself comes from
 * the catalog. Only a file that shows something opens, by its name once every link on the way
 * there has been followed. No client method leads here, so no agent can press it.
 */
export function placeDesk({
  project,
  home,
  platform,
  open,
  show,
}: {
  project: (id: string) => Project | undefined;
  home: string;
  platform: string;
  /** Opens a file the way a double click does. Says what went wrong, or nothing. */
  open: (path: string) => Promise<string>;
  /** Shows a file in its folder, and opens nothing. */
  show: (path: string) => void;
}) {
  const local = (path: string) => {
    if (path.startsWith("~/")) return join(home, path.slice(2));
    const windows = /^[a-z]:[\\/]/i.test(path);
    return windows === (platform === "win32") && !remote(path) ? path : undefined;
  };
  return {
    async request(input: unknown): Promise<PlaceResult> {
      const { projectId, request, place, how } = placeRequest.parse(input);
      const p = project(projectId);
      const r = p && requests(p).get(request);
      const named = p && r && placesIn(checkText(p, r).build ?? "")[place];
      if (!named) throw Error("Invalid request");
      const path = local(named.path);
      if (!path) return { problem: "elsewhere" };
      let real: string;
      let file: boolean;
      try {
        real = await realpath(path);
        if (remote(real)) return { problem: "elsewhere" };
        file = (await stat(real)).isFile();
      } catch (error) {
        const { code } = error as NodeJS.ErrnoException;
        return { problem: code === "ENOENT" || code === "ENOTDIR" ? "gone" : "failed" };
      }
      if (how === "show") {
        show(real);
        return {};
      }
      if (!file || !placeKind(real)) return { problem: "kind" };
      return (await open(real)) ? { problem: "failed" } : {};
    },
  };
}
