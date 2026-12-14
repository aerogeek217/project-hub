import { useEffect, useState } from "react";
import type { Team, TeamCommand } from "../../packages/contracts/team";
import { availability, scopes } from "../../packages/core/team";
import type { Send } from "./Operations";

export function Teams({ teams, send }: { teams: Team[]; send: Send }) {
  const [selected, choose] = useState("");
  const team = teams.find((t) => t.id === selected) ?? teams.at(-1);
  const command = (command: TeamCommand) => send({ type: "team", command });
  return (
    <>
      <h3>Local review team</h3>
      <p>
        Two deterministic agents prepare one issue. You control the handoff and final publication.
        Each agent action uses one unit. No network or paid model.
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const fields = new FormData(form);
          if (
            await command({
              type: "open",
              goal: String(fields.get("goal")),
              evidence: String(fields.get("evidence")),
              budget: Number(fields.get("budget")),
            })
          ) {
            choose("");
            form.reset();
          }
        }}
      >
        <label>
          Goal
          <input required name="goal" maxLength={500} />
        </label>
        <label>
          Expected evidence
          <input
            required
            name="evidence"
            maxLength={500}
            placeholder="Record three measurements in a test report"
          />
        </label>
        <label>
          Action budget
          <input required name="budget" type="number" min={1} max={6} defaultValue={3} />
        </label>
        <small>
          Planner · {scopes.Planner}
          <br />
          Reviewer · {scopes.Reviewer}
          <br />
          Grants last 30 minutes. Allow two actions for a first pass and one for each repeat review.
          Your decisions are free.
        </small>
        <button type="submit" className="primary">
          Authorize team
        </button>
      </form>
      {team && (
        <>
          <form>
            <label>
              Team history
              <select value={team.id} onChange={(e) => choose(e.target.value)}>
                {teams.map((t, i) => (
                  <option value={t.id} key={t.id}>
                    {i + 1} · {t.goal}
                  </option>
                ))}
              </select>
            </label>
          </form>
          <Assignment key={team.id} team={team} command={command} />
        </>
      )}
    </>
  );
}
function Assignment({
  team: t,
  command,
}: {
  team: Team;
  command: (cmd: TeamCommand) => Promise<boolean>;
}) {
  const [edit, setEdit] = useState(false);
  const [, refresh] = useState(0);
  const expires = t.grants[0].expires;
  useEffect(() => {
    const delay = Date.parse(expires) - Date.now();
    if (delay <= 0) return;
    const timer = setTimeout(() => refresh((n) => n + 1), delay + 10);
    return () => clearTimeout(timer);
  }, [expires]);
  const state = availability(t),
    id = t.id;
  const active = t.stage !== "Published" && t.stage !== "Revoked";
  return (
    <div>
      <div className="row">
        <h3>Team · {state}</h3>
        <b>
          {t.spent} / {t.budget} actions used
        </b>
      </div>
      <p>{t.goal}</p>
      <small>Requested evidence · {t.evidence}</small>
      <div className="pair">
        {t.grants.map((g) => (
          <article key={g.id}>
            <b>{g.role}</b>
            <p>{scopes[g.role]}</p>
            <small>
              {g.revoked
                ? "Revoked"
                : active
                  ? `Expires ${new Date(g.expires).toLocaleString()}`
                  : "Closed"}
            </small>
            {active && (
              <div className="actions">
                <button type="button" onClick={() => command({ type: "revoke", id, role: g.role })}>
                  Revoke {g.role}
                </button>
              </div>
            )}
          </article>
        ))}
      </div>
      {t.proposal && (
        <article>
          <b>{t.proposal.title}</b>
          <p>{t.proposal.evidence}</p>
          <small>{t.audit.at(-1)?.message}</small>
        </article>
      )}
      {state === "Published" && <p>Issue created. Find it in Work.</p>}
      {(state === "Budget exhausted" || state === "Grant expired") && (
        <p>Delegation stopped. Authorize a new team to continue.</p>
      )}
      {active && state === t.stage && (
        <div className="actions">
          {state === "Assigned" && (
            <button
              type="button"
              onClick={() => command({ type: "delegate", id, role: "Planner" })}
            >
              Run planner
            </button>
          )}
          {!edit && state === "Owner review" && (
            <button type="button" onClick={() => command({ type: "handoff", id })}>
              Approve handoff
            </button>
          )}
          {!edit && state === "Handed off" && (
            <button
              type="button"
              onClick={() => command({ type: "delegate", id, role: "Reviewer" })}
            >
              Run reviewer
            </button>
          )}
          {!edit && state === "Reviewed" && (
            <button type="button" onClick={() => command({ type: "publish", id })}>
              Approve and create issue
            </button>
          )}
          {t.proposal && t.spent < t.budget && (
            <button type="button" onClick={() => setEdit(!edit)}>
              {edit ? "Discard changes" : "Override draft"}
            </button>
          )}
        </div>
      )}
      {edit && t.proposal && active && state === t.stage && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const fields = new FormData(e.currentTarget);
            if (
              await command({
                type: "override",
                id,
                proposal: {
                  title: String(fields.get("title")),
                  evidence: String(fields.get("proof")),
                },
              })
            )
              setEdit(false);
          }}
        >
          <label>
            Revised title
            <input required maxLength={160} name="title" defaultValue={t.proposal.title} />
          </label>
          <label>
            Revised evidence
            <input required maxLength={500} name="proof" defaultValue={t.proposal.evidence} />
          </label>
          <button type="submit" className="primary">
            Replace and require review
          </button>
        </form>
      )}
      <details>
        <summary>Team audit · {t.audit.length} events</summary>
        {t.audit.map((e, i) => (
          <article key={i}>
            <b>{e.actor}</b> · {new Date(e.at).toLocaleString()}
            <p>{e.message}</p>
            <small>
              Authority · {e.authority} · {e.spent} actions used
            </small>
          </article>
        ))}
      </details>
    </div>
  );
}
