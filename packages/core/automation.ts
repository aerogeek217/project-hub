import { graph, type Step, type Tool } from "../contracts/operations";
import { executable, executeTool, hash, reference } from "./tools";

export const parallelReview: Step[] = [
  { id: "summary", kind: "inference", needs: [], input: "source" },
  { id: "measure", kind: "tool", needs: [], input: "source" },
  { id: "check", kind: "validation", needs: ["measure"], input: "measure" },
  { id: "proposal", kind: "agent", needs: ["summary"], input: "summary" },
  { id: "accept", kind: "human", needs: ["check", "proposal"], input: "proposal" },
];
export function checkedGraph(input: unknown) {
  const steps = graph.parse(input);
  const byId = new Map(steps.map((s) => [s.id, s]));
  if (byId.size !== steps.length || byId.has("source")) throw Error("Duplicate or reserved step");
  const done = new Set<string>(),
    path = new Set<string>();
  function visit(s: Step) {
    if (done.has(s.id)) return;
    if (path.has(s.id)) throw Error("Cycle");
    path.add(s.id);
    if (new Set(s.needs).size !== s.needs.length) throw Error("Duplicate prerequisite");
    for (const name of s.needs) {
      const dep = byId.get(name);
      if (!dep) throw Error("Missing prerequisite");
      visit(dep);
    }
    if (s.input !== "source" && !s.needs.includes(s.input))
      throw Error("Input is not a prerequisite");
    const number = byId.get(s.input)?.kind === "tool";
    if ((s.kind === "validation") !== number) throw Error("Incompatible type");
    path.delete(s.id);
    done.add(s.id);
  }
  for (const step of steps) visit(step);
  return steps;
}
const corpus = [
  "A single line",
  "two   words",
  "\tspace\ncheck",
  "🌿 new",
  "",
  "no-break\u00a0space",
];
async function benchmark(tool: Tool) {
  const { spec } = tool;
  if (
    (await hash(spec)) !== tool.digest ||
    (await executable(spec)) !== tool.executable ||
    !["open-source", "custom"].includes(spec.kind) ||
    spec.capabilities[0] === "image.inspect"
  )
    throw Error("Unsupported replay");
  const failed = new Set<string>();
  const times: number[] = [];
  let correct = 0;
  for (let repeat = 0; repeat < 5; repeat++) {
    for (const text of corpus) {
      const start = performance.now();
      try {
        const result = executeTool(spec, text);
        if (result === reference(spec, text)) correct++;
        else failed.add(text);
      } catch {
        failed.add(text);
      }
      times.push(Math.round((performance.now() - start) * 1000));
    }
  }
  times.sort((a, b) => a - b);
  return {
    digest: tool.digest,
    correct,
    total: times.length,
    median: times[Math.floor(times.length / 2)] ?? 0,
    p95: times[Math.ceil(times.length * 0.95) - 1] ?? 0,
    cents: 0,
    failures: [...failed],
  };
}
export async function evaluate(baseline: Tool, candidate: Tool) {
  if (
    baseline.stage !== "Active" ||
    baseline.spec.id !== candidate.spec.id ||
    baseline.spec.version === candidate.spec.version ||
    baseline.spec.capabilities[0] !== candidate.spec.capabilities[0]
  )
    throw Error("Expected two versions of the same capability");
  const before = await benchmark(baseline),
    after = await benchmark(candidate);
  return {
    at: new Date().toISOString(),
    fixture: await hash([corpus, "reference@1", 5]),
    before,
    after,
    regression:
      after.correct < before.correct ||
      after.p95 > Math.max(10000, before.p95 * 5) ||
      after.cents > before.cents,
  };
}
