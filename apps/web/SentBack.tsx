import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import { returnsToTell } from "../../packages/core/returns";
import { useNotes } from "./useNotes";
import "./running.css";

/**
 * How often agents sent this work back, and why, when that is what brought it to the owner
 * (B117). Without a limit on returns there is nothing here.
 */
export function SentBack({ project, item }: { project: Project; item: Item }) {
  const returns = returnsToTell(project, item.id);
  const noteOf = useNotes(project.id, returns);
  if (!returns.length) return null;
  return (
    <details className="sent-back">
      <summary>
        Agents have sent this back {returns.length === 1 ? "once" : `${returns.length} times`}{" "}
        before
      </summary>
      <ol>
        {returns.map((r) => (
          <li key={r.revision}>
            <bdi>{r.agent}</bdi>
            {r.note && <p>{noteOf(r)}</p>}
          </li>
        ))}
      </ol>
    </details>
  );
}
