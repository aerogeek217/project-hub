import { type KeyboardEvent, useRef } from "react";

/** The tab of a panel, and the panel itself, by the ID of the whole and the key. */
export const tabOf = (id: string, key: string) => `${id}-${key}-tab`;
export const panelOf = (id: string, key: string) => `${id}-${key}`;
/** One tab is in the order of the Tab key, and the arrow keys go to the others. */
export function Tabs<Key extends string>({
  id,
  label,
  all,
  at,
  choose,
}: {
  id: string;
  /** What they are the parts of, for a screen reader. */
  label: string;
  all: readonly (readonly [Key, string])[];
  at: Key;
  choose: (key: Key) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  function move(e: KeyboardEvent) {
    const now = all.findIndex(([key]) => key === at);
    const steps: Record<string, number> = {
      ArrowRight: (now + 1) % all.length,
      ArrowLeft: (now + all.length - 1) % all.length,
      Home: 0,
      End: all.length - 1,
    };
    const to = steps[e.key];
    const next = to === undefined ? undefined : all[to];
    if (!next || to === undefined) return;
    e.preventDefault();
    choose(next[0]);
    row.current?.querySelectorAll("button")[to]?.focus();
  }
  return (
    <div className="setting-tabs" role="tablist" aria-label={label} ref={row} onKeyDown={move}>
      {all.map(([key, name]) => (
        <button
          type="button"
          role="tab"
          key={key}
          id={tabOf(id, key)}
          // The panels of the others may not be drawn, so only the one that is there is named.
          aria-controls={at === key ? panelOf(id, key) : undefined}
          aria-selected={at === key}
          tabIndex={at === key ? 0 : -1}
          onClick={() => choose(key)}
        >
          {name}
        </button>
      ))}
    </div>
  );
}
