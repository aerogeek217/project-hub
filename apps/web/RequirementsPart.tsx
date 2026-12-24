import { useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { type DetailsFrom, rowsNow, suggested } from "../../packages/core/detailsPage";
import type { Focus } from "../../packages/core/focus";
import { areaLine } from "../../packages/core/levelPage";
import { inWork } from "../../packages/core/project";
import {
  mapsRequirements,
  requirementNotes,
  requirementRows,
} from "../../packages/core/requirementPage";
import { requirements } from "../../packages/core/requirements";
import { workspace } from "../../packages/core/work";
import {
  NotesLine,
  RequirementForm,
  RequirementLine,
  RequirementPanel,
  spot,
  useSend,
} from "./Requirements";
import type { Navigation, Page } from "./Shell";

export type ProjectPageState = Extract<Page, { kind: "project" }>;

/**
 * What the owner wants of a project, by epic, with the chosen requirement or its form beside it
 * (B62, B134). What is open is part of the page, so Back keeps it, and Escape closes it first.
 */
export function RequirementsPart({
  project,
  data,
  drawn,
  page,
  nav,
  now,
  openItem,
  openPicture,
  toProposal,
  update,
}: {
  /** The newest, which what is open beside the list and every write are about. */
  project: Project;
  data: Focus;
  /** The state by which each row was put in its place, so that none moves under their hands. */
  drawn: DetailsFrom;
  page: ProjectPageState;
  nav: Navigation;
  now: number;
  openItem: (item: string) => void;
  /** The big picture of this project, where the issues are that belong to no epic. */
  openPicture: () => void;
  /** The Inbox, on what an agent proposes. */
  toProposal: (requirement: string) => void;
  update: (p: Project) => void;
}) {
  const send = useSend(project, update);
  // What is said of its work here is what the other pages say of it.
  const held = useMemo(
    () =>
      new Map(
        inWork(project, data.areas, now, data.sessions).map((r) => [
          r.item.id,
          { wait: r.wait, text: r.text },
        ]),
      ),
    [project, data, now],
  );
  const { project: had } = drawn;
  const rows = useMemo(
    () =>
      mapsRequirements(had)
        ? rowsNow(requirementRows(had, drawn.data.areas), requirementRows(project, data.areas))
        : [],
    [had, drawn.data.areas, project, data.areas],
  );
  // The line is there from the first on, and says how many there are now.
  const waiting = suggested(had).length ? suggested(project) : [];
  const notes = useMemo(() => requirementNotes(project), [project]);
  const [saved, setSaved] = useState("");
  const { write } = page;
  const { items, documents } = workspace(project);
  const view = page.requirement ? requirements(project).get(page.requirement) : undefined;
  const note = write?.note ? documents.get(write.note) : undefined;
  const entry = write?.entry ? items.get(write.entry) : undefined;
  const nextNote = write?.rest ? notes[notes.findIndex((n) => n.id === write.note) + 1] : undefined;
  /** What the owner came here for from another page, which Close leads back to. */
  const [came] = useState(page);
  const [restore, setRestore] = useState<string[] | null>(null);
  const choose = (
    pick: Pick<ProjectPageState, "requirement" | "write">,
    /** Where the focus goes, the first of these that is there. */
    ...to: string[]
  ) => {
    if (to.length) setRestore(to);
    nav.replace({ kind: "project", id: project.id, ...pick });
  };
  useEffect(() => {
    if (!restore) return;
    const target = restore
      .map((one) => document.querySelector<HTMLElement>(`[data-nav="${CSS.escape(one)}"]`))
      .find((found) => found);
    (target ?? document.querySelector<HTMLElement>("[data-page-focus]"))?.focus();
    setRestore(null);
  }, [restore]);
  /** Closes what is open, back to what it was opened from. */
  function clear() {
    const { requirement } = page;
    const back = requirement ? { requirement } : {};
    const from = nav.previous();
    const direct = write && !write.rest && write === came.write && from;
    if (direct && (from.kind !== "project" || from.view === "docs")) nav.back();
    else if (write)
      choose(
        back,
        requirement ? spot.edit(requirement) : write.note ? spot.notes : spot.add,
        spot.add,
      );
    else if (requirement) {
      const row = rows.find((r) =>
        [...r.open, ...r.folded].some((c) => c.view.record.id === requirement),
      );
      // Its chip can be folded away, or behind "3 more".
      choose({}, spot.chip(requirement), ...(row ? [spot.fold(row.id), `area:${row.id}`] : []));
    }
  }
  const clearRef = useRef(clear);
  clearRef.current = clear;
  const chosen = !!(page.requirement || write);
  useEffect(() => {
    if (!chosen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      if (document.querySelector("dialog[open], .issue-panel")) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, select, [contenteditable=true]")) return;
      e.preventDefault();
      clearRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [chosen]);
  /** An epic opens beside the page like any issue. What belongs to none is in the big picture. */
  function openArea(id: string) {
    const epic = data.areas.find((a) => a.id === id)?.epic;
    if (epic) openItem(epic.id);
    else openPicture();
  }
  return (
    <div className="project-map">
      <p className="req-head">
        <button
          type="button"
          className="soft"
          data-nav={spot.add}
          onClick={() => {
            setSaved("");
            choose({ write: {} });
          }}
        >
          Add requirement
        </button>
        {!rows.length && (
          <span className="quiet">
            Write down what this project has to do. Agents work towards it, and you check it.
          </span>
        )}
      </p>
      {!rows.length && waiting[0] && (
        <p className="req-waiting">
          {waiting.length === 1
            ? "An agent suggested one, which waits in your Inbox."
            : `Agents suggested ${waiting.length}, which wait in your Inbox.`}{" "}
          <button
            type="button"
            className="text-link"
            data-nav="req-waiting"
            onClick={() => waiting[0] && toProposal(waiting[0])}
          >
            Go to your Inbox
          </button>
        </p>
      )}
      <div className="map">
        <div className="map-main">
          {rows.length > 0 && (
            <ul className="map-rows">
              {rows.map((row) => (
                <RequirementLine
                  key={row.id}
                  row={row}
                  checks={areaLine(project, row.id)}
                  chosen={view?.record.id}
                  choose={(id) => (id ? choose({ requirement: id }) : clear())}
                  openArea={() => openArea(row.id)}
                />
              ))}
            </ul>
          )}
          <NotesLine
            notes={requirementNotes(had).length ? notes : []}
            open={() => {
              setSaved("");
              choose({ write: { note: notes[0]?.id, rest: true } });
            }}
          />
        </div>
        {chosen && (view || write) && (
          <aside className="map-detail" aria-label="Selected">
            {write && (view || !page.requirement) ? (
              <RequirementForm
                key={`${page.requirement ?? "new"}:${write.change ?? ""}:${write.note ?? write.entry ?? ""}`}
                project={project}
                form={view ? { view, change: write.change } : { note, entry, capability: null }}
                epics={data.areas.flatMap((a) => a.epic ?? [])}
                send={send}
                before={write.rest ? saved : undefined}
                saved={(id, text) => {
                  setSaved(text);
                  if (nextNote) choose({ write: { note: nextNote.id, rest: true } });
                  else choose({ requirement: id });
                }}
                skip={
                  nextNote &&
                  (() => {
                    setSaved("");
                    choose({ write: { note: nextNote.id, rest: true } });
                  })
                }
                cancel={clear}
                readNote={(id) =>
                  nav.go({ kind: "project", id: project.id, view: "docs", note: id })
                }
              />
            ) : (
              view && (
                <RequirementPanel
                  key={view.record.id}
                  project={project}
                  view={view}
                  held={held}
                  now={now}
                  send={send}
                  close={clear}
                  openWork={openItem}
                  edit={() => choose({ requirement: view.record.id, write: {} })}
                  toProposal={() => toProposal(view.record.id)}
                />
              )
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
