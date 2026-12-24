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
 * What a coordinator changed about the owner's plans, in the backlog (B115, ADR 0065): one quiet
 * line that opens the list, with why, and a button that puts each change back. Without a
 * coordinator there is nothing here. `latest` is the project as it is now, which can be further on
 * than what the owner reads: a change goes back only as it stands there.
 */
export function Groomed({
  project,
  latest,
  work,
}: {
  project: Project;
  latest: Project;
  work: Act;
}) {
  const { lanes, priorities } = useContext(Config);
  const rowsOf = (p: Project) => {
    const names = new Map([...lanes, ...priorities].map((r) => [r.id, r.name]));
    return groomedRows(p, Date.now(), (id) => names.get(id) ?? id);
  };
  const rows = useMemo(() => rowsOf(project), [project, lanes, priorities]);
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
        {items === 1 ? "issue" : "issues"} {when}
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
                  const now = rowsOf(latest).find(
                    ({ revision, says }) => revision === row.revision && says === row.says,
                  );
                  if (now?.back) void work.act(now.back);
                  else work.fail("Somebody has changed this since, so it stays as it is.");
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
