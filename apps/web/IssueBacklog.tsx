import { ArrowDown, ArrowUp } from "lucide-react";
import { type DragEvent, type RefObject, useContext, useState } from "react";
import type { Project } from "../../packages/contracts";
import { display } from "../../packages/contracts/preferences";
import type { Backlog, BacklogGroup } from "../../packages/core/backlog";
import { barWords, laterWords } from "../../packages/core/backlog";
import type { IssueRow } from "../../packages/core/issuesPage";
import { pictureId } from "../../packages/core/picture";
import { scopeRequired } from "../../packages/core/work";
import { useAct } from "./Focus";
import { focusRow } from "./focusRow";
import { Groomed } from "./Groomed";
import { DueNote, type Opens, PickIssue } from "./IssueList";
import type { IssueMoves } from "./IssueMoves";
import { IssueSign } from "./IssueSign";
import { Config } from "./Settings";
import { ProjectDot } from "./TopBar";
import { useFollow } from "./useFollow";

export const nothingNext =
  "There's nothing to take next. Use New issue at the top to plan something.";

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
  project: Project;
  /** The same as it is now, which a write goes by. */
  latest: Project;
  update: (p: Project) => void;
  several: boolean;
}) {
  const work = useAct(latest, update);
  const asked = scopeRequired(project);
  return (
    <>
      {work.alert}
      <Groomed project={project} latest={latest} work={work} />
      {(asked || !several) && (
        <label
          className="issue-files"
          title="An agent can't start an issue here before it has said."
        >
          <input
            type="checkbox"
            checked={asked}
            disabled={work.busy}
            onChange={(e) => void work.act({ type: "scope", required: e.target.checked })}
          />
          Ask which files an issue changes
        </label>
      )}
    </>
  );
}

function Group({
  group: { project, rows, ids, later, still },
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
  ...opens
}: Props & { group: BacklogGroup; several: boolean }) {
  const { priorities, review } = useContext(Config);
  const follow = useFollow(box);
  /** Where what is dragged would land: before this one, or at the end. */
  const [over, setOver] = useState<{ before: string | undefined }>();
  const mine = held?.project.id === project.id ? held : undefined;
  const place = (row: IssueRow, before: string | undefined) =>
    moves.place(today(project), row.item.id, before);
  const drop = (e: DragEvent) => {
    e.preventDefault();
    if (mine && over && over.before !== mine.item.id) void place(mine, over.before);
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
          <ProjectDot id={project.id} /> {title} <span>{ids.length}</span>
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
            const bar = barWords(row, { standard: review, now });
            const next = ids[i + 1];
            return (
              <li
                key={row.id}
                data-row={row.id}
                data-current={opens.isOpen(row) || undefined}
                data-held={mine?.id === row.id || undefined}
                data-over={
                  !mine || !over
                    ? undefined
                    : over.before === row.item.id
                      ? "before"
                      : over.before === next && i === rows.length - 1
                        ? "after"
                        : undefined
                }
                draggable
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
                  const before = e.clientY > top + height / 2 ? next : row.item.id;
                  if (!over || over.before !== before) setOver({ before });
                }}
              >
                <span className="issue-at">{i + 1}</span>
                <span className="issue-no">
                  <IssueSign row={row} />
                  <span className="key">{row.key}</span>
                </span>
                <div>
                  <PickIssue row={row} {...opens} />
                  {bar && <small data-tone={bar.wait && "wait"}>{bar.text}</small>}
                  <DueNote row={row} today={day} alone={!bar} />
                </div>
                <span className="issue-priority" data-top={row.priority === priorities[0]?.id}>
                  {display(priorities, row.priority)}
                </span>
                <span className="issue-arrows">
                  <button
                    type="button"
                    data-way="up"
                    aria-label={`Move ${row.item.title} up`}
                    title="Move up"
                    disabled={i === 0}
                    onClick={() =>
                      void follow(row.id, ["[data-way=up]", "[data-way=down]"], () =>
                        place(row, ids[i - 1]),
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
                    disabled={i === ids.length - 1}
                    onClick={() => {
                      // Below the last one that shows it would be out of sight.
                      if (i + 1 === rows.length) reach(project.id, i + 2);
                      void follow(row.id, ["[data-way=down]", "[data-way=up]"], () =>
                        place(row, ids[i + 2]),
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
        <p className="dim">{later.length ? "Nothing is ready to be taken next." : nothingNext}</p>
      )}
      {ids.length > rows.length && (
        <button
          type="button"
          className="issue-more"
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
              <li key={row.id} data-row={row.id} data-current={opens.isOpen(row) || undefined}>
                <span className="issue-no">
                  <IssueSign row={row} />
                  <span className="key">{row.key}</span>
                </span>
                <div>
                  <PickIssue row={row} {...opens} />
                  {row.waits && <small>{row.waits}</small>}
                </div>
                {!row.waits && (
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
      <Changes project={project} latest={today(project)} update={update} several={several} />
    </section>
  );
}
