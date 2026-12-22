import type { Project, WorkResult } from "../contracts";
import type { WorkInput } from "../contracts/work";

/** What the page writes with, and what it does with the answers. */
export type SendDesk = {
  submit: (p: Project, action: WorkInput, requestId: string) => Promise<WorkResult>;
  /** The project as it is stored now, or undefined when that can't be read. */
  read: () => Promise<Project | undefined>;
  show: (p: Project) => void;
  /** Why a write was refused, in the page's words. */
  words: (refused: Extract<WorkResult, { ok: false }>) => string;
};
/** A write, and the ID it goes by when that is already known. */
export type Write = { action: WorkInput; requestId?: string };
/** A write for a project as it is when its turn comes. Undefined when there is nothing left to write. */
export type Writing = (p: Project) => Write | undefined;
export type Sent =
  /** `requestId` is what the write went by, which is the ID of a record it made. */
  | { ok: true; project: Project; requestId: string }
  /** `unsure` is there when nobody knows whether it was saved: the ID it went by. */
  | { ok: false; text: string; unsure?: string };

/**
 * The owner's writes from one project's page (B62), each sent once the one before it is
 * answered, so a second quick answer is never lost. Agents write while the owner reads:
 * when the project has moved on, a write goes again on the newer one if `still` says it
 * means the same there. A refusal shows what is there now.
 */
export class Sends {
  private last: Promise<unknown> = Promise.resolve();
  /** By what they write: the same button pressed twice is one write. */
  private readonly waiting = new Map<string, Promise<Sent>>();
  /** The ID of each write whose answer got lost. Sent again it keeps that, so it is never made twice. */
  private readonly unsure = new Map<string, string>();

  constructor(
    private latest: Project,
    private readonly desk: SendDesk,
  ) {}

  /** The page has this project now. One from before the latest write is only late. */
  see(p: Project) {
    if (p.revision > this.latest.revision) this.latest = p;
  }
  send(writing: Writing, still: (p: Project) => boolean = () => true): Promise<Sent> {
    const read = this.latest;
    const said = JSON.stringify(writing(read)?.action ?? null);
    const same = this.waiting.get(said);
    if (same) return same;
    const sent = this.last.then(async () => {
      try {
        return await this.one(writing, still, read);
      } finally {
        this.waiting.delete(said);
      }
    });
    this.waiting.set(said, sent);
    this.last = sent.catch(() => {});
    return sent;
  }

  private take(p: Project) {
    this.latest = p;
    this.desk.show(p);
  }
  private async read() {
    try {
      return await this.desk.read();
    } catch {
      return undefined;
    }
  }
  private async one(
    writing: Writing,
    still: (p: Project) => boolean,
    read: Project,
  ): Promise<Sent> {
    const refused = (result: Extract<WorkResult, { ok: false }>): Sent => ({
      ok: false,
      text: this.desk.words(result),
    });
    // The write before it may have changed what this one was pressed on.
    if (this.latest.revision !== read.revision && !still(this.latest))
      return refused({ ok: false, reason: "conflict" });
    let write = writing(this.latest);
    if (!write) return { ok: true, project: this.latest, requestId: "" };
    let said = JSON.stringify(write.action);
    const known = write.requestId ?? this.unsure.get(said);
    let requestId = known ?? crypto.randomUUID();
    this.unsure.delete(said);
    let result = await this.desk.submit(this.latest, write.action, requestId);
    if (!result.ok) {
      const now = await this.read();
      if (now) this.take(now);
      if (now && result.reason === "conflict" && still(now)) {
        write = writing(now);
        if (!write) return { ok: true, project: now, requestId: "" };
        const again = JSON.stringify(write.action);
        // An ID names one write only.
        if (again !== said) requestId = write.requestId ?? crypto.randomUUID();
        said = again;
        result = await this.desk.submit(now, write.action, requestId);
      }
    }
    if (result.ok) {
      const { project } = result;
      // One that was made before is answered with the project as it was then, so read it again.
      const now = known ? await this.read() : project;
      this.take(now ?? (project.revision > this.latest.revision ? project : this.latest));
      return { ok: true, project: this.latest, requestId };
    }
    if (result.reason !== "storage") return refused(result);
    this.unsure.set(said, requestId);
    return { ok: false, text: this.desk.words(result), unsure: requestId };
  }
}
