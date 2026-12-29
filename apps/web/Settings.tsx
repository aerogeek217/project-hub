import { createContext, useContext, useMemo } from "react";
import {
  type Definition,
  defaults,
  display,
  type Preferences,
  preferences,
} from "../../packages/contracts/preferences";
import type { Item } from "../../packages/contracts/work";
import { namesOf } from "../../packages/core/names";
import { demo, demoSettings } from "./catalog";

export async function settings(input?: Preferences) {
  return demo ? demoSettings(input) : preferences.parse(await window.portfolio?.preferences(input));
}
export const Config = createContext(defaults());
/** What the owner calls the columns and the statuses that Hub relies on. */
export function useNames() {
  const prefs = useContext(Config);
  return useMemo(() => namesOf(prefs), [prefs]);
}
/** What the owner calls the status that an issue has, also one that they added. */
export function useStatusOf() {
  const { stages: rows } = useContext(Config);
  return ({ stageId, stage }: Pick<Item, "stage" | "stageId">) => display(rows, stageId ?? stage);
}
export function Options({ rows }: { rows: Definition[] }) {
  return (
    <>
      {rows.map((row) => (
        <option
          key={row.id}
          value={row.id}
          data-color=""
          style={{ "--option-color": row.color } as React.CSSProperties}
        >
          {row.name}
        </option>
      ))}
    </>
  );
}
export function Mark({
  rows,
  id,
  prefix = "",
}: {
  rows: Definition[];
  id: string;
  prefix?: string;
}) {
  const row = rows.find((r) => r.id === id);
  return (
    <>
      <i className="dot" style={{ background: row?.color }} />
      {prefix}
      {row?.name ?? id}
    </>
  );
}
