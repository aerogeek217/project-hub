import { createHash } from "node:crypto";
import { lstatSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import type { Project } from "../../packages/contracts";
import {
  type PublishCard,
  type PublishedPlace,
  type PublishingState,
  type PublishStop,
  type PublishSuggestion,
  placesFile,
  publishCall,
  publishedPlaces,
  publishingRequest,
  publishingState,
  type SiteProject,
  siteKeyFile,
} from "../../packages/contracts/publishing";
import { unseen } from "../../packages/contracts/requests";
import type { ReviewSetting } from "../../packages/contracts/work";
import type { Prompt } from "../../packages/core/githubKey";
import { foldPath, within } from "../../packages/core/paths";
import {
  addressOf,
  cardOf,
  choosePrompt,
  goodName,
  insideOf,
  mayPublish,
  notYours,
  publishedSays,
  removeKeyPrompt,
  saveKeyPrompt,
  siteKeyIn,
  stopLine,
  suggestedSays,
  suggestStops,
  unsetSays,
} from "../../packages/core/publishing";
import { barePicture } from "../../packages/platform/barePicture";
import { plainPath, validatePath } from "../../packages/platform/locations";
import {
  PublishError,
  type ReadFiles,
  type SiteOptions,
  site,
} from "../../packages/platform/publishing";
import type { Caller, Handler } from "./agents";
import { type KeyVault, writePrivate } from "./githubKeys";
import type { PlaceToRead } from "./readApart";

/**
 * Puts projects on the owner's own site (PH-113, ADR 0201). What is published is what the owner
 * picked in the system's own window, or said yes to where an agent suggested it (PH-189, ADR 0209), at
 * the address they said yes to, with a key that they saved.
 * The key is sealed as the GitHub keys are and never leaves this process but to that site. What they
 * picked is sealed too, or any program could point Hub at another folder. Nothing is sent by itself:
 * only the owner's button, or the coordinator they let approve all finished work.
 */

export const keyFileName = "publishing-key.sealed.json";
export const placesFileName = "publishing.sealed.json";
const fileMost = 1024 * 1024;
/** The longest a reading takes. A disk on the network that is away would never answer. */
const readMs = 10 * 60_000;
/** For so long Projects goes by what the site said before. */
const listMs = 60_000;

export type PublishingOptions = {
  profile: string;
  /** Undefined where this computer can't seal, and then no key is saved. */
  vault(): KeyVault | undefined;
  clipboard: { read(): Promise<string>; clear(): Promise<void> };
  project(id: string): Project | undefined;
  /** A project's cover as base64, or null where Hub can't read it. */
  cover(id: string, key: string): string | null;
  review(): ReviewSetting | undefined;
  request: typeof fetch;
  /** Reads what the owner picked, without holding up Hub's window. */
  read(place: PlaceToRead, signal?: AbortSignal): Promise<ReadFiles>;
  /** Smoke runs find no key and nothing chosen, and save nothing. */
  readOnly?: boolean;
  now?: () => number;
  /** How long an agent's call waits for an upload before it hears that it still goes on. */
  agentWaitMs?: number;
  /** How long a reading may take. */
  readMs?: number;
  site?: Pick<SiteOptions, "waitMs" | "withinMs">;
};
export type PublishingAsks = {
  /** Throws once the window has closed. */
  authorize(): void;
  confirm(prompt: Prompt): Promise<boolean>;
  /** The system's own window to pick a folder or an HTML file. */
  choose(kind: PublishedPlace["kind"]): Promise<string | undefined>;
};
type Seen = Pick<PublishingState, "online" | "changed" | "stopped" | "about" | "published">;
type Places = Record<string, PublishedPlace>;

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
/** Mac's sealing hides a text but doesn't notice a change in it, so its fingerprint goes with it. */
const marked = (text: string) => sha(text) + text;
const unmarked = (text: string) =>
  text.slice(0, 64) === sha(text.slice(64)) ? text.slice(64) : undefined;
const samePlace = (a: PublishedPlace | undefined, b: PublishedPlace) =>
  a?.domain === b.domain &&
  a.name === b.name &&
  a.kind === b.kind &&
  a.path === b.path &&
  a.installers === b.installers;
/** On Windows a path in other letters is the same folder. */
const sameFolder = (a: PublishedPlace, b: PublishedPlace) => {
  const folded = (one: PublishedPlace) => ({ ...one, path: foldPath(one.path, process.platform) });
  return samePlace(folded(a), folded(b));
};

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
  /** What the owner picked, as this run knows it. It is read once, so changing the file later does nothing. */
  let places: Places = {};
  let loading: Promise<void> | undefined;
  function load() {
    loading ??= (async () => {
      const file = read(placesFileName, placesFile);
      if (!file) return;
      try {
        const text = await o.vault()?.decrypt(Buffer.from(file.sealed, "base64"));
        const kept = JSON.parse(unmarked(text ?? "") ?? "null");
        places = publishedPlaces.parse(kept).projects;
      } catch {
        // Nobody can say what the owner picked, so they pick it again.
      }
    })();
    return loading;
  }
  async function keepPlace(projectId: string, place: PublishedPlace | undefined) {
    const { [projectId]: _had, ...rest } = places;
    // An address that was a project's that is out of Hub now belongs to this one.
    const others = Object.entries(rest).filter(
      ([, one]) => !place || one.domain !== place.domain || one.name !== place.name,
    );
    const projects = Object.fromEntries(place ? [...others, [projectId, place]] : others);
    const text = JSON.stringify(publishedPlaces.parse({ version: 1, projects }));
    const sealed = (await o.vault()?.encrypt(marked(text)))?.toString("base64");
    const file = JSON.stringify(placesFile.parse({ version: 1, sealed }));
    writePrivate(join(o.profile, placesFileName), file);
    places = projects;
  }
  /** What the owner picked for a project, for the site of the key there is now. */
  function placeOf(projectId: string | undefined, domain = held()?.domain) {
    const place = projectId === undefined ? undefined : places[projectId];
    return place && place.domain === domain ? place : undefined;
  }
  let lastCover: { key: string; made: ReturnType<typeof barePicture> } | undefined;
  /**
   * The cover as it goes out: without what a photo says about itself, such as where it was taken.
   * Null where the project has none, and undefined where Hub can't read it.
   */
  function pictureOf({ id, cover: key }: Project) {
    if (!key) return null;
    if (lastCover?.key === key) return lastCover.made;
    try {
      const made = barePicture(Buffer.from(o.cover(id, key) ?? "", "base64"));
      lastCover = { key, made };
      return made;
    } catch {
      return undefined;
    }
  }
  /** Whether the website has another text or picture than the project. A website from before has neither. */
  function newCard(projectId: string, online: SiteProject | null | undefined) {
    const project = o.project(projectId);
    if (!project || online?.about === undefined || online.picture === undefined) return undefined;
    const picture = pictureOf(project);
    return (
      online.about !== cardOf(project).about ||
      (picture === undefined
        ? online.picture === null
        : online.picture !== (picture?.digest ?? null))
    );
  }
  function state(projectId: string | undefined, extra: Seen = {}): PublishingState {
    const domain = held()?.domain ?? null;
    const place = placeOf(projectId, domain ?? undefined);
    const sending = projectId !== undefined && running?.projectId === projectId && running;
    const known = place && projectId !== undefined ? seen.get(projectId) : undefined;
    const fresh = known && projectId !== undefined ? newCard(projectId, known.online) : undefined;
    return publishingState.parse({
      secure: !o.readOnly && !!o.vault(),
      domain,
      ...(place ? { place } : {}),
      ...known,
      ...(fresh === undefined ? {} : { newCard: fresh }),
      ...(sending ? { sending: { sent: sending.sent, total: sending.total } } : {}),
      ...extra,
    });
  }

  /** With the key there is now. An upload takes only the one for the site that its files are for. */
  async function connect(upload?: Pick<SiteOptions, "signal" | "still"> & { to: string }) {
    const file = held();
    if (!file) throw new PublishError("nokey");
    const { domain } = file;
    const { to = domain, ...ends } = upload ?? {};
    if (domain !== to) throw new PublishError("stopped");
    const text = await o
      .vault()
      ?.decrypt(Buffer.from(file.sealed, "base64"))
      .catch(() => undefined);
    const key = siteKeyIn(text ?? "");
    if (key?.domain !== domain) throw new PublishError("nokey");
    const { request } = o;
    return site({ ...o.site, ...key, ...ends, request });
  }
  const why = (error: unknown): Seen =>
    error instanceof PublishError
      ? { stopped: error.reason, ...(error.about ? { about: error.about } : {}) }
      : { stopped: "unsaved" };

  /** The last reading of each project. It can take long, so the next one waits until it's over. */
  const reading = new Map<string, Promise<unknown>>();
  /** Ends with the signal, whether it reads by then or still waits, and also when it takes too long. */
  function reads(projectId: string, place: PlaceToRead, signal: AbortSignal): Promise<ReadFiles> {
    const before = reading.get(projectId);
    const end = new AbortController();
    const ended = new Promise<never>((_, reject) => {
      end.signal.addEventListener("abort", () => reject(end.signal.reason), { once: true });
    });
    const stop = () =>
      end.abort(
        signal.reason instanceof PublishError ? signal.reason : new PublishError("stopped"),
      );
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
    let timer: NodeJS.Timeout | undefined;
    const run = async () => {
      await before;
      end.signal.throwIfAborted();
      const late = () => end.abort(new PublishError("slow"));
      timer = setTimeout(late, o.readMs ?? readMs);
      return o.read(place, end.signal);
    };
    const mine = Promise.race([ended, run()]).finally(() => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
    });
    reading.set(projectId, Promise.allSettled([before, mine]));
    return mine;
  }
  /** Reads what the owner picked. Pages that became installers, or the other way around, are theirs to pick again. */
  async function picked(projectId: string, place: PublishedPlace, signal: AbortSignal) {
    const read = await reads(projectId, place, signal);
    if (read.installers !== !!place.installers) throw new PublishError("switched");
    return read;
  }

  /**
   * The suggestion for each project that is being read or waits for the owner. What the owner does in
   * the meantime comes first, so it ends the reading.
   */
  const waiting = new Map<string, AbortController>();
  /** What the owner picked last for each project, while it's read. */
  const choices = new Map<string, AbortController>();
  const looks = new Map<string, { done: Promise<void>; end: AbortController }>();
  /** All who ask how a project stands get one look. An upload that is under way says it already. */
  /** The names that are online, as the site said last. For this run alone. */
  let listed: { domain: string; at: number; names: ReadonlySet<string> } | undefined;
  let listing: Promise<unknown> | undefined;
  /** All projects of the site. */
  async function list() {
    const domain = held()?.domain;
    const all = await (await connect()).list();
    if (domain) listed = { domain, at: now(), names: new Set(all.map(({ name }) => name)) };
    return all;
  }
  /** The projects that are online, or undefined without a key or an answer (PH-192). */
  async function published() {
    const domain = held()?.domain;
    if (!domain) return undefined;
    if (listed?.domain !== domain || now() - listed.at >= listMs) {
      listing ??= list()
        .catch(() => {
          listed = undefined;
        })
        .finally(() => {
          listing = undefined;
        });
      await listing;
    }
    // The key can have changed meanwhile.
    if (!listed || listed.domain !== held()?.domain) return undefined;
    const { names } = listed;
    return Object.keys(places).filter((id) => {
      const place = placeOf(id);
      return !!place && names.has(place.name) && !!o.project(id);
    });
  }
  async function look(projectId: string) {
    if (running?.projectId === projectId) return;
    const had = looks.get(projectId);
    if (had) return had.done;
    const end = new AbortController();
    const mine = { end, done: looksAt(projectId, end.signal) };
    looks.set(projectId, mine);
    await mine.done.finally(() => {
      if (looks.get(projectId) === mine) looks.delete(projectId);
    });
  }
  /** What the owner or an agent starts comes first. */
  function endLook(projectId: string) {
    looks.get(projectId)?.end.abort();
    looks.delete(projectId);
  }
  /** Asks the site how a project stands, and compares it with the files here. */
  async function looksAt(projectId: string, signal: AbortSignal) {
    const place = placeOf(projectId);
    if (!place) return;
    let online: SiteProject | null | undefined;
    try {
      const all = await list();
      online = all.find(({ name }) => name === place.name) ?? null;
      const { digest } = await picked(projectId, place, signal);
      const changed = online?.digest ? online.digest !== digest : undefined;
      seen.set(projectId, { online, ...(changed === undefined ? {} : { changed }) });
    } catch (error) {
      if (signal.aborted) return;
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

  /** The project and the site, if this name is still free there for it. */
  function fits(projectId: string, name: string) {
    const project = o.project(projectId);
    if (!project) throw new PublishError("gone");
    const domain = held()?.domain;
    if (!domain) throw new PublishError("nokey");
    if (!goodName(name)) throw new PublishError("name");
    const same = (place: PublishedPlace) => place.domain === domain && place.name === name;
    if (Object.entries(places).some(([id, one]) => id !== projectId && same(one) && o.project(id)))
      throw new PublishError("taken");
    return { project, domain };
  }
  /** Reads it, shows the owner what goes where, and keeps it once they said yes. */
  async function settle(
    projectId: string,
    name: string,
    chosen: PlaceToRead,
    signal: AbortSignal,
    asks: Pick<PublishingAsks, "authorize" | "confirm">,
    /** An agent suggested it, so the owner hasn't seen it in a window. Is it still the project's? */
    linked?: () => boolean,
  ) {
    const notNow = () => {
      if (linked && running?.projectId === projectId) throw new PublishError("busy");
    };
    const { project, domain } = fits(projectId, name);
    const { digest, files, installers, bytes } = await reads(projectId, chosen, signal);
    const place = { domain, name, ...chosen, ...(installers ? { installers } : {}) };
    const has = placeOf(projectId);
    if (linked && has && sameFolder(has, place)) return { place: has, asked: false };
    const online = (await (await connect()).list()).find((one) => one.name === name) ?? null;
    asks.authorize();
    notNow();
    const before = placeOf(projectId);
    const names = files.map((file) => file.path);
    const [unsure] = files.flatMap(({ path: at, unsure: file }) =>
      file ? [{ path: at, file }] : [],
    );
    const inside = linked && insideOf(place, files, bytes);
    const prompt = choosePrompt(project.title, place, online, before, names, unsure, inside);
    if (!(await asks.confirm(prompt))) throw new PublishError("cancelled");
    asks.authorize();
    // The answer can take minutes, and it was about this website and this name.
    const other = fits(projectId, name).domain !== domain;
    const now = placeOf(projectId);
    if (other || (linked && (!linked() || (before ? !samePlace(now, before) : now))))
      throw new PublishError("changed");
    notNow();
    await keepPlace(projectId, place);
    if (linked) {
      // The owner may have published while it waited, so what was online then says nothing now.
      seen.delete(projectId);
      return { place, asked: true };
    }
    const changed = online?.digest ? online.digest !== digest : undefined;
    seen.set(projectId, { online, ...(changed === undefined ? {} : { changed }) });
    return { place, asked: true };
  }
  async function choose(
    projectId: string,
    kind: PublishedPlace["kind"],
    name: string,
    asks: PublishingAsks,
  ) {
    fits(projectId, name);
    const path = await asks.choose(kind);
    asks.authorize();
    if (!path) throw new PublishError("cancelled");
    endLook(projectId);
    waiting.get(projectId)?.abort(new PublishError("changed"));
    // This one replaces it. Nothing was being uploaded, so nothing was stopped either.
    choices.get(projectId)?.abort(new PublishError("cancelled"));
    const end = new AbortController();
    choices.set(projectId, end);
    await settle(projectId, name, { kind, path }, end.signal, asks);
  }

  /**
   * What an agent suggests is only taken from a folder that is linked to the project. So Hub reads
   * nothing else for it, and what it says about the files is about files the agent works with. The way
   * there is looked at once more as it is read, and no part of it may be a link.
   */
  function linkedPath(project: Project, given: string) {
    const path = plainPath(given);
    try {
      validatePath(path, process.platform);
    } catch {
      return undefined;
    }
    return project.locations.some(
      (at) => at.platform === process.platform && within(path, at.path, process.platform),
    )
      ? path
      : undefined;
  }
  async function suggest(
    projectId: string,
    { kind, path: given, name: asked }: PublishSuggestion,
    asks: Pick<PublishingAsks, "authorize" | "confirm">,
  ): Promise<{ place: PublishedPlace; asked: boolean } | { why: string }> {
    const name = asked.trim();
    try {
      const { project } = fits(projectId, name);
      const path = linkedPath(project, given);
      if (!path) return { why: suggestStops.outside };
      // The owner has to see which folder it is, and nothing below the path that isn't Hub's.
      if (unseen.test(path) || /[^\S ]| {2}/u.test(path)) return { why: suggestStops.path };
      if (kind === "file" && !/\.html?$/i.test(path)) return { why: suggestStops.html };
      if (waiting.has(projectId)) return { why: suggestStops.waiting };
      const end = new AbortController();
      waiting.set(projectId, end);
      // Reading can take long, and it ends with the agent's access.
      const watch = setInterval(() => {
        try {
          asks.authorize();
        } catch {
          end.abort();
        }
      }, 500);
      try {
        const linked = () => {
          const now = o.project(projectId);
          return !!now && !!linkedPath(now, path);
        };
        return await settle(projectId, name, { kind, path }, end.signal, asks, linked);
      } finally {
        clearInterval(watch);
        waiting.delete(projectId);
      }
    } catch (error) {
      asks.authorize();
      const { stopped = "unsaved", about } = why(error);
      if (stopped === "changed" || stopped === "nokey" || stopped === "busy")
        return { why: suggestStops[stopped] };
      return { why: stopLine({ stopped, ...(about ? { about } : {}) }) ?? "" };
    }
  }

  /**
   * Starts an upload, and says why not when it can't. One at a time on this computer. Whoever may
   * start one may lose that while it goes on, so `may` is asked again before every request, and so
   * right before the new version goes online. The project and what the owner picked count as well.
   * `card` is the text and the cover that the owner saw as they pressed the button. Only those are
   * sent, and none without it (PH-191).
   */
  function start(
    projectId: string,
    by: string,
    may: () => boolean,
    card?: PublishCard,
  ): PublishStop | undefined {
    const project = o.project(projectId);
    if (!project) return "gone";
    const current = cardOf(project);
    if (card && (card.about !== current.about || card.cover !== current.cover)) return "card";
    if (running) return "busy";
    if (!held()) return "nokey";
    const place = placeOf(projectId);
    if (!place) return "unset";
    endLook(projectId);
    waiting.get(projectId)?.abort(new PublishError("busy"));
    const { online } = seen.get(projectId) ?? {};
    seen.set(projectId, online === undefined ? {} : { online });
    const picture = card && pictureOf(project);
    const end = new AbortController();
    const still = () => may() && !!o.project(projectId) && samePlace(placeOf(projectId), place);
    const run = async () => {
      try {
        const files = await picked(projectId, place, end.signal);
        const to = await connect({ to: place.domain, signal: end.signal, still });
        const about = { title: project.title, by, ...(card ? { about: card.about } : {}) };
        let said = await to.publish(place.name, files, about, (sent, total) =>
          Object.assign(mine, { sent, total }),
        );
        if (listed?.domain === place.domain)
          listed = { ...listed, names: new Set([...listed.names, place.name]) };
        // The files are online by now, whatever comes of the picture.
        let missed = false;
        if (card && said.picture !== undefined)
          try {
            if (!picture && picture !== null) throw new PublishError("picture");
            if (said.picture !== (picture?.digest ?? null))
              said = await to.picture(place.name, picture?.bytes ?? null);
          } catch {
            missed = true;
          }
        const changed = said.digest !== files.digest;
        seen.set(projectId, { online: said, changed, ...(missed ? { stopped: "picture" } : {}) });
      } catch (error) {
        const ended = why(error);
        // What was online is only known where the last step wasn't sent, or was answered.
        const known = online !== undefined && ended.stopped !== "unsure";
        seen.set(projectId, { ...(known ? { online } : {}), ...ended });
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
      let online: string[] | undefined;
      await load();
      try {
        if (data.type === "projects") online = await published();
        else if (data.type === "look") await look(data.projectId);
        else if (data.type === "saveKey") stopped = await saveKey(asks);
        else if (data.type === "removeKey") stopped = await removeKey(asks);
        else if (data.type === "choose")
          await choose(data.projectId, data.kind, data.name.trim(), asks);
        else if (data.type === "forget") {
          if (running?.projectId === data.projectId) stopped = "busy";
          else if (places[data.projectId]) await keepPlace(data.projectId, undefined);
        } else if (data.type === "publish")
          stopped = start(data.projectId, "Owner", () => true, data.card);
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
        ...(online ? { published: online } : {}),
      });
    },
    /**
     * The same for an agent with full access: only for the coordinator that may approve all finished
     * work of this project, and only what the owner has picked. Undefined for any other agent. `live`
     * says whether it still has its access, also once this call is over.
     */
    async agent(projectId: string, name: string, check: boolean, live: () => boolean) {
      await load();
      const allowed = () => {
        const project = o.project(projectId);
        const standard = { review: o.review(), now: now() };
        return !!project && live() && mayPublish(project, standard, name);
      };
      if (!allowed()) return undefined;
      if (check) {
        await look(projectId);
        return state(projectId, placeOf(projectId) ? {} : { stopped: "unset" });
      }
      // The site shows who published, and nobody but the owner is called that.
      const by = name === "Owner" ? "Owner (agent)" : name;
      const stopped = start(projectId, by, allowed);
      if (stopped) return state(projectId, { stopped });
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, o.agentWaitMs ?? 20_000);
      });
      await Promise.race([running?.done, late]);
      clearTimeout(timer);
      return state(projectId);
    },
    /**
     * An agent with full access suggests what to publish (PH-189, ADR 0209). The owner reads the
     * project, the folder and the address, and their yes only sets it up. Nothing goes online.
     */
    async suggest(
      projectId: string,
      name: string,
      suggestion: PublishSuggestion,
      asks: Pick<PublishingAsks, "authorize" | "confirm">,
    ) {
      await load();
      const said = await suggest(projectId, suggestion, asks);
      if ("why" in said) return said;
      const project = o.project(projectId);
      const may = !!project && mayPublish(project, { review: o.review(), now: now() }, name);
      return { address: addressOf(said.place), says: suggestedSays(said.place, said.asked, may) };
    },
    /** The app closes. What is online stays as it was. */
    close: () => running?.end.abort(),
  };
}
/** What agents call. The owner's window has a channel of its own. */
export function publishAsked(
  desk: Pick<ReturnType<typeof publishingDesk>, "agent" | "suggest">,
  /** Asks the owner in their Inbox. */
  asked: (caller: Caller) => (message: string, detail: string, yes?: string) => Promise<boolean>,
): Handler {
  return async (caller, ...args) => {
    caller.authorize();
    const { projectId, check = false, suggest } = publishCall.parse(args[0]);
    const { client, live, name = "", authorize } = caller;
    if (!client || !live || args.length !== 1) throw Error("Invalid request");
    if (suggest) {
      const confirm = ({ message, detail, yes }: Prompt) => asked(caller)(message, detail, yes);
      const said = await desk.suggest(projectId, name, suggest, { authorize, confirm });
      caller.authorize();
      return "why" in said ? { ok: false, reason: "unavailable", why: said.why } : said;
    }
    const state = await desk.agent(projectId, name, check, live);
    caller.authorize();
    if (!state) return { ok: false, reason: "forbidden", why: notYours };
    const { stopped, ...said } = publishedSays(state);
    const why = stopped === "unset" ? unsetSays : said.says;
    return stopped ? { ok: false, reason: "unavailable", why } : said;
  };
}
export type PublishingDesk = ReturnType<typeof publishingDesk>;
