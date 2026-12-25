import type { Project, WorkResult } from "../contracts";
import type { WorkInput } from "../contracts/work";
import { requirements } from "./requirements";
import { type Held, heldWords } from "./settle";
import { workspace } from "./work";

/** What the page writes with, and what it does with the answers. */
export type SendDesk = {
  submit: (
    p: Project,
    action: WorkInput,
    requestId: string,
    anyway?: boolean,
    part?: string,
  ) => Promise<WorkResult | Held>;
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
  /**
   * `requestId` is what the write went by, which is the ID of a record it made. `part` is what the
   * answer goes by that it is part of. Neither is there when there was nothing left to write. `note`
   * is what became of the file of a note, once the answer to it was taken back.
   */
  | {
      ok: true;
      project: Project;
      requestId: string;
      part?: string;
      note?: "back" | "left" | undefined;
    }
  /**
   * With the project as far as the page knows it. `unsure` is there when nobody knows whether
   * it was saved: the ID it went by. `reason` is why the store refused it.
   */
  | {
      ok: false;
      project: Project;
      text: string;
      unsure?: string;
      reason?: Extract<WorkResult, { ok: false }>["reason"];
      /** What the store says of that itself. */
      why?: string | undefined;
      /** It would finish work past a question, or past not knowing of one, so it wasn't sent (B150). */
      held?: Held;
    };

/**
 * The owner's writes from one project's Details (B62), each sent once the one before it is
 * answered, so a second quick answer is never lost. Agents write while the owner reads:
 * when the project has moved on, a write goes again on the newer one if `still` says it
 * means the same there. A refusal shows what is there now. When an answer gets lost, the
 * same write goes once more under its own ID, and the store says whether it was saved. `anyway` is
 * the owner's word to finish work of a project whose messages can't be read (B150).
 */
export class Sends {
  private last: Promise<unknown> = Promise.resolve();
  /** By what they write: the same button pressed twice is one write. */
  private readonly waiting = new Map<string, Promise<Sent>>();
  /**
   * The ID of each write nobody could say was saved. Sent again it keeps that, so it is never
   * made twice. Only until the page knows more: after that the same words are a new answer.
   */
  private readonly unsure = new Map<string, { requestId: string; part: string | undefined }>();

  constructor(
    private latest: Project,
    private readonly desk: SendDesk,
  ) {}

  /** The page has this project now. One from before the latest write is only late. */
  see(p: Project) {
    if (p.revision <= this.latest.revision) return;
    this.latest = p;
    this.unsure.clear();
  }
  /**
   * The same writes, each of them part of one answer, which goes back as one however many it takes
   * (B166). `part` is an ID of its own for that.
   */
  asOne(part: string): Sends {
    const one = new Sends(this.latest, this.desk);
    one.see = (p) => this.see(p);
    one.send = (writing, still, anyway) => this.send(writing, still, anyway, part);
    return one;
  }
  send(
    writing: Writing,
    still: (p: Project) => boolean = () => true,
    anyway = false,
    part?: string,
  ): Promise<Sent> {
    const read = this.latest;
    const said = JSON.stringify([writing(read)?.action ?? null, anyway]);
    const same = this.waiting.get(said);
    if (same) return same;
    const sent = this.last.then(async () => {
      try {
        return await this.one(writing, still, read, anyway, part);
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
  /** What is there now, on the page as well. */
  private async look() {
    const now = await this.read();
    if (now) this.take(now);
    return now;
  }
  /** Sends a write, and asks once more when nobody answers. `again` says it did. */
  private async ask(
    p: Project,
    { action }: Write,
    requestId: string,
    anyway: boolean,
    part: string | undefined,
  ) {
    const send = () => this.desk.submit(p, action, requestId, anyway, part);
    const result = await send();
    if (result.ok || "held" in result || result.reason !== "storage")
      return { result, again: false };
    return { result: await send(), again: true };
  }
  private async one(
    writing: Writing,
    still: (p: Project) => boolean,
    read: Project,
    anyway: boolean,
    part: string | undefined,
  ): Promise<Sent> {
    const refused = (result: Extract<WorkResult, { ok: false }>) => ({
      ok: false as const,
      project: this.latest,
      text: this.desk.words(result),
      reason: result.reason,
      why: result.why,
    });
    const heldBack = (held: Held, { action }: Write): Sent => ({
      ...{ ok: false, project: this.latest, held },
      text: heldWords(this.latest, action, held),
    });
    // The write before it may have changed what this one was pressed on.
    if (this.latest.revision !== read.revision && !still(this.latest))
      return refused({ ok: false, reason: "conflict" });
    let write = writing(this.latest);
    if (!write) return { ok: true, project: this.latest, requestId: "" };
    let said = JSON.stringify(write.action);
    const tried = this.unsure.get(said);
    const known = write.requestId ?? tried?.requestId;
    let requestId = known ?? crypto.randomUUID();
    // Sent again it has to be the same write, also in which answer it is part of.
    if (tried?.requestId === known) part = tried?.part ?? part;
    this.unsure.delete(said);
    let { result, again } = await this.ask(this.latest, write, requestId, anyway, part);
    if ("held" in result) return heldBack(result, write);
    let now = result.ok ? undefined : await this.look();
    // Agents write all the time, so it can come too late more than once.
    for (
      let tries = 1;
      tries < 3 && !result.ok && result.reason === "conflict" && now && still(now);
      tries++
    ) {
      write = writing(now);
      if (!write) return { ok: true, project: now, requestId: "" };
      const next = JSON.stringify(write.action);
      // An ID names one write only.
      if (next !== said) requestId = write.requestId ?? crypto.randomUUID();
      said = next;
      ({ result, again } = await this.ask(now, write, requestId, anyway, part));
      if ("held" in result) return heldBack(result, write);
      now = result.ok ? undefined : await this.look();
    }
    if (result.ok) {
      this.unsure.clear();
      const { project, note } = result;
      // One that was made before is answered with the project as it was then, so read it again.
      const newest = known || again ? await this.read() : project;
      this.take(newest ?? (project.revision > this.latest.revision ? project : this.latest));
      return { ok: true, project: this.latest, requestId, part: part ?? requestId, note };
    }
    // With a reason it is known that nothing was saved.
    if (result.reason !== "storage" || result.why) return refused(result);
    // Nobody answered twice, but what is there now can say it: a new record goes by the ID of its
    // write, and a form has nothing left to write. One tried before may have had another text.
    const made = (p: Project) =>
      requirements(p).has(requestId) || workspace(p).items.has(requestId);
    if (now && ((!write.requestId && made(now)) || !writing(now)))
      return { ok: true, project: now, requestId, part: part ?? requestId };
    this.unsure.set(said, { requestId, part });
    return { ...refused(result), unsure: requestId };
  }
}
