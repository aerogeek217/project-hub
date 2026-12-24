import type { Project } from "../contracts";
import { type DraftRequest, type DraftResult, draftRequest } from "../contracts/inference";
import { workspace } from "./work";

export const dailyCap = 100;
export const defaults = { resume: "fake", nextAction: "fake" } as const;
/** `citation` is how a draft names it, and is saved with the text. */
export type Excerpt = { id: string; label: string; citation: string; text: string };
export function excerpts(p: Project): Excerpt[] {
  const fields = [
    ["brief", "Where the project stands", "Brief"],
    ["nextAction", "Next action", "Next action"],
    ["resumeConditions", "When to continue", "Resume conditions"],
  ] as const;
  const list: Excerpt[] = fields
    .filter(([id]) => p[id].trim())
    .map(([id, label, cited]) => ({
      id,
      label,
      citation: `${cited} v${p.revision}`,
      text: p[id].slice(0, 500),
    }));
  for (const doc of workspace(p).documents.values()) {
    list.push({
      id: doc.id,
      label: doc.title,
      citation: `${doc.kind} v${doc.revision}`,
      text: doc.body.slice(0, 500),
    });
  }
  return list;
}
export function plan(p: Project, input: DraftRequest) {
  const req = draftRequest.parse(input);
  if (p.id !== req.projectId || req.expectedRevision !== p.revision) throw Error("Stale");
  const available = excerpts(p);
  const context = req.sources.map((id) => {
    const found = available.find((row) => row.id === id);
    if (!found) throw Error("Unknown source");
    return { citation: found.citation, text: found.text };
  });
  const tokens = Math.ceil(JSON.stringify(context).length / 4);
  const maximum = req.model === "fake" ? 0 : Math.ceil(tokens / 100) + 4;
  return { context, tokens, maximum, model: req.model, task: req.task };
}
export type Plan = ReturnType<typeof plan>;
export interface Adapter {
  complete(input: Plan): Promise<{ lines: string[]; actual: number }>;
}
export interface Ledger {
  reserve(id: string, task: Plan["task"], model: Plan["model"], maximum: number): boolean;
  settle(id: string, actual: number, interrupted: boolean): void;
}
export class Interrupted extends Error {
  constructor(public actual: number) {
    super("Interrupted");
  }
}
export async function generate(
  project: Project,
  input: unknown,
  ledger: Ledger,
  adapters: Record<Plan["model"], Adapter>,
): Promise<DraftResult> {
  const parsed = draftRequest.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const request = parsed.data;
  if (request.projectId !== project.id || request.expectedRevision !== project.revision)
    return { ok: false, reason: "conflict" };
  let preview: Plan;
  try {
    preview = plan(project, request);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  const id = crypto.randomUUID();
  const { maximum, model, task } = preview;
  const valid = (amount: number) =>
    Number.isSafeInteger(amount) && amount >= 0 && amount <= maximum;
  if (maximum && !ledger.reserve(id, task, model, maximum)) return { ok: false, reason: "budget" };
  let actual = maximum;
  let success = false;
  try {
    const response = await adapters[model].complete(structuredClone(preview));
    if (!valid(response.actual)) throw Error();
    actual = response.actual;
    if (response.lines.length !== preview.context.length) throw Error();
    const text = preview.context
      .map(({ citation }, index) => {
        const line = response.lines[index];
        if (typeof line !== "string" || !line.trim()) throw Error();
        return `${line.trim().slice(0, task === "resume" ? 500 : 190)} [${citation}]`;
      })
      .join("\n");
    success = true;
    return { ok: true, text, actual };
  } catch (error) {
    if (error instanceof Interrupted && valid(error.actual)) actual = error.actual;
    return { ok: false, reason: "interrupted" };
  } finally {
    if (maximum) ledger.settle(id, actual, !success);
  }
}
