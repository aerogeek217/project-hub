import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commitLimits, type FolderFacts } from "../../packages/contracts/commits";
import type { Location } from "../../packages/contracts/locations";
import { readCommits } from "../../packages/platform/commits";
import { inspectLocation } from "../../packages/platform/locations";

/* Made-up repositories, by the Git that is installed. Only tests run it: the app never does. */

const folders: string[] = [];
export function room() {
  const path = realpathSync.native(mkdtempSync(join(tmpdir(), "hub-commits-")));
  folders.push(path);
  return path;
}
export function clearRooms() {
  const all = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };
  for (const path of folders.splice(0)) rmSync(path, all);
}

const env = {
  ...Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^(GIT_|GH_|SSH_)/i.test(key)),
  ),
  GIT_CONFIG_GLOBAL: join(tmpdir(), "hub-no-such-config"),
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.invalid",
  GIT_TERMINAL_PROMPT: "0",
};
/** After a commit Git tidies up in the background, and could write in a folder that is being removed. */
const settings = ["-c", "maintenance.auto=false", "-c", "core.autocrlf=false"];
/** Runs the installed Git in a folder and gives what it says. */
export function gitIn(cwd: string) {
  return (args: string, input?: string | Buffer, more: Record<string, string> = {}) =>
    execFileSync("git", [...settings, ...args.split(" ").filter(Boolean)], {
      cwd,
      input,
      env: { ...env, ...more },
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
    })
      .toString()
      .trimEnd();
}
export type Git = ReturnType<typeof gitIn>;
/** Whether a question to Git is answered with yes. */
export function yes(git: Git, args: string) {
  try {
    git(args);
    return true;
  } catch {
    return false;
  }
}

/** Numbers that are the same each time, so a failure can be found again. */
export function dice(seed: number) {
  let state = (seed * 2654435761) >>> 0 || 1;
  const roll = () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 2 ** 32;
  };
  const below = (n: number) => Math.floor(roll() * n);
  return {
    below,
    chance: (share: number) => roll() < share,
    one: <T>(of: readonly T[]) => of[below(of.length)] as T,
  };
}
export type Dice = ReturnType<typeof dice>;

export type Made = { parents: number[]; time: number; files: Record<string, string> };
/** Makes many commits and branches at once. Gives the ID of each commit. */
export function grow(git: Git, path: string, commits: Made[], refs: Record<string, number>) {
  const lines: string[] = [];
  const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}`;
  commits.forEach(({ parents, time, files }, i) => {
    // One without a parent starts a history of its own.
    if (!parents.length) lines.push("reset refs/heads/made-up", "");
    lines.push(
      "commit refs/heads/made-up",
      `mark :${i + 1}`,
      `committer Test <test@example.invalid> ${time} +0000`,
      data(`Commit ${i}`),
      ...(parents.length
        ? parents.map((parent, n) => `${n ? "merge" : "from"} :${parent + 1}`)
        : []),
      "deleteall",
      ...Object.entries(files).map(([name, text]) => `M 100644 inline ${name}\n${data(text)}`),
    );
  });
  for (const [name, at] of Object.entries(refs)) lines.push(`reset ${name}`, `from :${at + 1}`, "");
  const marks = join(path, "marks");
  git(`fast-import --quiet --force --export-marks=${marks}`, `${lines.join("\n")}\n`);
  git("update-ref -d refs/heads/made-up");
  const ids: string[] = [];
  for (const line of readFileSync(marks, "utf8").trim().split("\n")) {
    const [mark = "", id = ""] = line.split(" ");
    ids[Number(mark.slice(1)) - 1] = id;
  }
  rmSync(marks);
  return ids;
}

/** What Hub reads in one folder. */
export async function reads(
  path: string,
  names: readonly string[],
  o: { linked?: Location[]; milliseconds?: number; now?: number } = {},
): Promise<FolderFacts> {
  const folder = await inspectLocation(path, "git");
  const all: FolderFacts[] = [];
  for (let i = 0; i < Math.max(1, names.length); i += commitLimits.issues) {
    const input = {
      folders: [folder],
      linked: o.linked ?? [folder],
      names: names.slice(i, i + commitLimits.issues),
      milliseconds: o.milliseconds ?? 60_000,
    };
    all.push(...(await readCommits(input, o.now)));
  }
  const [first] = all;
  if (!first) throw Error("Nothing was read");
  return { ...first, commits: all.flatMap(({ commits }) => commits) };
}
