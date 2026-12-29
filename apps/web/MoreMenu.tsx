import { ChevronDown, Ellipsis } from "lucide-react";
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { usePopup } from "./usePopup";

export type MenuChoice = {
  id: string;
  name: ReactNode;
  run: () => void;
  /** Why it can't be done now. It stays in the menu and says so. */
  not?: string | undefined;
};
/** The "…" of a card, a row or a page, or a button with a word, with what can be done with it. */
export function MoreMenu({
  label,
  title = "More",
  heading,
  says,
  choices,
}: {
  /** What it is for, for who can't see where it stands. */
  label: string;
  title?: string;
  /** What all of the choices do, where their names alone don't say it. */
  heading?: string | undefined;
  /** What stands on the button in place of "…". */
  says?: string;
  choices: MenuChoice[];
}) {
  const { open, setOpen, box, toggle, pick } = usePopup();
  const id = useId();
  const list = useRef<HTMLUListElement>(null);
  /** It opens upward where it would end below the window, and there is more room that way. */
  const [up, setUp] = useState(false);
  useLayoutEffect(() => {
    const [from, menu] = [toggle.current, list.current];
    if (!open || !from || !menu) return;
    const { top, bottom } = from.getBoundingClientRect();
    // What stands above the page, and what lies over the end of it, would cover it.
    const over = (one: string) => document.querySelector(one)?.getBoundingClientRect();
    const above = top - (over(".issues-head")?.bottom ?? 0);
    const ends = [".epic-several", ".answers"].flatMap((one) => {
      const box = over(one);
      return box?.height ? [box.top] : [];
    });
    const under = Math.min(window.innerHeight, ...ends) - bottom;
    setUp(menu.offsetHeight > under && above > under);
  }, [open, toggle]);
  return (
    <div className="more-menu" data-says={says ? "" : undefined} ref={box}>
      <button
        type="button"
        ref={toggle}
        className={says ? "soft" : undefined}
        aria-label={says ? undefined : label}
        title={says ? undefined : title}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {says ? (
          <>
            {says} <ChevronDown size={15} aria-hidden="true" />
          </>
        ) : (
          <Ellipsis size={17} aria-hidden="true" />
        )}
      </button>
      <ul
        id={id}
        ref={list}
        className="popup"
        data-up={up || undefined}
        aria-labelledby={heading ? `${id}-heading` : undefined}
        hidden={!open}
      >
        {heading && (
          <li id={`${id}-heading`} className="menu-heading">
            {heading}
          </li>
        )}
        {choices.map(({ id: one, name, run, not }) => {
          // One reason for several is said once, below the last of them.
          const last = choices.filter((other) => other.not === not).at(-1)?.id;
          return (
            <li key={one}>
              <button
                type="button"
                aria-disabled={not ? true : undefined}
                aria-describedby={not ? `${id}-${last}` : undefined}
                onClick={() => not || pick(run)}
              >
                {name}
              </button>
              {not && last === one && <small id={`${id}-${one}`}>{not}</small>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
