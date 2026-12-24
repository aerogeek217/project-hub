/**
 * How often something changed in the discussions of each project, so that whoever shows them reads
 * only those again (B141). Only while the catalog is open. What another program writes in the file
 * can be anywhere: it counts for all, under "".
 */
export class Talks {
  private at = 0;
  private readonly said = new Map<string, number>();
  private readonly given = new Map<string, number>();
  private elsewhere: unknown;
  constructor(private readonly others: () => unknown) {
    this.elsewhere = others();
  }
  /** Something was said or settled, or somebody follows or mutes it. */
  changed(project: string) {
    this.said.set(project, ++this.at);
  }
  /** Somebody read it, which changes only what they are still told of. */
  read(project: string) {
    this.given.set(project, ++this.at);
  }
  private look() {
    const now = this.others();
    if (now !== this.elsewhere) this.changed("");
    this.elsewhere = now;
  }
  /** When each last changed, by project, in the count that `last` gives. */
  all(): Record<string, number> {
    this.look();
    return Object.fromEntries(this.said);
  }
  /** Moves with anything about these projects, what was read as well. */
  of(projects: Iterable<string>) {
    this.look();
    return ["", ...projects].map((id) => `${this.said.get(id)} ${this.given.get(id)}`).join();
  }
}
