import { useEffect, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Access, Permission } from "../../packages/contracts/clients";
import { load } from "./catalog";
export function ClientAccess({
  project,
  update,
}: {
  project: Project;
  update: (p: Project) => void;
}) {
  const [current, setCurrent] = useState<Permission | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    function refresh() {
      window.portfolio
        ?.access({ type: "status" })
        .then((p) => {
          if (active) setCurrent(p);
        })
        .catch(() => {
          if (active) setMessage("Access status unavailable.");
        });
    }
    refresh();
    const timer = setInterval(refresh, 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  async function request(action: Access) {
    setBusy(true);
    setMessage("");
    try {
      const permission = await window.portfolio?.access(action);
      setCurrent(permission ?? null);
      if (action.type === "grant" && permission && permission.expires !== current?.expires)
        setMessage("Grant copied. Keep it private.");
      if (action.type === "revoke") setMessage("Access revoked.");
    } catch {
      setMessage("Could not change access. Refresh the project.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="locations">
      <summary>CLI and MCP access</summary>
      <p>
        {current
          ? `${current.projectId === project.id ? "This project" : "Another project"} · ${current.write ? "Work updates" : "Read only"} until ${new Date(current.expires).toLocaleTimeString()}`
          : "No active grant"}
      </p>
      <p>One project for one hour. A new grant replaces the previous one. Keep Project Hub open.</p>
      <div className="actions">
        <button
          type="button"
          disabled={busy}
          onClick={() => request({ type: "grant", projectId: project.id, write: false })}
        >
          Grant read access
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => request({ type: "grant", projectId: project.id, write: true })}
        >
          Grant work updates
        </button>
        {current && (
          <button type="button" disabled={busy} onClick={() => request({ type: "revoke" })}>
            Revoke access
          </button>
        )}
        <button
          type="button"
          onClick={async () => {
            try {
              const latest = (await load()).find((p) => p.id === project.id);
              if (!latest) throw Error();
              update(latest);
              setMessage("Project refreshed.");
            } catch {
              setMessage("Could not refresh.");
            }
          }}
        >
          Refresh project
        </button>
      </div>
      <p role="status">{message}</p>
    </details>
  );
}
