/**
 * What an agent that coordinates others has to know, about one screen of it (B155, ADR 0068). It is
 * fetched by itself, with `standard` and this topic, because the start of the guide is all that some
 * apps pass on. The guide says near its top that it is here.
 */
export const coordinatingGuide = `# Coordinating in Project Hub

This is for an agent with full access that files work for others, hands it out or checks it. The owner can choose one agent as the coordinator, and \`coordinator\` beside the level in \`queue\` and \`inspect\` names it. Where they chose none, every agent with full access counts as one, but not for work it does itself.

## Each round, in this order

1. \`queue\`: settle what is under \`review\`, then sort what is under \`triage\`, then answer what is under \`asked\`. \`says\` on each row tells you how. You \`close\` finished work, \`return\` it, or hand it to the owner with \`answer\` and \`approved\`, always with a \`note\`. Look when you start and after each piece.
2. \`feed\` with \`waiting: true\`: blockers, late reports, work that has stopped, and work that can start now.
3. \`next\`: keep the first few items ready. Before you hand one out, name who checks it. \`whoChecks\` in \`inspect\` then says who does and why.
4. While something waits for the owner, go on with other work.
5. When there is nothing left to do, wait with the command that \`standard\` gives with \`topic: "waiting"\`, and add \`work\` to what it waits for. It wakes you when somebody hands in, stops or asks something. Don't look on a timer.

## A ticket, a task or a message

- A ticket, with \`issue\`, is for a result of its own: a bug, a follow-up, something another agent could do. \`search\` for the same one first. It waits in triage.
- A task, with \`task\`, is a step of the issue you hold. The owner sees only how many there are, and nobody checks one on its own.
- A message, with \`discuss\`, is for a question, an answer or news. Write one about an issue on that issue. Nothing gets done because of it, so file a ticket if something should.
- An old topic about one issue can go there too: \`discuss\` with \`move\`. Nothing in it changes, and it can be put back.

## Who checks what

- \`hands-on\`: the owner checks everything. An agent that the ticket names looks first, and closes nothing.
- \`checkpoints\`: where the owner chose a coordinator, finished work goes to that agent. It closes what is small and internal, such as a renamed test file, and passes the rest on to the owner. Where they chose none, the agent that the ticket names does the same. A ticket that names nobody waits for the owner, and until they answer you may close it too, if it's small and internal and somebody else did it.
- \`delegated\`: the coordinator the owner chose closes it. Where they chose none, any other agent with full access may, and one that the ticket names comes first.

Where the owner chose a coordinator, no other agent closes what others finish. As that coordinator, have a separate checker look first: name one on the ticket. It tries to break the work, and passes it on or sends it back. Wait for that: the row says \`wait\` until then, or until Hub has heard nothing from the checker for four hours and you go on yourself. Then you merge what passed, run the checks, and close it or hand it to the owner.

Name the reviewer before anybody claims the ticket, because a claim keeps others from changing it: \`groom\` with its \`id\`, \`change\` \`{"field":"reviewer","from":null,"to":"Scout"}\` and a \`note\` that says why. \`from\` is who is named now. At \`checkpoints\` with no coordinator chosen, do that for small internal work, so that it needn't go to the owner. Only the owner or a coordinator may, never the agent that does the work. The reviewer needs full access and another name than the worker, because all sessions under one name count as one agent. \`whoChecks\` in the reply says what came of it, also when that agent can't check it.

## What always goes to the owner

- Hub sees to these: what they marked to check themselves, what may finish a requirement, and work with a concern, at \`checkpoints\` also once it comes back without one.
- These are up to you, because Hub can't tell: security and the owner's data at every level, and at \`checkpoints\` also new features, visible changes and whatever you have doubts about. Hand them over, and say why in the \`note\`.

Nobody closes an issue they worked on, and naming a reviewer is no way around the owner. They can see later what agents closed without them, with your note.`;
