import type { Project } from "../contracts";
import { evaluationLimits, type ImageProblem } from "../contracts/evaluation";
import type { KeepProblem, PictureProblem, ReportProblem } from "../contracts/pictures";
import { type Image, inert, type Kept, textLimits } from "../contracts/requests";
import type { Item } from "../contracts/work";
import { type ImageReference, imageNameRule, nameOf } from "./evaluation";
import { clip } from "./index";
import { folderKey, itemNumbers, prefixesOf } from "./keys";
import {
  drawsNothing,
  isCheck,
  isSpot,
  quoted,
  type Request,
  requests,
  spotDays,
  spotUntil,
} from "./requests";
import { agentTasks, ownerOf, perProject, takenIn } from "./tiers";

/**
 * Images on requests (ADR 0044, B61): how an agent names them, how they pair
 * up, which files a catalog's requests still need, and which the owner kept.
 * Beside them the pictures the owner adds to a bug (ADR 0063, B64), which Hub names.
 * Pure, and free of work.ts, which applies these rules inside its writes. The
 * window uses it too, so nothing here may reach Node or a folder.
 */

/** What an agent says of an image: its file name, and its side and label if it has them. */
export type NamedImage = {
  name: string;
  side?: "before" | "after" | undefined;
  pair?: string | undefined;
};

/** An image's label as Hub records it: trimmed, and none when it shows nothing. */
const labelOf = ({ pair = "" }: NamedImage) => (drawsNothing(pair) ? undefined : pair.trim());
/**
 * What a request records of an image an agent named: its own words for it, with
 * the folder Hub supplies and the digest of the bytes Hub read. Only for names
 * `imagesWrong` has nothing against.
 */
export function imageOf(named: NamedImage, folder: string, digest: string): Image {
  const pair = labelOf(named);
  return {
    folder,
    name: named.name,
    digest,
    ...(named.side ? { side: named.side } : {}),
    ...(pair ? { pair } : {}),
  };
}

/**
 * What Hub makes of the owner's pictures before it writes them: PNG or JPEG, since the window
 * saves each one anew as one of those, and small enough to keep (B64).
 */
export const reportLimits = { ...evaluationLimits, bytes: evaluationLimits.keepBytes };
/**
 * What the window takes from the owner before that. It makes any picture smaller that has to be,
 * so these only guard its memory: a pixel takes 4 bytes once decoded, so this many take 256 MiB,
 * and what phones call 64 megapixels is just below that. A longer side can't be drawn for certain.
 */
export const givenLimits = {
  bytes: 32 * 1024 * 1024,
  side: evaluationLimits.side,
  pixels: 2 ** 26,
  // Many phones add a film or a second picture, and some screenshot tools leave an old one behind.
  after: true,
} as const;
const reportEndings = { png: "png", jpeg: "jpg" } as const;
export type ReportType = keyof typeof reportEndings;
/** The name of the owner's picture at place `at` of a bug, such as `PS-report-1a2b3c4d-1.png` (B64). */
const reportName = (folder: string, id: string, at: number, type: ReportType) =>
  `${folder}-report-${id.slice(0, 8)}-${at + 1}.${reportEndings[type]}`;
/** How such a name starts in a project without a key, whose folder is named by its ID. */
const unkeyedReport = /^project-[a-z0-9]{1,8}-report-/;
/** What the history records of the owner's pictures of a bug with this ID, in their order (B64). */
export function reportPictures(
  p: Pick<Project, "id" | "key">,
  id: string,
  pictures: readonly { type: ReportType; digest: string }[],
): Image[] {
  const folder = folderKey(p);
  return pictures.map(({ type, digest }, at) => ({
    folder,
    name: reportName(folder, id, at, type),
    digest,
  }));
}
/** Whether these are what Hub calls the pictures of that bug, and nothing else about them is said (B64). */
export function namedByHub(
  p: Pick<Project, "id" | "key">,
  id: string,
  images: readonly Image[],
): boolean {
  const folder = folderKey(p);
  return images.every(
    (image, at) =>
      image.folder === folder &&
      !image.side &&
      !image.pair &&
      (["png", "jpeg"] as const).some((type) => image.name === reportName(folder, id, at, type)),
  );
}

/** Images shown together, by their place in the list: a before and an after, or one on its own. */
export type ImageGroup = { label?: string; before?: number; after?: number; one?: number };
/** Labels compare as names do, so a pair's two halves need not match in case. */
const pairOf = (image: NamedImage) => nameOf(labelOf(image) ?? "");
/**
 * One before and one after with the same label, or with none, are a pair. An
 * image without a side stands alone, and its label is its caption. Groups come
 * in the order first named, and every image is in one.
 */
export function imageGroups(images: readonly NamedImage[]): ImageGroup[] {
  const groups: ImageGroup[] = [];
  const pairs = new Map<string, ImageGroup>();
  images.forEach((image, i) => {
    const text = labelOf(image);
    const label = text ? { label: text } : {};
    if (!image.side) {
      groups.push({ ...label, one: i });
      return;
    }
    let group = pairs.get(pairOf(image));
    // A side already taken starts another group. `imagesWrong` refuses it before it is written.
    if (!group || group[image.side] !== undefined) {
      group = { ...label };
      groups.push(group);
      pairs.set(pairOf(image), group);
    }
    group[image.side] = i;
  });
  return groups;
}

/**
 * The keys an image's name may start with when it is sent for an item: all
 * agents on a project save in one folder, so a picture is named for its item,
 * and only one session holds an item. Its own key, now or earlier; for a
 * question also that of the owner's work it lands on. None, and so no rule, in
 * a project without a key, and for a review of an agent's own task, which takes
 * no images at all.
 */
export function imageKeys(
  p: Project,
  operation: "review" | "decide",
  id: string,
  items: ReadonlyMap<string, Item>,
): string[] {
  const item = items.get(id);
  const agent = agentTasks(p);
  if (!item || (operation === "review" && agent.has(id))) return [];
  const numbers = itemNumbers(p);
  const on = operation === "decide" ? [id, ownerOf(item, items, agent).id] : [id];
  return [...new Set(on)].flatMap((one) => {
    const n = numbers.get(one);
    return n ? prefixesOf(p).map((prefix) => `${prefix}-${n}`) : [];
  });
}
/** The name to use instead: the item's key in front, in place of another item's, within the length Hub takes. */
function renamed(name: string, keys: readonly string[]) {
  const [key = ""] = keys;
  const prefixes = keys.map((k) => k.split("-")[0]);
  const other = /^([A-Za-z][A-Za-z0-9]*)-[0-9]+-(?=[^.])/.exec(name);
  const own =
    other && prefixes.includes(other[1]?.toUpperCase()) ? name.slice(other[0].length) : name;
  const at = own.lastIndexOf(".");
  const room = evaluationLimits.nameLength - key.length - 1 - (own.length - at);
  return `${key}-${clip(own.slice(0, at), room)}${own.slice(at)}`;
}

/** An agent's text in a reason: quoted, with characters that draw nothing made visible. */
const said = (text: string) =>
  quoted(text.replace(/[\p{Cc}\p{Cf}\u{E0000}-\u{E007F}]/gu, "\uFFFD"));
/**
 * Why these can't be named, in words for the agent, or undefined when they can:
 * every reason, each once. Looks at the names and labels only, never at the disk.
 * `keys` are those a name may start with (`imageKeys`). With none any name will do,
 * but for one Hub gives the owner's own pictures. Where a name starts with an item's
 * key, such as PS-41, it can't be one of those (B64).
 */
export function imagesWrong(
  images: readonly NamedImage[],
  keys: readonly string[] = [],
): string | undefined {
  const reasons = new Set<string>();
  const names = new Set<string>();
  const [key] = keys;
  for (const image of images) {
    const { name } = image;
    if (/[/\\]/.test(name))
      reasons.add(
        `Give each image's file name only, such as ${key ?? "PS-12"}-after.png, not its path.`,
      );
    // The contract trims, which would name another file.
    else if (name !== name.trim())
      reasons.add(`${said(name)} starts or ends with a space. Save it under a name without one.`);
    else if (!inert(name) || !imageNameRule(name))
      reasons.add(
        `${said(name)} isn't a name Hub takes. Use a plain name of up to ${evaluationLimits.nameLength} characters ending in .png, .jpg, .jpeg or .webp.`,
      );
    else if (key && !keys.some((k) => nameOf(name).startsWith(nameOf(`${k}-`))))
      reasons.add(
        `${said(name)} must start with ${key}-, the key of the item it is for, because other agents save here too. Save it as ${renamed(name, keys)}.`,
      );
    else if (!key && unkeyedReport.test(nameOf(name)))
      reasons.add(
        `${said(name)} is a name Hub gives the owner's own pictures. Save yours under another one.`,
      );
    else if (names.has(nameOf(name))) reasons.add(`${said(name)} is named twice.`);
    names.add(nameOf(name));
    const label = labelOf(image) ?? "";
    if (label.length > textLimits.label)
      reasons.add(
        `${said(label)} is too long for a label. Keep pair to ${textLimits.label} characters.`,
      );
    else if (!inert(label) || /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(label))
      reasons.add(
        `${said(label)} holds a line break or a hidden character. Give pair as one line of plain text.`,
      );
  }
  const pairs = new Set<string>();
  for (const group of imageGroups(images)) {
    // The first of the group: in a second group with the same label, the one that is too many.
    const image = images[Math.min(group.before ?? Infinity, group.after ?? Infinity)];
    if (!image?.side) continue;
    if (pairs.has(pairOf(image)))
      reasons.add(
        `Two images are both the ${image.side}${group.label ? ` of ${said(group.label)}` : ", with no label"}. Give each pair its own label in pair.`,
      );
    pairs.add(pairOf(image));
  }
  return reasons.size ? [...reasons].join(" ") : undefined;
}

const problems: Record<ImageProblem, string> = {
  gone: "it isn't there",
  refused: "it's a link or not an ordinary file",
  "other-name":
    "that's another name for the file, such as a short one Windows makes; give the name the folder shows",
  "not-image": "it isn't a whole PNG, JPEG or WebP image, or it's animated",
  "too-large": `it's over ${evaluationLimits.bytes / 1024 ** 2} MB, ${evaluationLimits.pixels / 1e6} megapixels or ${evaluationLimits.side.toLocaleString("en-US")} pixels a side`,
  unreadable: "it couldn't be read, maybe because another program still has it open",
};
/**
 * Why a write was refused for its images, for the agent that named them.
 * `path` is the project's folder in `_hub`, which that agent may write to.
 */
export function imagesRefused(
  found: readonly { name: string; problem: ImageProblem }[],
  path: string,
) {
  const each = found.map(({ name, problem }) => `Hub can't use ${name}: ${problems[problem]}.`);
  return `${each.join(" ")} Nothing was recorded. Fix them in ${path} and send it again, or send it without them.`;
}

/** Why Hub gave up on its picture folder, in words for the agent: a disk that hangs, or a cleanup that does. */
export const lateWords =
  "Hub couldn't get to its picture folder in time: the disk may be slow, or a cleanup is still running.";
/**
 * Why Hub's picture folder can't be used, in words for the agent. None says where
 * the folder is or would be.
 */
export const folderWords = {
  "inside-project":
    "Hub's picture folder lies inside a folder linked to a project, so Hub doesn't use it. Describe what to look at in words.",
  refused:
    "A link or a file stands where Hub's picture folder belongs, so Hub doesn't use it. Describe what to look at in words.",
  unwritable: "Hub couldn't make its picture folder. Describe what to look at in words.",
} as const;

/** Every folder in `_hub` that is a project's own: by its current and earlier keys, and by its ID. */
export function imageFolders(p: Pick<Project, "id" | "key" | "history">) {
  return [...prefixesOf(p), folderKey({ id: p.id })];
}

/** The owner's pictures of the bugs they reported, by the bug's ID (B64). */
const reported = perProject(
  (p): ReadonlyMap<string, readonly Image[]> =>
    new Map(
      p.history.flatMap(({ work }) =>
        work?.type === "create" && work.images ? [[work.item.id, work.images]] : [],
      ),
    ),
);
/**
 * The pictures that go by an ID and the item they are about: a request's, or by an item's
 * own ID those the owner added when they reported it (B64). Undefined when it is neither.
 */
export function picturesOn(
  p: Project,
  id: string,
): { on: string; images: readonly Image[] } | undefined {
  const r = requests(p).get(id);
  if (r) return { on: r.on, images: r.raise.images ?? [] };
  const images = reported(p).get(id);
  return images && { on: id, images };
}
/**
 * Images by name, for an agent to open in the folder `images` gives: those of a request, or the
 * owner's of a bug they reported. One named before the project's key changed is in the folder of
 * the earlier key, which the image then names (B61).
 */
export function imagesNamed(p: Project, list: readonly Image[] | undefined) {
  if (!list?.length) return {};
  const current = folderKey(p);
  const images = list.map(({ name, side, pair, folder }) => ({
    name,
    ...(side ? { side } : {}),
    ...(pair ? { pair } : {}),
    ...(folder === current ? {} : { folder }),
  }));
  return {
    images,
    ...(images.some((i) => i.folder)
      ? {
          imagesNote:
            "An image with a folder is in the folder of that name, beside the one the images tool gives: the project had another key then.",
        }
      : {}),
  };
}
/**
 * When the work on an item ended, Done or put away, or never while it goes on. One that waits
 * in triage or is parked goes on, whatever its stage says. A merged one goes on for as long as
 * what it was merged into, and `checked` says when an item's last check ended, a spot check
 * included (B64).
 */
function endings(p: Project, checked: ReadonlyMap<string, number>) {
  const ended = new Map<string, number>();
  const merged = new Map<string, string>();
  for (const { at, work } of p.history) {
    if (!work || !("item" in work)) continue;
    const { id, stage, suggestion, into } = work.item;
    const over = suggestion === "dismissed" || (stage === "Done" && takenIn(work.item));
    if (!over) ended.delete(id);
    else if (!ended.has(id)) ended.set(id, Date.parse(at));
    if (into?.type === "item") merged.set(id, into.id);
    else merged.delete(id);
  }
  return (id: string) => {
    const seen = new Set<string>();
    let last = 0;
    for (let on: string | undefined = id; on !== undefined; on = merged.get(on)) {
      // Merges never go in a circle. If one did, nothing would say that it had ended.
      if (seen.has(on)) return Number.POSITIVE_INFINITY;
      seen.add(on);
      last = Math.max(last, ended.get(on) ?? Number.POSITIVE_INFINITY, checked.get(on) ?? 0);
    }
    return last;
  };
}

/**
 * Every image these projects name, for the cleanup, with the time it was last
 * needed, or none while it still is. A request needs its images until it is
 * settled. A check on an item needs all that were ever named there: with
 * two Reviews open the first settles the request that names them, and the last
 * hands them to the owner's Verify. A spot check needs them until it leaves the
 * owner's list, also when nobody has answered it by then: else one that the owner
 * ignores would keep them for ever (B63). A bug the owner reported needs its
 * pictures until the work on it has ended (`endings`), so also while it waits in
 * triage or is parked (B64).
 */
export function imageReferences(projects: readonly Project[]): ImageReference[] {
  const out: ImageReference[] = [];
  const add = (images: readonly Image[], at: number) => {
    for (const { folder, name } of images)
      out.push({ key: folder, name, ...(Number.isFinite(at) ? { resolvedAt: at } : {}) });
  };
  for (const p of projects) {
    const all = [...requests(p).values()];
    const settledAt = (r: (typeof all)[number]) =>
      r.resolution
        ? Date.parse(r.resolution.at)
        : isSpot(r)
          ? spotUntil(r)
          : Number.POSITIVE_INFINITY;
    /** When each item's last check was settled: never, while one is open. */
    const checked = new Map<string, number>();
    for (const r of all)
      if (isCheck(r)) checked.set(r.on, Math.max(checked.get(r.on) ?? 0, settledAt(r)));
    for (const r of all) add(r.raise.images ?? [], Math.max(settledAt(r), checked.get(r.on) ?? 0));
    const bugs = reported(p);
    if (!bugs.size) continue;
    const endedAt = endings(p, checked);
    for (const [id, images] of bugs) add(images, endedAt(id));
  }
  return out;
}

/**
 * The images recorded with a request when a write names the same ones again
 * under its ID, so a retry is answered from its first attempt without the disk,
 * also once the files have gone. Undefined for a new request, or other images.
 */
export function sentBefore(
  p: Project,
  requestId: string,
  images: readonly NamedImage[],
): Image[] | undefined {
  const recorded = requests(p).get(requestId)?.raise.images;
  const same = (a: NamedImage, b: NamedImage | undefined) =>
    a.name === b?.name && a.side === b.side && labelOf(a) === labelOf(b);
  return recorded?.length === images.length && images.every((image, i) => same(image, recorded[i]))
    ? recorded
    : undefined;
}

/**
 * The entries that say what a picture is: the one that named it, and the last one that kept it. Who
 * wrote them says on which computer its file is (B218).
 */
export function picturedIn(p: Project, request: string, image: Pick<Image, "folder" | "name">) {
  let named = requests(p).get(request)?.revision;
  let kept: number | undefined;
  for (const { revision, work } of p.history) {
    if (!work || !("item" in work)) continue;
    if (work.type === "create" && work.images && work.item.id === request) named = revision;
    const { kept: one } = work;
    if (one && placeOf(one.request, one) === placeOf(request, image)) kept = revision;
  }
  return { named, kept };
}

const placeOf = (request: string, { folder, name }: Pick<Image, "folder" | "name">) =>
  `${request}/${folder}/${name}`;
const allKept = perProject((p): ReadonlyMap<string, Kept> => {
  const out = new Map<string, Kept>();
  for (const { work } of p.history)
    if (work && "item" in work && work.kept)
      out.set(placeOf(work.kept.request, work.kept), work.kept);
  return out;
});
/** What the owner kept of an image a request names, or a bug they reported, or undefined. */
export function keptOf(p: Project, request: string, image: Pick<Image, "folder" | "name">) {
  return allKept(p).get(placeOf(request, image));
}

/* What the owner's screens say of a request's pictures. An agent's label or file name always stands in “ ”. */

export const mb = (bytes: number) => `${Math.ceil((bytes / 1024 ** 2) * 10) / 10} MB`;

/** Which picture it is: its side and label, or its file name when it has neither. */
export function pictureName(image: NamedImage) {
  const side = image.side && { before: "Before", after: "After" }[image.side];
  const label = labelOf(image) ?? (side ? undefined : image.name);
  return [side, label && quoted(label)].filter(Boolean).join(", ");
}
/** Its name with its size, once Hub knows it: what a canvas says to someone who can't see it. */
export const pictureText = (name: string, size?: Size) =>
  `${name}${size ? `, ${size.width} by ${size.height} pixels` : ""}`;
/** Every picture by its place in the list, in the order the groups show them: a before, then its after. */
export function pictureOrder(groups: readonly ImageGroup[]) {
  return groups.flatMap(({ before, after, one }) =>
    [before, after, one].filter((i) => i !== undefined),
  );
}
/**
 * How the groups stand on a page: a pair in a row of its own, under its label.
 * Pictures without a side that follow each other share a row, to be compared,
 * and each has its label as its caption.
 */
export function pictureRows(groups: readonly ImageGroup[]) {
  const rows: { label?: string; images: number[] }[] = [];
  let shared: number[] | undefined;
  for (const { label, one, ...pair } of groups) {
    if (one === undefined) {
      shared = undefined;
      rows.push({ ...(label ? { label } : {}), images: pictureOrder([pair]) });
    } else if (shared) shared.push(one);
    else {
      shared = [one];
      rows.push({ images: shared });
    }
  }
  return rows;
}
/** Two pairs, or a picture for each of the four choices a question can have. */
const shownFirst = 4;
/** The groups that show before the owner asks for the rest. A group is never split. */
export function firstGroups(groups: readonly ImageGroup[]) {
  let pictures = 0;
  const past = groups.findIndex((group) => {
    pictures += pictureOrder([group]).length;
    return pictures > shownFirst;
  });
  return past < 0 ? [...groups] : groups.slice(0, past);
}
type Size = { width: number; height: number };
/**
 * Whether a picture is more than twice as tall as wide, such as a whole page. All
 * of it at once would be too small to read, so a small view shows its top, and a
 * large one its width.
 */
export const pictureTall = ({ width, height }: Size) => height > width * 2;
/** The size that holds each of these, so a pair is drawn to one scale and flipping moves nothing. */
export const pictureSpan = (sizes: readonly Size[]): Size | undefined =>
  sizes.length
    ? {
        width: Math.max(...sizes.map((s) => s.width)),
        height: Math.max(...sizes.map((s) => s.height)),
      }
    : undefined;
/**
 * How a picture is drawn in a small frame: its size there, and how much of its
 * height shows, from the top. Never larger than it is.
 */
export function pictureFit(picture: Size, frame: Size) {
  const { width, height } = picture;
  const wide = Math.min(1, frame.width / width);
  const whole = Math.min(wide, frame.height / height);
  const scale = Math.max(pictureTall(picture) ? wide : whole, 1 / width);
  const source = Math.max(1, Math.min(height, Math.round(frame.height / scale)));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(source * scale)),
    source,
    cut: source < height,
  };
}

const { keepDays } = evaluationLimits;
/**
 * Whether Hub has deleted the pictures of a spot check: nobody answered it for so long, though
 * they may have since (B63).
 */
const goneBefore = (r: Pick<Request, "at" | "resolution">, now: number) =>
  (r.resolution ? Date.parse(r.resolution.at) : now) >= spotUntil(r) + keepDays * 86_400_000;
/**
 * What stands in place of a picture that only another of the owner's computers has, since Hub sends
 * those alone that they keep (B218). `after`: when Hub deletes it there, once that has begun. Then
 * nobody here can say whether it still has it.
 */
export function elsewhereWords(computer: string | undefined, after?: string) {
  const on = computer ? `on ${quoted(computer)}` : "on the computer where it was added";
  return after
    ? `This picture was only ${on}. Hub deletes it there ${after}, unless you keep it there.`
    : `This picture is only ${on}. Open it there and choose Keep to see it here too.`;
}
/**
 * What stands in place of a picture that can't show. `broken` is one the window
 * could not decode. With `ask` the agent can still send it again, and with
 * `retry` another try may work. `spot` is the spot check it came with: its work is
 * closed, so nothing is sent again, and in the end Hub deletes its pictures without
 * an answer (B63). `computer` is the one that has it, where this one doesn't.
 */
export function pictureWords(
  problem: PictureProblem | "broken",
  answered: boolean,
  spot?: Pick<Request, "at" | "resolution">,
  now = Date.now(),
  computer?: string,
): { text: string; ask?: true; retry?: true } {
  switch (problem) {
    case "elsewhere": {
      const answer = answered ? `${keepDays} days after an answer` : undefined;
      const closed = `${spotDays + keepDays} days after the work was closed`;
      return { text: elsewhereWords(computer, spot && goneBefore(spot, now) ? closed : answer) };
    }
    case "coming":
      return { text: "This picture hasn't come from your server yet." };
    case "gone":
      if (spot && goneBefore(spot, now))
        return {
          text: `This picture is gone. Hub keeps these pictures until ${spotDays + keepDays} days after the work was closed.`,
        };
      if (answered)
        return {
          text: `This picture is gone. Hub deletes pictures ${keepDays} days after an answer.`,
        };
      return { text: "This picture is gone.", ...(spot ? {} : { ask: true }) };
    case "lost":
      return {
        text: "Hub's kept copy of this picture is missing or damaged, and the original is gone. An older backup may still have it.",
      };
    case "refused":
      return { text: "Hub won't open this one. It's no longer an ordinary file." };
    case "other-name":
      return { text: "Hub won't open this one. The file has another name now." };
    case "not-image":
      return { text: "This is no longer a whole PNG, JPEG or WebP picture." };
    case "too-large":
      return { text: "This picture is now too big to show." };
    case "unreadable":
      return {
        text: "Hub couldn't read this picture. The disk may be slow, or another program has it open.",
        retry: true,
      };
    case "broken":
      return { text: "This picture is damaged and can't be shown." };
  }
}
/** Why a picture can't be kept, before the owner tries, or undefined when its size allows it. */
export function tooBigToKeep(bytes: number) {
  const { keepBytes } = evaluationLimits;
  return bytes > keepBytes
    ? `Too big to keep (${mb(bytes)}). Hub keeps pictures up to ${mb(keepBytes)}.`
    : undefined;
}
const notKept: Record<KeepProblem, string> = {
  gone: "the picture is gone",
  lost: "the copy you kept before is missing or damaged, and the file it came from has changed or gone",
  elsewhere: "the picture is on another computer. Keep it there",
  coming: "you kept it on another computer, and it hasn't come from your server yet",
  refused: "the file is no longer an ordinary one",
  "other-name": "the file has another name now",
  "not-image": "the file isn't a PNG, JPEG or WebP picture that Hub can keep",
  "too-large": `Hub keeps pictures up to ${mb(evaluationLimits.keepBytes)}`,
  unreadable: "Hub couldn't read the picture in time. Try again in a moment",
  changed: "the picture changed while you were looking. This is the file as it is now",
  full: "Hub's space for kept pictures is full",
  storage: "Hub couldn't save it. Try again",
};
/** What came of a Keep that kept nothing. */
export const keepRefused = (problem: KeepProblem) => `Nothing was kept: ${notKept[problem]}.`;
const withoutPictures = "You can still report the bug without pictures.";
/** For every write that nobody could answer for. It's sent again under the same ID. */
export const unsureWords =
  "Hub couldn't confirm that this was saved. Try again: it's never saved twice.";
const notReported: Record<ReportProblem, string> = {
  "not-image": "Hub can't use this picture: it isn't a whole PNG or JPEG.",
  "too-large": `Hub can't use this picture: it's over ${mb(reportLimits.bytes)}, ${reportLimits.pixels / 1e6} megapixels or ${reportLimits.side.toLocaleString("en-US")} pixels a side.`,
  refused: `Hub can't save pictures right now, because a link or a file stands where its picture folder belongs. ${withoutPictures}`,
  "inside-project": `Hub can't save pictures right now, because its picture folder lies inside a project's folder. ${withoutPictures}`,
  unwritable: `Hub couldn't save the pictures. The disk may be full, or another program may be in the way. ${withoutPictures}`,
  taken:
    "Hub couldn't save the pictures, because a file with that name is already there. Try again.",
  late: `Hub couldn't get to its picture folder in time. The disk may be slow. Try again in a moment. ${withoutPictures}`,
  repeated:
    "Hub saved this bug before, with other words or pictures. What you changed since isn't in it.",
  unsure: unsureWords,
  storage: "Hub couldn't save the bug. Try again.",
};
/** Why a bug wasn't saved with its pictures, for the owner (B64). */
export const reportRefused = (problem: ReportProblem) => notReported[problem];
/**
 * When Hub deletes a request's pictures, or undefined when it has: those of a spot check that
 * waited for too long. Without `now` one that is open is told as if it were new.
 */
export function picturesGo(
  r: Pick<Request, "at" | "for" | "raise" | "resolution">,
  now = Number.NEGATIVE_INFINITY,
) {
  if (isSpot(r) && goneBefore(r, now)) return undefined;
  const waits = r.for ? "the review ends" : "you answer";
  const spot = `you answer, or ${spotDays + keepDays} days after the work was closed`;
  const after = r.resolution ? "the answer" : isSpot(r) ? spot : waits;
  return `Hub deletes these ${keepDays} days after ${after}, unless you keep them.`;
}

/**
 * A line for work done one at a time: the lowest rank first, then first come,
 * first served, also among those that join at one moment. Joining gives a way to
 * step out again, which does nothing once the work has begun. Work that fails
 * doesn't stop the next.
 */
export function inLine() {
  type Work = { rank: number; run: () => Promise<void> };
  const waiting: Work[] = [];
  let busy = false;
  async function go() {
    if (busy) return;
    busy = true;
    await null;
    for (let one = waiting.shift(); one; one = waiting.shift()) await one.run().catch(() => {});
    busy = false;
  }
  return (rank: number, run: Work["run"]) => {
    const work = { rank, run };
    const after = waiting.findIndex((one) => one.rank > rank);
    waiting.splice(after < 0 ? waiting.length : after, 0, work);
    void go();
    return () => {
      const at = waiting.indexOf(work);
      if (at >= 0) waiting.splice(at, 1);
    };
  };
}
