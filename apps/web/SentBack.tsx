import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import { agentReturns } from "../../packages/core/returns";
import "./running.css";

/** How often agents sent this work back before it came to the owner, and why (B117). */
export function SentBack({ project, item }: { project: Project; item: Item }) {
  const returns = agentReturns(project, item.id);
  if (!returns.length) return null;
  return (
    <details className="sent-back">
      <summary>
        Agents sent this back {returns.length === 1 ? "once" : `${returns.length} times`} before
      </summary>
      <ol>
        {returns.map((r) => (
          <li key={r.revision}>
            <bdi>{r.agent}</bdi>
            {r.note && <p>{r.note}</p>}
          </li>
        ))}
      </ol>
    </details>
  );
}
