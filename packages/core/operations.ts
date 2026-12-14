import type { Project } from "../contracts";
import {
  type Attempt,
  type OperationRequest,
  type OperationResult,
  type Operations,
  operationRequest,
  operations,
  type Run,
  type Step,
  type Tool,
} from "../contracts/operations";
import { Conflict } from "./index";
import { executable, executeTool, hash, reference, verifyTool } from "./tools";

export const assisted: Step[] = [
  { id: "draft", kind: "inference", needs: [], input: "source" },
  { id: "proposal", kind: "agent", needs: ["draft"], input: "draft" },
  { id: "context", kind: "api", needs: ["proposal"], input: "proposal" },
  { id: "review", kind: "human", needs: ["context"], input: "context" },
  { id: "measure", kind: "tool", needs: ["review"], input: "review" },
  { id: "check", kind: "validation", needs: ["measure"], input: "measure" },
];
export const empty = (): Operations => ({ revision: 0, tools: [], runs: [] });
export function latest(run: Run, id: string) {
  return run.attempts
    .slice()
    .reverse()
    .find((a) => a.step === id);
}
export function ready(run: Run) {
  if (run.cancelled || run.attempts.some((a) => a.state === "Running")) return [];
  return run.steps.filter(
    (s) =>
      latest(run, s.id)?.state !== "Succeeded" &&
      s.needs.every((id) => latest(run, id)?.state === "Succeeded"),
  );
}
export function phase(run: Run) {
  if (run.cancelled) return "Cancelled";
  if (run.attempts.some((a) => a.state === "Running")) return "Unresolved attempt";
  if (run.steps.every((s) => latest(run, s.id)?.state === "Succeeded")) return "Succeeded";
  return run.steps.some((s) => latest(run, s.id)?.state === "Failed") ? "Failed" : "Waiting";
}
export function bound(run: Run, step: Step) {
  const input = step.input === "source" ? run.text : latest(run, step.input)?.output;
  if (input === undefined) throw Error("Invalid binding");
  return input;
}
const executors = {
  inference: "offline-extract@1",
  agent: "planner@1",
  api: "catalog.title@1",
  human: "Owner",
  validation: "reference@1",
};
export function executor(step: Step, tool: Tool) {
  return step.kind === "tool" ? `${tool.spec.id}@${tool.spec.version}` : executors[step.kind];
}
function perform(run: Run, step: Step, tool: Tool) {
  const input = bound(run, step);
  if (step.kind === "validation") {
    const parent = run.steps.find((s) => s.id === step.input);
    if (parent?.kind !== "tool" || input !== reference(tool.spec, String(bound(run, parent))))
      throw Error("Validation failed");
    return "Verified";
  }
  if (typeof input !== "string") throw Error("Expected text");
  switch (step.kind) {
    case "inference":
      return (
        input
          .split(/\r?\n/)
          .find((line) => line.trim())
          ?.trim() ?? ""
      );
    case "agent":
      return `Review ${input}`;
    case "api":
      return `${run.title} · ${input}`.slice(0, 1000);
    case "human":
      return input;
    case "tool":
      return executeTool(tool.spec, input);
  }
}
interface Port {
  read(): Operations;
  project(): Project | undefined;
  write(data: Operations, expected: number): void;
  approve(detail: string): Promise<boolean>;
}
class Denied extends Error {}
function requireValue<T>(v: T | undefined): T {
  if (!v) throw Error("Unavailable");
  return v;
}
export async function operate(input: OperationRequest, port: Port): Promise<OperationResult> {
  try {
    const { projectId, projectRevision, expected, action } = operationRequest.parse(input);
    const current = () => {
      const p = port.project();
      if (!p || p.id !== projectId || p.revision !== projectRevision) throw new Conflict();
      return p;
    };
    const project = current();
    const data = operations.parse(port.read());
    if (action.type === "read") return { ok: true, data };
    if (expected !== data.revision) throw new Conflict();
    const save = () => {
      current();
      const revision = data.revision++;
      const checked = operations.parse(data);
      port.write(checked, revision);
    };
    const permit = async (detail: string) => {
      const deadline = Date.now() + 60000;
      const approval = crypto.randomUUID();
      if (
        !(await port.approve(
          `Owner · ${project.title} v${projectRevision}\n${detail}\nLocal memory only. No files, processes, network or charge. Evidence is stored in the catalog.`,
        )) ||
        Date.now() >= deadline
      )
        throw new Denied();
      current();
      return approval;
    };
    const find = (digest: string) => requireValue(data.tools.find((t) => t.digest === digest));
    const now = () => new Date().toISOString();
    if (action.type === "register") {
      const { spec, provenance } = action;
      if (data.tools.some((t) => t.spec.id === spec.id && t.spec.version === spec.version))
        throw new Conflict();
      data.tools.push({
        spec,
        provenance,
        digest: await hash(spec),
        executable: await executable(spec),
        stage: "Quarantined",
        findings: [],
        at: now(),
      });
    } else if (action.type === "validate" || action.type === "activate") {
      const t = find(action.digest);
      if (
        t.stage === "Active" ||
        t.digest !== (await hash(t.spec)) ||
        t.executable !== (await executable(t.spec))
      )
        throw new Conflict();
      if (action.type === "validate") {
        t.findings = await verifyTool(t.spec);
        t.validated = now();
        if (!t.findings.length) t.stage = "Validated";
      } else {
        if (t.stage !== "Validated" || (await verifyTool(t.spec)).length) throw new Denied();
        await permit(
          `Activate ${t.spec.id}@${t.spec.version}\n${t.spec.adapter} · ${t.digest}\nPublisher claim · ${t.provenance.publisher}`,
        );
        t.stage = "Active";
        t.activated = now();
      }
    } else if (action.type === "start") {
      const tool = find(action.tool);
      if (tool.stage !== "Active") throw new Denied();
      const steps = assisted;
      const digest = await hash([projectId, projectRevision, steps, action.tool, action.text]);
      data.runs.push({
        id: crypto.randomUUID(),
        projectRevision,
        title: project.title,
        digest,
        steps,
        text: action.text,
        tool: action.tool,
        attempts: [],
        at: now(),
        cancelled: false,
      });
    } else {
      const run = requireValue(data.runs.find((r) => r.id === action.run));
      if (run.cancelled || phase(run) === "Succeeded") throw new Conflict();
      if (action.type === "cancel") run.cancelled = true;
      else if (action.type === "reconcile") {
        const pending = run.attempts.filter((a) => a.state === "Running");
        if (!pending.length) throw new Conflict();
        await permit(
          "Mark unresolved local attempts interrupted. Only repeat pure work after fresh approval.",
        );
        for (const a of pending) {
          a.state = "Interrupted";
          a.evidence = "Owner reconciled after interruption";
        }
      } else {
        const step = requireValue(ready(run).find((s) => s.id === action.step));
        const tool = find(run.tool);
        if (
          tool.stage !== "Active" ||
          tool.digest !== (await hash(tool.spec)) ||
          tool.executable !== (await executable(tool.spec))
        )
          throw new Denied();
        const input = bound(run, step);
        const inputHash = await hash(input);
        const effect = await hash([run.id, run.digest, step.id, inputHash]);
        const name = executor(step, tool);
        const approval = await permit(
          `Approve ${step.id} · ${name}\nRun ${run.id}\nTool ${tool.digest}\nInput ${JSON.stringify(input)}\n${effect}`,
        );
        const attempt: Attempt = {
          id: crypto.randomUUID(),
          approval,
          actor: "Owner",
          step: step.id,
          executor: name,
          input: inputHash,
          effect,
          started: now(),
          duration: 0,
          cents: 0,
          state: "Running",
          evidence: "Reserved before execution",
        };
        run.attempts.push(attempt);
        save();
        const started = performance.now();
        try {
          const output = perform(run, step, tool);
          const artifact = await hash(output);
          if (performance.now() - started > tool.spec.limits.seconds * 1000)
            throw Error("Deadline");
          Object.assign(attempt, {
            state: "Succeeded",
            output,
            artifact,
            evidence:
              step.kind === "human"
                ? "Owner accepted"
                : step.kind === "validation"
                  ? "Independent count matched"
                  : "Validated local artifact",
          });
        } catch {
          attempt.state = "Failed";
          attempt.evidence = "Output rejected or deadline exceeded";
        }
        attempt.duration = Math.ceil(performance.now() - started);
      }
    }
    save();
    return { ok: true, data };
  } catch (e) {
    return {
      ok: false,
      reason: e instanceof Conflict ? "conflict" : e instanceof Denied ? "denied" : "invalid",
    };
  }
}
