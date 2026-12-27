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
/** What the owner sees and types of a computer. */
export const codeFor = (key: string) => codeOf(sha256(Buffer.from(key, "base64url")));

/** The headers that say who sends this, and that it's this and nothing else. */
export function signedHeaders(
  { key, secret }: ComputerKey,
  sending: Sending,
  body: Uint8Array,
  time: number,
): Record<string, string> {
  const once = randomBytes(16).toString("base64url");
  const head = { key, time, once, digest: digestOf(body) };
  const from = { key: Buffer.from(secret, "base64url"), format: "der", type: "pkcs8" } as const;
  const text = Buffer.from(signedText(sending, head));
  const signature = sign(null, text, createPrivateKey(from)).toString("base64url");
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
/** Whether the holder of that key signed exactly this. */
export function signedBy({ signature, ...head }: SignedHead, sending: Sending): boolean {
  if (!isSomeones(head.key)) return false;
  try {
    const jwk = { kty: "OKP", crv: "Ed25519", x: head.key };
    const key = createPublicKey({ key: jwk, format: "jwk" });
    const text = Buffer.from(signedText(sending, head));
    return verify(null, text, key, Buffer.from(signature, "base64url"));
  } catch {
    return false;
  }
}
