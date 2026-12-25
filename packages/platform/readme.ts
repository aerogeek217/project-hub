import { lstat } from "node:fs/promises";
import { join } from "node:path";
import type { Location } from "../contracts/locations";
import { fileKey, listing, plainFile, readStart, same } from "./docs";
import { checkLocation } from "./locations";

const named = /^readme(?:\.(?:md|markdown|txt))?$/i;
/** How much of it is read. What a project is for stands at the start. */
const start = 6000;
/**
 * The start of a project's readme, from the first of its folders that has one, or nothing. The file
 * has to be a plain one right in the folder, as for a document that Hub shows.
 */
export async function readme(locations: readonly Location[]) {
  for (const location of locations) {
    try {
      if ((await checkLocation(location)) !== "available") continue;
      const root = await lstat(location.path, { bigint: true });
      const { entries } = await listing(location.path, 8, (name) => named.test(name));
      const name = entries.find(({ kind }) => kind === "file")?.name;
      if (!name) continue;
      const path = join(location.path, name);
      const info = await lstat(path, { bigint: true });
      plainFile(info, root.dev);
      const { data } = await readStart(path, info, start);
      if (!(await same(location.path, [], [fileKey(root)]))) continue;
      // A letter that the cut went through is left out, and so is a file that isn't text.
      const text = new TextDecoder().decode(data, { stream: true });
      if (text.trim() && !text.includes("\0")) return text.trim();
    } catch {
      // The next folder may have one that Hub can read.
    }
  }
  return "";
}
