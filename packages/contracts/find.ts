import { z } from "zod";

/** The owner's search in what is written, beside names and titles (B230, PH-107). Window only. */
export const findRequest = z.strictObject({
  words: z.string().min(1).max(240),
  /** Only in these, or in all that are in Hub. */
  projects: z.string().min(1).max(200).array().max(5000).optional(),
  /** Whether the small steps of agents are searched too. */
  agentWork: z.boolean(),
});
export type FindRequest = z.infer<typeof findRequest>;
export type TextHit = {
  project: string;
  /** Where it opens. */
  at:
    | { item: string; topic?: string; message?: string }
    | { requirement: string }
    | { document: string }
    | { topic: string; message?: string };
  /** What a question or a topic is called. The window knows the names of all else. */
  title?: string;
  /** The line with the words, or none where the title has the most of them. */
  line?: string;
  /** When that was written. */
  date?: string;
};
export type FindReply = {
  hits: TextHit[];
  /** Nothing has all of the words, so these have only some. */
  some?: true;
  /** A newer search came before this was done. */
  stopped?: true;
};
/** So many results show at once. */
export const textHitsMost = 8;
