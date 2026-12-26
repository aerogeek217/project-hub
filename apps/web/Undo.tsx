import { useId, useMemo, useRef } from "react";
import type { Project } from "../../packages/contracts";
import { answering } from "../../packages/core/answers";
import { atTime } from "../../packages/core/dates";
import { lineFor, useAnswerDesk } from "./Answers";
import { onlyOnce } from "./answerFocus";
import { firstClick } from "./press";
import { Named, Said } from "./Said";
import { useNow } from "./useNow";

/** The owner's last answer on something, for the page of that (B166). Undefined for none to tell of. */
export function useLastAnswer(project: Project, id: string) {
  const answers = useAnswerDesk();
  const now = useNow();
  // The desk is made anew with each thing it says and each message, and what else agents did comes
  // with the project's page.
  return useMemo(() => answers.line(project, id), [project, id, now, answers]);
}
/**
 * "You approved this at 11:20", with Undo for as long as that works. After that it says who did what
 * since, with a button for each thing that still works. The bar says the same of the last answer.
 * Taken back, here or in the bar, it says so in the same place until the owner goes elsewhere: an
 * older answer, with an Undo of its own, never comes up under the pointer. While a new answer is on
 * its way only the bar speaks. `waits` is for a page that shows a check now, where only what was
 * taken back is left to say.
 */
export function LastAnswer({
  project,
  id,
  waits = false,
  told = "",
  over = false,
  quiet = false,
  wrote,
}: {
  project: Project;
  id: string;
  waits?: boolean;
  /** What stands beside it. Where that says the same, only Undo shows (B181). */
  told?: string;
  /** It is no longer in the plan, which stands beside it whatever that is called. */
  over?: boolean;
  /** Whoever began since has gone quiet, so that they began is no longer the news. */
  quiet?: boolean;
  /** When the message was written that stands beside it, so this doesn't say so again (B184). */
  wrote?: string | undefined;
}) {
  const answers = useAnswerDesk();
  const line = useLastAnswer(project, id);
  const says = useId();
  const text = useRef<HTMLParagraphElement>(null);
  const last = useRef<number>(undefined);
  if (line && line.event > (last.current ?? 0)) last.current = line.event;
  const given = { projectId: project.id, event: last.current ?? 0 };
  const since = last.current && !answers.takes(given) ? answers.since([given]) : undefined;
  const undone = last.current && (since ? since.back && since.text : "Undoing…");
  const box = { className: "last-answer", "data-about": `${project.id}:${id}` };
  const words = { className: "last-text", tabIndex: -1, ref: text };
  if (answering(answers.list, project, id)) return null;
  if (undone)
    return (
      <div {...box}>
        <p {...words}>
          <Said text={undone} />
        </p>
      </div>
    );
  if (!line || waits) return null;
  const { words: did, at, way } = line;
  function undo() {
    onlyOnce();
    answers.takeBack([given], lineFor(project, id));
    text.current?.focus({ preventScroll: true });
  }
  // The sentence beside it says the same, with or without the time.
  const same = told.startsWith(`You ${did}`) || told.includes(atTime(at));
  const again = (over && !!way.undo) || (told.startsWith("You ") && same);
  return (
    <div {...box} data-button={again && way.undo ? "" : undefined}>
      <p {...words}>
        <span id={says} className={again ? "sr-only" : undefined}>
          <Said text={`You ${did} ${atTime(at)}.`} />
        </span>
        {way.undo ? (
          <button
            type="button"
            className={again ? "soft" : "text-link"}
            aria-describedby={says}
            onClick={firstClick(undo)}
          >
            Undo
          </button>
        ) : (
          !quiet &&
          !(way.ended.said && way.ended.at === wrote) && (
            <Named text={` ${way.ended.text}`} name={way.ended.by} />
          )
        )}
      </p>
      {!way.undo && way.offers.length > 0 && (
        <div className="actions">
          {way.offers.map((offer) => (
            <button
              type="button"
              className="soft"
              key={offer.does}
              onClick={firstClick(() => answers.offer(project.id, offer))}
            >
              <Said text={offer.label} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
