import { createHash } from "node:crypto";
import { sessionPattern } from "../contracts/news";

/**
 * A conversation's ID as the name of a session of an agent (ADR 0043). One that can't be a name, such
 * as one with a slash, goes by its hash, so that the connector and Hub's reader give it the same.
 */
export const sessionName = (id: string) =>
  sessionPattern.test(id) ? id : createHash("sha256").update(id).digest("hex").slice(0, 32);
