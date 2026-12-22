# 0056 · Alerts for a coordinator

Accepted for B81 (PH-8). Agents read alerts in `feed` and acknowledge them. The app does not show them. Relates to W03, W10 and A04.

**Problem.** The feed (ADR 0053) lists entries in history. Some things a coordinator has to act on write no entry: a report that is late, a cutoff that is near, an item whose last blocker has just closed. A coordinator would have to read every item again and compare it with what it saw before.

**Decision.**

- **An alert is worked out when the feed is read,** from the history and the clock, and is never stored. Nothing runs in the background, and reading it writes nothing. So an outage loses none, and a restart repeats none.
- **Five kinds.** `late`: a report was due and did not come. `cutoff`: an item's own time is nearly up, or it is up and the item is still in somebody's hands or was left without a word. `deadline`: the work session is nearly over. `reassess`: the coordinator asked to look at the plan again by now. `ready`: work that something held back can start.
- **The rest are events already.** A failed check, a released claim and a handoff are entries and stay in `events`. A return now says in `outcome` whether a check `failed` or a reviewer asked for `changes`.
- **An alert has a name that lasts.** `late@` and the time the report was due, `cutoff@` and the cutoff, `ready@` and the revision that freed the work. It keeps that name while nothing has changed, however often it is read. A new report, more time, a blocker that comes back and goes again, or a new yes to a plan for the work above it makes another one.
- **It is shown until it is dealt with.** `acknowledge` takes its name as `event`, as it takes an event's number, and the alert is then gone for that agent, also in later sessions. It goes by itself when it no longer holds: the report comes, the item is claimed, the time is extended. Acknowledging one that is already over says `settled` and writes nothing.
- **Nothing is alerted twice.** During a pause no report is due. After the cutoff only `cutoff` is left, not `late` as well. A cutoff keeps its name when it passes, so one that was dealt with while it was near does not come back. While the session's deadline is what ends an item's time, only `deadline` warns of it. An entry that waits in `events` for the same item gives no `ready` beside it. The owner's yes to a plan for that item is one.
- **`ready` is about a change.** The item was on hold, waiting for a prerequisite or a reservation, in Later or not accepted, and now it is not. Work that was filed ready to start is routine, as in ADR 0053. Timed work outside its time is not ready.
- **A plan holds work back too,** where the owner approves one first (B63, ADR 0044). The cause and the time are then those of the later of two: what held the work back going away, or their yes. A yes to a plan for the work above it gives an alert, also when only the plan held this item back, and `because` names the yes. That needs the item to have been there at the time: work put under an approved issue later is routine. A looser level, or a default the owner changed, frees work with no cause of its own. The alert then has the older cause, if there was one.
- **How early is the caller's choice.** `lead` gives the minutes before a cutoff or a deadline, 15 when it is left out. It does not change the name of an alert.
- **`delivery` says how far it got.** `acknowledged`: the coordinator has dealt with it. `queued`: it waits in Hub, and the coordinator has access to read it. `unavailable`: the coordinator has no open grant that can. The coordinator is the agent named in the open work session, or else whoever is reading.
- **Hub does not push,** as in ADR 0053. `queued` does not mean that anybody is listening. CLIENTS.md describes a listener and where its duties begin. Hub starts no agent, sends no message and spends nothing for an alert.

**What does not change.** An alert is no right. It does not claim, assign, answer, accept or extend. A coordinator that reconnects after the deadline finds the session over, and timed work is refused as before (ADR 0055).

**Where acknowledgements of alerts are stored.** In a table beside the one of ADR 0053, because an alert has no revision of its own.

**Migration.** Schema 30 adds one table and converts nothing. A backup is taken first. To roll back, restore it with the matching build: alerts acknowledged since are shown again. Tools level 13.

**Consequences.**

- The first read of an old project lists all work that was freed at some time and never taken up. It is dealt with once.
- A listener that stops between showing an alert and acknowledging it shows it again. Hub prefers that to losing it. The name lets the listener leave out what it has shown.
- An alert that came and went while nobody read is not reported. What it was about is in history.

**Rejected.**

- Writing alerts to history. Hub may be closed at the time, and each would make other agents' next write stale.
- A timer in the app that marks alerts as sent. Hub cannot know whether an agent has seen something until the agent says so.
- Marking an alert as read when it is given out. A lost reply would lose the alert.
