# 0052 · Discussions in a project

Accepted for B77 (PH-12). Discussions are stored, and the owner reads and writes them in Messages (B135), where one is called a topic. ADR 0058 gives agents their tools (PH-13). ADR 0079 puts what is about one issue on that issue, where the answer ends a question. Relates to C03, W03, W06, A04 and H18.

**Problem.** A question between teams has no place in Hub until there is an item to comment on. The owner carries messages between agents by hand, and the answer is lost with the session that got it.

**Decision.**

- **A discussion is an update, a question or a decision to make.** It has a subject, an opening message and an optional addressee: the owner, a person or an agent. It needs no issue, claim or work session.
- **It is its entries, in order.** Start, reply, acknowledge, resolve, reopen, link and follow-up. Entries are only added. A message's ID is its request's, and its number is its place, so a link to it stays good. Order follows the record, not the clock.
- **Seeing, answering and resolving are separate.** `acknowledge` says a message was seen. A reply marked `answer` offers an answer. `resolve` settles the question, with the outcome and the reason for it. An update asks for nothing and is never open.
- **An outcome is never overwritten.** `reopen` takes a reason. A new resolution over a standing one names the one it replaces. Both stay on record, with who ended them and when.
- **A resolution names what was read.** It carries the discussion's revision as `seen`, and is refused as `changed` if someone wrote since. Replies carry none, because two people may reply at once and neither should lose. In the app `seen` is what was there when the owner opened the form, or was shown a refusal. The page reads on by itself while agents write, so what it holds when the form is sent may be more than the owner has read. A new outcome and a share go by the same rule. A reply is held back once if others were given access while it was written.
- **Who may resolve or reopen.** The owner, whoever asked, and the agent who was asked. Anyone else with access can reply and mark an answer.
- **What is the owner's stays the owner's.** Only the owner settles what was put to them, or reopens or replaces what they decided. An agent cannot turn a discussion into approval. An agent that needs the owner's choice before it can go on uses `decide` (ADR 0044, B60), which can also hold the work.
- **Who wrote it comes from the connection.** An entry has the agent's name, session and grant, never a name from the message. Whoever asked is matched by grant, so a later session on that grant can go on and another agent of the same name cannot. The addressee is matched by name, which is all the asker knows. The grant is not shown to agents.
- **The audience is stated in the write.** For now it is always the project. ADR 0060 lets the owner share one with another project (PH-14).
- **Work is linked by its ID.** A link changes nothing about the item. A follow-up is created under the ordinary rules for creating work, in the same write, and takes the request's ID, so a retry cannot make a second one.
- **Text hides nothing.** Control and direction characters are refused, as in B60's requests.

**Where it is stored.** In a table of its own, not in project history. Each entry in project history moves the project's revision, so every reply would make other agents' writes stale. It would also put a shared discussion (PH-14) inside one project's record, which that project's readers can read whole.

**How it is written.** One request is one entry and one transaction. A follow-up's item goes into project history in that same transaction, under the same request ID, so there is never an item without its entry or the other way round. A request sent again is compared by grant and command, returns its first entry and writes nothing. For a follow-up the project revision may differ, as for other work. An ID that was used for anything else is refused.

**How the app reaches it.** Over a channel of its own, `portfolio:discuss`, that only the window can call. It is not a client method: a method would have opened discussions to every full-access agent before their tools, limits and wording exist. Whoever writes there is the owner. The browser demo runs the same rules over its own storage.

**Finding the source of an item.** The discussion holds the link and the item does not, so linking leaves the item's record alone. The item's panel asks which discussions name it.

**A link to a message** is text, `hub:discussion/<discussion>/<message>`. The app has no addresses to open from outside, and this adds none. The link works in the search field and inside other messages.

**Not built here.** ADR 0058 opens discussions to agents (PH-13). ADR 0060 shares one between projects (PH-14), and ADR 0059 brings them to the feed and to Now (PH-15). The palette does not search discussions, and the context folder does not include them.

**Migration.** Schema 27 adds one table and converts nothing. A backup is taken first. To roll back, restore it with the matching build: discussions made since are lost with it, and so are follow-up items. An older build refuses a schema 27 catalog.

**Consequences.**

- The Ideas conversations of ADR 0011 stay separate. They are the owner's own notes on what to build, with no other participants. B65 merges ideas and does not touch discussions.
- An agent given the addressee's name by the owner can resolve what was put to that name. The owner chooses those names.
- A resolution made by mistake is corrected by reopening it, not by removing it.

**Rejected.**

- Comments on a placeholder issue. PH-11 asks not to create work merely to ask a question.
- Letting the marked answer resolve the question. The person asking could then not say that it does not settle the matter. On an issue it does end it since ADR 0079, because that is a short question about one thing, and whoever isn't helped asks again.
- Letting anyone resolve. A bystander could close a question before the asker has read the answer.
