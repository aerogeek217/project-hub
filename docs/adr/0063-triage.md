# 0063 · Triage

Accepted and built in B64. Builds on ADR 0027, 0044 and 0058. Relates to H37, H18, H31, H36 and H38. The rules as they hold are in [SECURITY](../../SECURITY.md), under Triage. This record says why. [ADR 0066](0066-five-pages.md) amends who sorts what agents report and suggest: a coordinator first, at every level.

**Problem.** What agents reported and suggested waited for the owner one by one, with two answers: accept or dismiss. There was no way to say that something is already covered, or that an idea is good but not now. The owner said that agents should decide in Delegated, preferably the one that coordinates. They also expect a bug they report themselves to be sorted and worked into the work it belongs to, unless they mark it as a priority. And an agent could start work on something nobody had accepted, and in Checkpoints accept its own report.

A **report** says that something is wrong or needs doing. An **idea** is something the product could do. An **entry** is either of them while it waits. A **coordinator** is any agent with full access that didn't report it.

**Decision**

- **Entries stay items,** as proposed requirements and dropped notes stay what they are. The Inbox lists those that wait for the owner.
- **Four answers and a way back:** accept, merge, park, drop, and put back. An agent can only put an entry back in triage, and never straight into the plan.
- **Who decides goes by the level.** In Hands-on and Checkpoints the owner does, and agents can advise. In Delegated a coordinator does, and never the agent that reported it. With no agent of full access connected, everything waits for the owner.
- **An idea worth building goes to the owner at every level,** because it changes what the product does. The owner was told this and can still change it.
- **A coordinator places the owner's own bug,** in Checkpoints and Delegated, without asking, because the owner has already said that it is a bug. It never puts one away. In Hands-on the owner places it.
- **In Checkpoints nobody sends agents to look through the entries.** They do that when the owner asks. The owner was told this too.
- **An agent is told what to do where it looks.** `queue` shows what waits for it, `says` names one call that works for it, and `reports` tells it what became of what it reported. A new report is answered with what looks like it, by the words in the title. That is a hint and decides nothing.
- **Agents send the same call at every level,** and Hub decides what it means: done, or advice. An agent doesn't have to know the level to get it right.
- **An answer that isn't the coordinator's to give is kept as advice and leaves the entry to the owner.** The coordinator did the looking, so the owner should get what it found. Hub refuses only what can't be done at all.
- **No agent puts away planned work the owner reported or accepted.** Otherwise it could accept the owner's bug and put it away right after.
- **An agent merges only into planned work.** So merges by agents can't go in a circle, and an entry has one reporter to go by.
- **No agent works on an entry or on anything under one,** nor takes planned work out from under one. Otherwise it could work on it somewhere else.
- **Who reported it goes by the rules B63 has for who did some work.** The history already holds the session and the name, so nothing new is stored.
- **A coordinator can accept a report that is linked to a requirement.** Before, only the owner could (ADR 0044, B62), which in Delegated would send most good bug reports to them. The link still counts as an agent's, so it can't hide the last piece of a requirement.
- **A merge writes only on the entry that is merged,** because an agent may be working on the other.
- **The owner's pictures go to `_hub`,** beside those of agents, so an agent that fixes the bug can open them. The window saves each one anew and small enough to keep, and takes much larger ones, because phones write such photos. The files come first and the catalog last, so a bug never names a picture that isn't there.

**What is stored,** all of it in schema 35

| Where | What |
|---|---|
| On an item | `suggestion` can be `parked`. `into` says where a merged one went, or which requirement it became. `origin` says whether it is a report or an idea |
| A `triage` entry in the history | The outcome, `into`, the work it was placed under, whether it is only advice, and whether it is left to the owner. The note and `doneBy` are where other entries have them |
| A `create` entry | Up to four pictures |

- **A merged item is also `dismissed`,** and so is one that became a requirement, so everything that hides dismissed work already hides it.
- **Advice is on the history entry and never on the item.** The item in such an entry is as it was.
- **Pictures are on the `create` entry,** because each later entry repeats the whole item.
- **Who an entry waits for is worked out and never stored,** so a changed level or a connection that comes or goes counts at once.
- **A priority bug is two entries in one write:** an `order` with the bug on top, and the bug with its pictures. A requirement made from an entry is two as well: a `triage` entry and the requirement.
- **An older item has no `origin`.** It is a report when its description starts with "Scope", as `issue` writes it, and otherwise an idea.

**Migration.** Schema 35 changes no table and converts nothing. An older build can't read a parked item or a `triage` entry. To roll back, restore the backup Hub made first with the older build. What was written since is lost.

**Turned down**

- Refusing an answer that is only the owner's to give, and telling the agent to send it again as advice. An agent that gives up there leaves the owner with nothing.
- Letting an agent merge one entry into another. It needs rules for circles, for several reporters, and for what happens to the first when the second is dropped.
- One new record for reports, ideas, proposals and notes. It would need a migration and a second copy of keys, history, links and search.
- A fifth state for merged. About 30 places would have to learn it, and all of them would treat it as dismissed.
- Fields of their own for the steps and for what should happen. They go in the description under headings, as `issue` does.
- Pictures in every backup. A backup is made daily and none is deleted.
- Having Hub work out when an agent is alone, so that it may settle its own reports. Hub can't see who else would look.
- Taking an agent's old `accept` and `dismiss` to mean `triage`. They carry no reason.
- Accepting many entries at once. Accepted work is what agents start on, so somebody should have read it.
- Entries that expire. Filling the list would then be a way to make something disappear.
- Having a model find entries that look alike. Shared words in the titles can be explained.
- Letting an agent mark its report as a priority, or advise that. It can say in the text how urgent it is.
