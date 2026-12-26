import type { WorkInput } from "../../packages/contracts/work";

/**
 * Why a write to a project's work was refused, in words, with whether anything was saved and what
 * to do now. `refusalText` says the same with the names, where the project knows them.
 */
export const messages = {
  claimed:
    "Nothing was saved, because somebody is working on this issue right now. Wait until they're done, or take it from them first.",
  cycle:
    "Nothing was saved, because these issues would end up waiting for each other. Pick another parent, or another issue to wait for.",
  blocked:
    "Nothing was saved, because this issue waits for others that aren't done yet. Finish those first.",
  held: "Nothing was saved, because this issue is on hold. Take it off hold first.",
  reserved:
    "Nothing was saved, because another issue that's being worked on changes the same files. Finish that one first.",
  unscoped:
    "Nothing was saved. This project wants to know first which files the issue changes. Edit the issue and fill them in under More.",
  mismatch: "Nothing was saved, because there's a newer version to review.",
  started:
    "Nothing was saved, because the work on this has started already. To review a newer version, make a new issue.",
  open: "Nothing was saved, because this project already has a work session. Finish that one first.",
  over: "Nothing was saved, because the time for this is over.",
  sessionPaused:
    "Nothing was saved, because this issue belongs to a work session you paused. Resume the session first.",
  expired: "Nothing was saved, because nobody is working on this issue any more.",
  conflict: "Somebody changed this project just now, so nothing was saved. Try again.",
  invalid:
    "Nothing was saved. Check the dates, the parent and the links. A subtask needs a parent.",
  storage: "Hub can't tell whether this was saved. Look at it before you try again.",
  forbidden: "Hub doesn't allow this change, so nothing was saved.",
  limited:
    "Nothing was saved, because too much is waiting for you in this project already. Answer some of it first.",
};
const hidden =
  "Nothing was saved, because the text has characters that can't be seen. Type it again without them.";
/**
 * Why a write was refused. About triage and what work waits for Hub says it in whole sentences, for
 * the owner as well (B64, B182).
 */
export const refusedWith = (
  { type }: WorkInput,
  { reason, why }: { reason: keyof typeof messages; why?: string | undefined },
) =>
  type === "endWait" && reason === "invalid"
    ? why
      ? `Nothing was saved. ${why}`
      : hidden
    : type === "triage" && why
      ? why
      : messages[reason];
