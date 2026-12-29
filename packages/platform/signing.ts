import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify,
} from "node:crypto";
import { type SignedHead, signedHeads } from "../contracts/computers";
import { codeOf, type Sending, signedText } from "../core/computers";

/*
 * The keys of computers and what they sign (B103, ADR 0095). A computer signs with this, and the
 * server checks with it. Ed25519, as both have it.
 */
export type ComputerKey = {
  /** The public key, by which the server knows this computer. */
  key: string;
  /** The private half, as PKCS 8 in base64url. It never leaves the computer. */
  secret: string;
};
export function newComputerKey(): ComputerKey {
  const pair = generateKeyPairSync("ed25519");
  return {
    key: String(pair.publicKey.export({ format: "jwk" }).x),
    secret: pair.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url"),
  };
}
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest();
export const digestOf = (body: Uint8Array) => sha256(body).toString("base64url");
/** The hash of a text that was signed, by which the next one or a mark names it. */
export const hashOf = (text: string) => digestOf(Buffer.from(text));
/** What the owner sees and types of a computer. */
export const codeFor = (key: string) => codeOf(sha256(Buffer.from(key, "base64url")));

const signs = (secret: string, text: string) => {
  const from = { key: Buffer.from(secret, "base64url"), format: "der", type: "pkcs8" } as const;
  return sign(null, Buffer.from(text), createPrivateKey(from)).toString("base64url");
};
/** Signs one of the texts of packages/core/synced.ts, which the owner's other computers check. */
export const signText = ({ secret }: ComputerKey, text: string) => signs(secret, text);
/**
 * The hash over all entries of a list so far, with the next one: each is on top of the one before.
 * Two lists of the same length with the same one are the same.
 */
export const chained = (chain: string, text: string) =>
  createHash("sha256").update(chain).update("\n").update(text).digest("base64url");

/** The headers that say who sends this, and that it's this and nothing else. */
export function signedHeaders(
  { key, secret }: ComputerKey,
  sending: Sending,
  body: Uint8Array,
  time: number,
): Record<string, string> {
  const once = randomBytes(16).toString("base64url");
  const head = { key, time, once, digest: digestOf(body) };
  const signature = signs(secret, signedText(sending, head));
  return Object.fromEntries(
    Object.entries({ ...head, signature }).map(([part, value]) => [
      signedHeads[part as keyof SignedHead],
      String(value),
    ]),
  );
}
/**
 * The public keys of Ed25519 that nobody holds, without the sign: points of an order of 8 or less.
 * Some libraries take a signature for them that anybody can make, and one of those is Cloudflare's.
 */
const nobodys = new Set([
  "0000000000000000000000000000000000000000000000000000000000000000",
  "0100000000000000000000000000000000000000000000000000000000000000",
  "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
  "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
  "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
  "edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
  "eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
]);
/** Whether somebody can hold the private half of that key. */
export function isSomeones(key: string): boolean {
  const bytes = Buffer.from(key, "base64url");
  bytes[31] = (bytes[31] ?? 0) & 0x7f;
  return !nobodys.has(bytes.toString("hex"));
}
/** Whether the holder of that key signed exactly this text. */
export function signedIt(key: string, text: string, signature: string): boolean {
  if (!isSomeones(key)) return false;
  try {
    const jwk = { kty: "OKP", crv: "Ed25519", x: key };
    const from = createPublicKey({ key: jwk, format: "jwk" });
    return verify(null, Buffer.from(text), from, Buffer.from(signature, "base64url"));
  } catch {
    return false;
  }
}
/** The same for a request. */
export const signedBy = ({ signature, ...head }: SignedHead, sending: Sending) =>
  signedIt(head.key, signedText(sending, head), signature);
