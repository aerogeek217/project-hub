import { Log } from "../../../apps/server/log";
import type { Project } from "../../../packages/contracts";
import { standing } from "../../../packages/contracts/takenBack";
import { apart } from "../../../packages/core/computer";
import { openCatalog as onComputer } from "../../../packages/sqlite/index";
import { parts } from "./parts";

/*
 * The catalog, but every project in it is read from a server's store (B102), which gets each entry
 * after the catalog has it. So whatever a rule or a page asks of a project, it asks of what the
 * server would have: the lines it wrote itself, and the notes of old entries on its disk.
 */
export * from "../../../packages/sqlite/index";

const name = process.env.HUB_STORAGE ?? "Cloudflare";
const part = parts.find(([one]) => one === name);
if (!part) throw Error(`There is no storage part ${name}`);
const [, storage] = part;
type Entry = Project["history"][number];

class Mirror {
  // No note stays in memory, however new its entry is.
  readonly log = new Log(storage(), 0);
  #head = this.log.begin(48);
  /** What was read last, for a project that nobody has written to since. */
  #read: Entry[] | undefined;
  /** The project's entries, as the server has them. `whole` gives the notes the catalog has. */
  of(p: Project, whole: (revisions: number[]) => ReadonlyMap<number, string>): Project {
    // A catalog that went back to an earlier state has another history from there on.
    const last = p.history[this.#head.revision - 1];
    if (this.#head.revision && last?.at !== this.#read?.at(-1)?.at) this.#head = this.log.begin(48);
    const news = p.history.slice(this.#head.revision);
    if (news.length) {
      const cut = news.filter(
        ({ work }) => work && "note" in work && typeof work.note === "object",
      );
      const notes = cut.length ? whole(cut.map(({ revision }) => revision)) : new Map();
      const added = news.map(({ undone, ...rest }) => {
        const work = undone?.work ?? rest.work;
        const note = notes.get(rest.revision);
        const { entry } = apart({
          ...rest,
          ...(work ? { work: note === undefined ? work : { ...work, note } } : {}),
        } as Entry);
        const text = JSON.stringify(entry);
        return { entry: JSON.parse(text) as Entry, text };
      });
      this.#head = this.log.add(this.#head, added, () => undefined);
      this.#read = undefined;
    }
    this.#read ??= this.log.read(this.#head);
    // What belongs to the computer isn't on a server, and is given back as the catalog does.
    const history = this.#read.map((entry, i) =>
      entry.computer ? (p.history[i] as Entry) : entry,
    );
    return { ...p, history: standing(history) };
  }
}

export const openCatalog: typeof onComputer = async (...args) => {
  const db = await onComputer(...args);
  const mirrors = new Map<string, Mirror>();
  const over = <P extends Project | undefined>(p: P): P => {
    if (!p) return p;
    const mirror = mirrors.get(p.id) ?? new Mirror();
    mirrors.set(p.id, mirror);
    return mirror.of(p, (revisions) => db.notes(p.id, revisions)) as P;
  };
  return {
    ...db,
    get: (id) => over(db.get(id)),
    all: () => db.all().map(over),
    work: (...of) => over(db.work(...of)),
    notes(id, revisions) {
      const all = db.notes(id, revisions);
      const mirror = mirrors.get(id);
      return mirror ? mirror.log.notes([...all.keys()]) : all;
    },
  };
};
