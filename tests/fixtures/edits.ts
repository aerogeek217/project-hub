import type { Dice, Made } from "./repo";

/*
 * Made-up projects in which every edit writes a value that occurs nowhere else (B164). So it is
 * known which edits a commit has without comparing files, whatever they are called by then. This
 * is what Hub's answers are held beside, and it shares no rule with them.
 */

/** A file goes by a number of its own, also after it got another name. */
type File = { path: string; parts: string[] };
type State = Map<number, File>;
type Edit =
  | { kind: "part"; file: number; part: number; value: string; was: string }
  | { kind: "new"; file: number; path: string; parts: string[] }
  | { kind: "gone"; file: number; was: File };

const fileOf = ({ path, parts }: File): File => ({ path, parts: [...parts] });
const copy = (state: State): State => new Map([...state].map(([n, file]) => [n, fileOf(file)]));
const taken = (state: State, path: string) =>
  [...state.values()].some(
    (file) =>
      file.path === path || file.path.startsWith(`${path}/`) || path.startsWith(`${file.path}/`),
  );
/** Whether an edit is in a state, in whatever file what it wrote is by now. */
function has(state: State, edit: Edit) {
  if (edit.kind === "gone") return !state.has(edit.file);
  const wrote = edit.kind === "new" ? edit.parts : [edit.value];
  return [...state.values()].some(({ parts }) => parts.some((part) => wrote.includes(part)));
}
/** Does an edit where it still fits, or anywhere with `force`. */
function apply(state: State, edit: Edit, force: boolean) {
  const file = state.get(edit.file);
  if (edit.kind === "gone") state.delete(edit.file);
  else if (edit.kind === "new") {
    if (!file && !has(state, edit) && !taken(state, edit.path)) state.set(edit.file, fileOf(edit));
  } else if (file && (force || file.parts[edit.part] === edit.was))
    file.parts[edit.part] = edit.value;
}
function undo(state: State, edit: Edit) {
  const file = state.get(edit.file);
  if (edit.kind === "new") state.delete(edit.file);
  else if (edit.kind === "gone") {
    if (!file && !taken(state, edit.was.path)) state.set(edit.file, fileOf(edit.was));
  } else if (file && file.parts[edit.part] === edit.value) file.parts[edit.part] = edit.was;
}
const folders = ["", "src/", "src/ui/", "docs/"];

type Work = {
  /** What each of its commits did. */
  commits: Edit[][];
  /** The same with that of the work it stands on. */
  all: Edit[];
  at: number;
  /** The step of the main branch that it has last. */
  base: number;
};
/** What is so of one piece of work, by the edits alone. */
export type Truth = {
  /** The main branch once had all of it, at one of its own steps. */
  ever: boolean;
  /** How much of it the main branch has now. */
  now: "all" | "part" | "none";
  /** A file that it changed, and that kept its name, is as it was before the work. */
  back: boolean;
};

/** A main branch and work beside it, that went in, or in part, or not, and was taken out again. */
export function project(d: Dice) {
  let last = 0;
  const value = () => `value ${++last} of ${d.below(1e6)}`;
  const commits: Made[] = [];
  const states: State[] = [];
  let time = 1_700_000_000;
  function put(state: State, parents: number[]) {
    const files = [...state.values()].map(({ path, parts }) => [path, `${parts.join("\n\n")}\n`]);
    // Now and then a clock was wrong.
    const at = d.chance(0.05) ? time - d.below(5000) : time;
    commits.push({ parents, time: at, files: Object.fromEntries(files) });
    time += 60;
    states.push(copy(state));
    return commits.length - 1;
  }
  const at = (n: number) => copy(states[n] as State);

  /** One edit, done to a state. */
  function change(state: State, removes = true): Edit | undefined {
    const files = [...state.keys()];
    const act = d.below(10);
    if (act < 7 && files.length) {
      const [file, part] = [d.one(files), d.below(4)];
      const parts = (state.get(file) as File).parts;
      const was = parts[part] as string;
      parts[part] = value();
      return { kind: "part", file, part, value: parts[part] as string, was };
    }
    if (act < 9 || !removes || files.length < 3) {
      const path = `${d.one(folders)}new${d.below(30)}`;
      if (taken(state, path)) return undefined;
      const [file, parts] = [++last, [value(), value(), value(), value()]];
      state.set(file, { path, parts: [...parts] });
      return { kind: "new", file, path, parts };
    }
    const file = d.one(files);
    const was = state.get(file) as File;
    state.delete(file);
    return { kind: "gone", file, was };
  }
  /** Two sides put together. Where both changed the same part, one of them wins. */
  function merged(base: State, mine: State, other: State) {
    const out = copy(mine);
    for (const [n, theirs] of other) {
      const [before, file] = [base.get(n), out.get(n)];
      if (!before) {
        if (!file && !taken(out, theirs.path)) out.set(n, fileOf(theirs));
        continue;
      }
      if (!file) continue;
      theirs.parts.forEach((part, i) => {
        const free = file.parts[i] === before.parts[i];
        if (part !== before.parts[i] && (free || d.chance(0.5))) file.parts[i] = part;
      });
      const moved = theirs.path !== before.path && file.path === before.path;
      if (moved && !taken(out, theirs.path)) file.path = theirs.path;
    }
    for (const n of base.keys()) if (!other.has(n)) out.delete(n);
    return out;
  }

  /** The list that notes are gathered in. */
  const list = 0;
  const first: State = new Map([
    [list, { path: "list", parts: [value(), value(), value(), value()] }],
  ]);
  for (let i = 0; i < 4 + d.below(4); i++)
    first.set(++last, {
      path: `${folders[i % 4]}file${i}`,
      parts: [value(), value(), value(), value()],
    });
  /** The steps of the main branch, one after the other. */
  const main = [put(first, [])];
  const tip = () => main.at(-1) as number;
  const works: Work[] = [];
  const near = () => d.one(main.slice(-3));

  function work() {
    const under = works.length && d.chance(0.3) ? d.one(works) : undefined;
    let base = under?.base ?? near();
    let last = under?.at ?? base;
    const start = last;
    let state = at(last);
    const line: Edit[][] = [];
    for (let n = 1 + d.below(3); n > 0; n--) {
      const edits: Edit[] = [];
      for (let m = 1 + d.below(2); m > 0; m--) {
        const before = [...(under?.all ?? []), ...line.flat()];
        if (!before.length || !d.chance(0.15)) {
          const edit = change(state);
          if (edit) edits.push(edit);
          continue;
        }
        // Work that takes something back, which may be all it does to a file.
        const old = d.one(before);
        const file = state.get(old.file);
        if (!has(state, old) || !file) continue;
        const was = fileOf(file);
        undo(state, old);
        if (old.kind === "part") edits.push({ ...old, value: old.was, was: old.value });
        else if (old.kind === "new") edits.push({ kind: "gone", file: old.file, was });
      }
      if (!edits.length) continue;
      last = put(state, [last]);
      line.push(edits);
      if (d.chance(0.12)) {
        state = merged(at(start), state, at(tip()));
        last = put(state, [last, tip()]);
        base = tip();
      }
    }
    const all = [...(under?.all ?? []), ...line.flat()];
    if (line.length) works.push({ commits: line, all, at: last, base });
  }

  let side: { base: number; state: State; steps: number[] } | undefined;
  for (let steps = 6 + d.below(14); steps > 0; steps--) {
    const act = d.below(100);
    if (act < 25 || !works.length) {
      work();
      continue;
    }
    const state = at(tip());
    const parents = [tip()];
    const one = d.one(works);
    const edits = one.commits.flat();
    if (act < 45) for (let n = 1 + d.below(2); n > 0; n--) change(state, d.chance(0.3));
    // All of it as one commit, only a part of it, and all of it taken out again.
    else if (act < 62)
      for (const edit of d.chance(0.5) ? one.all : edits) apply(state, edit, d.chance(0.8));
    else if (act < 68) for (const edit of d.one(one.commits)) apply(state, edit, true);
    else if (act < 78) for (const edit of [...edits].reverse()) undo(state, edit);
    else if (act < 83) {
      const file = state.get(d.one([...state.keys(), 0]));
      const path = `${d.one(folders)}other${d.below(30)}`;
      if (file && !taken(state, path)) {
        file.path = path;
        if (d.chance(0.4)) file.parts[0] = value();
      }
    } else if (act < 86) {
      for (const file of state.values())
        if (file.path.startsWith("src/") && !taken(state, `lib/${file.path.slice(4)}`))
          file.path = `lib/${file.path.slice(4)}`;
    } else if (act < 90) {
      // New files become part of the list, as notes do when a version goes out. Not beside another
      // branch: one that Hub never saw by itself in the main branch's line is what it can't know.
      const kept = state.get(list);
      const notes = [...state].filter(([, { path }]) => path.includes("new"));
      if (side || !kept || !notes.length) continue;
      for (const [n, { parts }] of notes.slice(0, 1 + d.below(3))) {
        kept.parts.push(...parts);
        state.delete(n);
      }
    } else if (!side) {
      // A branch beside it takes some of the work, and a later merge brings it in or drops it.
      const base = near();
      const beside = at(base);
      for (const edit of edits) if (d.chance(0.8)) apply(beside, edit, true);
      if (d.chance(0.4)) change(beside);
      side = { base, state: beside, steps: [put(beside, [base])] };
      continue;
    } else {
      const { base, steps } = side;
      const beside = side.state;
      // It may go on by itself first, and take in other work or take some out again.
      for (let n = d.chance(0.5) ? 1 + d.below(3) : 0; n > 0; n--) {
        const [more, kind] = [d.one(works).commits.flat(), d.below(4)];
        if (kind < 2) for (const edit of more) apply(beside, edit, d.chance(0.8));
        else if (kind === 2) change(beside);
        else for (const edit of [...more].reverse()) undo(beside, edit);
        steps.push(put(beside, [steps.at(-1) as number]));
      }
      const last = steps.at(-1) as number;
      side = undefined;
      // Nothing else went in since, so the main branch may just go on to where the side is.
      if (base === tip() && d.chance(0.5)) {
        main.push(...steps);
        continue;
      }
      // Or the side takes in the main branch, which then goes on to that merge.
      const turned = d.chance(0.5);
      const both = turned ? merged(at(base), beside, state) : merged(at(base), state, beside);
      if (d.chance(0.35)) {
        // Some files, or all of them, are taken from the main branch as they are.
        const all = d.chance(0.4);
        if (all) both.clear();
        for (const [n, file] of state) {
          if (!all && d.chance(0.5)) continue;
          both.delete(n);
          if (!taken(both, file.path)) both.set(n, fileOf(file));
        }
      }
      main.push(put(both, turned ? [last, tip()] : [tip(), last]));
      continue;
    }
    main.push(put(state, parents));
  }

  function truth({ all, at: delivered, base }: Work): Truth | undefined {
    // Only what the delivered commit still has. Later edits of its own may have replaced some.
    const done = states[delivered] as State;
    const edits = all.filter((edit) => has(done, edit));
    if (!edits.length) return undefined;
    const count = (n: number) => edits.filter((edit) => has(states[n] as State, edit)).length;
    const steps = main.slice(main.indexOf(base) + 1);
    const had = count(tip());
    const same = (one: File | undefined, two: File | undefined) =>
      one?.path === two?.path && one?.parts.join() === two?.parts.join();
    return {
      ever: steps.some((n) => count(n) === edits.length),
      now: had === edits.length ? "all" : had ? "part" : "none",
      back: edits.some(({ file }) => {
        const then = states[base]?.get(file);
        const names = new Set(steps.flatMap((n) => states[n]?.get(file)?.path ?? then?.path ?? []));
        const now = states[tip()]?.get(file);
        return !!then && names.size < 2 && same(now, then) && !same(done.get(file), then);
      }),
    };
  }
  return {
    commits,
    main: tip(),
    works: works.flatMap((one) => {
      const is = truth(one);
      return is ? [{ at: one.at, ...is }] : [];
    }),
  };
}
