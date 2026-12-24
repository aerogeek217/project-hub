import { Fragment, useId } from "react";
import type { Project } from "../../packages/contracts";
import { textLimits } from "../../packages/contracts/requests";
import type { Draft } from "../../packages/core/answers";
import {
  answeredLines,
  askedWords,
  type OwnerAsks,
  ownerAsks,
  stillAsked,
} from "../../packages/core/ownerAsks";
import { isSpot, type Request } from "../../packages/core/requests";
import { useAnswerDesk } from "./Answers";
import { KeyText } from "./KeyText";
import { alone, onlySpace, PlainText, useDraft } from "./Requests";
import { Named } from "./Said";

/**
 * What an agent asks the owner about work they are about to approve (B144, W26). It stands in a box
 * of its own at the top of what they read, and the line beside the buttons leads to it. Until it
 * is answered, Approve does nothing but bring them there.
 */

/** What is asked about some work now, without what the owner just answered in this window. */
export function useOwnerAsks(project: Project, about: readonly Request[]) {
  const answers = useAnswerDesk();
  return ownerAsks(project, about, (id) => {
    const state = answers.of(id)?.state;
    return state === "waiting" || state === "sending" || answers.savedHere(id);
  });
}

const place = "[data-ask]";
/** Brings the owner to the first question in the same pane. */
export function toQuestion(from: Element | null) {
  const pane = from?.closest(".inbox-detail, .issue-panel, .issue-page, main") ?? document;
  const box = pane.querySelector<HTMLElement>(place);
  box?.closest(".asks-first")?.scrollIntoView({ block: "nearest" });
  box?.focus({ preventScroll: true });
}
/** Beside the buttons: why they can't approve yet, with the way to the question. */
export function AnswerFirst({
  asked,
  left,
  id,
}: {
  asked: OwnerAsks;
  left: "open" | "text";
  id: string;
}) {
  const { text, names } = askedWords(asked, left);
  return (
    <p className="req-stopped" id={id}>
      <Named text={text} name={names} />{" "}
      <button type="button" className="text-link" onClick={(e) => toQuestion(e.currentTarget)}>
        Show the question
      </button>
    </p>
  );
}

/** The word on a field that has to be filled in before its button does anything. */
export const Needed = () => <span className="needed">(needed)</span>;

export function AsksFirst({
  project,
  asked,
  draft,
  update,
}: {
  project: Project;
  asked: OwnerAsks;
  draft: Draft;
  update: (patch: Partial<Draft>) => void;
}) {
  const id = useId();
  const answers = useAnswerDesk();
  const left = stillAsked(asked, draft);
  return (
    <>
      {asked.open.map((r, i) => (
        <section className="asks-first" key={r.id} aria-labelledby={`${id}-${r.id}`}>
          <h3 id={`${id}-${r.id}`}>
            <bdi>{r.by.agent ?? "An agent"}</bdi> asked you something about this
          </h3>
          <PlainText text={r.raise.decide?.question ?? ""} />
          <div className="actions">
            <button
              type="button"
              className="primary"
              data-ask={i === 0 || undefined}
              data-answer={i === 0 || undefined}
              data-nav={`ask:${r.id}`}
              onClick={() => answers.open(project.id, { request: r.id, label: "Answer it" })}
            >
              Answer it
            </button>
          </div>
        </section>
      ))}
      {asked.inText.length > 0 && (
        <section className="asks-first" aria-labelledby={`${id}-text`}>
          {asked.inText.map(({ request, who, questions }, i) => (
            <Fragment key={`${request} ${who}`}>
              <h3 id={i === 0 ? `${id}-text` : undefined}>
                <bdi>{who}</bdi> asks you something here
              </h3>
              {questions.map((one) => (
                <blockquote key={one}>
                  <KeyText text={one} />
                </blockquote>
              ))}
            </Fragment>
          ))}
          <label className="req-field">
            <span>
              Your answer <Needed />
            </span>
            <textarea
              rows={2}
              maxLength={textLimits.note}
              data-ask={!asked.open.length || undefined}
              data-answer={left === "text" || undefined}
              value={draft.reply ?? ""}
              onChange={(e) => update({ reply: e.target.value, noReply: undefined })}
            />
          </label>
          <label className="asks-none">
            <input
              type="checkbox"
              checked={!!draft.noReply}
              onKeyDown={onlySpace}
              onChange={(e) => update({ noReply: e.target.checked || undefined })}
            />
            This needs no answer
          </label>
        </section>
      )}
    </>
  );
}

/** What they answered on this work since it was sent, so they see what they picked before they approve it. */
export function AnsweredBefore({ project, request }: { project: Project; request: Request }) {
  const answers = useAnswerDesk();
  const lines = answeredLines(project, request, (id) => {
    const entry = answers.of(id);
    const on = entry?.state === "waiting" || entry?.state === "sending" ? entry.action : undefined;
    return on?.type === "answer" ? on : undefined;
  });
  if (!lines.length) return null;
  return (
    <ul className="ip-lines" aria-label="What you answered">
      {lines.map(({ id, question, answer }) => (
        <li key={id}>
          <bdi>{question}</bdi> You {answer === "dismissed" ? "dismissed this." : "answered: "}
          {answer !== "dismissed" && (
            <b>
              <bdi>{answer}</bdi>
            </b>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The same for one piece of work, above everything else that is said of it. */
export function AsksOf({ project, request }: { project: Project; request: Request }) {
  const asked = useOwnerAsks(project, [request]);
  const [draft, update] = useDraft(project, alone(request));
  const answers = useAnswerDesk();
  const state = answers.of(request.id)?.state;
  const given = state === "waiting" || state === "sending" || answers.savedHere(request.id);
  if (request.resolution || given) return null;
  return (
    <>
      <AsksFirst project={project} asked={asked} draft={draft} update={update} />
      {!isSpot(request) && <AnsweredBefore project={project} request={request} />}
    </>
  );
}
