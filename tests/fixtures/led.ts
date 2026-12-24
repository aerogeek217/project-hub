import type { ReviewLevel, WorkInput } from "../../packages/contracts/work";
import { queueFor } from "../../packages/core/control";
import { openOn } from "../../packages/core/requests";
import { type As, asBuilder, asCoordinator, bench, now, refusal } from "./requirements";

/* A synthetic project where the owner chose one coordinator, and what is done there (B138). */
export type Bench = ReturnType<typeof bench>;
export const hour = 3_600_000;
export const later = (hours: number) => new Date(now.getTime() + hours * hour);
export const epic = (title: string, parent?: string) =>
  ({ type: "create", fields: { kind: "Epic", title, ...(parent ? { parent } : {}) } }) as WorkInput;
export const choose = (coordinator: string | null | undefined, level: ReviewLevel | null = null) =>
  ({
    type: "level",
    level,
    ...(coordinator === undefined ? {} : { coordinator }),
  }) as WorkInput;
/** A session that sets a level and a coordinator for this work, four hours long. */
export const session = (items: string[], level: ReviewLevel = "delegated", name = "Fixer") =>
  ({
    type: "session",
    action: {
      type: "start",
      objectives: ["Finish the package"],
      coordinator: { kind: "Agent", name },
      timeZone: "America/New_York",
      length: { type: "minutes", minutes: 240 },
      package: { level, items },
    },
  }) as WorkInput;
export const during = (action: object) => ({ type: "session", action }) as WorkInput;
export const planner: As = { client: "p/plan", agent: "Planner", full: true };
/** A second session of the same access, and the same name under another one. */
export const again: As = { client: "p/more", agent: "Planner", full: true };
export const twin: As = { client: "q/twin", agent: "Planner", full: true };
export const third: As = { client: "d/third", agent: "Third", full: true };
export const builder: As = asBuilder;
export const others = [builder, third, asCoordinator];
export const tried = "Played it for an hour; tests pass";
export const here = (...names: string[]) => names.map((name) => ({ name, sessions: [] }));
/** Agents with full access that Hub hasn't heard from since a moment, which are therefore not there. */
export const silent = (since: Date, ...names: string[]) =>
  names.map((name) => ({ name, since: +since }));
/** A project whose work only Planner closes, with Planner heard from, and Third as well. */
export function led(level: ReviewLevel = "delegated", name = "Planner") {
  const b = bench();
  b.act(choose(name, level));
  b.state.coordinator = true;
  b.state.there = here(name, "Third");
  return b;
}
export const claim = (b: Bench, id: string, as: As) =>
  b.act({ type: "claim", id, worker: { kind: "Agent", name: as.agent ?? "" } }, as);
export const send = (b: Bench, id: string, as: As = builder, more: object = {}) => {
  claim(b, id, as);
  return b.act({ type: "review", id, note: "Ready", release: true, ...more } as WorkInput, as);
};
export const close = (b: Bench, id: string, as: As, more: object = {}) =>
  b.act({ type: "close", id, note: tried, ...more } as WorkInput, as);
export const pass = (b: Bench, id: string, request: string, as: As) =>
  b.act({ type: "answer", id, request, outcome: "approved" }, as);
export const back = (b: Bench, id: string, as: As, more: object = {}) =>
  b.act({ type: "return", id, note: "It hums", ...more } as WorkInput, as);
/** Whom the open check of an item waits for. */
export const openFor = (b: Bench, id: string) => {
  const r = openOn(b.state.p, id).find((one) => one.kind !== "decide");
  return r?.for?.kind === "Coordinator" ? "coordinator" : r?.for ? r.for.name : r && "owner";
};
export const why = (run: () => unknown) => refusal(run).why;
export const only = (name = "Planner") =>
  `Only ${name} or the owner closes work here. It's in review already, so go on with something else. If it isn't right, return it.`;
export const row = (b: Bench, id: string, as: As) =>
  queueFor([b.state.p], as.agent ?? "", as.client, b.state.standard, +b.state.now, {
    full: true,
    there: b.state.there,
  }).find((one) => one.id === id);
