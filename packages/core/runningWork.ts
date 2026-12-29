import type { Project } from "../contracts";
import type { AccessState } from "../contracts/clients";
import type { ReviewSetting } from "../contracts/work";
import { shellWord } from "./approvals";
import { isWindows, serverName } from "./connect";
import { levelsIn } from "./levels";

/**
 * What the page "Running work with agents" shows and copies (B121, ADR 0065). Hub runs none of
 * it: the owner copies a text or a command, and starts it themselves. Pure.
 */

/*
 * Hub's default text for each of the three, until the owner has a document for it
 * (`roleMessages.ts`, B156). A separate reviewer tries to break finished work first. Then the
 * coordinator merges what passed, runs the tests and closes it.
 */
/** What the owner tells an agent in a chat that is to coordinate. */
export const coordinatorPrompt = `You coordinate my work in Project Hub. Read its guide first, with standard, and then its page for coordinators, with standard and the topic coordinating.

Then keep my backlog in order:
- Look at what comes next with next, and at what waits for you with queue and feed.
- Keep the first five items ready to start: small enough for one session, with a clear result and the right prerequisites.
- Make each change with groom, one at a time, and say why in a sentence.
- Decide on what waits for you in triage.

Have a separate reviewer look at finished work before you do. Name it on the issue with groom before anyone takes it. Once the reviewer has passed the work on to you, merge it, run the tests and close it with a note. If something fails, return it with what to correct. Leave to me what the guide says I review myself.

Leave my goals as they are. When a choice is mine, ask me with decide. Don't do the work itself.

When nothing is left to do, don't look on a timer. Read standard with the topic waiting: it gives you a command that wakes you when there is something new.`;
/** One that is to take the next item, for an owner who starts each session by hand. */
export const workerPrompt = `Take the next piece of work from Project Hub. Read its guide first, with standard.

Look at queue first: work sent back to you comes before new work. Otherwise claim the first item in next that is ready. Do that one item only, in the project's own folder, and say with progress how far you are. Finish with review: say how to try it, and list your concerns honestly. A separate reviewer looks at it next, so don't merge it yourself. If you can't go on without me, ask with decide and stop.`;
/** And one that is to review what others finished, before the coordinator does. */
export const checkerPrompt = `Review what other agents finished in Project Hub. Read its guide first, with standard.

Look at queue: what waits for you is under review, and says on each row tells you what you may do. Take only work that you had no part in, and don't claim it.

For each piece, read what was asked with inspect, and what was done and the evidence for it with requests. Then look at the change itself, run the tests, and try to break it.
- If something is wrong, return it and say what to correct.
- If it's right, use answer with approved, and say in the note what you checked and how. That passes it on to the coordinator, or to me.

Don't change the work, and don't close it where there is a coordinator. Where there is none, close it only if says on its row tells you that you may. If it touches security or my data, or you have doubts, say so in the note.

When nothing is left to review, don't look on a timer. Read standard with the topic waiting: it gives you a command that wakes you when there is something new.`;

/** A row of what Hub can see now, beside a step of the page. */
export type Seen = { ok: boolean; says: string };
export type RunningNow = { coordinator: Seen; names: Seen; levels: Seen; runs: Seen };
export const nameList = (names: readonly string[], most = 4) =>
  names.length > most
    ? `${names.slice(0, most).join(", ")} and ${names.length - most} more`
    : names.length > 1
      ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
      : (names[0] ?? "");
export function runningNow(
  projects: readonly Project[],
  state: Pick<AccessState, "grants" | "runs">,
  standard: ReviewSetting | undefined,
  ago: (at: number) => string,
): RunningNow {
  const full = state.grants.filter((g) => !g.scope).map((g) => g.name);
  const names = state.grants.map((g) => g.name);
  const handed = projects.filter((p) => (levelsIn(p).own ?? standard)?.level === "delegated");
  const last = state.runs?.[0];
  const running = state.runs?.filter((r) => r.ended === undefined).length ?? 0;
  return {
    coordinator: full.length
      ? {
          ok: true,
          says: `${nameList(full)} ${full.length === 1 ? "has" : "have"} full access now.`,
        }
      : { ok: false, says: "No agent has full access now." },
    names:
      names.length > 1
        ? { ok: true, says: `You have ${names.length} names: ${nameList(names)}.` }
        : {
            ok: false,
            says: `You have ${names.length === 1 ? "only one name so far" : "no names yet"}.`,
          },
    levels: handed.length
      ? {
          ok: true,
          says: `An agent approves finished work in ${nameList(handed.map((p) => p.title))} now.`,
        }
      : { ok: false, says: "You haven't let an agent approve finished work in any project yet." },
    runs: last
      ? {
          ok: true,
          says: `${last.by} last reported ${ago(last.seen)}. ${running === 0 ? "No agent is" : running === 1 ? "1 agent is" : `${running} agents are`} running now.`,
        }
      : { ok: false, says: "No runner has reported yet." },
  };
}

type Installed = { runtime: string; script: string };
/** A program that comes with Hub, beside its client. */
export const beside = (script: string, program: "runner" | "turn") =>
  script.replace(/client\.cjs$/, `${program}.cjs`);
/**
 * The line that starts one of Hub's programs in a terminal with Hub's own runtime, so that
 * nothing else has to be installed: for PowerShell on Windows, and for any other shell elsewhere.
 * PowerShell waits for a program with windows, which Hub is, only when its output goes somewhere.
 */
export function programLine(
  { runtime, script }: Installed,
  program: "runner" | "turn",
  args: readonly string[],
) {
  const words = [runtime, beside(script, program), ...args];
  if (!isWindows(runtime))
    return `ELECTRON_RUN_AS_NODE=1 ${words.map((w) => (/^[\w./:=-]+$/.test(w) ? w : shellWord(w))).join(" ")}`;
  const quoted = words.map((w) => (/^[\w./:=-]+$/.test(w) ? w : `'${w.replaceAll("'", "''")}'`));
  return `$env:ELECTRON_RUN_AS_NODE=1; & ${quoted.join(" ")} | Out-Host`;
}
/** The example of a heavy job on the page. On Windows `pnpm` is a script, which needs a shell. */
export const turnLine = (hub: Installed) =>
  programLine(hub, "turn", [
    "--",
    ...(isWindows(hub.runtime) ? ["cmd", "/c"] : []),
    "pnpm",
    "test",
  ]);

/** The home folder a path is in, as far as the path tells. */
const homeIn = (path: string | undefined) =>
  path?.match(/^(?:\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)/)?.[0];
export type RolePick = { grantFile: string; service: "claude" | "codex" };
/** Where the runner keeps its settings, logs and worktrees, unless the owner picks another place. */
export function runnerFolder(grantFile: string | undefined) {
  const home = homeIn(grantFile);
  if (!home) return "/full/path/to/hub-runner";
  return home.includes("\\") ? `${home}\\hub-runner` : `${home}/hub-runner`;
}
/**
 * What a run needs at least, for a program that can ask nobody: Hub's tools, and for Claude Code
 * to edit files and commit. Pushing and the project's own commands are left for the owner to add.
 */
const allowed: Record<RolePick["service"], readonly string[]> = {
  claude: [
    "--permission-mode",
    "acceptEdits",
    "--allowedTools",
    `mcp__${serverName}`,
    "Bash(git add *)",
    "Bash(git commit *)",
  ],
  codex: ["--sandbox", "workspace-write"],
};
/**
 * A settings file for the runner, filled in with what Hub knows. It names files with a grant in
 * them, never a grant. What Hub doesn't know stands there as something to fill in.
 */
export function runnerSettings(
  hub: Installed,
  projects: readonly Pick<Project, "id" | "locations">[],
  roles: { worker: RolePick; reviewer?: RolePick; coordinator?: RolePick },
) {
  const folder = runnerFolder(roles.worker.grantFile);
  const missing = isWindows(hub.runtime)
    ? "C:\\full\\path\\to\\the\\project"
    : "/full/path/to/the/project";
  const services: Record<string, { args: readonly string[]; grantFile: string }> = {};
  // Each service needs a name to work under. A role that has its own uses that instead.
  for (const pick of [roles.worker, roles.reviewer, roles.coordinator])
    if (pick && !services[pick.service])
      services[pick.service] = { args: allowed[pick.service], grantFile: pick.grantFile };
  const role = (pick: RolePick | undefined) =>
    pick && { service: pick.service, grantFile: pick.grantFile };
  const settings = {
    hub,
    projects: projects.map((p) => ({
      id: p.id,
      folder: (p.locations ?? []).find((l) => l.kind === "git")?.path ?? missing,
      base: "main",
    })),
    services,
    roles: {
      worker: roles.worker.service,
      reviewer: role(roles.reviewer),
      coordinator: role(roles.coordinator),
    },
    atOnce: 2,
    state: folder,
    turn: beside(hub.script, "turn"),
  };
  return `${JSON.stringify(settings, null, 2)}\n`;
}
