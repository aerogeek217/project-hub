# 0076 · Epics have one set of columns, and a page each

Accepted for B152, with W21.

**Problem.** The big picture sorted epics by lane, and the board sorted them by status. Nothing kept that status true, so an epic with nothing left to do stood in To do. Opened, an epic was the panel of an issue with a list in it. To change three of its issues the owner opened three panels, and closing one said nothing about what was still open.

**Decision.**

- **The owner decides when, and Hub says how it is going.** An epic is under Now, Next, Later, a lane of the owner's or Done, everywhere. Its line, such as "3 of 9 done, 1 waiting for you", is counted from its issues each time. The status Hub stores for it shows only as Done, and is otherwise left as it is.
- **Done is Hub's own column,** with an ID no lane can have. The owner may call a lane Done or Ideas. It stays a lane, and dropping an epic there closes nothing.
- **Only closing puts an epic into Done,** and an epic that is closed is there whatever is still open in it. Closing asks once what becomes of what is open in it, and changes that before the epic itself. So a close that stops halfway leaves an epic that is still open, and says what was moved. Another epic or a milestone in it is asked about like an issue and takes along what it has. It never closes with the one around it: Won't do is refused while anything is open in it, since the owner wasn't asked about that.
- **What an agent holds or somebody still has to answer comes first,** on the issue and on every step under it. That is one rule (`packages/core/settle.ts`) for closing an epic, for Done, Won't do and Keep for later in a row or for several at once, and for the board and the panel. Without it work would be put away around an agent that goes on with it, a question would wait for an answer that changes nothing, and a plan would end unread. The board used to look at checks only.
- **Undo leaves everything as it was.** An approved plan ends when its work is done or put away (ADR 0044, "B63 notes"), and opening the work again doesn't revive it. Undo does, since the decision that ended it then counts as never made ([ADR 0082](0082-undo-after-every-decision.md)). It also takes back a close that needed several steps, all of them.
- **An epic opens as a page from everywhere,** and an issue in it as the panel beside that page. Two ways to show the same epic would have to be learned and kept alike. The page groups issues by what they need and not by status, since the first question is what waits for the owner. One function counts for the card and the page.
- **The page reads, and leads to where something is answered.** A question, a check and a plan each have a button to the Inbox, where the owner sees all they need to decide.
- **What changes in a row goes by the rules of core,** which the page asks before it offers anything. What doesn't fit stays where it is and says why, so the owner never looks for a choice that is gone. Dragging changes the one order of the backlog, since an order for each epic would leave agents two.
- **Several at once are several writes of the kind the owner can make one by one.** Each is checked by itself, what doesn't fit is left as it is and named, and Undo all takes back those that can go back. Answers, checks, plans and what isn't sorted are left out, since each has to be read for that.

**Rejected.** A status for epics that Hub works out from their issues: the owner's plan and the state of the work are two things, and only one of them can be dragged. Closing an epic by itself once its issues are done: agents add issues as they go, and whether the goal is reached is for the owner to say.

**Migration.** None. Lanes and statuses were stored all along, and links and saved views from before still lead to the same place. Roll back with the build before.
