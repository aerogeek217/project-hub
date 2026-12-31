import type { LocationResult, Project } from "../../packages/contracts";
import { type Remote, repoName } from "../../packages/contracts/discovery";
import {
  type AgentLocationAction,
  agentLocationAction,
  type Location,
  type LocationAction,
  LocationError,
} from "../../packages/contracts/locations";
import type { GithubStop } from "../../packages/contracts/pulls";
import { Conflict, storageWhy } from "../../packages/core";
import {
  againPrompt,
  folderSaid,
  folderWords,
  heldBy,
  linkWords,
  otherLinked,
  repositorySaid,
  severalFound,
} from "../../packages/core/agentLinks";
import { linkStopped } from "../../packages/core/githubKey";
import { duplicate, samePlace, tookOut } from "../../packages/core/locations";
import { linkedRepo } from "../../packages/core/pulls";
import { atOnce, type Through } from "../../packages/core/syncing";
import { untouched } from "../../packages/core/untouched";
import { github } from "../../packages/platform/github";
import {
  checkLocation,
  inspectLocation,
  isWorktree,
  ownPlace,
  plainPath,
} from "../../packages/platform/locations";
import type { Caller } from "./agents";
import { inspectTask } from "./discovery";

type Holder = { id: string; title: string; removed?: string };
type Store = {
  get(id: string): Project | undefined;
  holders(folder: Location): Holder[];
  setLocation(
    action: LocationAction,
    candidate: Location | null,
    request: undefined,
    check: () => void,
    agent: string,
  ): Project;
  recordRemote(id: string, revision: number, value: Remote, agent: string): Project;
};
export type AgentLinksOptions = {
  store: Store;
  /** The owner's home folder, and Hub's own folders. */
  places(): Promise<{ home: string; hub: readonly string[] }>;
  /** Links a private repository with the owner's saved key, or says why not. */
  withKey(
    cmd: { projectId: string; revision: number; repo: string },
    by: { agent: string; holds: () => boolean },
  ): Promise<GithubStop | undefined>;
  /** A repository was linked without a key. */
  linked?(p: Project): void;
  request: typeof fetch;
  through?: Through;
  repository?(at: Location): Promise<string | undefined>;
  now?: () => number;
};
/** Asks the owner in their Inbox. */
type Confirm = (title: string, detail: string, yes: string) => Promise<boolean>;
type Attach = Extract<AgentLocationAction, { action: "attach" }>;
type Github = Extract<AgentLocationAction, { action: "github" }>;
type Refused = Extract<LocationResult, { ok: false }>;
export type AgentLinked = Refused | { ok: true; project: Project; says: string };

/**
 * So many repositories agents can have GitHub asked for in an hour without a key. GitHub answers 60
 * from one internet address, and the owner needs some of them.
 */
export const askedMost = 30;
const hour = 60 * 60_000;

/** Reads it in the worker that reads a repository's state, so that a slow disk doesn't hold up Hub. */
export async function repositoryAt(location: Location, script?: string) {
  const read = await inspectTask({ kind: "repository", location }, script);
  if (!read || typeof read !== "object") throw Error("Can't be read");
  return repoName.optional().parse("repo" in read ? read.repo : undefined);
}
const no = (reason: Refused["reason"], why: string): Refused => ({ ok: false, reason, why });
const cancelled: Refused = { ok: false, reason: "cancelled" };
/** What a stop at GitHub is called in the reply. For any other the owner has to look at their key. */
const reasons: Partial<Record<GithubStop, Refused["reason"]>> = {
  ...{ missing: "missing", limited: "limit" },
  ...{ offline: "offline", slow: "offline" },
};

/**
 * What an agent links by itself, for the project it works on (PH-186, ADR 0207): the main folder of
 * a Git repository, by its path, and the repository on GitHub that this folder belongs to. It only
 * adds. What is linked already it can't change or remove here, and what the owner unlinked before
 * waits for their yes. The history names the agent.
 */
export function agentLinks(o: AgentLinksOptions) {
  const {
    store,
    request,
    through = atOnce,
    repository = (at) => repositoryAt(at),
    now = Date.now,
  } = o;
  let asked: number[] = [];

  /** The project as it is now, if nobody linked or unlinked anything since the agent read it. */
  function newest(cmd: AgentLocationAction, what: "location" | "github") {
    const same = untouched(store.get(cmd.projectId), cmd.expectedRevision, what);
    if (!same) throw new Conflict();
    return same;
  }
  /** The repositories on GitHub of the project's folders, each once. */
  async function found(p: Project) {
    const names = new Map<string, string>();
    let unread = false;
    for (const at of p.locations.filter(({ kind }) => kind === "git")) {
      try {
        const repo = await repository(at);
        if (repo) names.set(repo.toLowerCase(), repo);
      } catch {
        unread = true;
      }
    }
    return { names: [...names.values()], unread };
  }
  const unlinked = (p: Project) => p.history.some((e) => e.github === null);
  /** What to tell an agent whose folder is linked now. */
  async function told(now: "linked" | "already", project: Project) {
    const github = linkedRepo(project) ? "linked" : unlinked(project) ? "unlinked" : "never";
    return { ok: true as const, project, says: folderSaid(now, await found(project), github) };
  }

  async function folder(caller: Caller, agent: string, cmd: Attach, confirm: Confirm) {
    if (cmd.kind !== "git") return no("invalid", linkWords.kind);
    const before = newest(cmd, "location");
    const path = plainPath(cmd.path ?? "");
    let at: Location;
    try {
      at = await inspectLocation(path, "git");
    } catch (error) {
      if (!(error instanceof LocationError) || error.code === "available") throw error;
      if (error.code === "invalid-git" && (await isWorktree(path)))
        return no("invalid-git", linkWords.worktree);
      return no(error.code, folderWords[error.code]);
    }
    const places = await o.places();
    const place = await ownPlace(at, places).catch(() => "unsure" as const);
    if (place === "unsure") return no("inaccessible", linkWords.unsure);
    if (place) return no("unsafe", linkWords[place]);
    const has = before.locations.filter((r) => duplicate(r, at));
    if (has.some((r) => r.kind === "git" && samePlace(r, at))) return told("already", before);
    if (has.some((r) => !samePlace(r, at))) return no("changed", linkWords.moved);
    const others = () => store.holders(at).filter(({ id }) => id !== before.id);
    const held = () => others().filter(({ removed }) => !removed);
    if (held().length) return no("duplicate", heldBy(held().map(({ title }) => title)));
    // A plain folder that the project has now is theirs already, whatever was before.
    const removed = has.length ? [] : others().map(({ title }) => title);
    if (removed.length || (!has.length && tookOut(before, at))) {
      const [title, detail] = removed.length
        ? againPrompt.removed(before.title, at.path, removed)
        : againPrompt.folder(before.title, at.path);
      if (!(await confirm(title, detail, "Link"))) return cancelled;
    }
    const state = await checkLocation(at);
    if (state !== "available") return no(state, folderWords[state]);
    const project = await through(() => {
      caller.authorize();
      const { id: projectId, revision: expectedRevision } = newest(cmd, "location");
      // Another project may have got it while Hub looked or the owner was asked.
      const free = () => {
        if (held().length) throw new LocationError("duplicate");
      };
      const action = { action: "attach", kind: "git", projectId, expectedRevision } as const;
      return store.setLocation(action, at, undefined, free, agent);
    });
    return told("linked", project);
  }

  async function repositoryOfFolder(
    caller: Caller,
    agent: string,
    cmd: Github,
    confirm: Confirm,
  ): Promise<AgentLinked> {
    const before = newest(cmd, "github");
    if (!before.locations.some(({ kind }) => kind === "git"))
      return no("missing", linkWords.noFolder);
    const { names, unread } = await found(before);
    const linked = linkedRepo(before);
    if (linked && names.some((name) => name.toLowerCase() === linked.toLowerCase()))
      return { ok: true, project: before, says: repositorySaid("already", linked) };
    if (linked) return no("duplicate", otherLinked(linked));
    // One that can't be read could be another repository, and then the owner has to choose.
    if (unread) return no("inaccessible", linkWords.unread);
    const [repo, ...more] = names;
    if (!repo) return no("missing", linkWords.noGithub);
    if (more.length) return no("invalid", severalFound(names));
    /** The project, if its folders are still those that the name came from. */
    const still = () => {
      if (!untouched(store.get(before.id), before.revision, "location")) throw new Conflict();
      return newest(cmd, "github");
    };
    if (unlinked(before)) {
      const [title, detail] = againPrompt.repository(before.title, repo);
      if (!(await confirm(title, detail, "Link"))) return cancelled;
      still();
    }
    asked = asked.filter((at) => at <= now() && now() - at < hour);
    if (asked.length >= askedMost) return no("limit", linkWords.often);
    asked.push(now());
    const open = await github(repo, request);
    if (typeof open === "string") {
      // GitHub says the same of a private one and of one that isn't there. The key can tell.
      const { projectId, expectedRevision: revision } = cmd;
      const holds = () => {
        try {
          return !!still() && (caller.live?.() ?? true);
        } catch {
          return false;
        }
      };
      const stopped =
        open === "denied" ? await o.withKey({ projectId, revision, repo }, { agent, holds }) : open;
      if (stopped === "changed") throw new Conflict();
      if (stopped) return no(reasons[stopped] ?? "inaccessible", linkStopped(stopped, repo));
      const project = store.get(projectId);
      if (!project) throw new Conflict();
      return { ok: true, project, says: repositorySaid("linked", repo) };
    }
    const project = await through(() => {
      caller.authorize();
      const { id, revision } = still();
      return store.recordRemote(id, revision, open, agent);
    });
    o.linked?.(project);
    return { ok: true, project, says: repositorySaid("linked", repo) };
  }

  return {
    /** Whether a call is one of these. Any other goes the owner's way, with a window and their yes. */
    takes(input: unknown) {
      const { data } = agentLocationAction.safeParse(input);
      return data?.action === "github" || (data?.action === "attach" && data.path !== undefined);
    },
    async run(caller: Caller, input: unknown, confirm: Confirm): Promise<AgentLinked> {
      const agent = caller.client ? (caller.name ?? "Agent") : undefined;
      const { data } = agentLocationAction.safeParse(input);
      // The window has no way to send a path, and only an agent's call comes here.
      if (!agent || !data) return { ok: false, reason: "invalid" };
      try {
        if (data.action === "github") return await repositoryOfFolder(caller, agent, data, confirm);
        if (data.action === "attach") return await folder(caller, agent, data, confirm);
        return { ok: false, reason: "invalid" };
      } catch (error) {
        if (error instanceof Conflict) return no("conflict", linkWords.changed);
        if (error instanceof LocationError && error.code !== "available")
          return no(error.code, folderWords[error.code]);
        return { ok: false, reason: "storage", ...storageWhy(error, true) };
      }
    },
  };
}
