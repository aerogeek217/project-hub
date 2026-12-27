import type { Storage } from "./storage";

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
export class Again {
  readonly #at: Storage;
  #open = false;
  constructor(at: Storage) {
    this.#at = at;
  }
  #run: Storage["run"] = (sql, ...values) => {
    if (!this.#open)
      this.#at.run(
        "CREATE TABLE IF NOT EXISTS lately(id INTEGER PRIMARY KEY,client TEXT NOT NULL,request TEXT NOT NULL,first TEXT NOT NULL,digest TEXT NOT NULL,at INTEGER NOT NULL,before INTEGER NOT NULL,after INTEGER NOT NULL,UNIQUE(client,request)) STRICT",
      );
    this.#open = true;
    return this.#at.run(sql, ...values);
  };
  /** What that request was answered from before, when that was another one. */
  stands(client: string, request: string): string | undefined {
    const [had] = this.#run(
      "SELECT first FROM lately WHERE client=? AND request=? AND first<>request",
      ...[client, request],
    );
    return had && String(had.first);
  }
  /** The same write from a moment ago. */
  same(client: string, digest: string, request: string, now: number): Written | undefined {
    const [had] = this.#run(
      "SELECT first,at,before,after FROM lately WHERE client=? AND digest=? ORDER BY id DESC LIMIT 1",
      ...[client, digest],
    );
    if (!had || had.first === request || Math.abs(now - Number(had.at)) >= againMs)
      return undefined;
    const [at, before, after] = [Number(had.at), Number(had.before), Number(had.after)];
    return { first: String(had.first), at, before, after };
  }
  keep(client: string, digest: string, request: string, one: Written, now: number) {
    const { first, at, before, after } = one;
    this.#run(
      "DELETE FROM lately WHERE at<? AND (first=request OR at<?)",
      ...[now - againMs, now - kept],
    );
    this.#run(
      "INSERT OR IGNORE INTO lately(client,request,first,digest,at,before,after) VALUES(?,?,?,?,?,?,?)",
      ...[client, request, first, digest, at, before, after],
    );
  }
}
