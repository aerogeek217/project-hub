import { computerName, type JoinedComputer } from "../contracts/computers";
import type { ServerStanding, ServerState, ServerStop } from "../contracts/joined";
import { withoutCode } from "./codeInName";
import { quotable } from "./plainLine";
import { nameList } from "./runningWork";

/** What a computer calls itself, as the name to begin with. */
export function calledHere(host: string): string {
  const name = host.replace(/\..*$/, "").trim().slice(0, 60);
  return computerName.safeParse(name).success ? name : "This computer";
}
/** A server on this same computer, which nothing outside of it can listen to. The tests use it. */
const here = new Set(["127.0.0.1", "localhost"]);
/** The address of a server from what the owner typed, or undefined when it can't be one. */
export function serverAddress(text: string): string | undefined {
  const typed = text.trim();
  if (!typed || /\s/.test(typed)) return undefined;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`);
    const safe = url.protocol === "https:" || (url.protocol === "http:" && here.has(url.hostname));
    const more = url.username || url.password || url.search || url.hash || url.pathname !== "/";
    return safe && url.hostname && !more ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

/** Letters that are written from right to left. */
const fromRight =
  /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
/**
 * A name or a title from somewhere else within a sentence. It can be anything, so it's always one line,
 * its own quotation marks never look like the end of it, and one from right to left is set apart, so
 * that it doesn't turn the words around it.
 */
export function quoted(name: string): string {
  const plain = quotable(name, 160);
  return `“${fromRight.test(plain) ? `\u2068${plain}\u2069` : plain}”`;
}
/** A name or a title that came from the server, where nobody should take a part of it for a code. */
export const named = (name: string): string => quoted(withoutCode(name));

export const joinPrompt = (address: string, name: string) => ({
  message: `Join the server at ${address}?`,
  detail: `Hub sends it this computer's name, ${named(name)}, and nothing of your projects. Only join a server that you or someone you trust runs, because whoever runs it can read each project that you sync later.`,
  yes: "Join",
});
export const approvePrompt = (name: string, code: string) => ({
  message: `Let ${named(name)} join?`,
  detail: `From then on it can read and change every project that you sync, as you can here. Only let it in if it's in front of you and shows the code ${code} on its own screen.`,
  yes: "Let it join",
});
export const confirmPrompt = (name: string, code: string) => ({
  message: `Is ${named(name)} your computer?`,
  detail: `From then on, what is done on it counts here as done by you, and so does every computer that you confirm on it. Only go on if it's yours and shows the code ${code} on its own screen.`,
  yes: "It's mine",
});
/**
 * What only one of the owner's computers has, as far as Hub knows. `moved`: the titles of projects
 * that were moved to it, and `unnamed` how many more of these there are that were never here. `lone`:
 * the titles of others that none of the other computers has a copy of.
 */
export type OnlyThere = { moved: readonly string[]; unnamed: number; lone: readonly string[] };
function onlyThereWords({ moved, unnamed, lone }: OnlyThere): string[] {
  const [away, alone] = [moved.length + unnamed, lone.length];
  const more =
    unnamed === 1 ? "one project that isn't here" : `${unnamed} projects that aren't here`;
  const names = nameList([...moved.map(named), ...(unnamed ? [more] : [])], 8);
  const [it, was, there] = away === 1 ? ["it", "was", "this project"] : ["them", "were", "these"];
  return [
    ...(away
      ? [
          `${upper(names)} ${was} moved to that computer. Your other computers don't have what changed in ${it} since then, and won't get it after this. If you can, move ${there} back first.`,
        ]
      : []),
    ...(alone
      ? [
          `As far as Hub knows, none of your other computers has a copy of ${nameList(lone.map(named), 8)}. ${alone === 1 ? "It stays" : "They stay"} on the server, and you can still get a copy of ${alone === 1 ? "it" : "them"} here.`,
        ]
      : []),
  ];
}
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const nothingThere: OnlyThere = { moved: [], unnamed: 0, lone: [] };
/**
 * `keys`: so many keys that were made on it are in use, or got a project there where `changed` says
 * so. `hasLeft`: it isn't in the server any more, as when it left by itself, and only this computer
 * still has to know that it's out.
 */
export const removePrompt = (
  name: string,
  keys = 0,
  only = nothingThere,
  hasLeft = false,
  changed = false,
) => ({
  message: hasLeft
    ? `Remove ${named(name)} from your computers?`
    : `Remove ${named(name)} from the server?`,
  detail: `${onlyThereWords(only)
    .map((one) => `${one}\n\n`)
    .join(
      "",
    )}${hasLeft ? "Your server says that it isn't in there any more. Once you remove it here too, nothing new from it counts, and Hub stops asking you about it." : "It gets and sends nothing more from now on."} The copies of your projects that are on it stay there, because Hub can't delete them from here.${keys ? ` ${keys === 1 ? `A key for an agent that was made${changed ? " or changed" : ""} on it goes` : `${keys} keys for agents that were made${changed ? " or changed" : ""} on it go`} on working. If you don't trust that computer any more, revoke ${keys === 1 ? "it" : "them"} under Agent access.` : ""}`,
  yes: "Remove",
});
export const leavePrompt = (last: boolean) => ({
  message: "Leave the server?",
  detail: last
    ? "Your projects stay on this computer. No other computer has joined, so to come back, someone has to put a new code into the server's settings."
    : "Your projects stay on this computer. To come back, it needs to be let in again by another one.",
  yes: "Leave",
});

/** Why something didn't work, and what to do about it. */
export function serverWords(stop: ServerStop, minutes = 0): string {
  const off = Math.abs(minutes);
  return {
    address: "That isn't the address of a server. It looks like https://hub.example.com.",
    offline:
      "Hub couldn't reach the server. Check the address and your connection, then try again.",
    strange:
      "Something answers at that address, but it isn't Hub's server, or it's another version.",
    unclear:
      "Something went wrong on the server, so Hub can't tell whether that worked. Try again.",
    today: `Today's free limit on Cloudflare is used up. Try again in ${off < 100 ? "an hour or two" : `about ${Math.ceil(off / 60)} hours`}.`,
    clock: `This computer's clock is ${off} minutes ${minutes < 0 ? "slow" : "fast"}, so the server doesn't accept what it sends. Set the clock, then try again.`,
    unsealed:
      "This computer can't join, because Hub has no safe way here to keep its key. That works on macOS and Windows.",
    key: "Hub can no longer open this computer's key. That happens when Hub's files came from another computer. Leave the server or stop waiting, then join again.",
    unsaved: "Hub couldn't save that on this computer. Try again.",
    code: "That isn't a whole code. It has twelve letters and digits.",
    nobody:
      "No computer with that code is asking to join. Check the code, and leave Settings open on the other computer while you do this.",
    ownCode: "That's the code of this computer. Enter the one that the other computer shows.",
    noneHas:
      "None of the computers that joined has that code. Look at the code on the other computer again. If it's the same there, don't go on, because something between the two isn't as it should be.",
    inName:
      "That code, or most of it, is in a name or title that came from your server, so Hub doesn't take it. That can be chance, or somebody got into your server. Read the code on that computer's own screen. If it's the same there, choose Stop waiting or Leave the server on it, then join again. It gets a new code.",
    tooMuch:
      "Your server has sent so many names and titles that Hub can't check codes any more. Quit Hub and open it again, then try once more. If you see this again soon, somebody may have got into your server. Then choose Leave the server and set up a new one.",
    before:
      "That computer was removed before. Choose Start again on it, and enter the new code that it shows.",
    many: "Twenty computers have joined, which is the most. Remove one first.",
    crowded:
      "Too many computers are asking to join right now, so the server takes no more. Try again in a few minutes.",
    often:
      "Twenty computers were let in within a day, which is the most. Look through the list for any that you don't know. To add yours today, put its code into the server's settings as HUB_SETUP_CODE.",
    gone: "That computer is no longer there.",
    refused: "The server didn't accept that. Try again.",
    left: "This computer has left. Hub couldn't tell the server, so remove it on another computer too.",
    keyNamed: "Another agent has that name already. Choose a different one.",
    keyMisleads: "Other agents would take that name for you or for Hub. Choose a different one.",
    keyMany: "A hundred keys are in use, which is the most. Revoke one first.",
    keyOften:
      "Twenty keys were made within a day, which is the most. Look through the list for any that you don't know, and make yours tomorrow.",
    keyEnds: "The last day has to be today or later, and within a year.",
    keyProjects: "One of those projects is no longer on the server. Try again.",
    keyGone: "That key was revoked or has ended.",
    keyOlder:
      "Your server needs the newer version of Hub before the projects of a key can change. Until it has that, make another key.",
    keyNone: "A key needs at least one project. If nobody should use it any more, revoke it.",
    keyFull: "A key can have at most 50 projects.",
    keyChanges:
      "Projects were added to keys or removed two hundred times within a day, which is the most. Look through the list for changes that you don't know, and go on tomorrow.",
  }[stop];
}

/** When a computer went, for the list, and which one removed it. */
export function removedOn(one: JoinedComputer, all: readonly JoinedComputer[], day: string) {
  const by = all.find(({ key }) => key === one.removedBy);
  const who = !by ? "" : by.key === one.key ? ", by itself" : `, by ${named(by.name)}`;
  return `Removed on ${day}${who}.`;
}
/** How a computer came in, for the list: by another one, or with the code in the settings. */
export function letInBy({ by }: JoinedComputer, all: readonly JoinedComputer[]) {
  if (!by) return "with the setup code";
  const name = all.find(({ key }) => key === by)?.name;
  return name ? `let in by ${named(name)}` : "let in by another computer";
}
/**
 * The computers that came since the owner last looked, for the line above every page. One that is
 * gone again counts too, since it could read everything while it was there.
 */
export function newComputers(state: ServerState | undefined): JoinedComputer[] {
  if (state?.at.state !== "joined") return [];
  const { computers, fresh } = state.at;
  return computers.filter(({ key }) => fresh.includes(key));
}
/** What that line says. */
export function newComputersText(news: readonly JoinedComputer[]): string {
  const say = (of: readonly JoinedComputer[], text: (one: boolean) => string) => {
    const names = nameList(
      of.map(({ name }) => named(name)),
      2,
    );
    return of.length ? [`${names} ${text(of.length === 1)}`] : [];
  };
  return [
    ...say(
      news.filter(({ removed }) => removed === undefined),
      (one) =>
        `${one ? "has" : "have"} joined your server. If that wasn't you, remove ${one ? "it" : "them"} in Settings.`,
    ),
    ...say(
      news.filter(({ removed }) => removed !== undefined),
      (one) =>
        `joined your server and ${one ? "was" : "were"} removed again. If that wasn't you, look in Settings at who let ${one ? "it" : "them"} in, and remove that computer.`,
    ),
  ].join(" ");
}

/** What a step changed, for somebody who hears the page instead of seeing it. */
export function serverNews(was: ServerStanding, is: ServerStanding): string {
  if (is.state !== was.state) {
    if (is.state === "waiting") return `Waiting to be let in. The code is ${is.code}.`;
    if (is.state === "joined") return "This computer has joined.";
    if (is.state === "removed") return "This computer was removed from the server.";
    return was.state === "waiting" ? "Hub stopped waiting." : "This computer has left the server.";
  }
  if (is.state !== "joined" || was.state !== "joined") return "";
  const before = new Map(was.computers.map((one) => [one.key, one]));
  const said = is.computers.flatMap(({ key, name, removed }) => {
    const had = before.get(key);
    if (!had)
      return [`${named(name)} ${removed === undefined ? "has joined" : "joined and was removed"}.`];
    return had.removed === undefined && removed !== undefined
      ? [`${named(name)} was removed.`]
      : [];
  });
  return said.join(" ");
}
