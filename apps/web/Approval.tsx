import { Check, ChevronDown } from "lucide-react";
import { type KeyboardEvent, useContext, useEffect, useId, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { ReviewLevel } from "../../packages/contracts/work";
import {
  applying,
  chosenIn,
  connectedLine,
  exceptLine,
  leading,
  leadWords,
  levelAsk,
  levelPicks,
  levelRefusal,
  type Picked,
  pickLevel,
  sameMeans,
  unpickLevel,
} from "../../packages/core/levelPage";
import { useAnswerDesk } from "./Answers";
import { LevelsDialog, levels } from "./Levels";
import { firstClick } from "./press";
import { useSend } from "./Requirements";
import { Config } from "./Settings";
import { usePopup } from "./usePopup";
import { Checked, Connected } from "./Waiting";

/** A line of the menu ends as the others there do. */
const short = (line: string) => line.replace(/\.$/, "");

/**
 * Who approves finished work, at the top of a project (PH-117). A choice counts at once, and the bar
 * says what it means for the work that waits, with Undo. More options… opens the dialog.
 */
export function Approval({
  project,
  now,
  update,
}: {
  project: Project;
  /** The clock the pages share: a work session can have a choice of its own until it ends (B138). */
  now: number;
  update: (p: Project) => void;
}) {
  const { review: standard } = useContext(Config);
  const id = useId();
  const answers = useAnswerDesk();
  const sends = useSend(project, update, levelRefusal);
  const { open, setOpen, box, toggle, pick } = usePopup();
  const menu = useRef<HTMLDivElement>(null);
  const [more, showMore] = useState(false);
  /** What they chose, while Hub saves it. */
  const [saving, save] = useState<{ level: ReviewLevel | null }>();
  const latest = useRef(project);
  latest.current = project;
  const chosen = chosenIn(project);
  const own = saving ? saving.level : chosen.own;
  const except = exceptLine(project, standard, now);
  const checked = useContext(Checked);
  const there = useContext(Connected);
  const lead = leading(chosen, standard);
  /** Why no agent would approve anything here for now, where that is so. */
  const nobody =
    lead === undefined ? connectedLine(["delegated"], checked) : leadWords(lead, there);
  const choices = [
    { value: null, name: "Same as my other projects", means: sameMeans(standard) },
    ...levels.map((one) => (one.value === "delegated" && nobody ? { ...one, means: nobody } : one)),
  ];
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>("[aria-checked=true]")?.focus();
  }, [open]);

  const line = { id: `level:${project.id}`, projectId: project.id };
  const desk = () => ({ standard, now: new Date(), send: sends.send.bind(sends) });
  /** Runs one save, with the choice shown as it will be. */
  async function run(level: ReviewLevel | null, go: () => Promise<Picked>) {
    save({ level });
    const going = go();
    answers.waitFor(
      going.then(
        ({ ok }) => ok,
        () => false,
      ),
    );
    try {
      return await going;
    } finally {
      save(undefined);
    }
  }
  async function choose(level: ReviewLevel | null) {
    const before = chosenIn(latest.current).own;
    if (level === before) return;
    const none = applying({ ...chosen, own: level }, standard) === "delegated" ? nobody : undefined;
    const went = await run(level, () => pickLevel(latest.current, level, desk(), none));
    const { ok, text, again, project: saved } = went;
    answers.say({
      ...{ ...line, text },
      ...(ok ? { undo: () => back(level, before, saved) } : {}),
      ...(again ? { again: () => void choose(level) } : {}),
    });
  }
  /** `saved` is the project as the choice left it, which the page may not have yet. */
  const back = (picked: ReviewLevel | null, before: ReviewLevel | null, saved: Project) =>
    answers.goBack(line, () => {
      const is = saved.revision > latest.current.revision ? saved : latest.current;
      return run(before, () => unpickLevel(is, picked, before, desk()));
    });

  function keys(e: KeyboardEvent) {
    // The browser goes on from the button, to what is beside it.
    if (e.key === "Tab") return pick(() => {});
    const all = [...(menu.current?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = {
      ArrowDown: (at + 1) % all.length,
      ArrowUp: (Math.max(at, 0) - 1 + all.length) % all.length,
      ...{ Home: 0, End: all.length - 1 },
    }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    all[to]?.focus();
  }
  return (
    <div className="approval">
      <span className="top-label" id={`${id}-label`}>
        Approval
      </span>
      <div className="approval-box" ref={box}>
        <button
          type="button"
          ref={toggle}
          className="approval-pick"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={`${id}-menu`}
          aria-labelledby={`${id}-label ${id}-value`}
          aria-describedby={except ? `${id}-except` : undefined}
          aria-disabled={saving ? true : undefined}
          onClick={() => saving || setOpen(!open)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowDown" || saving) return;
            e.preventDefault();
            setOpen(true);
          }}
        >
          <span id={`${id}-value`}>{levelPicks[applying({ ...chosen, own }, standard)].name}</span>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
        <div className="popup approval-menu" hidden={!open}>
          <p id={`${id}-ask`}>{levelAsk}</p>
          <div
            role="menu"
            tabIndex={-1}
            id={`${id}-menu`}
            aria-labelledby={`${id}-ask`}
            ref={menu}
            onKeyDown={keys}
          >
            {choices.map(({ value, name, means }) => {
              const one = `${id}-${value}`;
              return (
                <button
                  key={one}
                  type="button"
                  role="menuitemradio"
                  tabIndex={-1}
                  aria-checked={own === value}
                  aria-labelledby={one}
                  aria-describedby={`${one}-means`}
                  onClick={firstClick(() => pick(() => void choose(value)))}
                >
                  <Check size={16} aria-hidden="true" />
                  <span>
                    <b id={one}>{name}</b>
                    <small id={`${one}-means`}>{short(means)}</small>
                  </span>
                </button>
              );
            })}
            <hr />
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              aria-haspopup="dialog"
              onClick={() => pick(() => showMore(true))}
            >
              More options…
            </button>
          </div>
        </div>
      </div>
      {except && (
        <small className="approval-except" id={`${id}-except`}>
          {except}
        </small>
      )}
      {more && (
        <LevelsDialog
          project={project}
          standard={standard}
          update={update}
          close={() => showMore(false)}
        />
      )}
    </div>
  );
}
