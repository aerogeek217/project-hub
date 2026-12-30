import { useState } from "react";
import { type SessionInfo, toolsLevel } from "../../packages/contracts/clients";
import { nameList } from "../../packages/core/runningWork";

/** The accesses the owner has seen this of, each for the tools that Hub had then. */
const key = "hub:restart-said";
const read = (): string[] => {
  try {
    const had: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(had) ? had.filter((one) => typeof one === "string") : [];
  } catch {
    return [];
  }
};
/**
 * In the frame of every page: which agents still have to be restarted after an update of Hub
 * (PH-124). It goes by itself once they were, and otherwise when the owner has read it.
 */
export function OldConnections({
  grants,
  openAccess,
}: {
  grants: readonly SessionInfo[];
  openAccess: () => void;
}) {
  const [said, say] = useState(read);
  const mark = (g: SessionInfo) => `${toolsLevel}/${g.id}`;
  const old = grants.filter((g) => g.tools === "old" && !said.includes(mark(g)));
  if (!old.length) return null;
  const names = old.map((g) => g.name);
  return (
    <>
      <p>
        Restart <bdi>{nameList(names, 3)}</bdi>.{" "}
        {names.length === 1 ? "It still has" : "They still have"} the tools from before Hub was
        updated.
      </p>
      <div className="actions">
        <button
          type="button"
          className="soft"
          onClick={() => {
            // What was said for older tools can go.
            const now = [
              ...said.filter((one) => one.startsWith(`${toolsLevel}/`)),
              ...old.map(mark),
            ];
            say(now);
            try {
              localStorage.setItem(key, JSON.stringify(now));
            } catch {
              // Storage blocked: it holds until Hub closes.
            }
          }}
        >
          Dismiss
        </button>
        <button type="button" className="soft" onClick={openAccess}>
          Open Agent access
        </button>
      </div>
    </>
  );
}
