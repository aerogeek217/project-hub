import { X } from "lucide-react";
import { useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { packageMost } from "../../packages/contracts/levels";
import { type ReviewLevel, reviewLevels } from "../../packages/contracts/work";
import { zoneName } from "../../packages/core/dates";
import { leadChoices, leadWords, levelLine, noLeads } from "../../packages/core/levelPage";
import { heard, levelNames } from "../../packages/core/levels";
import { span } from "../../packages/core/sessionBoard";
import {
  beforeStart,
  findWork,
  goalsFrom,
  openWords,
  type Pickable,
  pickables,
  usualLead,
} from "../../packages/core/sessionStart";
import { workspace } from "../../packages/core/work";
import { text, useKept, WriteForm } from "./DiscussionForm";
import { atClock, type Change, dayOf, Effect, never, say, useLength, week } from "./SessionBoard";
import { Config } from "./Settings";
import { showDialog } from "./showDialog";
import { Connected, Leads } from "./Waiting";

/**
 * The start of a work session (PH-5, B138): how long, and if the owner wants to walk away, the work
 * they leave to one agent, with what of it still comes to them. All of it is on one screen.
 */
export function StartSession({
  project,
  draft,
  now,
  cancel,
  change,
}: {
  project: Project;
  draft: string;
  now: number;
  cancel: () => void;
  change: Change;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const leader = useRef<HTMLSelectElement>(null);
  const { review } = useContext(Config);
  const names = useContext(Leads);
  const there = useContext(Connected);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const length = useLength(zone, draft);
  const [picked, pick] = useKept<readonly string[]>(`${draft}:work`, []);
  const [chosen, choose] = useKept<string | undefined>(`${draft}:lead`, undefined);
  const [level, setLevel] = useKept<ReviewLevel>(`${draft}:level`, "delegated");
  const all = useMemo(() => pickables(project), [project]);
  const work = picked.flatMap((one) => all.find(({ item }) => item.id === one) ?? []);
  const some = work.length > 0;
  const usual = useMemo(
    () => usualLead(project, review, names ?? [], there),
    [project, review, names, there],
  );
  const lead = chosen === undefined ? (some ? usual : undefined) : chosen || undefined;
  const leads = leadChoices(names, lead);
  const before = useMemo(
    () => (some ? beforeStart(project, picked, { level, lead }, { review, now }) : undefined),
    [some, project, picked, level, lead, review, now],
  );
  useEffect(() => {
    showDialog(dialog.current);
    dialog.current?.querySelector<HTMLElement>("[role=combobox]")?.focus();
  }, []);
  const end = length.at
    ? Date.parse(length.at)
    : length.minutes
      ? now + length.minutes * 60_000
      : 0;
  const wrong =
    length.at === null
      ? never
      : end && end <= now
        ? "Choose a time later than now."
        : end - now > week
          ? "A session can last seven days at most."
          : "";
  const ends = end ? new Date(end).toISOString() : "";
  return (
    <dialog
      ref={dialog}
      className="session-start"
      aria-labelledby={`${id}-title`}
      // What was typed stays for the next time. Only Cancel forgets it.
      onClose={cancel}
    >
      <div className="session-start-head">
        <h2 id={`${id}-title`}>
          Start work session in <bdi>{project.title}</bdi>
        </h2>
        <button
          type="button"
          className="soft"
          aria-label="Close"
          onClick={() => dialog.current?.close()}
        >
          <X size={18} />
        </button>
      </div>
      <WriteForm
        label="Start work session"
        button="Start now"
        draft={draft}
        chosen={[...picked, lead, level, length.minutes, length.at].join()}
        cancel={cancel}
        save={async (data, requestId) => {
          if (some && !lead) return leads.length ? pickLead : noLeads;
          if (wrong || !end) return wrong || say;
          const typed = text(data, "objectives")
            .split("\n")
            // A pasted line may hold tabs, which Hub refuses.
            .map((line) => line.replace(/\s+/g, " ").trim())
            .filter(Boolean);
          const items = work.map(({ item }) => item.id);
          const objectives = typed.length ? typed : goalsFrom(project, items);
          if (
            !objectives.length ||
            objectives.length > 10 ||
            objectives.some((o) => o.length > 300)
          )
            return "Write one to ten goals, each on its own line and no longer than 300 characters.";
          return change(
            {
              type: "start",
              objectives,
              coordinator: lead ? { kind: "Agent", name: lead } : null,
              timeZone: zone,
              length: length.at
                ? { type: "until", at: length.at }
                : { type: "minutes", minutes: length.minutes },
              ...(some ? { package: { level, items } } : {}),
            },
            requestId,
          );
        }}
      >
        <div className="session-start-parts">
          <div>
            <PickWork {...{ project, all, work, pick }} next={() => leader.current?.focus()} />
            <div>
              <label htmlFor={`${id}-lead`}>Coordinator{!some && " (optional)"}</label>
              <select
                ref={leader}
                id={`${id}-lead`}
                value={lead ?? ""}
                aria-describedby={`${id}-says`}
                onChange={(e) => choose(e.target.value)}
              >
                <option value="">{some ? "Choose an agent" : "Nobody"}</option>
                {leads.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              <small id={`${id}-says`}>
                {!leads.length && (names || some)
                  ? noLeads
                  : some
                    ? gone(lead, there)
                    : "The agent that gives out the work."}
              </small>
            </div>
            {some && (
              <div>
                <label htmlFor={`${id}-level`}>Review level</label>
                <select
                  id={`${id}-level`}
                  value={level}
                  onChange={(e) =>
                    setLevel(reviewLevels.find((l) => l === e.target.value) ?? "delegated")
                  }
                >
                  {[...reviewLevels].reverse().map((one) => (
                    <option key={one} value={one}>
                      {one === "delegated" && lead
                        ? `${levelNames[one]}: ${lead} reviews finished work`
                        : levelLine(one)}
                    </option>
                  ))}
                </select>
                {before?.changes && <small>{before.changes}</small>}
              </div>
            )}
            <fieldset className="session-length">
              <legend className="sr-only">Duration</legend>
              {length.fields("For a length of time", true)}
            </fieldset>
          </div>
          <div>
            <label>
              Goals, one on each line{some && " (optional)"}
              <textarea name="objectives" required={!some} rows={some ? 2 : 3} />
            </label>
            {before && (
              <section aria-labelledby={`${id}-yours`}>
                <h3 id={`${id}-yours`}>What still comes to you</h3>
                <ul>
                  {before.yours.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </section>
            )}
            {!some && (
              <p>
                Going to be away? Pick an epic or a few issues, and one agent can finish them for
                you. The review level of the rest of the project stays as it is.
              </p>
            )}
          </div>
        </div>
        <Effect wrong={wrong}>
          {[
            some && holds(level, lead),
            ends &&
              `The session ends ${atClock(ends, zone, dayOf(now, zone))}, ${zoneName(zone)}. That's ${span(end - now)} from now. Pausing doesn't move the end.`,
          ]
            .filter(Boolean)
            .join(" ")}
        </Effect>
      </WriteForm>
    </dialog>
  );
}
const pickLead = "Choose the agent that coordinates this work.";
/** Said of the agent only when it isn't there. That it is needs no words. */
const gone = (lead: string | undefined, there: Parameters<typeof leadWords>[1]) =>
  there && lead && !heard(there, lead) ? leadWords(lead, there) : undefined;
const holds = (level: ReviewLevel, lead: string | undefined) =>
  `Until the session ends, only ${
    level === "hands-on" ? "you" : `you and ${lead ?? "your coordinator"}`
  } can finish this work. The rest of the project stays as it is.`;

/** One epic, or a few issues, by some letters of a name or a number. */
function PickWork({
  project,
  all,
  work,
  pick,
  next,
}: {
  project: Project;
  all: readonly Pickable[];
  work: readonly Pickable[];
  pick: (picked: readonly string[]) => void;
  /** Goes to the field after this one, once nothing more can be picked. */
  next: () => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [open, show] = useState(false);
  const [at, move] = useState(-1);
  const picked = work.map(({ item }) => item.id);
  const { items } = workspace(project);
  const epic = work.find(({ item }) => item.kind === "Epic");
  const full = work.length >= packageMost;
  // With issues picked, an epic would take their place, so only more issues are offered.
  const offered = useMemo(
    () => (work.length ? all.filter(({ item }) => item.kind !== "Epic") : all),
    [all, work.length],
  );
  const { rows, more } = findWork(offered, query, picked);
  function choose(one: Pickable | undefined) {
    if (!one) return;
    const whole = one.item.kind === "Epic";
    pick(whole ? [one.item.id] : [...picked, one.item.id]);
    // The box goes, or takes no more, so the focus would be nowhere.
    if (whole || picked.length + 1 >= packageMost) next();
    setQuery("");
    move(-1);
    show(false);
  }
  useEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [at]);
  const shown = open && !epic && !full;
  return (
    <div className="session-pick">
      <label htmlFor={`${id}-find`}>Work in this session{!work.length && " (optional)"}</label>
      {work.length > 0 && (
        <ul aria-label="Picked for this session">
          {work.map((one) => (
            <li key={one.item.id}>
              <span>
                <span className="key">{one.key}</span> <bdi>{one.item.title}</bdi>
                {one.item.kind === "Epic" && `, ${openWords(one.open)}`}
              </span>
              <button
                type="button"
                className="soft"
                aria-label={`Remove ${items.get(one.item.id)?.title ?? one.key}`}
                onClick={() => {
                  pick(picked.filter((other) => other !== one.item.id));
                  // The box is back once the epic is gone.
                  requestAnimationFrame(() => input.current?.focus());
                }}
              >
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!epic && (
        <input
          id={`${id}-find`}
          ref={input}
          role="combobox"
          aria-expanded={shown}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={shown && rows[at] ? `${id}-${at}` : undefined}
          autoComplete="off"
          disabled={full}
          placeholder={
            work.length
              ? "Add another issue by name or number"
              : "An epic or issues, by name or number"
          }
          value={query}
          onClick={() => show(true)}
          onBlur={() => show(false)}
          onChange={(e) => {
            setQuery(e.target.value);
            move(e.target.value.trim() ? 0 : -1);
            show(true);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              show(true);
              const by = e.key === "ArrowDown" ? 1 : -1;
              move(Math.max(0, Math.min(rows.length - 1, shown ? at + by : 0)));
            } else if (e.key === "Enter") {
              // It never starts the session from here.
              e.preventDefault();
              if (shown) choose(rows[at]);
            } else if (e.key === "Escape" && shown) {
              e.preventDefault();
              e.stopPropagation();
              show(false);
            }
          }}
        />
      )}
      {shown && (
        <div
          className="session-found"
          data-open-list
          id={`${id}-list`}
          ref={list}
          role="listbox"
          aria-label="Work"
        >
          {rows.map((one, i) => (
            // biome-ignore lint/a11y/useFocusableInteractive: the box keeps the focus
            // biome-ignore lint/a11y/useKeyWithClickEvents: its keys are the box's
            <div
              key={one.item.id}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === at}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(one)}
            >
              <span className="key">{one.key}</span> <bdi>{one.item.title}</bdi>
              {one.item.kind === "Epic" && <small>Epic, {openWords(one.open)}</small>}
            </div>
          ))}
          {!rows.length && (
            <p>{all.length ? "Nothing open goes by that." : "This project has no open issues."}</p>
          )}
          {more > 0 && <p>{more} more. Type part of a name or a number.</p>}
        </div>
      )}
    </div>
  );
}
