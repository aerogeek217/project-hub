import type { SignedHead } from "../contracts/computers";

/** Crockford's letters: none looks like a digit, and none is said like another. */
const letters = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** The code of a computer, from the SHA-256 of its public key: the first 60 bits. */
export function codeOf(hash: Uint8Array): string {
  let value = 0n;
  for (const byte of hash.subarray(0, 8)) value = (value << 8n) | BigInt(byte);
  value >>= 4n;
  let code = "";
  for (let at = 11; at >= 0; at--) code += letters[Number((value >> BigInt(at * 5)) & 31n)];
  return `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`;
}
/** A code as somebody typed it: small letters, spaces and what looks alike are fine. Or nothing. */
export function readCode(text: string): string | undefined {
  const all = text.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (all.length !== 12 || [...all].some((letter) => !letters.includes(letter))) return undefined;
  return `${all.slice(0, 4)}-${all.slice(4, 8)}-${all.slice(8)}`;
}

/** What a request is about, apart from what its headers say. */
export type Sending = {
  method: string;
  /** The server's address, so that no other server can use what this one was sent. */
  address: string;
  /** With what comes after the question mark. */
  path: string;
};
/** The text that a computer signs. The server makes the same from what came, and checks it. */
export const signedText = (
  { method, address, path }: Sending,
  { key, time, once, digest }: Omit<SignedHead, "signature">,
) => ["hub-signed-1", method, address, path, key, time, once, digest].join("\n");

/** How far a computer's clock may be from the server's, both ways. */
export const clockOff = 5 * 60_000;
