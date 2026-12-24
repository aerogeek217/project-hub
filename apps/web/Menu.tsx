import {
  Bot,
  Box,
  Ellipsis,
  Folder,
  Inbox,
  List,
  type LucideIcon,
  MessageSquare,
  SlidersHorizontal,
} from "lucide-react";
import { type RefObject, useId } from "react";
import { isMenuPage, type MenuPage, menuOf, type Navigation } from "./Shell";
import { usePopup } from "./usePopup";

export type MoreItem = { label: string; run: () => void };
/**
 * What stands beside an entry: in full, as short as the narrow row needs it, and as it is said.
 * Amber is only for what waits on the owner or is written to them. Without a text it's a quiet dot.
 */
export type MenuNote = { text: string; short: string; says: string; waits?: boolean };

const entries: { page: MenuPage; label: string; icon: LucideIcon }[] = [
  { page: "inbox", label: "Inbox", icon: Inbox },
  { page: "agents", label: "Agents", icon: Bot },
  { page: "issues", label: "Issues", icon: List },
  { page: "portfolio", label: "Projects", icon: Folder },
  { page: "messages", label: "Messages", icon: MessageSquare },
];

/**
 * The menu beside every page (W21): five pages, then More and Settings. Narrow windows have it
 * as one row at the top.
 */
export function Menu({
  loaded,
  nav,
  open,
  notes,
  more,
  settings,
  settingsRef,
  demo,
}: {
  /** The catalog has loaded; until then there is nothing to open. */
  loaded: boolean;
  nav: Navigation;
  open: (page: MenuPage) => void;
  notes: Partial<Record<MenuPage, MenuNote | undefined>>;
  more: MoreItem[];
  settings: () => void;
  settingsRef: RefObject<HTMLButtonElement | null>;
  demo: boolean;
}) {
  const current = menuOf(nav.page);
  return (
    <nav className="menu" aria-label="Main">
      <p className="menu-brand">
        <Box size={18} aria-hidden="true" />
        Project Hub
      </p>
      {loaded && (
        <>
          <div className="menu-pages">
            {entries.map(({ page, label, icon: Icon }) => {
              const note = notes[page];
              const here = current === page;
              return (
                // biome-ignore lint/a11y/useSemanticElements: navigates in memory, with no URL
                <button
                  key={page}
                  type="button"
                  role="link"
                  className="menu-entry"
                  aria-current={here ? (isMenuPage(nav.page) ? "page" : "true") : undefined}
                  aria-label={note ? `${label}, ${note.says}` : undefined}
                  title={note && !note.text ? `${label}, ${note.says}` : undefined}
                  onClick={() => open(page)}
                >
                  <Icon size={17} aria-hidden="true" />
                  <span className="menu-label">{label}</span>
                  {note && !note.text && <span className="menu-dot" aria-hidden="true" />}
                  {note?.text &&
                    (["text", "short"] as const).map((size) => (
                      <span
                        key={size}
                        className={`menu-note ${size}`}
                        data-tone={note.waits ? "wait" : undefined}
                      >
                        {note[size]}
                      </span>
                    ))}
                </button>
              );
            })}
          </div>
          <div className="menu-end">
            <More items={more} />
            <button type="button" className="menu-entry" ref={settingsRef} onClick={settings}>
              <SlidersHorizontal size={17} aria-hidden="true" />
              <span className="menu-label">Settings</span>
            </button>
          </div>
        </>
      )}
      {demo && <p className="menu-where">Demo</p>}
    </nav>
  );
}

/** What has no page yet. */
function More({ items }: { items: MoreItem[] }) {
  const { open, setOpen, box, toggle, pick } = usePopup();
  const id = useId();
  return (
    <div className="menu-more" ref={box}>
      <button
        ref={toggle}
        type="button"
        className="menu-entry"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <Ellipsis size={17} aria-hidden="true" />
        <span className="menu-label">More</span>
      </button>
      <ul id={id} className="popup" hidden={!open}>
        {items.map((item) => (
          <li key={item.label}>
            <button type="button" onClick={() => pick(item.run)}>
              {item.label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
