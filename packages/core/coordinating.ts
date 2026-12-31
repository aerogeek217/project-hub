/**
 * What an agent that coordinates others has to know, about one screen of it (B155, ADR 0068). It is
 * fetched by itself, with `standard` and this topic, because the start of the guide is all that some
 * apps pass on. The guide says near its top that it is here.
 */
export const coordinatingGuide = `# Coordinating in Project Hub

For agents with full access that file work for others, hand it out or review it. If the owner chose a coordinator, \`coordinator\` beside the level in \`queue\` and \`inspect\` names it. If not, every agent with full access counts as one, but not for work it does itself.

## Each round, in this order

1. \`queue\`: if the wait of a released issue is over, say so with \`endWait\` and start an agent on it. Then settle \`review\`, sort \`triage\` and answer \`asked\`. \`says\` on each row tells you how. You \`close\` finished work, \`return\` it, or hand it to the owner with \`answer\` and \`approved\`, always with a \`note\`. Look again after each.
2. \`feed\` with \`waiting: true\`: blockers, late reports, and work that has stopped or can start now.
3. \`next\`: keep the first few items ready. Before you hand one out, name its reviewer. \`whoChecks\` in \`inspect\` then says who does.
4. While something waits for the owner, go on with other work.
5. Chosen by name for all finished work? \`desktop\` with \`publish\` puts approved work online. Where nothing is chosen for that yet, \`suggest\` in it asks the owner.
6. Nothing left? Don't look on a timer: \`standard\` with \`topic: "waiting"\` gives a command that wakes you.

## A ticket, a task or a message

- A ticket, with \`issue\`, is for a result of its own: a bug, a follow-up, or work for another agent. \`search\` for the same one first. It waits in triage.
- If it needs the owner's computer, such as a Mac or a device, mark it before anyone claims it: \`groom\` with \`{"field":"computerOnly","from":false,"to":true}\` and a \`note\`. Then no agent in the cloud takes it.
- A task, with \`task\`, is a step of the issue you hold. Nobody reviews one on its own.
- A message, with \`discuss\`, is for a question, an answer or news. Write one about an issue on that issue, and \`move\` an old topic there. To get something done, file a ticket.

## Who reviews what

- \`hands-on\`: the owner reviews everything. An agent that the ticket names looks first, and closes nothing.
- \`checkpoints\`: where the owner chose a coordinator, finished work goes to that agent. It closes what is small and internal, and passes the rest on to the owner. Where they chose none, the agent that the ticket names does the same. A ticket that names nobody waits for the owner, and until they answer you may close it too, if it's small and internal and someone else did it.
- \`delegated\`: the coordinator the owner chose closes it. Where they chose none, any other agent with full access may, and one that the ticket names comes first.

Where the owner chose a coordinator, no other agent closes what others finish. As that coordinator, have a separate reviewer look first: name one on the ticket. It tries to break the work, and passes it on or sends it back. The row says \`wait\` until then, or until Hub hasn't heard from the reviewer for four hours. Then go on yourself. Then you merge what passed, run the tests, and close it or hand it to the owner.

Name the reviewer before anyone claims the ticket, because a claim keeps others from changing it: \`groom\` with its \`id\`, \`change\` \`{"field":"reviewer","from":null,"to":"Scout"}\` and a \`note\` that says why. \`from\` is who is named now. At \`checkpoints\` with no coordinator chosen, do that for small internal work, so it needn't go to the owner. Only the owner or a coordinator may, never the agent that does the work. The reviewer needs full access and another name than the worker, because all sessions under one name count as one agent.

## What always goes to the owner

- Hub sees to these: what they marked to review themselves, what may finish a requirement, and work with a concern, at \`checkpoints\` also once it comes back without one.
- These are up to you, because Hub can't tell: security and the owner's data at every level, and at \`checkpoints\` also new features, visible changes and whatever you have doubts about. Say why in the \`note\`.

Nobody closes an issue they worked on, and naming a reviewer is no way around the owner. They can see later what agents closed without them.`;
