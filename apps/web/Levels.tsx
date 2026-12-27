import { X } from "lucide-react";
import { type ReactNode, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { type ReviewLevel, type ReviewSetting, reviewLevels } from "../../packages/contracts/work";
import {
  alwaysYours,
  alwaysYoursAre,
  anyLead,
  applying,
  areaChoices,
  checksLabel,
  chosenIn,
  closedLine,
  connectedLine,
  defaultLine,
  type LevelsSaved,
  leadChoices,
  leadCounts,
  leadIn,
  leading,
  leadMore,
  leadWords,
  levelMeans,
  levelMore,
  levelRefusal,
  levelSays,
  lostWords,
  mixedLine,
  movedWords,
  noLeads,
  ownSettings,
  rebased,
  sameChosen,
  sameLead,
  sameMeans,
  saveLevels,
  setIn,
  settable,
  waitingLine,
} from "../../packages/core/levelPage";
import { levelNames } from "../../packages/core/levels";
import { Help } from "./Help";
import { firstClick } from "./press";
import { useSend } from "./Requirements";
import { showDialog } from "./showDialog";
import { Checked, Connected, Leads } from "./Waiting";

/**
 * How much the owner checks (B63, ADR 0044): the button in a project's Details with its
 * dialog, and the page in Settings. The words and the saving are in core's levelPage.ts.
 */

/** What an unsaved choice says when the owner is about to leave it, here and in Settings. */
export const unsavedLevels =
  "You haven't saved what you chose. Save it, or press Cancel to leave things as they were.";

/** `called` is the name of a level, small beside what it is. */
type Choice<T> = { value: T; name: string; called?: string; means: string; more?: string };
const levels = reviewLevels.map((value) => ({
  value,
  name: levelSays[value],
  called: levelNames[value],
  means: levelMeans[value],
  more: levelMore[value],
}));
/** Levels to choose from, each a radio button that goes by its name and is described by what it means. */
function Choices<T extends string | null>({
  title,
  choices,
  value,
  choose,
}: {
  title: ReactNode;
  choices: readonly Choice<T>[];
  value: T;
  choose: (value: T) => void;
}) {
  const id = useId();
  return (
    <fieldset className="levels-choices">
      <legend>{title}</legend>
      {choices.map((c) => {
        const at = `${id}-${c.value}`;
        return (
          <div className="levels-choice" key={at}>
            <label>
              <input
                type="radio"
                name={id}
                checked={value === c.value}
                aria-labelledby={at}
                aria-describedby={`${at}-means`}
                onChange={() => choose(c.value)}
              />
              <span>
                <b id={at}>
                  {c.name} {c.called && <small>{c.called}</small>}
                </b>{" "}
                <span id={`${at}-means`}>{c.means}</span>
              </span>
            </label>
            {c.more && <Help label={`More about “${c.name}”`}>{c.more}</Help>}
          </div>
        );
      })}
    </fieldset>
  );
}

/**
 * The one agent that may finish what others did, or the first choice, `none`, which names nobody
 * here (B138). `leads` is whom it means, by the choice here or the one it follows.
 */
export function Coordinator({
  none,
  value,
  leads,
  choose,
}: {
  none: string;
  value: string | undefined;
  leads: string | undefined;
  choose: (name: string | undefined) => void;
}) {
  const id = useId();
  const names = useContext(Leads);
  const there = useContext(Connected);
  const choices = leadChoices(names, value);
  const says = leadWords(leads, there) ?? (names && !choices.length ? noLeads : undefined);
  return (
    <div className="levels-lead">
      <span>
        <label htmlFor={id}>Coordinator</label>
        <Help label="What a coordinator may do">{leadMore}</Help>
      </span>
      <select
        id={id}
        value={value ?? ""}
        aria-describedby={`${id}-says`}
        onChange={(e) => choose(e.target.value || undefined)}
      >
        <option value="">{none}</option>
        {choices.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
      <p id={`${id}-says`} role="status">
        {says}
      </p>
    </div>
  );
}

/** What no choice here changes. */
const Always = () => (
  <p>
    {alwaysYours}
    <Help label="Which decisions always stay with you">{alwaysYoursAre}</Help>
  </p>
);

/** What the owner checks in a project, in its top line. It opens the dialog that changes it. */
export function ChecksButton({
  project,
  standard,
  now,
  update,
}: {
  project: Project;
  /** The default for every project without its own. */
  standard: ReviewSetting | undefined;
  /** The clock the pages share: a work session can have a choice of its own until it ends (B138). */
  now: number;
  update: (p: Project) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="soft checks-button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {checksLabel(project, standard, now)}
      </button>
      {open && (
        <LevelsDialog
          project={project}
          standard={standard}
          update={update}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}

function LevelsDialog({
  project,
  standard,
  update,
  close,
}: {
  project: Project;
  standard: ReviewSetting | undefined;
  update: (p: Project) => void;
  close: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const main = useRef<HTMLButtonElement>(null);
  const goOn = useRef<HTMLButtonElement>(null);
  const sends = useSend(project, update, levelRefusal);
  const [now] = useState(() => new Date());
  const coordinator = useContext(Checked);
  const stored = chosenIn(project);
  /** What the owner chose from, and what they have chosen on top of it. */
  const [base, setBase] = useState(stored);
  const [draft, setDraft] = useState(stored);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<LevelsSaved>();
  const [asked, setAsked] = useState(false);
  const [listed] = useState(() => Object.keys(stored.areas).length > 0);
  const next = settable(project, base, draft);
  // Changed elsewhere while this is open. With nothing left to choose, it reads as it is there.
  const moved = !saving && !sameChosen(base, stored);
  const mine = rebased(base, next, stored);
  if (moved && sameChosen(mine, stored)) {
    setBase(stored);
    setDraft(stored);
    setFailed(undefined);
  }
  const changed = !sameChosen(base, next);
  /** What is chosen for the project, which is always there to take the focus. */
  const start = () => dialog.current?.querySelector<HTMLElement>("input:checked")?.focus();
  useEffect(() => {
    showDialog(dialog.current);
    start();
  }, []);
  useEffect(() => {
    // Save had the focus and is gone, or the button of a notice that is over by itself.
    if (document.activeElement !== document.body) return;
    if (moved) goOn.current?.focus();
    else start();
  }, [moved]);
  /**
   * Closed by itself, so that focus goes back to the button that opened it. The browser says so
   * a frame later, and a press on that button before then would be lost.
   */
  const shut = () => {
    dialog.current?.close();
    close();
  };
  function leave() {
    if (saving) return;
    if (!changed) return shut();
    setAsked(true);
    (moved ? goOn : main).current?.focus();
  }
  function choose(area: string | undefined, level: ReviewLevel | null) {
    setDraft(setIn(next, area, level));
    setAsked(false);
    setFailed(undefined);
  }
  async function save() {
    if (saving) return;
    if (!changed) return shut();
    setSaving(true);
    setAsked(false);
    setFailed(undefined);
    const saved = await saveLevels(project, base, next, standard, (writing, still) =>
      sends.send(writing, still),
    );
    setSaving(false);
    if (saved.ok) return shut();
    setBase(saved.base);
    setFailed(saved);
  }
  const areas = areaChoices(project, { ...next, areas: { ...base.areas, ...next.areas } });
  const own = Object.keys(next.areas).length;
  const lead = leading(next, standard);
  const closed = closedLine(project, now.getTime());
  const lost = lostWords(project, base, draft);
  // The notice of other levels says why it stopped and what to do, so only what was saved is left.
  const error = moved ? failed?.partly : failed?.text;
  return (
    <dialog
      ref={dialog}
      className="levels-dialog"
      aria-labelledby={`${id}-title`}
      onClose={close}
      onCancel={(e) => {
        e.preventDefault();
        leave();
      }}
      onKeyDown={(e) => {
        // Before the browser hears it: pressed twice, it would close a dialog that asks to stay.
        // The first one closes only the words that a button here shows.
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        leave();
      }}
    >
      <div className="levels-head">
        <h2 id={`${id}-title`}>
          How much you check in <bdi>{project.title}</bdi>
        </h2>
        <button type="button" className="soft" aria-label="Close" onClick={leave}>
          <X size={18} />
        </button>
      </div>
      <div className="levels-body" inert={saving}>
        {closed && <p>{closed}</p>}
        <Choices
          title={<span className="sr-only">For this project</span>}
          choices={[
            { value: null, name: "Same as my other projects", means: sameMeans(standard) },
            ...levels,
          ]}
          value={next.own}
          choose={(level) => choose(undefined, level)}
        />
        {leadCounts(next, standard) && (
          <Coordinator
            none={sameLead(standard)}
            value={next.coordinator}
            leads={lead}
            choose={(name) => {
              setDraft(leadIn(next, name));
              setAsked(false);
              setFailed(undefined);
            }}
          />
        )}
        <p role="status">
          {[
            lead === undefined &&
              connectedLine([applying(next, standard), ...Object.values(next.areas)], coordinator),
            mixedLine(next, standard),
          ]
            .filter(Boolean)
            .join(" ")}
        </p>
        <Always />
        {areas.length > 0 && (
          <details open={listed}>
            <summary>
              Epics
              {own > 0 && `, ${own} with ${own === 1 ? "its own setting" : "their own settings"}`}
            </summary>
            {areas.map((area) => {
              const had = base.areas[area.id];
              return (
                <label className="levels-area" key={area.id}>
                  <bdi>{area.title}</bdi>
                  <select
                    value={next.areas[area.id] ?? ""}
                    onChange={(e) =>
                      choose(area.id, reviewLevels.find((l) => l === e.target.value) ?? null)
                    }
                  >
                    <option value="">
                      {area.gone ? "No setting of its own" : "Same as the project"}
                    </option>
                    {(area.gone ? (had ? [had] : []) : reviewLevels).map((level) => (
                      <option key={level} value={level}>
                        {levelSays[level]} ({levelNames[level]})
                      </option>
                    ))}
                  </select>
                </label>
              );
            })}
          </details>
        )}
      </div>
      <div className="levels-foot">
        <p role="status">{!moved && waitingLine(project, next, standard, now)}</p>
        {error && <p role="alert">{error}</p>}
        {lost && <p role="alert">{lost}</p>}
        {moved && (
          <div className="req-moved">
            <p role="alert">
              {movedWords(project, base, stored)}{" "}
              {failed?.partly ? "The rest of what you chose" : "What you chose"} isn't saved yet.
            </p>
            <button
              type="button"
              ref={goOn}
              onClick={() => {
                setBase(stored);
                setDraft(mine);
                setFailed(undefined);
                setAsked(false);
                // The button is gone with the notice it is in.
                start();
              }}
            >
              Keep my choices
            </button>
          </div>
        )}
        {asked && changed && <p role="alert">{unsavedLevels}</p>}
        <footer>
          <button type="button" inert={saving} onClick={shut}>
            Cancel
          </button>
          {!moved && (
            <button
              type="button"
              className="primary"
              ref={main}
              aria-disabled={saving || undefined}
              onClick={firstClick(() => void save())}
            >
              {saving ? "Saving…" : "Save"}
            </button>
          )}
        </footer>
      </div>
    </dialog>
  );
}

/** How much the owner checks by default, in Settings, and the projects that have their own. */
export function LevelSettings({
  projects,
  had,
  review,
  choose,
}: {
  projects: Project[];
  /** The default as it is saved. */
  had: ReviewSetting | undefined;
  /** The same as the owner is choosing it. */
  review: ReviewSetting;
  choose: (review: ReviewSetting) => void;
}) {
  const { level, coordinator: lead } = review;
  const own = ownSettings(projects);
  const coordinator = useContext(Checked);
  const [now] = useState(Date.now);
  const leaves = useMemo(
    () => defaultLine(projects, had, level, now, lead),
    [projects, had, level, now, lead],
  );
  return (
    <div className="reading levels-body levels-settings">
      <h3>How much you check</h3>
      <Choices
        title="For every project that doesn't have its own setting"
        choices={levels}
        value={level}
        choose={(level) => choose({ ...review, level })}
      />
      {level !== "hands-on" && (
        <Coordinator
          none={anyLead}
          value={lead}
          leads={lead}
          choose={(name) => choose(name === undefined ? { level } : { level, coordinator: name })}
        />
      )}
      <p role="status">
        {(lead === undefined ? connectedLine([level], coordinator) : undefined) ?? leaves}
      </p>
      <Always />
      <h4>Projects with their own setting</h4>
      <p>
        {own.length ? "You can change these" : "None yet. You can choose it"} in the project's
        Details, with the button that says how much you check.
      </p>
      {own.length > 0 && (
        <ul>
          {own.map((p) => (
            <li key={p.id}>
              <b>
                <bdi>{p.title}</bdi>
              </b>{" "}
              {p.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
