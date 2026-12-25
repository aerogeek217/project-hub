import {
  chmodSync,
  mkdirSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { Budget } from "../packages/platform/gitFiles";
import { ignoredBy, ignoreLines } from "../packages/platform/gitIgnore";
import {
  clearRooms,
  type Dice,
  dice,
  gitIn,
  grow,
  type Made,
  reads,
  room,
  yes,
} from "./fixtures/repo";

/* B164: what Hub reads in a Git folder, held beside what Git itself says about the same one. */

afterEach(clearRooms, 60_000);
/** How many made-up histories. More of them were tried by hand: HUB_ROUNDS=1500. */
const rounds = Number(process.env.HUB_ROUNDS ?? 12);
const slow = 60_000 + rounds * 2000;
/** Those rounds, and the ones that found something once. */
const each = (count: number, ...found: number[]) => [
  ...Array.from({ length: count }, (_, i) => i),
  ...found.filter((one) => one >= count),
];
/** Names that differ in case are one name on Windows and usually on a Mac, and Windows splits at \\. */
const linux = process.platform === "linux";

/** A made-up history: branches that part and meet, wrong times, and commits with the same files. */
function history(d: Dice, count: number) {
  const commits: Made[] = [];
  const names = ["a", "b", "d/c", "d/e", "f/c"];
  for (let i = 0; i < count; i++) {
    const near = () => Math.max(0, i - 1 - d.below(Math.min(i, d.chance(0.8) ? 4 : 30)));
    const parents = i && !d.chance(0.03) ? [near()] : [];
    if (parents.length) for (let n = 0; n < 2; n++) if (d.chance(0.2)) parents.push(near());
    const files = { ...commits[parents[0] ?? -1]?.files };
    const from = d.one(names);
    const to = d.one(names);
    const act = d.below(20);
    // Few letters, so different commits come to the same files, and some go back to old ones.
    if (act < 13) files[from] = d.one(["1", "2", "3"]);
    else if (act < 15) delete files[from];
    else if (act < 17 && files[from] && !files[to]) {
      files[to] = files[from];
      delete files[from];
    }
    const time = 1_700_000_000 + (d.chance(0.15) ? d.below(5000) : i * 60);
    commits.push({ parents: [...new Set(parents)], time, files });
  }
  return commits;
}
/** The commits that came before some, with themselves, worked out from the list alone. */
function above(commits: Made[], from: number[]) {
  const all = new Set<number>();
  for (const queue = [...from]; queue.length; ) {
    const at = queue.pop() as number;
    if (all.has(at)) continue;
    all.add(at);
    queue.push(...(commits[at]?.parents ?? []));
  }
  return all;
}
/**
 * What Hub should say of a commit and a branch, worked out from the whole list and every file of
 * each commit (ADR 0081).
 */
function stands(commits: Made[], tip: number, i: number) {
  const branch = above(commits, [tip]);
  const mine = above(commits, [i]);
  if (branch.has(i)) return "in";
  if (mine.has(tip)) return "no";
  const shared = [...mine].filter((n) => branch.has(n));
  const places = shared.filter(
    (n) => !shared.some((other) => other !== n && above(commits, [other]).has(n)),
  );
  const [place = 0] = places;
  if (places.length !== 1) return "crossed";
  const at = (n: number, name: string) => commits[n]?.files[name] ?? "";
  const names = [...new Set(commits.flatMap(({ files }) => Object.keys(files)))];
  const work = names.filter((name) => at(place, name) !== at(i, name));
  if (!work.length) return "empty";
  const after = [...branch].filter((n) => n !== place && above(commits, [n]).has(place));
  const gone = (name: string) => at(i, name) === "";
  /** The files whose going looks like a move, by commit. */
  const moved = new Map<number, Set<string>>();
  const then = new Map<number, string>();
  const touched = new Set<string>();
  const elsewhere = new Set<string>();
  // Each one comes after those it is made from.
  for (const n of after.sort((a, b) => a - b)) {
    const parents = commits[n]?.parents ?? [];
    const from = parents.find((one) => one === place || after.includes(one)) as number;
    const fresh = names.filter(
      (name) =>
        !at(from, name) && at(n, name) && !(work.includes(name) && at(i, name) === at(n, name)),
    );
    const mark = new Set<string>();
    for (const name of work) {
      if (at(n, name) !== at(place, name)) touched.add(name);
      if (gone(name) && !at(n, name)) {
        if (!at(from, name)) {
          if (moved.get(from)?.has(name)) mark.add(name);
        } else if (fresh.some((one) => work.every(gone) || at(n, one) === at(from, name)))
          mark.add(name);
      }
      if (
        !at(place, name) &&
        names.some(
          (one) => one !== name && at(n, one) !== at(from, one) && at(n, one) === at(i, name),
        )
      )
        elsewhere.add(name);
    }
    moved.set(n, mark);
    const before = new Set(parents.flatMap((one) => then.get(one) ?? []));
    before.delete("none");
    const back = work.every((name) => at(n, name) === at(place, name));
    then.set(
      n,
      work.every((name) => at(n, name) === at(i, name) && !mark.has(name))
        ? "same"
        : !before.size
          ? "none"
          : back
            ? "undone"
            : before.has("undone") || before.has("changed")
              ? "changed"
              : "same",
    );
  }
  const end = then.get(tip) ?? "none";
  if (end !== "none") return end;
  const folder = (n: number, name: string) =>
    names.some((one) => at(n, one) && one.startsWith(name.slice(0, name.lastIndexOf("/") + 1)));
  const lacks = work.filter(
    (name) =>
      !touched.has(name) &&
      (at(place, name) ||
        (!elsewhere.has(name) &&
          !(name.includes("/") && folder(place, name) && !folder(tip, name)))),
  );
  return lacks.length === work.length ? "no" : lacks.length ? "part" : "changed";
}

test(
  "finds what Git finds in made-up histories, loose and packed",
  async () => {
    const seen: Record<string, number> = {};
    // Wrong times: a branch had what the commit went back to.
    for (const round of each(rounds, 346)) {
      const d = dice(round + 1);
      const path = room();
      const git = gitIn(path);
      git("init -q -b main");
      const commits = history(d, 20 + d.below(60));
      const tips = Array.from({ length: 4 }, () => d.below(commits.length));
      const [here = 0, there = 0, other = 0, more = 0] = tips;
      const refs = {
        "refs/heads/main": here,
        "refs/remotes/origin/main": there,
        "refs/remotes/origin/feature/one": other,
        "refs/remotes/second/two": more,
      };
      if (d.chance(0.8)) git("config fastimport.unpackLimit 1000");
      const ids = grow(git, path, commits, refs);
      git("symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/main");
      for (const name of ["origin", "second"])
        git(`config remote.${name}.url https://example.invalid/${name}.git`);
      if (d.chance(0.4)) git("repack -q -a -d --depth=50 --window=50");
      if (d.chance(0.5)) git("pack-refs --all");
      const facts = await reads(path, ids);
      expect(facts).toMatchObject({ main: "main", remote: "several" });
      expect(facts.why).toBeUndefined();
      const pushed = above(commits, [there, other, more]);
      commits.forEach((_one, i) => {
        const said = facts.commits[i];
        // Packing again drops what no branch has. Then Git doesn't have it either.
        if (said?.why === "gone" && !yes(git, `cat-file -e ${ids[i]}`)) return;
        expect(said?.id, `round ${round}, commit ${i}, ${said?.why}`).toBe(ids[i]);
        expect(said?.pushed, `round ${round}, commit ${i}`).toBe(pushed.has(i));
        for (const side of ["here", "there"] as const) {
          const is = stands(commits, side === "here" ? here : there, i);
          seen[is] = (seen[is] ?? 0) + 1;
          expect(said?.[side], `round ${round}, commit ${i}, ${side}`).toBe(is);
        }
      });
      // A few of them the slow way, as the owner would ask Git.
      for (let n = 0; n < 3; n++) {
        const i = d.below(commits.length);
        const is = facts.commits[i];
        if (!is?.id) continue;
        expect(is.here === "in").toBe(yes(git, `merge-base --is-ancestor ${ids[i]} main`));
        expect(is.there === "in").toBe(yes(git, `merge-base --is-ancestor ${ids[i]} origin/main`));
        expect(is.pushed).toBe(git(`branch -r --contains ${ids[i]}`) !== "");
      }
    }
    for (const kind of ["in", "same", "undone", "no", "part", "changed", "crossed", "empty"])
      expect(seen[kind], kind).toBeGreaterThan(0);
  },
  slow,
);

test(
  "leaves out the names that git check-ignore leaves out",
  () => {
    const path = room();
    const git = gitIn(path);
    git("init -q");
    const all: string[] = [];
    const words = ["a", "b", "c", "d", "ab", "a.x", ".x", "é", "[", "a b", "b-"];
    if (linux) words.push("A", "\\\\");
    for (const one of words)
      for (const two of words)
        for (const three of ["", "a", "ab", "c.x"])
          all.push([one, two, three].filter(Boolean).join("/"));
    const files = all.filter((one) => !all.some((other) => other.startsWith(`${one}/`)));
    for (const file of files) {
      mkdirSync(join(path, dirname(file)), { recursive: true });
      writeFileSync(join(path, file), "");
    }
    // Git calls it a failure when nothing is left out, so there is always one.
    mkdirSync(join(path, ".git", "info"), { recursive: true });
    writeFileSync(join(path, ".git", "info", "exclude"), "always-out");
    let out = 0;
    for (let round = 0; round < rounds * 10; round++) {
      const d = dice(round + 1);
      const anyCase = d.chance(0.3);
      const texts = { "": "", "a/": "" };
      for (const under of ["", "a/"] as const) {
        texts[under] = Array.from({ length: 1 + d.below(3) }, () => line(d)).join("\n");
        writeFileSync(join(path, `${under}.gitignore`), texts[under]);
      }
      const said = git(
        `-c core.ignorecase=${anyCase} check-ignore --no-index --stdin -z -v -n`,
        `${files.join("\0")}\0always-out\0`,
      ).split("\0");
      const budget = new Budget(60_000);
      files.forEach((file, i) => {
        const parts = file.split("/");
        let mine: boolean | undefined;
        for (let n = 1; n <= parts.length && !mine; n++) {
          const lines = [ignoreLines(Buffer.from(texts[""]), "")];
          if (n > 1 && parts[0] === "a") lines.push(ignoreLines(Buffer.from(texts["a/"]), "a/"));
          mine = ignoredBy(lines, parts.slice(0, n).join("/"), n < parts.length, anyCase, budget);
        }
        const rule = said[i * 4 + 2] ?? "";
        const gits = rule !== "" && !rule.startsWith("!");
        if (gits) out++;
        expect(mine === true, JSON.stringify({ round, file, texts, anyCase, rule })).toBe(gits);
      });
    }
    expect(out).toBeGreaterThan(100);
  },
  slow,
);

/** A line for .gitignore, put together from what has a meaning in one. */
function line(d: Dice) {
  const part = () =>
    d.one([
      "*",
      "**",
      "?",
      "a",
      "b",
      "c",
      "d",
      "A",
      "[ab]",
      "[!a]",
      "[a-c]",
      "[[:alpha:]]",
      ".x",
      "\\",
      "é",
      "[",
    ]);
  let text = d.chance(0.2) ? "!" : "";
  if (d.chance(0.2)) text += "/";
  for (let n = 1 + d.below(3); n > 0; n--) {
    text += part() + (d.chance(0.3) ? part() : "");
    if (n > 1) text += "/";
  }
  return (
    text +
    (d.chance(0.25) ? "/" : "") +
    (d.chance(0.1) ? "  " : "") +
    (linux && d.chance(0.1) ? "\r" : "")
  );
}
const names = ["a", "b", "c", "a.x", "b.x", "é", "[", "a b", ...(linux ? ["Ab"] : [])];

test(
  "agrees with git status about files that changed, are new or are ignored",
  async () => {
    const seen: Record<string, number> = {};
    // A folder with new files took the place of a file.
    for (const round of each(rounds * 3, 880)) {
      const d = dice(round + 1);
      const path = room();
      const git = gitIn(path);
      git("init -q -b main");
      if (d.chance(0.5)) git(`config index.version ${d.one(["2", "3", "4"])}`);
      const place = () => {
        const parts = Array.from({ length: d.below(4) }, () => d.one(["a", "b", "c", "d", "é"]));
        return [...parts, d.one(names)].join("/");
      };
      const log: string[] = [];
      const write = (name: string, text: string) => {
        try {
          mkdirSync(join(path, dirname(name)), { recursive: true });
          rmSync(join(path, name), { recursive: true, force: true });
          writeFileSync(join(path, name), text);
          log.push(`write ${name}${name.endsWith(".gitignore") ? ` ${JSON.stringify(text)}` : ""}`);
        } catch {
          // A file stands where a folder would go.
        }
      };
      const rules = () =>
        write(
          `${d.chance(0.5) ? "" : `${d.one(["a", "b", "c", "a/b"])}/`}.gitignore`,
          Array.from({ length: 1 + d.below(3) }, () => line(d)).join("\n"),
        );
      for (let n = 0; n < 8; n++) write(place(), d.one(["1", "2", "33"]));
      write("kept", "kept");
      if (d.chance(0.5)) rules();
      git(`add ${d.chance(0.5) ? "-f" : "--ignore-errors"} -A`.replace("--ignore-errors ", ""));
      git("commit -q -m one --allow-empty");
      const tracked = () => git("ls-files -z").split("\0").filter(Boolean);
      for (let n = d.below(6); n > 0; n--) {
        const any = d.one(tracked());
        const act = d.below(12);
        try {
          if (act < 3) write(place(), d.one(["1", "2", "33"]));
          else if (act === 3) rules();
          else if (act === 4) rmSync(join(path, any));
          else if (act === 5) write(any, d.one(["1", "2", "33"]));
          else if (act === 6) chmodSync(join(path, any), 0o755);
          else if (act === 7) utimesSync(join(path, any), 1, 1);
          else if (act === 8) git("add -A");
          else if (act === 9) {
            rmSync(join(path, any));
            symlinkSync("kept", join(path, any));
          } else if (act === 10)
            git(`update-index --${d.one(["skip-worktree", "assume-unchanged"])} kept`);
          else if (act === 11 && statSync(join(path, any)).isFile()) {
            write("new-one", "x");
            git("add -N -- new-one");
          }
          log.push(`act ${act} ${any}`);
        } catch (error) {
          log.push(`failed ${act} ${error instanceof Error ? error.message.split("\n")[0] : ""}`);
        }
      }
      const head = git("rev-parse HEAD");
      const facts = await reads(path, [head]);
      // Asked with a copy of its index, so the one Hub read stays as it was.
      const lines = git(
        "--no-optional-locks status --porcelain -z --untracked-files=all --no-renames",
      )
        .split("\0")
        .filter(Boolean);
      const fresh = lines.some((one) => one.startsWith("??"));
      const changed = lines.some((one) => !one.startsWith("??"));
      const is = changed ? (fresh ? "both" : "changed") : fresh ? "new" : "clean";
      seen[is] = (seen[is] ?? 0) + 1;
      expect(
        facts.commits[0]?.files,
        `round ${round}\n${log.join("\n")}\n${lines.join("\n")}`,
      ).toBe(is);
    }
    for (const kind of ["both", "changed", "new", "clean"])
      expect(seen[kind], kind).toBeGreaterThan(0);
  },
  slow,
);
