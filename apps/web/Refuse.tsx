import { useEffect, useId, useRef } from "react";
import { declineWords } from "../../packages/core/answerNames";
import { declineNext, type Told } from "../../packages/core/whatNext";
import { noteOf, useKept } from "./DiscussionForm";
import { onePress } from "./Requests";
import { NextStep } from "./WhatNext";

/** A refusal in words, kept for as long as the window is open. */
export function Refuse({
  id,
  label,
  button,
  required = false,
  next,
  busy,
  always = false,
  send,
  close,
}: {
  id: string;
  label: string;
  button: string;
  required?: boolean;
  /** What it does. */
  next: Told | undefined;
  busy: boolean;
  /** It works while the other answers wait for something. */
  always?: boolean;
  send: (comment: string) => void;
  close: () => void;
}) {
  const says = useId();
  const [comment, setComment] = useKept(noteOf(id), "");
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => field.current?.focus({ preventScroll: true }), []);
  return (
    <form
      className="req-form"
      data-free={always || undefined}
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && (comment.trim() || !required)) send(comment.trim());
      }}
    >
      <label className="req-field">
        {label}
        <textarea
          ref={field}
          rows={2}
          maxLength={1000}
          required={required}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            close();
          }}
        />
      </label>
      {next && <NextStep next={next} id={says} />}
      <div className="actions">
        <button
          type="submit"
          className="danger"
          disabled={busy || (required && !comment.trim())}
          aria-describedby={next && says}
        >
          {button}
        </button>
        <button type="button" className="soft" onClick={onePress(close)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
/** The owner's no to what an agent suggests, with why if they like (B231). */
export function Decline({
  id,
  by,
  isNew,
  busy,
  always = false,
  error,
  send,
  close,
}: {
  id: string;
  by: string;
  isNew: boolean;
  busy: boolean;
  always?: boolean;
  error?: string;
  send: (why: string) => void;
  close: () => void;
}) {
  return (
    <>
      {error && <p role="alert">{error}</p>}
      <Refuse
        id={id}
        label={declineWords.reason(by)}
        button={declineWords.does}
        next={declineNext(by, isNew)}
        busy={busy}
        always={always}
        send={send}
        close={close}
      />
    </>
  );
}
