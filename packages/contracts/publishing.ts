import { z } from "zod";

/**
 * Publishing a project's finished files to the owner's own site (PH-113, ADR 0201). The site is told
 * by the key that the owner saved, so nothing here names one.
 */

export const publishLimits = {
  files: 2000,
  /** Of one file and of all of them, in bytes. The site has the same. */
  file: 200 * 1024 * 1024,
  project: 500 * 1024 * 1024,
  path: 500,
  /** As much of a file is searched for addresses. More would take too long. */
  text: 16 * 1024 * 1024,
  /** In a folder that has nothing else. */
  installers: 10,
  piece: 1024 * 1024,
  /** Of all files together: the last piece of each may be a small one. */
  pieces: 2500,
  /** Of the title and the line about a project that friends see, in characters. The site has the same. */
  title: 160,
  about: 240,
  /** Of the address of a download on another website, in characters. The site has the same. */
  link: 2000,
} as const;

const projectId = z.string().min(1).max(200);
const time = z.number().int().nonnegative().max(8.64e15);
const sha = z.string().regex(/^[0-9a-f]{64}$/);
/** The last part of the project's address: `boat` for example.org/projects/boat. */
export const siteName = z
  .string()
  .max(42)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const domain = z
  .string()
  .max(200)
  .regex(/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/);

/** What the site says of one project. It never gives a link, only whether there is one. */
export const siteProject = z.object({
  name: siteName,
  title: z.string().max(200),
  at: z.iso.datetime(),
  by: z.string().max(80).nullable(),
  /** Of the files that are online, by what the site has checked itself. */
  digest: sha.nullable(),
  /** Friends with the link can open it, the owner has stopped the link, or none was made yet. */
  shared: z.enum(["on", "off", "none"]),
  /**
   * The text and the picture that Hub sent for the list of projects (PH-191): one line, and the
   * fingerprint of a JPEG. A website from before has neither.
   */
  about: z.string().max(1000).optional(),
  picture: sha.nullable().optional(),
  /**
   * Where friends download it, if it has no files there (PH-200): the address of another website. A
   * website from before never says it.
   */
  elsewhere: z.string().max(publishLimits.link).nullable().optional(),
});
export type SiteProject = z.infer<typeof siteProject>;
export const siteProjects = z.object({ projects: siteProject.array().max(1000) });
export const siteBegun = z.object({
  version: z.uuid(),
  /** The pieces to send, each by the fingerprint of its content. */
  missing: sha.array().max(publishLimits.pieces),
  piece: z.literal(publishLimits.piece),
});
export const siteFinished = z.object({ project: siteProject });

/** The sealed key in the profile, for one site. */
export const siteKeyFile = z.strictObject({
  version: z.literal(1),
  domain,
  sealed: z.base64().min(1).max(16384),
  savedAt: time,
});
export type SiteKeyFile = z.infer<typeof siteKeyFile>;
/** Files on this computer, which go to the owner's site. */
export const publishedFiles = z.strictObject({
  domain,
  name: siteName,
  kind: z.enum(["folder", "file"]),
  path: z.string().min(1).max(32767),
  /** The folder had nothing but installers when the owner picked it, and has to stay that way. */
  installers: z.literal(true).optional(),
});
export type PublishedFiles = z.infer<typeof publishedFiles>;
/** A download on another website, for a project that the owner's own can't hold (PH-200). */
export const publishedLink = z.strictObject({
  domain,
  name: siteName,
  kind: z.literal("link"),
  /** As `downloadAt` in core writes it, so that what the site gives back can be compared. */
  url: z.string().min(1).max(publishLimits.link),
});
export type PublishedLink = z.infer<typeof publishedLink>;
/** What the owner chose to publish of each project, on this computer, and its name. */
export const publishedPlace = z.discriminatedUnion("kind", [publishedFiles, publishedLink]);
export type PublishedPlace = z.infer<typeof publishedPlace>;
export const publishedPlaces = z.strictObject({
  version: z.literal(1),
  projects: z.record(z.string().min(1).max(128), publishedPlace),
});
/** The same as it is kept: sealed, so that only Hub can say what the owner picked. */
export const placesFile = z.strictObject({ version: z.literal(1), sealed: z.base64().min(1) });
/**
 * The version of each project that this computer had while it was online, and at which address. With
 * another one online, Hub can't say whose files are newer. Of a link it is the fingerprint of the
 * address it leads to.
 */
export const publishedVersions = z.strictObject({
  version: z.literal(1),
  projects: z.record(
    z.string().min(1).max(128),
    z.strictObject({ domain, name: siteName, digest: sha }),
  ),
});

/** Why nothing came of it, or not all of it. */
export const publishStop = z.enum([
  "cancelled",
  /** About the key: none saved, none on the clipboard, or this computer can't seal or save one. */
  "nokey",
  "noclip",
  "unsealed",
  "unsaved",
  "uncleared",
  "refused",
  /** About the site. */
  "offline",
  "site",
  /** The site answered that it doesn't take this. */
  "declined",
  /** It doesn't know links to other websites yet. */
  "nolinks",
  "replaced",
  /** About what is chosen. */
  "unset",
  "name",
  "taken",
  /** This can't be the address of a download, or it is one on the owner's own site. */
  "link",
  "ownsite",
  /** It is online, and the site says it leads to another address than the owner chose. */
  "otherlink",
  "missing",
  "noindex",
  "installers",
  "mixed",
  "switched",
  /** Something else was chosen while an agent's suggestion waited. */
  "changed",
  /** The title, description or cover isn't what the owner saw any more, or the cover couldn't be sent. */
  "card",
  "picture",
  "source",
  /** A file is asked for at the top of the site, and the project isn't there. */
  "rooted",
  "unsafe",
  "private",
  "many",
  "large",
  "empty",
  "moved",
  /** Reading them took too long. */
  "slow",
  /** About the moment. */
  "busy",
  "stopped",
  "unsure",
  "gone",
]);
export type PublishStop = z.infer<typeof publishStop>;

/** What friends see of a project in the list on the website: its title, a line of text, and the cover by its fingerprint. */
export const publishCard = z.strictObject({
  title: z.string().max(publishLimits.title),
  about: z.string().max(publishLimits.about),
  cover: sha.nullable(),
});
export type PublishCard = z.infer<typeof publishCard>;
/** The same as the page showed it. With `hidden` it couldn't show the cover, so that one isn't sent. */
export const shownCard = publishCard.extend({ hidden: z.literal(true).optional() });
export type ShownCard = z.infer<typeof shownCard>;
/**
 * How a project stands on the website: online, online while Publish would send something newer from
 * this computer, or not at all.
 */
export const publishStand = z.enum(["online", "behind", "none"]);
export type PublishStand = z.infer<typeof publishStand>;
export const publishingRequest = z.discriminatedUnion("type", [
  /** What this computer knows. Sends nothing. */
  z.strictObject({ type: z.literal("status"), projectId: projectId.optional() }),
  /**
   * How the projects stand on the site, for their tiles (PH-192). It asks the site, once a minute at
   * most. `files` then also starts to read the files here, to see whether the site has older ones.
   * `more` waits until Hub has learned something from that, and `known` waits for nothing. Neither
   * asks the site or starts to read.
   */
  z.strictObject({
    type: z.literal("projects"),
    projectId: projectId.optional(),
    step: z.enum(["files", "more", "known"]).optional(),
  }),
  /** Asks the site how the project stands, and compares it with the files here. */
  z.strictObject({ type: z.literal("look"), projectId }),
  /** Asks the owner, then takes the key from the clipboard and seals it. */
  z.strictObject({ type: z.literal("saveKey"), projectId: projectId.optional() }),
  z.strictObject({ type: z.literal("removeKey"), projectId: projectId.optional() }),
  /** The owner picks what to publish in the system's own window, and says yes to its address. */
  z.strictObject({
    type: z.literal("choose"),
    projectId,
    kind: publishedFiles.shape.kind,
    name: z.string().max(100),
  }),
  /** The owner typed where friends download it, and says yes to the whole address in the system's window. */
  z.strictObject({
    type: z.literal("link"),
    projectId,
    url: z.string().max(4 * publishLimits.link),
    name: z.string().max(100),
  }),
  /** Forgets what was picked. What is online stays. */
  z.strictObject({ type: z.literal("forget"), projectId }),
  /** `card` is what the page showed of the project. Without it neither cover nor description is sent. */
  z.strictObject({ type: z.literal("publish"), projectId, card: shownCard.optional() }),
  /** Ends the upload that is going on. What is online stays as it was. */
  z.strictObject({ type: z.literal("stop"), projectId }),
]);
export type PublishingRequest = z.infer<typeof publishingRequest>;

const suggestedName = z
  .string()
  .max(100)
  .describe("The last part of the web address: lowercase letters, numbers and single hyphens.");
/** What an agent thinks should be published. It counts only once the owner has said yes (PH-189). */
export const publishSuggestion = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: publishedFiles.shape.kind.describe(
      "folder: finished pages with an index.html, or nothing but installers. file: one HTML file.",
    ),
    path: publishedFiles.shape.path.describe(
      "The full path, in a folder that is linked to this project.",
    ),
    name: suggestedName,
  }),
  z.strictObject({
    kind: z
      .literal("link")
      .describe("A download on another website, for a project that the owner's own can't hold."),
    url: z
      .string()
      .max(publishLimits.link)
      .describe("Where friends download it: the whole address, starting with https://"),
    name: suggestedName,
  }),
]);
export type PublishSuggestion = z.infer<typeof publishSuggestion>;
/**
 * What an agent asks: to put the project online as the owner set it up, or with `check` only how it
 * stands. With `suggest` it asks the owner to set it up in a certain way, and nothing goes online.
 */
export const publishCall = z
  .strictObject({
    projectId,
    check: z.boolean().optional(),
    suggest: publishSuggestion.optional(),
  })
  .refine(({ check, suggest }) => !(check && suggest), "Use check or suggest, not both.");

export const publishingState = z.strictObject({
  /** This computer can seal a key. */
  secure: z.boolean(),
  /** The site of the saved key, or null where there is none. */
  domain: domain.nullable(),
  /** What the owner picked for this project here. */
  place: publishedPlace.optional(),
  /** What the site said last. Null when it has no such project, and left out when it wasn't asked. */
  online: siteProject.nullable().optional(),
  /** Whether the files here are other ones than those online. Left out where that isn't known. */
  changed: z.boolean().optional(),
  /** They are, and this computer never had those online. So nobody can say which ones are newer. */
  apart: z.literal(true).optional(),
  /** Whether the title, the text or the picture is another one than the website has. Left out as above. */
  newCard: z.boolean().optional(),
  /**
   * How each project stands on the site. Only for who asked for them. It is left out where nobody can
   * say, and so is each project that this computer can't tell about.
   */
  published: z.record(projectId, publishStand).optional(),
  /** Hub still reads files for that, so there is more to come. */
  reading: z.literal(true).optional(),
  /** An upload of this project that is going on, in bytes. */
  sending: z.strictObject({ sent: time, total: time }).optional(),
  /** What came of the last upload of this project in this run: online, unless it says what went wrong. */
  ended: z
    .strictObject({
      stopped: publishStop.optional(),
      about: z.string().max(publishLimits.path).optional(),
    })
    .optional(),
  stopped: publishStop.optional(),
  /** The file the last stop is about, as a path inside what was picked, and what it asks for. */
  about: z.string().max(publishLimits.path).optional(),
});
export type PublishingState = z.infer<typeof publishingState>;
