# 0053 · A feed of what happened, for a coordinator

Accepted for B78 (PH-7). Agents read the feed and acknowledge events in it. The app does not show either. Relates to W03, W07 and A04.

**Problem.** An agent that coordinates others finds out about a delivered review only when the owner dispatched the item to it, or when it reads every item again. A review that was released with nobody dispatched, a claim given up half way and the owner's answer to another agent's question all pass it by. When its connection drops it cannot tell what it has already dealt with.

**Decision.**

- **An event is an entry in the project's history.** `feed` works its events out from history and stores nothing. An event's number is the revision that wrote it, so it never changes. A write that is retried is one entry and so one event, and an interrupted write is none.
- **Six kinds.** `review`: work delivered for someone to check. `handoff`: work given to someone, or sent back for corrections. `blocker`: unfinished work whose claim was released, or a hold. `decision`: something that waits for the owner, or that the owner decided. `result`: work that closed, or that the owner passed on a spot check later (B63). `progress`: everything else on an item, which is left out unless asked for.
- **Requirements are in it too** (B62). An entry about a requirement is an event with `type: "requirement"`, and `act` says what was done. `id` and `key` are the requirement's. It is a `decision`, or `progress` when nothing changed. A proposal waits for the owner until it is settled, withdrawn or replaced by a newer one. It is acknowledged as any other event.
- **Three states.** `waiting` until the work itself moves on, then `settled`, with the event that settled it. `info` for what asks nothing of anyone. A review settles when its check is settled, when a newer review replaces it or when the work leaves Review. So a return and a new candidate give a new event, and the old one says it is over.
- **`to` says who it waits on:** the owner, the agent or person named, or nobody in particular.
- **The cursor is a place in history.** Pass the last reply's `cursor` as `after` and get what came later, oldest first, 25 at a time. It also carries the time of the entry it stands on. If the catalog was restored from a backup and that entry is not there any more, the read is refused and says to start again, instead of leaving events out without a word.
- **Acknowledging says "I have dealt with this", and nothing else.** It names the item and the event, so a mistaken number does not acknowledge something else. It does not claim, accept, return or close, and changes no stage, lease, reservation or request.
- **An acknowledgement belongs to the agent's name.** A coordinator that comes back on a new grant or in a new session finds its place, as `queue` already works by name. Another agent's own list is not changed by it, and it can see who acknowledged what.
- **Nobody is appointed.** The owner chooses a coordinator by giving an agent access and a name. The feed shows only what that access could already read with `inspect`, and an acknowledgement gives no right to anything. So it needs no work session (ADR 0051), and an ordinary project works the same.

**Where acknowledgements are stored.** In a table of their own, for the reason in ADR 0052: an entry in project history moves the project's revision, and every acknowledgement would make other agents' next write stale.

**What it cannot do.** Hub does not push. An event waits in the feed until something reads it. An agent can wait for one with a command that its own app wakes it by (ADR 0087). A listener outside Hub can poll `feed` and start an agent by its own means. CLIENTS.md describes both.

**Not built here.** The app shows no feed and no acknowledgements. ADR 0056 adds what no entry says, such as a late report. ADR 0059 adds discussions to the feed (PH-15).

**Migration.** Schema 28 adds one table and converts nothing. A backup is taken first. To roll back, restore it with the matching build: acknowledgements made since are lost, and those events wait again. Tools level 10.

**Consequences.**

- A project's whole past is in the feed from the first read. Work that has moved on is settled, so `waiting` gives only what is still open.
- Two agents with one name share one place in the feed. The owner chooses the names.
- An event keeps its number, but its kind can change if the owner later moves an agent's task into their own work.

**Rejected.**

- A stored queue of events. It would repeat history, and the two could disagree after an interrupted write or a restore.
- Acknowledging everything up to a revision. A coordinator that handled the second of two reviews would lose the first.
- Acknowledging by claiming the item. That takes work in Review back from the owner.
- A coordinator role on the project. It would look like authority that Hub does not give.
