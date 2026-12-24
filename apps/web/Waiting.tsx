import { createContext } from "react";
import type { There } from "../../packages/core/trail";

/** Whether an agent could check finished work: undefined until Hub has said so (B63). */
export const Checked = createContext<boolean | undefined>(undefined);
/** Who with full access is there to sort what waits in triage, undefined until Hub has said so (B129). */
export const Connected = createContext<There | undefined>(undefined);
