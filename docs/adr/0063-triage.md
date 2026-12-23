# 0063 · Triage

Accepted for B64. Built so far are step 1, the documents and the storage, step 2, the rules, step 3, the owner's pictures without the form, step 4, the agents' tools, and step 5, the owner's screens. The form where the owner reports a bug or adds an idea comes in step 6. Builds on ADR 0027, 0044 and 0058. Relates to H37, H18, H31, H36 and H38.

**Problem.** What agents reported and suggested waited for the owner one by one, with two answers: accept or dismiss. There was no way to say that something is already covered, or that an idea is good but not now. The owner said that agents should decide in Delegated, preferably the one that coordinates. They also expect a bug they report themselves to be sorted and worked into the work it belongs to, unless they mark it as a priority. Several rules didn't hold either: an agent could start work on something nobody had accepted, and in Checkpoints it could accept its own report.

A **report** says that something is wrong or needs doing. An **idea** is something the product could do. An **entry** is either of them while it waits. A **coordinator** is any agent with full access that didn't report it.

**Decision.**

- **Entries stay items.** Agents' reports and ideas are items with an open suggestion, proposed requirements are requirements, and dropped notes are files, all as before. **Triage** on Requests shows them in one list.
- **Four answers and a way back.** Accept makes it planned work. Merge says that something else covers it. Park keeps an idea for later. Drop puts it away. Put back returns it to triage. The owner can accept what was parked or dropped at once. An agent can only put it back, and never straight into the plan.
- **Who decides on what agents report goes by the level.** In Hands-on and in Checkpoints the owner does, and agents can advise. In Delegated a coordinator does, and never the agent that reported it. While no agent with full access is connected, everything waits for the owner, who can also answer at any time what waits for a coordinator.
- **An idea worth building goes to the owner at every level,** with the coordinator's advice, because it changes what the product does. A coordinator can merge, park or drop the others. The owner was told this and can still change it.
- **The owner's own bug is placed by a coordinator,** in Checkpoints and in Delegated. It accepts the bug under the work it belongs to or merges it into work that covers it, without asking, because the owner has already said that it is a bug. It never parks or drops one, and no agent puts one away later either, once it is planned or when it was a priority. In Hands-on the owner places it. A bug marked as a priority skips triage and stands first in Up next.
- **In Checkpoints nobody sends agents to look through the entries.** They do that when the owner asks. The owner was told this too.
- **An agent is told what to do where it looks.** `queue` shows a coordinator what waits for it, `says` names one call that works for that agent, and `reports` tells whoever reported something what became of it. The reply to a new report names what looks like it, by the words in the title, so that the same isn't reported twice, and `queue` names it for the coordinator. That is a hint and decides nothing.
- **Agents send the same call at every level,** and Hub decides what it means: done, or advice. An agent doesn't have to know the level to get it right. Hub refuses only what can't be done at all, such as a merge into finished work, an answer with no reason, or a coordinator's answer on its own report.
- **An answer that isn't the coordinator's to give is kept as advice and leaves the entry to the owner.** This is one rule for accepting an idea worth building, for a place where the owner checks less or decides alone, and for work that would be left waiting. It also covers putting away an entry that somebody has begun, that the owner marked to check themselves or that has other work under it, and parking or dropping one that something was merged into. The coordinator did the looking, so the owner should get what it found.
- **An agent gives a reason every time,** also when it withdraws its own report. Where agents are told apart by name, it may be another session that withdraws it.
- **Some entries are with the owner, and no agent settles them:** what an agent left to them, what they put back once an agent has ever answered it, and what they were asked a question about. Another agent can only add advice.
- **A coordinator puts back only what an agent decided,** in Delegated, and not what it reported itself. It is the owner's once they have written on it or marked it to check themselves, when it is linked to a requirement, and when other work is in it, under it or, after a merge, waits for it. Work that somebody has begun, or that was put away after it was planned, doesn't go back to triage at all.
- **No agent puts away planned work that the owner reported or accepted,** or that something of the owner's was merged into. Otherwise it could accept the owner's bug and put it away right after.
- **An agent merges only into planned work.** Of two entries that say the same it accepts one and merges the other into it. So merges by agents can't go in a circle, and an entry has one reporter to go by. The owner can merge one entry into another.
- **No agent works on an entry or on anything under one,** nor on what was parked, merged or dropped there. The same goes for planned work that the owner put away, which an agent could take up before B64. What an agent had begun by then it can still finish. Nor does an agent take planned work out from under any of these, by a move or by putting it back in triage. Otherwise it could work on it somewhere else.
- **Only the agent that reported an entry changes its text,** and nobody but the owner does once it is with them. Others add what they know as a comment.
- **Nothing is accepted or merged into a place where nobody works,** by an agent or by the owner. It would count as planned, and no agent could start on it.
- **A bug that a check found goes to a check of its own once something was merged into it.** Before, it closed with the review of its fix. An agent could merge the owner's bug into it and be the only one who ever looked at that.
- **Who reported it** goes by the rules B63 has for who did some work: by session in Delegated, and by name elsewhere. The history already holds both, so nothing new is stored for it. An entry from before schema 17 has only the agent the item names as its creator. A coordinator that decides on what its own helper reported says so with `doneBy`, as on a close, and Hub records it as its word.
- **A linked report can be accepted by a coordinator.** Before, only the owner could accept one that is linked to a requirement (ADR 0044, B62). In Delegated that would send most good bug reports to them. The link still counts as one an agent made, just as when the same agent creates planned work with that link, so it can't hide the last piece of a requirement. A link the owner made on their own bug stays theirs. A report that is already Done still goes to the owner, since accepting it could finish the requirement at once.
- **A merge writes only on the entry that is merged,** because an agent may be working on the other. The other work shows the merged text.
- **The owner's pictures go to `_hub`,** beside those of agents, so an agent that fixes the bug can open them. They have the same cleanup. The limits are tighter, 4 MiB each and no WebP: the window saves each one anew as a PNG or JPEG, small enough for the owner to keep. It takes much larger ones, also with data after the end of the picture, because phones write such photos, and makes them smaller until they fit. Main has no such allowance. The window sends the bytes and Hub picks the name and the place. The files come first and the catalog last, so a bug never names a picture that isn't there, and Hub takes its files back when the bug can't be saved.
- **`accept` and `dismiss` from an agent are refused on an entry,** with words that name `triage`, its own reports included. ADR 0044 promises that an agent can take back its own finding. It still can, with `triage` and drop, except in Hands-on and once the entry is with the owner. There it is advice.

**What is stored,** all of it in schema 35:

| Where | What |
|---|---|
| On an item | `suggestion` can be `parked`. `into` says where a merged one went, or which requirement it became. `origin` says whether it is a report or an idea |
| A `triage` entry in the history | The outcome, `into`, the work it was placed under, whether it is only advice, and whether it is left to the owner. The note and `doneBy` are where other entries have them |
| A `create` entry | Up to four pictures |

- **A merged item is also `dismissed`,** and so is one that became a requirement, so everything that hides dismissed work already hides it.
- **Advice is on the history entry and never on the item.** The item in such an entry is as it was.
- **Pictures are on the `create` entry and not on the item,** because each later entry repeats the whole item.
- **Who an entry waits for is worked out and never stored,** so a changed level or a connection that comes or goes counts at once.
- **A priority bug is two entries in one write:** an `order` with the bug on top, and the bug itself, with its pictures if it has any. A requirement made from an entry is two as well: a `triage` entry that says what became of it, and the requirement.
- **An older item has no `origin`.** It is a report when its description starts with "Scope", as `issue` writes it, and otherwise an idea.

**Limits.**

- In Delegated one agent can report something and settle it, by a new session or a helper that did nothing. That follows from trusting the coordinator. The note and the list of what agents decided are what is left.
- Hub can't tell an idea that was filed as a report.
- An agent with full access can still create planned work itself in Checkpoints and Delegated, and so go round triage.
- What agents decided is shown to the owner afterwards and never waits for them.
- At most 50 entries under one agent's name wait in a project at once. A project has no limit of its own, or a few busy agents could keep the others from reporting a problem.
- An agent can't report a problem with the review of its own step once the work above is done, parked or put away, since the owner wouldn't see it there. It is told to file the problem with `issue`, and then it looks like any other report. In Delegated a coordinator decides on it unless the agent leaves it to the owner, as the refusal and the guide tell it to.

**Migration.** Schema 35 changes no table and converts nothing. An older build can't read a parked item or a `triage` entry, so the number has to change. Hub makes a backup first. To roll back, restore that backup with the older build. What was written since is lost.

**Rejected.**

- Refusing an answer that is only the owner's to give, and telling the agent to send it again as advice. It is one more call for the same outcome, and an agent that gives up there leaves the owner with nothing.
- Letting an agent merge one entry into another. It needs rules for circles, for several reporters, and for what happens to the first when the second is dropped.
- One new record for reports, ideas, proposals and notes. It would need a migration and a second copy of keys, history, links and search.
- A fifth state for merged. About 30 places would have to learn it, and all of them would treat it as dismissed.
- Fields of their own for the steps and for what should happen. They go in the description under headings, as `issue` does, so every place that shows a description shows them.
- Pictures in every backup. A backup is made daily and none is deleted, and ADR 0044 turned this down for agents' pictures too.
- Having Hub work out when an agent is alone, so that it may settle its own reports. Hub can't see who else would look.
- Taking an agent's old `accept` and `dismiss` to mean `triage`. They carry no reason, so the agent is told which call to use.
- Accepting many entries at once. Accepted work is what agents start on, so somebody should have read it.
- Entries that expire. Filling the list would then be a way to make something disappear.
- Having a model find entries that look alike. Shared words in the titles can be explained, and they are only a hint.
- Letting an agent mark its report as a priority, or advise that. It can say in the text how urgent it is, and only the owner puts a bug first.
