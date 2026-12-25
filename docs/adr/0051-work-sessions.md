# 0051 · Work sessions with a fixed deadline

Accepted for B76 (PH-2). Sessions are stored, and agents can read them. ADR 0061 gives the owner the controls (PH-5). Relates to C03, W03 and A04.

**Problem.** The owner wants to say "work on this project until 13:00" and have several agents share that time. Hub has no record of such a window. A claim's 30-minute lease says who holds an item, and nothing says when the work as a whole should stop.

**Decision.**

- **A work session belongs to a project.** It holds its objectives, an optional coordinator, a start, a deadline, the owner's time zone and a state. A project has at most one open session. In code it is a `WorkSession`, because a history entry's `session` already names the agent session that wrote it (ADR 0043).
- **The owner gives a duration or a finish time.** There is no default, and a start without one is refused. A session starts when the owner starts it, never on a schedule. The longest is seven days, to catch a slip in a date.
- **The deadline is an instant.** It is worked out once, at the start, and stored in UTC. Midnight, a clock change or a computer in another zone does not move it. The zone is only for showing times as the owner reads them. Where a page shows such a time without its zone and the computer's own clock shows another, as on a trip, it names the zone.
- **Time is wall time.** Three workers in one hour use one hour. The rules take no worker, so nothing can count it three times.
- **A pause does not move the deadline.** It says work should stop for now. The time goes on.
- **An extension names both deadlines.** `extension` gives the effect to show before the owner confirms: the old and new deadline, the time added, and what is left before and after. The write carries the deadline the owner saw as `was`. If it has changed since, the write is refused as `mismatch`. An extension only adds time.
- **The deadline writes nothing.** Whether a session is over is worked out from the clock, so it is over even if Hub was closed or the session was paused. At the deadline itself it is over. After that it cannot be paused, resumed, extended or finished: the owner starts a new one.
- **The first window is kept.** `original` holds the deadline first set and whether it came from a duration or a finish time. Each history entry holds the whole session as it then stood.
- **Only the owner changes a session.** Every action from an agent is refused as `owner`, with full access or without. Time is the owner's to give. ADR 0055 keeps it so for the named coordinator too.
- **A session grants nothing else.** It gives no right to merge, close, push, publish or wake a client.

- **Sessions are entries in the project's history.** They are written through the same path as other work, by the action `session`. So a stale revision is refused, a request sent twice writes once, and a repeated start does not begin a later window. The entry holds the whole session, and items are untouched.
- **Agents read it as `workSession`.** `list` and `inspect` give the latest session, and the history read gives each change. Once a session has ended only its window and state are left, so an agent that reads late can tell time that is over from work nobody timed. The tools level goes from 8 to 9. `workSession` is a name of its own because `session` already means an agent's own session in those replies.
- **Refusals say why.** `open`, `over`, `mismatch`, `forbidden` and `invalid` each carry a plain reason.

**Not built here.** ADR 0057 says what a session left once it has ended. PH-3 gives items timed assignments in a session (ADR 0054). PH-4 refuses timed work outside it (ADR 0055). ADR 0061 shows it in the app (PH-5), with the effect of an extension before the owner confirms it (`extension` works that out) and turning a finish time the owner types into an instant. The context folder does not mention sessions, because it is written on a change and nothing changes when a deadline passes.

**Migration.** Schema 26, with no table change. The event is new, so the bump makes an older build refuse the catalog. A backup is taken first. To roll back, restore it with the matching build: sessions made since are lost with it.

**Consequences.**

- An owner who is a minute late to extend has to start a new session. The old one stays in history as it was.
- A stored zone that a runtime does not know still reads, and its times show in UTC and say so.

**Rejected.**

- Pausing the countdown. A deadline that moves by itself is not one the owner can plan around.
- Storing the deadline as local time. It would mean two instants, or none, when the clocks change.
- Writing an entry when the deadline passes. Hub may be closed, and a late entry would give the wrong time.
