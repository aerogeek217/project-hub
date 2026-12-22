import type { Judged } from "../../packages/core/levels";

/**
 * How an agent's write is judged where a test sets no default: as in a catalog whose
 * owner never chose how much they check, so Checkpoints unless the project says
 * otherwise (B63).
 */
export const noDefault: Judged = { standard: undefined };
