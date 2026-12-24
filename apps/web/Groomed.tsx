import { useContext, useMemo } from "react";
import type { Project } from "../../packages/contracts";
import { groomedRows } from "../../packages/core/groom";
import { localDay } from "../../packages/core/work";
import type { Act } from "./Focus";
import { firstClick } from "./press";
import { Config } from "./Settings";
import { age, ago } from "./time";
import "./running.css";

/**
 * What a coordinator changed about the owner's plans, under Up next (B115, ADR 0065): one quiet
 * line that opens the list, with why, and a button that puts each change back. Without a
 * coordinator there is nothing here.
 */
export function Groomed({ project, work }: { project: Project; work: Act }) {
  const { lanes, priorities } = useContext(Config);
  const rows = useMemo(() => {
    const names = new Map([...lanes, ...priorities].map((r) => [r.id, r.name]));
    return groomedRows(project, Date.now(), (id) => names.get(id) ?? id);
  }, [project, lanes, priorities]);
  if (!rows.length) return null;
  const today = localDay(new Date());
  const now = Date.now();
  const names = [...new Set(rows.map((r) => r.agent))];
  const items = new Set(rows.map((r) => r.id)).size;
  const when = rows.every((r) => localDay(new Date(r.at)) === today)
    ? "today"
    : "in the last 7 days";
  return (
    <details className="groomed">
      <summary>
        <bdi>{names.length === 1 ? names[0] : `${names.length} agents`}</bdi> changed {items}{" "}
        {items === 1 ? "item" : "items"} {when}
      </summary>
      <ul>
        {rows.map((row) => (
          <li key={`${row.revision}:${row.says}`}>
            <span>
              <span className="key">{row.key}</span> <bdi>{row.title}</bdi>
              <small>
                {row.says} · <bdi>{row.agent}</bdi> · {ago(age(Date.parse(row.at), now))}
              </small>
              {row.note && <small className="groomed-why">{row.note}</small>}
            </span>
            {row.back && (
              <button
                type="button"
                className="text-link"
                disabled={work.busy}
                aria-label={`Put back ${row.key}: ${row.says}`}
                onClick={firstClick(() => {
                  if (row.back) void work.act(row.back);
                })}
              >
                Put back
              </button>
            )}
            {row.stays && <small className="groomed-stays">{row.stays}</small>}
          </li>
        ))}
      </ul>
    </details>
  );
}
