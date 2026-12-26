# 0088 · One page for an issue

Accepted for B181 (PH-86, PH-82), with W30, W21, W22, W26 and W28. Changes ADR 0066 and 0079 for how an issue looks when it is open.

**Problem.** The owner's words: finished work looked different in the Inbox than on the issue, the panel was cluttered and too narrow, the box for a message was in a closed part, and it wasn't obvious where an issue stands and who has to act. A review of eight made-up issues, one of each kind, found the reasons. The same thing was said up to three times, and the answer to what waits for the owner was a link to another page.

**Decision.** An issue has one page, the same in the Inbox and in the panel. The owner chose it from three drawings, and asked for the status itself at the top as well, not only for whose turn it is.

- **A strip at the top says where it stands.** First the status, as a label since [ADR 0093](0093-the-status-is-a-label.md), then whose turn it is in a word or two, then one sentence: "Builder finished this, and you have to check it." or "Builder is working on this, and you have nothing to do." Its color says the same: yellow for the owner, blue for an agent, gray for not started, green for done, red for stuck. No color says anything that the words don't.
- **The sentence is worked out in one place,** `packages/core/issueStands.ts`, from the rows of the Inbox and the rules that decide who may do what. So the two places can't disagree, and a kind of thing that waits and has no sentence fails a test.
- **The answer is in the strip.** What waits for the owner is answered wherever the issue is open, by the same component that the Inbox has. Below stands what was done, how to test it and what they should see. When an agent has the check, one button, **Check it myself**, brings the answers.
- **The conversation is always there,** with the box to write in. Up to 900 pixels it is below the work, closed to its latest message. From there on it is beside the work, whole, with what was done in between.
- **Everything else is behind one button, Details.** It says "2 new" when something was done there since the owner last looked. The strip and the conversation stay while it is open.
- **Full width** takes the panel over the page, and the open row over the list of the Inbox. Nothing is drawn anew for it, so what was typed, ticked and chosen stays.
- **The panel is 580 pixels wide,** not 460, and less where a list beside it needs the room.

**What each part is worth.** Always: the status, whose turn it is, the title, what is asked, the answer, the box to write in. Sometimes: priority, who has it, the epic, bugs and issues under it, commits, what went wrong last time. Rarely: all that is in Details. A part that is asked for with the answer, such as the priority of a new bug, doesn't stand there a second time.

**Rejected.** Tabs, one part at a time, since the owner would have to look in each. One long page with the facts beside it, since the conversation would still be at its end. A page of its own instead of the panel, since the list behind it is how the owner finds the next one. A second set of answers for the panel, which is what had grown apart.

**Not part of it:** what the owner has to approve, who may close what, and the page of an epic. An epic, the form for a new issue and Edit keep the panel as it was.

**What it costs.** The Inbox has two kinds of pages now: this one for whatever is about one issue, and the earlier one for the rest, such as a held approval, a session or a check of a whole requirement.

**Migration.** None. No schema change, and the tools for agents stay as they are. Roll back with the build before.
