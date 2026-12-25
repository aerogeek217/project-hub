import { createContext } from "react";
import type { DiscussionsWaiting } from "../../packages/contracts/discussions";
import type { There } from "../../packages/core/trail";

/** Whether an agent could check finished work: undefined until Hub has said so (B63). */
export const Checked = createContext<boolean | undefined>(undefined);
/** The names of the agents with full access, which can coordinate. Undefined until Hub has said so (B138). */
export const Leads = createContext<readonly string[] | undefined>(undefined);
/**
 * Who of them Hub has heard from: whether one can sort what waits in triage (B129), and whether the
 * one the owner chose to coordinate is there (B138). Undefined until Hub has said so.
 */
export const Connected = createContext<There | undefined>(undefined);
/** What waits for the owner in what agents write, as the Inbox has it. */
export const InMessages = createContext<DiscussionsWaiting>([]);
