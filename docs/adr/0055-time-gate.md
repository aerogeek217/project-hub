# 0055 · Timed work stops at its cutoff

Accepted for B80 (PH-4). Hub refuses timed work outside its time. The app says why a start was refused, and ADR 0061 gives it a panel (PH-5). Relates to W03, W09 and A04.

**Problem.** An assignment has a cutoff (ADR 0054), and a session can be paused or over (ADR 0051), but Hub refuses nothing for it. A worker can claim after the deadline, or renew its claim for ever. Refusing every write would be worse: the worker could not say what it finished or let go of the item.

**Decision.**

- **The gate is on work with an assignment.** It is closed when the session of that assignment is paused, finished or past its deadline, or when the assignment's own time is up. An agent's task follows the owner's work it is a step of. A step can't start before the work above it has: until that work is claimed its time does not run, and a step would be work outside every limit. It is refused as `forbidden`, with the words to claim the work above first. Work without an assignment is untimed. It goes on through a pause and after the deadline, in the same project as in any other.
- **A closed gate refuses a start:** a claim, the owner's Take over included, and a move by hand from To do to Doing or Review. The check runs in the write itself, so the app, the `work` method and the agent tools all meet it. At the cutoff itself the gate is closed.
- **The refusal gives the reason and the time.** `over` means that the time has ended, and `sessionPaused` that the owner has paused the session. `paused` was taken: it means that the owner paused every agent. Both come with `why` and with `timeGate`: the reason, the `cutoff` and what set it. Rows in `list`, `queue` and `inspect` carry the same `timeGate`, as they do `blockedBy` and `hold`.
- **A claim's lease is not cut short at the cutoff.** It says who is connected to the item and not how long the work may take. What is left of it is the holder's time to wind down.
- **The holder can always stop safely.** With the gate closed it can still write `progress`, `review`, `handoff` and `release`. Its claim is not renewed: `progress` and `review` leave `claimedUntil` where it was. `progress` is then only a note, so it does not take work in Review back to Doing. The item's reservation stays, as after any release.
- **A worker whose claim ran out can still say so.** It cannot claim again, so its last evidence would be lost. While the gate is closed, the session that last held the item may make the same four writes without a claim. That holds only for work still in Doing that nobody has claimed, handed over, released, sent back or given to another worker since. None of these writes makes a claim. While the gate is open the old rule stands: claim again.
- **An ended assignment can be taken away once its session is over,** also when it had started. The item is then ordinary work again. While the session is open that stays refused, because it would start the time afresh. A session that has held the item cannot do it, as it cannot raise its own limit.
- **A final report settles the checkpoint.** Nothing more is due after a report at or past the cutoff, or while the session is paused.
- **The gate is worked out at each write** from the history and the clock, and never stored. A restart changes nothing. Pausing, extending and claiming all name the revision they read, so of two at once the second is refused and has to look again. A claim that was accepted and is sent again gives its first reply, while it is still the caller's (ADR 0062). One that was refused was never stored, so it can be sent again after an extension.

**Three limits that are easy to confuse.** The cutoff is how long the work may take. The lease is how long Hub waits for a silent worker before others may take the item. An action budget (Phase 3) is how many steps a local routine may run. None of them extends another.

**A worker that is offline** has to stop at the `cutoff` it last read. Hub cannot stop another program, and cannot know whether a chat has stopped. CLIENTS.md says what the worker must do.

**An older client** meets the same rule, because it is checked in the app. Its renewal succeeds and its `claimedUntil` does not move, so it runs out.

**Who can pause.** ADR 0051 left open whether the coordinator may pause or finish a session. It may not. It can already lower an assignment's allowance, which closes that item's gate, and the session stays the owner's.

**Migration.** None. Nothing new is stored, and schema 29 has not been released. Tools level 12, because replies and rules changed. To roll back, run the earlier build on the same catalog. It stops refusing and reads everything.

**Consequences.**

- The owner's own Take over is refused too, until they resume the session, give more time or take the ended assignment away.
- Pausing a session does not stop agents on untimed items in that project. The app-wide pause (ADR 0033) does.
- A worker that comes back with a new session ID is not the one that held the item. Its claim is refused, and an agent with full access or the owner records what it has.

**Rejected.**

- Gating every claim in a project with a session. Small unplanned work would stop because something else has a deadline.
- Ending the claim at the cutoff. Another worker could then take the item while the first is still saving its files.
- Refusing `progress` after the cutoff. It is the write that says where the work stands.
