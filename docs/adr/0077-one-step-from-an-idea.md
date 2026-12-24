# 0077 · Priority says what comes first, and an epic when

Accepted for B153, with W17, W21 and W22.

**Problem.** An idea asked for a lane or an epic before it could be work, in two boxes with a button for each lane, and the Inbox asked something else. A single issue had a lane and a priority, and the lane won: a small thing under Now went before an urgent one under Next. Putting an epic under Later changed nothing for the issues in it, which agents went on taking.

**Decision.**

- **One order for single issues.** What the owner put in order by hand comes first, then priority. With the same priority an issue in an epic under Now goes before the others, and one in no epic counts as one under Next. Then what is due sooner, and the oldest. `next.ts` has the one function, which the backlog, the board's To do, Ready to dispatch, `next` and the folder of notes go by.
- **Only an epic has a lane.** The forms and the panel of an issue don't show one, and agents aren't given it. What is stored on an issue stays stored and does nothing. A column the owner added keeps nobody from anything and counts as Next, and Settings says so.
- **Agents leave an epic under Later alone,** with all that is in it. `next` and `queue` don't offer it, and whatever would begin it is refused, by a rule that looks only at the result, so a claim, an edit and a new item are the same to it. The nearest epic decides, as on its card.
- **What somebody has begun goes on,** with all that is under it. What the owner gives an agent by name is that agent's, and what they put in the open work session is anybody's. An agent that gives another one work opens nothing by that. The owner is never held back.
- **Nothing looks lost.** The backlog folds what waits under "7 wait for epics under Later", each with its epic, and `next` says how many there are. Once, the backlog says that the order has changed.
- **One step for an idea or a new bug,** "Work on this?", the same in the panel and in the Inbox (`WorkOnThis.tsx`). It asks for a priority, and for an epic only if the owner wants one. The line above the buttons says where it would stand and what still holds agents back. A yes is one write: the owner's `triage` takes a `priority` too, which is refused for agents as `lane` is.
- **Ideas are the first column of the board,** the owner's and those passed on to them (`ideasColumn.ts`, `IdeasColumn.tsx`). A drop on To do opens the step and saves nothing, since a drag approves nothing (W21). An issue nobody has started goes back to Ideas the same way, with Undo. The column knows nothing of the board, so any page with columns can have it first: that page says where an idea can go and what can come.
- **An idea nobody has touched for a month comes up again** (`oldIdeas.ts`), in a line at the top of the column and in one row of the Inbox that nothing counts. Keep for later is a `triage` with `park` on what is parked already. The history has it, which is all it is for: the answer that stands stays the same, so no agent hears of it. The journal of ideas with no project has no such word, and adding one would need a new schema, so those are remembered in the window's storage.
- **An idea with no project asks the same,** with the project first and the warning of ADR 0064 below it. The line about the backlog comes from the project as it would be with the idea in it, worked out in the window and never saved (`asPutIn`). A yes is two writes, the move and the answer, since the first is in the journal and the project at once and the second only in the project. If the second fails, the idea is in the project and asks there.

**Rejected.** Taking the lane off issues in the store: nothing needs it gone, and an older build still reads it. Keeping issues out of the backlog that the owner once put under Later: then a lane nobody can see any more would decide who works on what. The line in the backlog says that they are in it.

**Migration.** None. Tools level 28, since `next`, `list` and `inspect` say something new. Roll back with the build before, which goes by the lanes that are still stored.
