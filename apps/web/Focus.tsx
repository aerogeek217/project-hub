import { useContext, useMemo } from "react";
import type { Project } from "../../packages/contracts";
import type { Participant } from "../../packages/contracts/work";
import { type Area, type Focus as FocusData, focus, initials } from "../../packages/core/focus";
import { Config, Mark } from "./Settings";

export function useFocus(project: Project): FocusData {
  const prefs = useContext(Config);
  return useMemo(() => {
    const order = prefs.priorities.map((r) => r.id);
    const rank = (id: string) => {
      const i = order.indexOf(id);
      return i < 0 ? order.length : i;
    };
    return focus(project, rank);
  }, [project, prefs]);
}

/** Agents are squares, people are circles. The name is always in the label. */
export function Avatar({ who, queued }: { who: Participant | null; queued?: boolean }) {
  if (!who) return null;
  const agent = who.kind === "Agent";
  return (
    <span
      className={`who ${agent ? "agent" : "person"}${queued ? " queued" : ""}`}
      title={`${who.name} · ${agent ? "agent" : "person"}`}
      role="img"
      aria-label={`${who.name}, ${agent ? "agent" : "person"}`}
    >
      {initials(who.name)}
    </span>
  );
}

/** Done, in work and planned as one bar. Counts are also given as text. */
export function StageBar({ area }: { area: Pick<Area, "counts"> }) {
  const { done, inWork, planned } = area.counts;
  return (
    <span className="stagebar" aria-hidden="true">
      {done > 0 && <span className="done" style={{ flex: done }} />}
      {inWork > 0 && <span className="doing" style={{ flex: inWork }} />}
      {planned > 0 && <span className="planned" style={{ flex: planned }} />}
    </span>
  );
}

export function status(area: Area) {
  const c = area.current;
  if (c?.waiting)
    return { text: `Waiting on ${c.item.reviewer?.name ?? "you"}`, tone: "wait" as const };
  if (c?.who)
    return { text: `${c.who.kind === "Agent" ? "Working" : "Claimed"} · ${c.who.name}`, tone: "" };
  const parts = [
    area.blocked && `${area.blocked} blocked`,
    area.counts.planned && `${area.counts.planned} planned`,
    area.counts.done && `${area.counts.done} done`,
  ].filter(Boolean);
  return { text: parts.join(" · ") || "Empty", tone: area.blocked ? ("blocked" as const) : "" };
}

function Tile({ area, open }: { area: Area; open?: (id: string) => void }) {
  const s = status(area);
  const total = area.counts.done + area.counts.inWork + area.counts.planned;
  const body = (
    <>
      <span className="tile-head">
        <b>{area.title}</b>
        <Avatar who={area.current?.who ?? null} />
      </span>
      <StageBar area={area} />
      <span className={area.current ? "now" : "now quiet"}>
        {area.current ? area.current.item.title : "Nothing in work"}
      </span>
      <small className={`tile-status ${s.tone}`}>
        {s.text}
        <span className="sr-only">
          {` · ${area.counts.done} of ${total} done, ${area.counts.inWork} in work, ${area.counts.planned} planned`}
        </span>
      </small>
    </>
  );
  const className = `tile${area.current?.waiting ? " waiting" : ""}`;
  return open ? (
    <button type="button" className={className} onClick={() => open(area.id)}>
      {body}
    </button>
  ) : (
    <div className={className}>{body}</div>
  );
}

export function Legend({ data }: { data: FocusData }) {
  return (
    <div className="legend">
      <span>
        <i className="done" />
        Done
      </span>
      <span>
        <i className="doing" />
        In work
      </span>
      <span>
        <i className="planned" />
        Planned
      </span>
      <span className="tally">
        {data.done} of {data.total} done
      </span>
    </div>
  );
}

export function NextUp({ data }: { data: FocusData }) {
  const areaTitle = new Map<string, string>();
  for (const a of data.areas) for (const i of a.items) areaTitle.set(i.id, a.title);
  return (
    <section aria-labelledby="next-up">
      <h3 id="next-up">Next up</h3>
      {data.nextUp.length ? (
        <ol className="next-up">
          {data.nextUp.map((item) => (
            <li key={item.id}>
              <span>{item.title}</span>
              {item.assignee ? (
                <Avatar who={item.assignee} queued />
              ) : (
                <small>{areaTitle.get(item.id)}</small>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="quiet">Nothing planned in Now or Next.</p>
      )}
    </section>
  );
}

export function Ideas({ data }: { data: FocusData }) {
  return (
    <section aria-labelledby="focus-ideas">
      <h3 id="focus-ideas">Ideas</h3>
      {data.ideas.length ? (
        <ul className="idea-chips">
          {data.ideas.map((item) => (
            <li key={item.id}>{item.title}</li>
          ))}
        </ul>
      ) : (
        <p className="quiet">Items in the Later lane appear here.</p>
      )}
    </section>
  );
}

export function FocusView({
  project,
  open,
  children,
}: {
  project: Project;
  open?: (id: string) => void;
  children?: React.ReactNode;
}) {
  const data = useFocus(project);
  const prefs = useContext(Config);
  return (
    <div className="focus">
      <div className="focus-main">
        <div className="resume">
          <small className="classification">
            <span>
              <Mark rows={prefs.statuses} id={project.status} />
            </span>
          </small>
          <p>{project.brief || "No status brief yet."}</p>
          {project.nextAction && (
            <p>
              <b>Next action</b> {project.nextAction}
            </p>
          )}
        </div>
        {data.areas.length ? (
          <>
            <Legend data={data} />
            <div className="tiles">
              {data.areas.map((area) => (
                <Tile key={area.id} area={area} open={open} />
              ))}
            </div>
          </>
        ) : (
          <div className="empty">
            <h3>No work yet</h3>
            Group work into areas by creating epics in Work. Issues under an epic appear in its
            area.
          </div>
        )}
      </div>
      <aside className="focus-side" aria-label="Next up and ideas">
        <NextUp data={data} />
        <Ideas data={data} />
        {children}
      </aside>
    </div>
  );
}
