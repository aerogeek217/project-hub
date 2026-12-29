import { settingsChain } from "../../../apps/server/desk";
import { format } from "../../../packages/contracts/format";
import { defaults } from "../../../packages/contracts/preferences";
import type {
  Adding,
  Copying,
  Mark,
  Newer,
  Reached,
  Said,
  Saying,
  Shared,
  Written,
} from "../../../packages/contracts/sync";
import {
  haveText,
  markText,
  nothing,
  sayingText,
  sharedText,
  writtenText,
} from "../../../packages/core/synced";
import { chainOf, type Settled, settledOn } from "../../../packages/core/trust";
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
export const shared = ({
  paused,
  ...more
}: Partial<Shared> & { paused?: boolean } = {}): Shared => ({
  ...{ n: 1, lists: defaults(), pause: { on: [], off: [] }, ...more },
  ...(paused === undefined ? {} : { pause: { on: paused ? [crypto.randomUUID()] : [], off: [] } }),
});
/** A limit on returns, as the settings have it that came with the first ones. */
export const limitOf = (to: number | null) => ({ on: [{ id: "limit-01", to }], off: [] });
/** Where most tests have their server, and the ID of the copies they send there. */
export const hub = "https://hub.example";
export const sampleCopy = "5f0f4a52-0c1f-4a7e-9d0b-2f6b8a1c3d4e";
const placeOf = ({ revision, said }: Reached): [number, number] => [revision, said];
/** Which copy it is. One whose number isn't said is the first. */
export type Copy = string | { id: string; n: number };
const numbered = (copy: Copy) => (typeof copy === "string" ? { id: copy, n: 1 } : copy);
/** What a computer of the owner's signs for the server at that address. */
export function computer(me: ComputerKey = newComputerKey(), address = hub) {
  const { key } = me;
  /** That it wrote what is between two points. */
  const wrote = (id: string, from: Reached, to: Reached, copy: Copy = sampleCopy): Written => ({
    ...{ from: placeOf(from), to: placeOf(to), key, format },
    signature: signText(me, writtenText({ address, ...numbered(copy) }, id, from, to, format)),
  });
  return {
    ...me,
    wrote,
    /** A finished change, on top of where the project is. */
    adds(
      id: string,
      from: Reached & { copy?: Copy | undefined },
      entries: string[],
      messages: string[] = [],
    ): Adding {
      const { copy = sampleCopy } = from;
      const to = onTop(from, entries, messages);
      const { signature } = wrote(id, from, to, copy);
      const { id: is } = numbered(copy);
      return { copy: is, from: onTop(from, []), to, signature, format, entries, messages };
    },
    /** What ends a first copy: that this is what it has. */
    ends(
      id: string,
      entries: string[],
      messages: string[] = [],
      former: string[] = [],
      copy: Copy = sampleCopy,
    ): Copying {
      const to = onTop(nothing, entries, messages);
      const signature = signText(me, haveText({ address, ...numbered(copy) }, id, to));
      const { id: is, n } = numbered(copy);
      return { copy: is, n, to, signature, format, former };
    },
    /** The settings with the next number, on top of those it had. */
    shares(at: string, settings: Shared, had?: Settled, time = Date.now()): Settled {
      const before = had ? chainOf(had.settings, settingsChain) : "";
      const one = { settings, before, key, at: time };
      const signed = { ...one, signature: signText(me, sharedText(at, one)) };
      return had ? settledOn(had, signed, settingsChain) : { settings: signed, passed: [] };
    },
    says(at: string, n: number, ...all: (Omit<Said, "at" | "name"> & Partial<Said>)[]): Saying {
      const [name, time] = ["A computer", Date.now()];
      const one = { by: key, n, at: time, all: all.map((said) => ({ name, at: time, ...said })) };
      return { ...one, signature: signText(me, sayingText(at, one)) };
    },
    marks(
      address: string,
      projects: Record<string, Reached & { copy?: Copy }>,
      at = Date.now(),
      more: Pick<Mark, "says" | "settings"> = {},
    ): Mark {
      const seen = ({ copy: of = sampleCopy, ...at }: Reached & { copy?: Copy }) => {
        const { id: copy, n } = numbered(of);
        return { copy, n, at };
      };
      const all = Object.entries(projects).map(([id, one]) => [id, seen(one)]);
      const one = { key, at, projects: Object.fromEntries(all), ...more };
      return { ...one, signature: signText(me, markText(address, one)) };
    },
  };
}
export type Computer = ReturnType<typeof computer>;
type All = Pick<Newer, "copy" | "entries" | "messages" | "written"> & {
  /** With the copy, which a change is signed for. */
  at: Reached & { copy: { id: string; n: number } };
  parts: number;
};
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
    const { copy } = got;
    const { id, n } = copy.of;
    if (left.every((n) => n === 0))
      return { copy, at: { ...got.at, copy: { id, n } }, entries, messages, written, parts };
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
