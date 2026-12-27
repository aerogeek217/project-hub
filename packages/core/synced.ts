import type { Mark, Reached, Shared, Statement } from "../contracts/sync";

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

const point = ({ revision, chain, said, saidChain }: Reached) => [revision, chain, said, saidChain];
const signedAs = (kind: string, ...parts: unknown[]) => `${kind}\n${JSON.stringify(parts)}`;
/** In the order of their IDs, so that both sides write the same. */
const points = (all: Readonly<Record<string, Reached>>) =>
  Object.entries(all)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([id, at]) => [id, ...point(at)]);

/** The same with every field in the order of its name, since each side can have them in another. */
const inOrder = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(inOrder);
  if (!value || typeof value !== "object") return value;
  const fields = Object.entries(value).filter(([, of]) => of !== undefined);
  return fields.sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, of]) => [name, inOrder(of)]);
};
/**
 * That a computer wrote what lies between two points of a project. The chains have all that came
 * before in them, so it also says on top of what it was written.
 */
export const writtenText = (project: string, from: Reached, to: Reached) =>
  signedAs("hub-wrote-1", project, ...point(from), ...point(to));
/** `address` is the server's, so that nothing of one server counts at another. */
export const statementText = (address: string, one: Omit<Statement, "signature">) =>
  signedAs(
    "hub-computer-1",
    ...[address, one.kind, one.about, one.name, one.by, one.at],
    ...[one.counts ? points(one.counts) : null, one.vouched ? [...one.vouched].sort() : null],
  );
export const markText = (address: string, { key, at, projects }: Omit<Mark, "signature">) =>
  signedAs("hub-mark-1", address, key, at, points(projects));
export const sharedText = (address: string, settings: Shared, key: string, at: number) =>
  signedAs("hub-settings-1", address, key, at, inOrder(settings));
