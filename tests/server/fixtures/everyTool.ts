import type { tools } from "../../../packages/contracts/clients";
import type { Reply } from "./cloud";

type Values = Record<string, unknown>;
export type Calls = {
  (name: string, args?: Values): Promise<Reply>;
  writes(name: keyof typeof tools, args?: Values): Promise<Reply>;
};
const handedIn = {
  ...{ note: "It hangs.", evidence: "Commit abc1234", verification: "Shut it twice." },
  ...{ remaining: "Nothing.", candidate: "abc1234", release: true },
  ...{ test: "Shut the door.", expected: "It shuts." },
};
/**
 * Each tool of a key at least once, as two agents use them on a project with the issues GS-1 to GS-3
 * at Delegated. `step` runs each and is told its name, so that a test can look at what each takes.
 */
export async function everyTool(
  { builder, lead }: { builder: Calls; lead: Calls },
  step: (name: string, run: () => Promise<Reply>) => Promise<Reply>,
) {
  const by = (agent: Calls) => ({
    looks: (name: keyof typeof tools, args: Values = {}) => step(name, () => agent(name, args)),
    does: (name: keyof typeof tools, args: Values = {}) =>
      step(name, () => agent.writes(name, args)),
  });
  const [one, two] = [by(builder), by(lead)];
  for (const { looks } of [one, two]) {
    await looks("me", { model: "Model 5" });
    for (const name of ["standard", "rules", "projects", "queue", "next"] as const)
      await looks(name);
  }
  await one.looks("list");
  const door = await one.does("claim", { id: "GS-1", note: "I begin with the frame." });
  const long = "The wood of this door swells when it rains, and then it doesn't shut. ".repeat(25);
  await one.does("progress", { id: "GS-1", note: long });
  await one.does("task", { parent: "GS-1", title: "Oil it" });
  const found = { title: "The door swells", scope: "The door.", acceptance: "It shuts." };
  await one.does("issue", { ...found, dependencies: [] });
  const idea = await one.does("idea", { title: "Paint it", note: "It's bare." });
  await two.does("triage", { id: idea.id, outcome: "accept", note: "It is." });
  const criteria = [{ text: "It shuts in the rain." }];
  await one.does("propose", { title: "Doors shut", criteria, why: "They don't now." });
  await two.looks("requirements");
  await one.does("decide", { id: "GS-1", question: "Oak or pine?", default: "Oak." });
  await one.looks("requests");
  const update = { type: "start", kind: "update", subject: "The hinges", to: null };
  const starts = {
    ...update,
    audience: "project",
    body: "Lead, the hinges squeak. I'll oil them.",
  };
  const topic = await one.does("discuss", { action: starts });
  const { discussion } = topic;
  await two.looks("discussions");
  await two.looks("discussions", { id: discussion });
  await two.does("discuss", {
    discussion,
    action: { type: "reply", body: "Oil them all.", to: null },
  });
  await two.does("discuss", { discussion, action: { type: "watch", how: "mute" } });
  await one.looks("feed");
  await two.looks("feed");
  await one.does("review", { id: "GS-1", ...handedIn });
  const { id, event } = (await two.looks("feed")).events.at(-1);
  await two.does("acknowledge", { id, event });
  await two.looks("queue");
  await two.looks("inspect", { id: "GS-1" });
  await two.looks("search", { words: "hinge" });
  await two.looks("schema", { method: "work" });
  await two.looks("project");
  await two.looks("project", { since: 1 });
  await two.looks("project", { revision: 3 });
  const comment = { type: "comment", id: door.id, note: "I look at it now." };
  await two.does("desktop", comment);
  await two.does("groom", { id: "GS-3", place: "top", note: "It rains in." });
  await one.does("claim", { id: "GS-2" });
  await one.does("handoff", { id: "GS-2", note: "Yours.", recipient: "Lead", kind: "Agent" });
  await two.does("claim", { id: "GS-2" });
  const wait = { for: "The long test", wake: "Lead", minutes: 60 };
  await two.does("release", { id: "GS-2", note: "It runs until noon.", wait });
  await two.does("endWait", { id: "GS-2", note: "It's over.", outcome: "result" });
  await one.looks("closing");
}
