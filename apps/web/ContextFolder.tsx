import { useEffect, useState } from "react";
import type { Project } from "../../packages/contracts";
import {
  type ContextRequest,
  type ContextState,
  contextResult,
} from "../../packages/contracts/context";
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
      say("Could not change the context folder.");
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
  if (!window.portfolio?.context) return <p className="note">Available in the desktop app.</p>;
  if (!state) return <p role="status">Loading…</p>;
  const excluded = new Set(state.excluded);
  const changed = folder.trim() !== state.folder;
  return (
    <section className="reading context-settings" aria-label="Context folder">
      <h3>
        Context folder{" "}
        <Help label="About the context folder">
          Hub keeps a folder of Markdown pages from its catalog: README, NOW across projects and a
          context page per project. People and agents read it; Hub never reads the pages back.
          Agents leave notes for you in a project's handoffs folder.
        </Help>
      </h3>
      <p className="note choose-one">
        For agents that can't connect to Hub, or to read your projects outside Hub. Agents connected
        through MCP in Settings → Agent access get the same workflow guide and live project data
        from Hub, so they don't need this folder. You'll generally use one or the other.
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
                ? "Writing the context folder."
                : "Stopped. The files stay where they are.",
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
              "Folder saved on this computer.",
            )
          }
        >
          Save folder
        </button>
      </div>
      {state.synced && (
        <p className="warning">
          This folder is in {state.synced}. The pages are plain text, so your project briefs and
          work will sync wherever {state.synced} does.
        </p>
      )}
      {state.enabled && (
        <p className="note">
          {state.writtenAt ? `Written at ${new Date(state.writtenAt).toLocaleTimeString()}. ` : ""}
          Hub updates it a few seconds after a change.{" "}
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() => void send({ type: "write" }, "Written just now.")}
          >
            Write now
          </button>
        </p>
      )}
      <div role="status">{message}</div>
      {state.edited.length > 0 && (
        <>
          <h4>Preserve user files</h4>
          <p className="note">
            Hub left these alone because someone edited them or Hub did not write them. Delete or
            restore a file to let Hub write it again.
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
          Agents can leave notes in <code>projects/&lt;KEY&gt;/handoffs/</code>. Each waits in the
          Inbox until you accept or dismiss it, and then moves to <code>done/</code>.
        </p>
      )}
      {state.skipped.length > 0 && (
        <>
          <p className="note">
            Hub would not take these notes: too large, oddly named or not plain files.
          </p>
          <ul className="edited-files" aria-label="Notes Hub would not take">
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
