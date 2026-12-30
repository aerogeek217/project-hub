import type { ReactNode } from "react";
import type { Item } from "../../packages/contracts/work";
import { partsOf } from "../../packages/core/forAgents";
import { Fold, FoldsOf } from "./Fold";

/** What an issue says, with what is under "For agents" in it folded away (B232, PH-127). */
export function IssueText({
  item,
  show,
}: {
  item: Pick<Item, "id" | "description">;
  show: (text: string) => ReactNode;
}) {
  const { own, agents } = partsOf(item.description);
  return (
    <>
      {show(own)}
      {agents && (
        <FoldsOf.Provider value={`text:${item.id}`}>
          <Fold name="For agents">{show(agents)}</Fold>
        </FoldsOf.Provider>
      )}
    </>
  );
}
