# 0083 · Agents find their work with less reading

Accepted for B161, with A04. Changes ADR 0039, where the issue standard stood unchanged beside the guide.

**Problem.** An agent read about 109,000 characters of Hub's guide and tools before it did anything, much of it two or three times. To find what was in Doing in a project of 500 items it read all of them, 25 at a time, in 20 calls.

**Decision, for finding work.**

- **`list` can be narrowed** by `stage`, `epic`, `who` has it and what is `ready`, all at once. `who` takes a name, `me` or `nobody`. `ready` goes by the rule of `next`, so it never offers what is held, blocked, taken or in an epic under Later.
- **With `short` a row says what it is, where it stands and who has it.** A step of an agent's own, an epic and what isn't planned still say so in one word, or somebody would claim them. So does work that somebody began and nobody has any more: `who` still names who that was, and `free` says that others can take it up. What the owner gave somebody, or what was handed to them, isn't free. A page of short rows ends at 4,500 characters and not after a number of rows, so a long title can't make it large.
- **Without a stage finished work is left out,** and the reply says how much, with the words that ask for it. Only what is Done is left out. What was dropped, merged or parked stays, since an agent looks there to see whether something was reported before.
- **A place in the list never moves.** `offset` counts all items in the order they were made, and nobody can take one away. So a page goes on at the right place, also when something was finished in between.
- **What Hub doesn't know is refused with what there is:** the stages with the owner's own names for them, or the epics. A name that has nothing gives an empty list with the names that do, since a slip would look like no work. The owner can name two stages alike, or one like Hub's own Triage. The name as it is written counts first, and where several fit, all of them do, so that no work is left out unseen.
- **`ready` keeps the order of the list,** since pages go by it. The owner's order is in `next`.

**Decision, for what is read at the start.**

- **Each rule stands once.** The guide has what holds everywhere. What belongs to one tool is in its description, and what matters in one case is in the reply that brings it, or in the refusal. A rule that Hub enforces with a clear reason needs no sentence. One that is only words stays. The text the owner copies in Details and the README of the context folder are made of the same parts.
- **The list of tools gives of each field what a program needs to call it right:** its name, its kind, the values it can have, and whether it's needed. Limits that hardly anything reaches, patterns, and that no other field is taken are left out. So is the ID of a request where the connector makes it.
- **So a call in the wrong form is now told what is wrong:** which field is missing, which one Hub doesn't take and which there are, which is too long and by how much. Before, it only said `invalid`. Of the agent's own text, `why` repeats no more than the names of fields, and only where they read like names.
- **A refusal says what to do now.** `claimed`, `expired`, `paused` and `unavailable` came without a word, so an agent had to guess whether its claim had run out or was never there, and whether an item doesn't exist or Hub was closed. Each has its words now, the same for what isn't there and for what the agent may not see. The connector says what only it can know: that Hub didn't answer, or that Hub is older than it.
- **A test holds the total,** as an agent's program gets it, at half of what it was.

**Measured,** in characters. For the guide and the tools it is what a program gets as it connects and asks which tools there are:

| What an agent reads | Before | Now |
|---|---|---|
| The guide | 34,318 | 15,635 |
| The 33 tools with their parameters | 75,021 | 36,925 |
| Both | 109,339 | 52,560 |
| What is in Doing, 20 of 500 items | 151,022 in 20 calls | 2,423 in one |
| What is in Doing, 20 of 2,000 items | 606,504 in 80 calls | 2,450 in one |
| All that isn't finished, 200 of 500 items | 151,022 in 20 calls | 25,406 in 6, short |
| The first page of `list`, with nothing asked | 7,493 | 7,611 |

**Rejected.** Fewer tools, each with more to it: an agent then has to read about all of it to use a part, and older ones would stop working. A question in plain words for `list`: a filter can't be misread. A search is a tool of its own since B162 (ADR 0084). Descriptions of one line each with the rest in `standard`: some programs show only the descriptions, and an agent then calls a tool wrongly. Leaving out what was dropped as well: the same things would be reported again. Short rows for everyone: older connectors and those who coordinate need what is in the way of each item.

**Migration.** None. Tools level 32. A connector from before can't ask for finished work, so it goes on getting the whole list, and everything else that it asks is answered as before. Agents get the short guide and descriptions once they are started again. Roll back with the build before.
