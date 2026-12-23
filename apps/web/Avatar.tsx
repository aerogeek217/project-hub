import type { Participant } from "../../packages/contracts/work";
import { initials } from "../../packages/core/focus";

/** Agents are squares, people are circles. The name is always in the label. */
export function Avatar({ who, queued }: { who: Participant | null; queued?: boolean }) {
  if (!who) return null;
  const agent = who.kind === "Agent";
  return (
    <span
      className={`who ${agent ? "agent" : "person"}${queued ? " queued" : ""}`}
      title={`${who.name} · ${agent ? "agent" : "person"}`}
      role="img"
      aria-label={`${who.name}, ${agent ? "agent" : "person"}`}
    >
      {initials(who.name)}
    </span>
  );
}
