# 0076 · Epics have one set of columns, and a page each

Accepted for B152, with W21.

**Problem.** The big picture sorted epics by lane, and the board sorted them by status. Nothing kept that status true, so an epic with nothing left to do stood in To do. Opened, an epic was the panel of an issue with a list in it. To change three of its issues the owner opened three panels, and closing one said nothing about what was still open.

**Decision.**

- **The owner decides when, and Hub says how it is going.** An epic is under Now, Next, Later, a lane of the owner's or Done, everywhere. Its line, such as "3 of 9 done, 1 waiting for you", is counted from its issues each time. The status Hub stores for it shows only as Done, and is otherwise left as it is.
- **Done is Hub's own column,** with an ID no lane can have. The owner may call a lane Done or Ideas. It stays a lane, and dropping an epic there closes nothing.
- **Only closing puts an epic into Done,** and an epic that is closed is there whatever is still open in it. Closing asks once what becomes of the open issues, and changes them before the epic itself. So a close that stops halfway leaves an epic that is still open, and says what was moved.
- **What an agent holds or the owner still has to answer comes first.** Closing over it would take work away from an agent, or answer something by the way.

**Rejected.** A status for epics that Hub works out from their issues: the owner's plan and the state of the work are two things, and only one of them can be dragged. Closing an epic by itself once its issues are done: agents add issues as they go, and whether the goal is reached is for the owner to say.

**Migration.** None. Lanes and statuses were stored all along, and links and saved views from before still lead to the same place. Roll back with the build before.
