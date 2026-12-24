# 0078 · The lists that Hub relies on

Accepted for B154, with H06 and W17. Extends ADR 0018 and 0021.

**Problem.** The owner can change the statuses, priorities, types and columns in Settings, and asked what Hub relies on. Hub goes by the ID of an entry and never by its name, and its own types, stages and lanes couldn't be removed. Three things could still go wrong. Hub kept agents away from a paused project by the ID `Paused`, so a status such as On hold in its place let them in again. A type called Bug worked like a task, a lane could be called Done, and Doing and Done could swap names. And an agent with full access could change every list, also the order of priorities, which decides what is worked on first.

**Decision.**

- **The owner says which statuses rest.** `resting` on a project status means that Hub offers agents nothing from those projects, and one rule in `later.ts` decides it for every place that offers work. `next` gives `inactive` with the owner's name for the status, the feed has no alert that something is ready, Give out work leaves the project out, the notes folder lists nothing under Next up, and the backlog and "Work on this?" say it. A status that counts as completed always rests. Where the field isn't there, only Paused does, so nothing changes for anyone who has changed nothing. What the owner gave an agent by name is ready for that agent all the same, as it is under an epic in Later. It stops no claim, as before: an agent that the owner asks can still work there.
- **A name can't say something else than Hub does.** `listNames.ts` has the names that Hub uses in the lists of types, stages and lanes, among them Bug, Idea and Done, which aren't entries of those lists. An entry can have such a name when it does just that. Only a new name is refused, and one from before the rule stays, since the owner couldn't save anything else until they had renamed it.
- **Every text says the owner's names** (`names.ts`). Agents read the owner's name with Hub's behind it where the two differ, as in “Someday (Later)”, since the tools go on taking Hub's. The guide is the same for everyone, so it has Hub's names and says so. Where a text only tells how something stands, it uses plain words such as “once DE-1 is done”.
- **The lists are the owner's.** An agent can add categories and tags to the end of theirs. Every other change is refused with a reason, in the core, whatever the way in.
- **Settings shows it.** A lock stands where the bin would be, and a line under each entry says what Hub does with it.

**Rejected.** Going by names, such as On hold or Paused: nobody could know which ones count. Fixed names for what Hub needs: renaming is safe, and people have their own words. Refusing a name when the catalog is read: a catalog with such a name wouldn't open. Refusing claims in a project that rests: the owner may ask one agent for one thing there.

**Migration.** Schema 39, with no table change, and nothing is converted. A build from before can't read `resting`, and would send agents to those projects if it could. **Roll back** by restoring the snapshot from before the upgrade with the build from then.
