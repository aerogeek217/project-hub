import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

const note = z.strictObject({ id: z.uuid(), source: z.string(), destination: z.string() });

/**
 * Hub moved project folders until B204, and wrote down where from and where to before each move. If
 * one was cut off, its folder can be half in both places, so the owner is told once. Hub changes
 * nothing in either folder. `wasMade` says whether the link was changed after all.
 */
export async function leftMove(
  profile: string,
  wasMade: (request: string) => boolean,
  tell: (message: string, detail: string) => Promise<unknown>,
) {
  const file = join(profile, "pending-move-v1.json");
  if (!existsSync(file)) return;
  let at: z.infer<typeof note>;
  try {
    at = note.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    // Not one that Hub wrote, so there is nothing to say about it.
    return;
  }
  const isDone = wasMade(at.id) && existsSync(at.destination) && !existsSync(at.source);
  if (!isDone)
    await tell(
      "A project's folder wasn't moved completely",
      [
        "An earlier version of Hub was closed while it moved this folder.",
        "",
        "From",
        at.source,
        "",
        "To",
        at.destination,
        "",
        "Compare the two folders and keep the complete one. If the project is linked to the other one, choose Change link in the project's Details.",
      ].join("\n"),
    );
  unlinkSync(file);
}
