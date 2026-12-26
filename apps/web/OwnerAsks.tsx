import { createContext, Fragment, useContext, useId } from "react";
import type { Project } from "../../packages/contracts";
import { textLimits } from "../../packages/contracts/requests";
import type { Draft } from "../../packages/core/answers";
import {
  answeredLines,
  askedWords,
  isFor,
  type Left,
  type OwnerAsks,
  ownerAsks,
  stillAsked,
  textsAsked,
} from "../../packages/core/ownerAsks";
import { isSpot, type Request } from "../../packages/core/requests";
import { useAnswerDesk } from "./Answers";
import { KeyText } from "./KeyText";
import { alone, onlySpace, PlainText, useDraft } from "./Requests";
import { Named } from "./Said";
import { InMessages } from "./Waiting";

/**
 * What an agent asks the owner about work they are about to approve (B144, W26). It stands in a box
 * of its own at the top of what they read, and the line beside the buttons leads to it. Until it
 * is answered, Approve does nothing but bring them there.
 */

/**
 * What is asked about some work now, without what the owner just answered in this window. `work` is
 * what they'd approve that no request here is about.
 */
export function useOwnerAsks(
  project: Project,
  about: readonly Request[],
  work: readonly string[] = [],
) {
  const answers = useAnswerDesk();
  const waiting = useContext(InMessages);
  const given = (id: string) => {
    const state = answers.of(id)?.state;
    return state === "waiting" || state === "sending" || answers.savedHere(id);
  };
  return ownerAsks(project, about, given, work, waiting);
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
  draft,
  id,
}: {
  asked: OwnerAsks;
  left: Left;
  draft?: Draft;
  id: string;
}) {
  const { text, names } = askedWords(asked, left, draft);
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
export const Needed = () => <span className="needed">(required)</span>;

/** Opens a question on the same page, by its request or its topic, and says whether it could (B181). */
export const AnswersHere = createContext<(ask: string) => boolean>(() => false);
/** The questions of their own, in a request or in a message, each with the way to answer it. */
export function OpenAsks({ project, asked }: { project: Project; asked: OwnerAsks }) {
  const id = useId();
  const answers = useAnswerDesk();
  const here = useContext(AnswersHere);
  const all = [
    ...asked.open.map((r) => ({
      ...{ id: r.id, who: r.by.agent ?? "An agent", text: r.raise.decide?.question ?? "" },
      to: { request: r.id, label: "Answer it" },
    })),
    ...(asked.talk ?? []).map(({ topic, item, who, text }) => ({
      ...{ id: topic, who, text },
      to: { talk: { topic, reply: true as const }, on: item, label: "Answer it" },
    })),
  ];
  return (
    <>
      {all.map(({ id: ask, who, text, to }, i) => (
        <section className="asks-first" key={ask} aria-labelledby={`${id}-${ask}`}>
          <h3 id={`${id}-${ask}`}>
            <bdi>{who}</bdi> asked you something about this
          </h3>
          <PlainText text={text} />
          {/* It answers nothing by itself, so it works also while something else stops the answers. */}
          <div className="actions" data-free>
            <button
              type="button"
              className="primary"
              data-ask={i === 0 || undefined}
              data-answer={i === 0 || undefined}
              data-nav={`ask:${ask}`}
              onClick={() => {
                if (!here(ask)) answers.open(project.id, to);
              }}
            >
              Answer it
            </button>
          </div>
        </section>
      ))}
    </>
  );
}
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
  const left = stillAsked(asked, draft);
  /** The questions the owner sees as they write or tick something. It is no answer to later ones. */
  const replyTo = textsAsked(asked);
  const anew = left === "new";
  return (
    <>
      <OpenAsks project={project} asked={asked} />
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
              data-ask={!(asked.open.length || asked.talk) || undefined}
              data-answer={left === "text" || anew || undefined}
              aria-describedby={anew ? `${id}-new` : undefined}
              value={draft.reply ?? ""}
              onChange={(e) => update({ reply: e.target.value, noReply: undefined, replyTo })}
            />
          </label>
          {anew && (
            <p className="hint" id={`${id}-new`}>
              The questions here have changed since you wrote this. Change your answer, or{" "}
              <button type="button" className="text-link" onClick={() => update({ replyTo })}>
                keep it as it is
              </button>
              .
            </p>
          )}
          <label className="asks-none">
            <input
              type="checkbox"
              checked={!!draft.noReply && isFor(asked, draft)}
              onKeyDown={onlySpace}
              onChange={(e) => update({ noReply: e.target.checked || undefined, replyTo })}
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
