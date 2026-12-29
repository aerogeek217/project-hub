import { createHash, randomBytes } from "node:crypto";

/*
 * The keys of agents in the cloud (B105, ADR 0096): 256 random bits, made on the owner's computer.
 * The server only ever gets the hash of one, until an agent comes with it.
 */
const pattern = /^hub_[A-Za-z0-9_-]{43}$/;
export const newAgentKey = () => `hub_${randomBytes(32).toString("base64url")}`;
/** Whether a text can be a key at all, which is asked before anything is looked up. */
export const looksLikeKey = (text: string) => pattern.test(text);
export const hashOf = (key: string) => createHash("sha256").update(key).digest("base64url");
