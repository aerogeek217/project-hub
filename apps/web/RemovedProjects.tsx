import { X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { RemovedProject } from "../../packages/contracts/projects";
import { moment } from "../../packages/core/dates";
import { hadWords, type Leaves, removalWords } from "../../packages/core/projectRemoval";
import { askProjects, wholeProjects } from "./catalog";
import { canExport, ExportPlan } from "./ExportPlan";
import { Named, Said } from "./Said";
import { SureDialog } from "./SureDialog";
import { showDialog } from "./showDialog";

/** What came of putting a project back, in the owner's words. */
export type PutBack = { ok: boolean; text: string };

/** The projects the owner took out of Hub, the last one first (B145). Read again as projects go and come. */
export function useRemoved(projects: readonly Project[] | undefined) {
  const [rows, show] = useState<RemovedProject[]>([]);
  const ids = projects && JSON.stringify(projects.map(({ id }) => id).sort());
  useEffect(() => {
    if (ids === undefined || !wholeProjects()) return;
    let on = true;
    askProjects({ type: "removed" })
      .then((reply) => on && reply.type === "removed" && show(reply.projects))
      // They are read again with the next change, and nothing else depends on them.
      .catch(() => {});
    return () => {
      on = false;
    };
  }, [ids]);
  return rows;
}

/** Takes a project out of Hub, at the end of its Details, after asking (B145, W27). */
export function RemoveProject({
  project,
  leaves,
  remove,
}: {
  project: Project;
  leaves: Leaves;
  remove: () => void;
}) {
  const [asks, ask] = useState(false);
  const [exports, showExport] = useState(false);
  const words = removalWords(project, leaves);
  return (
    <section className="project-remove" aria-label="Export or remove this project">
      {canExport() && (
        <button type="button" className="soft" onClick={() => showExport(true)}>
          Export plan…
        </button>
      )}
      {exports && <ExportPlan project={project} close={() => showExport(false)} />}
      <button type="button" className="soft" onClick={() => ask(true)}>
        Remove from Hub…
      </button>
      <small>
        This hides the project but doesn't delete anything. Your files stay where they are.
      </small>
      {asks && (
        <SureDialog
          text={words.ask}
          yes="Remove from Hub"
          no="Keep it"
          more={[
            ...[words.what, words.back].map((text): ReactNode => text),
            ...words.agents.map(({ text, names }) => <Named key={text} text={text} name={names} />),
            ...(canExport()
              ? [
                  <button
                    type="button"
                    className="soft"
                    key="export"
                    onClick={() => {
                      ask(false);
                      showExport(true);
                    }}
                  >
                    Export its plan first…
                  </button>,
                ]
              : []),
          ]}
          answer={(sure) => {
            ask(false);
            if (sure) remove();
          }}
        />
      )}
    </section>
  );
}

/** Every project that is out of Hub, with the way back for each. Nothing here erases one. */
export function RemovedProjects({
  rows,
  putBack,
  close,
}: {
  rows: readonly RemovedProject[];
  putBack: (id: string) => Promise<PutBack>;
  close: () => void;
}) {
  const box = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** What came back last. The bar says it too, under this window. */
  const [back, setBack] = useState("");
  /** Where the one stood whose button was pressed, which goes with it. */
  const pressed = useRef<number>(undefined);
  useEffect(() => showDialog(box.current), []);
  const ids = rows.map(({ id }) => id).join();
  useEffect(() => {
    if (busy || pressed.current === undefined) return;
    const all = box.current?.querySelectorAll<HTMLElement>("li>button");
    const next = all?.[Math.min(pressed.current, all.length - 1)];
    (next ?? box.current?.querySelector<HTMLElement>("button"))?.focus();
  }, [ids, busy]);
  return (
    <dialog
      className="queue removed-projects"
      aria-labelledby="removed-projects"
      ref={box}
      onClose={close}
    >
      <div className="row">
        <h2 id="removed-projects">Removed projects</h2>
        <button type="button" className="soft" aria-label="Close" onClick={close}>
          <X size={18} />
        </button>
      </div>
      <p>
        Hub still has everything from these projects and hasn't touched their files. Restore one to
        get it back as you left it. Agents with access to that project only will need access again.
      </p>
      {error && (
        <p role="alert">
          <Said text={error} />
        </p>
      )}
      <p role="status">
        <Said text={back} />
        {!rows.length && " There are no more removed projects."}
      </p>
      <ul>
        {rows.map((row, i) => (
          <li key={row.id}>
            <div>
              <b>
                <bdi>{row.title}</bdi>
              </b>
              <small>
                {hadWords(row)}, removed {moment(row.at)}
              </small>
              {row.folders.map((path) => (
                <small key={path} className="folder-path">
                  <bdi>{path}</bdi>
                </small>
              ))}
            </div>
            <button
              type="button"
              className="soft"
              aria-label={`Restore ${row.title}`}
              disabled={busy}
              onClick={async () => {
                pressed.current = i;
                setBusy(true);
                setError("");
                setBack("");
                const { ok, text } = await putBack(row.id);
                setBusy(false);
                (ok ? setBack : setError)(text);
              }}
            >
              Restore
            </button>
          </li>
        ))}
      </ul>
    </dialog>
  );
}
