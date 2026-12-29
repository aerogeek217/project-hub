import type { CopyOf, Mark, Numbered, Reached, Saying, SignedShared } from "../contracts/sync";

/*
 * The texts that a computer signs so that the owner's other computers can check them (B106, ADR
 * 0098). Both sides make them here. Each begins with what it is, so that none can stand for another.
 */

/** Where every project begins. */
export const nothing: Reached = { revision: 0, chain: "", said: 0, saidChain: "" };
export const isAt = (a: Reached, b: Reached) =>
  a.revision === b.revision &&
  a.chain === b.chain &&
  a.said === b.said &&
  a.saidChain === b.saidChain;

const number = (one: Numbered | undefined) => (one ? [one.n, one.hash] : null);
const point = ({ revision, chain, said, saidChain }: Reached) => [revision, chain, said, saidChain];
const signedAs = (kind: string, ...parts: unknown[]) => `${kind}\n${JSON.stringify(parts)}`;
/** In the order of their IDs, so that both sides write the same. */
const byId = <T>(all: Readonly<Record<string, T>>, parts: (one: T) => unknown[]) =>
  Object.entries(all)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([id, one]) => [id, ...parts(one)]);

/**
 * The same with every field in the order of its name, since each side can have them in another. What
 * has fields says so, or one without any would read as a list with nothing in it.
 */
const inOrder = (value: unknown): unknown => {
  if (Array.isArray(value)) return ["list", ...value.map(inOrder)];
  if (!value || typeof value !== "object") return value;
  const fields = Object.entries(value).filter(([, of]) => of !== undefined);
  const all = fields.sort(([a], [b]) => (a < b ? -1 : 1));
  return ["fields", ...all.map(([name, of]) => [name, inOrder(of)])];
};
/**
 * That a computer wrote what lies between two points of that copy of a project, with no newer kind
 * of entry in it than that. The chains have all that came before in them, so it also says on top of
 * what it was written. A computer signs this only for what the owner and the agents on it wrote.
 */
export const writtenText = (
  { address, id, n }: CopyOf,
  project: string,
  from: Reached,
  to: Reached,
  format: number,
) => signedAs("hub-wrote-1", address, id, n, project, ...point(from), ...point(to), format);
/** That this is what a computer has of a project, whoever wrote it, and sends as that copy. */
export const haveText = ({ address, id, n }: CopyOf, project: string, to: Reached) =>
  signedAs("hub-has-1", address, id, n, project, ...point(to));
/** `address` is the server's in all of these, so that nothing of one server counts at another. */
export const sayingText = (address: string, { by, n, at, all }: Omit<Saying, "signature">) =>
  signedAs(
    "hub-computers-1",
    ...[address, by, n, at],
    all.map((one) => [
      ...[one.kind, one.about, one.name, one.at],
      one.counts ? byId(one.counts, (at) => [...point(at), at.decided ?? null]) : null,
      ...[one.counted ?? null, one.taken ?? null, number(one.settings)],
    ]),
  );
export const markText = (
  address: string,
  { key, at, projects, says, settings }: Omit<Mark, "signature">,
) => {
  const all = byId(projects, ({ copy, n, at }) => [copy, n, ...point(at)]);
  return signedAs("hub-mark-1", address, key, at, all, number(says), number(settings));
};
type Unsigned = Omit<SignedShared, "signature">;
/** The settings by themselves, without what came before. The chain is made of the digests of these. */
export const settingsText = ({ settings, key, at }: Omit<Unsigned, "before">) =>
  JSON.stringify([key, at, inOrder(settings)]);
export const sharedText = (address: string, { before, ...one }: Unsigned) =>
  signedAs("hub-settings-1", address, before, settingsText(one));
