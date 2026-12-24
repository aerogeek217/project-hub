import { Ellipsis } from "lucide-react";
import { useId } from "react";
import { usePopup } from "./usePopup";

/** Moves a card to another column without dragging it. */
export function MoveMenu<Id extends string>({
  title,
  at,
  places,
  move,
}: {
  title: string;
  at: string;
  places: { id: Id; name: string }[];
  move: (to: Id) => void;
}) {
  const { open, setOpen, box, toggle, pick } = usePopup();
  const id = useId();
  return (
    <div className="move-menu" ref={box}>
      <button
        type="button"
        ref={toggle}
        aria-label={`Move ${title}`}
        title="Move"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <Ellipsis size={17} aria-hidden="true" />
      </button>
      <ul id={id} className="popup" hidden={!open}>
        {places
          .filter((place) => place.id !== at)
          .map((place) => (
            <li key={place.id}>
              <button type="button" onClick={() => pick(() => move(place.id))}>
                Move to {place.name}
              </button>
            </li>
          ))}
      </ul>
    </div>
  );
}
