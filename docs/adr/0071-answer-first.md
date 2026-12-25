# 0071 · A question is answered before the work is approved

Accepted for B144 and B149, with W26.

**Problem.** An issue had a question for the owner, and on 24 December 2026 they didn't notice it before they answered. A question sent with `decide` is a row of its own in the Inbox, apart from the check of the same work. Many never get that far: agents end a review with "Should it show on phones too?", as one sentence among others, and an approval says nothing about it.

**Decision.**

- **Approve waits for an answer** to every open question to the owner about the same work, on a check, a plan, a whole requirement with all its work, and work moved to Review by hand, wherever they are answered. That includes one written to them as a message on the issue (ADR 0079). Sending back doesn't wait.
- **Nothing goes to Done past one either,** by its status, on the board, with several at once or with its epic. The window leads to the question instead, and of several those with a question stay and are named.
- **A question in a message holds back only what finishes work:** Done, approving, and closing an epic. The work can go to To do, Doing or Review, be given to somebody, put on hold or opened again while it waits. A question sent with `decide` holds a card where it is, as before.
- **Hub looks once more before it saves,** since a message changes no project. A question that came in the five seconds after an approval stops it, also one about a bug that closes with it. A requirement that isn't met can accept some of its work, and that waits too: for a question about that work in the messages, and for one with choices that came after the owner answered. Of several issues each has its own look. A question the window already knew of counts too.
- **That look is in one place,** which every write from the window goes through (`afterLook` in `settle.ts`, called by `submitWork`). `finishes` there says which work a write finishes. A test finds a write that goes around either.
- **When nobody can look, nothing is saved.** If a look fails, Hub tries a second time, and then says that it couldn't check, with Try again.
- **Messages that can never be read don't lock the project.** What is damaged stays damaged, so Try again alone would leave the owner stuck. Hub says that it can't read the messages of this project and can't tell whether somebody asked something first. Beside Try again there is a button to go on, named after what it does, such as Approve anyway or Set to Done anyway. After a look that only failed it isn't there. What comes of either button is said in the bar, since the place it was pressed at may be gone.
- **Hub looks for questions in what the agent wrote,** in what changed, what is left and a plan, by plain rules: a sentence of three words or more that ends in a question mark, outside quotes, code and addresses, and not followed by the agent's own Yes or No. It takes five at most.
- **The owner can say that one needs no answer.** The rules will take some for a question that isn't, so one tick has to be enough.
- **An answer is for the questions it was written for.** When another round or another piece asks something else, the words stay and the owner says whether they still fit. A tick doesn't stay.
- **The answer is part of the approval's note,** which has been stored all along, and no new record. Everyone who asked reads it in `queue` under `answered`, whoever closed the work or passed it on, now also on finished work, for a week.
- **Only the window holds back.** The desktop still takes an approval without an answer, since what a sentence means is no rule to refuse a write by.
- **A button says what comes next** (B149): Approve and close, Approve and start work, Add to backlog, or Add to epic where the epic is under Later. Approve and Accept stood beside each other, and the owner asked whether they were the same. Accept is gone from what the owner reads, and all the names are in `answerNames.ts`. The stored outcomes keep theirs.
- **A question is dismissed with one press,** with Undo and without a note. Who wants to say more chooses Something else and writes their own answer, which is a decision like any other.
- **The guide asks agents** to use `decide`, which gives the owner options to choose from.

**Rejected.** Refusing a review whose text has a question: an agent that is refused leaves the question out, and the owner never hears of it. An AI service that finds questions: it costs money, needs a connection and sends text away. Going on anyway after a look that failed: the next one can find the question. A warning beside a working Approve: that is what was missed.

**Migration.** None. Tools level 27, because a rule and what `answered` holds changed. Roll back with the build before. The notes stay as they are.
