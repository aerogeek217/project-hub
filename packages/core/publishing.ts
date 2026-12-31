import type { Project } from "../contracts";
import {
  type PublishCard,
  type PublishedFiles,
  type PublishedLink,
  type PublishedPlace,
  type PublishingState,
  type PublishStop,
  publishLimits,
  type SiteProject,
  siteName,
} from "../contracts/publishing";
import { dayOf } from "./dates";
import type { Prompt } from "./githubKey";
import { chosenIn, leadsAll } from "./levelPage";
import type { Standard } from "./levels";
import { goalOf } from "./picture";
import { plainLine, quotable, titled } from "./plainLine";
import { openPackage } from "./workSession";

/**
 * Publishing a project to the owner's own site (PH-113, ADR 0201): the names, who may do it, and
 * everything that the owner and agents read about it.
 */

/** The site's own names, which no project can have. */
const taken = new Set(["www", "admin", "publish", "landing", "mail", "projects"]);
export const goodName = (name: string) => siteName.safeParse(name).success && !taken.has(name);
/** The first line of the description as the website takes it. The rest never leaves Hub (PH-191). */
export function aboutLine(project: Pick<Project, "brief">) {
  const most = publishLimits.about;
  const line = plainLine(goalOf(project) ?? "", 2 * most);
  if (line.length <= most) return line;
  const cut = plainLine(line, most);
  // Between two words, unless that would leave out much.
  const word = cut.lastIndexOf(" ");
  return word > most / 2 ? `${cut.slice(0, word).replace(/[\s,;:.–—-]+$/u, "")}…` : cut;
}
/** The title as the website takes it. */
export const friendsTitle = (title: string) => plainLine(title, publishLimits.title);
/** What friends see of the project in the website's list. */
export const cardOf = (project: Pick<Project, "title" | "brief" | "cover">): PublishCard => ({
  title: friendsTitle(project.title),
  about: aboutLine(project),
  cover: project.cover ?? null,
});
/** A name to start from, by the project's title. */
export function nameFor(title: string) {
  const plain = title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 42)
    .replace(/^-+|-+$/g, "");
  return goodName(plain) ? plain : "";
}
/** Where the site keeps its projects. The name comes after it. */
export const homeOf = (domain: string) => `${domain}/projects/`;
export const addressOf = ({ name, domain }: Pick<PublishedPlace, "name" | "domain">) =>
  homeOf(domain) + name;
/** Names that lead nowhere outside this computer or the network at home. The site refuses them too. */
const atHome = /\.(?:localhost|local|lan|internal|home\.arpa|test|invalid)$/;
/**
 * Where friends download something, as Hub keeps, shows and sends it (PH-200). Undefined for what
 * can't be that: it has to be a website with a name, over https, without a user name or password. It
 * comes out in plain letters, so nothing in it is hidden and a name that only looks like another one
 * shows what it is.
 */
export function downloadAt(text: string) {
  const given = text.trim();
  if (!/^https:\/\/[^\s/\\]/i.test(given) || /[\s\p{Cc}]/u.test(given)) return undefined;
  try {
    const { href, protocol, username, password, hostname, host } = new URL(given);
    const named =
      /^(?:[a-z0-9_-]+\.)+(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(hostname) && !atHome.test(hostname);
    const fits = href.length <= publishLimits.link && /^[\x21-\x7e]+$/.test(href);
    if (protocol !== "https:" || username || password || !named || !fits) return undefined;
    return { url: href, host, hostname };
  } catch {
    return undefined;
  }
}
/** An address on the owner's own site, such as a project's secret link that was copied by mistake. */
export const onSite = (hostname: string, domain: string) =>
  hostname === domain || hostname.endsWith(`.${domain}`);
/** Which website a link leads to. */
export const siteOf = ({ url }: Pick<PublishedLink, "url">) => downloadAt(url)?.host ?? url;
/** Where it is: a folder or a file on this computer, or an address on another website. */
export const whereOf = (place: PublishedPlace) => (place.kind === "link" ? place.url : place.path);

/** Where the owner makes keys and links. Hub opens no web page, so this is there to copy. */
export const adminOf = (domain: string) => `https://admin.${domain}/`;

/** A key as the site's own page gives it, with the site it is for, or undefined for anything else. */
export function siteKeyIn(text: string) {
  const [, domain, secret] =
    /^hubsite_publish\.([a-z0-9-]+(?:\.[a-z0-9-]+)+)_([0-9a-f]{64})$/.exec(text) ?? [];
  return domain && secret && domain.length <= 200 ? { domain, secret } : undefined;
}

/** A path as the site takes it: with `/`, and no part that is empty, hidden or leads upward. */
export const goodPath = (path: string) =>
  path.length <= publishLimits.path &&
  !/[\\\p{Cc}\p{Bidi_Control}]/u.test(path) &&
  path.split("/").every((part) => part && !part.startsWith("."));
/** Installers and the like. The website makes the page for a project that is nothing else. */
export const isInstaller = (path: string) =>
  !path.includes("/") && /\.(?:dmg|pkg|exe|msi|msix|appimage|deb|rpm|apk|zip)$/i.test(path);
/**
 * The text whose fingerprint says whether two sets of files are the same. The site makes the same
 * one of what it has checked, so nobody can tell Hub that other files are online than there are.
 */
export const filesText = (files: readonly { path: string; pieces: readonly string[] }[]) =>
  files
    .map(({ path, pieces }) => `${path}\0${pieces.join()}\n`)
    .sort()
    .join("");
/** Names that keys and password files usually have. It catches a slip and proves nothing. */
export const privateName = (path: string) =>
  /(?:^|\/)(?:id_(?:rsa|dsa|ecdsa|ed25519)|(?:credentials?|secrets?)\.(?:json|ya?ml|toml|txt|zip)|[^/]+\.(?:p12|pfx|ppk|jks|keystore|kdbx))(?:\.zip)?$/i.test(
    path,
  );
/** The files that can ask for others by an address. */
export const asksForFiles = (path: string) => /\.(?:html?|css|m?js)$/i.test(path);
/*
 * An address from the top of the site, such as `/app.js`. A project is in a folder of the site, so a
 * browser looks for that in the wrong place. In tags, styles and import maps that is certain. A
 * script may still put the folder in front of it.
 */
const inTags =
  /\s(?:src|href|srcset|poster|data)\s{0,9}=\s{0,9}["']?\s{0,9}(\/(?!\/)[^\s"'<>,]+)/gi;
const inStyles = /(?:\burl\(\s{0,9}["']?|@import\s{0,9}["'])\s{0,9}(\/(?!\/)[^\s"'()<>,]+)/gi;
const inMaps = /:\s{0,9}"(\/(?!\/)[^\s"]+)"/g;
const inQuotes = /(?<!\+\s{0,3})["'`](\/(?!\/)[^\s"'`<>\\]+)["'`]/g;
/** This moves all addresses of a page out of its folder. */
const baseAtTop = /<base\s[^<>]{0,200}?href\s{0,9}=\s{0,9}["']?\/(?!\/|projects\/)/i;

/** A page by what it is made of, without comments and the text that friends read. */
function partsOf(page: string) {
  const parts = { tags: [""], style: [""], script: [""], maps: [""], comment: [""] };
  let now: keyof typeof parts = "tags";
  const marks = /(<!--|-->|<(?:script|style)\b[^<>]{0,2000}>|<\/(?:script|style)\s{0,9}>)/i;
  for (const part of page.split(marks)) {
    const mark = /^(?:<!--$|-->$|<\/?(?:script|style)\b)/i.exec(part)?.[0].toLowerCase();
    if (now === "tags") {
      if (mark === "<!--") now = "comment";
      else if (mark === "<style") now = "style";
      else if (mark === "<script") now = /importmap/i.test(part) ? "maps" : "script";
      for (const tag of part.split("<").slice(1))
        if (/^[a-z]/i.test(tag)) parts.tags.push(`<${tag.split(">", 1)[0]}>`);
    } else if (mark === (now === "comment" ? "-->" : now === "style" ? "</style" : "</script"))
      now = "tags";
    else parts[now].push(part);
  }
  const text = (part: keyof typeof parts) => parts[part].join("");
  return { tags: text("tags"), style: text("style"), script: text("script"), maps: text("maps") };
}
const withoutComments = (style: string) =>
  style
    .split("/*")
    .map((part, n) => (n ? part.split("*/").slice(1).join("*/") : part))
    .join(" ");

/** What a file of a project asks for at the top of the site. `file` is one of the project's own. */
export type FromTop = { file: string; sure: boolean };
/** Goes only by files that are there: `has` knows them. */
export function askedFromTop(
  path: string,
  text: string,
  has: (path: string) => boolean,
): FromTop | undefined {
  const none = { tags: "", style: "", script: "", maps: "" };
  const { tags, style, script, maps } = /js$/i.test(path)
    ? { ...none, script: text }
    : /css$/i.test(path)
      ? { ...none, style: text }
      : partsOf(text);
  const first = (where: string, places: RegExp, folders = true) => {
    for (const [, asked = ""] of where.matchAll(places)) {
      let at = asked.replace(/[?#].*$/, "").slice(1);
      try {
        at = decodeURIComponent(at);
      } catch {
        // It stands there as it is.
      }
      // No file is called that, and `normalize` takes very long for many accents in a row.
      if (at.length > 2 * publishLimits.path || /\p{M}{9}/u.test(at)) continue;
      at = at.normalize("NFC").replace(/\/$/, "");
      if (at && (has(at) || (folders && has(`${at}/index.html`)))) return `/${at}`;
    }
    return undefined;
  };
  const sure = baseAtTop.test(tags)
    ? "/"
    : (first(tags, inTags) ??
      first(withoutComments(style) + tags, inStyles) ??
      first(maps, inMaps));
  if (sure) return { file: sure, sure: true };
  const maybe = first(tags + script, inQuotes, false) ?? first(script, inStyles, false);
  return maybe ? { file: maybe, sure: false } : undefined;
}
/** How a private key starts, whatever its file is called. */
export const privateStart = (text: string) =>
  /^\s*-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/.test(text);

/**
 * Whether an agent may publish a project: only the coordinator that the owner chose by name, and only
 * while it may approve all of the finished work there, since all of the project is published.
 */
export const mayPublish = (p: Project, { review, now }: Standard, name: string) =>
  leadsAll(chosenIn(p), review, openPackage(p, now)) === name;

const paragraphs = (...lines: (string | undefined)[]) => lines.filter(Boolean).join("\n\n");
export const saveKeyPrompt = (domain: string): Prompt => ({
  message: `Save the publishing key for ${domain}?`,
  detail: paragraphs(
    `The key lets Hub put projects on ${domain} and see which ones are there. It can't open or change your links.`,
    "Hub encrypts the key you copied for your user account on this computer, then clears the clipboard. Clipboard history or sync may still have a copy.",
    `When you open Publishing in a project, Hub asks ${domain} for that project's status. If you already saved a key, this one replaces it.`,
  ),
  yes: "Save key",
});
export const removeKeyPrompt = (domain: string): Prompt => ({
  message: `Remove the publishing key for ${domain}?`,
  detail: paragraphs(
    "Hub deletes the key and can no longer publish from this computer. Anything that's online stays online.",
    `The key itself still works until you revoke it on ${adminOf(domain)}`,
  ),
  yes: "Remove key",
});
/** A file's name in a prompt. Its ending says what it is, so a long one is cut in the middle. */
function fileNamed(name: string) {
  const line = [...quotable(name, publishLimits.path)];
  return `“${line.length > 80 ? [...line.slice(0, 50), "…", ...line.slice(-29)].join("") : line.join("")}”`;
}
/** How many names of each sort the owner reads. */
const namesMost = 12;
/** What is in the folder or file that an agent suggested, since the owner didn't see it in a window. */
export function insideOf(
  { kind, installers }: Pick<PublishedFiles, "kind" | "installers">,
  files: readonly { path: string }[],
  bytes: number,
) {
  const size = bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${mb(bytes)} MB`;
  const said = (what: string, names: string[]) => {
    const more = names.length - namesMost;
    const shown = names.sort().slice(0, namesMost).map(fileNamed).join(", ");
    return shown && `${what} in it: ${shown}${more > 0 ? ` and ${more} more` : ""}.`;
  };
  if (kind === "file") return `The file is ${size} now.`;
  const much = `It has ${files.length.toLocaleString("en")} ${files.length === 1 ? "file" : "files"} now, ${size} in all.`;
  // The question lists installers by itself.
  if (installers) return much;
  const folders = files.flatMap(({ path }) => (path.includes("/") ? [path.split("/", 1)] : []));
  return [
    much,
    said("Folders", [...new Set(folders.flat())]),
    said(
      "Files directly",
      files.flatMap(({ path }) => (path.includes("/") ? [] : [path])),
    ),
  ]
    .filter(Boolean)
    .join(" ");
}
/** What the owner reads of any choice: what is replaced, what stays, and who can publish it. */
function aroundIt(
  place: PublishedPlace,
  there: SiteProject | null,
  before: PublishedPlace | undefined,
) {
  return [
    there
      ? `${titled(there.title)} has been at that address since ${dayOf(Date.parse(there.at))}, and it's replaced the first time you publish. Who can open it stays the same.`
      : "Nobody can open it until you share it on the site's admin page.",
    before && addressOf(before) !== addressOf(place)
      ? `The version at ${addressOf(before)} stays online until you remove it on the admin page.`
      : undefined,
    "If you let one agent approve all finished work in this project, that agent can publish this too.",
  ];
}
/** With an agent's suggestion the owner reads what it takes the place of. */
const insteadOf = (place: PublishedPlace, before: PublishedPlace | undefined) =>
  before && whereOf(before) !== whereOf(place)
    ? `This replaces your earlier choice: ${whereOf(before)}`
    : undefined;
/** The same for a download on another website. The owner reads the whole address (PH-200). */
export function linkPrompt(
  title: string,
  place: PublishedLink,
  there: SiteProject | null,
  before: PublishedPlace | undefined,
  suggested = false,
): Prompt {
  const at = siteOf(place);
  return {
    message: `Publish ${titled(title)} at ${addressOf(place)} with a download link to ${at}?`,
    detail: paragraphs(
      place.url,
      suggested ? insteadOf(place, before) : undefined,
      `From now on, the Download button there opens this address in a new tab. Nothing is published yet.`,
      `Neither Hub nor your website checks what people download from ${at}. Try the link yourself first.`,
      ...aroundIt(place, there, before),
    ),
    yes: "Use this",
  };
}
/** `there` is what is online under that name now, if anything is. */
export function choosePrompt(
  title: string,
  place: PublishedFiles,
  there: SiteProject | null,
  before: PublishedPlace | undefined,
  /** The names of what is picked, for installers. */
  names: readonly string[] = [],
  /** A file that may ask for another one where it isn't. */
  unsure?: { path: string; file: string },
  /** What is in it, where an agent suggested it. */
  inside?: string,
): Prompt {
  const what = place.installers
    ? "the installers in this folder"
    : place.kind === "folder"
      ? "everything in this folder"
      : "this file";
  return {
    message: `Publish ${titled(title)} at ${addressOf(place)}?`,
    detail: paragraphs(
      place.path,
      inside,
      inside ? insteadOf(place, before) : undefined,
      `From now on, Publish uploads ${what} to that address, except hidden files. Nothing is uploaded yet.`,
      place.installers &&
        `Your friends run these on their own computers, and Hub doesn't check them. The folder has these now: ${names.map(fileNamed).join(", ")}.`,
      unsure &&
        `Something may be missing there. ${fileNamed(unsure.path)} mentions ${fileNamed(unsure.file)}, and a browser may look for that at the top of your website instead of in this project. Try it yourself before you send the link.`,
      ...aroundIt(place, there, before),
    ),
    yes: "Use this",
  };
}

const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0);
const limitMb = (bytes: number) => `${bytes / 1024 / 1024} MB`;
export const publishStops: Record<PublishStop, string> = {
  cancelled: "Nothing was changed.",
  nokey: "Save a publishing key first.",
  noclip: "There's no publishing key on the clipboard. Copy one from the admin page and try again.",
  unsealed: "Hub can't store a key securely on this computer, so it won't save one.",
  unsaved: "Hub couldn't save that. Try again.",
  uncleared:
    "The key is saved, but Hub couldn't clear the clipboard. Copy something else so the key doesn't stay on it.",
  refused: "Your website no longer accepts this key. Make a new one on the admin page.",
  offline: "Hub can't reach your website. Check your connection and try again.",
  site: "Something went wrong on your website. Try again in a few minutes.",
  declined: "Your website didn't accept this. It may need an update first.",
  nolinks: "Your website can't show download links yet. It needs an update first.",
  replaced:
    "Something else was published there in the meantime. Take a look at it, then try again.",
  unset: "The owner hasn't chosen what to publish yet.",
  name: "Use lowercase letters, numbers and single hyphens, such as my-boat. A few names, such as admin, are reserved.",
  taken: "Another project in Hub already uses this address. Choose a different one.",
  link: "Enter the full web address of the download, such as https://example.com/my-game. It has to be on a website your friends can open, start with https:// and have no user name or password in it.",
  ownsite:
    "That address is on your own website. Enter the address on the other website, where people download it.",
  otherlink:
    "It's online, but the download link on your website isn't the one you chose. Check it before you share the project.",
  missing: "The file or folder you chose is gone. Build the project again, or choose another one.",
  noindex:
    "There's no index.html or installer, such as a .dmg or .exe, directly in this folder. Choose the one with the finished pages or the installers.",
  installers: `You can publish up to ${publishLimits.installers} installers at a time. Take the old ones out of the folder.`,
  mixed:
    "There are other files in the folder with the installers. Put the installers in a separate folder.",
  switched:
    "This folder used to have pages and now has installers, or the other way around. If that's right, choose it again.",
  changed:
    "Something about publishing this project changed in the meantime, so nothing was saved. Try again.",
  card: "The title, description or cover has changed. Look at what friends will see, then press Publish again.",
  picture:
    "It's online, but Hub couldn't send the cover. Press Publish to try again. If that doesn't help, choose the cover again.",
  source:
    "This looks like the project's source code. Choose the folder with the finished pages, often called dist or build.",
  rooted:
    'This looks for its files at the top of your website, and they won\'t be there. Build the project with relative addresses, such as assets/app.js instead of /assets/app.js. In Vite, set base to "./".',
  unsafe:
    "Hub can't publish this. Its name has a character that isn't allowed, possibly an invisible one, or it's a link to somewhere else.",
  private: "This looks like a key or a password, so Hub won't publish it. Take it out first.",
  many: `This folder has more than ${publishLimits.files.toLocaleString("en")} files in it, so it may be the wrong one.`,
  large: `That's too large. A file can be up to ${limitMb(publishLimits.file)}, and a project up to ${limitMb(publishLimits.project)}.`,
  empty: "There's nothing to publish in this folder.",
  moved: "The files changed while Hub was reading them. Try again once they've stopped changing.",
  slow: "Hub couldn't read the files in time. The disk or the network may be slow. Try again, or choose another folder.",
  busy: "Hub is still publishing something else. Try again when that's done.",
  stopped: "The upload was stopped. What was online before is still online.",
  unsure:
    "Your website didn't respond at the last step, so the new version may already be online. Publish again to make sure.",
  gone: "This project is no longer in Hub.",
};
export const stopLine = ({ stopped, about }: Pick<PublishingState, "stopped" | "about">) =>
  stopped && `${publishStops[stopped]}${about ? ` (${about})` : ""}`;

const day = (at: string, now?: number) => dayOf(Date.parse(at), now === undefined ? {} : { now });
const byWhom = (by: string | null) => (by === null ? "" : by === "Owner" ? " by you" : ` by ${by}`);
/** Whether what is chosen here is what is online, in a few words. */
function sinceLine({ place, online, changed, apart, newCard }: PublishingState) {
  if (changed === undefined) return undefined;
  const link = place?.kind === "link";
  if (!changed) {
    // Of a website from before nobody knows whether it has the rest.
    if (newCard === false) return "Nothing has changed since.";
    return link ? "The download link hasn't changed since." : "Your files haven't changed since.";
  }
  if (link !== !!online?.elsewhere)
    return apart
      ? "Something else is chosen on this computer."
      : "You've chosen something else to publish since.";
  if (link)
    return apart
      ? "This computer has a different download link."
      : "You've changed the download link since.";
  return apart
    ? "The files on this computer are a different version."
    : "Your files have changed since.";
}
/** How the project stands on the site, in one or two short sentences. */
export function onlineLine(state: PublishingState, now?: number) {
  const { online } = state;
  if (online === undefined) return undefined;
  if (!online) return "Not published yet.";
  return [`Published ${day(online.at, now)}${byWhom(online.by)}.`, sinceLine(state)]
    .filter(Boolean)
    .join(" ");
}
/** What the list of projects there doesn't show yet (PH-191). */
export const cardLine = ({ newCard }: PublishingState) =>
  newCard ? "Your website doesn't have the latest title, cover or description yet." : undefined;
/** What Hub knows of its link. Without one it can still be open from the website's list of projects. */
export function sharedLine({ online }: PublishingState) {
  if (!online) return undefined;
  if (online.shared === "on") return "Anyone with the link can open it.";
  return online.shared === "off" ? "Its own link is stopped." : "It has no link of its own.";
}
/** What became of an upload after its window was closed. Undefined for one that Hub lost track of. */
export function overLine(title: string, ended: PublishingState["ended"]) {
  if (!ended)
    return `Hub lost track of publishing ${titled(title)}. Choose Publish… to see whether it's online.`;
  if (ended.stopped === "gone")
    return `${titled(title)} isn't in Hub any more, so Hub stopped publishing it. What is on your website stays there.`;
  return ended.stopped
    ? `Publishing ${titled(title)}: ${stopLine(ended)}`
    : `${titled(title)} is published.`;
}
/**
 * Why the last try came to nothing, for who opens the window after it. It isn't said of one that the
 * owner stopped, or once the website has all there is here.
 */
export function lastLine({ ended, stopped, sending, changed, newCard, place }: PublishingState) {
  if (!place || !ended?.stopped || ended.stopped === "stopped" || stopped || sending)
    return undefined;
  if (changed === false && !newCard) return undefined;
  return `Last try: ${stopLine(ended)}`;
}
/** The download link on the website, where that is another one than the chosen one. */
export const otherLink = ({ online, place }: PublishingState) =>
  online?.elsewhere && !(place?.kind === "link" && place.url === online.elsewhere)
    ? online.elsewhere
    : undefined;
export function sendingLine({ sending, place }: Pick<PublishingState, "sending" | "place">) {
  if (!sending) return undefined;
  if (place?.kind === "link") return "Publishing…";
  const { sent, total } = sending;
  return total ? `Uploading ${mb(sent)} of ${mb(total)} MB…` : "Reading the files…";
}

/** Why an agent can't publish. */
export const notYours =
  "Only the owner publishes this project, or the coordinator they chose by name while it may approve all finished work in it. Ask the owner. You can still suggest what to publish, with suggest.";
/** Why nothing came of a suggestion, where an agent has to do something else than the owner. */
export const suggestStops = {
  nokey:
    "This computer has no publishing key. Ask the owner to save one in Settings, under Publishing, and then suggest it again.",
  outside:
    "Hub only takes a folder or file inside a folder that is linked to this project. Link the project's folder with manageLocation first, or ask the owner to choose this one with Publish… at the top of the project.",
  html: "Only an .html or .htm file can be published by itself. For anything else suggest its folder.",
  waiting: "A suggestion for this project is still waiting for the owner. Wait for their answer.",
  path: "This path has an invisible character or several spaces in a row, so the owner couldn't tell for sure which folder it is. Rename it, or ask the owner to choose it with Publish… at the top of the project.",
  busy: "This project is being published right now. Suggest it again once that's done.",
  changed:
    "Something about publishing this project changed while your suggestion waited, so nothing came of it. Ask the owner before you suggest it again.",
};
/** Nobody has said yet what to publish. An agent can suggest it. */
export const unsetSays =
  "The owner hasn't chosen what to publish yet. Suggest it with suggest: its kind, the full path of the finished folder or HTML file, or for a link the url where people download it, and the name for its address. The owner answers in their Inbox.";
/** What an agent reads once the owner has said yes. `may` says whether it can publish it itself. */
export const suggestedSays = (place: PublishedPlace, asked: boolean, may: boolean) =>
  `${asked ? "The owner said yes" : "The owner had already chosen this, so Hub didn't ask again"}. ${addressOf(place)} is where this goes. Nothing new is online yet. ${may ? "Publish it with publish once the work is Done." : "Only the owner can publish it, with Publish… at the top of the project."}`;
/** What an agent reads of how a project stands. */
export function publishedSays(state: PublishingState) {
  const { place, online, changed, sending, stopped } = state;
  const link = place?.kind === "link";
  return {
    ...(place ? { address: addressOf(place) } : {}),
    ...(online?.elsewhere ? { downloadsFrom: online.elsewhere } : {}),
    ...(link && online?.elsewhere !== place.url ? { chosenLink: place.url } : {}),
    ...(online === undefined
      ? {}
      : {
          online: online && {
            ...{ at: online.at, by: online.by ?? "unknown", link: online.shared },
          },
        }),
    ...(changed === undefined
      ? {}
      : { [link ? "linkChangedSince" : "filesChangedSince"]: changed }),
    ...(sending ? { uploading: sending } : {}),
    says:
      stopLine(state) ??
      (sending
        ? "Hub is still uploading. Ask again with check: true to hear when it is done. Don't say that it is published before that."
        : [
            onlineLine(state),
            sharedLine(state),
            cardLine(state),
            state.newCard && "Only the owner's own Publish sends the cover and description.",
            lastLine(state),
          ]
            .filter(Boolean)
            .join(" ")),
    ...(stopped ? { stopped } : {}),
  };
}
