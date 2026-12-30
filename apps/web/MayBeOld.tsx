import { type ReactNode, useEffect, useState } from "react";
import { lately } from "../../packages/core/dates";
import { nameList } from "../../packages/core/runningWork";
import { type NotRebuilt, rebuildStates } from "./catalog";
import type { useKeepUp } from "./keepUp";
import { useNow } from "./useNow";

/** How long the button says that Hub is at it, when no answer comes. */
const tryingMs = 3000;
/**
 * In the frame of every page: what shows may be old, since Hub can't read what was saved (B141).
 * When that is so for some projects only, it names them. Below that, those whose saved state isn't
 * what their history gives, until the owner has it rebuilt (B160). Where it seems to be the history
 * that the disk damaged, it says that and not that nothing is lost (PH-141). Details that the computer lost
 * can't be rebuilt, so there is nothing to press (B104), and neither is there for a history that
 * can't be read. What else the frame has to say comes last.
 */
export function MayBeOld({
  old,
  unread,
  differs,
  again,
  children,
}: ReturnType<typeof useKeepUp> & { children?: ReactNode }) {
  const [trying, set] = useState(false);
  const now = useNow();
  useEffect(() => {
    if (!trying) return;
    const timer = setTimeout(() => set(false), tryingMs);
    return () => clearTimeout(timer);
  }, [trying]);
  const lost = differs.filter((one) => one.lost);
  const damaged = differs.filter((one) => one.damaged);
  const stale = differs.filter((one) => !one.lost && !one.damaged && !one.changed);
  const changed = differs.filter((one) => !one.lost && one.changed);
  const [them, are] = unread.length === 1 ? ["it", "isn't"] : ["them", "aren't"];
  return (
    <div className="may-be-old" role="status">
      {(old !== undefined || unread.length > 0) && (
        <>
          <p>
            {old !== undefined ? (
              `Hub can't read your projects right now. What you see is from ${lately(old, { now })} and may be out of date.`
            ) : (
              <>
                Hub can't read {names(unread)} right now, so{" "}
                {unread.some((one) => one.shows)
                  ? `what you see for ${them} may be out of date`
                  : `${them === "it" ? "it" : "they"} ${are} shown`}
                . All your other projects are up to date.
              </>
            )}
          </p>
          <button
            type="button"
            className="primary"
            onClick={() => {
              set(true);
              void again().then(() => set(false));
            }}
          >
            {trying ? "Trying…" : "Try again"}
          </button>
        </>
      )}
      {stale.length > 0 && <Differs of={stale} again={again} />}
      {changed.length > 0 && <Differs of={changed} changed again={again} />}
      {lost.length > 0 && (
        <p>
          <LostDetails of={lost} />
        </p>
      )}
      {damaged.length > 0 && (
        <p>
          <DamagedHistory of={damaged} />
        </p>
      )}
      {children}
    </div>
  );
}
type Titled = { id: string; title: string };
const names = (of: readonly { title: string }[]) => (
  <bdi>
    {nameList(
      of.map((one) => one.title),
      2,
    )}
  </bdi>
);
/** Says of whose folders and old file checks Hub lost something, and what that means (B104). */
export function LostDetails({ of }: { of: readonly Titled[] }) {
  const [its, them] = of.length === 1 ? ["its history", "Its"] : ["their histories", "Their"];
  return (
    <>
      Some details about the folders or old file checks of {names(of)} are missing or don't match{" "}
      {its}. {them} folders stay linked. An older backup may still have the details.
    </>
  );
}
/** Says of which projects Hub can't read the history, so that it can't compare them (B160). */
export function DamagedHistory({ of }: { of: readonly Titled[] }) {
  return (
    <>
      Hub can't read part of the history of {names(of)}, probably because its file on disk is
      damaged. {of.length === 1 ? "The project still works" : "The projects still work"}, but Hub
      may not be able to make new backups. For help, see Catalog and recovery in Hub's guide.
    </>
  );
}
/** Says of which projects the history was probably damaged, while the saved state is whole (PH-141). */
export function ChangedHistory({ of }: { of: readonly Titled[] }) {
  const one = of.length === 1;
  return (
    <>
      {one ? "Part of the history" : "Parts of the histories"} of {names(of)} {one ? "has" : "have"}{" "}
      probably been damaged on the disk, so some of what you see may be wrong.
    </>
  );
}
/** The button that has the saved states of these projects worked out again, and what came of it. */
export function useRebuild(again: () => Promise<unknown>) {
  const [state, set] = useState<"" | "busy" | NotRebuilt>("");
  return {
    busy: state === "busy",
    /** Why it didn't work, if it didn't. */
    failed: state && state !== "busy" ? notRebuilt[state] : undefined,
    async rebuild(of: readonly Titled[]) {
      set("busy");
      const why = await rebuildStates(of.map(({ id }) => id)).catch(() => "failed" as const);
      await again();
      set(why ?? "");
    },
  };
}
const notRebuilt: Record<NotRebuilt, string> = {
  full: "The rebuild failed because the disk is full. Free up some space, then try again.",
  damaged:
    "The rebuild failed because part of Hub's data file is damaged. Your projects still work, but Hub can't make new backups. For help, see Catalog and recovery in Hub's guide.",
  failed: "The rebuild failed. Try again, and restart Hub if that doesn't help.",
};
function Differs({
  of,
  changed,
  again,
}: {
  of: readonly Titled[];
  changed?: boolean;
  again: () => Promise<unknown>;
}) {
  const { busy, failed, rebuild } = useRebuild(again);
  const safe = !changed
    ? "Nothing is lost. Hub uses the history until you rebuild the saved state."
    : of.length === 1
      ? "The saved state still has what was there before. If you rebuild it, Hub keeps a copy of the old one with your backups. For help, see Catalog and recovery in Hub's guide."
      : "The saved states still have what was there before. If you rebuild them, Hub keeps copies of the old ones with your backups. For help, see Catalog and recovery in Hub's guide.";
  return (
    <>
      <p>
        {changed ? (
          <>
            <ChangedHistory of={of} />{" "}
          </>
        ) : of.length === 1 ? (
          <>The saved state of {names(of)} doesn't match its history. </>
        ) : (
          <>The saved states of {names(of)} don't match their histories. </>
        )}
        {failed ?? safe}
      </p>
      <button type="button" className="primary" disabled={busy} onClick={() => void rebuild(of)}>
        {busy
          ? "Rebuilding…"
          : failed
            ? "Try again"
            : of.length === 1
              ? "Rebuild it"
              : "Rebuild them"}
      </button>
    </>
  );
}
