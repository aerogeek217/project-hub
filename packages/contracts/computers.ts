import { z } from "zod";
import { unseen } from "./requests";

/*
 * How a computer joins the server, and how it signs what it sends (B103, ADR 0095). A computer is
 * known by its public key. The code that people see and type is made from that key, so it isn't a
 * secret, and nobody else's key has the same one.
 */

/** A name comes from another computer, so it has nothing that is hidden or turns the text around. */
export const computerName = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .refine((name) => !unseen.test(name));
/** An Ed25519 public key: 32 bytes as base64url, in the one way to write them. */
export const computerKey = z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
/** The ID of a key that an agent in the cloud has. Its hash is something else, and the key too. */
export const keyId = z.string().regex(/^key-[0-9a-f-]{36}$/);
/** Twelve characters in three groups, without letters that look like digits. */
export const computerCode = z
  .string()
  .regex(/^[0-9A-HJKMNP-TV-Z]{4}(?:-[0-9A-HJKMNP-TV-Z]{4}){2}$/);

/** A moment in milliseconds, up to the year 9999, so that whatever comes can be shown as a date. */
export const moment = z.int().positive().max(253_402_214_400_000);

/** The headers of a signed request. Each is part of what is signed, or the signature. */
export const signedHeads = {
  key: "hub-computer",
  time: "hub-time",
  once: "hub-once",
  digest: "hub-digest",
  signature: "hub-signature",
} as const;
export const signedHead = z.strictObject({
  key: computerKey,
  /** When it was sent, in milliseconds, by the computer's clock. */
  time: moment,
  /** 16 random bytes, never the same twice. */
  once: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  /** SHA-256 of the body. */
  digest: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
});
export type SignedHead = z.infer<typeof signedHead>;

export const joining = z.strictObject({ name: computerName });
export const approving = z.strictObject({ key: computerKey, name: computerName });
export const removing = z.strictObject({ key: computerKey });

/** A computer as the server lists it. */
export const joinedComputer = z.strictObject({
  key: computerKey,
  name: computerName,
  joined: moment,
  /** The computer that let it in, or nothing for one that came in with the setup code. */
  by: computerKey.optional(),
  removed: moment.optional(),
  removedBy: computerKey.optional(),
});
export type JoinedComputer = z.infer<typeof joinedComputer>;
/** What the server says to a request about computers. Whatever else it says is refused. */
export const joinAnswer = z.strictObject({ ok: z.literal(true), waiting: z.boolean() });
export const waitingAnswer = z.strictObject({
  ok: z.literal(true),
  computer: approving.optional(),
});
export const computersAnswer = z.strictObject({
  ok: z.literal(true),
  computers: joinedComputer.array().max(500),
});
/** It did what was asked, and has nothing to say about it. */
export const doneAnswer = z.strictObject({ ok: z.literal(true) });
export const refusal = z.strictObject({
  ok: z.literal(false),
  reason: z.string().max(40),
  why: z.string().max(500),
  /** The server's clock, when this computer's is too far off. */
  now: moment.optional(),
  /** When the server goes on, where its host has nothing left for today. */
  until: moment.optional(),
});
