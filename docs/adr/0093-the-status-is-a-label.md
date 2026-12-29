# 0093 · The status is a label, and a menu moves it

Accepted for B189 (PH-96, PH-82), with W30 and W21. Changes one point of [ADR 0088](0088-one-page-for-an-issue.md): the status at the top of an issue is no longer changed right there.

**Problem.** The top of an issue had two ways to go on: a button that does the next step, such as **Approve and close**, and a drop-down with every status. The owner tried it and called the drop-down risky. It let them mark work as done with one slip, though nobody had looked at it. It offered Review for work that nobody had started, and choices that the store then refused, such as a start on hold. And In progress in it set only the status, so an agent could start on the same work.

**Decision.** The owner chose this over keeping the drop-down.

- **The status is a label** in its color. It says where the issue is and does nothing.
- **The main button does the next step,** as before.
- **Everything else is in one menu, Move.** It has only what is possible from where the issue is, and names each by what it does: Start it myself, Move back to To do, Move to Review, Mark as done, Reopen. A status that the owner added is there under its own name.
- **Start it myself is a claim** and not only a status, so agents leave the work alone. Undo lets go of it and gives back the status and whoever had it before.
- **Mark as done asks once** when nobody has reviewed the work. It is still allowed: the owner may finish their own work without a review.
- **A move asks first when it would end a wait.** An agent can let go of work and say what it waits for (B182). Another status than Done ends that, and Undo doesn't bring it back, so Hub says what would be lost. A yes about several covers the waits that the question was about, and none for something else that began since.
- **Undo never takes an agent's work back.** Once an agent has worked on it since, Undo of Start it myself says that the issue has changed and leaves it, also when the owner has it again.
- **The time that a work session gave the work runs** from Start it myself, as from any first claim ([ADR 0054](0054-timed-assignments.md)), also after Undo.
- **The same rules everywhere.** The page of an issue, a row on the page of an epic and the menu of a card all take their choices from `statusMoves` in packages/core. The bar for several at once has the statuses, by the same reasons, since the ticked ones can each be somewhere else. A drag on the board stays, as the quick way for who knows it, with the same question for Done.

**Where it offers nothing.** While an agent holds the work, there is Take over in Details. While something waits for a review or for the owner, the strip has the buttons that answer it, and the menu of a card has one entry that opens it. What the store would refuse is left out: a start or Done on hold, and any start while other work comes first or changes the same files, or after the time that a work session gave it. Only one reason is shown instead of left out: a subtask of the issue, or a question in its messages, that has to be settled before Done. The owner can do something about that, and wouldn't find it otherwise.

**Rejected.** A drop-down with only the possible statuses: it still looks like a field to set, beside a button that does the same. A question before each move: the owner would stop reading it, and moves that lose nothing have Undo. No way to Done without a review: the owner also finishes small things of their own, and the menu would then send them to the board. A name that the owner sets for each move, as some trackers have: it would need settings that nobody asked for.

**Migration.** None. The schema and the tools for agents stay as they are. Roll back with the build before.
