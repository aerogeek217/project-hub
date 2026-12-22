# 0063 · Triage

Accepted for B64. Built so far are step 1, the documents and the storage, and step 3, the owner's pictures without the form. The rules, the tools and the screens come in the other steps, and SECURITY.md says which. Builds on ADR 0027, 0044 and 0058. Relates to H37, H18, H31, H36 and H38.

**Problem.** What agents report and suggest waits for the owner one by one, with two answers: accept or dismiss. There is no way to say that something is already covered, or that an idea is good but not now. The owner said that agents should decide in Delegated, preferably the one that coordinates. They also expect a bug they report themselves to be sorted and worked into the work it belongs to, unless they mark it as a priority. Several rules didn't hold either: an agent could start work on something nobody had accepted, and in Checkpoints it could accept its own report.

A **report** says that something is wrong or needs doing. An **idea** is something the product could do. An **entry** is either of them while it waits. A **coordinator** is any agent with full access that didn't report it.

**Decision.**

- **Entries stay items.** Agents' reports and ideas are items with an open suggestion, proposed requirements are requirements, and dropped notes are files, all as before. One list will show them together.
- **Four answers and a way back.** Accept makes it planned work. Merge says that something else covers it. Park keeps an idea for later. Drop puts it away. Put back returns it to triage.
- **Who decides on what agents report goes by the level.** In Hands-on the owner does. In Checkpoints agents can advise and the owner confirms. In Delegated a coordinator does, and never the agent that reported it.
- **An idea worth building goes to the owner at every level,** with the coordinator's advice, because it changes what the product does. A coordinator can merge, park or drop the others. The owner was told this and can still change it.
- **The owner's own bug is placed by a coordinator,** in Checkpoints and in Delegated. It accepts the bug under the work it belongs to or merges it into work that covers it, without asking, because the owner has already said that it is a bug. It never parks or drops one. In Hands-on the owner places it. A bug marked as a priority skips triage and stands first in Up next.
- **In Checkpoints nobody sends agents to look through the entries.** They do that when the owner asks. The owner was told this too.
- **Agents send the same call at every level,** and Hub decides what it means: refused, advice, or done. An agent doesn't have to know the level to get it right.
- **An agent gives a reason every time,** except when it withdraws its own report.
- **An agent can leave an entry to the owner,** and then no agent settles it until the owner has answered. Another one can only add advice. What the owner puts back after an agent decided on it is theirs in the same way.
- **Who reported it** goes by the rules B63 has for who did some work: by session in Delegated, and by name elsewhere. The history already holds both, so nothing new is stored for it. A coordinator that decides on what its own helper reported says so with `doneBy`, as on a close, and Hub records it as its word.
- **A linked report can be accepted by a coordinator.** Before, only the owner could accept one that is linked to a requirement (ADR 0044, B62). In Delegated that would send most good bug reports to them. The link still counts as one an agent made, just as when the same agent creates planned work with that link, so it can't hide the last piece of a requirement. A report that is already Done still goes to the owner, since accepting it could finish the requirement at once.
- **A merge writes only on the entry that is merged,** because an agent may be working on the other. The other work shows the merged text.
- **The owner's pictures go to `_hub`,** beside those of agents, so an agent that fixes the bug can open them. They have the same limits and the same cleanup. The window sends the bytes and Hub picks the name and the place. The files come first and the catalog last, so a bug never names a picture that isn't there, and Hub takes its files back when the bug can't be saved.
- **`accept` and `dismiss` from an agent are refused on an entry,** with words that name `triage`. An agent can still dismiss what it reported itself, as ADR 0044 promises.

**What is stored,** all of it in schema 35:

| Where | What |
|---|---|
| On an item | `suggestion` can be `parked`. `into` says where a merged one went, or which requirement it became. `origin` says whether it is a report or an idea |
| A `triage` entry in the history | The outcome, `into`, the work it was placed under, whether it is only advice, and whether it is left to the owner. The note and `doneBy` are where other entries have them |
| A `create` entry | Up to four pictures |

- **A merged item is also `dismissed`,** so everything that hides dismissed work already hides it.
- **Advice is on the history entry and never on the item.** The item in such an entry is as it was.
- **Pictures are on the `create` entry and not on the item,** because each later entry repeats the whole item.
- **Who an entry waits for is worked out and never stored,** so a changed level or a connection that comes or goes counts at once.
- **An older item has no `origin`.** It is a report when its description starts with "Scope", as `issue` writes it, and otherwise an idea.

**Limits.**

- In Delegated one agent can report something and settle it, by a new session or a helper that did nothing. That follows from trusting the coordinator. The note and the list of what agents decided are what is left.
- Hub can't tell an idea that was filed as a report.
- An agent with full access can still create planned work itself in Checkpoints and Delegated, and so go round triage.
- What agents decided is shown to the owner afterwards and never waits for them.

**Migration.** Schema 35 changes no table and converts nothing. An older build can't read a parked item or a `triage` entry, so the number has to change. Hub makes a backup first. To roll back, restore that backup with the older build. What was written since is lost.

**Rejected.**

- One new record for reports, ideas, proposals and notes. It would need a migration and a second copy of keys, history, links and search.
- A fifth state for merged. About 30 places would have to learn it, and all of them would treat it as dismissed.
- Fields of their own for the steps and for what should happen. They go in the description under headings, as `issue` does, so every place that shows a description shows them.
- Pictures in every backup. A backup is made daily and none is deleted, and ADR 0044 turned this down for agents' pictures too.
- Working out by itself when an agent is alone, so that it may settle its own reports. Hub can't see who else would look.
- Taking an agent's old `accept` and `dismiss` to mean `triage`. They carry no reason, so the agent is told which call to use.
- Accepting many entries at once. Accepted work is what agents start on, so somebody should have read it.
- Entries that expire. Filling the list would then be a way to make something disappear.
- Having a model find entries that look alike. Shared words in the titles can be explained, and they are only a hint.
- A priority as advice. Nothing on the way to Up next asks for one.
