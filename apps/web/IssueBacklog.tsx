import { ArrowDown, ArrowUp } from "lucide-react";
import { type DragEvent, type RefObject, useContext, useState } from "react";
import type { Project } from "../../packages/contracts";
import { display } from "../../packages/contracts/preferences";
import type { Backlog, BacklogGroup } from "../../packages/core/backlog";
import { afterThat, backlogIds, barWords, laterWords } from "../../packages/core/backlog";
import { goneWords, type IssueRow } from "../../packages/core/issuesPage";
import { pictureId } from "../../packages/core/picture";
import { scopeRequired } from "../../packages/core/work";
import { useAct } from "./Focus";
import { focusRow } from "./focusRow";
import { Groomed } from "./Groomed";
import { DueNote, EpicName, Note, type Opens, PickIssue } from "./IssueList";
import type { IssueMoves } from "./IssueMoves";
import { IssueSign } from "./IssueSign";
import { Config } from "./Settings";
import { ProjectDot } from "./TopBar";
import { useFollow } from "./useFollow";

export const nothingNext = "The backlog is empty. Use New issue at the top to plan something.";
export const nothingOfIt = "Nothing in the backlog fits this filter.";

type Props = {
  /** The page, where the focus follows a row that was moved. */
  box: RefObject<HTMLElement | null>;
  held: IssueRow | undefined;
  hold: (row: IssueRow | undefined) => void;
  /** The project as it is now, which a write goes by. */
  today: (p: Project) => Project;
  moves: IssueMoves;
  update: (p: Project) => void;
  now: number;
  /** Today, as due dates have it. */
  day: string;
  /** The epic that everything here is in, as the filters have it. */
  epic: string;
  /** Shows at least so many of one project's. */
  reach: (project: string, rows: number) => void;
} & Opens;
/**
 * What can be taken next, in the order agents take it (W21, B133). Each project has an order of its
 * own. A row goes elsewhere by dragging it, or by its arrows.
 */
export function IssueBacklog({
  backlog,
  several,
  ...props
}: Props & { backlog: Backlog; several: boolean }) {
  return (
    <div className="issue-backlog">
      {backlog.groups.map((group) => (
        <Group key={group.project.id} group={group} several={several} {...props} />
      ))}
      <span role="status" className="sr-only">
        {props.moves.said}
      </span>
    </div>
  );
}

/**
 * What a coordinator changed in a project, with the way back, and whether agents have to say which
 * files an issue changes before they start on it. Among several projects that is only there where
 * it is on, since it can be why nothing starts.
 */
function Changes({
  project,
  latest,
  update,
  several,
}: {
  /** As it was when everything was put in its place, so that no line comes or goes. */
  project: Project;
  /** The same as it is now, which a write goes by. */
  latest: Project;
  update: (p: Project) => void;
  several: boolean;
}) {
  const work = useAct(latest, update);
  const asked = scopeRequired(latest);
  return (
    <>
      {work.alert}
      <Groomed project={project} work={work} />
      {(scopeRequired(project) || !several) && (
        <label className="issue-files" title="Agents have to say it before they start.">
          <input
            type="checkbox"
            checked={asked}
            disabled={work.busy}
            onChange={() => void work.act(() => ({ type: "scope", required: !asked }))}
          />
          Ask which files an issue changes
        </label>
      )}
    </>
  );
}

function Group({
  group: { project, drawn, rows, ids, at: places, now: next = ids, count, later, still },
  several,
  box,
  held,
  hold,
  today,
  moves,
  update,
  now,
  day,
  reach,
  epic,
  ...opens
}: Props & { group: BacklogGroup; several: boolean }) {
  const { priorities, review } = useContext(Config);
  const follow = useFollow(box);
  /** Where what is dragged would land: before this one, or after the last of them. */
  const [over, setOver] = useState<{ before: string | undefined }>();
  const mine = held?.project.id === project.id ? held : undefined;
  const place = (row: IssueRow, before: string | undefined) =>
    moves.place(today(project), row.item.id, before);
  /** Right after one that shows, whatever stands between them and doesn't. */
  const placeAfter = (row: IssueRow, after: string) => {
    const p = today(project);
    const all = backlogIds(p, priorities, moves.placing.get(p.id));
    return place(row, afterThat(all, row.item.id, after));
  };
  const drop = (e: DragEvent) => {
    e.preventDefault();
    if (mine && over && over.before !== mine.item.id) {
      const last = next.filter((id) => id !== mine.item.id).at(-1);
      if (over.before || !last) void place(mine, over.before);
      else void placeAfter(mine, last);
    }
    hold(undefined);
    setOver(undefined);
  };
  const title = <bdi>{project.title}</bdi>;
  /** The first of those that don't show yet. */
  const first = pictureId(project, ids[rows.length] ?? "");
  return (
    <section aria-label={several ? project.title : "Backlog"}>
      {several && (
        <h2>
          <ProjectDot id={project.id} /> {title} <span>{count}</span>
        </h2>
      )}
      {still && <p className="dim">{still}</p>}
      {rows.length > 0 && (
        <ol
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(undefined);
          }}
          onDrop={drop}
        >
          {rows.map((row, i) => {
            const at = next.indexOf(row.item.id);
            const bar = at < 0 ? undefined : barWords(row, { standard: review, now });
            /** Those around it that are in the backlog now, which it goes before or after. */
            const above = at < 0 ? undefined : next[at - 1];
            const below = next.find((id) => ids.indexOf(id) > ids.indexOf(row.item.id));
            return (
              <li
                key={row.id}
                data-row={row.id}
                data-keeps
                data-current={opens.isOpen(row) || undefined}
                data-held={mine?.id === row.id || undefined}
                data-over={
                  !mine || !over
                    ? undefined
                    : over.before === row.item.id
                      ? "before"
                      : over.before === below && i === rows.length - 1
                        ? "after"
                        : undefined
                }
                draggable={at >= 0}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", row.item.title);
                  hold(row);
                }}
                onDragEnd={() => {
                  hold(undefined);
                  setOver(undefined);
                }}
                onDragOver={(e) => {
                  if (!mine) return;
                  e.preventDefault();
                  const { top, height } = e.currentTarget.getBoundingClientRect();
                  const before = at < 0 || e.clientY > top + height / 2 ? below : row.item.id;
                  if (!over || over.before !== before) setOver({ before });
                }}
              >
                <span className="issue-at">{places?.get(row.item.id) ?? i + 1}</span>
                <span className="issue-no">
                  <IssueSign row={row} />
                  <span className="key">{row.key}</span>
                </span>
                <div>
                  <PickIssue row={row} {...opens} />
                  {bar && <Note {...bar} />}
                  {row.gone && <Note text={goneWords} />}
                  {row.moved && <Note text={row.moved} />}
                  <DueNote row={row} today={day} alone={!bar && !row.moved} />
                </div>
                <EpicName row={row} of={epic} />
                <span className="issue-priority" data-top={row.priority === priorities[0]?.id}>
                  {display(priorities, row.priority)}
                </span>
                <span className="issue-arrows">
                  <button
                    type="button"
                    data-way="up"
                    aria-label={`Move ${row.item.title} up`}
                    title="Move up"
                    disabled={!above}
                    onClick={() =>
                      void follow(row.id, ["[data-way=up]", "[data-way=down]"], () =>
                        place(row, above),
                      )
                    }
                  >
                    <ArrowUp size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    data-way="down"
                    aria-label={`Move ${row.item.title} down`}
                    title="Move down"
                    disabled={at < 0 || !below}
                    onClick={() => {
                      // Below the last one that shows it would be out of sight.
                      if (i + 1 === rows.length) reach(project.id, i + 2);
                      void follow(row.id, ["[data-way=down]", "[data-way=up]"], () =>
                        placeAfter(row, below ?? row.item.id),
                      );
                    }}
                  >
                    <ArrowDown size={16} aria-hidden="true" />
                  </button>
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {!rows.length && (
        <p className="dim">
          {later.length ? "The backlog is empty until you put something in it." : nothingNext}
        </p>
      )}
      {ids.length > rows.length && (
        <button
          type="button"
          className="soft issue-more"
          onClick={() => focusRow(box, () => reach(project.id, Number.POSITIVE_INFINITY), first)}
        >
          Show all {ids.length}
        </button>
      )}
      {later.length > 0 && (
        <details>
          <summary>{laterWords(later.length, ids.length > 0)}</summary>
          <ul>
            {later.map((row) => (
              <li
                key={row.id}
                data-row={row.id}
                data-keeps
                data-current={opens.isOpen(row) || undefined}
              >
                <span className="issue-no">
                  <IssueSign row={row} />
                  <span className="key">{row.key}</span>
                </span>
                <div>
                  <PickIssue row={row} {...opens} />
                  {row.waits && <Note text={row.waits} />}
                  {row.gone && <Note text={goneWords} />}
                  {row.moved && <Note text={row.moved} />}
                </div>
                <EpicName row={row} of={epic} />
                {!row.waits && !row.gone && !row.moved && (
                  <button
                    type="button"
                    className="text-link"
                    aria-label={`Put ${row.item.title} in the backlog`}
                    onClick={() =>
                      void follow(
                        row.id,
                        ["[data-way=up]", "[data-way=down]", ".pick"],
                        async () => {
                          const at = await moves.plan(today(project), row.item.id);
                          if (at !== undefined) reach(project.id, at + 1);
                        },
                      )
                    }
                  >
                    Put in the backlog
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      <Changes project={drawn} latest={today(project)} update={update} several={several} />
    </section>
  );
}
