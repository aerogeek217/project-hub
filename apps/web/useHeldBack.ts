import { useContext } from "react";
import type { Project } from "../../packages/contracts";
import { display } from "../../packages/contracts/preferences";
import type { WorkInput } from "../../packages/contracts/work";
import { anywayWords } from "../../packages/core/answerNames";
import type { Wrote } from "../../packages/core/onNewest";
import { type Held, heldWords } from "../../packages/core/settle";
import { nameOf } from "../../packages/core/triagePage";
import { givenBy } from "../../packages/core/undoDesk";
import { useAnswerDesk } from "./Answers";
import { Config } from "./Settings";
import { lineOf, onward } from "./useSaving";

/**
 * Says in the bar why Hub didn't finish some work, and lets the owner go on from there (B150, W26):
 * to the question that comes first, to another look, or past it where the messages can't be read.
 * `again` is the same press once more. The bar says what comes of that too, since the place it was
 * pressed at may be gone. It gives whether that went through in the end, and waits for as long as
 * the owner does nothing about it.
 */
export function useHeldBack() {
  const prefs = useContext(Config);
  const { say, open } = useAnswerDesk();
  return (p: Project, action: WorkInput, held: Held, again: (anyway: boolean) => Promise<Wrote>) =>
    new Promise<boolean>((resolve) => {
      const id = "id" in action && action.id ? action.id : "";
      const line = lineOf(p, id);
      const name =
        action.type === "edit"
          ? display(prefs.stages, action.fields.stageId ?? action.fields.stage ?? "Done")
          : undefined;
      // Only what closes work is held back, whichever way it does that.
      const done = name
        ? `You closed ${nameOf(p, id)}.`
        : `You approved ${nameOf(p, id)}. It's closed now.`;
      const label = name ? anywayWords.status(name) : anywayWords.approve();
      const tell = (held: Held) => {
        const text = heldWords(p, action, held);
        if (held.held !== "asked") return say({ ...line, text, ...onward(held.held, label, go) });
        const { topic, item } = held.asks;
        const at = { talk: { topic, reply: true as const }, on: item, label: "Open the question" };
        say({ ...line, text, open: at });
        // About a step in it, they are told first which one it is.
        if (item === id) open(p.id, at);
        resolve(false);
      };
      async function go(anyway: boolean) {
        const sent = await again(anyway);
        if (!sent.ok && sent.held) return tell(sent.held);
        // It went through after all, so it can be taken back like any other answer (B166).
        say(
          sent.ok
            ? { ...line, text: done, ...givenBy(sent.project, sent.requestId) }
            : { ...line, text: `${nameOf(p, id)}: ${sent.text}` },
        );
        resolve(sent.ok);
      }
      tell(held);
    });
}
