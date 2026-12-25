import type { Project } from "../contracts";

export type HandIn = {
  /** The agent's name, as it was sent. */
  by?: string;
  at: number;
  text: string;
  candidate?: string;
  /** Still what the owner has: not sent back or picked up again since. */
  stands: boolean;
};
/** The latest review of each item asked about: what it said, by whom, and the commit it delivered. */
export function handIns(p: Project, ids: ReadonlySet<string>) {
  const out = new Map<string, HandIn>();
  for (const { work: w, agent, at } of p.history) {
    if (!w || !("item" in w) || !ids.has(w.item.id)) continue;
    if (w.type === "review") {
      const { candidate: _named, criteria = [], ...said } = w.raise?.verify ?? {};
      out.set(w.item.id, {
        ...(agent ? { by: agent } : {}),
        at: Date.parse(at),
        // Its evidence first, so its links are taken before any the summary mentions.
        text: [said.evidence, ...criteria.map((c) => c.evidence), ...Object.values(said), w.note]
          .filter(Boolean)
          .join("\n"),
        candidate: w.item.candidate,
        stands: true,
      });
    } else if (w.item.stage !== "Review" && w.item.stage !== "Done") {
      const last = out.get(w.item.id);
      if (last) last.stands = false;
    }
  }
  return out;
}
