import { z } from "zod";
import { computerCode, computerKey, computerName, joinedComputer, moment } from "./computers";
import {
  agentKey,
  agentName,
  changesSome,
  eachOnce,
  keyId,
  keyText,
  knownChange,
  projectChange,
  projectIds,
} from "./keys";
import { level } from "./server";
import { removal, trusted, trustRequests } from "./trusted";

/*
 * What Hub's window asks of the desktop about the server that this computer joins (B103, ADR 0095),
 * and about the keys of agents in the cloud (B105, ADR 0096). Only the window can, so no agent joins,
 * lets in or removes a computer, or makes, changes or revokes a key.
 */
export const serverRequest = z.discriminatedUnion("type", [
  /** How it stood when the server was last asked. This asks it for nothing. */
  z.strictObject({ type: z.literal("status") }),
  /** Asks the server for the computers as they are now, or whether this one is in yet. */
  z.strictObject({ type: z.literal("check") }),
  z.strictObject({
    type: z.literal("join"),
    address: z.string().max(300),
    name: computerName,
  }),
  /** Stops waiting to be let in. */
  z.strictObject({ type: z.literal("cancel") }),
  /** Lets in the computer that shows this code. */
  z.strictObject({ type: z.literal("approve"), code: z.string().max(60) }),
  z.strictObject({
    type: z.literal("remove"),
    key: computerKey,
    /** Of those that it leaves (trusted.ts), whom the owner said to be theirs. */
    stays: computerKey.array().max(500).optional(),
  }),
  ...trustRequests,
  /** This computer leaves the server. */
  z.strictObject({ type: z.literal("leave") }),
  /**
   * The owner has seen the computers that are new or were removed, and the agents' keys. `changes`:
   * of these keys, what their projects were changed to up to then.
   */
  z.strictObject({
    type: z.literal("seen"),
    keys: computerKey.array().max(500),
    agents: keyId.array().max(500).optional(),
    changes: z.strictObject({ id: keyId, at: moment }).array().max(500).optional(),
  }),
  z.strictObject({
    type: z.literal("makeKey"),
    name: agentName,
    level,
    projects: projectIds,
    /** The last day that it works on, by this computer's calendar. */
    until: z.iso.date(),
    /** Only from the addresses of Claude's connectors. */
    connector: z.boolean(),
    /** The key that ends with it. */
    replaces: keyId.optional(),
  }),
  z.strictObject({ type: z.literal("revokeKey"), id: keyId }),
  /** Gives a key more projects or takes some away (PH-181). Several keys at once only get one more. */
  z
    .strictObject({
      type: z.literal("changeKeys"),
      keys: keyId.array().min(1).max(100).refine(eachOnce),
      ...projectChange,
    })
    .refine(changesSome)
    .refine(({ keys, add, remove }) => keys.length === 1 || (add.length === 1 && !remove.length)),
]);
export type ServerRequest = z.input<typeof serverRequest>;

/** Why something didn't work. The words for each are Hub's, and never the server's. */
export const serverStop = z.enum([
  "address",
  "offline",
  "strange",
  "unclear",
  /** The server's host has nothing left for today. */
  "today",
  "clock",
  "unsealed",
  "unsaved",
  "key",
  "code",
  "nobody",
  /** The code the owner entered to confirm one is this computer's, or none that joined has it. */
  "ownCode",
  "noneHas",
  /** The code that was typed can be read out of a name that came through the server. */
  "inName",
  /** The server gave more names and titles than Hub keeps, so it can't look for the code in them. */
  "tooMuch",
  "before",
  "many",
  /** So many ask to join already that the server takes no more. */
  "crowded",
  "often",
  "gone",
  "refused",
  "left",
  "keyNamed",
  /** The name stands for the owner or for Hub. */
  "keyMisleads",
  "keyMany",
  "keyOften",
  "keyEnds",
  "keyProjects",
  "keyGone",
  /** The server is from before the projects of a key could change. */
  "keyOlder",
  /** The key would be for no project, or for more than one can. */
  "keyNone",
  "keyFull",
  "keyChanges",
  /** Another computer changed its projects, which this one didn't know when the owner chose. */
  "keyMoved",
]);
export type ServerStop = z.infer<typeof serverStop>;

/** What the server last said about the keys of agents. */
const keys = {
  agents: agentKey.array().max(500),
  /** The projects that are on it, by ID. */
  projects: z.string().min(1).max(200).array().max(10_000),
};
const at = { address: z.string().max(300), name: computerName };
export const serverStanding = z.discriminatedUnion("state", [
  /** Nothing is joined. The name is what this computer calls itself. */
  z.strictObject({ state: z.literal("none"), name: computerName }),
  z.strictObject({ state: z.literal("waiting"), ...at, code: computerCode }),
  z.strictObject({
    state: z.literal("joined"),
    ...at,
    /** This computer among those below. */
    key: computerKey,
    computers: joinedComputer.array().max(500),
    /** Those that came since the owner last looked, and that weren't let in from here. */
    fresh: computerKey.array().max(500),
    ...keys,
    /** The agents' keys that came since the owner last looked. One made here is, once it was shown. */
    freshAgents: keyId.array().max(500),
    /**
     * Which projects came to keys and went, and what the owner knows of that here. Missing with a
     * server that can't change the projects of a key.
     */
    changes: knownChange.array().max(10_000).optional(),
    /** When the server last said who has joined, in milliseconds. */
    asked: moment.optional(),
    /** Whom this computer trusts. Missing until the desktop can say it (B106). */
    trust: trusted.optional(),
  }),
  z.strictObject({ state: z.literal("removed"), ...at, removal: removal.optional() }),
]);
export type ServerStanding = z.infer<typeof serverStanding>;
export const serverState = z.strictObject({
  /** Whether this computer can keep a key so that nothing else reads it. */
  secure: z.boolean(),
  at: serverStanding,
  stop: serverStop.optional(),
  /**
   * With "clock": how many minutes this computer's clock is ahead, or behind when below zero. With
   * "today": in how many the server goes on.
   */
  minutes: z.int().optional(),
  /** The key that was just made. It's in this one answer, and Hub keeps it nowhere. */
  made: z.strictObject({ id: keyId, key: keyText }).optional(),
});
export type ServerState = z.infer<typeof serverState>;

/** The file that this computer keeps. `sealed` is the private half of its key, as only it can read. */
export const joinedFile = z.strictObject({
  version: z.literal(1),
  state: z.enum(["waiting", "joined", "removed"]),
  ...at,
  key: computerKey,
  sealed: z.string().min(1).max(8192),
  computers: joinedComputer.array().max(500),
  /** Those the owner knows, also while this computer is out, so that what came meanwhile is new. */
  seen: computerKey.array().max(500),
  agents: keys.agents.default([]),
  seenAgents: keyId.array().max(500).default([]),
  projects: keys.projects.default([]),
  /** Names for which a key was sent to the server without an answer that says what came of it. */
  unsure: z.string().min(1).max(200).array().max(100).default([]),
  asked: moment.optional(),
  /** Once it was removed: how the owner hears of that (B106). */
  removal: removal.optional(),
});
export type JoinedFile = z.infer<typeof joinedFile>;
/**
 * What this computer keeps about changed keys (PH-181). It's a file of its own, so that a Hub from
 * before that still reads the one above and stays joined.
 */
export const changesFile = z.strictObject({
  version: z.literal(1),
  /** Whether the server can change the projects of a key, as it last answered. */
  can: z.boolean(),
  changes: knownChange.array().max(10_000),
});
export type ChangesFile = z.infer<typeof changesFile>;
