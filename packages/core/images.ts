import type { Project } from "../contracts";
import { evaluationLimits, type ImageProblem } from "../contracts/evaluation";
import type { Image, Kept } from "../contracts/requests";
import { type ImageReference, imageNameRule, nameOf } from "./evaluation";
import { folderKey, prefixesOf } from "./keys";
import { quoted, requests } from "./requests";
import { perProject } from "./tiers";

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

/** Images shown together, by their place in the list: a before and an after, or one on its own. */
export type ImageGroup = { label?: string; before?: number; after?: number; one?: number };
/** Labels compare as names do, so a pair's two halves need not match in case. */
const labelOf = (image: NamedImage) => nameOf((image.pair ?? "").trim());
/**
 * One before and one after with the same label, or with none, are a pair. An
 * image without a side stands alone, and its label is its caption. Groups come
 * in the order first named, and every image is in one.
 */
export function imageGroups(images: readonly NamedImage[]): ImageGroup[] {
  const groups: ImageGroup[] = [];
  const pairs = new Map<string, ImageGroup>();
  images.forEach((image, i) => {
    const label = image.pair?.trim() ? { label: image.pair.trim() } : {};
    if (!image.side) {
      groups.push({ ...label, one: i });
      return;
    }
    let group = pairs.get(labelOf(image));
    // A side already taken starts another group. `imagesWrong` refuses it before it is written.
    if (!group || group[image.side] !== undefined) {
      group = { ...label };
      groups.push(group);
      pairs.set(labelOf(image), group);
    }
    group[image.side] = i;
  });
  return groups;
}

/** An agent's text in a reason: quoted, with characters that draw nothing made visible. */
const said = (text: string) => quoted(text.replace(/[\p{Cc}\p{Cf}]/gu, "\uFFFD"));
/**
 * Why these can't be named, in words for the agent, or undefined when they can:
 * every reason, each once. Looks at the names only, never at the disk.
 */
export function imagesWrong(images: readonly NamedImage[]): string | undefined {
  const reasons = new Set<string>();
  const names = new Set<string>();
  for (const { name } of images) {
    if (/[/\\]/.test(name))
      reasons.add("Give each image's file name only, such as after.png, not its path.");
    // The contract trims, which would name another file.
    else if (name !== name.trim())
      reasons.add(`${said(name)} starts or ends with a space. Save it under a name without one.`);
    else if (!imageNameRule(name))
      reasons.add(
        `${said(name)} isn't a name Hub takes. Use a plain name of up to ${evaluationLimits.nameLength} characters ending in .png, .jpg, .jpeg or .webp.`,
      );
    else if (names.has(nameOf(name))) reasons.add(`${said(name)} is named twice.`);
    names.add(nameOf(name));
  }
  const pairs = new Set<string>();
  for (const group of imageGroups(images)) {
    // The first of the group: in a second group with the same label, the one that is too many.
    const image = images[Math.min(group.before ?? Infinity, group.after ?? Infinity)];
    if (!image?.side) continue;
    if (pairs.has(labelOf(image)))
      reasons.add(
        `Two images are both the ${image.side}${group.label ? ` of ${said(group.label)}` : ", with no label"}. Give each pair its own label in pair.`,
      );
    pairs.add(labelOf(image));
  }
  return reasons.size ? [...reasons].join(" ") : undefined;
}

const problems: Record<ImageProblem, string> = {
  gone: "it isn't there",
  refused: "it's a link or not an ordinary file",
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

/** Every folder in `_hub` that is a project's own: by its current and earlier keys, and by its ID. */
export function imageFolders(p: Pick<Project, "id" | "key" | "history">) {
  return [...prefixesOf(p), folderKey({ id: p.id })];
}

/**
 * Every image these projects' requests name, for the cleanup, with the time its
 * request was settled. An open request has none, which keeps its images.
 */
export function imageReferences(projects: readonly Project[]): ImageReference[] {
  const out: ImageReference[] = [];
  for (const p of projects)
    for (const { raise, resolution } of requests(p).values())
      for (const { folder, name } of raise.images ?? [])
        out.push({
          key: folder,
          name,
          ...(resolution ? { resolvedAt: Date.parse(resolution.at) } : {}),
        });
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
    a.name === b?.name && a.side === b.side && (a.pair ?? "").trim() === (b.pair ?? "").trim();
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
