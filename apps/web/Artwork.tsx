import { imageSize } from "image-size";
import { type CSSProperties, useEffect, useState } from "react";
import { projectColor } from "../../packages/core/choice";
import { coverData, demo } from "./catalog";
import { samples } from "./fixtures";

export interface DraftCover {
  digest: string;
  jpeg: string;
}

export async function prepareCover(file: File): Promise<DraftCover> {
  if (!file.size || file.size > 8 * 1024 * 1024) throw Error("Invalid file size");
  const bytes = new Uint8Array(await file.arrayBuffer());
  // Restrict header inspection to raster formats before any pixel decoding.
  const signature = new DataView(bytes.buffer);
  if (
    !(
      signature.getUint16(0) === 0xffd8 ||
      signature.getUint32(0) === 0x89504e47 ||
      (signature.getUint32(0) === 0x52494646 && signature.getUint32(8) === 0x57454250)
    )
  )
    throw Error("Unsupported signature");
  const { type, width, height } = imageSize(bytes);
  if (
    !["png", "jpg", "webp"].includes(type ?? "") ||
    width * height > 24_000_000 ||
    Math.max(width, height) > 10000
  )
    throw Error("Unsupported image");
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 960;
    canvas.height = 480;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("No canvas");
    ctx.fillStyle = "#eef3f0";
    ctx.fillRect(0, 0, 960, 480);
    const scale = Math.max(960 / bitmap.width, 480 / bitmap.height);
    const w = bitmap.width * scale,
      h = bitmap.height * scale;
    ctx.drawImage(bitmap, (960 - w) / 2, (480 - h) / 2, w, h);
    const url = canvas.toDataURL("image/jpeg", 0.86);
    const jpeg = url.split(",")[1];
    if (!jpeg || !url.startsWith("data:image/jpeg;base64,")) throw Error("Encoding failed");
    const normalized = Uint8Array.from(atob(jpeg), (char) => char.charCodeAt(0));
    if (normalized.length > 512 * 1024) throw Error("Cover too large");
    const hash = await crypto.subtle.digest("SHA-256", normalized);
    return {
      jpeg,
      digest: Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join(""),
    };
  } finally {
    bitmap.close();
  }
}

const isSample = (id?: string) => demo && samples.some((p) => p.id === id);
/** Whether a project has a cover of its own, as the samples of the demo do. */
export const hasCover = ({ id, cover }: { id: string; cover?: string | undefined }) =>
  !!cover || isSample(id);

/** Whether a cover shows: it is still loading, one can see it, or there is none that Hub can show. */
export type CoverIs = "waits" | "shown" | "none";

/** The cover of a project, or its initials in its own color where it has none (B235). */
export function Artwork({
  id,
  title,
  cover,
  draft,
  told,
}: {
  id?: string;
  title: string;
  cover?: string;
  draft?: DraftCover;
  /** Hears whether the cover shows. */
  told?: (is: CoverIs) => void;
}) {
  /** What Hub has of the cover, which can be nothing. */
  const [image, setImage] = useState<{ digest: string; jpeg?: string | null | undefined }>();
  const [failed, setFailed] = useState("");
  const [loaded, setLoaded] = useState("");
  useEffect(() => {
    let active = true;
    if (id && cover && !draft)
      coverData(id, cover)
        .catch(() => undefined)
        .then((jpeg) => {
          if (active) setImage({ digest: cover, jpeg });
        });
    return () => {
      active = false;
    };
  }, [id, cover, draft]);
  const jpeg = draft?.jpeg ?? (image?.digest === cover ? image?.jpeg : undefined);
  // The initials don't show for a moment before a cover does.
  const waits = !!id && !!cover && !draft && image?.digest !== cover;
  const sample = isSample(id);
  const src = jpeg ? `data:image/jpeg;base64,${jpeg}` : sample && !cover ? `./${id}.svg` : "";
  const shows = !!src && src !== failed;
  const is: CoverIs = shows ? (src === loaded ? "shown" : "waits") : waits ? "waits" : "none";
  useEffect(() => told?.(is), [is, told]);
  const initials = title
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join("")
    .toUpperCase();
  return (
    <div
      className="art"
      aria-hidden="true"
      style={id ? ({ "--own": projectColor(id) } as CSSProperties) : undefined}
    >
      {shows ? (
        <img
          src={src}
          alt=""
          draggable={false}
          onLoad={() => setLoaded(src)}
          onError={() => setFailed(src)}
        />
      ) : (
        !waits && <bdi className="monogram">{initials || "+"}</bdi>
      )}
    </div>
  );
}
