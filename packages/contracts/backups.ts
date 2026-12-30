import { z } from "zod";

/** Where Hub keeps its backups (B227, PH-158). The window names no path: main picks and opens them. */
export const backupRequest = z.discriminatedUnion("do", [
  z.strictObject({ do: z.enum(["look", "save", "choose", "use", "cancel", "usual"]) }),
  /** One of the folders that Hub said it knows, by the ID it gave it. */
  z.strictObject({ do: z.enum(["open", "copy"]), id: z.string().regex(/^[a-f0-9]{16}$/) }),
]);
export type BackupRequest = z.infer<typeof backupRequest>;

export type BackupFolder = {
  id: string;
  /** For the owner to read. It goes into no request. */
  folder: string;
  /** The one beside Hub's own file, where they go unless the owner chose another. */
  usual: boolean;
  /** It can't be found now, such as when its disk isn't connected. */
  away: boolean;
  backups: number;
  /** How many of them aren't in the folder that new ones go to. */
  missing: number;
  bytes: number;
  /** When the last one was made. */
  last?: number;
};
export type BackupState = {
  /** The first is where new ones go. The others have older ones. */
  folders: [BackupFolder, ...BackupFolder[]];
  /** One the owner picked that a service sends to the internet. It counts once they say so. */
  asks?: { folder: string; service: string };
  /** Hub couldn't save the last one in the chosen folder, and did it in the usual one. */
  elsewhere?: boolean;
  /** Hub can't read which folder the owner chose, so they go to the usual one until they choose again. */
  forgot?: boolean;
  copying?: { done: number; of: number };
};
export type BackupReply = BackupState & {
  /** What came of the request. Without one, all went well. */
  problem?: "failed" | "own" | "space" | "gone" | "busy";
  /** How many were copied. */
  copied?: number;
  /** How many couldn't be, such as a damaged one. */
  left?: number;
  saved?: true;
};
