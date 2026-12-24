import { ChevronDown, ChevronUp } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Item, WorkInput } from "../../packages/contracts/work";
import {
  type Area,
  awaitingDecision,
  bucket,
  buckets,
  type Focus as FocusData,
  holdText,
  holdWords,
  inAgentReview,
  onHold,
  reorder,
  returnedWords,
  reviewText,
  waiting,
} from "../../packages/core/focus";
import { itemKeys } from "../../packages/core/keys";
import { blockedBy, workspace } from "../../packages/core/work";
import { Avatar } from "./Avatar";
import { load, submitWork } from "./catalog";
import { HoldMark } from "./Hold";
import { messages } from "./refusals";
import { useFocus } from "./useFocus";

// For Report.tsx, which still asks for it here.
export { firstClick } from "./press";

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
      setError((action.type === "groom" && result.why) || messages[result.reason]);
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
  openLater,
  children,
}: {
  data: FocusData;
  keys: Map<string, string>;
  work?: Act;
  /** Opens All work by lane, where the rest of what is planned stands. */
  openLater: () => void;
  /** Shown under the list, such as what a coordinator changed in it (B115). */
  children?: ReactNode;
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
        <p className="quiet">Nothing is planned to come next.</p>
      )}
      {data.later > 0 && (
        <button type="button" className="text-link" data-nav="later" onClick={openLater}>
          {data.later}
          {data.nextUp.length ? " more" : ""} planned for later
        </button>
      )}
      {children}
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
