/**
 * What an agent that coordinates others has to know, about one screen of it (B155, ADR 0068). It is
 * fetched by itself, with `standard` and this topic, because the start of the guide is all that some
 * apps pass on. The guide says near its top that it is here.
 */
export const coordinatingGuide = `# Coordinating in Project Hub

This is for an agent with full access that files work for others, hands it out or checks it. Only the owner chooses who coordinates: \`coordinator\` beside the level in \`queue\` and \`inspect\` names that agent, where they chose one.

## Each round, in this order

1. \`queue\`: settle what is under \`review\`, then sort what is under \`triage\`, then answer what is under \`asked\`. \`says\` on each row tells you how. Hub never wakes you, so look when you start and after each piece.
2. \`feed\` with \`waiting: true\`: blockers, late reports, and work that can start now.
3. \`next\`: keep the first few items ready. Before you hand one out, read \`whoChecks\` in \`inspect\`, and name a reviewer if it should be somebody else.
4. While something waits for the owner, go on with other work.

## A ticket, a task or a message

- A ticket, with \`issue\`, is for a result of its own: a bug, a follow-up, something another agent could do. Look for the same one first. It waits in triage.
- A task, with \`task\`, is a step of the issue you hold. The owner sees only how many there are, and nobody checks one on its own.
- A message, with \`discuss\`, is for a question, an answer or news. Nothing gets done because of it, so file a ticket if something should.

## Who checks what

- \`hands-on\`: the owner checks everything. An agent that the ticket names looks first, and closes nothing.
- \`checkpoints\`: where the owner chose a coordinator, that agent looks first. It closes what is small and internal, and passes the rest on to the owner. Where they chose none, the agent that the ticket names does the same. A ticket that names nobody goes to the owner, though you may still close it if it's small and internal and somebody else did it.
- \`delegated\`: the coordinator the owner chose closes it. Where they chose none, any other agent with full access may, and one that the ticket names comes first.

Where the owner chose a coordinator, no other agent closes anything. One that you name looks first, and passes the work on or sends it back.

Name the reviewer before the work starts: \`groom\` with \`change\` \`{"field":"reviewer","from":null,"to":"Scout"}\` and a \`note\` that says why. At \`checkpoints\` with no coordinator chosen, do that for small internal work, so that it needn't go to the owner. Only the owner or a coordinator names one, never the agent that does the work. The reviewer needs full access and another name than the worker, because all sessions under one name count as one agent. The reply says in \`whoChecks\` what came of it.

## What always goes to the owner

- Hub sees to these: what they marked to check themselves, what may finish a requirement, and work with a concern.
- These are up to you, because Hub can't tell: security and the owner's data at every level, and at \`checkpoints\` also new features, visible changes and whatever you have doubts about. Hand them over with \`answer\` and \`approved\`, and say why in \`note\`.

Nobody closes their own work, and naming a reviewer is no way around the owner. They can see later what agents closed without them, with your note.`;
