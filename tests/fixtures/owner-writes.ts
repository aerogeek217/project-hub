import type { WorkResult } from "../../packages/contracts";
import { Sends } from "../../packages/core/sends";
import { afterLook, type Look } from "../../packages/core/settle";
import type { IdeaDesk } from "./idea-desk";

/**
 * The owner's writes, by the rules every write to the store follows, with the last look for a
 * question that the window has before it finishes work (B150). `look` is what that finds.
 */
export function ownerWrites(
  d: IdeaDesk,
  saved: () => void = () => {},
  look: () => Promise<Look> = async () => [],
) {
  const words = ({ reason }: Extract<WorkResult, { ok: false }>) => `Refused: ${reason}`;
  return new Sends(d.p, {
    submit: (p, action, requestId, anyway = false) =>
      afterLook(p, action, { look, known: () => [], anyway }, async () => {
        const result = d.work({
          ...{ projectId: p.id, requestId, action },
          expectedRevision: p.revision,
        });
        if (result.ok) saved();
        return result;
      }),
    read: async () => d.p,
    show: () => {},
    words,
  });
}
