import { useState } from "react";
import type { Differing } from "../../packages/contracts";
import { BackupFolders } from "./BackupFolders";
import { checkStates } from "./catalog";
import { ChangedHistory, DamagedHistory, LostDetails, useRebuild } from "./MayBeOld";

/** The backups of the catalog (B58), and whether what Hub saved of each project is right (B160). */
export function BackupSettings() {
  return (
    <div className="reading settings-backup">
      <p>
        Hub saves a copy of everything once a day, and you can save one yourself at any time. The
        copies aren't encrypted, and Hub never deletes one. It's best to keep them on another disk,
        in case this one fails.
      </p>
      <BackupFolders />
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
        To open projects quickly, Hub saves the current state of each one along with its history. It
        checks that the two match after each start and with each backup. You can also check them
        here.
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
