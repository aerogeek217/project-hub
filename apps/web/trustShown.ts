import type { JoinedComputer } from "../../packages/contracts/computers";
import type { ServerStanding, ServerState } from "../../packages/contracts/joined";
import type { Removal, TrustedComputer } from "../../packages/contracts/trusted";
import { dayOf } from "../../packages/core/dates";
import { letInBy, quoted, removedOn } from "../../packages/core/joined";
import { nameList } from "../../packages/core/runningWork";

/*
 * What the Sync page says about whose computers count here (B106, S07, S08). The desktop works that
 * out from what the computers signed, and this only puts it into words.
 */
export type JoinedState = Extract<ServerStanding, { state: "joined" }>;
/**
 * A computer as the page shows it. Its code is left out on purpose: the owner reads that on the
 * other computer, and one shown here would only be copied from what the server says.
 */
export type Row = Omit<TrustedComputer, "code"> & {
  /** The same one as the server lists it, if it does. */
  listed?: JoinedComputer | undefined;
};
export type Rows = { inside: Row[]; out: Row[]; who: (keys: readonly string[]) => string };

/** The computers in the server's order with this one first, and those that are out by themselves. */
export function rowsOf({ key: me, computers, trust }: JoinedState): Rows {
  const listed = new Map(computers.map((one) => [one.key, one]));
  const known = new Map((trust?.computers ?? []).map((one) => [one.key, one]));
  const keys = [...new Set([me, ...listed.keys(), ...known.keys()])];
  const rows = keys.flatMap((key): Row[] => {
    const [of, says] = [listed.get(key), known.get(key)];
    if (says) {
      const { code: _, ...rest } = says;
      return [{ ...rest, listed: of }];
    }
    // The server named it after the desktop last worked out who counts.
    const counts = key === me ? "here" : "unknown";
    const none = { confirmedBy: [], removedBy: [], confirmedThis: false, leaves: [] };
    return of ? [{ key, name: of.name, counts, ...none, listed: of }] : [];
  });
  const isOut = ({ counts, listed: of }: Row) =>
    counts === "removed"
      ? !of || of.removed !== undefined
      : counts === "unknown" && of?.removed !== undefined;
  const names = new Map(rows.map(({ key, name }) => [key, name]));
  return {
    inside: rows.filter((one) => !isOut(one)),
    out: rows.filter(isOut),
    who: (of) =>
      nameList(
        of.map((key) => {
          const name = names.get(key);
          return key === me ? "this computer" : name ? quoted(name) : "another computer";
        }),
      ) || "another computer",
  };
}
/** Whether there is one that the owner could confirm. */
export const canConfirm = (rows: Rows) => rows.inside.some(({ counts }) => counts === "unknown");

/** One that runs says each day how far it is. The server could also be keeping that back. */
const quietAfter = 2 * 24 * 60 * 60_000;
/** How it stands with a computer, and what to do about it. */
export function rowSays(
  row: Row,
  me: string,
  { who, inside, out }: Rows,
  now = Date.now(),
): string {
  const { counts, confirmedBy, removedBy, confirmedThis, listed } = row;
  if (counts === "here") return removedBy.length ? `Removed on ${who(removedBy)}.` : "";
  if (counts === "disputed") {
    const isEach = [...inside, ...out].some(
      (one) => removedBy.includes(one.key) && one.counts === "disputed",
    );
    // One that counted here only because of this one, so it's out itself since it removed it.
    if (!isEach)
      return `Removed on ${who(removedBy)}, which only this one had confirmed. So nothing new from either counts here. If ${who(removedBy)} is yours, confirm it. If it isn't, remove it.`;
    return `It and ${who(removedBy)} removed each other, so nothing new from either counts here. Remove the one that isn't yours.`;
  }
  if (counts === "removed")
    return `Removed on ${who(removedBy)}, but the server still lists it. Remove it again.`;
  const unlisted = listed ? "" : " The server doesn't list it.";
  if (counts === "unknown")
    return `Not confirmed, so nothing done on ${confirmedThis ? "it counts here" : "one counts on the other"}.${unlisted}`;
  if (listed?.removed !== undefined)
    return "The server says that it was removed, but none of your computers did that.";
  const quiet =
    row.heard !== undefined && now - row.heard > quietAfter
      ? ` Nothing heard from it since ${dayOf(row.heard)}.`
      : "";
  return `Confirmed on ${who(confirmedBy.includes(me) ? [me] : confirmedBy)}.${confirmedThis ? "" : " It hasn't confirmed this one yet."}${unlisted}${quiet}`;
}
/** When it joined. Only of one that nobody confirmed the server's word on who let it in matters. */
export function rowJoined({ counts, listed }: Row, all: readonly JoinedComputer[]): string {
  if (!listed) return "";
  return `Joined on ${dayOf(listed.joined)}${counts === "unknown" ? `, ${letInBy(listed, all)}` : ""}`;
}
/** One that is out: since when, by whom, and whether what it did counts. */
export function outSays(row: Row, all: readonly JoinedComputer[], { who }: Rows): string {
  const { counts, listed, removedAt, removedBy } = row;
  if (counts === "removed") {
    const at = removedAt ?? listed?.removed;
    return `Removed${at === undefined ? "" : ` on ${dayOf(at)}`}, by ${who(removedBy)}. What was done on it before that still counts.`;
  }
  const on = listed && removedOn(listed, all, dayOf(listed.removed ?? listed.joined));
  return [on, "Nothing done on it counts here."].filter(Boolean).join(" ");
}

/** Under this computer's own code: where the owner has to enter it. */
export function codeSays({ inside }: Rows): string {
  const wait = inside.filter(
    ({ counts, confirmedThis, listed }) =>
      (counts === "counts" || counts === "unknown") &&
      !confirmedThis &&
      listed?.removed === undefined,
  );
  if (!wait.length) return "Your other computers have confirmed it.";
  const named = (rows: readonly Row[]) => nameList(rows.map(({ name }) => quoted(name)));
  const not = wait.filter(({ throughOther }) => !throughOther);
  if (not.length)
    return `Enter it on ${named(not)}, in Settings under Sync. Until then nothing done here counts there.`;
  const know = wait.length === 1 ? "knows" : "know";
  return `So far, ${named(wait)} only ${know} this computer through another one. To be safe, enter this code there too, in Settings under Sync.`;
}

/** Those that were removed on another computer since the owner last looked, and by which one. */
export function goneSays(gone: readonly string[], me: string, rows: Rows): string {
  const all = [...rows.inside, ...rows.out];
  const groups = new Map<string, { names: string[]; by: string[] }>();
  const left: string[] = [];
  for (const row of all) {
    if (!gone.includes(row.key)) continue;
    const by = row.removedBy.filter((key) => key !== me);
    if (by.length && by.every((key) => key === row.key)) left.push(quoted(row.name));
    else {
      const id = by.join();
      const group = groups.get(id) ?? { names: [], by };
      group.names.push(quoted(row.name));
      groups.set(id, group);
    }
  }
  const others = [...new Set([...groups.values()].flatMap(({ by }) => by))];
  const said = [...groups.values()].map(({ names, by }) =>
    by.length
      ? `${nameList(names)} ${names.length === 1 ? "was" : "were"} removed on ${rows.who(by)}.`
      : `${nameList(names)} ${names.length === 1 ? "was" : "were"} removed on another computer.`,
  );
  if (groups.size)
    said.push(
      others.length
        ? `If that wasn't you, remove ${rows.who(others)}.`
        : "If that wasn't you, look through the list for any that isn't yours.",
    );
  if (left.length) said.push(`${nameList(left)} left the server.`);
  return said.join(" ");
}

/** The question before a computer goes that others depend on. */
export const leavesTitle = ({ leaves }: Row) =>
  leaves.length === 1 ? "Is this one yours too?" : "Which of these are yours too?";
export const leavesSays = ({ leaves }: Row) =>
  leaves.length === 1
    ? "It only counts here from now on if you select it."
    : "Only those that you select count here from now on.";
/** Why the owner is asked about it. */
export const leftBy = (row: Row, was: "confirmed" | "removed") =>
  `Only ${quoted(row.name)} ${was} it.`;

/** What a step changed in who counts, for somebody who hears the page instead of seeing it. */
export function trustNews(was: ServerStanding, is: ServerStanding): string {
  if (was.state !== "joined" || is.state !== "joined" || !was.trust || !is.trust) return "";
  const before = new Map(was.trust.computers.map(({ key, counts }) => [key, counts]));
  return is.trust.computers
    .flatMap(({ key, name, counts }) => {
      const had = before.get(key);
      if (counts === "counts" && had && had !== "counts") return [`${quoted(name)} is confirmed.`];
      return counts === "unknown" && had === "counts"
        ? [`${quoted(name)} is no longer confirmed.`]
        : [];
    })
    .join(" ");
}

/** How this computer was removed, for its page in Settings. */
export function removalSays({ by, at, signed }: Removal, address: string): string[] {
  const who = by && quoted(by);
  if (!signed)
    return [
      `The server at ${address} says that ${who ? `${who} removed this computer` : "this computer was removed"}, but none of your computers confirms that.`,
      "Your projects are still here. Look on another computer before you join again.",
    ];
  return [
    `${who ? `${who} removed this computer` : "This computer was removed"} from the server at ${address}. Hub noticed on ${dayOf(at)}. Your projects are still here.`,
    `If that wasn't you, remove ${who ?? "the one that did it"} on another computer of yours. To join again, this one gets a new code.`,
  ];
}
/** The same as long as the owner hasn't put it away, for the line above every page. */
export function removedNow(state: ServerState | undefined): string {
  const removal = state?.at.state === "removed" ? state.at.removal : undefined;
  if (!removal || removal.read) return "";
  const who = removal.by && quoted(removal.by);
  return removal.signed
    ? `${who ? `${who} removed this computer` : "This computer was removed"} from your server, so its projects no longer sync.`
    : "Your server says that this computer was removed, but none of your computers confirms that. Its projects no longer sync.";
}
