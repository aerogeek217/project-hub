import { parseKey } from "./keys";

/**
 * Links from a chat that open an issue (B128, W24, ADR 0066). A chat shows an address on this
 * computer as a link, the browser asks Hub for it, and Hub opens the issue. These are the rules
 * for what such a request may be. Pure: packages/platform/links.ts listens.
 */

/** Fixed, since agents write it. Nothing well known uses it. */
export const linkPort = 47800;
/** The link to an issue, by its key. */
export const issueLink = (key: string) => `http://localhost:${linkPort}/${key}`;

/** A request as it was sent. Nothing in it is decoded. */
export type LinkRequest = {
  method: string | undefined;
  path: string | undefined;
  /** Every value of each header, by its name in lower case. */
  headers: Readonly<Record<string, readonly string[] | undefined>>;
};
/**
 * Why a request opens nothing. `nothing` is no link of Hub's, `web` comes from a web page, and
 * `unsure` is from a browser that can't say where the link was opened.
 */
export type LinkRefusal = "nothing" | "web" | "unsure";

const longestKey = 40;
/** The key a path names, as the catalog has it. It is the whole path, or it is none. */
function keyIn(path: string) {
  if (!path.startsWith("/") || path.length > longestKey + 1) return undefined;
  const named = parseKey(path.slice(1));
  const key = named && `${named.prefix}-${named.number}`;
  // `parseKey` forgives spaces around a key, and this doesn't.
  return key && key === path.slice(1).toUpperCase() ? key : undefined;
}

/**
 * A browser says itself where a navigation comes from, and no page can change that (Fetch
 * Metadata, https://www.w3.org/TR/fetch-metadata/). A link opened from another program has
 * `none`, as an address that was typed or bookmarked, and it keeps that through redirects:
 *
 * - Chrome: a request without an initiator (services/network/sec_header_helpers.cc).
 * - Firefox, since 92: `GetLoadTriggeredFromExternal` (dom/security/SecFetch.cpp, bug 1722044).
 * - Safari: a load that the app asked for (`isRequestFromClientOrUserInput`, WebKit's
 *   CachedResourceLoader.cpp).
 *
 * All three send the headers to this computer's own addresses too, without TLS. Read on
 * 23 December 2026.
 */
const opened = {
  "sec-fetch-site": "none",
  "sec-fetch-mode": "navigate",
  "sec-fetch-dest": "document",
};
/** Sent when a browser loads an address ahead of time, before the owner has opened it. */
const early = ["sec-purpose", "purpose", "x-purpose", "x-moz"];
/** Before 18, Safari also said `none` for a web page that hides its own address. */
const safari = /\bVersion\/(\d{1,3})[\d.]* Safari\//;
const safariTells = 18;

/** The key of the issue a request opens, or why it opens none. */
export function askedFor(
  { method, path, headers }: LinkRequest,
  port: number,
): { key: string } | { refused: LinkRefusal } {
  const only = (name: string) => (headers[name]?.length === 1 ? headers[name][0] : undefined);
  const hosts = [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`];
  const key = keyIn(path ?? "");
  // Another name that leads here is a web page's own (DNS rebinding).
  if (!key || method !== "GET" || !hosts.includes(only("host") ?? ""))
    return { refused: "nothing" };
  if (early.some((name) => headers[name])) return { refused: "nothing" };
  const says = Object.entries(opened);
  if (says.every(([name]) => !headers[name])) return { refused: "unsure" };
  if (says.some(([name, value]) => only(name) !== value)) return { refused: "web" };
  const version = safari.exec(only("user-agent") ?? "")?.[1];
  if (version && Number(version) < safariTells) return { refused: "unsure" };
  return { key };
}
