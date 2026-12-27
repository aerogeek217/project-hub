import { createHash } from "node:crypto";
import type { Storage } from "./storage";

/*
 * The covers and kept pictures of one project (B106, ADR 0098), in a store of its own, so that they
 * take nothing of what the project's history can have. Each is stored under its SHA-256, as on a
 * computer, so whoever gets one can tell that it's the right one. No agent in the cloud sees them.
 */
export const pictureLimits = {
  /** Bytes of one picture. A computer keeps none that is larger. */
  one: 20_000_000,
  /** Bytes of all pictures of a project. */
  all: 400_000_000,
  /** A row can have 2 MB. */
  piece: 1_500_000,
  /** So many digests are asked about at once. */
  asked: 2_000,
} as const;
export const pictureWords = {
  full: "The server has no more room for pictures of this project.",
  changed: "This isn't the picture that was named.",
  gone: "The server doesn't have this picture.",
} as const;
type No = { ok: false; reason: string; why: string };

export class PictureStore {
  readonly #at: Storage;
  #there = false;
  constructor(at: Storage) {
    this.#at = at;
  }
  /** Its table is made with the first picture, so that nothing is there of a project without any. */
  #open(): boolean {
    this.#there ||=
      this.#at.run("SELECT 1 FROM sqlite_master WHERE type='table' AND name='picture'").length > 0;
    return this.#there;
  }
  #has(digest: string) {
    return this.#open() && !!this.#at.run("SELECT 1 FROM picture WHERE id=?", `${digest} 0`).length;
  }
  /** Which of these it doesn't have. */
  misses(digests: readonly string[]): string[] {
    return digests.filter((one) => !this.#has(one));
  }
  put(digest: string, bytes: Uint8Array): { ok: true } | No {
    if (createHash("sha256").update(bytes).digest("hex") !== digest)
      return { ok: false, reason: "changed", why: pictureWords.changed };
    if (this.#has(digest)) return { ok: true };
    if (this.#at.size + bytes.length > pictureLimits.all)
      return { ok: false, reason: "full", why: pictureWords.full };
    this.#at.once(() => {
      this.#at.run(
        "CREATE TABLE IF NOT EXISTS picture(id TEXT PRIMARY KEY NOT NULL,bytes BLOB NOT NULL)",
      );
      for (let from = 0, n = 0; n === 0 || from < bytes.length; from += pictureLimits.piece, n++)
        this.#at.run(
          "INSERT INTO picture VALUES(?,?)",
          `${digest} ${n}`,
          bytes.slice(from, from + pictureLimits.piece),
        );
    });
    this.#there = true;
    return { ok: true };
  }
  get(digest: string): { ok: true; bytes: Uint8Array } | No {
    const pieces: Uint8Array[] = [];
    for (let n = 0; this.#open(); n++) {
      const [row] = this.#at.run("SELECT bytes FROM picture WHERE id=?", `${digest} ${n}`);
      if (!(row?.bytes instanceof Uint8Array)) break;
      pieces.push(row.bytes);
    }
    return pieces.length
      ? { ok: true, bytes: Buffer.concat(pieces) }
      : { ok: false, reason: "gone", why: pictureWords.gone };
  }
  /** Nothing of them stays here. */
  drop() {
    this.#at.run("DROP TABLE IF EXISTS picture");
    this.#there = false;
  }
}
