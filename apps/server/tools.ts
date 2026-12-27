import { z } from "zod";
import { tools } from "../../packages/contracts/clients";
import { type Level, looking } from "../../packages/contracts/server";
import { cloudTexts, cloudTools } from "../../packages/core/cloud";
import { listed } from "../../packages/core/listed";
import { toolTexts } from "../../packages/core/toolTexts";

/*
 * The tools as an agent in the cloud reads them (B105, ADR 0096): the names and input of a computer's
 * tools, without what is for a computer alone, and with the session in each.
 */

type Tool = keyof typeof tools;
/** Every tool takes it, and only what changes nothing goes without. */
const session = z.string();
/** Where a tool's input here isn't the one on a computer. */
const inputs: Partial<Record<Tool, z.ZodObject>> = {
  review: tools.review.omit({ images: true }),
  decide: tools.decide.omit({ images: true }),
  triage: tools.triage.omit({ doneBy: true }),
  list: tools.list.omit({ unmerged: true }),
  // There `session` is the time that the owner set aside, and here who calls.
  closing: tools.closing.omit({ session: true }).extend({ workSession: z.string().optional() }),
  project: tools.project.omit({ projectId: true }),
  rules: z.strictObject({}),
  schema: z.strictObject({ method: z.literal("work") }),
  desktop: z.strictObject({ method: z.literal("work"), input: z.unknown() }),
};
/** Which of them say nothing of one project. */
const anywhere: ReadonlySet<Tool> = new Set<Tool>(["standard", "rules", "projects", "schema"]);
/** Which of them change nothing in a project, but for what the server keeps of who was told what. */
export const looks = (tool: unknown) => looking.has(tool as Tool) || tool === "me";
/** Which of them need no request ID of their own. */
export const withoutId = (tool: Tool) => looks(tool) || tool === "desktop";

function toolOf(name: Tool, several: boolean) {
  const schema: z.ZodObject = inputs[name] ?? tools[name];
  return {
    name,
    description: cloudTexts[name] ?? toolTexts[name],
    inputSchema: listed(
      schema.extend({
        ...(several && !anywhere.has(name) ? { projectId: z.string().optional() } : {}),
        ...(withoutId(name) ? {} : { requestId: z.uuid() }),
        session: looking.has(name) ? session.optional() : session,
      }),
    ),
  };
}
const made = new Map<string, string>();
/** All that a key has, as JSON. `several` is that it is for more than one project. */
export function toolsOf(level: Level, several: boolean): string {
  const kind = `${level} ${several}`;
  const text =
    made.get(kind) ?? JSON.stringify(cloudTools(level).map((name) => toolOf(name, several)));
  made.set(kind, text);
  return text;
}
export const isTool = (name: string): name is Tool => Object.hasOwn(tools, name);
