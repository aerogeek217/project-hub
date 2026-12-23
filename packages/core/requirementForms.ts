import type { Project } from "../contracts";
import type { DocumentEntry, Item } from "../contracts/work";
import {
  hasMoved,
  type Reading,
  type RequirementDraft,
  reading,
  savedAfterAll,
} from "./requirementPage";
import { type RequirementView, requirements } from "./requirements";
import type { Sent } from "./sends";
import { readOfEntry } from "./triagePage";
import { workspace } from "./work";

/** What the form is for: a new requirement, perhaps from a note or from something in triage, or one that is there. */
export type FormFor =
  | { view: RequirementView; change?: boolean }
  | { view?: undefined; note?: DocumentEntry; entry?: Item; capability?: string | null };
export type Kept = {
  draft: RequirementDraft;
  /** The form as it opened, to tell whether the owner has typed anything. */
  fresh: RequirementDraft;
  /** The text it opened on. */
  base?: Reading;
  /** What the owner had read of the report or idea a new one is made from, as it opened (B64). */
  read?: string;
  /** The ID a new one went by when nobody heard whether it was saved: it may be there already. */
  tried?: string;
  /** The form it was typed in, when the proposal that was for has been answered since. */
  was?: string;
};
/** Where the bar's Open leads: a requirement, or a form. */
export type FormPlace = {
  requirement?: string;
  write?: { change?: true; note?: string; entry?: string };
};

/** The proposal that saving the form answers. */
export const answering = ({ view, change }: FormFor & { change?: boolean }) =>
  view && (view.record.state === "proposed" || change) ? view.proposal?.revision : undefined;
/** Whether the report or idea a new one is made from has changed since the owner read it. */
export const entryMoved = (p: Project, form: FormFor, { read }: Pick<Kept, "read">) =>
  !form.view && !!form.entry && read !== undefined && readOfEntry(p, form.entry.id) !== read;
/** Whether saving a form still means the same as when the owner read what it is about. */
export function stillMeant(p: Project, form: FormFor, kept: Kept, asked: number | undefined) {
  if (!form.view) return !entryMoved(p, form, kept);
  const there = requirements(p).get(form.view.record.id);
  return !there || !kept.base || !hasMoved(p, kept.base, reading(there, asked));
}
/** The form for the text of a requirement, whatever is proposed. */
const text = "text";

/**
 * What the owner has typed about requirements and not saved, by form (B62): it outlives a look
 * at another page. In the window's memory only.
 */
export class RequirementForms {
  readonly drafts = new Map<string, Kept>();
  /** The saves nobody has answered yet, for a form the owner leaves and opens again. */
  readonly saves = new Map<string, Promise<Sent>>();
  /** Why a write failed once the owner had left, by its form or its requirement, until they are back. */
  readonly missed = new Map<string, string>();

  /** What a form goes by here and in the bar. A text and each proposal have forms of their own. */
  key(p: Pick<Project, "id">, form: FormFor) {
    return form.view
      ? `${p.id}:${form.view.record.id}:${answering(form) ?? text}`
      : `${p.id}:new:${form.note?.id ?? form.entry?.id ?? ""}`;
  }

  /**
   * What the owner had typed in a form that opens. A new requirement that was saved after all is
   * done with, so it never becomes the start of the next one. What was typed on a proposal that
   * was answered since goes on as a form for the text, unless something was typed there too: then
   * it waits its turn.
   */
  open(p: Project, form: FormFor): Kept | undefined {
    const at = this.key(p, form);
    const kept = this.drafts.get(at);
    if (!form.view) {
      if (!kept?.tried || !savedAfterAll(p, kept.tried, kept.draft)?.same) return kept;
      this.drafts.delete(at);
      this.missed.delete(at);
      return undefined;
    }
    if (kept || answering(form) !== undefined) return kept;
    const before = `${p.id}:${form.view.record.id}:`;
    const waits = String(form.view.proposal?.revision);
    const [was] = [...this.drafts.keys()]
      .filter((k) => k.startsWith(before) && k !== before + waits && !this.saves.has(k))
      .sort((a, b) => Number(b.slice(before.length)) - Number(a.slice(before.length)));
    const typed = was && this.drafts.get(was);
    if (!typed) return undefined;
    const moved = { ...typed, was };
    this.drafts.delete(was);
    this.drafts.set(at, moved);
    const why = this.missed.get(was);
    this.missed.delete(was);
    if (why) this.missed.set(at, why);
    return moved;
  }

  /** Where a line in the bar leads, by the form or the requirement it is about. Undefined when it is about neither. */
  place(p: Project, about: string): FormPlace | undefined {
    const views = requirements(p);
    if (views.has(about)) return { requirement: about };
    if (!about.startsWith(`${p.id}:`)) return undefined;
    const [id = "", what = ""] = about.slice(p.id.length + 1).split(":");
    if (id === "new") {
      const kept = this.drafts.get(about);
      const saved = kept?.tried ? savedAfterAll(p, kept.tried, kept.draft) : undefined;
      if (saved?.same) return { requirement: saved.view.record.id };
      return {
        write: !what ? {} : workspace(p).items.has(what) ? { entry: what } : { note: what },
      };
    }
    const view = views.get(id);
    if (!view) return undefined;
    const change = view.record.pending && String(view.proposal?.revision) === what;
    return { requirement: id, write: change ? { change: true } : {} };
  }
}
