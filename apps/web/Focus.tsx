import { ChevronDown, ChevronUp } from "lucide-react";
import {
  type Dispatch,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  type SetStateAction,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import type { Item, Participant, WorkInput } from "../../packages/contracts/work";
import {
  type AddAs,
  type Area,
  awaitingDecision,
  bucket,
  buckets,
  type Focus as FocusData,
  focus,
  holdText,
  holdWords,
  inAgentReview,
  initials,
  onHold,
  quickAdd,
  reorder,
  returnedWords,
  reviewText,
  waiting,
} from "../../packages/core/focus";
import { itemKeys } from "../../packages/core/keys";
import { blockedBy, workspace } from "../../packages/core/work";
import { load, submitWork } from "./catalog";
import { useHolds } from "./Harness";
import { HoldMark } from "./Hold";
import { Config } from "./Settings";
import { messages } from "./Workspace";

/**
 * A press on an answer. When one goes, the next can slide under the pointer, and the second
 * half of a double-click would answer that one unread. So only the first click counts.
 */
export const firstClick = (press: () => void) => (e: MouseEvent) => {
  if (e.detail <= 1) press();
};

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
  if (c?.waiting) return { text: reviewText(c.item), tone: "wait" as const };
  // The owner's hold comes before who works on it, which a hold does not stop (B70).
  if (c && onHold(c.item))
    return { text: c.who ? `${holdWords} · ${c.who.name}` : holdWords, tone: "held" as const };
  // An agent's review, such as a coordinator's, waits on nobody: plain text, never amber.
  if (c && inAgentReview(c.item)) return { text: reviewText(c.item), tone: "" };
  // Sent back for corrections: nobody works on it until it is claimed again (B73).
  if (c?.returned)
    return { text: c.who ? `${returnedWords} · ${c.who.name}` : returnedWords, tone: "" };
  if (c?.who)
    return { text: `${c.who.kind === "Agent" ? "Working" : "Claimed"} · ${c.who.name}`, tone: "" };
  const parts = [
    area.blocked && `${area.blocked} blocked`,
    area.counts.planned && `${area.counts.planned} planned`,
    area.counts.done && `${area.counts.done} done`,
  ].filter(Boolean);
  return { text: parts.join(" · ") || "Empty", tone: area.blocked ? ("blocked" as const) : "" };
}

/** Send one work action from the project page; a failure shows Reload work like All work. */
export function useAct(project: Project, update: (p: Project) => void) {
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
export type Act = ReturnType<typeof useAct>;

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
    <section className="next-up-section" aria-labelledby="next-up">
      <h2 id="next-up">Up next</h2>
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
                  <HoldMark hold={holdText(item)} title={item.hold} />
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

/**
 * What agents bring the owner to accept or not: requirements they propose (B62),
 * then their ideas (ADR 0027), split out of Ideas (B58).
 */
export function Triage({
  data,
  keys,
  work,
  heading,
  proposals,
  proposed = 0,
  serves,
}: {
  data: FocusData;
  keys: Map<string, string>;
  work?: Act;
  /** Takes focus when the last proposal goes. */
  heading?: RefObject<HTMLHeadingElement | null>;
  /** The requirements agents propose, and how many. */
  proposals?: ReactNode;
  proposed?: number;
  /** The keys of the requirements an idea would serve once it is accepted. */
  serves?: (item: Item) => string;
}) {
  const open = data.suggestions;
  const waiting = open.length + proposed;
  return (
    <section
      className="project-triage"
      aria-labelledby="project-triage"
      data-wide={proposed > 0 || undefined}
    >
      <h2 id="project-triage" tabIndex={-1} ref={heading}>
        Triage
        {waiting > 0 && (
          <span className="review-count" data-tone="wait">
            {waiting} to review
          </span>
        )}
      </h2>
      {proposals}
      {open.length ? (
        <ul className="suggestions" aria-label="Suggested by agents">
          {open.map((item) => (
            <li key={item.id} data-nav={`triage:${item.id}`}>
              <Avatar who={item.creator ?? null} />
              <span className="next-main">
                <span>{item.title}</span>
                <small>
                  <span className="key">{keys.get(item.id)}</span> · from{" "}
                  {item.creator?.name ?? "an agent"}
                  {serves?.(item) && ` · for ${serves(item)}`}
                </small>
              </span>
              {work && (
                <span className="decide">
                  <button
                    type="button"
                    className="soft"
                    aria-label={`Accept ${item.title}`}
                    disabled={work.busy}
                    onClick={firstClick(() => void work.act({ type: "accept", id: item.id }))}
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    className="text-link"
                    aria-label={`Dismiss ${item.title}`}
                    disabled={work.busy}
                    onClick={firstClick(() => void work.act({ type: "dismiss", id: item.id }))}
                  >
                    Dismiss
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        !proposed && <p className="quiet">No agent ideas to review.</p>
      )}
      {data.dismissed > 0 && (
        <p className="quiet dismissed-note">{data.dismissed} dismissed · find them in All work</p>
      )}
    </section>
  );
}

/** Uncommitted ideas in the Later lane, as chips (ADR 0027). */
export function Ideas({ data }: { data: FocusData }) {
  return (
    <section aria-labelledby="project-ideas">
      <h2 id="project-ideas">Ideas</h2>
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
  // The owner's hold reads as held, never as waiting or in review (B70).
  const held = onHold(item);
  const body = (
    <>
      <small className="key">{keys.get(item.id)}</small>
      <span>{item.title}</span>
      {held && (
        <small className="tile-status held" title={item.hold}>
          {holdWords}
        </small>
      )}
      {wait && (
        <small className="tile-status wait" data-tone="wait">
          {reviewText(item)}
        </small>
      )}
      {inAgentReview(item) && !held && !wait && (
        <small className="tile-status">{reviewText(item)}</small>
      )}
      {blocked && <small className="tile-status blocked">Blocked</small>}
      <Avatar
        who={
          // A decision is the owner's alone, whoever the item names as reviewer (B60).
          wait
            ? item.reviewer?.kind === "Human" && !awaitingDecision(item)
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

export function AreaPanel({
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
        <h3 id="open-area" tabIndex={-1} ref={heading} data-initial-focus>
          {area.title}
        </h3>
        <small
          className={`tile-status ${s.tone}`}
          data-tone={s.tone === "wait" ? "wait" : undefined}
        >
          {s.text}
        </small>
        <button type="button" className="soft" onClick={close}>
          Close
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

/** What is in the quick-add box. The page keeps it, so it is still there after a look at a requirement. */
export type Adding = { title: string; as: AddAs };
/** Add an idea or planned issue without leaving the project page (ADR 0027). */
export function QuickAdd({
  project,
  area,
  update,
  adding: { title, as },
  set,
}: {
  project: Project;
  area: Area | null;
  update: (p: Project) => void;
  adding: Adding;
  set: Dispatch<SetStateAction<Adding>>;
}) {
  const id = useId();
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
    // What was typed since stays.
    set((now) => (now.title === title ? { ...now, title: "" } : now));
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
          onChange={(e) => set({ as, title: e.target.value })}
        />
        <button type="submit" className="primary" disabled={busy || !title.trim()}>
          Add
        </button>
      </div>
      <fieldset className="quick-as">
        <legend className="sr-only">Add as</legend>
        {(["idea", "planned"] as const).map((v) => (
          <label key={v}>
            <input
              type="radio"
              name={`${id}-as`}
              checked={as === v}
              onChange={() => set({ title, as: v })}
            />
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
          Plan compares areas once work exists. Create epics in All work or add ideas on the project
          page.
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
