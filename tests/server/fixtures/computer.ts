import { format } from "../../../packages/contracts/format";
import { defaults } from "../../../packages/contracts/preferences";
import type {
  Adding,
  Copying,
  Mark,
  Newer,
  Reached,
  Shared,
  SignedShared,
  Statement,
} from "../../../packages/contracts/sync";
import {
  markText,
  nothing,
  sharedText,
  statementText,
  writtenText,
} from "../../../packages/core/synced";
import {
  type ComputerKey,
  chained,
  newComputerKey,
  signText,
} from "../../../packages/platform/signing";

const ids = new Map<string, string>();
/** The ID of a made-up key, the same one each time for that name. */
export function idOf(name: string): string {
  const id = ids.get(name) ?? `key-${crypto.randomUUID()}`;
  ids.set(name, id);
  return id;
}
/** Where a project is with these entries and messages on top. */
export const onTop = (
  { revision, chain, said, saidChain }: Reached,
  entries: readonly string[],
  messages: readonly string[] = [],
): Reached => ({
  ...{ revision: revision + entries.length, chain: entries.reduce(chained, chain) },
  ...{ said: said + messages.length, saidChain: messages.reduce(chained, saidChain) },
});
export const shared = (more: Partial<Shared> = {}): Shared => ({
  ...{ n: 1, lists: defaults(), paused: false, ...more },
});
/** What a computer of the owner's signs. */
export function computer(me: ComputerKey = newComputerKey()) {
  const { key } = me;
  return {
    ...me,
    /** A finished change, on top of where the project is. */
    adds(id: string, from: Reached, entries: string[], messages: string[] = []): Adding {
      const to = onTop(from, entries, messages);
      const signature = signText(me, writtenText(id, from, to));
      return { from: onTop(from, []), to, signature, format, entries, messages };
    },
    /** What ends a first copy. */
    ends(id: string, entries: string[], messages: string[] = [], former: string[] = []): Copying {
      const to = onTop(nothing, entries, messages);
      return { to, signature: signText(me, writtenText(id, nothing, to)), format, former };
    },
    shares(address: string, settings: Shared, at = Date.now()): SignedShared {
      return { settings, key, at, signature: signText(me, sharedText(address, settings, key, at)) };
    },
    says(address: string, more: Pick<Statement, "kind" | "about" | "name"> & Partial<Statement>) {
      const one = { by: key, at: Date.now(), ...more };
      return { ...one, signature: signText(me, statementText(address, one)) } satisfies Statement;
    },
    marks(address: string, projects: Record<string, Reached>, at = Date.now()): Mark {
      const one = { key, at, projects };
      return { ...one, signature: signText(me, markText(address, one)) };
    },
  };
}
export type Computer = ReturnType<typeof computer>;
type All = Pick<Newer, "at" | "entries" | "messages" | "written"> & { parts: number };
type Part = Newer | { ok: false };
/**
 * Every entry and message that comes after these, in as many parts as it takes. It asks for each
 * part with how many of both there are so far.
 */
export function* parts({
  revision,
  said,
}: Pick<Reached, "revision" | "said"> = nothing): Generator<[number, number], All, Part> {
  const [entries, messages]: [string[], string[]] = [[], []];
  const written: Newer["written"] = [];
  for (let parts = 0; ; parts++) {
    const got = yield [revision + entries.length, said + messages.length];
    if (!got.ok) throw Error(JSON.stringify(got));
    entries.push(...got.entries);
    messages.push(...got.messages);
    written.push(...got.written.filter(({ signature }) => written.at(-1)?.signature !== signature));
    const left = [
      got.at.revision - revision - entries.length,
      got.at.said - said - messages.length,
    ];
    if (left.every((n) => n === 0)) return { at: got.at, entries, messages, written, parts };
    if (!got.entries.length && !got.messages.length) throw Error("A part has nothing in it");
  }
}
export function allNewer(
  store: { newer(revision: number, said: number, knows: number): Part },
  after?: Pick<Reached, "revision" | "said">,
): All {
  const all = parts(after);
  let next = all.next();
  while (!next.done) next = all.next(store.newer(...next.value, format));
  return next.value;
}
