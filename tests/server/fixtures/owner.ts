import type { Project } from "../../../packages/contracts";
import { defaults } from "../../../packages/contracts/preferences";
import type { Adding } from "../../../packages/contracts/sync";
import { entryFrom } from "../../../packages/core/arriving";
import { agentsWrote } from "../../../packages/core/issueTalk";
import { inLine } from "../../../packages/core/light";
import { workOf, writeWork } from "../../../packages/core/writes";
import type { allNewer, Computer } from "./computer";

/**
 * What the owner does in a project, on a computer that has what the server has: the finished change,
 * signed. `id` is that of the request, and so of what it creates.
 */
export function ownerDoes(
  by: Computer,
  { entries, at }: Pick<ReturnType<typeof allNewer>, "entries" | "at">,
  projectId: string,
  action: object,
): { id: string; change: Adding } {
  const all = entries.map((text, i) => entryFrom(text, i + 1));
  const p = {
    ...all.at(-1)?.after,
    ...{ id: projectId, revision: at.revision, locations: [], history: all.map(inLine) },
  } as unknown as Project;
  const id = crypto.randomUUID();
  const cmd = workOf({ projectId, requestId: id, expectedRevision: at.revision, action });
  const next = writeWork(p, cmd, {
    ...{ client: "desktop-owner", full: false, now: new Date(), lists: defaults() },
    ...{ pick: false, coordinator: false, wrote: (one) => agentsWrote(one, []) },
  });
  const texts = next.history.slice(all.length).map((entry) => JSON.stringify(entry));
  return { id, change: by.adds(projectId, at, texts) };
}
