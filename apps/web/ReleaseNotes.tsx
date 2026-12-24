import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import {
  besideWords,
  rangeWords,
  releaseNotes,
  replaceWords,
  type Typed,
  typedOver,
} from "../../packages/core/releaseNotes";
import { localDay } from "../../packages/core/work";
import { copyText } from "./copy";
import { useFocus } from "./useFocus";

type Choice = { since: string; technical: boolean; mine?: Typed };
/**
 * What the owner chose and typed for each project's notes (B68), so it is there again after a
 * look at another page. In the window's memory only.
 */
const kept = new Map<string, Choice>();
/** Where the notes begin the first time: Hub doesn't know when the last release was. */
const daysBack = 30;

/** A day as the project page writes it. Made from its parts, since the text alone would mean midnight UTC. */
function dayText(day: string) {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  return new Date(year, month - 1, date).toLocaleDateString(undefined, {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}
/** Whether a date field holds a whole day. While its year is typed, it reads as one long past. */
const whole = (day: string) => /^[1-9]\d{3}-\d\d-\d\d$/.test(day);

/**
 * Release notes (B68): a draft of what the owner has checked since a day, for them to edit and
 * copy. The draft follows what they choose until they type in it. From then on only the button
 * that says so replaces their text. Nothing here is stored or sent, and what they typed is kept
 * apart from the project, so unlike the other pages of a project this one is read anew while open.
 */
export function ReleaseNotes({ project }: { project: Project }) {
  const id = useId();
  const { areas } = useFocus(project);
  const [choice, setChoice] = useState<Choice>(() => {
    const had = kept.get(project.id);
    if (!had) return { since: localDay(new Date(), -daysBack), technical: false };
    // An emptied box holds nothing of theirs, so it opens with the draft in it.
    return had.mine?.text.trim() ? had : { ...had, mine: undefined };
  });
  const { since, technical, mine } = choice;
  const notes = useMemo(
    () => releaseNotes(project, areas, since, technical),
    [project, areas, since, technical],
  );
  function set(patch: Partial<Choice>) {
    const next = { ...choice, ...patch };
    kept.set(project.id, next);
    setChoice(next);
  }
  const text = mine?.text ?? notes.text;
  /** What came of Copy, for the text it was pressed on. */
  const [copied, setCopied] = useState<{ text: string; says: string; times: number }>();

  const [opened] = useState(since);
  const date = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const focused = useRef<Element | null>(null);
  const arrived = useRef(false);
  useEffect(() => {
    // A button that has done its work goes, and so can the tick box: the text is next, or the day.
    if (!focused.current || focused.current.isConnected) return;
    focused.current = null;
    if (document.activeElement !== document.body) return;
    arrived.current = true;
    box.current?.setSelectionRange(0, 0);
    (box.current ?? date.current)?.focus();
  });
  const none = !notes.count && !notes.technical;
  const replace = replaceWords(notes, mine);
  const replaceButton = replace && (
    <button type="button" className="soft" onClick={() => set({ mine: undefined })}>
      {replace}
    </button>
  );
  return (
    <section
      className="release"
      aria-labelledby={`${id}-title`}
      onFocus={(e) => {
        focused.current = e.target;
      }}
      onBlur={() => {
        focused.current = null;
      }}
    >
      <h2 id={`${id}-title`}>Release notes</h2>
      <label>
        What you've checked since
        <input
          type="date"
          // Hub never writes in it while the owner does: half a date would be gone.
          defaultValue={opened}
          max="9999-12-31"
          ref={date}
          aria-describedby={`${id}-day`}
          onChange={(e) => {
            if (whole(e.target.value)) set({ since: e.target.value });
          }}
          onBlur={(e) => {
            // Half a date gives way to the day the draft is from, but not when only the window
            // lost the focus: they may be looking the day up.
            if (document.activeElement !== e.target) e.target.value = since;
          }}
        />
      </label>
      <p className="release-hint" id={`${id}-day`}>
        For notes since your last release, choose the day you released it.
      </p>
      {(notes.technical > 0 || technical) && (
        <label className="check">
          <input
            type="checkbox"
            checked={technical}
            onChange={(e) => set({ technical: e.target.checked })}
          />
          Also the technical requirements ({notes.technical})
        </label>
      )}
      <p role="status" id={`${id}-range`}>
        {rangeWords(notes, since, dayText, mine)}
      </p>
      {none && notes.lastChecked && (
        <button
          type="button"
          className="soft"
          onClick={() => {
            if (!notes.lastChecked) return;
            if (date.current) date.current.value = notes.lastChecked;
            set({ since: notes.lastChecked });
          }}
        >
          Start from that day
        </button>
      )}
      {(notes.count > 0 || mine) && (
        <>
          {text.trim() && replaceButton}
          <label htmlFor={`${id}-text`}>Draft</label>
          <textarea
            id={`${id}-text`}
            rows={20}
            ref={box}
            value={text}
            aria-describedby={`${id}-range`}
            onKeyDown={(e) => {
              // The Enter that brought the focus here may still be down, and would type.
              if (!e.repeat) arrived.current = false;
              else if (arrived.current) e.preventDefault();
            }}
            onChange={(e) => set({ mine: typedOver(notes.text, e.target.value, mine) })}
          />
          <div className="actions">
            <button
              type="button"
              className="primary"
              onClick={() =>
                setCopied({
                  text,
                  times: (copied?.times ?? 0) + 1,
                  says: !text.trim()
                    ? "The box is empty, so there's nothing to copy."
                    : copyText(text)
                      ? "Copied"
                      : "Couldn't copy. Select the text in the box and copy it yourself.",
                })
              }
            >
              Copy
            </button>
            {!text.trim() && replaceButton}
            <span role="status">
              {copied?.text === text && <span key={copied.times}>{copied.says}</span>}
            </span>
          </div>
          <p>Hub doesn't publish this or save it. Copy it before you close Hub.</p>
        </>
      )}
      {besideWords(notes, since, dayText, mine).map((line) => (
        <p key={line}>{line}</p>
      ))}
    </section>
  );
}
