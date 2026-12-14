import { z } from "zod";
export const project = z.strictObject({
  id: z.string().min(1),
  title: z.string().trim().min(1).max(160),
  status: z.enum(["Active", "Paused", "Planned"]),
  category: z.string().min(1),
  brief: z.string(),
});
export type Project = z.infer<typeof project>;
export const snapshot = z.strictObject({ version: z.literal(1), projects: project.array() });
export type Snapshot = z.infer<typeof snapshot>;
export interface Portfolio {
  list(): Promise<Snapshot>;
}
