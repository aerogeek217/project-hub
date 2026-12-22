# 0051 · Work sessions with a fixed deadline

Proposed. The contract, core rules and tests are built (B76, PH-2, first part). Nothing stores or shows a session yet. Relates to C03, W03 and A04.

**Problem.** The owner wants to say "work on this project until 13:00" and have several agents share that time. Hub has no record of such a window. A claim's 30-minute lease says who holds an item, and nothing says when the work as a whole should stop.

**Decision.**

- **A work session belongs to a project.** It holds its objectives, an optional coordinator, a start, a deadline, the owner's time zone and a state. A project has at most one open session. In code it is a `WorkSession`, because a history entry's `session` already names the agent session that wrote it (ADR 0043).
- **The owner gives a duration or a finish time.** There is no default, and a start without one is refused. A session starts when the owner starts it, never on a schedule. The longest is seven days, to catch a slip in a date.
- **The deadline is an instant.** It is worked out once, at the start, and stored in UTC. Midnight, a clock change or a computer in another zone does not move it. The zone is only for showing times as the owner reads them.
- **Time is wall time.** Three workers in one hour use one hour. The rules take no worker, so nothing can count it three times.
- **A pause does not move the deadline.** It says work should stop for now. The time goes on.
- **An extension names both deadlines.** `extension` gives the effect to show before the owner confirms: the old and new deadline, the time added, and what is left before and after. The write carries the deadline the owner saw as `was`. If it has changed since, the write is refused as `mismatch`. An extension only adds time.
- **The deadline writes nothing.** Whether a session is over is worked out from the clock, so it is over even if Hub was closed or the session was paused. At the deadline itself it is over. After that it cannot be paused, resumed, extended or finished: the owner starts a new one.
- **The first window is kept.** `original` holds the deadline first set and whether it came from a duration or a finish time. Each history entry holds the whole session as it then stood.
- **Only the owner changes a session.** Every action from an agent is refused as `owner`, with full access or without. Time is the owner's to give. Letting the named coordinator pause or finish is left to PH-4.
- **A session grants nothing else.** It gives no right to merge, close, push, publish or wake a client.

**Not built yet.**

- The `session` entry in project history and the action that writes it, through `applyWork`. Stale revisions and retries of a request are handled there, as for other work, and are not yet tested for sessions.
- The schema number, the backup before it and the restore. B60 has 23 on main, so B75, which was built with the same number, has to move as well.
- Reads for connectors, the tools level and the guide.
- Tests that another project and work without a session are unaffected.

PH-3 links claims to a session. PH-4 refuses work outside it. PH-5 shows it in the app, including turning a finish time the owner types into an instant.

**Migration.** None in this part. Sessions will be entries in history, with no new table. To roll back, revert the commit.

**Consequences.**

- An owner who is a minute late to extend has to start a new session. The old one stays in history as it was.
- A stored zone that a runtime does not know still reads, and its times show in UTC and say so.

**Rejected.**

- Pausing the countdown. A deadline that moves by itself is not one the owner can plan around.
- Storing the deadline as local time. It would mean two instants, or none, when the clocks change.
- Writing an entry when the deadline passes. Hub may be closed, and a late entry would give the wrong time.
