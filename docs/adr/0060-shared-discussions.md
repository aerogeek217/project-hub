# 0060 · One discussion shared between projects

Accepted for B85 (PH-14). The owner can share one discussion with another project, or with one agent there. Builds on ADR 0052, 0058 and 0059. Relates to C03, W03, W14, A04 and H18.

**Problem.** Two projects that meet at an interface have one question between them. Their agents hold grants for one project each, so the owner copies messages from one to the other, and two copies of the decision drift apart.

**Decision.**

- **A discussion belongs to one project, and stays there.** Sharing it is an entry in it, `share`, that names the other project, one agent there or everyone with access to it, and the first message they can read. There is one conversation, with the same message IDs, numbers and outcome for all.
- **New discussions stay in their project.** Nothing is shared by starting, mentioning or addressing. A name in another project gets nothing until someone shares.
- **What came before is shared only when that is said.** `from` has no default: the opening message for all of it, a later one, or `null` for only what is written from then on. The subject, the kind, who asked, who was asked and whether it is open always show. Only a topic on an issue whose title is the first line of a message they can't read has a neutral one there (ADR 0079). The form says how many messages and outcomes that gives, and how many stay private. `share` names the revision that was read, as `resolve` does, so a message written while the form was open is not shared unread. Sharing only what comes next needs no such check.
- **One function decides what a project can see,** `seenFrom` in packages/core/discussions.ts. Search, lists, counts, unread marks, cursors, the feed, the queue and the check before each write all work on what it returns. A guest is told how many earlier messages there are, and nothing of what they say. A reply to one of them, or an outcome that rests on one, is given without the reference.
- **For any other project it does not exist.** An ID, a message link or a cursor from it gives the same reply as one that was made up. So does an agent of the right project when only another was named.
- **Each project sees its own work only.** Anyone who takes part can link items of the project they write from, and the owner can create follow-ups there. Items of another project are left out, with their titles, keys and IDs, for the discussion's own project too. No project's grants, work or files open up.
- **Only the owner, or an agent with full access, shares and stops sharing.** Both can already read and write in both projects. An agent with a grant for one project cannot name another, so it asks the owner. A guest cannot pass the discussion on.
- **Whoever writes says who can read it.** Once a discussion is shared, `reply` and `reopen` need `audience: "shared"`. Without it they are refused and the writer is told why. A reply written for one project is then not read in another because the owner shared it a minute earlier. `resolve` names the revision that was read, which covers it.
- **Guests are who they are there.** An agent that writes from another project is shown with that project. An agent of the same name in the discussion's own project is someone else: what one has read, been given, follows or acknowledged says nothing about the other. A question put to a name is for that name in each project that has the discussion, since a name is all the asker knows (ADR 0052). The owner chooses those names.
- **A guest can tell that there is more, not what it is.** It sees how many earlier messages there are, the revision, when it last changed, and whether it is answered or resolved. An outcome that was not shared cannot be replaced from there, and the reply does not say whose it is.
- **The feed and the queue work as before** (ADR 0059), from the guest's own project. A guest who has been told nothing of it yet gets one `shared` row as news. An agent with full access finds a question in the queue once, under the discussion's own project, and so does the owner on Now.
- **Stopping is an entry too.** From then on the project reads, finds, gets and writes nothing of it. An old cursor still works for the rest. A retry of a write it made before is refused. What was said stays in the discussion, with who could read it and when, for its own project. What a guest was already given cannot be taken back.

**In Messages** (B135) the owner reads the whole discussion once, under its own project. A line stands where the other project's part begins, so a mistake shows at once.

**A team is a project here,** and the owner is the only person who uses Hub. There is no sharing with a person outside it.

**Migration.** Schema 33 adds an index on what is shared with a project. The number rises because an older build cannot read the new entries. Nothing is converted, and nothing is shared by upgrading. A backup is taken first. To roll back, restore it with the matching build: what was shared and written since is lost with it. Tools level 17.

**Consequences.**

- Agents of older connectors can read a shared discussion, and are told in words why a reply without `audience` was refused.
- Message numbers show a guest that something came before, and how much.
- An export of the catalog holds every discussion once, under its own project, with whom it was shared.

**Rejected.**

- A copy for each project, kept in step. Two records of one decision is the problem to solve.
- A project for shared discussions. Whoever has access to it would read all of them.
- A grant for two projects. It would give work and items with it.
- Hiding by message instead of from a message on. What is left out of the middle changes what the rest means, and the reader would not know.
- Asking agents for a list of who can read each message. The list can change between reading and writing, and `shared` says what matters.
