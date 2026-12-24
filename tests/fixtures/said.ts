import type { Project } from "../../packages/contracts";
import { entrySaid, ofItem } from "../../packages/core/activity";

/** What the panel of an issue says of an entry about it, or of the last one of a project. */
export function said(
  from: Project | Project["history"][number],
  name: (id: string) => string = String,
) {
  const entry = "history" in from ? from.history.at(-1) : from;
  if (!entry || !ofItem(entry)) throw Error("No entry about an issue");
  return entrySaid(entry, name).text;
}
