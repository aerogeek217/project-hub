import { z } from "zod";

/** A project's plan as a file of the owner's own (B228, PH-144). The window names no path. */
export const planRequest = z.discriminatedUnion("do", [
  /** What would be written, before anything is. */
  z.strictObject({ do: z.literal("look"), projectId: z.string().min(1).max(200) }),
  /** The owner picks the place and the name in the system's own window, which also asks before it replaces. */
  z.strictObject({ do: z.literal("save"), projectId: z.string().min(1).max(200) }),
  /** Shows the plan that was saved last in its folder. */
  z.strictObject({ do: z.literal("show") }),
]);
export type PlanRequest = z.infer<typeof planRequest>;
export type PlanReply = {
  look?: {
    text: string;
    open: number;
    done: number;
    decisions: number;
    /** Pictures and files with text that go beside it. */
    files: number;
    /** It has a repository at GitHub, where the plan could end up for everybody to read. */
    github: boolean;
  };
  saved?: { file: string; folder?: string; files: number; lost: number };
  problem?: "failed" | "gone";
  /** The unfinished file of one that failed, where Hub couldn't delete it (PH-185). */
  left?: string;
};
