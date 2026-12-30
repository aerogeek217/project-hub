import { useId, useState } from "react";
import { type RuleSuggested, type RulesState, ruleLimits } from "../../packages/contracts/rules";
import { declineWords } from "../../packages/core/answerNames";
import { shownParts } from "../../packages/core/hiddenText";
import { listed } from "../../packages/core/requests";
import { ruleChanges } from "../../packages/core/ruleChanges";
import { yesWaits } from "../../packages/core/rulesDesk";
import {
  answeredWords,
  howLong,
  shownAs,
  suggestionWords,
  undoneAnswer,
  wentWrong,
  wrongWith,
  yesWaitsSaid,
} from "../../packages/core/rulesPage";
import { ruleWaitId } from "../../packages/core/ruleWaits";
import { InBar } from "./AnswerForm";
import { useAnswerDesk, type WentBack } from "./Answers";
import { StopLine, useAsRead } from "./asRead";
import { dropNote, forget, keep, noteIn, noteOf, useKept } from "./DiscussionForm";
import { useIsHere } from "./InboxPanes";
import { firstClick } from "./press";
import { Decline } from "./Refuse";
import { onePress, useOpened } from "./Requests";
import { suggestionRow } from "./RuleEditor";
import { Marked, RuleBeside } from "./RuleSaid";
import type { Rules } from "./rulesData";
import { Named } from "./Said";
import { NextStep, whatId } from "./WhatNext";

/**
 * Says in the bar what the owner answered to a suggestion, with Undo for as long as the line is
 * there (B166). Whether that still works is for Hub to say, and the line then says why not.
 */
function useAnswered(send: Rules["send"]) {
  const answers = useAnswerDesk();
  type Given = { one: RuleSuggested; answer: string; approve: boolean; text: string; note: string };
  return ({ one, answer, approve, text, note }: Given) => {
    const line = {
      id: ruleWaitId(one.id),
      projectId: one.about.kind === "project" ? one.about.project : "",
    };
    // Sent again after no answer came, it is the same write.
    const requestId = crypto.randomUUID();
    // In the Inbox, or on the page of the rules.
    const rows = [line.id, suggestionRow(one.id)];
    const back = async (): Promise<WentBack> => {
      const reply = await send({ type: "undo", requestId, answer });
      const { text, again } = undoneAnswer(reply, approve, one);
      if (reply.ok && note) {
        keep(approve ? noteFor(one.id) : noteOf(one.id), note);
        keep(approve ? `${noteFor(one.id)}:open` : `denying:${one.id}`, true);
      }
      if (reply.ok) answers.reopen(rows);
      return { ok: reply.ok, text, ...(again ? { again: true } : {}) };
    };
    answers.say({ ...line, text, undo: () => answers.goBack(line, back, rows) });
  };
}
/** Where the note that goes with a yes is kept until they answer it. The one with a no has its own. */
export const noteFor = (suggestion: string) => `rule-note:${suggestion}`;
/**
 * What an agent suggests for the owner's rules (B156): why, and what counts now beside what it would
 * be, as plain text. The same in the Inbox and on the page of the rules. Nothing is saved before
 * the owner's yes, and that is always about the text they had in front of them.
 */
export function SuggestionOpen({
  one: latest,
  state,
  project,
  only,
  send,
  edit,
  confirm,
  done,
}: {
  one: RuleSuggested;
  state: RulesState;
  /** What the project is called that it is for. */
  project: string | undefined;
  /** What the one project is called that it came with access to. */
  only: string | undefined;
  send: Rules["send"];
  /** Opens the suggested text in the editor. */
  edit: (one: RuleSuggested, read: number) => void;
  /** To the list of what the owner has yet to confirm. */
  confirm: () => void;
  /**
   * It was answered. Says what came of it, which the bar does too, with Undo, and whether there is
   * something new by now that wasn't in the list before.
   */
  done: (text: string, added: boolean) => void;
}) {
  const say = useAnswered(send);
  const id = useId();
  const n = shownAs(state, latest.about)?.n ?? 0;
  const asRead = useAsRead({ one: latest, state }, `${latest.id}:${n}`);
  const { one } = asRead.value;
  const now = shownAs(asRead.value.state, one.about);
  const words = suggestionWords(one, asRead.value.state, project, only);
  const { fields, same, hidden } = ruleChanges(now?.text, one.text);
  const nothing = !fields.length;
  /** A yes would count for other words too, which the owner has yet to read. A no wouldn't. */
  const waits = !nothing && yesWaits(state, one.about);
  const draft = noteFor(one.id);
  const [note, setNote] = useKept(draft, "");
  const [noting, showNote] = useKept(`${draft}:open`, false);
  const [declining, setDeclining] = useKept(`denying:${latest.id}`, false);
  /** The note as it was when it last came along as the reason. */
  const [carried, setCarried] = useKept(`carried:${latest.id}`, "");
  const { opener } = useOpened(declining);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const here = useIsHere();
  async function settle(approve: boolean, note: string) {
    if (busy) return;
    const wrong = approve ? wrongWith(one.about, one.text) : undefined;
    if (wrong) return setError(`${wrong} Press Edit to make changes.`);
    setBusy(true);
    const answer = crypto.randomUUID();
    const reply = await send({
      ...{ type: "answer", requestId: answer, suggestion: one.id },
      ...{ approve, read: now?.n ?? 0 },
      ...(note.trim() ? { note } : {}),
    });
    setBusy(false);
    if (!reply.ok) {
      if (here.current) setError(wentWrong(reply));
      return;
    }
    forget(draft);
    dropNote(one.id);
    const text = answeredWords(approve, words, reply.hidden);
    say({ one, answer, approve, text, note });
    done(text, approve && words.isNew);
  }
  return (
    <>
      <h2 tabIndex={-1} aria-describedby={whatId}>
        <bdi>{words.title}</bdi>
      </h2>
      {waits && (
        <p className="rule-warns">
          {yesWaitsSaid}{" "}
          <button type="button" className="text-link" onClick={firstClick(confirm)}>
            Show changes
          </button>
        </p>
      )}
      <section aria-labelledby={`${id}-why`}>
        <h3 id={`${id}-why`}>Why</h3>
        <p className="rule-why">
          <Marked parts={shownParts(one.why)} />
        </p>
        <p className="ip-dim">
          <Named text={words.access} name={one.by} />
        </p>
      </section>
      {!!now && one.base !== now.n && (
        <p className="ip-dim">
          <Named
            text={`You've changed this text since ${one.by} read it. Below, the suggestion is compared with the current version.`}
            name={one.by}
          />
        </p>
      )}
      {hidden > 0 && (
        <p className="rule-warns">
          {hidden === 1
            ? "This text has one hidden character, which is marked below and won't be saved."
            : `This text has ${hidden} hidden characters, which are marked below and won't be saved.`}
        </p>
      )}
      {nothing ? (
        <p>Your text already says this.</p>
      ) : (
        <RuleBeside fields={fields} sides={["Now", "Suggested"]} />
      )}
      {!nothing && !!same.length && (
        <p className="ip-dim">
          {listed(same)} {same.length === 1 ? "stays" : "stay"} as{" "}
          {same.length === 1 ? "it is" : "they are"}.
        </p>
      )}
      <InBar>
        <StopLine
          stop={
            asRead.newer
              ? {
                  text: "This text has changed since you opened it.",
                  show: () => {
                    asRead.show();
                    setError("");
                  },
                }
              : waits
                ? {
                    text: "Confirm your rules first.",
                    label: "Show changes",
                    show: confirm,
                  }
                : undefined
          }
        />
        {declining && !nothing ? (
          <Decline
            {...{ id: one.id, by: one.by, isNew: words.isNew, busy, error }}
            // A no needs nothing confirmed first.
            always={waits && !asRead.newer}
            send={(why) => void settle(false, why)}
            close={() => setDeclining(false)}
          />
        ) : (
          <div className="req-form">
            {error && <p role="alert">{error}</p>}
            {noting && (
              <label className="req-field">
                <span>
                  <Named text={`Note for ${one.by} (optional)`} name={one.by} />
                </span>
                <textarea
                  rows={2}
                  maxLength={ruleLimits.note}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
            )}
            <NextStep
              next={{
                text: nothing ? "There's nothing left to change." : words.next,
                names: [],
              }}
              id={`${id}-next`}
            />
            <div className="actions">
              {!nothing && (
                <>
                  <button
                    type="button"
                    className="primary"
                    data-answer
                    aria-disabled={busy}
                    aria-describedby={`${id}-next`}
                    onClick={firstClick(() => void settle(true, note))}
                  >
                    {words.yes}
                  </button>
                  <button
                    type="button"
                    className="soft"
                    onClick={firstClick(() => edit(one, now?.n ?? 0))}
                  >
                    Edit…
                  </button>
                </>
              )}
              {nothing ? (
                <button
                  type="button"
                  className="primary"
                  data-answer
                  aria-disabled={busy}
                  onClick={firstClick(() => void settle(false, ""))}
                >
                  {words.isNew ? declineWords.does : declineWords.same}
                </button>
              ) : (
                <button
                  type="button"
                  className="soft"
                  data-refuse
                  data-free={(waits && !asRead.newer) || undefined}
                  ref={opener}
                  onClick={firstClick(() => {
                    // What they typed already is the reason, unless they wrote another one there.
                    const has = noteIn(one.id);
                    if (note.trim() && (!has || has === carried)) {
                      keep(noteOf(one.id), note);
                      setCarried(note);
                    }
                    setDeclining(true);
                  })}
                >
                  {declineWords.opens}
                </button>
              )}
              {!noting && !nothing && (
                <button
                  type="button"
                  className="text-link"
                  data-free
                  onClick={onePress(() => showNote(true))}
                >
                  Add a note
                </button>
              )}
              {!nothing && <span className="rule-length">{howLong(fields)}</span>}
            </div>
          </div>
        )}
      </InBar>
    </>
  );
}
