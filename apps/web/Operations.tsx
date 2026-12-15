import { useEffect, useState } from "react";
import type { Project } from "../../packages/contracts";
import {
  type Action,
  manifest,
  type Operations,
  operationResult,
  type Run,
  type Tool,
} from "../../packages/contracts/operations";
import { checkedGraph, parallelReview } from "../../packages/core/automation";
import { bound, latest, operate, phase, ready } from "../../packages/core/operations";
import { implementations, proposeTool } from "../../packages/core/tools";
import { demo, demoOperations } from "./catalog";
import { Evaluation } from "./Evaluation";
import { Help } from "./Help";
import { Teams } from "./Team";
export type Send = (action: Action) => Promise<boolean>;
export function OperationsView({
  project,
  back,
  update,
}: {
  project: Project;
  update: (project: Project) => void;
  back: () => void;
}) {
  const [data, set] = useState<Operations>();
  const [busy, wait] = useState(false);
  const [error, warn] = useState("");
  const [tab, view] = useState("Tools");
  const [source, edit] = useState("");
  const [selected, select] = useState("");
  const [text, write] = useState("");
  const [definition, define] = useState("");
  const [running, track] = useState("");
  const [runId, choose] = useState("");
  const send: Send = async (action) => {
    if (action.type === "automate") track(action.run);
    wait(true);
    warn("");
    const req = {
      projectId: project.id,
      projectRevision: project.revision,
      expected: data?.revision ?? 0,
      action,
    };
    try {
      const result = operationResult.parse(
        demo ? await operate(req, demoOperations(project)) : await window.portfolio?.operate(req),
      );
      if (!result.ok) {
        warn(
          {
            invalid: "Unavailable operation. Check the definition, pins and limits.",
            conflict: "State changed or duplicate version. Reload tools and runs.",
            denied: "Approval declined, expired or unavailable.",
            storage: "Unable to save. Reload tools and runs.",
          }[result.reason],
        );
        return false;
      }
      if (result.updated) update(result.updated);
      set(result.data);
      return true;
    } catch {
      warn("Unable to verify operations. Reload before continuing.");
      return false;
    } finally {
      if (action.type === "automate") track("");
      wait(false);
    }
  };
  useEffect(() => {
    void send({ type: "read" });
  }, [project.id, project.revision]);
  const active = data?.tools.filter((t) => t.stage === "Active") ?? [];
  const run = data?.runs.find((r) => r.id === runId) ?? data?.runs.at(-1);
  const current = selected || active[0]?.digest || "";
  return (
    <div className="work studio operations">
      <div className="row">
        <button className="soft" type="button" disabled={busy} onClick={back}>
          ← Project overview
        </button>
        <button
          className="soft"
          type="button"
          disabled={busy}
          onClick={() => send({ type: "read" })}
        >
          Reload tools and runs
        </button>
      </div>
      <h2>
        {project.title} · Tools &amp; runs{" "}
        <Help label="About tools and runs">
          Validate local tools, start workflows, approve individual steps and review results.
          Evaluation compares runs. Team manages participants.
        </Help>
      </h2>
      <nav aria-label="Tools and runs">
        {["Tools", "Runs", "Evaluation", "Team"].map((t) => (
          <button key={t} type="button" aria-pressed={tab === t} onClick={() => view(t)}>
            {t}
          </button>
        ))}
      </nav>
      {running && (
        <button
          type="button"
          className="soft"
          onClick={() => send({ type: "cancel", run: running })}
        >
          Stop scheduling
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {data && (
        <fieldset className="workspace-body" disabled={busy}>
          {tab === "Team" ? (
            <Teams teams={data.teams} send={send} />
          ) : tab === "Evaluation" ? (
            <Evaluation data={data} send={send} />
          ) : tab === "Tools" ? (
            <>
              <h3>
                Tool registry{" "}
                <Help label="About tool recipes">
                  Start with a generated recipe or paste a manifest. Only built-in calculations can
                  run. Imported claims grant no access.
                </Help>
              </h3>
              <div className="actions">
                {(["words", "characters"] as const).map((kind) => (
                  <button
                    type="button"
                    key={kind}
                    onClick={() => edit(JSON.stringify(proposeTool(kind), null, 2))}
                  >
                    Propose {kind} counter
                  </button>
                ))}
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const fields = new FormData(e.currentTarget);
                  try {
                    const spec = manifest.parse(JSON.parse(source));
                    const generated =
                      JSON.stringify(spec) === JSON.stringify(proposeTool("words")) ||
                      JSON.stringify(spec) === JSON.stringify(proposeTool("characters"));
                    if (
                      await send({
                        type: "register",
                        spec,
                        provenance: {
                          publisher: String(fields.get("publisher")),
                          origin: generated ? "generated" : "imported",
                          platform: "Local",
                          installation: "Bundled recipes only",
                          restrictions: String(fields.get("restrictions")),
                        },
                      })
                    )
                      edit("");
                  } catch {
                    warn(
                      "Invalid manifest. Check required fields, versions, permissions and schemas.",
                    );
                  }
                }}
              >
                <label>
                  Manifest JSON
                  <textarea
                    required
                    rows={source ? 9 : 2}
                    maxLength={32000}
                    value={source}
                    onChange={(e) => edit(e.target.value)}
                  />
                </label>
                <div className="pair">
                  <label>
                    Publisher claim
                    <input name="publisher" required defaultValue="Local owner" />
                  </label>
                  <label>
                    License restrictions
                    <input name="restrictions" required defaultValue="Local use only" />
                  </label>
                </div>
                <button type="submit" className="primary">
                  Add to quarantine
                </button>
              </form>
              {data.tools
                .slice()
                .reverse()
                .map((t) => (
                  <article key={t.digest}>
                    <div className="row">
                      <b>
                        {t.spec.name} · {t.spec.version}
                      </b>
                      <strong>{t.stage}</strong>
                    </div>
                    <p>{implementations[t.spec.adapter]}</p>
                    <details>
                      <summary>Inspect source and provenance</summary>
                      <pre>{JSON.stringify(t, null, 2)}</pre>
                    </details>
                    {t.findings.map((f) => (
                      <p key={f}>{f}</p>
                    ))}
                    {t.validated && !t.findings.length && (
                      <p>Schema, examples and independent fixtures passed.</p>
                    )}
                    <div className="actions">
                      {t.stage === "Quarantined" ? (
                        <button
                          type="button"
                          onClick={() => send({ type: "validate", digest: t.digest })}
                        >
                          Validate in isolation
                        </button>
                      ) : t.stage === "Validated" ? (
                        <button
                          type="button"
                          onClick={() => send({ type: "activate", digest: t.digest })}
                        >
                          Approve activation
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            select(t.digest);
                            view("Runs");
                          }}
                        >
                          Use in run
                        </button>
                      )}
                    </div>
                  </article>
                ))}
            </>
          ) : (
            <>
              <h3>{definition ? "Automated graph" : "Assisted review"}</h3>
              <div className="actions">
                <button type="button" onClick={() => define("")}>
                  One step at a time
                </button>
                <button
                  type="button"
                  onClick={() => define(JSON.stringify(parallelReview, null, 2))}
                >
                  Parallel review
                </button>
              </div>
              {active.length ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    let steps: Run["steps"] | undefined;
                    try {
                      if (definition) steps = checkedGraph(JSON.parse(definition));
                    } catch {
                      warn(
                        "Invalid graph. Check unique IDs, cycles, prerequisites and input types.",
                      );
                      return;
                    }
                    if (await send({ type: "start", tool: current, text, steps })) {
                      choose("");
                      write("");
                    }
                  }}
                >
                  {definition && (
                    <label>
                      Graph JSON
                      <textarea
                        rows={8}
                        maxLength={16000}
                        value={definition}
                        onChange={(e) => define(e.target.value)}
                      />
                    </label>
                  )}
                  <label>
                    Active tool
                    <select value={current} onChange={(e) => select(e.target.value)}>
                      {active.map((t) => (
                        <option key={t.digest} value={t.digest}>
                          {t.spec.id} · {t.spec.version}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Selected text
                    <textarea
                      value={text}
                      required
                      maxLength={500}
                      onChange={(e) => write(e.target.value)}
                    />
                  </label>
                  <small>
                    Local extract, planning agent, catalog title lookup, human review, measurement
                    and independent validation. Free. Inputs and results persist in project data.
                    Keep secrets out.
                  </small>
                  <button className="primary" type="submit">
                    Plan run
                  </button>
                </form>
              ) : (
                <p>Validate and activate a tool first.</p>
              )}
              {run && (
                <>
                  <form>
                    <label>
                      Run history
                      <select value={run.id} onChange={(e) => choose(e.target.value)}>
                        {data.runs.map((r, i) => (
                          <option key={r.id} value={r.id}>
                            Run {i + 1} · {r.text.slice(0, 36)} · {phase(r)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </form>
                  <RunView run={run} tools={data.tools} send={send} />
                </>
              )}
            </>
          )}
        </fieldset>
      )}
    </div>
  );
}
function RunView({ run, tools, send }: { run: Run; tools: Tool[]; send: Send }) {
  const status = phase(run);
  const tool = tools.find((t) => t.digest === run.tool);
  return (
    <div>
      <h3>Run · {status}</h3>
      <small>
        {tool?.spec.id} · {tool?.spec.version} · Project v{run.projectRevision} ·{" "}
        {new Date(run.at).toLocaleString()}
      </small>
      <details>
        <summary>Run definition and pins</summary>
        <pre>{JSON.stringify({ ...run, attempts: undefined }, null, 2)}</pre>
      </details>
      {run.steps.map((s) => {
        const last = latest(run, s.id);
        const next = ready(run).includes(s);
        return (
          <article key={s.id}>
            <div className="row">
              <b>
                {s.id} · {s.kind}
              </b>
              <small>{last?.state ?? (next ? "Ready" : "Blocked")}</small>
            </div>
            {next && (
              <>
                <p>Input · {String(bound(run, s))}</p>
                <button
                  type="button"
                  className="soft"
                  onClick={() => send({ type: "advance", run: run.id, step: s.id })}
                >
                  Approve {s.id}
                </button>
              </>
            )}
            {last && (
              <>
                <p>{last.output ?? last.evidence}</p>
                <small>
                  {last.executor} · {last.duration} ms · {last.cents}¢ · {last.evidence}
                </small>
                <details>
                  <summary>Attempt evidence</summary>
                  <pre>
                    {JSON.stringify(
                      run.attempts.filter((a) => a.step === s.id),
                      null,
                      2,
                    )}
                  </pre>
                </details>
              </>
            )}
          </article>
        );
      })}
      <div className="actions">
        {status === "Cancelled" && (
          <button type="button" onClick={() => send({ type: "resume", run: run.id })}>
            Resume run
          </button>
        )}
        {run.automatic && ready(run).some((s) => s.kind !== "human") && (
          <button type="button" onClick={() => send({ type: "automate", run: run.id })}>
            Run to next gate
          </button>
        )}
        {status === "Unresolved attempt" && (
          <button type="button" onClick={() => send({ type: "reconcile", run: run.id })}>
            Reconcile interruption
          </button>
        )}
        {status !== "Cancelled" && status !== "Succeeded" && (
          <button type="button" onClick={() => send({ type: "cancel", run: run.id })}>
            Cancel run
          </button>
        )}
      </div>
    </div>
  );
}
