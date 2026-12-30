import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { z } from "zod";
import type { Reached } from "../contracts/sync";
import type { ChainsAt } from "../core/trust";

/*
 * The two lists of a project that syncs, exactly as they went to the server or came from there
 * (B106, ADR 0098): the entries of its history, and what is said in its topics. The chains are made
 * of these texts, and signatures are over the chains. So they are kept beside the project, which has
 * them as this computer reads them, and nothing here is ever written anew from that.
 */
export const textTable = `CREATE TABLE IF NOT EXISTS synced_text(
 projectId TEXT NOT NULL REFERENCES project(id),kind TEXT NOT NULL CHECK(kind IN ('entry','message')),
 first INTEGER NOT NULL,last INTEGER NOT NULL,chain TEXT NOT NULL,texts BLOB NOT NULL,
 PRIMARY KEY(projectId,kind,last)
) STRICT;`;

/** The same as in packages/platform/signing.ts, which this package knows nothing of. */
export const chained = (chain: string, text: string) =>
  createHash("sha256").update(chain).update("\n").update(text).digest("base64url");

export type Kind = "entry" | "message";
/** How many texts, and bytes of them, are packed together and made ready at once. */
export const atOnce = { texts: 256, bytes: 2_000_000 } as const;
export const bytesOf = (text: string) => Buffer.byteLength(text);

const texts = z.string().array();
const packed = (all: readonly string[]) => deflateRawSync(JSON.stringify(all));
const unpacked = (blob: unknown) => texts.parse(JSON.parse(String(inflateRawSync(blob as Buffer))));

export function sentTexts(db: DatabaseSync) {
  const packs = db.prepare(
    "SELECT first,texts FROM synced_text WHERE projectId=? AND kind=? AND last>? ORDER BY last",
  );
  const packAt = db.prepare(
    "SELECT first,texts FROM synced_text WHERE projectId=? AND kind=? AND last>=? ORDER BY last LIMIT 1",
  );
  const endsAt = db.prepare(
    "SELECT chain FROM synced_text WHERE projectId=? AND kind=? AND last=?",
  );
  const sizes = db.prepare(
    "SELECT first,last,LENGTH(texts) AS bytes FROM synced_text WHERE projectId=? AND kind=? AND first<=?",
  );
  const add = db.prepare("INSERT INTO synced_text VALUES(?,?,?,?,?,?)");
  const end = (id: string, kind: Kind, n: number): string | undefined =>
    n === 0 ? "" : (endsAt.get(id, kind, n)?.chain as string | undefined);

  /** Adds texts to one of the two lists, after the first `at`, and gives its chain after them. */
  function append(id: string, kind: Kind, at: number, chain: string, all: readonly string[]) {
    let [first, now, bytes] = [at, chain, 0];
    let some: string[] = [];
    const store = () => {
      if (!some.length) return;
      add.run(id, kind, first + 1, first + some.length, now, packed(some));
      first += some.length;
      [some, bytes] = [[], 0];
    };
    for (const text of all) {
      now = chained(now, text);
      some.push(text);
      bytes += bytesOf(text);
      if (some.length >= atOnce.texts || bytes >= atOnce.bytes) store();
    }
    store();
    return now;
  }
  /** The texts of a list after the first so many, a part at a time. */
  function* after(id: string, kind: Kind, from = 0): Generator<string[]> {
    for (const one of packs.iterate(id, kind, from)) {
      const [all, first] = [unpacked(one.texts), Number(one.first)];
      yield first > from ? all : all.slice(from - first + 1);
    }
  }
  /** The chain of a list after so many of its texts, or nothing where it doesn't have as many. */
  function chainAt(id: string, kind: Kind, n: number): string | undefined {
    const there = end(id, kind, n);
    const one = there === undefined ? packAt.get(id, kind, n) : undefined;
    if (!one) return there;
    const first = Number(one.first);
    const before = first > n ? undefined : end(id, kind, first - 1);
    if (before === undefined) return undefined;
    return unpacked(one.texts)
      .slice(0, n - first + 1)
      .reduce(chained, before);
  }
  return {
    after,
    chainAt,
    chainsAt:
      (id: string): ChainsAt =>
      ({ revision, said }) => {
        const chain = chainAt(id, "entry", revision);
        const saidChain = chainAt(id, "message", said);
        return chain === undefined || saidChain === undefined ? undefined : { chain, saidChain };
      },
    /** How far a project is with these on top of where it was. */
    add: (
      id: string,
      at: Reached,
      entries: readonly string[],
      messages: readonly string[],
    ): Reached => ({
      ...{ revision: at.revision + entries.length, said: at.said + messages.length },
      chain: append(id, "entry", at.revision, at.chain, entries),
      saidChain: append(id, "message", at.said, at.saidChain, messages),
    }),
    /**
     * Those after the first `from` and up to `to`, but no more bytes than that unless the first one
     * alone has more.
     */
    some(id: string, kind: Kind, from: number, to: number, bytes = Number.POSITIVE_INFINITY) {
      const out: string[] = [];
      let has = 0;
      for (const some of from < to ? after(id, kind, from) : [])
        for (const text of some) {
          has += bytesOf(text);
          if (out.length === to - from || (out.length > 0 && has > bytes)) return out;
          out.push(text);
        }
      return out;
    },
    /** About how many bytes the first so many are, packed as they go. It reads none of them. */
    bytesTo: (id: string, kind: Kind, n: number) =>
      sizes.all(id, kind, n).reduce((all, { first, last, bytes }) => {
        const [from, to] = [Number(first), Number(last)];
        return all + Number(bytes) * Math.min(1, (n - from + 1) / (to - from + 1));
      }, 0),
    /** Takes away all but the first so many. */
    cut(id: string, kind: Kind, n: number) {
      const one = packAt.get(id, kind, n + 1);
      const first = Number(one?.first ?? 0);
      const stay = one && first <= n ? unpacked(one.texts).slice(0, n - first + 1) : [];
      const before = stay.length ? end(id, kind, first - 1) : "";
      db.prepare("DELETE FROM synced_text WHERE projectId=? AND kind=? AND last>?").run(
        id,
        kind,
        n,
      );
      if (before === undefined) throw Error("A part of the list is missing");
      append(id, kind, first - 1, before, stay);
    },
  };
}
export type SentTexts = ReturnType<typeof sentTexts>;
