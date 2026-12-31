import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import type { Project } from "../../packages/contracts";
import {
  type PublishedFiles,
  type PublishedLink,
  type PublishedPlace,
  type PublishingState,
  type PublishStand,
  type PublishStop,
  type PublishSuggestion,
  placesFile,
  publishCall,
  publishedPlaces,
  publishedVersions,
  publishingRequest,
  publishingState,
  type ShownCard,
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
  downloadAt,
  friendsTitle,
  goodName,
  insideOf,
  linkPrompt,
  mayPublish,
  nameFor,
  notYours,
  onSite,
  publishedSays,
  removeKeyPrompt,
  saveKeyPrompt,
  siteKeyIn,
  stopLine,
  suggestedSays,
  suggestStops,
  unsetSays,
  whereOf,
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
 * the address they said yes to, with a key that they saved. In place of files it can be a download on
 * another website, whose whole address they said yes to (PH-200). Hub never opens that itself.
 * The key is sealed as the GitHub keys are and never leaves this process but to that site. What they
 * picked is sealed too, or any program could point Hub at another folder. Nothing is sent by itself:
 * only the owner's button, or the coordinator they let approve all finished work.
 */

export const keyFileName = "publishing-key.sealed.json";
export const placesFileName = "publishing.sealed.json";
/** Not sealed: it has fingerprints alone, and no more than a word on a tile goes by them. */
export const versionsFileName = "published-versions.json";
const fileMost = 1024 * 1024;
/** The longest a reading takes. A disk on the network that is away would never answer. */
const readMs = 10 * 60_000;
/** For so long Projects goes by what the site said before, and by the files as they were read. */
const listMs = 60_000;
/** A project whose files take longer to read holds up the other tiles no more. */
const patienceMs = 3000;

export type PublishingOptions = {
  profile: string;
  /** Undefined where this computer can't seal, and then no key is saved. */
  vault(): KeyVault | undefined;
  clipboard: { read(): Promise<string>; clear(): Promise<void> };
  project(id: string): Project | undefined;
  /** All projects in Hub, and whether another computer can have each of them, too. */
  all(): readonly { id: string; title: string; elsewhere: boolean }[];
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
  patienceMs?: number;
  /** An upload is over, or another one is online. */
  told?: () => void;
  site?: Pick<SiteOptions, "waitMs" | "withinMs">;
};
export type PublishingAsks = {
  /** Throws once the window has closed. */
  authorize(): void;
  confirm(prompt: Prompt): Promise<boolean>;
  /** The system's own window to pick a folder or an HTML file. */
  choose(kind: PublishedFiles["kind"]): Promise<string | undefined>;
};
type Seen = Pick<PublishingState, "online" | "changed" | "stopped" | "about" | "published">;
type Places = Record<string, PublishedPlace>;

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
/** Mac's sealing hides a text but doesn't notice a change in it, so its fingerprint goes with it. */
const marked = (text: string) => sha(text) + text;
const unmarked = (text: string) =>
  text.slice(0, 64) === sha(text.slice(64)) ? text.slice(64) : undefined;
const installersIn = (place: PublishedPlace) =>
  (place.kind !== "link" && place.installers) || undefined;
const samePlace = (a: PublishedPlace | undefined, b: PublishedPlace) =>
  a?.domain === b.domain &&
  a.name === b.name &&
  a.kind === b.kind &&
  whereOf(a) === whereOf(b) &&
  installersIn(a) === installersIn(b);
/** On Windows a path in other letters is the same folder. */
const sameFolder = (a: PublishedPlace, b: PublishedPlace) => {
  const folded = (one: PublishedPlace) =>
    one.kind === "link" ? one : { ...one, path: foldPath(one.path, process.platform) };
  return samePlace(folded(a), folded(b));
};
/**
 * What is online, by a fingerprint: of the files, as the site gives it, or of the address that a link
 * leads to. Undefined where the site doesn't say.
 */
const versionOf = (one: Pick<SiteProject, "digest" | "elsewhere"> | null | undefined) =>
  one?.digest ?? (one?.elsewhere ? linkVersion(one.elsewhere) : undefined);
/** No set of files has the same one, since theirs is made of paths and fingerprints. */
const linkVersion = (url: string) => sha(`link\0${url}`);
/** What goes out: files as they were read, or an address. */
type Goes = { digest: string } & ({ files: ReadFiles } | { url: string });

export function publishingDesk(o: PublishingOptions) {
  const now = o.now ?? Date.now;
  const keyPath = join(o.profile, keyFileName);
  /** A removed key whose file is in use. It isn't used again, and each use tries to delete it. */
  let removed = false;
  /** What the site said last of each project, and what came of the last try. For this run alone. */
  const seen = new Map<string, Seen>();
  /**
   * What came of the last upload of each project. It is kept apart, since the window can be closed by
   * then, and another key, another choice or a look at the site changes the rest.
   */
  const ended = new Map<string, NonNullable<PublishingState["ended"]>>();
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
  /** There is a file of it that Hub couldn't read, so nobody can say what isn't published from here. */
  let unread = false;
  let loading: Promise<void> | undefined;
  function load() {
    loading ??= (async () => {
      versions = read(versionsFileName, publishedVersions)?.projects ?? {};
      const file = read(placesFileName, placesFile);
      if (!file) {
        unread = existsSync(join(o.profile, placesFileName));
        return;
      }
      try {
        const text = await o.vault()?.decrypt(Buffer.from(file.sealed, "base64"));
        const kept = JSON.parse(unmarked(text ?? "") ?? "null");
        places = publishedPlaces.parse(kept).projects;
      } catch {
        // Nobody can say what the owner picked, so they pick it again.
        unread = true;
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
  let versions: z.output<typeof publishedVersions>["projects"] = {};
  /** This computer has the files that are online. */
  function alike(projectId: string, { domain, name }: PublishedPlace, digest: string) {
    const had = versions[projectId];
    if (had?.digest === digest && had.name === name && had.domain === domain) return;
    versions = { ...versions, [projectId]: { domain, name, digest } };
    try {
      const file = JSON.stringify(publishedVersions.parse({ version: 1, projects: versions }));
      writePrivate(join(o.profile, versionsFileName), file);
    } catch {
      // Then Hub knows it for this run.
    }
  }
  /** Whether this computer had those files. Else another one published them, and they may be newer. */
  function hadHere(projectId: string, domain: string, one: SiteProject) {
    const had = versions[projectId];
    const digest = versionOf(one);
    return !!digest && had?.digest === digest && had.name === one.name && had.domain === domain;
  }
  /** Whether other files are here than online, or undefined where the site doesn't say which it has. */
  function compared(
    projectId: string,
    place: PublishedPlace,
    online: SiteProject | null,
    digest: string,
  ) {
    const there = versionOf(online);
    if (!there) return {};
    const changed = there !== digest;
    if (!changed) alike(projectId, place, digest);
    return { changed };
  }
  /** What the owner picked for a project, for the site of the key there is now. */
  function placeOf(projectId: string | undefined, domain = held()?.domain) {
    const place = projectId === undefined ? undefined : places[projectId];
    return place && place.domain === domain ? place : undefined;
  }
  /** The fingerprint of each cover as it goes out, by that of the cover here. */
  const covers = new Map<string, string>();
  /**
   * The cover as it goes out: without what a photo says about itself, such as where it was taken, and
   * without a word about the file it was made from. Null where the project has none, and undefined
   * where Hub can't read it.
   */
  function pictureOf({ id, cover: key }: Project) {
    if (!key) return null;
    try {
      const made = barePicture(Buffer.from(o.cover(id, key) ?? "", "base64"), false);
      covers.set(key, made.digest);
      return made;
    } catch {
      return undefined;
    }
  }
  /** Whether the website has another title, text or picture than the project. One from before has no text. */
  function newCard(projectId: string, online: SiteProject | null | undefined) {
    const project = o.project(projectId);
    if (!project || online?.about === undefined || online.picture === undefined) return undefined;
    const { title, about } = cardOf(project);
    if (online.about !== about || online.title !== (title || online.name)) return true;
    const key = project.cover;
    const digest = key ? (covers.get(key) ?? pictureOf(project)?.digest) : null;
    // One that Hub can't read isn't sent, so there is nothing to publish.
    return digest !== undefined && online.picture !== digest;
  }
  function state(projectId: string | undefined, extra: Seen = {}): PublishingState {
    const domain = held()?.domain ?? null;
    const place = placeOf(projectId, domain ?? undefined);
    const sending = projectId !== undefined && running?.projectId === projectId && running;
    const known = place && projectId !== undefined ? seen.get(projectId) : undefined;
    const fresh = known && projectId !== undefined ? newCard(projectId, known.online) : undefined;
    const apart =
      known?.changed && known.online && place && projectId !== undefined
        ? !hadHere(projectId, place.domain, known.online)
        : false;
    return publishingState.parse({
      secure: !o.readOnly && !!o.vault(),
      domain,
      ...(place ? { place } : {}),
      ...known,
      ...(fresh === undefined ? {} : { newCard: fresh }),
      ...(apart ? { apart } : {}),
      ...(sending
        ? { sending: { sent: sending.sent, total: sending.total } }
        : { ended: projectId === undefined ? undefined : ended.get(projectId) }),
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
  async function picked(
    projectId: string,
    place: PublishedPlace,
    signal: AbortSignal,
  ): Promise<Goes> {
    if (place.kind === "link") {
      const digest = linkVersion(place.url);
      here.set(projectId, { place, at: now(), digest });
      return { digest, url: place.url };
    }
    const files = await reads(projectId, place, signal);
    if (files.installers !== !!place.installers) throw new PublishError("switched");
    const { digest } = files;
    // The owner can have chosen something else while this was being read, and that is what counts.
    if (samePlace(placeOf(projectId), place)) here.set(projectId, { place, at: now(), digest });
    return { digest, files };
  }
  /** The files of each project as they were read last. Without a fingerprint they couldn't be. */
  const here = new Map<string, { place: PublishedPlace; at: number; digest?: string }>();

  /**
   * The suggestion for each project that is being read or waits for the owner. What the owner does in
   * the meantime comes first, so it ends the reading.
   */
  const waiting = new Map<string, AbortController>();
  /** What the owner picked last for each project, while it's read. */
  const choices = new Map<string, AbortController>();
  const looks = new Map<string, { done: Promise<void>; end: AbortController }>();
  /** What is online by its name, as the site said last, or none where it didn't answer. For this run alone. */
  let listed: { domain: string; at: number; online?: ReadonlyMap<string, SiteProject> } | undefined;
  let listing: Promise<unknown> | undefined;
  /** Grows with each key and each upload, so that an older answer isn't taken for how it is now. */
  let turn = 0;
  function forgetList() {
    listed = undefined;
    turn++;
  }
  /** An upload is online. What the site said of the others still holds. */
  function nowOnline(domain: string, one: SiteProject) {
    turn++;
    listed =
      listed?.domain === domain && listed.online
        ? { ...listed, online: new Map(listed.online).set(one.name, one) }
        : undefined;
  }
  /** All projects of the site. */
  async function list() {
    const domain = held()?.domain;
    const mine = turn;
    const keep = (all?: readonly SiteProject[]) => {
      if (!domain || mine !== turn) return;
      const online = all && new Map(all.map((one) => [one.name, one]));
      listed = { domain, at: now(), ...(online ? { online } : {}) };
    };
    try {
      const all = await (await connect()).list();
      keep(all);
      return all;
    } catch (error) {
      keep();
      throw error;
    }
  }
  const recent = (at: number) => now() - at < listMs;
  /** What is online, asked again after a minute. Undefined without a key or an answer. */
  async function onlineNow() {
    const isFresh = () => listed && listed.domain === held()?.domain && recent(listed.at);
    // An upload that ended meanwhile makes the answer an old one, so it asks once more.
    for (let n = 0; n < 2 && held() && !isFresh(); n++) {
      listing ??= list()
        .catch(() => {})
        .finally(() => {
          listing = undefined;
        });
      await listing;
    }
    return isFresh() ? listed?.online : undefined;
  }
  /** The projects whose files are being read for their tiles. */
  const comparing = new Map<string, AbortController>();
  let comparison: Promise<void> | undefined;
  let closed = false;
  /** Whoever waits to hear more of the tiles, and whether there is some that nobody has heard. */
  let hear = () => {};
  const next = () =>
    new Promise<void>((resolve) => {
      hear = resolve;
    });
  let heard = next();
  let fresh = false;
  function tell() {
    fresh = true;
    hear();
    heard = next();
  }
  /**
   * Reads the files of each project that is online, once a minute at most. The next one follows when
   * one is read, or takes long: a disk on the network that is away holds up its own tile alone.
   */
  async function compare(online: ReadonlyMap<string, SiteProject>) {
    const all: Promise<void>[] = [];
    for (const projectId of Object.keys(places)) {
      const place = placeOf(projectId);
      if (closed) return;
      if (!place || !versionOf(online.get(place.name)) || !o.project(projectId)) continue;
      // Whoever publishes it or looks at it reads them already.
      if (running?.projectId === projectId || looks.has(projectId)) continue;
      const had = here.get(projectId);
      if (had && samePlace(had.place, place) && recent(had.at)) continue;
      const end = new AbortController();
      comparing.set(projectId, end);
      const one = picked(projectId, place, end.signal)
        .then(
          () => {},
          () => {
            if (!end.signal.aborted) here.set(projectId, { place, at: now() });
          },
        )
        .finally(() => {
          comparing.delete(projectId);
          tell();
        });
      all.push(one);
      let timer: NodeJS.Timeout | undefined;
      const long = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, o.patienceMs ?? patienceMs);
      });
      await Promise.race([one, long]);
      clearTimeout(timer);
    }
    await Promise.all(all);
  }
  /**
   * How the projects stand on the site (PH-192), or undefined without a key or an answer. A project
   * is left out where it can be online from another computer or under another name.
   */
  async function published(step?: "files" | "more" | "known") {
    const first = step === "more" || step === "known" ? undefined : await onlineNow();
    if (first && step === "files")
      comparison ??= compare(first).finally(() => {
        comparison = undefined;
        tell();
      });
    if (step === "more") {
      if (comparison && !fresh) await heard;
      fresh = false;
    }
    const reading = comparison ? { reading: true as const } : {};
    // An upload or another key can have come meanwhile.
    const domain = held()?.domain;
    const online = listed?.domain === domain ? listed?.online : undefined;
    if (!domain || !online) return {};
    // The address of a project that isn't in Hub any more is nobody's here.
    const names = new Set(
      Object.entries(places).flatMap(([id, place]) =>
        place.domain === domain && o.project(id) ? [place.name] : [],
      ),
    );
    const strangers = [...online.values()].filter(({ name }) => !names.has(name));
    const stand = ({ id, title, elsewhere }: ReturnType<typeof o.all>[number]) => {
      const place = placeOf(id);
      const one = place && online.get(place.name);
      if (!one) {
        // It can also be there still at the address that it had before.
        const had = versions[id];
        const before = had?.domain === domain ? had.name : undefined;
        const maybe =
          (unread && !place) ||
          strangers.some(
            (it) =>
              elsewhere ||
              it.title === friendsTitle(title) ||
              it.name === nameFor(title) ||
              it.name === before,
          );
        return maybe ? undefined : "none";
      }
      const had = here.get(id);
      const digest = had && samePlace(had.place, place) ? had.digest : undefined;
      const { changed } = digest ? compared(id, place, one, digest) : {};
      // What another computer published can be newer than all there is here.
      if (!hadHere(id, domain, one)) return "online";
      return changed || newCard(id, one) ? "behind" : "online";
    };
    const stands = o.all().flatMap((project): [string, PublishStand][] => {
      const how = stand(project);
      return how ? [[project.id, how]] : [];
    });
    return { published: Object.fromEntries(stands), ...reading };
  }
  /** All who ask how a project stands get one look. An upload that is under way says it already. */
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
    comparing.get(projectId)?.abort();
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
      seen.set(projectId, { online, ...compared(projectId, place, online, digest) });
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
    forgetList();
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
    forgetList();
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
  /** The address of a download as Hub keeps it. One on the owner's own site is a slip. */
  function linkTo(text: string): Pick<PublishedLink, "kind" | "url"> {
    const at = downloadAt(text);
    if (!at) throw new PublishError("link");
    if (onSite(at.hostname, held()?.domain ?? "")) throw new PublishError("ownsite");
    return { kind: "link", url: at.url };
  }
  /** Reads it, shows the owner what goes where, and keeps it once they said yes. */
  async function settle(
    projectId: string,
    name: string,
    chosen: PlaceToRead | Pick<PublishedLink, "kind" | "url">,
    signal: AbortSignal,
    asks: Pick<PublishingAsks, "authorize" | "confirm">,
    /** An agent suggested it, so the owner hasn't seen it in a window. Is it still the project's? */
    linked?: () => boolean,
  ) {
    const notNow = () => {
      if (linked && running?.projectId === projectId) throw new PublishError("busy");
    };
    const { project, domain } = fits(projectId, name);
    /** What it is, and the question about it. */
    type Asked = {
      place: PublishedPlace;
      digest: string;
      prompt(online: SiteProject | null, before: PublishedPlace | undefined): Prompt;
    };
    async function askedOf(): Promise<Asked> {
      if (chosen.kind === "link") {
        const place = { domain, name, ...chosen };
        return {
          ...{ place, digest: linkVersion(place.url) },
          prompt: (online, before) => linkPrompt(project.title, place, online, before, !!linked),
        };
      }
      const { digest, files, installers, bytes } = await reads(projectId, chosen, signal);
      const place = { domain, name, ...chosen, ...(installers ? { installers } : {}) };
      const names = files.map((file) => file.path);
      const [unsure] = files.flatMap(({ path: at, unsure: file }) =>
        file ? [{ path: at, file }] : [],
      );
      const inside = linked && insideOf(place, files, bytes);
      return {
        ...{ place, digest },
        prompt: (online, before) =>
          choosePrompt(project.title, place, online, before, names, unsure, inside),
      };
    }
    const { place, digest, prompt } = await askedOf();
    const has = placeOf(projectId);
    if (linked && has && sameFolder(has, place)) return { place: has, asked: false };
    const online = (await (await connect()).list()).find((one) => one.name === name) ?? null;
    signal.throwIfAborted();
    asks.authorize();
    notNow();
    const before = placeOf(projectId);
    if (!(await asks.confirm(prompt(online, before)))) throw new PublishError("cancelled");
    asks.authorize();
    // The answer can take minutes, and it was about this website and this name.
    const other = fits(projectId, name).domain !== domain;
    const kept = placeOf(projectId);
    if (other || (linked && (!linked() || (before ? !samePlace(kept, before) : kept))))
      throw new PublishError("changed");
    notNow();
    await keepPlace(projectId, place);
    // It was read just now, so the tiles say at once that the website has something else.
    here.set(projectId, { place, at: now(), digest });
    if (running?.projectId !== projectId) ended.delete(projectId);
    const than = compared(projectId, place, online, digest);
    if (linked) {
      // The owner may have published while it waited, so what was online then says nothing now.
      seen.delete(projectId);
      return { place, asked: true };
    }
    seen.set(projectId, { online, ...than });
    return { place, asked: true };
  }
  /** What the owner chooses now takes the place of all that was on its way for this project. */
  function choice(projectId: string) {
    endLook(projectId);
    waiting.get(projectId)?.abort(new PublishError("changed"));
    // This one replaces it. Nothing was being uploaded, so nothing was stopped either.
    choices.get(projectId)?.abort(new PublishError("cancelled"));
    const end = new AbortController();
    choices.set(projectId, end);
    return end.signal;
  }
  async function choose(
    projectId: string,
    kind: PublishedFiles["kind"],
    name: string,
    asks: PublishingAsks,
  ) {
    fits(projectId, name);
    const path = await asks.choose(kind);
    asks.authorize();
    if (!path) throw new PublishError("cancelled");
    await settle(projectId, name, { kind, path }, choice(projectId), asks);
  }
  async function chooseLink(projectId: string, url: string, name: string, asks: PublishingAsks) {
    fits(projectId, name);
    await settle(projectId, name, linkTo(url), choice(projectId), asks);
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
  /** What an agent suggests, and whether the project still has it as its own, or why not. */
  function suggestible(
    project: Project,
    what: PublishSuggestion,
  ): { chosen: Parameters<typeof settle>[2]; linked(): boolean } | { why: string } {
    // An address belongs to no project, and the owner reads all of it.
    if (what.kind === "link") return { chosen: linkTo(what.url), linked: () => true };
    const { kind } = what;
    const path = linkedPath(project, what.path);
    if (!path) return { why: suggestStops.outside };
    // The owner has to see which folder it is, and nothing below the path that isn't Hub's.
    if (unseen.test(path) || /[^\S ]| {2}/u.test(path)) return { why: suggestStops.path };
    if (kind === "file" && !/\.html?$/i.test(path)) return { why: suggestStops.html };
    const linked = () => {
      const now = o.project(project.id);
      return !!now && !!linkedPath(now, path);
    };
    return { chosen: { kind, path }, linked };
  }
  async function suggest(
    projectId: string,
    what: PublishSuggestion,
    asks: Pick<PublishingAsks, "authorize" | "confirm">,
  ): Promise<{ place: PublishedPlace; asked: boolean } | { why: string }> {
    const name = what.name.trim();
    try {
      const { project } = fits(projectId, name);
      const can = suggestible(project, what);
      if ("why" in can) return can;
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
        return await settle(projectId, name, can.chosen, end.signal, asks, can.linked);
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
   * `card` is what the owner saw of the project as they pressed the button. Only that is sent, and
   * without it neither text nor cover (PH-191).
   */
  function start(
    projectId: string,
    by: string,
    may: () => boolean,
    card?: ShownCard,
  ): PublishStop | undefined {
    // What came of an earlier one says nothing about this one, also where this one doesn't begin.
    if (running?.projectId !== projectId) ended.delete(projectId);
    const project = o.project(projectId);
    if (!project) return "gone";
    const { title, about, cover } = cardOf(project);
    if (card && (card.title !== title || card.about !== about || card.cover !== cover))
      return "card";
    if (running) return "busy";
    if (!held()) return "nokey";
    const place = placeOf(projectId);
    if (!place) return "unset";
    endLook(projectId);
    waiting.get(projectId)?.abort(new PublishError("busy"));
    const { online } = seen.get(projectId) ?? {};
    seen.set(projectId, online === undefined ? {} : { online });
    /** What the window says. The owner can have chosen something else while this was on its way. */
    const says = (what: Seen) => {
      const { stopped, about, online } = what;
      const end = { ...(stopped ? { stopped } : {}), ...(about ? { about } : {}) };
      ended.set(projectId, end);
      const now = placeOf(projectId);
      if (samePlace(now, place)) return void seen.set(projectId, what);
      if (!now || addressOf(now) !== addressOf(place)) return;
      const { digest } = here.get(projectId) ?? {};
      const than = online && digest ? compared(projectId, now, online, digest) : {};
      seen.set(projectId, { ...(online === undefined ? {} : { online }), ...than, ...end });
    };
    // A cover that the page couldn't show is one that the owner hasn't seen.
    const seenCover = card && !(card.hidden && cover);
    const picture = seenCover && pictureOf(project);
    const end = new AbortController();
    const still = () => may() && !!o.project(projectId) && samePlace(placeOf(projectId), place);
    const run = async () => {
      try {
        const goes = await picked(projectId, place, end.signal);
        const to = await connect({ to: place.domain, signal: end.signal, still });
        const words = { title, by, ...(card ? { about } : {}) };
        let said =
          "url" in goes
            ? await to.link(place.name, goes.url, words)
            : await to.publish(place.name, goes.files, words, (sent, total) =>
                Object.assign(mine, { sent, total }),
              );
        nowOnline(place.domain, said);
        // It is online by now, whatever comes of the picture.
        let missed = false;
        if (seenCover && said.picture !== undefined)
          try {
            if (!picture && picture !== null) throw new PublishError("picture");
            if (said.picture !== (picture?.digest ?? null))
              said = await to.picture(place.name, picture?.bytes ?? null);
            nowOnline(place.domain, said);
          } catch {
            missed = true;
          }
        const than = compared(projectId, place, said, goes.digest);
        const other = "url" in goes && said.elsewhere !== goes.url;
        const stopped = other ? "otherlink" : missed ? "picture" : undefined;
        says({ online: said, ...than, ...(stopped ? { stopped } : {}) });
      } catch (error) {
        const end = why(error);
        // What was online is only known where the last step wasn't sent, or was answered.
        const known = online !== undefined && end.stopped !== "unsure";
        if (end.stopped === "unsure") forgetList();
        says({ ...(known ? { online } : {}), ...end });
      } finally {
        running = undefined;
        o.told?.();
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
      let tiles: Pick<PublishingState, "published" | "reading"> = {};
      await load();
      try {
        if (data.type === "projects") tiles = await published(data.step);
        else if (data.type === "look") await look(data.projectId);
        else if (data.type === "saveKey") stopped = await saveKey(asks);
        else if (data.type === "removeKey") stopped = await removeKey(asks);
        else if (data.type === "choose")
          await choose(data.projectId, data.kind, data.name.trim(), asks);
        else if (data.type === "link")
          await chooseLink(data.projectId, data.url, data.name.trim(), asks);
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
        ...tiles,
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
    close() {
      closed = true;
      running?.end.abort();
      for (const end of comparing.values()) end.abort();
    },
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
