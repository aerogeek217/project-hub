# 0052 · Discussions in a project

Proposed. The contract, core rules and tests are built (B77, PH-12, first part). Nothing stores or shows a discussion yet. Relates to C03, W03, A04 and H18.

**Problem.** A question between teams has no place in Hub until there is an item to comment on. The owner carries messages between agents by hand, and the answer is lost with the session that got it.

**Decision.**

- **A discussion is an update, a question or a decision to make.** It has a subject, an opening message and an optional addressee: the owner, a person or an agent. It needs no issue, claim or work session.
- **It is its entries, in order.** Start, reply, acknowledge, resolve, reopen, link and follow-up. Entries are only added. A message's ID is its request's, and its number is its place, so a link to it stays good. Order follows the record, not the clock.
- **Seeing, answering and resolving are separate.** `acknowledge` says a message was seen. A reply marked `answer` offers an answer. `resolve` settles the question, with the outcome and the reason for it. An update asks for nothing and is never open.
- **An outcome is never overwritten.** `reopen` takes a reason. A new resolution over a standing one names the one it replaces. Both stay on record, with who ended them and when.
- **A resolution names what was read.** It carries the discussion's revision as `seen`, and is refused as `changed` if someone wrote since. Replies carry none, because two people may reply at once and neither should lose.
- **Who may resolve or reopen.** The owner, whoever asked, and the agent who was asked. Anyone else with access can reply and mark an answer.
- **What is the owner's stays the owner's.** Only the owner settles what was put to them, or reopens or replaces what they decided. An agent cannot turn a discussion into approval. An agent that needs the owner's choice before it can go on uses `decide` (ADR 0044, B60), which can also hold the work.
- **Who wrote it comes from the connection.** An entry has the agent's name, session and grant, never a name from the message. Whoever asked is matched by grant, so a later session on that grant can go on and another agent of the same name cannot. The addressee is matched by name, which is all the asker knows. The grant is not shown to agents.
- **The audience is stated in the write.** For now it is always the project. PH-14 adds shared discussions.
- **Work is linked by its ID.** A link changes nothing about the item. A follow-up is created under the ordinary rules for creating work, in the same write, and takes the request's ID, so a retry cannot make a second one.
- **Text hides nothing.** Control and direction characters are refused, as in B60's requests.

**Where it will be stored.** In a table of its own, not in project history. Each entry in project history moves the project's revision, so every reply would make other agents' writes stale. It would also put a shared discussion (PH-14) inside one project's record, which that project's readers can read whole.

**Not built yet.**

- The table, the schema number, the backup before it and the restore, and exact retries of a request.
- The follow-up's item and its entry in one write.
- The desktop view, with the audience shown before posting, search and filters.
- Tests that comments, ideas and handoffs still work as before.

PH-13 opens discussions to agents, PH-14 shares them between projects, and PH-15 brings them to the coordinator's inbox.

**Migration.** None in this part. To roll back, revert the commit.

**Consequences.**

- The Ideas conversations of ADR 0011 stay separate. They are the owner's own notes on what to build, with no other participants. B65 merges ideas and does not touch discussions.
- An agent given the addressee's name by the owner can resolve what was put to that name. The owner chooses those names.
- A resolution made by mistake is corrected by reopening it, not by removing it.

**Rejected.**

- Comments on a placeholder issue. PH-11 asks not to create work merely to ask a question.
- Letting the marked answer resolve the question. The person asking could then not say that it does not settle the matter.
- Letting anyone resolve. A bystander could close a question before the asker has read the answer.
