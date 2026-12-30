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
    ? `${upper(agents)} will also do work that agents in the cloud hand out in this project.`
    : `${upper(agents)} won't touch work that agents in the cloud hand out until you allow it.`;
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
  message: `Which version of ${quoted(title)} should your computers use?`,
  detail: [
    "Your server already has this project, either from another of your computers or from this one before you restored a backup. The version there may be different from the one here.",
    "Use the server's version: Hub sends nothing. It makes a backup of what's here, then replaces it, including anything you changed only on this computer.",
    `Use this computer's version: it replaces the one on your server. Your other computers will use it too, even if the project is only on one of them right now. Hub sends ${sentWords(o.offer)} to ${o.address}. ${upper(staysWords)} stay here. ${alongWords(o.offer)}`,
    ...(placesWords(o.offer) ? [placesWords(o.offer) ?? ""] : []),
    "Whoever runs the server can read all of it.",
    workWords(o.cloudWork),
  ].join("\n\n"),
  answers: ["Use the server's version", "Use this computer's version"],
});
const cancelled = {
  first:
    "The first copy isn't finished yet. Hub will delete the part that's already on your server, and the project stays on this computer as it is.",
  back: "Not all of your changes on this computer have reached your server yet. If you stop now, the project stays on this computer only, and nothing is lost.",
  instead:
    "This computer's version hasn't fully reached your server yet. If you stop now, your server and your other computers keep the version they have, and the project stays on this computer as it is, but won't sync.",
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
  detail: `Nothing is lost, and you can sync it again at any time. Until then, nobody can change it on your other computers or in the cloud.

What should your server keep? If you keep a copy there, your other computers and agents in the cloud can still read the project as it is now. If you delete it, agents in the cloud lose their access until you give it to them again, and the server's backups of it are gone within 30 days. Your other computers keep the copies they have.`,
  answers: ["Keep a copy to read", "Delete it from the server"],
});
/**
 * Nothing can be asked of a server that this computer isn't in any more, and the one that it's in now
 * knows nothing of the project.
 */
export const leftPrompt = (title: string): Prompt => ({
  message: `Keep ${quoted(title)} on this computer only?`,
  detail:
    "This computer is no longer connected to the server this project syncs with, so nothing changes there. You can change the project here again, but your changes stay on this computer.",
  answers: ["Keep it here only"],
});
/** The server keeps something back, so it isn't asked for this either. */
export const withheldPrompt = (title: string): Prompt => ({
  message: `Keep ${quoted(title)} on this computer only?`,
  detail:
    "Hub does this without asking your server, so the project stays as it is there and on your other computers, and others can keep working on it there. You can change it here again, but your changes stay on this computer until you sync it again.",
  answers: ["Keep it here only"],
});
export const takeBackPrompt = (title: string, computer: string): Prompt => ({
  message: `Take ${quoted(title)} back from ${named(computer)}?`,
  detail: `Only do this if you no longer have that computer. Any changes made there that never reached your server will be missing, and they can't be sent later. The project continues from what your server and this computer have.`,
  answers: ["Take it back"],
});
/**
 * The same for a project that another computer has, where the server can't be asked: this computer
 * isn't in it any more (`left`), or it keeps something back (`withheld`).
 */
export const goOnPrompt = (title: string, computer: string, why: "left" | "withheld"): Prompt => ({
  message: `Continue with ${quoted(title)} on this computer only?`,
  detail: `Only do this if you no longer have ${named(computer)}. ${
    why === "left"
      ? "This computer is no longer connected to the server this project syncs with"
      : "Your server may be holding something back"
  }, so Hub won't ask the server for newer changes. Anything that was changed on ${named(computer)} and hasn't reached this computer will be missing. The project continues from what's here, and your changes stay on this computer.`,
  answers: ["Continue here only"],
});
export const settleAnswers = ["again", "theirs", "anew", "alone"] as const;
export const settlePrompt = (title: string, why: string): Prompt => ({
  message: `What should Hub do with ${quoted(title)}?`,
  detail: `${why}

Check again: if the problem is gone, syncing continues.

Use the server's version: Hub makes a backup, then replaces what's on this computer.

Use this computer's version: it replaces the one on your server. Your other computers will use it too, even if the project is only on one of them right now.

Continue without syncing: the project continues on this computer only, and nothing changes on your server.`,
  answers: [
    "Check again",
    "Use the server's version",
    "Use this computer's version",
    "Continue without syncing",
  ],
});
/** Before the server's version takes the place of one here that went on by itself, as after a restore. */
export const insteadPrompt = (title: string): Prompt => ({
  message: `Use your server's version of ${quoted(title)}?`,
  detail:
    "This project was changed on this computer, and your server doesn't have those changes. If you use your server's version, it replaces what's here. Hub makes a backup first, and that backup will be the only place that still has those changes.",
  answers: ["Use the server's version"],
});
/** With the key of an issue it can be for that one alone, which is the first answer then. */
export const allowPrompt = (title: string, key: string | undefined): Prompt => ({
  message: key
    ? `Let ${agents} work on ${key}?`
    : `Let ${agents} do work from the cloud in ${quoted(title)}?`,
  detail: `An agent in the cloud handed this out or changed it, so ${agents} have left it alone. If you allow it, they'll do what it says. Read it first, because someone who gets into your server could write work like this too.${key ? " If its text is changed in the cloud later, Hub asks you again." : ""}`,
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
    ["stages", "Issue statuses"],
  ] as const),
  ...([
    ["kinds", "Issue types"],
    ["lanes", "Roadmap columns"],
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
    return there.join("\n") === here.join("\n") ? [] : [`${name}: in a different order`];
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
    detail: `The lists on this computer are different from the ones on your server.${all.length ? `\n\n${all.join("\n")}` : " Only the defaults are different."}

Use the server's: this computer switches to those lists, but keeps anything its projects still use.

Use both: anything that's only on this computer is added on all your computers.`,
    answers: ["Use the server's", "Use both"],
  };
};

/** What the server keeps back, and what helps. `name` is that of the computer that said it. */
export const withheldWords = (what: "says" | "settings", name: string): string =>
  `${
    what === "says"
      ? `On ${named(name)} you changed which computers count as yours`
      : `On ${named(name)} you changed something that all your computers share, such as Pause all agents`
  }, but your server isn't passing that on. Until it does, Hub won't accept anything from it, and you can read this project but not change it. If this lasts longer than a few minutes, someone may have gotten into your server. In that case, make the same change here, or turn off Sync for this project.`;

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** Another project here with the same issue prefix, and whether the owner took it out of Hub. */
export type InTheWay = { title: string; removed: boolean };
/** What the owner does about it, with what comes after that as the end of the sentence. */
const renames = ({ title, removed }: InTheWay, then: string) =>
  `${removed ? "You removed that one from Hub, so restore it on the Projects page first. Then change" : "Change"} the prefix of ${quoted(title)} under Edit project, and ${then}.`;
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
      return "The version on your server isn't what was there before. Someone may have changed it, or the server may have been restored to an earlier state.";
    case "unknown":
      return `Something in it was written on ${name ? by : "a computer that Hub doesn't know"}, and you haven't confirmed here that it's yours. If it is, enter its code in Settings under Sync, and syncing will continue automatically.`;
    case "removed":
      return `Something in it was written on ${by} after you removed that computer.`;
    case "behind":
      if (!isHere)
        return `Your server has less of this project than it did when you removed ${name ? by : "a computer that worked on it"}. The server may have been restored to an earlier state. Your other computers that have this project will ask you which version to use.`;
      return "Your server has less of this project than this computer does. The server may have been restored to an earlier state, or the project may have been deleted there.";
    case "newer":
      return "Part of it was written by a newer version of Hub. Update Hub on this computer, then check again.";
    case "strange":
      return "Something in it is marked as coming from an agent in the cloud, but agents there can't do that. Someone may have gotten into your server.";
    case "withheld":
      return `${upper(by)} knows about changes to it that your server isn't sending to this computer. The server may be holding them back.`;
    case "taken":
      return "It may have been changed on another of your computers while it was only on this one.";
    case "former":
      return `Your server says this project is only on ${by}. That's either this computer's old name, from before you connected it again, or the computer that Hub's files here came from. If you no longer use ${by}, remove it in Settings under Sync, and the project will continue here automatically.`;
    case "here":
      return "Your server says this project was moved to this computer, but Hub has no record of that here. That can happen after you restore an older backup on this computer. If you didn't do that, someone may have changed something on your server.";
    case "refused":
      return "Your server no longer accepts this project the way it is, so Hub can't send anything.";
    case "named":
      return other
        ? `It was given the issue prefix ${prefix} on another computer, but ${quoted(other.title)} already has that prefix here. ${renames(other, "syncing will continue automatically")}`
        : `It was given the issue prefix ${prefix} on another computer, and another project here had that prefix until just now. Syncing will continue automatically in a moment.`;
  }
}

/** Why something the owner asked for didn't work. The last sentence says what helps. */
export const syncFailed = {
  out: "This computer isn't connected to a server. Connect it first, in Settings under Sync.",
  gone: "This project is no longer in Hub.",
  moved: "This project was changed on another computer just now. Try again.",
  removed:
    "You removed this project from Hub on this computer. Restore it on the Projects page first.",
  /** The server answered, and that's not the same as when it can't be reached. */
  missing:
    "Your server doesn't have this project. The server may have been restored to an earlier state, or the project may have been deleted there.",
  damaged:
    "The copy of this project on your server is damaged, so Hub can't get it from there. Use the version on a computer that still has it.",
  later: "Your server answered, but didn't send this project. Try again in a few minutes.",
  fails:
    "Your server has a problem and isn't accepting new changes to this project. Hub keeps trying. If a change can't be saved, you'll see its text here.",
  late: "Your server has new changes to this project, but it hasn't sent them yet. Hub keeps trying.",
  /** What a project says that is set to sync with a server which this computer isn't in. */
  left: "This computer is no longer connected to the server this project syncs with, so you can read the project but not change it. Connect this computer to that server again in Settings under Sync. Or turn off Sync here, and the project continues on this computer only.",
  /** The same where not all of it is there yet, so it can still be changed. */
  leftHalfway:
    "This computer is no longer connected to the server this project was being sent to. Connect it to that server again in Settings under Sync. Or turn off Sync here, and the project stays on this computer only.",
  /** The same for one that another computer had to itself then. */
  leftAway: (computer: string) =>
    `This project was only on ${named(computer)} when this computer left your server, so you can read it here but not change it. Connect this computer to that server again in Settings under Sync. Or turn off Sync here, and the project continues on this computer only.`,
  /** And where the server that this computer is in now has it. */
  comesFrom:
    "Your other computers sync this project with your new server. Get a copy on the Projects page, and it will sync here too.",
  /** Before it can begin to sync with the server that this computer is in now. */
  elsewhere:
    "This project is still set to sync with another server. Turn off Sync at the top of its page first.",
  changed:
    "This project was changed while Hub was backing it up, so nothing was replaced. Try again.",
  room: "Your server has no room for this project. Either the project is too large, or the server already has as many projects as it can take. If it has too many, turn off Sync for another project first and choose Delete it from the server.",
  busy: "This project is already syncing or being sent.",
  apart:
    "It was changed on this computer too, so Hub won't replace what's here until you say so. Press Get a copy to choose.",
  strange:
    "This computer has a project with the same ID, but its history starts differently. Nothing was changed.",
  /** It's on this computer by itself, and the server has it as well. */
  alone: "It's on this computer too, but it isn't syncing here.",
  named:
    "Another project here has the same issue prefix. Change the prefix of that one first, then try again.",
  new: "Hub can't tell yet which computers are yours. Enter the code of one of them in Settings under Sync, then wait a minute.",
  unfit:
    "Something in this project's history doesn't add up, so Hub won't send it. Look in Settings under Backup first.",
  kept: "This project is now on this computer only. Your server still has it, but Hub will delete it there as soon as it can.",
  lists: "Nothing was sent. First choose which lists your computers should use.",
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
      return "Hub can't reach your server. Syncing will continue automatically once the connection is back.";
    case "clock":
      return "This computer's clock is wrong, so your server won't accept anything from it. Syncing continues once the clock is right.";
    case "older":
      return "Your server has an older version of Hub than this computer. Syncing continues once the server is updated.";
    case "withheld":
      return "Your server isn't passing on a change from one of your computers, so Hub isn't sending anything for now.";
    case "server":
      return "Your server is returning an error, so Hub can't send the rest yet. It keeps trying.";
    case "fault":
      return "Something went wrong in Hub on this computer, so it can't send the rest yet. It keeps trying. Check whether this computer's disk is full.";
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
