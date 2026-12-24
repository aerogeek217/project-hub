import {
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { useNarrow } from "./useNarrow";

/*
 * A list with what is open beside it, or in its place on a narrow page (W21): what is open, the
 * keys, and where the focus goes. Agents and Messages both work this way.
 */

/** What is open, and on a narrow page whether that stands in the place of the list. */
export function usePlace(id: string | undefined, first?: string) {
  const narrow = useNarrow();
  const [here, show] = useState(id ?? first);
  const [up, setUp] = useState(!!id);
  return {
    ...{ id, narrow, here, show, up, setUp },
    showsPane: !narrow || up,
    showsList: !narrow || !up,
  };
}
type Place = ReturnType<typeof usePlace>;
const typing = "input:not([type=checkbox],[type=radio]),textarea,select";

export function useRows({
  place: { id, narrow, here, show, up, setUp, showsPane },
  box,
  line,
  known = (one) => one,
  busy = false,
  aim = false,
  leave = () => {},
  keep,
}: {
  place: Place;
  /** The page. */
  box: RefObject<HTMLElement | null>;
  /** The rows in the order they show. */
  line: readonly string[];
  /** The one ID of a row that had another before. */
  known?: ((one: string) => string) | undefined;
  /** While a write is on its way, which takes the focus off its button. */
  busy?: boolean;
  /** Something in what is open takes the focus by itself, so its row or title doesn't. */
  aim?: boolean;
  /** Told which one opens in its place. */
  leave?: (next: string) => void;
  /** What Back opens again once the owner has been elsewhere. */
  keep: (id: string | undefined) => void;
}) {
  useEffect(() => keep(narrow && !up ? undefined : here));
  /** Focus goes to the title of what opens, where the list is gone or the owner asked to read it. */
  const reading = useRef(narrow && !!id && !aim);
  const [, setTurn] = useState(0);
  const title = () => box.current?.querySelector<HTMLElement>(".inbox-detail h2");
  const heading = () => box.current?.querySelector<HTMLElement>("h1");
  useEffect(() => {
    if (!reading.current || !title()) return;
    reading.current = false;
    title()?.focus();
  });
  const same = (a: string | undefined, b: string | undefined) =>
    a !== undefined && b !== undefined && known(a) === known(b);
  function openRow(row: string, read = narrow) {
    // What is open under an ID it had before stays the one it was opened as.
    const next = here !== undefined && same(row, here) ? here : row;
    if (next !== here) leave(next);
    show(next);
    setUp(true);
    if (!read) return;
    reading.current = true;
    setTurn((n) => n + 1);
  }
  const backTo = useRef<string>(undefined);
  function back() {
    backTo.current = here;
    setUp(false);
  }
  const placeOf = (one: string | undefined) => line.findIndex((id) => same(id, one));
  const rowOf = (one: string | undefined) =>
    one === undefined
      ? undefined
      : box.current?.querySelector<HTMLElement>(
          `.ip-rows [data-nav="${CSS.escape(line[placeOf(one)] ?? one)}"]`,
        );
  useEffect(() => {
    if (!backTo.current || up) return;
    const place = rowOf(backTo.current);
    backTo.current = undefined;
    (place ?? heading())?.focus();
  });
  // The row that is open stays in sight, however it came to be. An agent's write moves nothing.
  useEffect(() => {
    const place = rowOf(here);
    const rows = place?.closest<HTMLElement>(".ip-rows");
    if (!place || !rows) return;
    const [one, all] = [place.getBoundingClientRect(), rows.getBoundingClientRect()];
    if (one.top < all.top) rows.scrollTop -= all.top - one.top + 8;
    else if (one.bottom > all.bottom) rows.scrollTop += one.bottom - all.bottom + 8;
  }, [here, narrow, up]);
  /**
   * What had the focus keeps it: a button that was off while its write was on its way, a row that is
   * drawn anew where it is sorted to, or else what is open.
   */
  const focused = useRef<{ on: HTMLElement; row: string | undefined }>(undefined);
  useEffect(() => {
    if (!focused.current || reading.current || busy) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    const { on, row } = focused.current;
    if (on.isConnected) {
      if (!on.matches(":disabled")) on.focus({ preventScroll: true });
    } else (rowOf(row) ?? title())?.focus({ preventScroll: true });
  });

  function rowKeys(event: KeyboardEvent<HTMLButtonElement>, one: string) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const by = { j: 1, ArrowDown: 1, k: -1, ArrowUp: -1 }[event.key];
    // Focus opens the row.
    if (by) rowOf(line[placeOf(one) + by])?.focus();
    else if (event.key === "Enter") openRow(one, true);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  function paneKeys(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const { key, target } = event;
    if (!(target instanceof HTMLElement) || !target.closest(".ip-right")) return;
    if (key === "Escape" && narrow) back();
    else if (target.closest(typing)) return;
    else if (key === "j" || key === "k") {
      const next = line[placeOf(here) + (key === "j" ? 1 : -1)];
      if (next) openRow(next, true);
    } else return;
    event.preventDefault();
  }
  const shown = narrow ? undefined : line[placeOf(here)];
  return {
    openRow,
    back,
    /** Puts the focus on the page's own words, after what had it is gone. */
    rest: () => (showsPane ? title() : heading())?.focus(),
    row: (one: string) => ({
      "data-nav": one,
      "data-initial-focus": (id && !aim && shown === one) || undefined,
      "aria-current": shown === one ? ("true" as const) : undefined,
      onClick: () => openRow(one),
      // On the row that shows already the focus can be Hub's, or the window's as it comes back.
      onFocus: () => {
        if (!narrow && !same(one, here)) openRow(one, false);
      },
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => rowKeys(event, one),
    }),
    page: {
      onFocus: (e: FocusEvent<HTMLElement>) => {
        const row = e.target.closest<HTMLElement>(".ip-rows [data-nav]");
        focused.current = { on: e.target, row: row?.dataset.nav };
      },
      onBlur: (e: FocusEvent<HTMLElement>) => {
        // The window can be left with the focus where it is, and a button goes off for its write.
        if (document.hasFocus() && !e.target.matches(":disabled")) focused.current = undefined;
      },
      onKeyDown: paneKeys,
    },
  };
}

/** One row of the list. `row` is what `useRows` gives for it. */
export function ListRow({
  row,
  state,
  children,
}: {
  row: ReturnType<ReturnType<typeof useRows>["row"]>;
  state?: string | undefined;
  children: ReactNode;
}) {
  return (
    <button type="button" className="inbox-row ip-row" data-state={state} {...row}>
      {children}
    </button>
  );
}
