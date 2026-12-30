import type { Preferences } from "../contracts/preferences";
import type { SyncOffer } from "../contracts/syncing";
import { named, quoted } from "./joined";
import { plainLine } from "./plainLine";
import { listed } from "./requests";
import { type Closed, closedWords, type Stopped } from "./syncing";
import { alongWords, goneForGood, placesWords, sentWords, staysWords } from "./syncShown";

/*
 * What Hub asks the owner in the system's own window before a project syncs, moves or takes work
 * from the cloud (B106, PH-23, S04 to S06), and what it says when that doesn't work. Cancel comes
 * first each time, and nothing has happened before one of the `answers` was pressed.
 */
export type Prompt = { message: string; detail: string; answers: readonly string[] };

const agents = "agents on this computer";
const workWords = (cloudWork: boolean) =>
  cloudWork
    ? `${upper(agents)} will also do what agents in the cloud hand out in this project.`
    : `${upper(agents)} leave alone what agents in the cloud hand out, until you allow it.`;
/** `others`: the names of the other computers that get a copy. */
export const startPrompt = (
  title: string,
  o: { address: string; offer: SyncOffer; others: readonly string[]; cloudWork: boolean },
): Prompt => ({
  message: `Send ${quoted(title)} to your server?`,
  detail: [
    `Hub sends ${sentWords(o.offer)} to ${o.address}. ${upper(staysWords)} stay here.`,
    alongWords(o.offer),
    ...(placesWords(o.offer) ? [placesWords(o.offer) ?? ""] : []),
    o.others.length
      ? `${listed(o.others.map(named))} ${o.others.length === 1 ? "gets" : "get"} a copy.`
      : "None of your other computers gets a copy.",
    "Whoever runs the server can read all of it.",
    workWords(o.cloudWork),
  ].join("\n\n"),
  answers: ["Start syncing"],
});
/**
 * The same where the server has the project already, from another computer. Whichever version the
 * owner picks, the other one is replaced.
 */
export const therePrompt = (
  title: string,
  o: { address: string; offer: SyncOffer; cloudWork: boolean },
): Prompt => ({
  message: `Your server has ${quoted(title)} already. Which version should your computers use?`,
  detail: [
    "It got there from another of your computers, or from this one before you put back a backup. That version can be different from the one here.",
    "Use the server's version: Hub sends nothing. What was changed only here is replaced, after Hub has made a backup.",
    `Use this computer's version: it replaces what the server has, for your other computers too, even if one of them has the project to itself now. Hub sends ${sentWords(o.offer)} to ${o.address}. ${upper(staysWords)} stay here. ${alongWords(o.offer)}`,
    ...(placesWords(o.offer) ? [placesWords(o.offer) ?? ""] : []),
    "Whoever runs the server can read all of it.",
    workWords(o.cloudWork),
  ].join("\n\n"),
  answers: ["Use the server's version", "Use this computer's version"],
});
const cancelled = {
  first:
    "The first copy isn't complete yet. Hub deletes what your server has of it, and the project stays on this computer as it is.",
  back: "What you changed on this computer isn't all on your server yet. The project stays on this computer only, and nothing is lost.",
  instead:
    "This computer's version isn't complete on your server yet. Your server and your other computers keep the version they have, and the project stays on this computer as it is, without syncing.",
} as const;
/**
 * `back`: the server has it already, and what changed here since is on its way. `instead`: this
 * computer's version was to replace what the server has.
 */
export const cancelPrompt = (title: string, what: keyof typeof cancelled = "first"): Prompt => ({
  message: `Stop sending ${quoted(title)}?`,
  detail: cancelled[what],
  answers: ["Stop sending"],
});
export const stopPrompt = (title: string): Prompt => ({
  message: `Keep ${quoted(title)} on this computer only?`,
  detail: `Nothing is lost, and you can sync it again at any time. Until then nobody changes it on your other computers or in the cloud.

What should your server keep? With a copy, your other computers and agents in the cloud can still read it as it is now. Without one, agents in the cloud lose their access and only get it back if you give it to them again, and backups of the server go within 30 days. Your other computers keep the copies they have.`,
  answers: ["Keep a copy to read", "Delete it from the server"],
});
/**
 * Nothing can be asked of a server that this computer isn't in any more, and the one that it's in now
 * knows nothing of the project.
 */
export const leftPrompt = (title: string): Prompt => ({
  message: `Keep ${quoted(title)} on this computer only?`,
  detail:
    "This computer isn't connected any more to the server that the project syncs with, so nothing changes there. Here you can change the project again, and what you change stays on this computer.",
  answers: ["Keep it here only"],
});
/** The server keeps something back, so it isn't asked for this either. */
export const withheldPrompt = (title: string): Prompt => ({
  message: `Keep ${quoted(title)} on this computer only?`,
  detail:
    "Your server isn't asked, so the project stays there and on your other computers as it is, and others can go on with it there. Here you can change it again, and what you change stays on this computer until you sync it again.",
  answers: ["Keep it here only"],
});
export const takeBackPrompt = (title: string, computer: string): Prompt => ({
  message: `Take ${quoted(title)} back from ${named(computer)}?`,
  detail: `Only do this if you no longer have that computer. What was changed on it and never sent is missing then, and it can't be sent later. The project goes on from what your server and this computer have.`,
  answers: ["Take it back"],
});
/**
 * The same for a project that another computer has, where the server can't be asked: this computer
 * isn't in it any more (`left`), or it keeps something back (`withheld`).
 */
export const goOnPrompt = (title: string, computer: string, why: "left" | "withheld"): Prompt => ({
  message: `Go on with ${quoted(title)} on this computer only?`,
  detail: `Only do this if you no longer have ${named(computer)}. ${
    why === "left"
      ? "This computer isn't connected any more to the server that the project syncs with"
      : "Your server keeps something back"
  }, so Hub doesn't ask it whether it has more. What was changed on ${named(computer)} and hasn't come to this computer is missing then. The project goes on from what is here, and what you change stays on this computer.`,
  answers: ["Go on here only"],
});
export const settleAnswers = ["again", "theirs", "anew", "alone"] as const;
export const settlePrompt = (title: string, why: string): Prompt => ({
  message: `What should Hub do with ${quoted(title)}?`,
  detail: `${why}

Check again: if whatever was wrong is over, syncing goes on.

Use the server's version: what is on this computer is replaced, after Hub has made a backup.

Use this computer's version: it replaces what the server has, for your other computers too, even if one of them has the project to itself now.

Don't sync here any more: the project goes on here by itself, and the server isn't changed.`,
  answers: [
    "Check again",
    "Use the server's version",
    "Use this computer's version",
    "Don't sync here any more",
  ],
});
/** Before the server's version takes the place of one here that went on by itself, as after a restore. */
export const insteadPrompt = (title: string): Prompt => ({
  message: `Use your server's version of ${quoted(title)}?`,
  detail:
    "This project was changed on this computer, and your server doesn't have those changes. If you get the copy, it replaces what is here. Hub makes a backup first, and what was changed only here is in that backup alone.",
  answers: ["Use the server's version"],
});
/** With the key of an issue it can be for that one alone, which is the first answer then. */
export const allowPrompt = (title: string, key: string | undefined): Prompt => ({
  message: key
    ? `Let ${agents} work on ${key}?`
    : `Let ${agents} do work from the cloud in ${quoted(title)}?`,
  detail: `An agent in the cloud handed this out or changed it, so ${agents} have left it alone. If you allow it, they do what it says. Look at it first: someone who gets into your server could write such work too.${key ? " If its text is changed in the cloud later, Hub asks you again." : ""}`,
  answers: key ? [`Allow ${key}`, "Allow everything in this project"] : ["Allow it"],
});

/** Before Hub throws away what somebody wrote in a change that wasn't saved. */
export const forgetPrompt: Prompt = {
  message: "Remove this text?",
  detail:
    "It was never saved in the project, and Hub doesn't keep it anywhere else. Copy it first if you still need it.",
  answers: ["Remove it"],
};

const groups = [
  ...([
    ["statuses", "Project statuses"],
    ["priorities", "Priorities"],
    ["stages", "Stages"],
  ] as const),
  ...([
    ["kinds", "Issue types"],
    ["lanes", "Groups of epics"],
    ["categories", "Categories"],
    ["tags", "Tags"],
  ] as const),
] as const;
/** In which lists the two differ, with what is only in one of them. */
export function differences(theirs: Preferences, ours: Preferences): string[] {
  return groups.flatMap(([group, name]) => {
    const names = (of: Preferences) => of[group].map((row) => row.name);
    const [there, here] = [names(theirs), names(ours)];
    const only = (some: string[], other: string[]) => some.filter((one) => !other.includes(one));
    const said = [
      ...few("only on your server", only(there, here)),
      ...few("only here", only(here, there)),
    ];
    if (said.length) return [`${name}: ${said.join("; ")}`];
    return there.join("\n") === here.join("\n") ? [] : [`${name}: in another order`];
  });
}
const few = (where: string, names: string[]) =>
  names.length
    ? [
        `${where} ${listed(names.slice(0, 5).map(quoted))}${names.length > 5 ? ` and ${names.length - 5} more` : ""}`,
      ]
    : [];
export const listsPrompt = (theirs: Preferences, ours: Preferences): Prompt => {
  const all = differences(theirs, ours);
  return {
    message: "Which lists should all your computers use?",
    detail: `This computer has other lists than your server.${all.length ? `\n\n${all.join("\n")}` : " Only the defaults differ."}

Use the server's: this computer takes them, and keeps what its projects still use.

Use both: what is only here is added for all your computers.`,
    answers: ["Use the server's", "Use both"],
  };
};

/** What the server keeps back, and what helps. `name` is that of the computer that said it. */
export const withheldWords = (what: "says" | "settings", name: string): string =>
  `${
    what === "says"
      ? `On ${named(name)} you changed which computers count as yours`
      : `On ${named(name)} you changed what all your computers share, such as Pause all agents`
  }, and your server doesn't pass that on. Until it does, nothing from it counts here, and you can read this project but not change it. If that takes longer than a few minutes, someone may have got into your server. Then make the same change here, or turn off Sync for this project.`;

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** Another project here with the same issue prefix, and whether the owner took it out of Hub. */
export type InTheWay = { title: string; removed: boolean };
/** What the owner does about it, with what comes after that as the end of the sentence. */
const renames = ({ title, removed }: InTheWay, then: string) =>
  `${removed ? "You removed that one from Hub, so restore it on the page Projects first. Then change" : "Change"} the prefix of ${quoted(title)} under Edit project, and ${then}.`;
/**
 * Why a project stopped, in words for the owner. `name` is that of the computer it is about, and
 * `other` the project here that has its issue prefix. Without `isHere` this computer has nothing of it
 * and couldn't get it for that reason.
 */
export function stoppedWords(
  { doubt, prefix: given = "" }: Omit<Stopped, "at">,
  name: string | undefined,
  other?: InTheWay,
  isHere = true,
): string {
  const prefix = plainLine(given, 10);
  const by = name ? named(name) : "a computer";
  switch (doubt) {
    case "unsound":
      return "Your server sent something that Hub can't read or that doesn't fit together.";
    case "changed":
      return "What your server has isn't what was there before. Someone may have changed it, or the server was put back to an earlier state.";
    case "unknown":
      return `Something in it was written on ${name ? by : "a computer that Hub doesn't know"}, and you haven't confirmed here that it's yours. If it is, enter its code under Settings, Sync, and syncing goes on by itself.`;
    case "removed":
      return `Something in it was written on ${by} after you removed that computer.`;
    case "behind":
      if (!isHere)
        return `Your server has less of it than when you removed ${name ? by : "a computer that worked on it"}. It may have been put back to an earlier state. Your other computers that have this project ask you which version to use.`;
      return "Your server has less of it than this computer. It may have been put back to an earlier state, or the project was deleted there.";
    case "newer":
      return "A newer version of Hub wrote something in it. Update Hub on this computer, and then check again.";
    case "strange":
      return "Something in it is said to be from an agent in the cloud, and no such agent can do that. Someone may have got into your server.";
    case "withheld":
      return `${upper(by)} has seen changes in it that your server doesn't show here. The server may be keeping them back.`;
    case "taken":
      return "Another of your computers may have gone on with it while it was on this one.";
    case "former":
      return `Your server has it on ${by} alone. That's what this computer was called there before you connected it again, or the computer that Hub's files here came from. If you don't use ${by} any more, remove it under Settings, Sync, and the project goes on here by itself.`;
    case "here":
      return "Your server says that this project was moved to this computer, and Hub here knows nothing of that. That's so after an older backup was put back here. If you didn't do that, someone may have changed your server.";
    case "refused":
      return "Your server doesn't take it like this any more, so Hub can't send anything.";
    case "named":
      return other
        ? `It got the issue prefix ${prefix} on another computer, and ${quoted(other.title)} has that prefix here. ${renames(other, "syncing goes on by itself")}`
        : `It got the issue prefix ${prefix} on another computer, which another project here had until just now. Syncing goes on by itself in a moment.`;
  }
}

/** Why something the owner asked for didn't work. The last sentence says what helps. */
export const syncFailed = {
  out: "This computer isn't connected to a server. Connect it first, under Settings, Sync.",
  gone: "This project isn't in Hub any more.",
  moved: "This project was changed on another computer just now. Try again.",
  removed:
    "You removed this project from Hub on this computer. Restore it on the page Projects first.",
  /** The server answered, and that's not the same as when it can't be reached. */
  missing:
    "Your server doesn't have this project. It may have been put back to an earlier state, or the project was deleted there.",
  damaged:
    "What your server has of this project is damaged, so Hub can't get it from there. Use the version of a computer that still has it.",
  later: "Your server answered, but didn't give Hub this project. Try again in a few minutes.",
  fails:
    "Your server has a problem and doesn't take what's new in this project. Hub keeps trying. If a change can't be saved, you'll see its text here.",
  late: "Your server has something new in this project and hasn't given it to Hub yet. Hub keeps asking.",
  /** What a project says that is set to sync with a server which this computer isn't in. */
  left: "This computer isn't connected any more to the server that this project syncs with. You can read it, but not change it. Connect this computer to that server again under Settings, Sync. Or turn off Sync here, and the project goes on here by itself.",
  /** The same where not all of it is there yet, so it can still be changed. */
  leftHalfway:
    "This computer isn't connected any more to the server that this project was being sent to. Connect it to that server again under Settings, Sync. Or turn off Sync here, and the project stays on this computer only.",
  /** The same for one that another computer had to itself then. */
  leftAway: (computer: string) =>
    `This project was only on ${named(computer)} when this computer left your server, so you can read it here, but not change it. Connect this computer to that server again under Settings, Sync. Or turn off Sync here, and the project goes on here by itself.`,
  /** And where the server that this computer is in now has it. */
  comesFrom:
    "Your other computers sync this project with your new server. Get a copy on the page Projects, and it goes on here too.",
  /** Before it can begin to sync with the server that this computer is in now. */
  elsewhere:
    "This project is still set to sync with another server. Turn off Sync at the top of its page first.",
  changed:
    "This project was changed while Hub made a backup of it, so nothing was replaced. Try again.",
  room: "Your server has no room for this project. Either it's too large, or the server has as many projects as it can take. Then turn off Sync in another project first, and let the server delete that one.",
  busy: "This project is syncing already, or is just being sent.",
  apart:
    "It was changed on this computer too, so Hub doesn't replace what is here before you say so. Press Get a copy to choose.",
  strange:
    "This computer has a project with the same ID that began in another way. Nothing was changed.",
  /** It's on this computer by itself, and the server has it as well. */
  alone: "It's on this computer too, where it doesn't sync now.",
  named: "Another project here has the same issue prefix. Change that one's first, and try again.",
  new: "This computer doesn't know yet which computers are yours. Enter the code of one of them under Settings, Sync, and wait a minute.",
  unfit:
    "Something in this project's history doesn't fit, so Hub doesn't send it. Look under Settings, Data first.",
  kept: "This project is on this computer only now. Your server still has it, and Hub deletes it from there as soon as it can.",
  lists: "Choose first which lists your computers should use. Nothing was sent.",
  prefix: (prefix: string, other: string) =>
    `${named(other)} on your server has the issue prefix ${plainLine(prefix, 10)} too. Change the prefix of one of the two first, under Edit project.`,
  /** The same for one that would come here. */
  comes: (prefix: string, other: InTheWay) =>
    `It has the issue prefix ${plainLine(prefix, 10)}, and so does ${quoted(other.title)} here. ${renames(other, "try again")}`,
} as const;
/** Why something that is on its way there doesn't go on. Until all of it is there it can be changed. */
export const waitsWords = (why: Closed): string | undefined => {
  switch (why) {
    case "offline":
      return "Hub can't reach your server. Syncing goes on by itself once the connection is back.";
    case "clock":
      return "This computer's clock is wrong, so your server doesn't take anything from it. Syncing goes on once the clock is right.";
    case "older":
      return "Your server is older than Hub on this computer. Syncing goes on once the server is updated.";
    case "withheld":
      return "Your server keeps back something that one of your computers told it, so Hub sends nothing for now.";
    case "server":
      return "Your server answers with an error, so what was still to be sent can't go yet. Hub keeps trying.";
    case "fault":
      return "Something went wrong in Hub on this computer, so what was still to be sent can't go yet. Hub keeps trying. Look whether this computer's disk is full.";
    default:
      return undefined;
  }
};
export type SyncFailed = Exclude<keyof typeof syncFailed, "prefix" | "comes" | "leftAway">;
export const failedWords = (why: Closed | SyncFailed): string =>
  Object.hasOwn(syncFailed, why)
    ? syncFailed[why as SyncFailed]
    : why === "offline"
      ? `Hub can't reach your server. Try again once the connection is back. ${goneForGood}`
      : closedWords[why as Closed];
