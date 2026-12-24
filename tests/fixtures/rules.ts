import type { RuleAbout, RuleDocument, RuleSet } from "../../packages/contracts/rules";

/* Made-up rules of a made-up boatyard (B156). They are nobody's, and belong to no real project. */

export const shared: RuleAbout = { kind: "shared" };
export const forProject = (project: string): RuleAbout => ({ kind: "project", project });
export const forDocument = (document: string): RuleAbout => ({ kind: "document", document });

export const set = (parts: Partial<RuleSet> = {}): RuleSet => ({
  ...{ never: "", ask: "", may: "", also: "" },
  ...parts,
});
export const boatyard = set({
  never: "- Never paint over the name of a boat.",
  ask: "- Ask before you order wood.\n- Ask before you launch.",
  may: "- Sand, clean and sweep as you like.",
  also: "Write in **plain English**.",
});
export const dinghy = set({ never: "- Never drill the keel.", may: "- Order wood for the mast." });
export const knots: RuleDocument = {
  title: "Knots we tie",
  when: "Before you make a boat fast",
  body: "## Knots\n\n| Knot | For |\n| --- | --- |\n| Bowline | a loop |\n\n- Never a granny knot.",
};
/** A text of that many characters which reads like one. */
export const long = (length: number) =>
  `${"Mind the tide and the wind. ".repeat(Math.ceil(length / 28)).slice(0, length - 1)}.`;
