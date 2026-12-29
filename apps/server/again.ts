import type { Log } from "./log";
import { Full } from "./meter";

/*
 * What each session wrote lately, so that the same write sent again counts once, though it comes as
 * another request (B105, ADR 0096). An app gives up on a call after a minute, and then the agent
 * sends it anew without knowing that the first one went through. Several can be cut off at once.
 */

/**
 * So long after a write the same one from that session is taken for it. It isn't longer for one that
 * comes again and again, such as a note that work goes on, since each such note renews a claim.
 */
const againMs = 3 * 60_000;
/** So long a request that was answered from an earlier one is good for that one alone. */
const kept = 24 * 60 * 60_000;

/** A write that went through, when, and the project's revisions around it. */
export type Written = { first: string; at: number; before: number; after: number };
type Lately = Written & { client: string; request: string; digest: string };
/** So many are kept at the most, the newest, so that nobody can make that row too large. */
const most = 1_000;
/** Where it's kept: one short list in a single row, which each write replaces. */
const name = "lately";
export class Again {
  readonly #log: Log;
  constructor(log: Log) {
    this.#log = log;
  }
  #all(): Lately[] {
    return (this.#log.metaIf(name) as Lately[] | undefined) ?? [];
  }
  /** What that request was answered from before, when that was another one. */
  stands(client: string, request: string): string | undefined {
    return this.#all().find(
      (one) => one.client === client && one.request === request && one.first !== request,
    )?.first;
  }
  /** The same write from a moment ago. */
  same(client: string, digest: string, request: string, now: number): Written | undefined {
    const had = this.#all()
      .filter((one) => one.client === client && one.digest === digest)
      .at(-1);
    return had && had.first !== request && Math.abs(now - had.at) < againMs ? had : undefined;
  }
  keep(client: string, digest: string, request: string, one: Written, now: number) {
    const { first, at, before, after } = one;
    const all = this.#all().filter(
      (one) => one.at >= now - (one.first === one.request ? againMs : kept),
    );
    if (all.some((one) => one.client === client && one.request === request)) return;
    const written = { client, request, first, digest, at, before, after };
    try {
      this.#log.setMeta(name, [...all.slice(1 - most), written]);
    } catch (error) {
      // The write itself counted, and that is what has to be said. A project that has no more room
      // only forgets that this one was the same.
      if (!(error instanceof Full)) throw error;
    }
  }
}
