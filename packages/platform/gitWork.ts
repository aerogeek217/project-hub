import type { Standing } from "../contracts/commits";
import { type Budget, CantTell } from "./gitFiles";
import type { History, Meeting } from "./gitHistory";
import type { Objects } from "./gitObjects";

/**
 * Whether the work a commit delivered went into a branch as another commit (B164, ADR 0081). Hub
 * goes by every file that a commit of the work touched since it left the branch, and follows them
 * along the branch's own line. Only a step of that line with each of them as the work left it, whole,
 * says that the work went in. A title or a time says nothing.
 */
const commitsRead = 20_000;
/** How many files one commit or one piece of work may change. */
const pathsRead = 50_000;
/** What the changes kept for the next question may take up, and the lines of files. */
const keptBytes = 64 * 1024 * 1024;
const linesBytes = 32 * 1024 * 1024;

/** A file as a commit has it: whether it can be run or is a link, and its content's ID. Or none. */
type Had = string;
const none = "";
type Changes = Map<string, { was: Had; is: Had }>;
const contentOf = (had: Had) => had.slice(-40);
const outside = (had: Had) => had.startsWith("160000 ");

/** What Hub found, and when the work went in, unless that is a time that can't be right. */
export type Found = { is: Standing; at?: number };

type Entry = { name: string; key: string; folder: boolean; had: Had };
/** What stands at a place in one of Git's lists, and where the next one starts. */
function entryAt(data: Buffer, from: number): { entry: Entry; end: number } {
  const space = data.indexOf(32, from);
  const stop = data.indexOf(0, space);
  if (space < 0 || stop < 0 || space - from > 7 || stop + 21 > data.length)
    throw new CantTell("broken");
  const mode = data.toString("latin1", from, space);
  const name = data.toString("latin1", space + 1, stop);
  const oid = data.toString("hex", stop + 1, stop + 21);
  const folder = mode === "40000" || mode === "040000";
  // Only whether it can be run counts for a file, as for Git.
  const kind = /^0?10/.test(mode) ? (Number.parseInt(mode, 8) & 0o100 ? "x" : "f") : mode;
  return {
    entry: { name, key: folder ? `${name}/` : name, folder, had: `${kind} ${oid}` },
    end: stop + 21,
  };
}

/** A file's lines as numbers, without those that every file has, such as a bracket. */
function linesIn(data: Buffer) {
  const all = new Set<number>();
  let [hash, letters, word] = [0x811c9dc5, 0, false];
  for (let i = 0; i <= data.length; i++) {
    const byte = data[i] ?? 10;
    if (byte === 10) {
      if (word) all.add(hash >>> 0);
      [hash, letters, word] = [0x811c9dc5, 0, false];
    } else if (byte > 32) {
      hash = Math.imul(hash ^ byte, 0x01000193);
      const letter =
        byte > 127 || (byte > 47 && byte < 58) || ((byte | 32) > 96 && (byte | 32) < 123);
      letters = letter ? letters + 1 : 0;
      word ||= letters > 1;
    }
  }
  return Uint32Array.from(all);
}

export class Work {
  private readonly kept = new Map<string, Changes>();
  private bytes = 0;
  private readonly lines = new Map<string, Uint32Array | "big" | "gone">();
  private linesKept = 0;
  /** Looking for files under another name may take half of the time. */
  private readonly names: Budget;
  /** In how many commits' work each file is, and how many there are. */
  private readonly counts = new Map<string, number>();
  private readonly counted = new Set<string>();
  /** For work that Hub can't tell of: its files, and those that once were as it left them. */
  private readonly open = new Map<string, { files: string[]; had: Set<string> }>();
  constructor(
    private readonly objects: Objects,
    private readonly history: History,
    /** The commits that Hub was asked about, each delivered by an issue. */
    private readonly asked: ReadonlySet<string>,
    /** Only a part of all the time, so what is known without this can still be said. */
    private readonly budget: Budget,
  ) {
    this.names = budget.part(0.5);
  }

  /** The files that differ between two commits. The first one of all comes after none. */
  private changes(from: string | undefined, to: string): Changes {
    const about = `${from} ${to}`;
    const known = this.kept.get(about);
    if (known) return known;
    const all: Changes = new Map();
    const steps = { left: pathsRead * 4 };
    this.differ(from && this.treeOf(from), this.treeOf(to), "", all, steps);
    this.bytes += 200;
    for (const path of all.keys()) this.bytes += 300 + path.length;
    if (this.bytes > keptBytes) {
      this.kept.clear();
      this.bytes = 0;
    }
    this.kept.set(about, all);
    return all;
  }
  private treeOf(name: string) {
    const tree = this.objects.commit(name)?.tree;
    if (!tree) throw new CantTell("broken");
    return tree;
  }
  /** Goes through two folders side by side, and only into those that aren't the same. */
  private differ(
    a: string | undefined,
    b: string | undefined,
    under: string,
    all: Changes,
    steps: { left: number },
  ) {
    if (a === b) return;
    if (under.length > 4096) throw new CantTell("big");
    const empty = Buffer.alloc(0);
    const [one, two] = [a ? this.objects.tree(a) : empty, b ? this.objects.tree(b) : empty];
    const note = (path: string, was: Had, is: Had) => {
      const known = all.get(path);
      all.set(path, { was: was || known?.was || none, is: is || known?.is || none });
      if (all.size > pathsRead) throw new CantTell("big");
    };
    const take = (entry: Entry, first: boolean) => {
      const path = under + entry.name;
      if (!entry.folder) return note(path, first ? entry.had : none, first ? none : entry.had);
      const tree = contentOf(entry.had);
      this.differ(first ? tree : undefined, first ? undefined : tree, `${path}/`, all, steps);
    };
    let [i, j] = [0, 0];
    while (i < one.length || j < two.length) {
      this.budget.check();
      if (steps.left-- < 0) throw new CantTell("big");
      // Most of it is the same on both sides.
      const long = one.indexOf(0, i) + 21 - i;
      if (long > 21 && j + long <= two.length && !one.compare(two, j, j + long, i, i + long)) {
        i += long;
        j += long;
        continue;
      }
      const mine = i < one.length ? entryAt(one, i) : undefined;
      const other = j < two.length ? entryAt(two, j) : undefined;
      const [x, y] = [mine?.entry, other?.entry];
      // Git keeps them in this order, so what stands only on one side is seen at once.
      if (x && (!y || x.key < y.key)) {
        take(x, true);
        i = mine?.end ?? one.length;
      } else if (y && (!x || y.key < x.key)) {
        take(y, false);
        j = other?.end ?? two.length;
      } else {
        if (x && y && x.had !== y.had) {
          if (x.folder)
            this.differ(contentOf(x.had), contentOf(y.had), `${under}${x.name}/`, all, steps);
          else note(under + x.name, x.had, y.had);
        }
        i = mine?.end ?? one.length;
        j = other?.end ?? two.length;
      }
    }
  }
  /** A file as a commit has it. */
  private fileAt(commit: string, path: string): Had {
    let tree = this.treeOf(commit);
    const parts = path.split("/");
    for (const [i, part] of parts.entries()) {
      const data = this.objects.tree(tree);
      let found: Entry | undefined;
      for (let at = 0; at < data.length && !found; ) {
        this.budget.check();
        const { entry, end } = entryAt(data, at);
        if (entry.name === part) found = entry;
        at = end;
      }
      if (!found || found.folder !== i < parts.length - 1) return none;
      if (!found.folder) return found.had;
      tree = contentOf(found.had);
    }
    return none;
  }
  /**
   * Every file that a commit of the work's line touched, as it was where the line began and as the
   * work left it. Work that takes something back touches files that are the same in the end, and
   * `passed` is how those were in between. `mine` are the files of this issue alone, when its work
   * stands on that of another one.
   */
  private work(wanted: string, place: string, own: ReadonlySet<string>) {
    const work: Changes = new Map(this.changes(place, wanted));
    const under = new Set([...own].filter((name) => name !== wanted && this.asked.has(name)));
    for (const name of under)
      for (const one of this.objects.commit(name)?.parents ?? []) if (own.has(one)) under.add(one);
    const mine = new Set<string>();
    const passed = new Set<string>();
    for (const name of own) {
      this.budget.check();
      const [first, ...others] = this.objects.commit(name)?.parents ?? [];
      const more = others.map((one) => this.changes(one, name));
      for (const [path, { is }] of this.changes(first, name)) {
        // What a merge brought in from the branch is none of the work.
        if (!more.every((changes) => changes.has(path))) continue;
        if (!under.has(name)) mine.add(path);
        const known = work.get(path);
        const had = known?.is ?? this.fileAt(wanted, path);
        if (!known) work.set(path, { was: had, is: had });
        if ((!known || known.was === had) && is !== had) passed.add(`${path}\0${is}`);
        if (work.size + passed.size > pathsRead * 2) throw new CantTell("big");
      }
    }
    return { work, mine, passed };
  }

  /** What became of a commit's work in a branch that doesn't have the commit itself. */
  standing(wanted: string, tip: string, meeting: Meeting): Found {
    this.budget.look();
    const { place, own } = this.history.place(meeting) ?? {};
    if (!place || !own) return { is: "crossed" };
    const line = this.history.line(tip, place, meeting, commitsRead);
    // Nothing went into the branch since, so nothing of the work did.
    if (!line.length) return { is: "no" };
    const { work, mine, passed } = this.work(wanted, place, own);
    const open = [...work].filter(([, { was, is }]) => was !== is);
    const files = open.filter(([path]) => mine.has(path));
    this.count(wanted, files);
    if (!open.length) return { is: "empty" };

    /** The files as the branch has them, where that isn't how they were at the place. */
    const now = new Map<string, Had>();
    const at = (path: string) => now.get(path) ?? work.get(path)?.was ?? none;
    /** What was there before a file came to be as the work left it. */
    const before = new Map<string, Had>();
    let right = work.size - open.length;
    let went: { name: string; at?: number } | undefined;
    const timeOf = (name: string) => (this.objects.commit(name)?.at ?? 0) * 1000;
    /** Of the files since then: back as before, once back and changed again, and Hub can't tell. */
    const [back, undid, doubt] = [new Set<string>(), new Set<string>(), new Set<string>()];
    const lives = this.livesIn(line, work);
    for (const [i, { name, from, others }] of line.entries()) {
      this.budget.check();
      const changes = this.changes(from, name);
      const [less, more] = work.size < changes.size ? [work, changes] : [changes, work];
      let touched = false;
      for (const path of less.keys()) {
        const file = work.get(path);
        const has = changes.get(path)?.is;
        if (!file || has === undefined || !more.has(path)) continue;
        touched = true;
        const had = at(path);
        now.set(path, has);
        if (had === file.is) right--;
        for (const those of [back, doubt]) those.delete(path);
        if (has === file.is) {
          right++;
          before.set(path, had);
          undid.delete(path);
        }
        // Until all of it is there, nothing of it can be taken out again.
        if (!went || has === file.is) continue;
        // A new file that went away may only have moved.
        if (has === file.was && has === none && lives(had, i)) doubt.add(path);
        else if (has === file.was) {
          back.add(path);
          undid.add(path);
        } else if (has === before.get(path) || passed.has(`${path}\0${has}`)) undid.add(path);
        // A merge may have dropped the work's change, and what was removed is there again.
        else if (file.is === none || others.some((one) => !this.has(one, went?.name ?? "")))
          doubt.add(path);
      }
      if (!touched || right !== work.size) continue;
      // And one that the work took away isn't gone when the branch only moved it.
      const gone = open.filter(([, { is }]) => is === none);
      if (gone.some(([path]) => lives(before.get(path) ?? none, i))) continue;
      const time = timeOf(name);
      went = { name, ...(time >= timeOf(wanted) && time <= Date.now() ? { at: time } : {}) };
    }
    if (went) {
      const when = went.at === undefined ? {} : { at: went.at };
      if (back.size) return { is: "undone", ...when };
      const still = open.some(([path, { is }]) => is !== none && at(path) === is);
      return undid.size || (doubt.size && !still) ? { is: "changed" } : { is: "same", ...when };
    }
    /** A file of its own that is as before surely lacks what the work did to it. */
    const lacks = files.filter(([path, { was, is }]) => {
      this.budget.check();
      const has = at(path);
      if (has === is) return false;
      if (is === none) return true;
      return has === was && (was !== none || !lives(is, line.length - 1));
    });
    const had = files.filter(([path]) => before.has(path)).map(([path]) => path);
    if (lacks.length) return { is: lacks.length === files.length && !had.length ? "no" : "part" };
    this.open.set(`${wanted} ${tip}`, {
      files: files.slice(0, 1000).map(([path]) => path),
      had: new Set(had),
    });
    return { is: "changed" };
  }
  private readonly after = new Map<string, boolean>();
  /** Whether a commit comes after another one. */
  private has(commit: string, one: string) {
    const about = `${commit} ${one}`;
    const has = this.after.get(about) ?? this.history.meet([commit], one).inside;
    this.after.set(about, has);
    return has;
  }
  private count(wanted: string, open: readonly [string, unknown][]) {
    if (this.counted.has(wanted)) return;
    this.counted.add(wanted);
    for (const [path] of open.slice(0, 1000))
      this.counts.set(path, (this.counts.get(path) ?? 0) + 1);
  }
  /**
   * Whether no file of the work's own ever was in the branch as the work left it, for one that Hub
   * can't tell of. A file that many of the issues change, such as a list of changes, says little.
   */
  unseen(wanted: string, tip: string) {
    const { files, had } = this.open.get(`${wanted} ${tip}`) ?? { files: [], had: new Set() };
    const many = Math.max(3, this.counted.size / 10);
    const own = files.filter((path) => (this.counts.get(path) ?? 0) < many);
    return own.length > 0 && !own.some((path) => had.has(path));
  }

  /**
   * Whether a file may be in the branch under another name: up to a step of its line, a new file
   * came in with the same content or with half of its lines. That only ever makes Hub doubt.
   */
  private livesIn(line: readonly { name: string; from: string }[], work: Changes) {
    const fresh = new Set<string>();
    let seen = 0;
    return (had: Had, step: number) => {
      const content = contentOf(had);
      for (; seen <= step; seen++) {
        const { from, name } = line[seen] as { name: string; from: string };
        for (const [path, { was, is }] of this.changes(from, name))
          if (was === none && work.get(path)?.is !== is && !outside(is)) fresh.add(contentOf(is));
      }
      if (!fresh.size || fresh.has(content)) return fresh.size > 0;
      // The commit of another repository has no lines.
      if (outside(had)) return false;
      try {
        const mine = this.linesOf(content);
        const wanted = typeof mine === "string" ? undefined : new Set(mine);
        // Nobody could tell a file of a line or two from another one.
        if (wanted && wanted.size < 3) return true;
        for (const one of fresh) {
          this.names.check();
          const other = this.linesOf(one);
          if (mine === "gone" || other === "gone") return true;
          if (!wanted || other === "big") {
            if (mine === other) return true;
            continue;
          }
          let same = 0;
          for (const hash of other) if (wanted.has(hash)) same++;
          if (same && same * 2 >= wanted.size) return true;
        }
        return false;
      } catch (error) {
        if (error instanceof CantTell && error.why === "big") return true;
        throw error;
      }
    };
  }
  private linesOf(content: string) {
    const known = this.lines.get(content);
    if (known) return known;
    this.names.look();
    const data = this.objects.file(content);
    const lines = data === undefined ? "gone" : data === "big" ? data : linesIn(data);
    this.linesKept += 300 + (typeof lines === "string" ? 0 : lines.byteLength);
    if (this.linesKept > linesBytes) {
      this.lines.clear();
      this.linesKept = 0;
    }
    this.lines.set(content, lines);
    return lines;
  }
}
