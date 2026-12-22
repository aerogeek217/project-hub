import type { Project } from "../contracts";
import { evaluationLimits, type ImageProblem } from "../contracts/evaluation";
import { type Image, inert, type Kept, textLimits } from "../contracts/requests";
import type { Item } from "../contracts/work";
import { type ImageReference, imageNameRule, nameOf } from "./evaluation";
import { clip } from "./index";
import { folderKey, itemNumbers, prefixesOf } from "./keys";
import { drawsNothing, isCheck, quoted, requests } from "./requests";
import { agentTasks, ownerOf, perProject } from "./tiers";

/**
 * Images on requests (ADR 0044, B61): how an agent names them, how they pair
 * up, which files a catalog's requests still need, and which the owner kept.
 * Pure, and free of work.ts, which applies these rules inside its writes. The
 * window uses it too, so nothing here may reach Node or the context folder.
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
  items: Map<string, Item>,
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
 * `keys` are those a name may start with (`imageKeys`); with none, any name will do.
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

/**
 * Every image these projects' requests name, for the cleanup, with the time it
 * was last needed, or none while it still is. A request needs its images until
 * it is settled. A check on an item needs all that were ever named there: with
 * two Reviews open the first settles the request that names them, and the last
 * hands them to the owner's Verify.
 */
export function imageReferences(projects: readonly Project[]): ImageReference[] {
  const out: ImageReference[] = [];
  for (const p of projects) {
    const all = [...requests(p).values()];
    const settledAt = (r: (typeof all)[number]) =>
      r.resolution ? Date.parse(r.resolution.at) : Number.POSITIVE_INFINITY;
    /** When each item's last check was settled: never, while one is open. */
    const checked = new Map<string, number>();
    for (const r of all)
      if (isCheck(r)) checked.set(r.on, Math.max(checked.get(r.on) ?? 0, settledAt(r)));
    for (const r of all) {
      const at = Math.max(settledAt(r), checked.get(r.on) ?? 0);
      for (const { folder, name } of r.raise.images ?? [])
        out.push({ key: folder, name, ...(Number.isFinite(at) ? { resolvedAt: at } : {}) });
    }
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

const placeOf = (request: string, { folder, name }: Pick<Image, "folder" | "name">) =>
  `${request}/${folder}/${name}`;
const allKept = perProject((p): ReadonlyMap<string, Kept> => {
  const out = new Map<string, Kept>();
  for (const { work } of p.history)
    if (work && "item" in work && work.kept)
      out.set(placeOf(work.kept.request, work.kept), work.kept);
  return out;
});
/** What the owner kept of an image a request names, or undefined. */
export function keptOf(p: Project, request: string, image: Pick<Image, "folder" | "name">) {
  return allKept(p).get(placeOf(request, image));
}
