# 0061 · The work session on the project page

Accepted for B86 (PH-5). The owner sees an open work session in the project's Details, and starts, pauses, resumes, extends and finishes it there. Builds on ADR 0051, 0054, 0055 and 0057. ADR 0068 lets a session have work of its own. Relates to C03, W03 and W15.

**Problem.** Hub keeps a session's time and its assignments, but only agents could read them, and only through a full-access tool could a session be started. The owner could not see how much time was left, who was late, or what waited for them.

**Decision.**

- **One function works out how the session stands,** `sessionBoard` in packages/core/sessionBoard.ts, from history and a given time. Nothing is stored. The panel and an item's detail take the same row and the same words from it, so they cannot disagree, and a reload gives the same again.
- **It lists the work that the closing handoff will list:** what was assigned in the session, and what somebody held or reported on since it began. Work that was already held when it began is there too. An agent's own steps are left out, and so is work that was dismissed. Held work says that it is held, and not that its check waits.
- **Each piece of work is in one group.** Its claim ran out, it is worked on, it has not started, nobody has it, it is in review, or it is done, in that order. A row says who has it, the time left out of the time allowed, the last and the next report, and what keeps it from starting. When the last of that went away, it says since when.
- **Three times stay apart.** The time left is on the clock and runs once, however many work. `Worked by all together` adds up what each worker spent, up to the end of a claim that ran out. Each piece of work has its own limit, and the row says when the session's end comes first.
- **The countdown is only in the window.** It writes no entry and asks Hub nothing. In the last ten minutes it shows seconds. When it reaches the deadline, the panel becomes the last session's.
- **An old picture says that it is old.** The window asks Hub every four seconds whether something changed. After half a minute without an answer, or when reading fails, the panel says since when. Half a minute is counted from the question, so a computer that slept is not taken for a Hub that is silent. An item's detail reads the project again by itself while agents write, because the page around it may hold an edit. The time left stays right, since it needs only the deadline.
- **Nothing is filled in for how long.** The owner gives hours and minutes, or a finish time, for a start and for an extension. The form says which end that gives before it is sent. For a start, 2, 4 and 8 hours are one press. What was typed is kept until it is sent or cancelled, and a pause leaves an open form as it is.
- **A start has a dialog of its own,** which fits on one screen and is kept when the owner closes it to look elsewhere. The other forms open under the session.
- **A finish time is read on the clock of the session's zone,** not of the computer the owner sits at (`instantAt`). A time that comes twice, when clocks go back, is the first of the two. One that never comes is refused.
- **An extension sends the two deadlines it showed.** If the deadline has moved since, it is refused and the new one is shown (ADR 0051).
- **Finishing names who still has work.** Hub cannot stop an agent. It says so, and that each one learns of it when it next asks. A pause is one click, because it can be undone.
- **The owner's change survives other writes.** Agents write all the time while a session runs, so the revision the window has is often old. On a conflict the window reads the project again and sends the same request, twice at most. That is safe because the rules check the session itself: its ID, its state and, for an extension, its deadline.
- **Who may do it has not changed.** The controls use the same action as before, which refuses every agent (ADR 0051).

**Decisions that wait for the owner stay in one place.** The panel gives their number and leads to `need you here`, which lists them with Now's own count.

**Migration.** None. No schema, tool or contract changes.

**Consequences.**

- A project without a session has one more link on its page, and nothing else.
- Work can be assigned only by an agent with full access. The panel shows assignments and does not make them.
- The last session's line also counts reports that never came.

**Rejected.**

- A usual length, such as two hours. Time is the owner's to give, and a filled-in number would be given without thought.
- An entry for each minute, or for the deadline. History would fill with what a clock already says.
- A page of its own. The owner would have to choose between the session and the brief.
- Adding the time of all workers to the time that has passed. Three workers in one hour would seem to have used up three.
