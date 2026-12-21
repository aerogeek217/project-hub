import { z } from "zod";
import { availability } from "./locations";

/**
 * Docs from linked folders (ADR 0044, B66). Electron main reads Markdown from a
 * project's linked locations into an index held in memory only. The renderer
 * never sends a path: it names a project, a document by its opaque ID, or a
 * search query. Not a client method, so agents cannot read files through Hub.
 */
export const docLimits = {
  /** Documents listed per project. */
  documents: 300,
  /** Folders listed per project, across its locations. */
  folders: 500,
  /** Entries read from one folder listing. */
  entries: 2000,
  /** Folders below the location root that a docs folder may reach: docs/a/b/c/x.md is in. */
  docDepth: 4,
  /** Folders below the location root a README may sit in: packages/core/README.md is in. */
  readmeDepth: 2,
  /** Bytes read from each document for its title and headings. */
  headBytes: 64 * 1024,
  /** Bytes read per project for titles and headings. */
  projectBytes: 16 * 1024 * 1024,
  /** The largest document Hub will show. */
  showBytes: 256 * 1024,
  /** Headings kept per document, and characters kept per heading or title. */
  headings: 32,
  headingLength: 120,
  /** Time one project's index may take before the rest is left out. */
  milliseconds: 20_000,
  /** Left-out names kept per location. */
  refused: 50,
} as const;
export type DocLimits = { [K in keyof typeof docLimits]: number };

/** The start of a SHA-256 over the location ID and relative path: stable, and reveals nothing. */
export const docId = z.string().regex(/^[a-f0-9]{32}$/);
const projectId = z.string().min(1).max(200);
const text = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((s) => !/[\p{Cc}\p{Cf}]/u.test(s), "No control or format characters");

/** The longest path inside a linked folder an index holds. A longer one is left out. */
export const docPathLength = 1024;

/**
 * A document's path inside its linked folder, `/`-separated, for display and
 * grouping only. Never absolute, never `.` or `..`, never sent back by the renderer.
 */
export const docPath = z
  .string()
  .min(1)
  .max(docPathLength)
  .refine(
    (s) =>
      !/[\p{Cc}\p{Cf}\\:]/u.test(s) &&
      s.split("/").every((part) => part !== "" && part !== "." && part !== ".."),
    "A relative path inside the linked folder",
  );

export const docEntry = z.strictObject({
  id: docId,
  locationId: z.uuid(),
  path: docPath,
  /** The first level-one heading, else the file name without its extension. */
  title: text(docLimits.headingLength),
  /** Headings after the title, in order. Empty when the project's byte budget ran out first. */
  headings: text(docLimits.headingLength).array().max(docLimits.headings),
  size: z.number().int().nonnegative(),
  modifiedAt: z.number().nonnegative(),
  /** Larger than Hub will show; listed, never read for display. */
  tooLarge: z.literal(true).optional(),
});
export type DocEntry = z.infer<typeof docEntry>;

/** Why a name was left out: a link or junction, not a plain file, an odd name, another device, or unreadable. */
export const docRefusal = z.enum(["link", "not-plain", "name", "other-device", "unreadable"]);
export type DocRefusal = z.infer<typeof docRefusal>;

/**
 * A location's state: the location check's own words, `slow` when the time
 * limit ran out, or `synced` when it sits in a cloud-synced folder and this
 * build was not the owner opening Docs, so it was not read.
 */
export const docState = z.enum([...availability.options, "slow", "synced"]);
export type DocState = z.infer<typeof docState>;

export const docLocation = z.strictObject({
  locationId: z.uuid(),
  state: docState,
  /** The sync service the folder sits in, for the note that reading can download files. */
  synced: z.string().max(40).optional(),
  /** Names left out, with control and format characters replaced. */
  refused: z
    .strictObject({
      path: z
        .string()
        .min(1)
        .max(docPathLength)
        .refine((s) => !/[\p{Cc}\p{Cf}]/u.test(s)),
      reason: docRefusal,
    })
    .array()
    .max(docLimits.refused),
  limited: z.boolean(),
});
export type DocLocation = z.infer<typeof docLocation>;

export const docsIndex = z.strictObject({
  projectId,
  builtAt: z.number().int().nonnegative(),
  locations: docLocation.array().max(64),
  docs: docEntry.array().max(docLimits.documents),
  /** A count, byte or time limit left documents out, or listed them without headings. */
  limited: z.boolean(),
});
export type DocsIndex = z.infer<typeof docsIndex>;

export const docQuery = z.string().trim().min(3).max(240);
export const docsRequest = z.discriminatedUnion("type", [
  /**
   * Index this project and return it: the one request that reads a project's
   * folders on purpose, sent when the owner opens Docs. A cached index from this
   * session may answer instead; `refresh` asks for a fresh read.
   */
  z.strictObject({ type: z.literal("list"), projectId, refresh: z.boolean().optional() }),
  /** One document, by an ID from that project's index. */
  z.strictObject({ type: z.literal("read"), projectId, id: docId }),
  /**
   * Search the projects indexed this session. `projectId` names the project open
   * now, which may be indexed for this search, skipping cloud-synced locations.
   * No other project is read: a search never scans every project (B66).
   */
  z.strictObject({ type: z.literal("search"), query: docQuery, projectId: projectId.optional() }),
]);
export type DocsRequest = z.infer<typeof docsRequest>;

export const docHit = z.strictObject({
  projectId,
  id: docId,
  title: text(docLimits.headingLength),
  path: docPath,
  /** The heading that matched, when the title and path did not. */
  heading: text(docLimits.headingLength).optional(),
});
export type DocHit = z.infer<typeof docHit>;

export const docText = z.strictObject({
  id: docId,
  text: z.string().max(docLimits.showBytes),
  size: z.number().int().nonnegative(),
  modifiedAt: z.number().nonnegative(),
});
/** Why a document was not read: gone, now too large, its location unavailable, or now a link or not a plain file. */
export const docProblem = z.enum(["gone", "too-large", "unavailable", "refused"]);
export type DocProblem = z.infer<typeof docProblem>;

export const docsResult = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("list"), index: docsIndex }),
  z
    .strictObject({
      type: z.literal("read"),
      doc: docText.optional(),
      problem: docProblem.optional(),
    })
    .refine((r) => !r.doc !== !r.problem, "A document or a problem"),
  z.strictObject({
    type: z.literal("search"),
    hits: docHit.array().max(8),
    /** How many projects' indexes were searched. */
    searched: z.number().int().nonnegative(),
  }),
]);
export type DocsResult = z.infer<typeof docsResult>;
