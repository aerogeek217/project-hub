import type { Project } from "../../packages/contracts";
import { itemKeys } from "../../packages/core/keys";
import { workspace } from "../../packages/core/work";
import { usePopup } from "./usePopup";

/**
 * Which issues can't start before this is answered (B143). One is named, and more are a list to
 * open, each with a way to it.
 */
export function HoldsUp({
  project,
  ids,
  open,
}: {
  project: Project;
  ids: readonly string[];
  open: (id: string) => void;
}) {
  const popup = usePopup();
  const { items } = workspace(project);
  const keys = itemKeys(project);
  const named = (id: string) => (
    <>
      <span className="ip-held-key">{keys.get(id)}</span> <bdi>{items.get(id)?.title}</bdi>
    </>
  );
  const [first, ...more] = ids;
  if (first === undefined) return null;
  if (!more.length)
    return (
      <>
        <button type="button" className="text-link ip-held" onClick={() => open(first)}>
          {named(first)}
        </button>{" "}
        is waiting for this.
      </>
    );
  return (
    <div className="ip-holds" ref={popup.box}>
      <button
        type="button"
        className="text-link ip-held"
        ref={popup.toggle}
        aria-expanded={popup.open}
        onClick={() => popup.setOpen(!popup.open)}
      >
        {ids.length} other issues
      </button>{" "}
      are waiting for this.
      <ul className="popup" aria-label="Waiting for this" hidden={!popup.open}>
        {popup.open &&
          ids.map((id) => (
            <li key={id}>
              <button type="button" onClick={() => popup.pick(() => open(id))}>
                {named(id)}
              </button>
            </li>
          ))}
      </ul>
    </div>
  );
}
