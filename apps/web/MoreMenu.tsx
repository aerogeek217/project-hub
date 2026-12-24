import { Ellipsis } from "lucide-react";
import { type ReactNode, useId } from "react";
import { usePopup } from "./usePopup";

export type MenuChoice = {
  id: string;
  name: ReactNode;
  run: () => void;
  /** Why it can't be done now. It stays in the menu and says so. */
  not?: string | undefined;
};
/** The "…" of a card, a row or a page, with what can be done with it. */
export function MoreMenu({
  label,
  title = "More",
  choices,
}: {
  /** What it is for, for who can't see where it stands. */
  label: string;
  title?: string;
  choices: MenuChoice[];
}) {
  const { open, setOpen, box, toggle, pick } = usePopup();
  const id = useId();
  return (
    <div className="more-menu" ref={box}>
      <button
        type="button"
        ref={toggle}
        aria-label={label}
        title={title}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <Ellipsis size={17} aria-hidden="true" />
      </button>
      <ul id={id} className="popup" hidden={!open}>
        {choices.map(({ id: one, name, run, not }) => (
          <li key={one}>
            <button
              type="button"
              aria-disabled={not ? true : undefined}
              aria-describedby={not ? `${id}-${one}` : undefined}
              onClick={() => not || pick(run)}
            >
              {name}
            </button>
            {not && <small id={`${id}-${one}`}>{not}</small>}
          </li>
        ))}
      </ul>
    </div>
  );
}
