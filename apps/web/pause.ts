import type { AccessState } from "../../packages/contracts/clients";

/** Pause every agent from anywhere in the app (ADR 0033). */
export async function setPaused(paused: boolean, update: (state: AccessState) => void) {
  const next = await window.portfolio?.access({ type: "pause", paused });
  if (next) update(next);
  return next?.paused === paused;
}
