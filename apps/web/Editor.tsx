import { type FormEvent, useEffect, useRef, useState } from "react";
import { change, type Project } from "../../packages/contracts";
import { submit } from "./catalog";

function split(text: string) {
  return text
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
}
export function Editor({
  project: p,
  close,
  saved,
}: {
  project?: Project;
  close: () => void;
  saved: (item: Project) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(p?.title ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const retry = useRef({ body: "", id: "" });
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const values = new FormData(e.currentTarget);
    const data = Object.fromEntries(values);
    const fields = {
      ...data,
      title,
      categories: split(String(data.categories)),
      tags: split(String(data.tags)),
      revisitDate: data.revisitDate || null,
    };
    const body = JSON.stringify(fields);
    if (retry.current.body !== body) retry.current = { body, id: crypto.randomUUID() };
    const parsed = change.safeParse({
      version: 2,
      id: p?.id,
      requestId: retry.current.id,
      expectedRevision: p?.revision ?? 0,
      fields,
    });
    if (!parsed.success) {
      setError(
        "Check the date and labels. Use up to 32 unique labels of at most 80 characters each.",
      );
      return;
    }
    setBusy(true);
    try {
      const response = await submit(parsed.data);
      if (response.ok) {
        saved(response.project);
        return;
      }
      if (response.reason === "conflict") {
        setError(
          "This project has changed. Copy your edits, then reload to see the latest version.",
        );
        return;
      }
      setError("Could not save. Check the values and available storage.");
    } catch {
      setError("Could not confirm the save. Retry or reload to check the catalog.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={ref}
      className="editor"
      onClose={close}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
      aria-labelledby="editor-title"
    >
      <form onSubmit={save}>
        <h2 id="editor-title">{p ? "Edit project" : "New project"}</h2>
        <label>
          Title
          <input
            value={title}
            required
            maxLength={160}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Give your project a name"
          />
        </label>
        <div className="pair">
          <label>
            Status
            <select name="status" defaultValue={p?.status ?? "Planned"}>
              {["Planned", "Active", "Paused"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label>
            Priority
            <select name="priority" defaultValue={p?.priority ?? "Normal"}>
              {["Low", "Normal", "High"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="pair">
          <label>
            Categories
            <input
              name="categories"
              placeholder="Comma separated"
              defaultValue={p?.categories.join(", ")}
            />
          </label>
          <label>
            Tags
            <input name="tags" placeholder="Comma separated" defaultValue={p?.tags.join(", ")} />
          </label>
        </div>
        <label>
          Status brief
          <textarea name="brief" maxLength={16000} defaultValue={p?.brief} />
        </label>
        <label>
          Next action
          <input name="nextAction" maxLength={1000} defaultValue={p?.nextAction} />
        </label>
        <div className="pair">
          <label>
            Resume conditions
            <input name="resumeConditions" maxLength={2000} defaultValue={p?.resumeConditions} />
          </label>
          <label>
            Revisit date
            <input name="revisitDate" type="date" defaultValue={p?.revisitDate ?? ""} />
          </label>
        </div>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" onClick={close} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy || !title.trim()}>
            {busy ? "Saving…" : p ? "Save changes" : "Create project"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
