import { useState } from "react";
import type { Differing } from "../../packages/contracts";
import { checkStates } from "./catalog";
import { ChangedHistory, DamagedHistory, LostDetails, useRebuild } from "./MayBeOld";

const noBackup =
  "The backup wasn't saved. Check that there's enough free disk space, then try again.";
/** A manual snapshot of the catalog (B58). */
export function BackupSettings() {
  const [state, set] = useState("");
  async function save() {
    set("Saving…");
    try {
      set((await window.portfolio?.backup()) ? "The backup is saved." : noBackup);
    } catch {
      set(noBackup);
    }
  }
  return (
    <div className="reading settings-backup">
      <p>
        Save a copy of everything in Hub now. Hub also saves one every day. The copies aren't
        encrypted, and they stay until you delete them. Keep one somewhere else than on this
        computer too.
      </p>
      <div className="actions">
        <button type="button" disabled={state === "Saving…"} onClick={save}>
          Back up now
        </button>
        <small role="status">{state}</small>
      </div>
      <SavedStates />
    </div>
  );
}
/** Whether what Hub saved of each project is what its history gives (B160). Not in the demo. */
function SavedStates() {
  const [state, set] = useState<"" | "busy" | "failed" | Differing[]>("");
  async function check() {
    set("busy");
    set((await checkStates().catch(() => undefined)) ?? "failed");
  }
  const { busy, failed, rebuild } = useRebuild(check);
  if (!window.portfolio?.states) return null;
  const all = Array.isArray(state) ? state : [];
  const lost = all.filter((one) => one.lost);
  const damaged = all.filter((one) => one.damaged);
  const found = all.filter((one) => !one.lost && !one.damaged);
  return (
    <>
      <h3>Saved state</h3>
      <p>
        Hub saves the current state of each project beside its history, so that it opens fast. It
        compares the two after each start and with each backup. You can also do that here.
      </p>
      <div className="actions">
        <button type="button" disabled={state === "busy" || busy} onClick={() => void check()}>
          Check now
        </button>
        <small role="status">
          {state === "busy"
            ? "Checking…"
            : state === "failed"
              ? "Hub couldn't check it. Try again."
              : state && !all.length
                ? "Every saved state matches its history."
                : ""}
        </small>
      </div>
      {found.map((one) => (
        <div className="actions" key={one.id}>
          <span>
            {one.changed ? (
              <ChangedHistory of={[one]} />
            ) : (
              <>
                The saved state of <bdi>{one.title}</bdi> doesn't match its history.
              </>
            )}
          </span>
          <button type="button" disabled={busy} onClick={() => void rebuild([one])}>
            Rebuild it
          </button>
        </div>
      ))}
      {failed && found.length > 0 && <small role="alert">{failed}</small>}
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
    </>
  );
}
