import { useEffect, useRef, useState } from "react";
import type {
  BackupFolder,
  BackupReply,
  BackupRequest,
  BackupState,
} from "../../packages/contracts/backups";
import { agoFrom } from "./time";

const problems = {
  save: "The backup wasn't saved. Check that there's enough free disk space, then try again.",
  own: "That folder is part of Hub's own data. Choose one outside it.",
  space: "There isn't enough free space on that disk.",
  gone: "Hub can't find that folder.",
  busy: "Hub is still copying.",
  failed: "Hub can't write to that folder. Choose another one.",
};
/** A size to read, such as "3.4 GB". */
export function sizeOf(bytes: number) {
  const mb = bytes / 1024 ** 2;
  if (mb < 1) return "less than 1 MB";
  return mb < 1000 ? `${Math.round(mb)} MB` : `${(mb / 1024).toFixed(1)} GB`;
}
const count = (n: number) => `${n} ${n === 1 ? "backup" : "backups"}`;
/** What came of a press, in one line. */
function said(did: BackupRequest["do"], reply: BackupReply) {
  const { problem, copied = 0, left = 0 } = reply;
  if (did === "copy" && problem === "failed")
    return copied
      ? `Hub copied ${count(copied)} and then had to stop. Try again to copy the rest.`
      : "Hub couldn't copy them. Try again.";
  if (did === "copy" && problem === "space" && copied)
    return `Hub copied ${count(copied)}, and then the disk was full.`;
  if (problem === "failed" && did === "save") return problems.save;
  if (problem) return problems[problem];
  if (did === "copy")
    return left
      ? `Hub copied ${count(copied)}. It couldn't copy ${left} more, probably because ${left === 1 ? "that one is" : "those are"} damaged.`
      : `Hub copied ${count(copied)}.`;
  if (!reply.saved) return "";
  return reply.elsewhere ? "The backup is saved in the usual folder." : "The backup is saved.";
}

/** Saving a backup, and where they go (B58, B227, PH-158). Only in the app, never in the demo. */
export function BackupFolders() {
  const ask = window.portfolio?.backups;
  const [state, set] = useState<BackupState>();
  const [busy, setBusy] = useState<BackupRequest["do"]>();
  const [line, setLine] = useState("");
  const here = useRef(true);
  async function send(request: BackupRequest) {
    if (!ask) return;
    if (request.do !== "look") {
      setBusy(request.do);
      setLine("");
    }
    try {
      const reply = await ask(request);
      if (!here.current) return;
      set(reply);
      if (request.do !== "look") setLine(said(request.do, reply));
    } catch {
      if (here.current && request.do !== "look") setLine("That didn't work. Try again.");
    } finally {
      if (here.current && request.do !== "look") setBusy(undefined);
    }
  }
  useEffect(() => {
    here.current = true;
    void send({ do: "look" });
    return () => {
      here.current = false;
    };
  }, []);
  const copying = busy === "copy" || state?.copying !== undefined;
  // Copying can take minutes, and it goes on while Settings is closed.
  useEffect(() => {
    if (!copying) return;
    const timer = setInterval(() => void send({ do: "look" }), 1000);
    return () => clearInterval(timer);
  }, [copying]);
  if (!ask) return null;
  const [to, ...older] = state?.folders ?? [];
  const off = busy !== undefined || copying;
  return (
    <>
      <div className="actions">
        <button type="button" disabled={off} onClick={() => void send({ do: "save" })}>
          Back up now
        </button>
        <small role="status">{busy === "save" ? "Saving…" : line}</small>
      </div>
      {to && (
        <>
          <h3>Backup folder</h3>
          <Folder of={to} />
          {to.away && (
            <p className="backup-away">
              Hub can't find this folder right now. Until it's back, backups go to the usual folder.
            </p>
          )}
          {!to.away && state?.elsewhere && (
            <p className="backup-away">
              Hub couldn't save the last backup in this folder, so it's in the usual one.
            </p>
          )}
          {state?.forgot && (
            <p className="backup-away">
              Hub can't read which folder you chose for backups, so they go to this one. If you had
              another one, choose it again.
            </p>
          )}
          <div className="actions">
            {!to.away && to.backups > 0 && (
              <button
                type="button"
                disabled={off}
                onClick={() => void send({ do: "open", id: to.id })}
              >
                Open folder
              </button>
            )}
            <button type="button" disabled={off} onClick={() => void send({ do: "choose" })}>
              Change folder…
            </button>
            {(!to.usual || state?.forgot) && (
              <button type="button" disabled={off} onClick={() => void send({ do: "usual" })}>
                Use the usual folder
              </button>
            )}
          </div>
        </>
      )}
      {state?.asks && (
        <div className="backup-asks" role="alert">
          <p>
            {state.asks.service} uploads everything in <bdi>{state.asks.folder}</bdi>, and backups
            aren't encrypted. Use this folder anyway?
          </p>
          <div className="actions">
            <button type="button" disabled={off} onClick={() => void send({ do: "use" })}>
              Use it anyway
            </button>
            <button type="button" disabled={off} onClick={() => void send({ do: "cancel" })}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {older.length > 0 && <h3>Older backups</h3>}
      {older.map((one) => (
        <div className="backup-older" key={one.id}>
          <Folder of={one} />
          <div className="actions">
            <button
              type="button"
              disabled={off}
              onClick={() => void send({ do: "open", id: one.id })}
            >
              Open folder
            </button>
            {one.missing > 0 && !to?.away && (
              <button
                type="button"
                disabled={off}
                onClick={() => void send({ do: "copy", id: one.id })}
              >
                Copy to the new folder
              </button>
            )}
            {one.missing === 0 && <small>These are in the new folder too.</small>}
          </div>
        </div>
      ))}
      {copying && (
        <small role="status">
          {state?.copying?.of
            ? `Copied ${state.copying.done} of ${state.copying.of}. You can go on working.`
            : "Copying…"}
        </small>
      )}
    </>
  );
}
function Folder({ of }: { of: BackupFolder }) {
  return (
    <p className="backup-folder">
      <bdi>{of.folder}</bdi>
      {!of.away && (
        <small>
          {of.backups
            ? `${count(of.backups)}, ${sizeOf(of.bytes)}. The last one was made ${agoFrom(of.last ?? 0, Date.now())}.`
            : "No backups here yet."}
        </small>
      )}
    </p>
  );
}
