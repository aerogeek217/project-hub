import type { ReviewSetting } from "../../packages/contracts/work";
import type { Judged, Standard } from "../../packages/core/levels";

/**
 * How an agent's write is judged where a test sets no default: as in a catalog whose
 * owner never chose how much they check, so Checkpoints unless the project says
 * otherwise. No close is drawn for a spot check (B63).
 */
export const noDefault: Judged = { standard: undefined, pick: false };
/** The default level and the time that core goes by. The time only matters where a work session has a package. */
export const goesBy = (review?: ReviewSetting, now = 0): Standard => ({ review, now });
