import { type FormEvent, useContext, useEffect, useRef, useState } from "react";
import { change, type Project } from "../../packages/contracts";
import { display, labelIds } from "../../packages/contracts/preferences";
import { Artwork, type DraftCover, prepareCover } from "./Artwork";
import { submit } from "./catalog";
import { Labels } from "./Labels";
import { Config, Options } from "./Settings";
export function Editor({
  project: current,
  title: suggested,
  close,
  saved,
}: {
  project?: Project;
  /** A title to start from, such as a harness session name. Nothing else is copied. */
  title?: string;
  close: () => void;
  saved: (item: Project) => void;
}) {
  const prefs = useContext(Config);
  // The project as it was when the editor opened. It sends back every field, so a
  // change since, by one of the owner's own answers too, must refuse the save (B60).
  const [p] = useState(current);
  const [categories, setCategories] = useState(
    p?.categories.map((id) => display(prefs.categories, id)).join(", ") ?? "",
  );
  const [tags, setTags] = useState(p?.tags.map((id) => display(prefs.tags, id)).join(", ") ?? "");
  const ref = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [cover, setCover] = useState(p?.cover);
  const [draft, setDraft] = useState<DraftCover>();
  async function choose(file: File) {
    setBusy(true);
    setError("");
    try {
      const next = await prepareCover(file);
      setDraft(next);
      setCover(next.digest);
    } catch {
      setError(
        "Hub can't use this picture. Choose a PNG, JPEG or WebP file of up to 8 MB, with at most 24 megapixels and 10,000 pixels on a side.",
      );
    } finally {
      setBusy(false);
    }
  }
  const [title, setTitle] = useState(p?.title ?? suggested ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const retry = useRef({ body: "", id: "" });
  useEffect(() => {
    ref.current?.showModal();
    ref.current?.querySelector<HTMLInputElement>("input[required]")?.focus();
  }, []);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const values = new FormData(e.currentTarget);
    const data = Object.fromEntries(values);
    const fields = {
      ...data,
      cover,
      title,
      categories: labelIds(prefs.categories, String(data.categories)),
      tags: labelIds(prefs.tags, String(data.tags)),
      revisitDate: data.revisitDate || null,
      key: String(data.key ?? "").trim() || undefined,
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
        "Check the date, the labels and the letters in front of the number. You can have up to 32 labels, each different and at most 80 characters long. The letters are 2 to 6 letters or digits, and the first one is a letter.",
      );
      return;
    }
    setBusy(true);
    try {
      const response = await submit(parsed.data, draft?.jpeg);
      if (response.ok) {
        saved(response.project);
        return;
      }
      if (response.reason === "conflict") {
        setError(
          "This project has changed since you opened it, so nothing was saved. Copy what you typed, close this and open it again.",
        );
        return;
      }
      if (response.reason === "taken") {
        setError("Another project has those letters, or had them before. Choose different ones.");
        return;
      }
      setError(
        "Nothing was saved. Check what you typed and that there's enough free disk space, then try again.",
      );
    } catch {
      setError(
        "Hub couldn't confirm that this was saved. Try again, or close this and look at the project.",
      );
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
        <div className="cover-editor">
          <Artwork id={p?.id} title={title} cover={cover} draft={draft} />
          <div>
            <input
              type="file"
              ref={fileInput}
              hidden
              aria-label="Project cover"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void choose(file);
              }}
            />
            <button type="button" disabled={busy} onClick={() => fileInput.current?.click()}>
              {cover ? "Replace cover" : "Choose cover"}
            </button>
            {cover && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setDraft(undefined);
                  setCover(undefined);
                  setError("");
                }}
              >
                Remove cover
              </button>
            )}
            <small>PNG, JPEG or WebP, up to 8 MB</small>
          </div>
        </div>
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
        <label>
          Letters in front of the number
          <input
            name="key"
            defaultValue={p?.key}
            maxLength={6}
            autoComplete="off"
            spellCheck={false}
            pattern="[A-Za-z][A-Za-z0-9]{1,5}"
            placeholder={p ? undefined : "Suggested from the title"}
            aria-describedby="key-help"
          />
          <small id="key-help">
            Issues here are called {p?.key ?? "PS"}-12, for example. If you change the letters, the
            old ones still work.
          </small>
        </label>
        <div className="pair">
          <label>
            Status
            <select name="status" defaultValue={p?.status ?? prefs.defaultStatus}>
              <Options rows={prefs.statuses} />
            </select>
          </label>
          <label>
            Priority
            <select name="priority" defaultValue={p?.priority ?? prefs.defaultPriority}>
              <Options rows={prefs.priorities} />
            </select>
          </label>
        </div>
        <div className="pair">
          <Labels
            name="categories"
            label="Categories"
            rows={prefs.categories}
            value={categories}
            change={setCategories}
          />
          <Labels name="tags" label="Tags" rows={prefs.tags} value={tags} change={setTags} />
        </div>
        <label>
          Where the project stands
          <textarea name="brief" maxLength={16000} defaultValue={p?.brief} />
        </label>
        <label>
          Next action
          <input name="nextAction" maxLength={1000} defaultValue={p?.nextAction} />
        </label>
        <div className="pair">
          <label>
            When to continue
            <input name="resumeConditions" maxLength={2000} defaultValue={p?.resumeConditions} />
          </label>
          <label>
            Come back to it on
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
