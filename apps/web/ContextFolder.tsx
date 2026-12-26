import { useEffect, useState } from "react";
import type { Project } from "../../packages/contracts";
import {
  type ContextRequest,
  type ContextState,
  contextResult,
} from "../../packages/contracts/context";
import { atTime } from "../../packages/core/dates";
import { Help } from "./Help";

/**
 * The shared context folder (ADR 0037): where Hub writes plain Markdown pages
 * for people and agents, which projects are left out, and which files Hub left
 * alone because someone edited them.
 */
export function ContextSettings({ projects }: { projects: Project[] }) {
  const [state, set] = useState<ContextState>();
  const [folder, setFolder] = useState("");
  const [message, say] = useState("");
  const [busy, wait] = useState(false);
  async function send(request: ContextRequest, done = "") {
    wait(true);
    say("");
    try {
      const result = contextResult.parse(await window.portfolio?.context?.(request));
      set(result.state);
      if (request.type === "choose") {
        if (result.chosen) setFolder(result.chosen);
      } else if (request.type !== "status") setFolder(result.state.folder);
      say(result.state.problem ?? done);
    } catch {
      say("Hub couldn't change the context folder. Try again.");
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    void send({ type: "status" }).then(() => undefined);
  }, []);
  useEffect(() => {
    if (state && !folder) setFolder(state.folder);
  }, [state, folder]);
  if (!window.portfolio?.context)
    return <p className="note">The context folder only works in the desktop app.</p>;
  if (!state) return <p role="status">Loading…</p>;
  const excluded = new Set(state.excluded);
  const changed = folder.trim() !== state.folder;
  return (
    <section
      className="reading context-settings"
      aria-label="Context folder"
      data-unsaved={changed || undefined}
    >
      <h3>
        Context folder{" "}
        <Help label="About the context folder">
          Hub writes what's in it into a folder: a README, a page about what's going on in all your
          projects, and a page for each project. Hub never reads these pages back.
        </Help>
      </h3>
      <p className="note choose-one">
        This is a copy of your projects for agents that can't connect to Hub, or for you to read
        outside Hub. Agents that you've given access don't need it, since Hub tells them the same
        and more. You'll usually need only one of the two.
      </p>
      <label className="check">
        <input
          type="checkbox"
          checked={state.enabled}
          disabled={busy || !folder.trim()}
          onChange={(e) =>
            void send(
              { type: "configure", enabled: e.target.checked, folder: folder.trim() },
              e.target.checked
                ? "Hub is writing the folder."
                : "Hub has stopped writing to it. The files stay where they are.",
            )
          }
        />
        Keep a context folder
      </label>
      <div className="row">
        <label className="grow">
          Folder
          <input value={folder} onChange={(e) => setFolder(e.target.value)} />
        </label>
        <button
          type="button"
          className="soft"
          disabled={busy}
          onClick={() => void send({ type: "choose" })}
        >
          Choose…
        </button>
        <button
          type="button"
          className="soft"
          disabled={busy || !changed || !folder.trim()}
          onClick={() =>
            void send(
              { type: "configure", enabled: state.enabled, folder: folder.trim() },
              "The folder is saved.",
            )
          }
        >
          Save folder
        </button>
      </div>
      {state.synced && (
        <p className="warning">
          This folder is in {state.synced}. The pages are plain text, so everything in them goes
          wherever {state.synced} takes it.
        </p>
      )}
      {state.enabled && (
        <p className="note">
          {state.writtenAt ? `Hub last wrote to it ${atTime(state.writtenAt)}. ` : ""}
          Anything you change is in it a few seconds later.{" "}
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() => void send({ type: "write" }, "The folder is up to date.")}
          >
            Write now
          </button>
        </p>
      )}
      <div role="status">{message}</div>
      {state.edited.length > 0 && (
        <>
          <h4>Files Hub left alone</h4>
          <p className="note">
            Somebody changed these, or they aren't from Hub, so Hub doesn't write over them. Delete
            one or undo the change, and Hub writes it again.
          </p>
          <ul className="edited-files" aria-label="Files Hub left alone">
            {state.edited.map((f) => (
              <li key={f}>
                <code>{f}</code>
              </li>
            ))}
          </ul>
        </>
      )}
      {state.enabled && (
        <p className="note">
          Agents can leave you notes in <code>projects/&lt;KEY&gt;/handoffs/</code>, where KEY is
          the letters in front of the project's issue numbers. A note waits in your Inbox until you
          use or dismiss it. Then it moves to the folder <code>done/</code>.
        </p>
      )}
      {state.skipped.length > 0 && (
        <>
          <p className="note">
            Hub can't take these notes. They're too large, have a name Hub can't use or aren't plain
            files.
          </p>
          <ul className="edited-files" aria-label="Notes Hub can't take">
            {state.skipped.map((f) => (
              <li key={f}>
                <code>{f}</code>
              </li>
            ))}
          </ul>
        </>
      )}
      <h4>Projects in the folder</h4>
      <ul className="context-projects" aria-label="Projects in the folder">
        {projects.map((p) => (
          <li key={p.id}>
            <label className="check">
              <input
                type="checkbox"
                checked={!excluded.has(p.id)}
                disabled={busy}
                onChange={(e) =>
                  void send(
                    { type: "exclude", projectId: p.id, excluded: !e.target.checked },
                    e.target.checked ? `${p.title} is in the folder.` : `${p.title} is left out.`,
                  )
                }
              />
              {p.title}
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}
