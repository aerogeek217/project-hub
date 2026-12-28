import { gzipSync } from "node:zlib";
import { z } from "zod";
import { doneAnswer } from "../../packages/contracts/computers";
import {
  type Asking,
  type CloudRules,
  news,
  saysAnswer,
  settingsAnswer,
} from "../../packages/contracts/desk";
import { format } from "../../packages/contracts/format";
import {
  type Adding,
  type Copying,
  home,
  newer,
  type Reached,
  reached,
  type Saying,
} from "../../packages/contracts/sync";
import type { Settled } from "../../packages/core/trust";
import type { Instead } from "../../packages/sqlite/synced";
import { type Call, call, type Joined, type Line, readAnswer } from "./calls";

/*
 * What this computer asks the server about projects that sync (B106, ADR 0099). Each gives the
 * answer or why the server didn't do it, and throws where there was none.
 */
const at = z.object({
  ok: z.literal(true),
  at: z.object({
    ...reached.shape,
    ...{ copy: z.uuid().optional(), home: home.optional(), whole: z.boolean().optional() },
  }),
});
/** Where a project is, also one of which the first copy is still on its way. */
export type Stands = z.infer<typeof at>;
const misses = z.object({ ok: z.literal(true), misses: z.string().array().max(5_000) });
/** An answer with a part of a project can have one change of a computer that is larger than a part. */
const large = 24_000_000;
/** A kept picture is never larger (packages/contracts/evaluation.ts). */
const largest = 20_000_000;

export type Copies = "entries" | "messages" | "written";

export function serverOf(joined: Joined, line: Line) {
  const ask = async <T extends { ok: true }>(kind: z.ZodType<T>, one: Call) =>
    readAnswer(await call(joined, one, line), kind);
  const get = <T extends { ok: true }>(kind: z.ZodType<T>, path: string, most?: number) =>
    ask(kind, { method: "GET", path, ...(most === undefined ? {} : { most }) });
  const send = <T extends { ok: true }>(
    kind: z.ZodType<T>,
    method: "POST" | "PUT",
    path: string,
    value: object,
  ) => ask(kind, { method, path, body: JSON.stringify(value) });
  const of = (id: string) => `/v1/projects/${encodeURIComponent(id)}`;
  return {
    joined,
    news: (asking: Asking) =>
      ask(news, {
        ...{ method: "POST", path: "/v1/news", body: JSON.stringify(asking), most: large },
      }),
    settings: () => get(settingsAnswer, "/v1/settings", large),
    sets: (settled: Settled) => send(doneAnswer, "PUT", "/v1/settings", settled),
    rules: (rules: CloudRules) => send(doneAnswer, "PUT", "/v1/rules", rules),
    /** What all computers say of the others, or one of them that said more than fitted. */
    said: (of?: string) =>
      get(saysAnswer, of === undefined ? "/v1/says" : `/v1/says?of=${of}`, large),
    says: (saying: Saying) => send(doneAnswer, "POST", "/v1/says", saying),

    stands: (id: string) => get(at, of(id)),
    newer: (id: string, { revision, said }: Pick<Reached, "revision" | "said">) =>
      get(newer, `${of(id)}/newer?after=${revision}&said=${said}&format=${format}`, large),
    adds: (id: string, adding: Adding) => send(at, "POST", `${of(id)}/changes`, adding),
    /** One part of a copy, which begins at that entry, message or signature. */
    copies(
      id: string,
      {
        what,
        from,
        texts,
        instead,
      }: { what: Copies; from: number; texts: readonly string[] } & {
        instead?: Instead | undefined;
      },
    ) {
      const query = new URLSearchParams({
        ...{ from: String(from), format: String(format), what },
        ...(instead
          ? {
              ...{ instead: instead.id, seen: String(instead.revision) },
              seenSaid: String(instead.said),
              ...(instead.home ? { home: instead.home } : {}),
            }
          : {}),
      });
      const body = new Uint8Array(gzipSync(`${texts.join("\n")}\n`));
      return ask(at, { method: "PUT", path: `${of(id)}/copy?${query}`, body });
    },
    copied: (id: string, copying: Copying) => send(at, "POST", `${of(id)}/copied`, copying),
    /** `was` is the key by which this computer had it to itself before it joined again. */
    moves: (id: string, type: "away" | "back" | "take", at_: Reached, was?: string) =>
      send(at, "POST", `${of(id)}/moves`, { type, at: at_, ...(was ? { was } : {}) }),
    /** Stops a copy on its way. What it was to take the place of stays there. */
    stops: (id: string) => ask(doneAnswer, { method: "DELETE", path: `${of(id)}/copy` }),
    leaves: (id: string) => ask(doneAnswer, { method: "DELETE", path: of(id) }),

    lacks: (id: string, digests: readonly string[]) =>
      send(misses, "POST", `${of(id)}/pictures`, { digests }),
    puts: (id: string, digest: string, body: Uint8Array) =>
      ask(doneAnswer, { method: "PUT", path: `${of(id)}/pictures?digest=${digest}`, body }),
    /** The bytes of a picture, or nothing where the server doesn't have it. */
    async picture(id: string, digest: string): Promise<Buffer | undefined> {
      const path = `${of(id)}/pictures?digest=${digest}`;
      const { status, bytes } = await call(joined, { method: "GET", path, most: largest }, line);
      return status === 200 ? bytes : undefined;
    },
  };
}
export type Server = ReturnType<typeof serverOf>;
