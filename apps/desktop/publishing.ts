import { lstatSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import type { Project } from "../../packages/contracts";
import {
  type PublishedPlace,
  type PublishingState,
  type PublishStop,
  publishCall,
  publishedPlaces,
  publishingRequest,
  publishingState,
  type SiteProject,
  siteKeyFile,
} from "../../packages/contracts/publishing";
import type { ReviewSetting } from "../../packages/contracts/work";
import type { Prompt } from "../../packages/core/githubKey";
import {
  choosePrompt,
  goodName,
  mayPublish,
  notYours,
  publishedSays,
  removeKeyPrompt,
  saveKeyPrompt,
  siteKeyIn,
} from "../../packages/core/publishing";
import {
  PublishError,
  readPlace,
  type SiteOptions,
  site,
} from "../../packages/platform/publishing";
import type { Handler } from "./agents";
import { type KeyVault, writePrivate } from "./githubKeys";

/**
 * Puts projects on the owner's own site (PH-113, ADR 0094). What is published is what the owner
 * picked in the system's own window, at the address they said yes to, with a key that they saved.
 * The key is sealed as the GitHub keys are and never leaves this process but to that site. Nothing
 * is sent by itself: only the owner's button, or the coordinator they let check finished work.
 */

export const keyFileName = "publishing-key.sealed.json";
export const placesFileName = "publishing.json";
const fileMost = 1024 * 1024;

export type PublishingOptions = {
  profile: string;
  /** Undefined where this computer can't seal, and then no key is saved. */
  vault(): KeyVault | undefined;
  clipboard: { read(): Promise<string>; clear(): Promise<void> };
  project(id: string): Project | undefined;
  review(): ReviewSetting | undefined;
  request: typeof fetch;
  /** Smoke runs find no key and nothing chosen, and save nothing. */
  readOnly?: boolean;
  now?: () => number;
  /** How long an agent's call waits for an upload before it hears that it still goes on. */
  agentWaitMs?: number;
  site?: Pick<SiteOptions, "waitMs" | "withinMs">;
};
export type PublishingAsks = {
  /** Throws once the window has closed. */
  authorize(): void;
  confirm(prompt: Prompt): Promise<boolean>;
  /** The system's own window to pick a folder or an HTML file. */
  choose(kind: PublishedPlace["kind"]): Promise<string | undefined>;
};
type Seen = Pick<PublishingState, "online" | "changed" | "stopped" | "about">;

export function publishingDesk(o: PublishingOptions) {
  const now = o.now ?? Date.now;
  const keyPath = join(o.profile, keyFileName);
  /** A removed key whose file is in use. It isn't used again, and each use tries to delete it. */
  let removed = false;
  /** What the site said last of each project, and what came of the last try. For this run alone. */
  const seen = new Map<string, Seen>();
  let running:
    | { projectId: string; sent: number; total: number; end: AbortController; done: Promise<void> }
    | undefined;

  function read<T extends z.ZodType>(name: string, shape: T): z.output<T> | undefined {
    if (o.readOnly) return undefined;
    try {
      const path = join(o.profile, name);
      const info = lstatSync(path);
      if (!info.isFile() || info.size > fileMost) return undefined;
      return shape.parse(JSON.parse(readFileSync(path, "utf8")));
    } catch {
      return undefined;
    }
  }
  function erase() {
    removed = true;
    try {
      for (const path of [`${keyPath}.tmp`, keyPath]) rmSync(path, { force: true });
      removed = false;
    } catch {
      // In use. The next use tries again.
    }
  }
  function held() {
    if (removed) erase();
    return removed ? undefined : read(keyFileName, siteKeyFile);
  }
  const places = () => read(placesFileName, publishedPlaces)?.projects ?? {};
  function keepPlace(projectId: string, place: PublishedPlace | undefined) {
    const { [projectId]: _had, ...rest } = places();
    const projects = place ? { ...rest, [projectId]: place } : rest;
    writePrivate(
      join(o.profile, placesFileName),
      JSON.stringify(publishedPlaces.parse({ version: 1, projects })),
    );
  }
  /** What the owner picked for a project, for the site of the key there is now. */
  function placeOf(projectId: string | undefined, domain = held()?.domain) {
    const place = projectId === undefined ? undefined : places()[projectId];
    return place && place.domain === domain ? place : undefined;
  }
  function state(projectId: string | undefined, extra: Seen = {}): PublishingState {
    const domain = held()?.domain ?? null;
    const place = placeOf(projectId, domain ?? undefined);
    const sending = projectId !== undefined && running?.projectId === projectId && running;
    return publishingState.parse({
      secure: !o.readOnly && !!o.vault(),
      domain,
      ...(place ? { place } : {}),
      ...(place && projectId !== undefined ? seen.get(projectId) : {}),
      ...(sending ? { sending: { sent: sending.sent, total: sending.total } } : {}),
      ...extra,
    });
  }

  async function connect(signal?: AbortSignal) {
    const file = held();
    if (!file) throw new PublishError("nokey");
    const { domain } = file;
    const text = await o
      .vault()
      ?.decrypt(Buffer.from(file.sealed, "base64"))
      .catch(() => undefined);
    const key = siteKeyIn(text ?? "");
    if (key?.domain !== domain) throw new PublishError("nokey");
    const { request } = o;
    return site({ ...o.site, ...key, request, ...(signal ? { signal } : {}) });
  }
  const why = (error: unknown): Seen =>
    error instanceof PublishError
      ? { stopped: error.reason, ...(error.about ? { about: error.about } : {}) }
      : { stopped: "unsaved" };

  /** Asks the site how a project stands, and compares it with the files here. */
  async function look(projectId: string) {
    const place = placeOf(projectId);
    if (!place) return;
    let online: SiteProject | null | undefined;
    try {
      const all = await (await connect()).list();
      online = all.find(({ name }) => name === place.name) ?? null;
      const { digest } = await readPlace(place);
      const changed = online?.digest ? online.digest !== digest : undefined;
      seen.set(projectId, { online, ...(changed === undefined ? {} : { changed }) });
    } catch (error) {
      seen.set(projectId, { ...(online === undefined ? {} : { online }), ...why(error) });
    }
  }

  async function saveKey(asks: PublishingAsks): Promise<PublishStop | undefined> {
    const vault = o.readOnly ? undefined : o.vault();
    if (!vault) return "unsealed";
    // The prompt names the site, so the key is looked at first. Nothing of it is kept before the yes.
    const text = (await o.clipboard.read()).trim();
    const key = siteKeyIn(text);
    if (!key) return "noclip";
    if (!(await asks.confirm(saveKeyPrompt(key.domain)))) return "cancelled";
    asks.authorize();
    try {
      const bytes = await vault.encrypt(text);
      if (bytes.includes(key.secret) || (await vault.decrypt(bytes)) !== text) return "unsaved";
      const { domain } = key;
      const file = { version: 1, domain, sealed: bytes.toString("base64"), savedAt: now() };
      asks.authorize();
      writePrivate(keyPath, JSON.stringify(siteKeyFile.parse(file)));
    } catch {
      return "unsaved";
    }
    removed = false;
    seen.clear();
    try {
      // Something else copied meanwhile isn't Hub's to clear.
      if ((await o.clipboard.read()).trim() === text) await o.clipboard.clear();
    } catch {
      return "uncleared";
    }
    return undefined;
  }
  async function removeKey(asks: PublishingAsks): Promise<PublishStop | undefined> {
    const domain = held()?.domain;
    // One that can't be read is deleted all the same.
    if (domain && !(await asks.confirm(removeKeyPrompt(domain)))) return "cancelled";
    asks.authorize();
    if (o.readOnly) return undefined;
    running?.end.abort();
    erase();
    seen.clear();
    return undefined;
  }

  async function choose(
    projectId: string,
    kind: PublishedPlace["kind"],
    name: string,
    asks: PublishingAsks,
  ) {
    const project = o.project(projectId);
    if (!project) throw new PublishError("gone");
    const domain = held()?.domain;
    if (!domain) throw new PublishError("nokey");
    if (!goodName(name)) throw new PublishError("name");
    const same = (place: PublishedPlace) => place.domain === domain && place.name === name;
    if (Object.entries(places()).some(([id, place]) => id !== projectId && same(place)))
      throw new PublishError("taken");
    const path = await asks.choose(kind);
    asks.authorize();
    if (!path) throw new PublishError("cancelled");
    const place = { domain, name, kind, path };
    const { digest } = await readPlace(place);
    const online = (await (await connect()).list()).find((one) => one.name === name) ?? null;
    asks.authorize();
    const before = placeOf(projectId);
    if (!(await asks.confirm(choosePrompt(project.title, place, online, before))))
      throw new PublishError("cancelled");
    asks.authorize();
    keepPlace(projectId, place);
    const changed = online?.digest ? online.digest !== digest : undefined;
    seen.set(projectId, { online, ...(changed === undefined ? {} : { changed }) });
  }

  /** Starts an upload, and says why not when it can't. One at a time on this computer. */
  function start(projectId: string, by: string): PublishStop | undefined {
    const project = o.project(projectId);
    if (!project) return "gone";
    if (running) return "busy";
    if (!held()) return "nokey";
    const place = placeOf(projectId);
    if (!place) return "unset";
    const { online } = seen.get(projectId) ?? {};
    seen.set(projectId, online === undefined ? {} : { online });
    const end = new AbortController();
    const run = async () => {
      try {
        const files = await readPlace(place, end.signal);
        const to = await connect(end.signal);
        const about = { title: project.title, by };
        const said = await to.publish(place.name, files, about, (sent, total) =>
          Object.assign(mine, { sent, total }),
        );
        seen.set(projectId, { online: said, changed: false });
      } catch (error) {
        seen.set(projectId, { ...(online === undefined ? {} : { online }), ...why(error) });
      } finally {
        running = undefined;
      }
    };
    const mine = { projectId, sent: 0, total: 0, end, done: Promise.resolve() };
    running = mine;
    mine.done = run();
    return undefined;
  }

  return {
    async request(input: unknown, asks: PublishingAsks): Promise<PublishingState> {
      const parsed = publishingRequest.safeParse(input);
      if (!parsed.success) throw Error("Invalid request");
      const { data } = parsed;
      const { projectId } = data;
      if (projectId !== undefined && !o.project(projectId)) throw Error("Unknown project");
      let stopped: PublishStop | undefined;
      let about: string | undefined;
      try {
        if (data.type === "look") await look(data.projectId);
        else if (data.type === "saveKey") stopped = await saveKey(asks);
        else if (data.type === "removeKey") stopped = await removeKey(asks);
        else if (data.type === "choose")
          await choose(data.projectId, data.kind, data.name.trim(), asks);
        else if (data.type === "forget") {
          if (running?.projectId === data.projectId) stopped = "busy";
          else if (!o.readOnly) keepPlace(data.projectId, undefined);
        } else if (data.type === "publish") stopped = start(data.projectId, "Owner");
        else if (data.type === "stop" && running?.projectId === data.projectId) {
          const { end, done } = running;
          end.abort();
          await done;
        }
      } catch (error) {
        // The window has closed, and its caller says so.
        asks.authorize();
        ({ stopped, about } = why(error));
      }
      return state(projectId, {
        ...(stopped ? { stopped } : {}),
        ...(about ? { about } : {}),
      });
    },
    /**
     * The same for an agent with full access: only for the coordinator that the owner chose for this
     * project, and only what the owner has picked. Undefined for any other agent.
     */
    async agent(projectId: string, name: string, check: boolean) {
      const allowed = () => {
        const project = o.project(projectId);
        return !!project && mayPublish(project, o.review(), name);
      };
      if (!allowed()) return undefined;
      if (check) {
        if (running?.projectId !== projectId) await look(projectId);
        return state(projectId, placeOf(projectId) ? {} : { stopped: "unset" });
      }
      // The site shows who published, and nobody but the owner is called that.
      const stopped = start(projectId, name === "Owner" ? "Owner (agent)" : name);
      if (stopped) return state(projectId, { stopped });
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, o.agentWaitMs ?? 20_000);
      });
      await Promise.race([running?.done, late]);
      clearTimeout(timer);
      return state(projectId);
    },
    /** The app closes. What is online stays as it was. */
    close: () => running?.end.abort(),
  };
}
/** What agents call. The owner's window has a channel of its own. */
export function publishAsked(desk: Pick<ReturnType<typeof publishingDesk>, "agent">): Handler {
  return async (caller, ...args) => {
    caller.authorize();
    const { projectId, check = false } = publishCall.parse(args[0]);
    if (!caller.client || args.length !== 1) throw Error("Invalid request");
    const state = await desk.agent(projectId, caller.name ?? "", check);
    caller.authorize();
    if (!state) return { ok: false, reason: "forbidden", why: notYours };
    const { stopped, ...said } = publishedSays(state);
    return stopped ? { ok: false, reason: "unavailable", why: said.says } : said;
  };
}
export type PublishingDesk = ReturnType<typeof publishingDesk>;
