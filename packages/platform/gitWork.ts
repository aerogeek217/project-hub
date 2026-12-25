import type { Standing } from "../contracts/commits";
import { type Budget, CantTell } from "./gitFiles";
import type { History, Meeting } from "./gitHistory";
import type { Objects } from "./gitObjects";

/**
 * Whether the work a commit delivered went into a branch as another commit (B164, ADR 0081). Hub
 * goes by the files that the work changed: those that differ between the place where it left the
 * branch and the commit. It holds each file's whole content beside what later commits of the branch
 * have, never a part of it, a title or a time.
 */
const commitsRead = 20_000;
/** How many files one commit or one piece of work may change. */
const pathsRead = 50_000;
/** What the changes kept for the next question may take up. */
const keptBytes = 64 * 1024 * 1024;

/** A file as a commit has it: whether it can be run or is a link, and its content's ID. Or none. */
type Had = string;
const none = "";
/** It is gone, but perhaps only moved. */
const moved = "?";
type Changes = Map<string, { was: Had; is: Had }>;
const contentOf = (had: Had) => had.slice(-40);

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

type State = {
  /** The work's files that aren't as they were where it began. */
  now: Map<string, Had>;
  /** How many of the work's files are as it left them. */
  right: number;
  /** What became of the work up to here. */
  fate: "none" | "went" | "back" | "unclear";
};

export class Work {
  private readonly kept = new Map<string, Changes>();
  private bytes = 0;
  constructor(
    private readonly objects: Objects,
    private readonly history: History,
    /** Only a part of all the time, so what is known without this can still be said. */
    private readonly budget: Budget,
  ) {}

  /** The files that differ between two commits. */
  private changes(from: string, to: string): Changes {
    const about = `${from} ${to}`;
    const known = this.kept.get(about);
    if (known) return known;
    const all: Changes = new Map();
    const steps = { left: pathsRead * 4 };
    this.differ(this.treeOf(from), this.treeOf(to), "", all, steps);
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
  /** Whether a commit has a folder of this name. */
  private hasFolder(commit: string, path: string) {
    let tree: string | undefined = this.treeOf(commit);
    for (const part of path.split("/")) {
      const data: Buffer = this.objects.tree(tree);
      tree = undefined;
      for (let at = 0; at < data.length && !tree; ) {
        this.budget.check();
        const { entry, end } = entryAt(data, at);
        if (entry.folder && entry.name === part) tree = contentOf(entry.had);
        at = end;
      }
      if (!tree) return false;
    }
    return true;
  }

  /** What became of a commit's work in a branch that doesn't have the commit itself. */
  standing(wanted: string, tip: string, meeting: Meeting): Standing {
    this.budget.look();
    const place = this.history.place(meeting);
    if (!place) return "crossed";
    const work = this.changes(place, wanted);
    const after = this.history.after(tip, place, meeting, commitsRead);
    // Nothing went into the branch since, so nothing of the work did.
    if (!after.length) return "no";
    if (!work.size) return "empty";
    const removes = [...work.values()].every(({ is }) => is === none);
    /** The contents of new files, by which one is known that went in under another name. */
    const added = new Map<string, string[]>();
    for (const [path, { was, is }] of work)
      if (was === none) added.set(contentOf(is), [...(added.get(contentOf(is)) ?? []), path]);
    /** The work's files that changed in the branch at some time since. */
    const touched = new Set<string>();
    const elsewhere = new Set<string>();
    const start: State = { now: new Map(), right: 0, fate: "none" };
    const states = new Map<string, State>([[place, start]]);
    for (const { name, from, parents } of after) {
      this.budget.check();
      const changes = this.changes(from, name);
      const before = states.get(from) as State;
      if (added.size)
        for (const [path, { is }] of changes)
          for (const one of added.get(contentOf(is)) ?? []) if (one !== path) elsewhere.add(one);
      let { now, right } = before;
      const [less, more] = work.size < changes.size ? [work, changes] : [changes, work];
      for (const path of less.keys()) {
        const mine = work.get(path);
        const change = changes.get(path);
        if (!mine || !change || !more.has(path)) continue;
        if (now === before.now) now = new Map(now);
        if ((now.get(path) ?? mine.was) === mine.is) right--;
        const is =
          change.is === none && mine.is === none && this.leaves(change.was, changes, work, removes)
            ? moved
            : change.is;
        if (is === mine.is) right++;
        if (is === mine.was) now.delete(path);
        else {
          now.set(path, is);
          touched.add(path);
        }
      }
      const fates = new Set(parents.map((one) => states.get(one)?.fate ?? "none"));
      fates.delete("none");
      const fate =
        right === work.size
          ? "went"
          : !fates.size
            ? "none"
            : !now.size
              ? "back"
              : fates.has("back") || fates.has("unclear")
                ? "unclear"
                : "went";
      const same = now === before.now && fate === before.fate;
      states.set(name, same ? before : { now, right, fate });
    }
    const { fate } = states.get(tip) ?? start;
    if (fate === "went") return "same";
    if (fate === "back") return "undone";
    if (fate === "unclear") return "changed";
    // A file that the branch still has as it was surely lacks what the work did to it. A new one
    // may have gone in under another name, or into a folder that was moved.
    const folders = new Map<string, boolean>();
    const went = (path: string) => {
      const folder = path.slice(0, Math.max(0, path.lastIndexOf("/")));
      if (elsewhere.has(path) || !folder) return elsewhere.has(path);
      const known =
        folders.get(folder) ?? (this.hasFolder(place, folder) && !this.hasFolder(tip, folder));
      folders.set(folder, known);
      return known;
    };
    let lacks = 0;
    for (const [path, { was }] of work) {
      this.budget.check();
      if (!touched.has(path) && (was !== none || !went(path))) lacks++;
    }
    return lacks === work.size ? "no" : lacks ? "part" : "changed";
  }
  /** Whether a file that a commit took away may be one that it gave another name. */
  private leaves(was: Had, changes: Changes, work: Changes, removes: boolean) {
    for (const [path, one] of changes) {
      if (one.was !== none || work.get(path)?.is === one.is) continue;
      if (removes || contentOf(one.is) === contentOf(was)) return true;
    }
    return false;
  }
}
