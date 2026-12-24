import type { WorkResult } from "../../packages/contracts";
import { Sends } from "../../packages/core/sends";
import type { IdeaDesk } from "./idea-desk";

/** The owner's writes, by the rules every write to the store follows. */
export function ownerWrites(d: IdeaDesk, saved: () => void = () => {}) {
  const words = ({ reason }: Extract<WorkResult, { ok: false }>) => `Refused: ${reason}`;
  return new Sends(d.p, {
    submit: async (p, action, requestId) => {
      const result = d.work({
        ...{ projectId: p.id, requestId, action },
        expectedRevision: p.revision,
      });
      if (result.ok) saved();
      return result;
    },
    read: async () => d.p,
    show: () => {},
    words,
  });
}
