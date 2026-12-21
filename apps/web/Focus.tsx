import { ChevronDown, ChevronUp } from "lucide-react";
import { useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Item, Participant, WorkInput } from "../../packages/contracts/work";
import {
  type AddAs,
  type Area,
  bucket,
  buckets,
  type Focus as FocusData,
  focus,
  initials,
  quickAdd,
  reorder,
  reviewerName,
  waiting,
} from "../../packages/core/focus";
import { itemKeys } from "../../packages/core/keys";
import { blockedBy, workspace } from "../../packages/core/work";
import { load, submitWork } from "./catalog";
import { SessionsPanel, useHolds } from "./Harness";
import { Markdown } from "./Markdown";
import { Config, Mark } from "./Settings";
import { messages } from "./Workspace";

export function useFocus(project: Project): FocusData {
  const prefs = useContext(Config);
  const holds = useHolds(project.id);
  return useMemo(() => {
    const order = prefs.priorities.map((r) => r.id);
    const rank = (id: string) => {
      const i = order.indexOf(id);
      return i < 0 ? order.length : i;
    };
    return focus(project, rank, new Date(), holds);
  }, [project, prefs, holds]);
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
  // A harness session's state is shown as its source reported it (ADR 0028).
  if (c?.session)
    return {
      text: `${c.session.text} · ${c.session.name}`,
      tone: c.waiting ? ("wait" as const) : "",
    };
  if (c?.waiting) return { text: `Waiting on ${reviewerName(c.item)}`, tone: "wait" as const };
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
    <button type="button" className={className} data-area={area.id} onClick={() => open(area.id)}>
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

/** Send one work action from Focus; a failure shows Reload work like the Work tab. */
function useAct(project: Project, update: (p: Project) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function act(action: WorkInput) {
    setBusy(true);
    const result = await submitWork(project, action);
    setBusy(false);
    if (!result.ok) {
      setError(messages[result.reason]);
      return false;
    }
    update(result.project);
    setError("");
    return true;
  }
  const alert = error ? (
    <p role="alert" className="focus-alert">
      {error}{" "}
      <button
        type="button"
        className="text-link"
        onClick={async () => {
          try {
            const p = (await load()).find((row) => row.id === project.id);
            if (!p) throw Error();
            update(p);
            setError("");
          } catch {
            setError(messages.storage);
          }
        }}
      >
        Reload work
      </button>
    </p>
  ) : null;
  return { act, busy, alert };
}
type Act = ReturnType<typeof useAct>;

export function NextUp({
  data,
  keys,
  work,
}: {
  data: FocusData;
  keys: Map<string, string>;
  work?: Act;
}) {
  const areaTitle = new Map<string, string>();
  for (const a of data.areas) for (const i of a.items) areaTitle.set(i.id, a.title);
  const ids = data.nextUp.map((i) => i.id);
  const [dragged, setDragged] = useState<string>();
  // Record the order shown, so reordering never changes priority (ADR 0027).
  const move = (order: string[]) => {
    if (work && order.join() !== ids.join()) void work.act({ type: "order", ids: order });
  };
  return (
    <section aria-labelledby="next-up">
      <h3 id="next-up">Next up</h3>
      {data.nextUp.length ? (
        <ol className="next-up">
          {data.nextUp.map((item, index) => (
            <li
              key={item.id}
              draggable={!!work && !work.busy}
              className={dragged === item.id ? "dragging" : undefined}
              onDragStart={(e) => {
                setDragged(item.id);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragEnd={() => setDragged(undefined)}
              onDragOver={(e) => {
                if (dragged) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragged) move(reorder(ids, dragged, index - ids.indexOf(dragged)));
                setDragged(undefined);
              }}
            >
              <span className="next-main">
                <span>{item.title}</span>
                <small>
                  <span className="key">{keys.get(item.id)}</span> · {areaTitle.get(item.id)}
                </small>
              </span>
              {item.assignee && <Avatar who={item.assignee} queued />}
              {work && (
                <span className="move">
                  <button
                    type="button"
                    aria-label={`Move ${item.title} up`}
                    disabled={work.busy || index === 0}
                    onClick={() => move(reorder(ids, item.id, -1))}
                  >
                    <ChevronUp size={14} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${item.title} down`}
                    disabled={work.busy || index === ids.length - 1}
                    onClick={() => move(reorder(ids, item.id, 1))}
                  >
                    <ChevronDown size={14} />
                  </button>
                </span>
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

export function Ideas({
  data,
  keys,
  work,
}: {
  data: FocusData;
  keys: Map<string, string>;
  work?: Act;
}) {
  const open = data.suggestions;
  return (
    <section aria-labelledby="focus-ideas">
      <h3 id="focus-ideas">
        Ideas
        {open.length > 0 && <span className="review-count">{open.length} to review</span>}
      </h3>
      {open.length > 0 && (
        <ul className="suggestions" aria-label="Suggested by agents">
          {open.map((item) => (
            <li key={item.id}>
              <Avatar who={item.creator ?? null} />
              <span className="next-main">
                <span>{item.title}</span>
                <small>
                  <span className="key">{keys.get(item.id)}</span> · from{" "}
                  {item.creator?.name ?? "an agent"}
                </small>
              </span>
              {work && (
                <span className="decide">
                  <button
                    type="button"
                    className="soft"
                    aria-label={`Accept ${item.title}`}
                    disabled={work.busy}
                    onClick={() => void work.act({ type: "accept", id: item.id })}
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    className="text-link"
                    aria-label={`Dismiss ${item.title}`}
                    disabled={work.busy}
                    onClick={() => void work.act({ type: "dismiss", id: item.id })}
                  >
                    Dismiss
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {data.ideas.length ? (
        <ul className="idea-chips">
          {data.ideas.map((item) => (
            <li key={item.id}>{item.title}</li>
          ))}
        </ul>
      ) : (
        !open.length && <p className="quiet">Items in the Later lane appear here.</p>
      )}
      {data.dismissed > 0 && (
        <p className="quiet dismissed-note">{data.dismissed} dismissed · find them in Work</p>
      )}
    </section>
  );
}

/** One work item as a row: title, holder and the marks that need attention. */
function ItemRow({
  item,
  items,
  keys,
  openItem,
}: {
  item: Item;
  items: Map<string, Item>;
  keys: Map<string, string>;
  openItem?: (id: string) => void;
}) {
  const wait = waiting(item);
  const blocked = item.stage !== "Done" && blockedBy(item, items).length > 0;
  const body = (
    <>
      <small className="key">{keys.get(item.id)}</small>
      <span>{item.title}</span>
      {wait && <small className="tile-status wait">Waiting on {reviewerName(item)}</small>}
      {blocked && <small className="tile-status blocked">Blocked</small>}
      <Avatar
        who={
          wait
            ? item.reviewer?.kind === "Human"
              ? item.reviewer
              : null
            : (item.worker ?? item.assignee)
        }
      />
    </>
  );
  return (
    <li>
      {openItem ? (
        <button type="button" className="item-row" onClick={() => openItem(item.id)}>
          {body}
        </button>
      ) : (
        <span className="item-row">{body}</span>
      )}
    </li>
  );
}

function AreaPanel({
  area,
  items,
  keys,
  close,
  openItem,
}: {
  area: Area;
  items: Map<string, Item>;
  keys: Map<string, string>;
  close: () => void;
  openItem?: (id: string) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const s = status(area);
  return (
    <section className="area-panel" aria-labelledby="open-area">
      <header>
        <h3 id="open-area" tabIndex={-1} ref={heading}>
          {area.title}
        </h3>
        <small className={`tile-status ${s.tone}`}>{s.text}</small>
        <button type="button" className="soft" onClick={close}>
          All areas
        </button>
      </header>
      <StageBar area={area} />
      <div className="area-buckets">
        {buckets.map((b) => {
          const list = area.items.filter((i) => bucket(i) === b.id);
          return (
            <section key={b.id} aria-label={`${area.title} · ${b.label}`}>
              <h4>
                {b.label} <span className="quiet">{list.length}</span>
              </h4>
              {list.length ? (
                <ul className="item-rows">
                  {list.map((item) => (
                    <ItemRow
                      key={item.id}
                      item={item}
                      items={items}
                      keys={keys}
                      openItem={openItem}
                    />
                  ))}
                </ul>
              ) : (
                <p className="quiet">None</p>
              )}
            </section>
          );
        })}
      </div>
    </section>
  );
}

/** Add an idea or planned issue without leaving Focus (ADR 0027). */
export function QuickAdd({
  project,
  area,
  update,
}: {
  project: Project;
  area: Area | null;
  update: (p: Project) => void;
}) {
  const id = useId();
  const [title, setTitle] = useState("");
  const [as, setAs] = useState<AddAs>("idea");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const scope = area?.epic ? area.title : "project";
  async function add() {
    const text = title.trim();
    if (!text) return;
    setBusy(true);
    const result = await submitWork(project, quickAdd(text, as, area));
    setBusy(false);
    if (!result.ok) {
      setDone("");
      setError(messages[result.reason]);
      return;
    }
    update(result.project);
    setTitle("");
    setError("");
    setDone(`Added ${text} to ${as === "idea" ? "Ideas" : "Planned"}.`);
  }
  return (
    <form
      className="quick-add"
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <label htmlFor={id}>Add to {scope}</label>
      <div className="quick-row">
        <input
          id={id}
          value={title}
          maxLength={160}
          autoComplete="off"
          onChange={(e) => setTitle(e.target.value)}
        />
        <button type="submit" className="primary" disabled={busy || !title.trim()}>
          Add
        </button>
      </div>
      <fieldset className="quick-as">
        <legend className="sr-only">Add as</legend>
        {(["idea", "planned"] as const).map((v) => (
          <label key={v}>
            <input type="radio" name={`${id}-as`} checked={as === v} onChange={() => setAs(v)} />
            {v === "idea" ? "Idea" : "Planned"}
          </label>
        ))}
      </fieldset>
      {error && (
        <p role="alert">
          {error}{" "}
          <button
            type="button"
            className="text-link"
            onClick={async () => {
              try {
                const p = (await load()).find((row) => row.id === project.id);
                if (!p) throw Error();
                update(p);
                setError("");
              } catch {
                setError(messages.storage);
              }
            }}
          >
            Reload work
          </button>
        </p>
      )}
      <p className="sr-only" role="status">
        {done}
      </p>
    </form>
  );
}

export function FocusView({
  project,
  area: openId,
  setArea,
  update,
  openItem,
}: {
  project: Project;
  area: string | null;
  setArea: (id: string | null) => void;
  update: (p: Project) => void;
  openItem?: (id: string) => void;
}) {
  const data = useFocus(project);
  const prefs = useContext(Config);
  const { items } = useMemo(() => workspace(project), [project]);
  const keys = useMemo(() => itemKeys(project), [project]);
  const work = useAct(project, update);
  const area = data.areas.find((a) => a.id === openId) ?? null;
  const tiles = useRef<HTMLDivElement>(null);
  const [restore, setRestore] = useState<string | null>(null);
  useEffect(() => {
    if (!restore || area) return;
    tiles.current?.querySelector<HTMLElement>(`[data-area="${CSS.escape(restore)}"]`)?.focus();
    setRestore(null);
  }, [restore, area]);
  const close = () => {
    setRestore(openId);
    setArea(null);
  };
  // Escape closes an open area before going Back, like focused help (UX_SPEC).
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!area) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [area]);
  return (
    <div className="focus">
      <div className="focus-main">
        <div className="resume">
          <small className="classification">
            <span>
              <Mark rows={prefs.statuses} id={project.status} />
            </span>
          </small>
          {project.brief ? (
            <Markdown className="brief" text={project.brief} />
          ) : (
            <p>No status brief yet.</p>
          )}
          {project.nextAction && (
            <p>
              <b>Next action</b> <Markdown inline text={project.nextAction} />
            </p>
          )}
        </div>
        {data.areas.length ? (
          <>
            <Legend data={data} />
            {area ? (
              <>
                <nav className="area-strip" aria-label="Other areas">
                  {data.areas
                    .filter((a) => a.id !== area.id)
                    .map((a) => (
                      <button key={a.id} type="button" onClick={() => setArea(a.id)}>
                        <b>{a.title}</b>
                        <StageBar area={a} />
                      </button>
                    ))}
                </nav>
                <AreaPanel
                  area={area}
                  items={items}
                  keys={keys}
                  close={close}
                  openItem={openItem}
                />
              </>
            ) : (
              <div className="tiles" ref={tiles}>
                {data.areas.map((a) => (
                  <Tile key={a.id} area={a} open={setArea} />
                ))}
              </div>
            )}
          </>
        ) : (
          <div className="empty">
            <h3>No work yet</h3>
            Group work into areas by creating epics in Work. Issues under an epic appear in its
            area. Add ideas here.
          </div>
        )}
      </div>
      <aside className="focus-side" aria-label="Add, next up and ideas">
        <SessionsPanel holds={data.sessions} keys={keys} openItem={openItem} />
        <QuickAdd project={project} area={area} update={update} />
        {work.alert}
        <NextUp data={data} keys={keys} work={work} />
        <Ideas data={data} keys={keys} work={work} />
      </aside>
    </div>
  );
}

/** Areas against Ideas, Planned, In work and Done (ADR 0027). */
export function PlanView({
  project,
  openArea,
  openItem,
}: {
  project: Project;
  openArea: (id: string) => void;
  openItem?: (id: string) => void;
}) {
  const data = useFocus(project);
  const { items } = useMemo(() => workspace(project), [project]);
  const keys = useMemo(() => itemKeys(project), [project]);
  const limit = 5;
  if (!data.areas.length)
    return (
      <div className="focus-main">
        <div className="empty">
          <h3>No work yet</h3>
          Plan compares areas once work exists. Create epics in Work or add ideas in Focus.
        </div>
      </div>
    );
  return (
    <div className="focus-main plan-wrap">
      <table className="plan">
        <caption className="sr-only">Areas by stage</caption>
        <thead>
          <tr>
            <th scope="col">Area</th>
            {buckets.map((b) => (
              <th key={b.id} scope="col">
                {b.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.areas.map((a) => (
            <tr key={a.id}>
              <th scope="row">
                <button type="button" className="text-link" onClick={() => openArea(a.id)}>
                  {a.title}
                </button>
                <StageBar area={a} />
              </th>
              {buckets.map((b) => {
                const list = a.items.filter((i) => bucket(i) === b.id);
                return (
                  <td key={b.id} data-label={b.label}>
                    <ul className="item-rows">
                      {list.slice(0, limit).map((item) => (
                        <ItemRow
                          key={item.id}
                          item={item}
                          items={items}
                          keys={keys}
                          openItem={openItem}
                        />
                      ))}
                    </ul>
                    {list.length > limit && (
                      <button type="button" className="text-link" onClick={() => openArea(a.id)}>
                        {list.length - limit} more
                      </button>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
