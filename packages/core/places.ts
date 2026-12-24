import { placeMost } from "../contracts/places";

/** What Hub opens for the owner: files that only show something, never one that runs (ADR 0069). */
const kinds = {
  page: ["html", "htm"],
  pdf: ["pdf"],
  picture: ["png", "jpg", "jpeg", "gif", "webp"],
} as const;
export type PlaceKind = keyof typeof kinds;
export type Place = {
  path: string;
  /** Undefined for whatever Hub only shows in its folder. */
  kind: PlaceKind | undefined;
};

export function placeKind(path: string): PlaceKind | undefined {
  const end = /\.([a-z]+)$/i.exec(path)?.[1]?.toLowerCase();
  return (Object.keys(kinds) as PlaceKind[]).find((kind) =>
    (kinds[kind] as readonly string[]).includes(end ?? ""),
  );
}

/** Where a full path can begin: at the start, after a space, or after what often stands before one. */
const starts = /(^|[\s"'`“‘(<=])(file:\/\/\/|~\/|\/(?![/\s])|[a-z]:[\\/])/gi;
const closes: Record<string, string> = {
  '"': '"',
  "'": "'",
  "`": "`",
  "“": "”",
  "‘": "’",
  "<": ">",
};
const known = Object.values(kinds).flat().join("|");
/** The first end that names a kind Hub knows. Names have spaces in them. */
const ending = new RegExp(`\\.(${known})(?=$|[\\s"'\`”’)\\]>,;:!?]|\\.(?:\\s|$))`, "i");
/** Words between two things to do. A path followed by them has ended already. */
const goesOn = /\s(then|open|run|or)\s|\s(and|in|with|to|on|from)\s[^\\/]*$/i;

/**
 * The full paths in a text, in its order. It only reads the words, so it can't tell whether
 * anything is there. A web address is no path, and nor is one that starts in some folder of the
 * agent's, since the owner's computer can't know which.
 */
export function placesIn(text: string): Place[] {
  const found = [...text.matchAll(starts)].map((at) => ({
    from: at.index + (at[1] ?? "").length,
    quote: closes[at[1] ?? ""],
  }));
  const paths: string[] = [];
  let past = 0;
  for (const [i, { from, quote }] of found.entries()) {
    if (from < past) continue;
    const rest = text.slice(from).split(/[\t\r\n]/, 1)[0] ?? "";
    const quoted = quote ? rest.indexOf(quote) : -1;
    const own =
      quoted >= 0
        ? rest.slice(0, quoted)
        : unquoted(rest, (found[i + 1]?.from ?? text.length) - from);
    past = from + own.length;
    const path = plain(own, quoted >= 0);
    // One name after a slash is more often a part of a website or a command.
    if (path && (placeKind(path) || /[^\\/][\\/]+[^\\/]/.test(path.replace(/^~|^[a-z]:/i, "x"))))
      paths.push(path);
  }
  return [...new Set(paths)].slice(0, placeMost).map((path) => ({ path, kind: placeKind(path) }));
}

function unquoted(rest: string, next: number) {
  const mine = rest.slice(0, next);
  const end = ending.exec(mine);
  const named = end && mine.slice(0, end.index + (end[1] ?? "").length + 1);
  if (named && !goesOn.test(named)) return named;
  const word = /^(?:\\\s|\S)+/.exec(mine)?.[0] ?? "";
  return word.replace(/[.,;:!?)\]>"'`”’]+$/, "");
}

/** The path as the computer knows it: without what a terminal or an address needs. */
function plain(own: string, quoted: boolean) {
  if (/^file:/i.test(own))
    try {
      const path = decodeURI(own.slice("file://".length));
      return /^\/[a-z]:/i.test(path) ? path.slice(1).replaceAll("/", "\\") : path;
    } catch {
      return "";
    }
  return quoted || /^[a-z]:/i.test(own) ? own : own.replace(/\\([^\w\\/])/g, "$1");
}
