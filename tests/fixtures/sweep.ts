import {
  evaluationSweep,
  type HubFile,
  type ImageReference,
  type Retention,
} from "../../packages/core/evaluation";

const ever = 8_640_000_000_000_000;
/** From when on the cleanup removes a file, asked of the cleanup itself, or null when it never does. */
export function removesAt(file: HubFile, references: readonly ImageReference[], rule?: Retention) {
  const goes = (now: number) => evaluationSweep([file], references, now, rule).remove.length > 0;
  if (!goes(ever)) return null;
  let [stays, gone] = [-ever, ever];
  while (gone - stays > 1) {
    const middle = Math.floor((stays + gone) / 2);
    if (goes(middle)) gone = middle;
    else stays = middle;
  }
  return gone;
}
