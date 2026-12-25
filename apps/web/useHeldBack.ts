import { useContext } from "react";
import type { Project } from "../../packages/contracts";
import { display } from "../../packages/contracts/preferences";
import type { WorkInput } from "../../packages/contracts/work";
import { anywayWords } from "../../packages/core/answerNames";
import { type Held, heldWords } from "../../packages/core/settle";
import { nameOf } from "../../packages/core/triagePage";
import { useAnswerDesk } from "./Answers";
import { Config } from "./Settings";
import { lineOf, onward } from "./useSaving";

/**
 * Says in the bar why Hub didn't finish some work, and lets the owner go on from there (B150, W26):
 * to the question that comes first, to another look, or past it where the messages can't be read.
 * `again` is the same press once more. It gives whether that went through in the end, and waits for
 * as long as the owner does nothing about it.
 */
export function useHeldBack() {
  const prefs = useContext(Config);
  const { say, open } = useAnswerDesk();
  return (
    p: Project,
    action: WorkInput,
    held: Held,
    again: (anyway: boolean) => Promise<boolean>,
  ) =>
    new Promise<boolean>((resolve) => {
      const id = "id" in action && action.id ? action.id : "";
      const line = lineOf(p, id);
      const text = heldWords(p, action, held);
      if (held.held === "asked") {
        const { topic, item } = held.asks;
        const at = { talk: { topic, reply: true as const }, on: item, label: "Open the question" };
        say({ ...line, text, open: at });
        // About a step in it, they are told first which one it is.
        if (item === id) open(p.id, at);
        return resolve(false);
      }
      const name =
        action.type === "edit"
          ? display(prefs.stages, action.fields.stageId ?? action.fields.stage ?? "Done")
          : undefined;
      const done = name
        ? `Moved ${nameOf(p, id)} to ${name}.`
        : `${nameOf(p, id)} is approved and closed.`;
      const go = async (anyway: boolean) => {
        const ok = await again(anyway);
        if (ok) say({ ...line, text: done });
        resolve(ok);
      };
      const label = name ? anywayWords.status(name) : anywayWords.approve();
      say({
        ...line,
        text,
        ...onward(held.held, label, go),
      });
    });
}
