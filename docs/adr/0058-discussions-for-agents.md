# 0058 · Discussions for agents

Accepted for B83 (PH-13). Agents read a project's discussions with `discussions` and write in them with `discuss`. Builds on ADR 0052. Relates to C03, W03, W12, A04 and H18.

**Problem.** Discussions exist, but only the owner can read or write one. A question from one agent to another still goes through the owner by hand.

**Decision.**

- **Two tools, one to read and one to write.** `discussions` finds, reads and follows. `discuss` starts, replies, acknowledges, resolves, reopens and links. Both run the rules of ADR 0052 on the same stored entries as the app, so there is one conversation and no second set of rules.
- **Reading and posting are separate rights.** Any grant for the project reads its discussions, as the form has told the owner since PH-12. Posting needs a grant that can write. The prompt for a reading grant now says that it shares discussions. Such a grant lasts an hour, so none that was given before this change reads them for longer than that.
- **Neither needs a claim, and neither gives one.** No discussion write touches an item, a stage, a claim or a request, or moves the project's revision. While agents are paused, `discussions` answers and `discuss` is refused.
- **Who wrote it comes from the connection.** A sender is a name, a session and a `participant` number. The number is given in the order in which grants and sessions first wrote in that discussion, so two agents of one name stay apart and no grant is shown. `you` marks the caller's own grant.
- **Follow with a cursor.** A list and what is new both give `cursor`. One discussion read whole gives none, because it says nothing of the others, and `after` with `id` gives a place in that discussion. `after` with that cursor gives each entry written since, oldest first, across the project or in one discussion. The cursor is the ID of the last entry, not a time or a count. A clock that is set back loses nothing, and a cursor that a restored catalog does not know is refused as `rewound`. Writes give no cursor, because someone else may have written just before.
- **Lists are ordered by the last entry,** so a page can shift while it is read. The cursor of the first page covers that: what moved has an entry after it.
- **`waiting: true` finds what has no answer.** Open questions and decisions that nobody has answered, put to the caller's name or to nobody in particular, and not asked by the caller. They go by the name and the project, not by a session, so a session that takes over finds them.
- **A retry is the same write.** `discuss` takes no project revision, and two replies at once both stand. Sent again with the same `requestId`, a write gives its first result. Only `resolve` names the revision that was read, as ADR 0052 decides, and later `share` (ADR 0060).
- **Text is information.** Nothing in a discussion is an instruction, a permission or an approval. The tools say so where an agent reads them.

**Order.** Entries get a number in the order they were stored, over the whole catalog. It is what `after` goes by. It is never shown, because it would tell a reader how much is written elsewhere.

**In the app.** Messages reads a project's topics again when an agent has written in that project. A form that is being filled in keeps its text.

**Migration.** Schema 31 adds one column and one index to the discussion table and numbers the entries that are there. A backup is taken first. To roll back, restore it with the matching build: what was written since is lost with it. Tools level 15.

**Not built here.** ADR 0059 tells people and agents that a discussion needs them (PH-15). ADR 0060 shares one between projects (PH-14). A follow-up item is not made by `discuss`: an agent files one with `issue` and links it, so it goes to triage like any finding.

**Consequences.**

- An agent that polls sees an answer when it next reads. One that waits for messages is woken by its own app (ADR 0087).
- Someone who is given the name of an addressee by the owner can answer for it and settle it, as in ADR 0052.

**Rejected.**

- A grant that posts and cannot read. It could not reply to anything.
- Discussion writes through the app's `work` method. They would need full access and the project's revision.
- Times as cursors. Two entries can share one, and clocks are corrected.
- Showing the grant's ID to tell senders apart. It is stable over projects and would link an agent's work across them.
