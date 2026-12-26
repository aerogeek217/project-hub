import { type ReactNode, useContext, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { AccessState } from "../../packages/contracts/clients";
import type { RuleRole, RulesState } from "../../packages/contracts/rules";
import { returnsMost, type WorkflowChange } from "../../packages/contracts/runs";
import {
  programLine,
  type RolePick,
  runnerFolder,
  runnerSettings,
  runningNow,
  type Seen,
  turnLine,
} from "../../packages/core/runningWork";
import type { AgentView } from "./ClientAccess";
import { Copy, RoleMessage } from "./RoleMessage";
import { Config } from "./Settings";
import { age, ago } from "./time";
import "./running.css";

/** What Hub can see of a step now. */
function Now({ seen }: { seen: Seen }) {
  return (
    <p className="running-now" data-ok={seen.ok}>
      {seen.says}
    </p>
  );
}
/** What it needs of the app, which the browser demo hasn't. */
export type Running = {
  state: AccessState;
  update: (next: AccessState) => void;
  go: (view: AgentView) => void;
};
/**
 * Running work with agents (B121, ADR 0065), a part of the page "How agents work" (B156): how to let
 * agents go through the owner's list, by hand or with a runner. It is there to read. All it can
 * change are the two settings on it, which are off until the owner turns them on. What to tell a
 * coordinator, a worker and a checker are documents of the owner's, or else Hub's own texts.
 */
export function RunningWork({
  projects,
  state,
  update,
  go,
  rules,
  openDocument,
  writeMessage,
}: Running & {
  projects: Project[];
  /** Undefined while Hub can't read the owner's documents. */
  rules: RulesState | undefined;
  openDocument: (document: string) => void;
  /** The owner writes what they tell one of the three themselves. */
  writeMessage: (role: RuleRole) => void;
}) {
  const { review: standard } = useContext(Config);
  const now = Date.now();
  const seen = runningNow(projects, state, standard, (at) => ago(age(at, now)));
  const access = (
    <button type="button" className="text-link" onClick={() => go("access")}>
      Agent access
    </button>
  );
  const message = (role: RuleRole) => (
    <RoleMessage role={role} state={rules} open={openDocument} write={writeMessage} />
  );
  return (
    <section className="running-work" aria-label="Running work with agents">
      <h2 tabIndex={-1}>Running work with agents</h2>
      <p>
        This is how to let agents work through your list one issue after another, with one checking
        what another did. <b>It's optional.</b> Hub works the same without it, and nothing here
        starts by itself.
      </p>
      <p>
        Hub keeps the list, the order and the checks. It never starts an agent. You do that, in a
        chat or with the runner in step 5.
      </p>

      <Step n={1} title="Start with a coordinator in a chat">
        <p>
          A coordinator keeps your backlog in order. When work is finished, a separate checker tries
          to break it, and passes it on or sends it back. Then the coordinator merges what passed,
          runs the checks and closes it. Give an agent full access under {access}, name it
          Coordinator, connect it, and tell it this:
        </p>
        {message("coordinator")}
        <Now seen={seen.coordinator} />
        <p>Then open another chat for the work, with a name of its own, and tell that one this:</p>
        {message("worker")}
        <p>
          And open one for the checks, with full access and a name of its own as well, such as
          Checker. Tell that one this:
        </p>
        {message("checker")}
      </Step>

      <Step n={2} title="Give each role its own name">
        <p>
          Hub tells agents apart by name, and nobody can check or close their own work. So a worker,
          a checker and a coordinator each need a name. The runner in step 5 calls the checker a
          reviewer. Add one for each under {access}, with permanent full access. In its setup,
          choose <b>One folder</b> or <b>One run</b> when the same app has more than one of them.
          With <b>This app</b>, every session of the app has that name.
        </p>
        <Now seen={seen.names} />
      </Step>

      <Step n={3} title="Set the order">
        <p>
          Agents take the first issue in the <b>Backlog</b> that's ready. You set the order there,
          under Issues, for each project, and the priority of a project says which one comes first.
          Agents leave alone what's on hold, waits for something else, is assigned to someone or
          belongs to an epic that comes later.
        </p>
        <p>
          A coordinator may move issues in the backlog. It may also change an issue's priority, its
          due date, what it belongs to and what it waits for, and when an epic comes. It gives a
          reason for each change. You find the changes in the backlog, where <b>Undo</b> takes one
          back. If you'd rather keep the order to yourself, tell the coordinator to leave it.
        </p>
      </Step>

      <Step n={4} title="Choose how much you check">
        <p>
          That's <b>Your checks</b> at the top of each project. Choose your coordinator there too,
          because then only that agent or you can close what others finish. The coordinator names
          the checker on each issue. The checker looks first, and passes the work on or sends it
          back.
        </p>
        <p>
          On <b>Delegated</b> the coordinator then closes it. On <b>Checkpoints</b> it closes only
          small things that nobody sees, and the rest comes to you. On <b>Hands-on</b> you check
          everything. Questions, concerns, the last issue of a requirement and anything about
          security or your data come to you at every level.
        </p>
        <Now seen={seen.levels} />
        <p>
          Two agents can send the same issue back and forth for a long time. You can have it come to
          you instead:
        </p>
        <Returns projects={projects} state={state} update={update} />
      </Step>

      <Step n={5} title="Or let the runner start the agents">
        <p>
          The runner is a small program that comes with Hub. You start it in a terminal, and say
          each time how long it may run. It starts one fresh session for each issue, in a separate
          copy of the project's folder, so no session gets too long. It uses the Claude Code and
          Codex programs you have signed in to, and your plans' limits. It merges and sends nothing.
        </p>
        <Runner projects={projects} state={state} />
        <Now seen={seen.runs} />
        <ul>
          <li>
            <b>It stops when its time is up,</b> or as soon as the computer wakes if it was asleep
            then. To stop it sooner, press Ctrl-C once. Either way it ends its sessions, and their
            issues are free again.
            <b> Pause all agents</b> on Agents keeps it from starting anything.
          </li>
          <li>
            <b>At a usage limit</b> the agents on that service wait until it lifts. Those on the
            other service go on.
          </li>
          <li>
            <b>What an agent may do</b> is set in Claude Code and Codex. The runner refuses to start
            one with its permissions switched off. Allow only what the work needs, because an issue
            can hold text that somebody else wrote.
          </li>
        </ul>
        <StayOpen state={state} update={update} />
      </Step>

      <Step n={6} title="When something is stuck">
        <ul>
          <li>
            <b>Nothing starts.</b> Look at the top of the backlog. It says why an issue can't start,
            and so does the runner's dry run. Often it's on hold, it waits for another issue, or its
            plan is waiting for you.
          </li>
          <li>
            <b>Everything is waiting for you.</b> Look at the Inbox, and at step 4.
          </li>
          <li>
            <b>An agent stopped reporting.</b> After 30 minutes without a word from it, another
            agent can take its issue, unless it said that it waits for something longer. You see the
            agent under Stuck on Agents.
          </li>
          <li>
            <b>Heavy jobs get in each other's way,</b> such as two full test runs at once. Put this
            in front of the command, and they take turns:
            {state.runtime && state.script && (
              <Copy
                text={turnLine({ runtime: state.runtime, script: state.script })}
                label="the command that makes jobs take turns"
              />
            )}
            An agent in a sandbox needs to be allowed to write in <code>.project-hub</code> in your
            home folder for this.
          </li>
        </ul>
      </Step>
    </section>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h3>
        {n}. {title}
      </h3>
      {children}
    </section>
  );
}

/** Changes one of the owner's settings, and says when that didn't work. */
function useChange(update: (next: AccessState) => void) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function change(change: WorkflowChange) {
    setBusy(true);
    setFailed(false);
    try {
      const next = await window.portfolio?.access({ type: "workflow", change });
      if (!next) throw Error();
      update(next);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  const alert = failed && <p role="alert">That wasn't saved. Try again.</p>;
  return { change, busy, alert };
}

/** After how many returns a project's work comes to the owner (B117). Off for every project at first. */
function Returns({
  projects,
  state,
  update,
}: {
  projects: Project[];
  state: AccessState;
  update: (next: AccessState) => void;
}) {
  const [picked, pick] = useState("");
  const { change, busy, alert } = useChange(update);
  const id = projects.some((p) => p.id === picked) ? picked : (projects[0]?.id ?? "");
  const returns = state.workflow?.returns ?? {};
  const set = projects.filter((p) => returns[p.id]);
  if (!projects.length || !state.workflow) return null;
  return (
    <div className="running-setting">
      <label>
        Project
        <select value={id} onChange={(e) => pick(e.target.value)}>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
      </label>
      <label>
        Bring an issue to me after agents have sent it back
        <select
          value={returns[id] ?? ""}
          disabled={busy}
          onChange={(e) =>
            void change({ projectId: id, returns: e.target.value ? Number(e.target.value) : null })
          }
        >
          <option value="">Never</option>
          {Array.from({ length: returnsMost }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {n === 1 ? "Once" : `${n} times`}
            </option>
          ))}
        </select>
      </label>
      {set.length > 0 && (
        <p>
          Switched on for{" "}
          {set
            .map((p) => `${p.title} (${returns[p.id] === 1 ? "once" : `${returns[p.id]} times`})`)
            .join(", ")}
          .
        </p>
      )}
      {alert}
    </div>
  );
}

/** Closing the window leaves Hub open (B118). Off at first. */
function StayOpen({ state, update }: { state: AccessState; update: (next: AccessState) => void }) {
  const { change, busy, alert } = useChange(update);
  if (!state.workflow) return null;
  return (
    <div className="running-setting">
      <label className="check">
        <input
          type="checkbox"
          checked={state.workflow.stayOpen}
          disabled={busy}
          onChange={(e) => void change({ stayOpen: e.target.checked })}
        />
        Keep Hub open when I close its window
      </label>
      <p>
        Agents lose their connection when Hub closes. With this on, Hub stays in the menu bar, or in
        the notification area on Windows, until you quit it.
      </p>
      {alert}
    </div>
  );
}

const none = "";
/** A settings file and the commands, filled in with what Hub knows. */
function Runner({ projects, state }: { projects: Project[]; state: AccessState }) {
  const kept = state.grants.flatMap(({ name, grantFile }) =>
    grantFile ? [{ name, grantFile }] : [],
  );
  const [project, pick] = useState("");
  const [names, setNames] = useState<Record<string, string>>({});
  const [services, setServices] = useState<Record<string, RolePick["service"]>>({});
  const { runtime, script } = state;
  if (!runtime || !script) return null;
  if (!kept.length || !projects.length)
    return (
      <p className="note">
        {projects.length
          ? "First add an agent with permanent full access for the worker, as in step 2. Then its settings file appears here."
          : "Add a project first. Then its settings file appears here."}
      </p>
    );
  const chosen = projects.find((p) => p.id === project) ?? projects[0];
  const roleOf = (role: string, needed = false): RolePick | undefined => {
    const name = names[role] ?? none;
    const grant = kept.find((g) => g.name === name) ?? (needed ? kept[0] : undefined);
    return grant && { grantFile: grant.grantFile, service: services[role] ?? "claude" };
  };
  const worker = roleOf("worker", true);
  if (!chosen || !worker) return null;
  const [reviewer, coordinator] = [roleOf("reviewer"), roleOf("coordinator")];
  const shared =
    reviewer?.grantFile === worker.grantFile || coordinator?.grantFile === worker.grantFile;
  const hub = { runtime, script };
  const folder = runnerFolder(worker.grantFile);
  const file = `${folder}${folder.includes("\\") ? "\\" : "/"}settings.json`;
  const text = runnerSettings(hub, [chosen], {
    worker,
    ...(reviewer ? { reviewer } : {}),
    ...(coordinator ? { coordinator } : {}),
  });
  const line = (args: string[]) => programLine(hub, "runner", ["--settings", file, ...args]);
  const role = (id: string, label: string, needed = false) => (
    <div className="running-role">
      <label>
        {label}
        <select
          value={names[id] ?? (needed ? kept[0]?.name : none)}
          onChange={(e) => setNames({ ...names, [id]: e.target.value })}
        >
          {!needed && <option value={none}>None</option>}
          {kept.map((g) => (
            <option key={g.name} value={g.name}>
              {g.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        {label} runs in
        <select
          value={services[id] ?? "claude"}
          onChange={(e) =>
            setServices({ ...services, [id]: e.target.value === "codex" ? "codex" : "claude" })
          }
        >
          <option value="claude">Claude Code</option>
          <option value="codex">Codex</option>
        </select>
      </label>
    </div>
  );
  return (
    <details className="running-runner">
      <summary>Set up the runner</summary>
      <div className="running-setting">
        <label>
          Project for the runner
          <select value={chosen.id} onChange={(e) => pick(e.target.value)}>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </label>
        {role("worker", "Worker", true)}
        {role("reviewer", "Reviewer")}
        {role("coordinator", "Coordinator")}
      </div>
      {shared && (
        <p role="alert">
          The worker has the same name as another role. Give each its own, or nobody can check the
          work.
        </p>
      )}
      {worker.service === "codex" && (
        <p role="note">
          Codex's documentation says that its sandbox can't commit in a folder like the runner's.
          Claude Code as the worker and Codex as the reviewer should work.
        </p>
      )}
      <p>
        Save this as <code>{file}</code>. It holds no secret, only where Hub keeps each name's
        sign-in. Check the project's folder and the name of its main branch.
      </p>
      <Copy text={text} label="the settings file" />
      <p>
        Nobody can answer a permission question in these sessions, so what isn't allowed is refused.
        For Claude Code this file allows Hub's tools, edits and commits. Add the commands that build
        and test your project, such as <code>"Bash(pnpm test *)"</code>.
      </p>
      <p>Do a dry run first. It says what would start, and starts nothing:</p>
      <Copy text={line(["--dry-run"])} label="the dry run" />
      <p>
        Then start it. Leave that window open, because the time limit works only while the runner
        does. This one stops after 3 hours:
      </p>
      <Copy text={line(["--for", "3h"])} label="the command that starts the runner" />
      <p>
        For another time, replace <code>--for 3h</code> with <code>--for 45m</code> or{" "}
        <code>--until 23:30</code>, or with <code>--no-limit</code> to let it go on until you stop
        it.
      </p>
    </details>
  );
}
