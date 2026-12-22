# 0054 · Timed assignments in a work session

Accepted for B79 (PH-3). Agents read assignments and their times. ADR 0061 shows them in the app (PH-5), and ADR 0055 refuses work outside its time (PH-4). Relates to W03, W08 and A04.

**Problem.** A work session (ADR 0051) says when the project's time ends. It does not say what each worker is to do with it, for how long, or when to report. A claim's 30-minute lease can be renewed for ever, so it is no limit. An item whose claim ended does not say whether its worker stopped on purpose or vanished.

**Decision.**

- **An assignment is part of an item.** It names the work session, an objective, what will verify it, a time allowance, and optionally how often to report (`checkpoint`), when to look at the plan again (`reassess`) and what may follow (`followUp`). It is written by one work action, `assign`, which also sets who it is for, in the item's `assignee`. So it reaches that agent's `queue` as any dispatch does.
- **Assigned is not claimed.** An assignment can wait with nobody on it. `assignee` says who it is meant for. `holder` says who has it, and that can be someone else.
- **The time starts at the first claim** in that session, or when the assignment is made if the item is already claimed. `started` is then fixed. Renewing, releasing, handing over, claiming again or assigning again in the same session does not move it. It is wall time, as a session's is. An item counts as already claimed when one of its agent tasks is being worked on.
- **The cutoff is the earlier of two times:** `started` plus the allowance, and the session's deadline, or the moment the owner finished the session. It is worked out and never stored, so an extension of the session counts at once, up to the allowance.
- **Three times are shown apart:** what is left of the session, of the assignment and of the claim. A renewed claim changes only the last.
- **More time is a write of its own.** `assign` carries the allowance the caller read as `was`, and is refused as `mismatch` if it has changed. The entry keeps the old and the new number. An agent session that has held the item, or a step of it, since the time started cannot raise it. The owner or another session can. This goes by session and not by name, because several workers can share a name.
- **An assignment that has started cannot be removed,** as removing and assigning again would start the time afresh. ADR 0055 allows it once the session is over.
- **A checkpoint is a report by whoever holds the item:** its claim, a progress note, or a write on one of its agent tasks. A write on a task counts for whoever holds the item, or held it last. The next one is due `checkpoint` minutes later, or at the cutoff if that is sooner. It is overdue once that has passed. Nothing is due on work that was released, handed over, is in Review or is Done.
- **`reassess` is for the coordinator.** It is due that many minutes after the assignment was last made. Assigning again, with the same terms if they still hold, is the answer to it.
- **How a claim ended is told apart.** `released`, `handedOff` and `returned` are deliberate. `lapsed` means that the claim ran out and nobody said why. It is worked out from history, because a later write clears a lapsed lease from the item. `inspect` lists who has held the item, one after the other, and how each of them ended.
- **All numbers are the caller's.** Hub suggests none. Twenty-five minutes, two hours or four hours are values in a write and not rules.

**What does not change.** `assign` touches no stage, claim, prerequisite, retest, hold or reservation, and a claim is checked as before. An assignment gives no right to start blocked or held work.

**Who may assign.** The owner, and an agent with full access, which can already dispatch work. A project grant cannot.

**Migration.** Schema 29, with no table change. The field and the event are new, so the bump makes an older build refuse the catalog instead of failing to read the project. A backup is taken first. To roll back, restore it with the matching build. Tools level 11, because replies carry `assignment`.

**Consequences.**

- A worker that is replaced late leaves its successor little time. The coordinator has to grant more, and the history shows that it did.
- An assignment belongs to one session. In the next session it has to be made again, and its time starts again.
- One agent session can assign itself work for the first time. It can't then raise that limit.

**Rejected.**

- A table of assignments. They are few, they belong with the item, and an assignment should make a stale claim fail.
- Storing the cutoff. It would be wrong as soon as the owner extends or finishes the session.
- Stopping the time while nobody holds the item. A worker could stretch a limit by releasing and claiming again.
