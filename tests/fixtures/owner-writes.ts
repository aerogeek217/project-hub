import type { WorkResult } from "../../packages/contracts";
import { Sends } from "../../packages/core/sends";
import { afterLook, type Look } from "../../packages/core/settle";
import { eventOf } from "../../packages/core/undo";
import { type TakenBack, takeBack } from "../../packages/core/undoDesk";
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
    submit: (p, action, requestId, anyway = false, part) =>
      afterLook(p, action, { look, known: () => [], anyway }, async () => {
        const result = d.work({
          ...{ projectId: p.id, requestId, action },
          expectedRevision: p.revision,
          ...(part ? { part } : {}),
        });
        if (result.ok) saved();
        return result;
      }),
    read: async () => d.p,
    show: () => {},
    words,
  });
}
/** Undo of an answer (B166), by an entry of it or by the ID its writes share. */
export function undo(d: IdeaDesk, of: number | string | undefined, sends = ownerWrites(d)) {
  const event = typeof of === "string" ? eventOf(d.p, of) : of;
  if (event === undefined) throw Error("Nothing to take back");
  return takeBack(sends, d.p, event, { status: ({ stage }) => stage });
}
/** Undo of several, the last one first, as the bar does. */
export async function undoEach(d: IdeaDesk, events: readonly number[]) {
  const out: TakenBack[] = [];
  for (const event of [...events].reverse()) out.push(await undo(d, event));
  return out.map(({ text }) => text);
}
