import type { Location } from "../contracts/locations";
import { titled } from "./plainLine";

/*
 * What Hub says where the owner has to choose a folder or a program in the system's own window
 * (PH-183, ADR 0208). When an agent asks for it, `title` also stands in the Inbox, with `detail`.
 */
export type Choice = { title: string; detail: string };

const names = { git: "Git repository", folder: "folder" } as const;
/** `linked` is the folder that a new one takes the place of. */
export function linkChoice(kind: Location["kind"], project: string, linked?: string): Choice {
  const after =
    "Once you've chosen, Hub shows you the folder and asks if it should link it. Linking doesn't copy or change anything in it.";
  return {
    title: `Choose ${linked === undefined ? "a" : "another"} ${names[kind]} for ${titled(project)}`,
    detail: linked === undefined ? after : `Linked now\n${linked}\n\n${after}`,
  };
}
export const scanChoice: Choice = {
  title: "Choose a folder to scan, up to ten levels deep",
  detail:
    "Hub looks for projects in the folder you choose and gives the agent a list of what it finds. It doesn't change anything there.",
};
export const programChoice: Choice = {
  title: "Choose a program you trust",
  detail:
    "Hub keeps it as a shortcut, once you've confirmed it. It asks you again each time before it opens the program.",
};
