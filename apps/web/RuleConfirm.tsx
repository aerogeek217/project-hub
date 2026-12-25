import { useId, useState } from "react";
import type { RuleAbout, RulesState } from "../../packages/contracts/rules";
import { seenIn } from "../../packages/core/rulesDesk";
import {
  confirmHow,
  confirmWords,
  type ToConfirm,
  toConfirm,
  toConfirmList,
  unconfirmed,
  wentWrong,
} from "../../packages/core/rulesPage";
import { InBar } from "./AnswerForm";
import { StopLine } from "./asRead";
import { useIsHere } from "./InboxPanes";
import { firstClick } from "./press";
import type { Rules } from "./rulesData";
import { Named, Said } from "./Said";
import { whatId } from "./WhatNext";

/**
 * What came with a restored backup, for the owner to confirm (B156, ADR 0080): one list with every
 * text that starts to count, to open each, and one yes that counts for exactly that list.
 */

export const confirmRow = "confirm";
type NameOf = (project: string) => string | undefined;

export function ConfirmOpen({
  state,
  nameOf,
  send,
  open,
  done,
}: {
  state: RulesState;
  nameOf: NameOf;
  send: Rules["send"];
  /** Opens one of the texts, whole. */
  open: (about: RuleAbout) => void;
  /** The owner's yes went through. Says what came of it. */
  done: (text: string) => void;
}) {
  const id = useId();
  const here = useIsHere();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // The list stays as the owner read it, and their yes is about that one.
  const [read, setRead] = useState(state);
  const seen = seenIn(read);
  const newer = JSON.stringify(seen) !== JSON.stringify(seenIn(state));
  const list = toConfirmList(read, nameOf);
  const [there, gone] = [true, false].map((is) => list.filter(({ digest }) => !!digest === is));
  const words = confirmWords(read, nameOf);
  async function use() {
    if (busy) return;
    setBusy(true);
    const reply = await send({ type: "use", seen });
    setBusy(false);
    if (reply.ok) return done(words.done);
    if (!here.current) return;
    if (reply.reason === "changed" && reply.state) {
      setRead(reply.state);
      setError("Something here has changed, so nothing is confirmed yet. This is the new list.");
    } else setError(wentWrong(reply));
  }
  const rows = (name: string, some: readonly ToConfirm[] = []) =>
    some.length > 0 && (
      <section aria-labelledby={`${id}-${name}`}>
        <h3 id={`${id}-${name}`}>
          {name === "there" ? "What starts to count" : "What isn't here any more"}
        </h3>
        <ul className="rule-confirm">
          {some.map(({ key, title, says, name, opens }) => (
            <li key={key}>
              {opens ? (
                <button type="button" className="text-link" onClick={() => open(opens)}>
                  <bdi>{title}</bdi>
                </button>
              ) : (
                <b>
                  <bdi>{title}</bdi>
                </b>
              )}
              <span className="ip-dim">
                <Named text={says} name={name} />
              </span>
            </li>
          ))}
        </ul>
      </section>
    );
  return (
    <>
      <h2 tabIndex={-1}>{words.title}</h2>
      <p>
        <Said text={words.says} />
      </p>
      {rows("there", there)}
      {rows("gone", gone)}
      <InBar>
        <StopLine
          stop={
            newer
              ? {
                  text: "This has changed since you opened it.",
                  show: () => {
                    setRead(state);
                    setError("");
                  },
                }
              : undefined
          }
        />
        <div className="req-form">
          {error && <p role="alert">{error}</p>}
          <p id={`${id}-how`}>{confirmHow(list)}</p>
          <div className="actions">
            <button
              type="button"
              className="primary"
              data-answer
              aria-disabled={busy}
              aria-describedby={`${id}-how`}
              onClick={firstClick(() => void use())}
            >
              {words.button}
            </button>
          </div>
        </div>
      </InBar>
    </>
  );
}

/** Beside one of the texts, while there is something to confirm: what that means for it, and the way there. */
export function NotConfirmed({ says, confirm }: { says: string; confirm: () => void }) {
  return (
    <div className="req-form">
      <p>{says}</p>
      <div className="actions">
        <button type="button" className="primary" onClick={firstClick(confirm)}>
          See what to confirm
        </button>
      </div>
    </div>
  );
}

/** The same in the Inbox, which leads to the list. */
export function ConfirmInInbox({
  state,
  nameOf,
  read,
}: {
  state: RulesState;
  nameOf: NameOf;
  read: () => void;
}) {
  return (
    <>
      <h2 tabIndex={-1} aria-describedby={whatId}>
        {unconfirmed(state) ? "Your rules for agents" : "Your messages for agents"}
      </h2>
      <p>{toConfirm(state) && <Said text={confirmWords(state, nameOf).says} />}</p>
      <InBar>
        <div className="actions">
          <button type="button" className="primary" data-answer onClick={firstClick(read)}>
            See what to confirm
          </button>
        </div>
      </InBar>
    </>
  );
}
