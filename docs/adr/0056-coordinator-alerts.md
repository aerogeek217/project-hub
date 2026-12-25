# 0056 · Alerts for a coordinator

Accepted for B81 (PH-8), with `stopped` since B163 (PH-72). Agents read alerts in `feed` and acknowledge them. The app shows only what has stopped, and only when no agent hears of it. Relates to W03, W10, W24 and A04.

**Problem.** The feed (ADR 0053) lists entries in history. Some things a coordinator has to act on write no entry: a report that is late, a cutoff that is near, an item whose last blocker has just closed, an epic that nobody works on any more. A coordinator would have to read every item again and compare it with what it saw before.

**Decision.**

- **An alert is worked out when the feed is read,** from the history and the clock, and is never stored. Nothing runs in the background, and reading it writes nothing. So an outage loses none, and a restart repeats none.
- **Six kinds.** `late`: a report was due and did not come. `cutoff`: an item's own time is nearly up, or it is up and the item is still in somebody's hands or was left without a word. `deadline`: the work session is nearly over. `reassess`: the coordinator asked to look at the plan again by now. `ready`: work that something held back can start. `stopped`: an epic was begun, some of it is open, and nobody has worked on it for 30 minutes.
- **The rest are events already.** A failed check, a released claim and a handoff are entries and stay in `events`. A return now says in `outcome` whether a check `failed` or a reviewer asked for `changes`.
- **An alert has a name that lasts.** `late@` and the time the report was due, `cutoff@` and the cutoff, `ready@` and the revision that freed the work, `stopped@` and the revision with which work last went on. It keeps that name while nothing has changed, however often it is read. A new report, more time, a blocker that comes back and goes again, or a new yes to a plan for the work above it makes another one.
- **It is shown until it is dealt with.** `acknowledge` takes its name as `event`, as it takes an event's number, and the alert is then gone for that agent, also in later sessions. It goes by itself when it no longer holds: the report comes, the item is claimed, the time is extended. Acknowledging one that is already over says `settled` and writes nothing.
- **Nothing is alerted twice.** During a pause no report is due. After the cutoff only `cutoff` is left, not `late` as well. A cutoff keeps its name when it passes, so one that was dealt with while it was near does not come back. While the session's deadline is what ends an item's time, only `deadline` warns of it. An entry that waits in `events` for the same item gives no `ready` beside it. The owner's yes to a plan for that item is one. A silent claim is only `late` while it lasts. Once it has run out the coordinator hears that the epic has stopped, and no `late` for what is in it. `ready`, `cutoff` and `reassess` may stand beside a stop, since each asks for something else.
- **`ready` is about a change.** The item was on hold, waiting for a prerequisite or a reservation, in Later or not accepted, and now it is not. Work that was filed ready to start is routine, as in ADR 0053. Timed work outside its time is not ready.
- **A plan holds work back too,** where the owner approves one first (B63, ADR 0044). The cause and the time are then those of the later of two: what held the work back going away, or their yes. A yes to a plan for the work above it gives an alert, also when only the plan held this item back, and `because` names the yes. That needs the item to have been there at the time: work put under an approved issue later is routine. A looser level, or a default the owner changed, frees work with no cause of its own. The alert then has the older cause, if there was one.
- **`stopped` goes by what was worked on, step by step through the history.** A claim, a report, a review, a release, a check and a new status are work, on an issue or on an agent's own step. An epic that only got another status itself hasn't begun. A question or an answer keeps going what has begun and begins nothing. Each counts for the epic the issue was in then, so moving, renaming or linking something later gives no stop another name. An epic that comes back from Later, Done or a hold, gets new issues after all were done, or gets work somebody has goes on with that entry. None stops under Later, on hold, or in a paused session or project.
- **What it says is worked out by the rules that are there already:** who decides in triage, who checks, and what keeps an issue from starting. It groups the issues by what they wait for and names a few keys of each. When all of it waits for the owner, work handed to them included, it says so, and is still a stop.
- **`stopped` is for one agent alone,** the one that coordinates the epic (ADR 0068), or else the one named in the open session. Nobody else finds it or can acknowledge it. A new coordinator hears of it once too. With none, or with one that Hub doesn't hear from, it is a line on Agents for the owner, and never in the Inbox. The runner starts no coordinator for it, since what one could do about it is a reason there already. For issues picked for a session it has the session's ID, and leaves out those that the same agent hears about with their epic.
- **What a stop told stays told.** Once an agent has acknowledged it, it hears no `late` for an issue that was in there, and not of that issue again with the session, until somebody works on it. That is read from the acknowledgement. A stop that was read and not acknowledged can't be known as told, so its `late` is back for the half hour after a restart.
- **The feed gives 25 alerts, and no kind hides another.** What is urgent comes first (`late`, `cutoff`, `deadline` and `reassess`), by time. Then what has stopped, since nobody works there and somebody has to see to it. Then `ready`, which can wait. When there are more than 25, every five places have three for what is urgent, one for stops and one for `ready`, and what one doesn't need goes to the others. The latest stop comes first, here and on Agents: in an old project most stopped long ago, and today's is the one to act on.
- **The 30 minutes count only while agents could work.** They start again when Hub starts, when agents may go on after a pause, and when the computer wakes, which Hub sees by a gap of over 10 minutes in a clock it reads each minute. So nothing comes at once after a night. That isn't stored: after a restart a stop is away for half an hour and comes back under the same name, and one that was dealt with stays away.
- **How early is the caller's choice.** `lead` gives the minutes before a cutoff or a deadline, 15 when it is left out. It does not change the name of an alert.
- **`delivery` says how far it got.** `acknowledged`: the coordinator has dealt with it. `queued`: it waits in Hub, and the coordinator has access to read it. `unavailable`: the coordinator has no open grant that can. The coordinator is the agent named in the open work session, or else whoever is reading.
- **Hub does not push,** as in ADR 0053. `queued` does not mean that anybody is listening. CLIENTS.md describes a listener and where its duties begin. Hub starts no agent, sends no message and spends nothing for an alert.

**What does not change.** An alert is no right. It does not claim, assign, answer, accept or extend. A coordinator that reconnects after the deadline finds the session over, and timed work is refused as before (ADR 0055).

**Where acknowledgements of alerts are stored.** In a table beside the one of ADR 0053, because an alert has no revision of its own.

**Migration.** Schema 30 adds one table and converts nothing. A backup is taken first. To roll back, restore it with the matching build: alerts acknowledged since are shown again. Tools level 13. `stopped` changes nothing stored. Its name is new to `acknowledge`, so it is tools level 30, and an older connector gets it and can acknowledge it.

**Consequences.**

- The first read of an old project lists all work that was freed at some time and never taken up, and each epic that has stood still since. It is dealt with once.
- An agent that hands out work without being named by the owner or by a session doesn't hear of `stopped`. The owner sees that line then.
- A listener that stops between showing an alert and acknowledging it shows it again. Hub prefers that to losing it. The name lets the listener leave out what it has shown.
- An alert that came and went while nobody read is not reported. What it was about is in history.

**Rejected.**

- Keeping when Hub ran, so that a stop shows right after a restart. It would be stored data for a wait of half an hour.
- A row in the Inbox for stopped work. What waits for the owner is there already, and the rest isn't theirs to do.
- Writing alerts to history. Hub may be closed at the time, and each would make other agents' next write stale.
- A timer in the app that marks alerts as sent. Hub cannot know whether an agent has seen something until the agent says so.
- Marking an alert as read when it is given out. A lost reply would lose the alert.
