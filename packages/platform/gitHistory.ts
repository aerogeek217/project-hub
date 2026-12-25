import { CantTell, type Folder, linesOf } from "./gitFiles";
import type { Objects } from "./gitObjects";

/** The branches of a repository and how its commits follow each other, read without Git (B164). */

const id = /^[a-f0-9]{40}$/;
/** A name as Git allows it. One that isn't text can't be looked up on every system. */
export const refName = (name: string) =>
  name.length <= 1024 &&
  !/[\0- \x7f~^:?*[\\\ufffd]|\.\.|@\{|\/\/|^\/|[/.]$/.test(name) &&
  name.split("/").every((part) => part && !part.startsWith(".") && !part.endsWith(".lock"));

/** What HEAD or the file of a branch says: another name, or a commit. */
export function pointer(text: string): { to?: string; id?: string } {
  let end = text.length;
  while (end && " \t\r\n".includes(text[end - 1] as string)) end--;
  const said = text.slice(0, end);
  if (id.test(said)) return { id: said };
  // Longer IDs belong to another kind of repository, which Hub can't read.
  if (/^[a-f0-9]{64}$/.test(said)) throw new CantTell("format");
  const to = said.startsWith("ref:") ? said.slice(4).trimStart() : "";
  return refName(to) ? { to } : {};
}

const refsRead = 20_000;
const foldersDeep = 24;

export class Refs {
  private packed: Map<string, string> | undefined;
  /** One of them couldn't be read, so what no branch has may still be on one. */
  damaged = false;
  constructor(private readonly git: Folder) {}

  private packedRefs() {
    if (this.packed) return this.packed;
    const all = new Map<string, string>();
    const file = this.git.read("packed-refs", 32 * 1024 * 1024);
    for (const line of linesOf(file?.data.toString() ?? "")) {
      this.git.budget.check();
      if (!line || line.startsWith("#") || line.startsWith("^")) continue;
      const name = line.slice(41);
      if (!id.test(line.slice(0, 40)) || line[40] !== " " || !refName(name)) {
        this.damaged = true;
        continue;
      }
      this.git.budget.hold(300);
      // Both are copied, so the whole file needn't stay.
      all.set(Buffer.from(name).toString(), Buffer.from(line.slice(0, 40)).toString());
    }
    this.packed = all;
    return all;
  }
  /** What a file for a branch says: a commit, or the name of another branch. */
  private loose(name: string) {
    const info = this.git.stat(name);
    if (!info || info.isDirectory()) return undefined;
    const text = this.git.read(name, 1024)?.data.toString();
    if (text === undefined) return undefined;
    const { to, id } = pointer(text);
    if (to?.startsWith("refs/")) return { to };
    if (id) return { id };
    throw new CantTell("broken");
  }
  /** The commit a branch is at, or nothing when there is no such branch. */
  at(name: string): string | undefined {
    let at = name;
    for (let i = 0; i < 6; i++) {
      // Its own file is read first. Git writes the list of all before it deletes one.
      const found = this.loose(at);
      if (!found) return this.packedRefs().get(at);
      if (found.id) return found.id;
      at = found.to ?? "";
    }
    throw new CantTell("broken");
  }
  /** The branch another name stands for, such as origin/HEAD. */
  meant(name: string) {
    return this.loose(name)?.to;
  }
  /** Where the branches of every remote are, by name without refs/remotes. */
  remotes(): Map<string, string> {
    const all = new Map<string, string>();
    const own = new Set<string>();
    const queue = [{ name: "refs/remotes", deep: 0 }];
    for (const { name, deep } of queue) {
      if (deep > foldersDeep) throw new CantTell("big");
      for (const entry of this.git.list(name, refsRead) ?? []) {
        if (own.size + queue.length > refsRead) throw new CantTell("big");
        const path = `${name}/${entry.name}`;
        // Git passes over these too. The last one is what Windows leaves in folders.
        if (/^\.|\.lock$|^desktop\.ini$/i.test(entry.name)) continue;
        if (entry.kind === "folder") {
          queue.push({ name: path, deep: deep + 1 });
          continue;
        }
        try {
          if (entry.kind !== "file" || !refName(path)) throw new CantTell("broken");
          const found = this.loose(path);
          if (!found) continue;
          own.add(path.slice(13));
          if (found.id) all.set(path.slice(13), found.id);
        } catch (error) {
          if (error instanceof CantTell && error.why !== "broken") throw error;
          own.add(path.slice(13));
          this.damaged = true;
        }
      }
    }
    for (const [name, at] of this.packedRefs())
      if (name.startsWith("refs/remotes/") && !own.has(name.slice(13))) all.set(name.slice(13), at);
    if (all.size > refsRead) throw new CantTell("big");
    return all;
  }
}

/** Commits by time, the newest first. It only orders the work: no answer goes by a time. */
class Newest {
  private readonly heap: { name: string; at: number }[] = [];
  get size() {
    return this.heap.length;
  }
  get first() {
    return this.heap[0];
  }
  push(name: string, at: number) {
    const { heap } = this;
    let i = heap.length;
    heap.push({ name, at });
    while (i) {
      const up = (i - 1) >> 1;
      const [mine, other] = [heap[i], heap[up]];
      if (!mine || !other || other.at >= mine.at) break;
      heap[i] = other;
      heap[up] = mine;
      i = up;
    }
  }
  pop() {
    const { heap } = this;
    const top = heap[0];
    const last = heap.pop();
    if (!last || !heap.length) return top;
    heap[0] = last;
    for (let i = 0; ; ) {
      let next = i;
      for (const child of [2 * i + 1, 2 * i + 2])
        if ((heap[child]?.at ?? -1) > (heap[next]?.at ?? -1)) next = child;
      const [mine, other] = [heap[i], heap[next]];
      if (next === i || !mine || !other) break;
      heap[i] = other;
      heap[next] = mine;
      i = next;
    }
    return top;
  }
}

const branch = 1;
const asked = 2;
const both = 3;
/** How a commit and some branches meet. */
export type Meeting = {
  /** One of the branches has it. */
  inside: boolean;
  /** For every commit looked at: which side has it. */
  sides: ReadonlyMap<string, number>;
  /** The branches have commits that can't be read, so one that wasn't found may still be there. */
  cut?: "shallow" | "broken";
  /** The same for the commit that was asked about. */
  askedCut?: "shallow" | "broken";
  /** Where the walk stopped. When the branches don't have the commit, both sides have all of these. */
  left: string[];
};

export class History {
  private readonly shallow: ReadonlySet<string>;
  constructor(
    private readonly git: Folder,
    private readonly objects: Objects,
  ) {
    const text = git.read("shallow", 8 * 1024 * 1024)?.data.toString() ?? "";
    git.budget.hold(text.length * 2);
    this.shallow = new Set([...linesOf(text)].filter((line) => id.test(line)));
  }
  /** What came before a commit, and why that isn't known. */
  private before(name: string) {
    if (this.shallow.has(name)) return { parents: [], cut: "shallow" as const };
    const commit = this.objects.commit(name);
    return commit ? { parents: commit.parents } : { parents: [], cut: "broken" as const };
  }
  private time(name: string) {
    return this.objects.commit(name)?.at ?? 0;
  }
  /**
   * Which of some commits the branches certainly have, found on one walk back as far as the oldest
   * of them. What isn't found this way is asked about one by one.
   */
  found(tips: Iterable<string>, wanted: readonly string[]) {
    const left = new Set(wanted);
    const inside = new Set<string>();
    const oldest = Math.min(...wanted.map((name) => this.time(name)));
    const seen = new Set<string>();
    const queue = new Newest();
    const add = (name: string) => {
      if (seen.has(name)) return;
      seen.add(name);
      queue.push(name, this.time(name));
    };
    for (const tip of tips) add(tip);
    for (let next = queue.pop(); next && left.size && next.at >= oldest; next = queue.pop()) {
      this.git.budget.check();
      if (left.delete(next.name)) inside.add(next.name);
      for (const parent of this.before(next.name).parents) add(parent);
    }
    return inside;
  }
  /**
   * Follows the branches and the commit back until all that is left is in both. A way from a branch
   * to the commit can't lead through something that came before the commit, so none is missed,
   * whatever the times say.
   */
  meet(tips: Iterable<string>, wanted: string): Meeting {
    const sides = new Map<string, number>();
    const waits = new Set<string>();
    const queue = new Newest();
    const cuts = new Map<string, "shallow" | "broken">();
    /** Those waiting that only one side has. */
    let open = 0;
    const add = (name: string, side: number) => {
      const had = sides.get(name) ?? 0;
      const has = had | side;
      if (has === had) return;
      sides.set(name, has);
      if (waits.has(name)) {
        if (has === both) open--;
        return;
      }
      waits.add(name);
      if (has !== both) open++;
      queue.push(name, this.time(name));
    };
    add(wanted, asked);
    for (const tip of tips) add(tip, branch);
    // Without a branch there is nothing to meet, however long the history is.
    if (sides.size === 1 && sides.get(wanted) === asked)
      return { inside: false, sides, left: [wanted] };
    while (open > 0 && sides.get(wanted) !== both) {
      this.git.budget.check();
      const next = queue.pop();
      if (!next) break;
      waits.delete(next.name);
      const side = sides.get(next.name) ?? 0;
      if (side !== both) open--;
      const { parents, cut } = this.before(next.name);
      if (cut) cuts.set(next.name, cut);
      for (const parent of parents) add(parent, side);
    }
    const inside = sides.get(wanted) === both;
    const at = (side: number) => [...cuts].find(([name]) => sides.get(name) === side)?.[1];
    return { inside, sides, cut: at(branch), askedCut: at(asked), left: [...waits] };
  }
  /**
   * The places where a commit's own line left the branches, or nothing when there are too many. The
   * walk stops once all that is left is on both sides. With wrong times it may have passed some that
   * the branches have too, by a way that goes through what is left. They then have all that came
   * before those as well, so if none of the first ones of the line is among them, no other is.
   */
  private parted({ sides, left }: Meeting) {
    const before = (name: string) => this.objects.commit(name)?.parents ?? [];
    const line = [...sides].flatMap(([name, side]) => (side === asked ? [name] : []));
    const first = line.filter((name) => !before(name).some((one) => sides.get(one) === asked));
    if (first.length > 100) return undefined;
    const passed = first.some((name) => this.meet(left, name).inside);
    if (passed && line.length > 100) return undefined;
    const own = new Set(passed ? line.filter((name) => !this.meet(left, name).inside) : line);
    const parted = new Set([...own].flatMap(before).filter((name) => !own.has(name)));
    return parted.size > 100 ? undefined : { own, parted };
  }
  /**
   * The one place where a commit's own line left the branches, which has all that both sides share,
   * and the commits of that line. Nothing when there are several such places, as after two branches
   * went into each other, or none at all.
   */
  place(meeting: Meeting) {
    const { own, parted: all } = this.parted(meeting) ?? {};
    const parted = [...(all ?? [])];
    const last = parted.filter((one) => {
      const others = parted.filter((other) => other !== one);
      return !others.length || !this.meet(others, one).inside;
    });
    const [place] = last;
    return own && place && last.length === 1 ? { place, own } : undefined;
  }
  /**
   * Whether a branch is as it was when the commit's own line left it. Then it can't have the work,
   * wherever the rest of the history is cut off.
   */
  still(tip: string, { sides }: Meeting) {
    return sides.get(tip) === both;
  }
  /**
   * The steps a branch took since that place, the first one first. It goes by the first parent of
   * each commit, as the branch itself went. When the place came in with a merge, that is the first
   * step.
   */
  line(tip: string, place: string, { sides }: Pick<Meeting, "sides">, most: number) {
    const names: string[] = [];
    let at: string | undefined = tip;
    for (; at && at !== place && sides.get(at) === branch; at = this.before(at).parents[0]) {
      this.git.budget.check();
      if (names.length >= most) throw new CantTell("big");
      names.push(at);
    }
    const has = at === place ? undefined : this.after(tip, place, { sides }, most);
    const line = names.filter((name) => !has || has.has(name)).reverse();
    return line.map((name, i) => {
      const { parents } = this.before(name);
      return { name, from: i || !has ? (parents[0] as string) : place, others: parents.slice(1) };
    });
  }
  /** The commits of a branch that came after another one of it, by any way. */
  after(tip: string, place: string, { sides }: Pick<Meeting, "sides">, most: number) {
    const known = new Map<string, boolean>();
    const queue = [tip];
    while (queue.length) {
      this.git.budget.check();
      const name = queue.at(-1) as string;
      const { parents } = this.before(name);
      const wait = parents.filter((one) => sides.get(one) === branch && !known.has(one));
      if (!known.has(name) && wait.length) {
        queue.push(...wait);
        continue;
      }
      queue.pop();
      if (known.size >= most) throw new CantTell("big");
      if (!known.has(name))
        known.set(
          name,
          parents.some((one) => one === place || known.get(one)),
        );
    }
    return new Set([...known].flatMap(([name, has]) => (has ? name : [])));
  }
}

/** Whether a remote is on another computer, as far as its address says. */
export type Whereabouts = "away" | "near" | "unknown";
export function whereabouts(url: string): Whereabouts {
  const here = (host: string) =>
    /^(?:localhost|127(?:\.\d+){3}|0\.0\.0\.0|\[?::1\]?)$/i.test(host) ? "near" : "away";
  if (!url || /^[a-z0-9+.-]+::/i.test(url)) return "unknown";
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(url);
  if (scheme) {
    if (scheme[1]?.toLowerCase() === "file") return "near";
    const host = url.slice(scheme[0].length).split(/[/?#]/, 1)[0] ?? "";
    const plain = host.slice(host.lastIndexOf("@") + 1);
    return plain ? here(plain.replace(/:\d*$/, "")) : "unknown";
  }
  // Something like git@example.com:demo/app, where the colon comes before any slash. One letter
  // before it is a drive.
  const said = /^(?:[^/\\:@]*@)?(\[[^\]/\\]*\]|[^/\\:]{2,}):/.exec(url);
  return said?.[1] ? here(said[1]) : "near";
}

/** Which remote the name of a branch of one belongs to. */
export const remoteOf = (name: string, named: Iterable<string>) =>
  [...named].filter((one) => name.startsWith(`${one}/`)).sort((a, b) => b.length - a.length)[0] ??
  (name.split("/")[0] as string);

const mainNames = ["main", "master"];
/** The name of a remote's main branch, as far as this computer knows it. */
export function mainOf(refs: Refs, remotes: ReadonlyMap<string, string>, remote: string) {
  if (!refName(remote)) return undefined;
  const start = `refs/remotes/${remote}/`;
  const said = refs.meant(`${start}HEAD`);
  if (!said?.startsWith(start)) return mainNames.find((name) => remotes.has(`${remote}/${name}`));
  const name = said.slice(start.length);
  // One that was renamed there, as many were, and fetched under its new name.
  const renamed = name === "master" && remotes.has(`${remote}/main`);
  return renamed && !remotes.has(`${remote}/${name}`) ? "main" : name;
}
/**
 * The name of a repository's main branch, and the remote it is on. One on another computer comes
 * before one that isn't, whatever it is called. Then the project's own, "origin", and then the one
 * that a copy is said to come from, "upstream".
 */
export function mainBranch(
  refs: Refs,
  remotes: ReadonlyMap<string, string>,
  places: ReadonlyMap<string, Whereabouts>,
): { remote?: string; name?: string } {
  const has = (remote: string) => [...remotes.keys()].some((name) => name.startsWith(`${remote}/`));
  const rank = (remote: string) =>
    ["away", "unknown", "near"].indexOf(places.get(remote) ?? "unknown") * 6 +
    (remote === "origin" ? 0 : remote === "upstream" ? 2 : 4) +
    (has(remote) ? 0 : 1);
  const [remote] = [...places.keys()].sort((a, b) => rank(a) - rank(b));
  const name =
    (remote === undefined ? undefined : mainOf(refs, remotes, remote)) ??
    mainNames.find((one) => refs.at(`refs/heads/${one}`));
  return { ...(remote === undefined ? {} : { remote }), ...(name ? { name } : {}) };
}
