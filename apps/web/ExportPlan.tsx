import { useEffect, useId, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { PlanReply } from "../../packages/contracts/plans";
import { Named } from "./Said";
import { showDialog } from "./showDialog";

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** What goes into the file, in one sentence. */
function inIt({ open, done, decisions, files }: NonNullable<PlanReply["look"]>) {
  const parts = [
    open ? `${count(open, "open issue")} in full` : "",
    done === 1 ? "the result of 1 finished issue" : "",
    done > 1 ? `the results of ${done} finished issues` : "",
    decisions ? count(decisions, "decision") : "",
  ].filter(Boolean);
  const all =
    parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "");
  const beside = files
    ? ` ${count(files, "picture or file goes", "pictures and files go")} in a folder next to it.`
    : "";
  return `${all ? `It has ${all}.` : "This project has no issues yet."}${beside}`;
}

/** Whether this can be done here. Not in the demo, which has no files of the owner's. */
export const canExport = () => !!window.portfolio?.exportPlan;

/**
 * Takes the plan of a project out of Hub as a file to read (B228, PH-144). It shows all of the text
 * first. Where it goes is the owner's choice in the system's own window.
 */
export function ExportPlan({ project, close }: { project: Project; close: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [look, setLook] = useState<PlanReply["look"]>();
  const [saved, setSaved] = useState<PlanReply["saved"]>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [left, setLeft] = useState<string>();
  useEffect(() => showDialog(box.current), []);
  useEffect(() => {
    let on = true;
    window.portfolio
      ?.exportPlan?.({ do: "look", projectId: project.id })
      .then((reply) => {
        if (!on) return;
        if (reply.look) setLook(reply.look);
        else setProblem("Hub couldn't put the plan together. Close this and try again.");
      })
      .catch(
        () => on && setProblem("Hub couldn't put the plan together. Close this and try again."),
      );
    return () => {
      on = false;
    };
  }, [project.id]);
  async function save() {
    setBusy(true);
    setProblem("");
    setLeft(undefined);
    try {
      const reply = await window.portfolio?.exportPlan?.({ do: "save", projectId: project.id });
      if (reply?.saved) setSaved(reply.saved);
      else if (reply?.problem) {
        setProblem("Hub couldn't save the plan there. Choose another folder and try again.");
        setLeft(reply.left);
      }
    } catch {
      setProblem("Hub couldn't save the plan. Try again.");
    } finally {
      setBusy(false);
    }
  }
  async function show() {
    const reply = await window.portfolio?.exportPlan?.({ do: "show" }).catch(() => undefined);
    if (!reply || reply.problem) setProblem("Hub can't find that file any more.");
  }
  return (
    <dialog className="export-plan" aria-labelledby={id} ref={box} onClose={close}>
      <h2 id={id}>Export plan</h2>
      {saved ? (
        <div role="status">
          <p>
            Saved as <bdi>{saved.file}</bdi>.
            {saved.folder && (
              <>
                {" "}
                The pictures and files are in <bdi>{saved.folder}</bdi> next to it.
              </>
            )}
          </p>
          {saved.lost > 0 && (
            <p>
              {count(saved.lost, "picture is", "pictures are")} missing, because Hub's own copy is
              gone or damaged.
            </p>
          )}
        </div>
      ) : (
        <>
          <p>
            <Named
              text={`Hub writes the plan of ${project.title} to a text file that anyone can read. ${look ? inIt(look) : ""}`}
              name={project.title}
            />
          </p>
          <p>Hub won't update the file later. You can export the plan again at any time.</p>
          {look?.github && (
            <p className="export-public">
              This project is on GitHub. If the repository is public, everyone can read the plan
              once it's added there.
            </p>
          )}
          {look && (
            <section aria-label="Preview of the file">
              {/* biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, also by keyboard */}
              <pre tabIndex={0}>{look.text}</pre>
            </section>
          )}
        </>
      )}
      {problem && (
        <p role="alert">
          {problem}
          {left && (
            <>
              {" "}
              An unfinished copy is still there, so delete it yourself: <bdi>{left}</bdi>
            </>
          )}
        </p>
      )}
      <div className="export-acts">
        <button type="button" className="soft" onClick={() => box.current?.close()}>
          {saved ? "Close" : "Cancel"}
        </button>
        {saved ? (
          <button type="button" className="primary" onClick={() => void show()}>
            Show in folder
          </button>
        ) : (
          <button
            type="button"
            className="primary"
            disabled={!look || busy}
            onClick={() => void save()}
          >
            Save as…
          </button>
        )}
      </div>
    </dialog>
  );
}
