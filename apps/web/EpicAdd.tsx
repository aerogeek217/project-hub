import { Plus, X } from "lucide-react";
import { type RefObject, useId, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { addIssue, type Found, findFor } from "../../packages/core/epicPage";
import { itWords } from "../../packages/core/issueChanges";
import { undoReport } from "../../packages/core/report";
import type { Sends } from "../../packages/core/sends";
import { nameOf } from "../../packages/core/triagePage";
import { useAnswerDesk } from "./Answers";
import { useKept } from "./DiscussionForm";
import { useEpicsDesk } from "./Epics";
import { Said } from "./Said";
import { lineOf } from "./useSaving";

/**
 * Adds issues to an epic one after another: a title and Enter (B152). What is typed also finds an
 * issue that is there already, by its number or by words of its title, and moves that here instead.
 */
export function EpicAdd({
  project: p,
  epic,
  now,
  sendsFor,
  open,
  setOpen,
  field,
}: {
  project: Project;
  epic: string;
  now: number;
  sendsFor: (p: Project) => Sends;
  open: boolean;
  setOpen: (open: boolean) => void;
  field: RefObject<HTMLInputElement | null>;
}) {
  const id = useId();
  const { change } = useEpicsDesk();
  const { say, waitFor } = useAnswerDesk();
  const [typed, type] = useKept(`epic:${p.id}:${epic}:add`, "");
  /** The one the arrows marked, by its row. None is the new issue. */
  const [marked, mark] = useState<string>();
  const [said, tell] = useState<{ text: string; alert?: true }>({ text: "" });
  const button = useRef<HTMLButtonElement>(null);
  const { exact, found } = useMemo(
    () => (open ? findFor(p, epic, typed, now) : { found: [] }),
    [open, p, epic, typed, now],
  );
  const rows = exact ? [exact] : found;
  const at = exact ? 0 : rows.findIndex(({ row }) => row.id === marked);
  const picked = rows[at];
  function done(text: string, alert?: true) {
    tell({ text, ...(alert ? { alert } : {}) });
  }
  async function add(title: string) {
    type("");
    done("");
    const going = addIssue(sendsFor(p), p, epic, title);
    waitFor(going.then(({ ok }) => ok));
    const made = await going;
    if (!made.ok || !made.id) {
      // What they typed is there to be sent again, but for something they have typed since.
      if (!field.current?.value) type(title);
      return done(made.text, true);
    }
    const { id: one, project } = made;
    const line = { ...lineOf(project, one), id: `added:${epic}` };
    const undo = async () => {
      say({ ...line, text: `Taking back ${nameOf(project, one)}…`, busy: true });
      const { text, again } = await undoReport(sendsFor(project), one);
      say({ ...line, text, ...(again ? { undo: () => void undo() } : {}) });
    };
    done(made.text);
    say({ ...line, text: made.text, undo: () => void undo() });
  }
  async function bring({ row, not }: Found) {
    if (not) return done(`${row.key} ${not}.`, true);
    type("");
    mark(undefined);
    done("");
    const made = await change(p, [row.item.id], { to: "epic", epic });
    if (made) done(made.text, made.ok ? undefined : true);
    if (made && !made.ok && !field.current?.value) type(typed);
  }
  function go() {
    const title = typed.trim();
    if (picked) void bring(picked);
    else if (title) void add(title);
  }
  function close() {
    setOpen(false);
    mark(undefined);
    done("");
    requestAnimationFrame(() => button.current?.focus());
  }
  if (!open)
    return (
      <button type="button" className="epic-add-open" ref={button} onClick={() => setOpen(true)}>
        <Plus size={16} aria-hidden="true" /> Add an issue
      </button>
    );
  return (
    <form
      className="epic-add"
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}
    >
      <Plus size={16} aria-hidden="true" />
      <input
        ref={field}
        // biome-ignore lint/a11y/noAutofocus: they have just asked for it
        autoFocus
        role="combobox"
        aria-label="Title of a new issue, or the number of one that's there"
        aria-expanded={rows.length > 0}
        aria-controls={`${id}-found`}
        aria-activedescendant={at < 0 ? undefined : `${id}-${at}`}
        aria-autocomplete="list"
        aria-describedby={`${id}-said`}
        autoComplete="off"
        placeholder="Title, or the number of an issue"
        maxLength={160}
        value={typed}
        onChange={(e) => {
          type(e.target.value);
          mark(undefined);
          if (said.text) done("");
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") {
            e.preventDefault();
            if (marked) mark(undefined);
            else close();
          } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && rows.length && !exact) {
            e.preventDefault();
            // Above the first and below the last is the new issue, which is what is typed.
            const step = e.key === "ArrowDown" ? 1 : -1;
            const next = ((at + 1 + step + rows.length + 1) % (rows.length + 1)) - 1;
            mark(rows[next]?.row.id);
          }
        }}
      />
      <button type="submit" className="soft" aria-disabled={!typed.trim() || undefined}>
        {picked ? "Move here" : "Add"}
      </button>
      <button type="button" className="epic-x" aria-label="Close this line" onClick={close}>
        <X size={16} aria-hidden="true" />
      </button>
      {rows.length > 0 && (
        <div className="epic-found">
          <p>{exact ? "This one is there already:" : "There already. Move one here instead?"}</p>
          <div role="listbox" id={`${id}-found`} aria-label="Issues that are there already">
            {rows.map((one, i) => (
              <button
                key={one.row.id}
                id={`${id}-${i}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={i === at}
                aria-disabled={!!one.not || undefined}
                onClick={() => {
                  field.current?.focus();
                  void bring(one);
                }}
              >
                <span className="key">{one.row.key}</span> <bdi>{one.row.item.title}</bdi>
                <small>
                  {one.not ? (
                    itWords(one.not)
                  ) : one.row.epic ? (
                    <>
                      In <bdi>{one.row.epic.title}</bdi>
                    </>
                  ) : (
                    "Not in an epic"
                  )}
                </small>
              </button>
            ))}
          </div>
        </div>
      )}
      <p
        id={`${id}-said`}
        className="epic-added"
        role={said.alert ? "alert" : "status"}
        data-alert={said.alert}
      >
        <Said text={said.text} />
      </p>
    </form>
  );
}
