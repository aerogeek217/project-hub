import { ChevronDown, ChevronRight } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import {
  groupWords,
  type InboxOrder,
  type InboxPart,
  type InboxRow,
  type InboxView,
  type InboxWord,
  partOf,
} from "../../packages/core/inboxPage";
import type { EntryRow, GroupRow } from "../../packages/core/triagePage";
import { useKept } from "./DiscussionForm";
import { ProjectDot } from "./TopBar";
import { age } from "./time";
import { useKeepsPlace } from "./useKeepsPlace";

/**
 * The list of the Inbox (B126, W22): what waits, what stops an agent first. What is only worth a
 * look and what nobody has sorted yet are folded at its end. It scrolls by itself under its head, so the filters stay in sight.
 */

/** "7 waiting for you", or how many of them the filters leave. */
export function countWords(count: number, all: number) {
  if (!all) return "Empty";
  return `${count < all ? `${count} of ` : ""}${all} waiting for you`;
}

export type RowKeys = (e: KeyboardEvent<HTMLButtonElement>, id: string) => void;
type ListProps = {
  /** The page's name, with a way back when something on another page led here. */
  crumbs: ReactNode;
  view: InboxView;
  /** How many wait with nothing filtered. */
  all: number;
  /** The words that have rows, whatever is filtered. */
  words: readonly InboxWord[];
  kind: InboxWord | undefined;
  setKind: (kind: InboxWord | undefined) => void;
  order: InboxOrder;
  setOrder: (order: InboxOrder) => void;
  now: number;
  /** The row that is open, which can be one of a group's entries. */
  current: string | undefined;
  /** The one that takes the focus as the page opens. */
  first: string | undefined;
  open: (id: string) => void;
  /** The same as the focus comes to it, which says nothing about one that is open already. */
  reach: (id: string) => void;
  keys: RowKeys;
  /** More about a row than its title, such as that it is being saved. */
  notes: (id: string) => string | undefined;
  /** The groups that show their entries. */
  unfolded: readonly string[];
  unfold: (row: GroupRow) => void;
  /** The ticks of a group's entries, with the answers for all of them. */
  many: (row: GroupRow) => ReactNode;
  tick: (row: EntryRow) => ReactNode;
  /** The folded parts that are open. */
  looking: readonly InboxPart[];
  look: (part: InboxPart, on: boolean) => void;
  /** What stands above the rows. */
  above: ReactNode;
  /** What a filter leaves out, with the way to it. */
  rest: ReactNode;
};
export function InboxList(props: ListProps) {
  const { crumbs, view, all, words, kind, setKind, order, setOrder, looking, look, above, rest } =
    props;
  const box = useRef<HTMLDivElement>(null);
  // Rows come above others, and so does what came of a work session. The one they are on stays.
  useKeepsPlace(box, `${kind ?? ""}/${order}`);
  return (
    <div className="ip-list">
      <div className="ip-list-head">
        <div className="ip-title">
          {crumbs}
          <span role="status">{countWords(view.count, all)}</span>
        </div>
        <div className="ip-filters">
          <select
            aria-label="Kind"
            value={kind ?? ""}
            onChange={(e) => setKind(words.find((word) => word === e.target.value))}
          >
            <option value="">Every kind</option>
            {words.map((word) => (
              <option key={word} value={word}>
                {word}
              </option>
            ))}
          </select>
          <select
            aria-label="Order"
            value={order}
            onChange={(e) => setOrder(e.target.value === "newest" ? "newest" : "stops")}
          >
            <option value="stops">Blocking first</option>
            <option value="newest">Newest first</option>
          </select>
        </div>
      </div>
      <div className="ip-rows ip-keeps" ref={box}>
        {above}
        {view.groups.map(
          ({ id, rows, count }) =>
            partOf({ id }) === "waits" && (
              <div key={id}>
                <h2 id={`inbox-${id}`}>
                  {groupWords[id]} ({count})
                </h2>
                <Rows label={`inbox-${id}`} rows={rows} {...props} />
              </div>
            ),
        )}
        {rest}
        {view.groups.map((group) => {
          const part = partOf(group);
          if (part === "waits") return null;
          return (
            <details
              key={part}
              open={looking.includes(part)}
              onToggle={(e) => look(part, e.currentTarget.open)}
            >
              <summary id={`inbox-${part}`}>
                {group.says ?? `${groupWords[part]} (${group.count})`}
              </summary>
              <Rows label={`inbox-${part}`} rows={group.rows} {...props} />
            </details>
          );
        })}
      </div>
    </div>
  );
}

/** How many rows a part shows at first, and how many more each time. */
const rowsShown = 50;
type RowsProps = ListProps & { label: string; rows: readonly InboxRow[] };
function Rows({ rows, ...props }: RowsProps) {
  const { label, current, kind, order } = props;
  const [shows, show] = useKept(`${label}:shows`, rowsShown);
  const box = useRef<HTMLDivElement>(null);
  const isIn = ({ id, opens }: InboxRow) =>
    id === current || (opens.pane === "group" && opens.row.entries.some((e) => e.id === current));
  // One that comes above others takes none away at the end, for as long as the list is the same one.
  const last = useRef<{ list: string; id: string | undefined }>(undefined);
  const list = `${kind ?? ""}/${order}`;
  const had = last.current?.list === list ? last.current.id : undefined;
  // Always some after the open one, so the keys and the arrows go on past the last.
  const drawn = Math.max(
    shows,
    rows.findIndex(isIn) + 20,
    had === undefined ? 0 : rows.findIndex(({ id }) => id === had) + 1,
  );
  useLayoutEffect(() => {
    last.current = { list, id: rows.length > drawn ? rows[drawn - 1]?.id : undefined };
  });
  function more() {
    flushSync(() => show(drawn + rowsShown));
    // On the first new one, but not on its button, which would open it.
    const next = box.current?.querySelector<HTMLElement>(`:scope>ul>li:nth-child(${drawn + 1})`);
    if (!next) return;
    next.tabIndex = -1;
    next.focus();
  }
  return (
    <div ref={box}>
      <RowList {...props} rows={rows.slice(0, drawn)} />
      {rows.length > drawn && (
        <button type="button" className="soft issue-more" onClick={more}>
          Show {Math.min(rows.length - drawn, rowsShown)} more
        </button>
      )}
    </div>
  );
}

function RowList({ label, rows, ...props }: RowsProps) {
  const { unfolded, unfold, many, current, keys } = props;
  return (
    <ul aria-labelledby={label}>
      {rows.map((row) => {
        if (row.opens.pane !== "group") {
          const { id, word, key, title, since } = row;
          return (
            <li key={id}>
              <Row {...props} row={{ id, word, number: key, title, since }}>
                {row.project ? (
                  <>
                    {row.projectId && <ProjectDot id={row.projectId} />}
                    <bdi>{row.project}</bdi>
                  </>
                ) : (
                  "No project"
                )}
              </Row>
            </li>
          );
        }
        const group = row.opens.row;
        const on = unfolded.includes(row.id);
        const inside = group.entries.some((one) => one.id === current);
        const Icon = on ? ChevronDown : ChevronRight;
        return (
          <li key={row.id}>
            <button
              type="button"
              className="inbox-row ip-row"
              data-nav={row.id}
              data-word={row.word}
              aria-expanded={on}
              aria-current={inside && !on ? "true" : undefined}
              onClick={() => unfold(group)}
              onKeyDown={(e) => keys(e, row.id)}
            >
              <span className="ip-begin">
                <span className="ip-word">{row.word}</span>
              </span>
              <span className="ip-main">
                <b>{row.title}</b>
                <span className="ip-where">
                  {row.projectId && <ProjectDot id={row.projectId} />}
                  <bdi>{row.project}</bdi>
                </span>
              </span>
              <span className="ip-age">
                <Icon size={16} aria-hidden="true" />
              </span>
            </button>
            {on && (
              <div className="ip-entries">
                {many(group)}
                <ul aria-label={row.title}>
                  {group.entries.map((entry) => (
                    <li key={entry.id}>
                      {props.tick(entry)}
                      <Row
                        {...props}
                        row={{
                          id: entry.id,
                          number: entry.key,
                          title: entry.title,
                          since: Date.parse(entry.since) || null,
                        }}
                      >
                        <span>
                          {entry.origin === "idea" ? "Idea" : "Bug"} from{" "}
                          <bdi>{entry.mine ? "you" : (entry.who ?? "an agent")}</bdi>
                        </span>
                      </Row>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Row({
  row: { id, word, number, title, since },
  now,
  current,
  first,
  open,
  reach,
  keys,
  notes,
  children,
}: Pick<ListProps, "now" | "current" | "first" | "open" | "reach" | "keys" | "notes"> & {
  row: {
    id: string;
    word?: InboxWord;
    /** Of the issue or the requirement it is about. */
    number: string | undefined;
    title: string;
    since: number | null;
  };
  children: ReactNode;
}) {
  const note = notes(id);
  return (
    <button
      type="button"
      className="inbox-row ip-row"
      data-nav={id}
      data-word={word}
      data-initial-focus={first === id || undefined}
      aria-current={current === id ? "true" : undefined}
      onClick={() => open(id)}
      onFocus={() => reach(id)}
      onKeyDown={(e) => keys(e, id)}
    >
      {/* The numbers stand under each other, so that one is quick to find (PH-190). */}
      {(word || number) && (
        <span className="ip-begin">
          {word && <span className="ip-word">{word}</span>}{" "}
          {number && <span className="key">{number}</span>}
        </span>
      )}
      <span className="ip-main">
        <b>
          <bdi>{title}</bdi>
        </b>
        <span className="ip-where">{children}</span>
        {note && <span className="ip-note">{note}</span>}
      </span>
      <span className="ip-age">{since === null ? "" : age(since, now)}</span>
    </button>
  );
}
