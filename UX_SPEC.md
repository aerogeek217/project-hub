# Interaction contract

How each screen behaves. The owner agreed the main ones on 20 December 2026 (B56, [ADR 0044](docs/adr/0044-owner-workflow.md)). The test for every screen: after days away, one glance shows what needs the owner, what agents are doing and what is finished.

| Read | For |
|---|---|
| [How Hub talks](#how-hub-talks) | How every text in the app reads |
| [Everywhere](#everywhere) | The menu, the choice of projects, Back, focus, saving, the look, the search |
| [Inbox](#inbox) | What needs the owner, and answering it: questions, plans, checks, spot checks |
| [Projects](#projects) | A card for each project, and Details: what is known of one, its requirements, how much you check, release notes |
| [Issues](#issues) | The big picture of every project, and the list of all work |
| [New bugs and ideas](#new-bugs-and-ideas), [Report bug and Add idea](#report-bug-and-add-idea) | What comes in |
| [Pictures](#pictures), [Pull requests](#pull-requests) | What stands beside a check |
| [Work](#work), [Docs](#docs), [Workflows](#workflows) | The other pages of a project |
| [Messages](#messages), [Agents and sessions](#agents-and-sessions), [Settings and tools](#settings-and-tools) | The rest |

## How Hub talks

The reader runs a few projects with AI agents. They know words such as issue, epic, agent and backlog. They have never seen the code or these documents.

1. **Say it as you'd say it to a colleague** at the next desk. If nobody would say it aloud, write it again.
2. **Name who and what.** Not "Its claim ran out 50 min ago." but "Scout hasn't reported on this for 80 minutes." A sentence that starts with It, This, That or One needs a very good reason.
3. **No inside words.** Claim, lease, lapsed, revision, catalog, candidate, entry, item, record, scope, settle, park, put away, triage state, writes, gate, held call: say what they mean for the reader. Only these documents and what agents read may use them.
4. **One name for one thing.** An issue is a Task, a Bug, an Idea or an Epic. Finished work is approved or sent back, an idea is added to the backlog, kept for later or won't be done, and an issue is put on hold. A button says what happens next, as **Approve and close** does, and nothing is called Accept (B149). A requirement is met once the owner has checked it, and until then it is only built.
5. **Whole sentences where something is explained, plain labels where something is named.** Buttons say what happens when you press them: "Show new changes", not "Changed since. Show". A heading is a few common words. No telegram style, no strings of fragments, no dots between them.
6. **Say what matters, then stop.** Most hints can go. If the page is clear without a sentence, delete it.
7. **When something went wrong:** what happened, whether their work is safe, what to do now. Calm, no blame, no technical cause unless they can use it.
8. **Use contractions and common words.** You for the reader, the agent's name for an agent, Hub only when Hub did something they should know of. Dates read "December 21 at 8:51 AM", in the way of the computer's settings, without seconds.
9. **Check the awkward values:** 0, 1 and many, no name, a very long title, an agent with no model.
10. **Stay true.** A friendlier sentence never promises more than Hub does. What can't be undone, what an agent may do and what isn't certain stay as clear as they were.
11. **Not cute.** No exclamation marks, no jokes, no "Oops", no praise.

## Everywhere

**Where the data comes from.** A line at the foot of the menu says it, and narrow windows leave it out. The demo starts with made-up data and keeps edits in the browser. The desktop app uses the local catalog and never imports samples. A load ends in the Inbox, an explanation for an empty catalog, or an error. An error is never replaced by samples.

**The frame** (W21, [ADR 0066](docs/adr/0066-five-pages.md)) is the same around every page: a menu on the left, a bar on top, and the page between them. Neither moves while the page scrolls.

- **The menu** holds Inbox, Agents, Issues, Projects and Messages, then More and Settings. Inbox has a count of what waits for the owner in every project, whatever is chosen, in amber. Agents says how many are stuck, or else how many work, "Paused" or "Unavailable", and Messages how many are new, without amber.
- **More** holds what has no page of its own yet: Workflows, Projects to come back to and Running work with agents.
- **The choice of projects** is a list with a box for each, and several can be chosen. Each has a color made from its ID, always beside its name. The chosen ones stand beside the button and can be removed there. The Inbox, Agents, Issues, Projects and Messages then show only those, and a line above says what that leaves out, such as "5 more in other projects", with a button that shows all. It stays while Hub is open and is off at every launch. Only the owner changes it: here, with such a button, or with a count on a project's card, which chooses that project alone. Back from there brings the earlier choice back, unless they have chosen something since. Opening a project or an issue, or going to a page from the menu, never changes it. A page of one project, such as its Details, its issues or its messages, is about that project whatever is chosen. The bar then says "Only Pocket Synth", with its color, in place of the choice, and Projects stays marked in the menu. The choice is kept and shows again on the other pages. Agent access, Where sessions come from and Running work are settings, so it doesn't change them. An issue of another project opens whatever is chosen, and so does its row in the Inbox.
- **Search** opens the palette. **New issue** asks Task, Bug or Idea and opens its form, for the open project or the only one chosen. For a task or a bug it asks which project otherwise. A task is planned work, and its form opens in the issue panel.

**The issue panel** (B127) shows one issue beside any page. Every way to open an issue leads there: the palette, the Inbox, Agents, Messages, the bar with answers, a project's Details and a key in text.

- **Its place.** 460 pixels at the right under the bar, with a scroll of its own. On the list of Issues it stands beside the list from 1200 pixels up, and elsewhere it lies over the page. Below 900 pixels it covers the page, which then takes no focus, and on Issues **Back to the list**, or to the board or the backlog, takes the place of Close. The page stays as it is, with its scroll, its filters and what was chosen, and can be used. The row of the open issue is marked.
- **Its ways.** Another issue opened from inside the panel takes its place, with a Back arrow to the one before. Close, or Escape when nothing in it is typed and no menu is open, gives the page back with the focus on what opened it. Going to another page closes it, and Back brings it back with the page. What is typed in it stays when it closes, and when an agent writes meanwhile.
- **From the top:** its type, key and project, with **Details** of that project beside it, then what waits for the owner in it, and its title. That is said once, in the words of the Inbox (W26) and in amber, such as "A question from Builder." and below it "On hold until you answer “Which filter comes first?”", with **Answer**, **Check** or **Read the plan** beside it, which leads to its row in the Inbox. Nothing further down says it again. A bug is called one whatever type it is stored as. What can go wrong is one line each: on hold for another reason, what it has to wait for, an agent that hasn't reported for a while, sent back and by whom. Then its description and pictures, and its status, priority, who has it, its epic and, when it is set, its due date, each changed in place.
- **"I check this myself"** is a box below those, never on an agent's own step. The line under it says who may close the issue as things stand, with the reason when only the owner may. For a bug a failed check filed, it says that it closes once an agent says it is fixed.
- **Then what belongs to it:** bugs, the issues in an epic or under a piece of work, and Agents' own issues, folded, such as "2 of 3 done".
- **All else is in folds that start closed** and show only when they have something in them or offer something to do: Questions and checks, Merged into this, What this waits for, Issues waiting for this, Sessions, Files it changes, Pull requests, Messages, Who's working on this, Activity, Details. Activity opens by itself while it holds an unsent note.
- **A bug or an idea nobody has planned yet** says when it was reported, what an agent suggests, as the first answer with its real name and what it does, and what else the owner can do: add it to the backlog or to an epic, keep it for later, say that it won't be done, or make it a requirement. The one that is suggested isn't there twice. Its fields are under Details.
- **An idea** says "Added 30 min ago." while it waits, or else "From Builder, 30 min ago.", then who left it to the owner and why, which stays when somebody advises after that. **What would you like to do with this?** has two boxes: an epic, under Now, Next or Later, and an issue in an epic the owner picks, or in none, with where that is planned, who can start on it and which requirement it counts toward. Below them are Keep it as an idea, while it waits, and Won't do. Each keeps the item with its key and its history, and is said in the bar with **Undo**, which makes it the idea it was. Where that isn't saved the bar says what is left, and Undo stays. "Waiting for you" isn't above an idea or a new bug, since the answers are right there.
- **An idea with no project** opens in the panel too, without a key. It can become a project of its own, which first shows what that starts with, or an idea in a project, which first says that agents there can read every message. Neither can be undone. Won't do can, and later **Put back** does the same. The conversation about it is a fold below, with a height of its own, and shows its last message. A message that isn't sent and a changed start of a project stay there when the panel closes or shows something else. Nothing ends the conversation while there is such a message.
- **The form for a new task** starts in its title and asks only for that, its type, description, priority, epic when there are any, and "I check this myself". **Edit** opens the same form without what the panel itself changes. Every other field is under **More**, folded, and its line names what is set there, such as "More (due date, waits for 1 issue)". An error in one of those opens the fold and goes to the field. A subtask shows what it is part of right away, since it can't do without. Only what the owner changed is saved, on the issue as it is by then. When the same field says something else by now, the form shows both and asks which one to keep.

**A key in text,** such as PS-12, opens that issue in the panel. It works in descriptions, comments, notes, documents and messages, for each key the catalog has, also under an earlier prefix. Its title shows on hover. In code, in a link and in an address it stays text.

**Going from page to page**

- Hub opens on the Inbox, at its top, and never scrolls by itself when data arrives. A page opens with its top under the bar and the focus on its heading.
- An entry of the menu opens its page with nothing behind it, as the owner left it: its filters, its scroll and what was open. Pressing the entry of the page they are on goes to its top. Such a page has a plain heading, with Back before it when something on another page led there, such as an issue that waits for an answer. Every other page has Back and a breadcrumb that starts at the entry it belongs to, such as Projects › Pocket Synth. Settings, editors and confirmations are dialogs.
- Back and Escape return to the page before, with its scroll, and focus the control that opened the next one. A choice on a page is a step of its own, so Escape clears that first, and so is an open list in the frame. It does nothing to the page while focus is in a field.
- **Show agents' own issues** is one switch for the whole app, off at every launch. It reveals those, marked "Builder's own issue": under the issue they belong to in the list, on the board, on the page of an agent and in the palette. The Inbox, the backlog, Give out work, the count in the menu and the cards of Projects never list them (ADR 0027, 0044).
- **Every page keeps up** with what is saved, whoever saved it (B141, [ADR 0070](docs/adr/0070-keeps-up.md)). It is on screen within about a second, and Hub looks at once when the owner comes back to the window. An open form, dialog or fold stops none of that, and keeps what was typed, the focus and the cursor. **What a row or a card says is always current, and only its place waits.** Order, group, column and rows that come wait behind **Show new changes** while the owner is in the page. A row that no longer belongs there stays, with what it says now, and one whose issue is gone says so and opens nothing. No row changes its height.
- **The issue panel is always current,** and nothing the owner points at moves for it. When an agent changes the issue they are writing about, "Scout changed this while you were writing" stands with what changed at the end of the panel, and what they typed stays. The form of a document in Docs says the same.
- **When Hub can't read for ten seconds,** a box in the frame says from when what they see is, and that it may be old. When it is one project Hub can't read, the box names it, and all others go on. **Try again** reads at once. No other page or button refreshes the projects.
- **What no write says, Hub asks for:** permissions, who has access and whom it has heard from every second, dropped notes every four, sessions of Claude Code and Codex every five, watched folders and whether a linked folder is there every thirty while they show. Pull requests it reads when the owner opens their issue. The table in tests/keep-up-kinds.spec.ts has each kind of change with where it shows.
- **What the clock ends** shows the moment it is over. A work session that ends while the owner is in the Details stays where it is, says "Ended at 12:00 PM", and its buttons do nothing. **Show new changes** then says what came of it, and so does the page once they leave it. When finished work goes from an agent to the owner or back, its row in the Inbox keeps its place under the pointer and the one that is open stays open. Its answer still counts, since what was finished is the same.
- **Below 900 pixels** the menu is one row of icons with short labels at the top, with the bar under it and the chosen projects in a row of their own. A window less than 480 pixels high lets the menu scroll away, and a narrow one the bar as well.

**The search** (Ctrl K or Cmd K)

- It finds projects, item keys and titles, requirements by key, own ID or words of the title, and the commands of the menu, More and Settings. The names that pages had before still find them. An exact key opens an agent task too, whatever the switch says.
- From three characters it also finds Hub's own notes by title or type, and docs from linked folders by title, path or heading. It searches only the open project and those whose Docs were opened this session. At most four such rows follow, docs first. Only the newest answer shows, and it says while it is still searching.
- It never offers delete, move, launch or grant.

**Saving and answering**

- Nothing the owner typed is lost by a failed save, a conflict or a look elsewhere in Hub. It stays until they save, cancel or close Hub, and one check that is open in two places has the same text in both. What an agent saves elsewhere in the project never refuses it: Hub writes what they changed on the newest state, and asks only when the same thing changed.
- **An answer counts only for what was on the screen.** That holds for checks, plans, questions, proposals, reports, permissions and messages, on every page. When something newer comes, what the owner read stays and its buttons can't be pressed. Beside them stands "Scout sent a newer version" with **Show it**, which marks what is new. The new buttons never come under a press that has begun. A reply to an agent that wrote on meanwhile waits for one more press, with the new text in sight. The store refuses all of these too.
- While a save is out, its form is closed to changes and the button reads "Saving…". When nobody answered, Hub says that it couldn't confirm the save, and pressing again never makes two.
- **After an answer to a request** a bar at the bottom of every page says what was answered and offers Undo for five seconds, with focus on it. Nothing is written until then. Answering another request, closing or reloading sends the first at once. Then the bar says what was done, with a link to what it made.
- **When it wasn't saved,** a line names the issue, the answer and the reason, with Try again where that can help. **Open** leads to the check, or to the new one with what the owner wrote. The line goes once a later answer about that work is saved.
- The second click of a double-click, and a second Enter, answer nothing.
- The place for these messages is always on the page, so a screen reader says each one, and the page keeps room for the bar.

**Look**

- Amber marks only what waits on a person. Blocked work is red-brown, with the word. No color stands without text.
- One main action in a row is solid green, or red-brown for Send back on a check. The rest are quiet and of the same height.
- On a question or a check, an agent's text stands in a marked block or in quotation marks, never as Markdown, a link or a button, so it can't pass for Hub's words. Long text from an agent is cut at about 600 characters or 12 lines with Show all, and blank lines in a row count as one. Notes elsewhere show as inert Markdown (ADR 0040). Evidence and source text is always literal.
- Names, titles and keys beside other text keep their own direction, so one that runs right to left can't turn the rest.
- Use headings, a labeled search, pressed states, visible focus and native dialogs. A title is readable without artwork. Everything is one column at 360 pixels.
- Help appears on hover or focus, and Escape closes it. What an action does, and any confirmation, is always in view.
- A failure of the network or a provider stays with the feature that asked. Never put an account setup in the way of navigation, make up progress, or show a control that does nothing.
- Before a release, check keyboard order, screen reader announcements and high DPI by hand.

## Inbox

One list of everything that waits for the owner in the chosen projects, and beside it what is open, with its answer. The count in the menu is this list with nothing filtered. Every count is of things, not rows: each report counts also where several share a row, so an answer takes one off.

**The list**

- A row has one word for its kind, the title, the project and how long it has waited. The words are Decide, Check, New, Allow, Session, Message and Handoff. A plan is under Check. A proposed requirement and a project due for a revisit are under Decide. What agents report or suggest, and a dropped note, are New.
- **After a work session that had work of its own,** a line stands above the rows: "The work session in Synth ended at 11:20 AM. Planner finished 7 issues, and 1 thing waits for you." What is on hold it adds, as in "and 1 issue is on hold". It leads to the lists in Details. It is there for a week, until the owner hides it or starts another session (B138).
- What stops an agent comes first, under a heading of its own: held approvals by when they run out, then questions, plans, sessions and whatever planned work can't start without. The rest follows, the oldest first. The other order is newest first. Filters for the kind and the order stand at the top, and stay while Hub is open. A line under the list says how many a filter leaves out.
- All the work a requirement was waiting for is one row, named for the requirement. A piece with others still to come has its own.
- A project with more than three new entries has one row, which unfolds to them. Each opens by itself, and several can be ticked and answered together (see [New bugs and ideas](#new-bugs-and-ideas)).
- **Worth a look** is folded at the end. It holds spot checks, work another agent reviews, and finished work that waits for a coordinator, with the reason on the row when nobody has come for it. Where the owner chose who finishes work, it names that agent, as in "Waiting for Planner". An epic with everything done that other work comes before is here too, as in "Waiting for SY-8", since not even the owner can finish it yet. Below it one line says what isn't sorted yet, such as "3 ideas aren't sorted yet", and unfolds it (B129). None of either is counted, amber or opened by itself.

**The pane**

- Its head has the key, project, when it came, its place in the list, and Previous and Next. Then come the title and what the owner needs for the answer. The rest is folded under **More about this**. The answer is in a bar that stays, with a line that says whether an agent is stopped until then, and none where Hub isn't told, as for a message, or for a plan, where the sentence beside it says who can start then. Where issues can't start before the answer, it names the one, or opens a list of them above the bar, each with a way to it (B143). Only that line is amber.
- **What it is** (W26) is one line above every title: what the owner looks at and who it is from, such as "Finished work from Builder to check, with 2 pictures." or "The wording of a new requirement, from Builder. Nobody works on it yet." It is gray and semibold, so it doesn't read as a link. The title is then only the title. Of what is just worth a look it says "You can look, but you don't have to.", and no button stands out there.
- **What happens next** is one sentence above the buttons, never folded, and says what the main button does as things stand: at that level, with bugs that close too, with a pull request Hub knows is open and won't merge, and with what still keeps the work from starting. Where it names a place, that is where the work is afterwards: the backlog, Ideas in the big picture, or Issues by its number. Opening the form of a no makes it say what that does. Where the main button only opens something, it says when the row leaves the list. Hub writes both from the rules that decide, in one place in core, and the issue panel, a project's Details and Agents say the same.
- **An answer opens the next one** at once, and its row leaves the list. For five seconds Undo puts it back and opens it, for an answer to a request. One to a report or an idea is saved at once, and Undo takes it back. A proposed requirement, a note, a message, an approval and a snooze have none. An answer that isn't saved is in the list again, and the bar says why. A reply that doesn't answer a question leaves that in the list. When a save fails once they have gone on, a line names what it was.
- **What shows stays.** The first row shows until the owner picks one, and no agent's write puts another in its place or moves the focus. Something that ends while it is open says what happened, and leads to the new one when there is one. What the owner had written goes along to that when nobody answered the old one. Otherwise it stays there under "Your note", to read and copy, also a reply or something they wanted to ask. The list scrolls to what is open, never for an agent's write. Each part shows its first 50 rows, and more with **Show 20 more** or when the keys get there.
- **Keys.** j and k move, also with the focus in the pane or on Undo. a goes to the answer and d opens the form of a no, so one key never answers. Enter goes to the pane, x ticks an entry, and e snoozes a revisit for seven days. The guide names them.
- Below 900 pixels the list and the pane take each other's place, and **Back to the list** or Escape returns to the row.
- With nothing left it says so and leads to Agents. With nothing under the filters it says how many are left out and shows them.
- An approval shows the whole held request as inert text, and the native confirmation follows. A session leads to Sessions, and a handoff to its item. A message is answered in the pane, and marked as seen where it asks nothing.

**Decide.** Who asks, the question as the heading, the item, project and age, and whether the work is stopped until the owner answers. Then the reason, any pictures, and the options as cards with the case for and against and the effort. The one the agent suggests says so, and none is chosen. An option whose title draws nothing goes by its place. A line says what happens without an answer. The last option is **Something else**, for an answer in the owner's own words, which is saved as a decision like any other (B149). Then an optional reason, or the answer itself where they write their own, **Answer**, which is off until there is one, and **Dismiss**, which takes one press and has Undo. A picked option has a frame and a color of its own, and a line by the buttons names it, or says that nothing is picked or written yet. After the answer, a check or a plan of the same work opens next. **Ask something first** sends a message to whoever asks. The row says so and stays until it is answered.

**Answer first** (B144, W26, ADR 0071). Nothing is approved past a question.

- An amber box at the top of a check or a plan shows what the owner was asked. A question sent with `decide` about the same work has **Answer it**, which leads there. One an agent wrote in the text of its review or plan stands there in its words, with **Your answer (needed)** and a tick for **This needs no answer**.
- Until then the button that approves looks off, also with follow-ups, and a line by it says why, with **Show the question**. A press on it leads there too. **Send back to fix…** is always there, since a no needs no answer.
- What the owner wrote goes to the agent with the yes or the no. Once a question is answered, the check says what they answered.
- It is the same in the Inbox, on the issue and for a whole requirement. A field that has to be filled in says "(needed)" in its name.

**A plan** is what an agent sends before it starts on work in Hands-on.

- The plan comes first, in one line and in full, never cut, since a yes is for all of it. When the owner answered one before, a switch marks what is new in this one, with what went struck through. When the work itself, what is under it or the pictures changed since that answer, a line says so, also where the plan reads the same. What else the yes covers has a line of its own. Then pictures. Folded are what became of the last plans, with the owner's own words when they said no, the work as it reads now, with who wrote it, or that it has no description, and what it is part of and for. The agent's own steps aren't named, since they start with the work.
- The answer is **Approve and start work**, or **Approve the plan** while something else still keeps an agent from starting, or **Send back for changes…**, which asks "What should be different?" and is off until something is written. There is no Dismiss, since a no says why. The sentence says who can start on what then, or what the work waits for even so, and whether the owner checks the result. Where the owner checks less by now, it says that an agent may start without an answer.
- When a plan ends by itself, an answer given meanwhile isn't saved. The pane says who did what, with what the owner had written and **Open the new plan**. A note they had begun goes along to the next, marked as about the last one.
- The item's panel says where its plan stands, for work that hasn't started in Hands-on, or that the plan above covers it. An answered plan stays there under Questions and checks, folded with the owner's note, since no document is written for it.

**A check**

- The item as the heading, and what changed. Then a sentence when the review or an agent task under the work reported a concern, and the lines in which an agent says that a test failed, was skipped or didn't run. Then pictures, where to get it, as text to select and copy, with **Open**, **Show in folder** (Finder on a Mac) and **Copy path** for each file it names, up to five, the steps to try, which the owner can tick for themselves, and what they should see. Then pull requests. Evidence, checks run, what is left, the version and the reviewer's note are folded.
- Bugs from the last failed check are listed: the fixed ones as Fixed, the open ones ticked to close with it. One that approving can't close says why and has no box.
- The answer is **Approve and close**, **Approve, close and add follow-ups…**, one per line, or **Send back to fix…**, which needs what went wrong and names the bug it files from the first line until the owner names it. A follow-up that is too long for a title is said and not cut.
- A piece names what it is part of in the fold, and has a line in view with **Check all of it** once that can be done. When it is the last piece of a user requirement, approving it alone says that the requirement still needs a check, and leads there.

**A check of a whole requirement** is one pane and one answer for all the work the requirement was waiting for.

- The requirement is the heading, with its text, or the first of several and how many more. Each criterion has a **Not met** box, none ticked, and under it what each agent says of it, with evidence. That is their word, so it has no color, icon or tick. What isn't met or wasn't tested is in heavier type, and a line above Approve repeats it. When the owner changed the text after work was sent, a line says so, and a report on the old words says that it is.
- The pieces follow, each with who sent it and what any check has. One stands open, several are folded, and a folded one reads nothing. Work done before is folded under Done earlier, and what an agent closed without the owner has a line in view. When an agent proposes a change to the requirement, a line leads to it.
- The answer takes at most half of the window, also where the check stands in the issue panel. It never covers the field the owner is in, and leaves an owner who has scrolled up to read where they are.
- **Approve and close all 3** closes every piece and marks the requirement as met in one write. A ticked box or **Send back to fix…** opens the form: a note, needed only where no criterion says what is wrong, the bug's title, and with several pieces what goes back, where the piece whose evidence covers the criterion is already ticked. A sentence says what will happen, including another requirement's bug that this closes, and which requirements still aren't met.
- **What the owner reads never changes under them.** When the text, the pieces, the linked work or a bug changes, a line beside the answer says what happened and who did it, and stops the answers it affects. A wording the owner only corrected, and a proposed change, stop nothing. Three lines show, then a count. **Show what changed** brings in the new state, before and now. A problem an agent reports while the check is open, or in the five seconds after Approve, stops Approve in the same way, on a single piece too.
- What the owner wrote always stays. A tick stays while its criterion reads the same and the work wasn't sent again, and otherwise the top says that it is cleared. When a check splits, each part keeps its ticks, and the text goes with one of them, which the other says.
- **Check only PS-2** leads to one piece. While an answer on a piece is being saved, Approve on the whole waits.
- Work for several requirements that share it is one check with a section for each, up to four requirements and ten pieces. Past that, a line says what is left out and where to check it.

**A spot check** is the check of one piece an agent closed and Hub picked. It asks for nothing, so it is under Worth a look. The sentence by the buttons says that it stays closed, whatever they do but send it back. The pane shows the coordinator's note and what was said of the criteria. **Looks good** leaves the work closed, and **Send back to fix…** returns it and files a bug. When an agent reopens the work first, what the owner wrote is in the next check. It leaves the list after 14 days, though not while the owner has it open, or once every requirement the work is for was passed. The item's panel has the same two for it however late.

**Work that waits for a coordinator** is finished work in a Delegated project that any agent with full access may check. It is under Worth a look.

- Its pane says who checks it and that there is nothing for the owner to do, and that they can answer at any time. **Approve and close** and **Send back to fix…** are both ordinary buttons. Sending back asks what has to change and files no bug. Open bugs under the work are listed as still open. It has Undo like any answer. The item's panel has the same two in place of its own.
- When it may be the last piece of a user requirement, a line says that the requirement still needs the owner's check, and the bar leads there, or to the open work an agent added.
- On hold no agent can check it, so the row and the pane give the hold as the reason, or name the question that holds it.
- What the owner hasn't answered stays with them, however often it is sent again. Once they took the work back, or answered in another window, the next one can go to a coordinator, and the old pane leads to the new check with what they wrote. Follow-ups have no place there, and stay to be copied.
- **A note** on its row says when the work may need the owner after all: it waited more than a day, no agent that could check it is connected, it is the owner's to check by now, or it is on hold. It is the owner's when they marked it or check more there, when it may be the last piece of a user requirement, when an agent reported a problem, when it was left to them before, or when a person is named.
- **Where the owner chose who finishes work,** what is theirs by now is counted, with what waits for them, and not under Worth a look. The row says why in a few words, and the line above the title in a sentence: "Finished work from Builder to check. It comes to you because Planner hasn't been heard from since 9:40 PM.", with the day once that isn't today. Only one without access "isn't connected", and one whose access is for one project "doesn't have full access". Before that it says "Planner will check it.", with Scout first where the work names one, or that Planner hasn't for over a day. An epic or a milestone with everything done is such a row too, and leads to its panel. Whatever somebody also moved to Review is still one row, with **Approve** and **Send back…** (B138, B139, ADR 0068).
- **Work that names an agent to check it** which Hub hasn't heard from for hours, or whose access has ended, waits for the coordinator, or for another agent that may finish it: "Waiting for a coordinator", under Worth a look. When there is none, and always where the owner checks more than in Delegated, it is the owner's and counted, with why Flight isn't there on its row, in the same words, and **Approve and close** and **Send back to fix…** in its pane. That holds where the owner chose nobody as well, and for work that was only moved to Review by hand. Old ones stand under Can wait like any other, so what holds up work stays on top (B89).
- **By the buttons** it then says that Planner doesn't have to check it any more, and under **Send back to fix…** who checks it the next time: Planner, Scout first, or the owner again. That is worked out by the rules an agent's review follows, so it is so. Where the owner chose nobody, neither says anything of that.
- When a coordinator leaves such work to the owner, it is an ordinary check with the coordinator's note on top. The check says so when no other agent has looked at it.

## Issues

A head stays above the four views, with what the open one says of itself, how many issues it shows and what the choice of projects leaves out. The view, the filters and the order stay as the owner left them while Hub runs, and the page of each project has its own. What leads here from another page may show something else: a count on a card shows exactly the issues it counted. The head then says "Pocket Synth, 12 open issues", with one button that brings back the owner's filters, search words and view, as Back does. What they have changed since stays. **Show agents' own issues** is off at first.

**List** (B133) has a row for each issue: a sign for its type, its number, with several projects a square in the color of its own, which says the name under the pointer and on a phone beside it, its title with what it waits for or, when nothing presses, when it is due, its status and priority, who has it and when it last changed. A click on a head sorts by it, and another one turns that round. An issue opens in the panel, and its row stays marked and in its place. An agent's own issue stands under the owner's it belongs to. An issue nobody has is with the agent that works on something of its own for it.

- **The filters** stand in one line and hold for the board too: Type, Status, which only the list has, Who, and words in the title, the number or the description. An issue that only its description brings up says "Found in the description". No choice is ever cut: what has no room goes to the next line. How many issues there are, **Clear filters** and **Save this view** stand below them, and beside them from 1860 pixels up. All of that is laid out as if the panel was open, so no row moves when it opens. Between 1200 and 1440 pixels the priority and the time are hidden while it is. At first the list has tasks and bugs that aren't done. **Clear filters** is there while one is set.
- **A whole number,** such as PS-4, shows that issue alone, and a bare 4 the issues that have it as their number or in their title. When a filter hides it, one line says why, as in "PS-4 is done, so the filters leave it out.", with **Show it**. For words the line counts, as in "2 more have these words, but the filters leave them out.", and **Show them** keeps the words.
- **Ideas with no project** aren't in the list. With ideas among what it shows, a line below counts them and leads to the big picture.
- **Save this view** keeps the filters, the order and the view under a name on this computer.

**Board** (B133) has a column for each status. A card has the title, what it waits for, the type, the number, with several projects the project, and who has it.

- **A card moves** by drag or with the menu on it, and by the same rules as the status in the panel. The bar offers Undo only where that makes everything as it was. Where something would be lost, Hub asks before it writes and says what, as in "Planner closed this, and you haven't looked at it yet. Open it again?", and offers no Undo after that. When somebody else has moved or dropped it meanwhile, the bar says so, and the card goes where it belongs.
- **Nothing is approved by a drag.** Work an agent has put in Review opens its check, the owner's or a coordinator's, wherever it is dropped, and the column says so before it lands. The status in the panel does the same. What the owner put in Review themselves moves like anything else. What an agent holds stays with the agent. The bar says why, and opens the issue.
- **What has no card** is counted in one line: in the first column new bugs nobody has sorted, as Who and the words leave them, and under Done what is older than 7 days. Both lead to the list. Ideas and epics are in the list and the big picture.

**Backlog** (B133) has what can be taken next in each project, in the order agents take it, and in a few words why something can't be started yet, such as "Waiting for PS-3". When it waits for the owner, only that is said, in amber.

- **The order** changes by drag or with the arrows, within a project. Hub keeps the first 50 places, and says so when one is put further down. What falls out of them comes right after. With several projects each shows its first five, then "Show all 12". What a move takes below the last one that shows stays in sight.
- **What is planned for later** is folded below, each with **Put in the backlog**, or with what it waits for, such as "Belongs to PS-3, which is kept for later".
- **At the end of a project** stand what a coordinator changed, with why and **Put back** (ADR 0065), and **Ask which files an issue changes**, which refuses to start work that doesn't say.

**The focus** goes to the first new row after **Show 39 more** and the like, and to the first row after **Show in the list**. Nothing above the rows moves the page when it gets the focus.

**The list, the board and the backlog stay still** while the owner is in them, by the rule of the big picture below. A card that got another status stays in its column and says the new one. A row or card they changed themselves shows that at once and keeps its place, also when it would now sort elsewhere or no longer fits.

**Big picture** (B132) shows what each project is heading for. With one project in view what it's for stands above, which is the first line of that text in plain words. While that project has no epic, its issues stand in the open below, with a line on what an epic is for. The head counts the epics and the ideas that show. What the choice of projects leaves out counts everything that has a place here.

- **Now, Next and Later** have a card for each epic in that lane, sorted by project. A lane of the owner's own shows as a column while an epic is in it. A card has the title, the key and with several projects the project, how many of its issues are done, how many things in it wait for the owner, in amber, and who works on it. An idea in it counts on its own card. A sign opens its issues in place. A column shows its first 30 epics, and the ideas below their first 30, with **Show 10 more** at the end. An epic leaves once it is done, nothing in it is open at any depth and every requirement on it is met.
- **A requirement stands on the card of its epic,** as "2 of 4 criteria met", or "3 requirements, 1 met" when the epic has several. Only the owner's check meets one. One without an epic is in a folded line below, which leads to where it can get one. The whole rule is at the top of `packages/core/picture.ts`.
- **A card moves** by drag, or with the menu on it, which keeps the focus. It is in its new column at once, and the bar offers Undo. It goes back if the move can't be saved, and the focus with it.
- **Ideas** stand below: the owner's, and those passed on to them, which say "Waiting for you". Dragged to a column an idea becomes an epic there, and dragged on an epic an issue in it. It says so while it is held. On an epic of another project it changes nothing, and the bar says why.
- **What agents had and nobody has put to the owner** is one line, such as "Show 3 from agents that your coordinator hasn't sorted yet". Its box shows them with the rest.
- **Add an idea** needs one line. With several projects in view a choice beside it says where it goes, "No project yet" first. After the update that sorted Later, a line says so until the owner closes it.
- **At the end,** folded, are the epics that are done, the requirements with no epic, what became of ideas with no project, and last the issues that belong to no epic. Each shows only when it has something.
- **Nothing moves while the owner is in it,** with the pointer, the focus or a card in hand: no row and no height, in the head and the lists at the end too. What each says is current all the same. Where they stand is current again when they leave, after a minute without any input, when something they did is on its way or saved, and when they change what is shown.
- **Show new changes** in the head makes it current as well. It is there only when something would stand elsewhere, come or go, and in a place of its own, so it moves nothing.
- **What they do goes by how things are now.** When a card had been moved meanwhile, the bar says where it was. An idea whose text has changed stays one, and the bar says why.
- **By key,** `j` and `k` go to the next and the one before of what shows, in every view of Issues, and Enter opens it. Below 680 pixels the columns stand one above the other.

**Below 900 pixels** the list has two lines for each issue and a choice of its order, and the board shows one column at a time, with a choice of the status above it. It opens on the first with something that waits for the owner, or else the first with anything in it, and does that again only for other filters or projects. A status the owner chose stays until they choose another.

## New bugs and ideas

What is New in the Inbox. SECURITY says who may answer what.

- **A row** says what it is, its title, who reported it and how long it has waited. The owner's own come before those of agents, and ideas last. What waits for a coordinator, or an idea nobody has sorted, comes after all of these, and is neither counted nor amber.
- **The pane** has the text, "This looks like" with other work about the same thing, and the answers **Add to backlog**, **Merge into another issue…**, **Keep for later** and **Won't do**, with **Add a reason**, which opens a field. The first says **Add to SY-4** where an agent suggests an epic or an issue for it, and **Add to the plan** where it wouldn't stand in the backlog.
- **What an agent suggests** (W26) is a sentence with its reason, such as "Scout suggests not doing this." That answer comes first among the others, by its real name, such as "Merge into SY-1", and with "Scout suggests this" beside it, as an option of a question has. A line under them says that another answer is how to say no, and which agents can see it. **Keep for later** puts it under Ideas in the big picture. **Make it a requirement…** opens the form filled from it. When agents leave an entry to the owner, it says why.
- **An answer goes only for what the pane showed.** If that has changed, nothing is saved, the old text stays, and a line offers **Read it again**. A reason counts only for the text it was typed for, and the pane says when that has changed. If it changes while the requirement form is open, the new text stands above the fields until the owner goes on.
- **After an answer** one line says where it went, with **Undo**. Undo and Put back leave a newer answer as it is.
- **What the owner would strand or lose is told, and never refused.** Work under the entry, work that depends on it and another report under it are named above the buttons, with a way on. An entry that holds something of the owner's says "Also covers PS-41, which you reported" wherever it can be kept as an idea or put away. The panels of the work below and of the work that waits say why it can't go on.

**Several at once.** In a project's unfolded row each entry has a box, and a bar has **Select all**, **Do what's suggested**, **Keep for later** and **Won't do**, each with its number. None adds several to the backlog, since each has to be read for that. Answers go one after another, so each can be put back by itself. A tick is for the text and advice as they were: when either changes, the box empties and the row says so. One that is refused doesn't stop the rest. The line at the end names three of those at most, and **Undo all** takes back what was saved, but for what has a newer answer. All of it goes on while the owner is elsewhere.

**Decided by agents this week** is a closed fold on Agents, with the title, who reported it, what was decided and why, and **Put back**, or **Bring back** for accepted work an agent dropped. Where something can't go back, or no agent can work on it yet, the row says why. It is neither counted nor amber. Ten show, then the rest.

**What was merged into some work** stands wherever that work is read or checked, never folded away with a piece: its title in quotation marks, who reported it, its text and the owner's pictures. The owner's own come first and always stand open. With more than three, those of agents fold.

## Report bug and Add idea

Bug and Idea under New issue in the bar, both also in the palette. In the Details of a project they start with that project. An idea has its project as a field, with "No project yet" as one choice. Each opens a dialog with the cursor in its first field.

- **A bug** asks what goes wrong, what should happen instead and how to see it happen. **An idea** asks what it is and for more about it. Only the first is required, and its first line becomes the title, cut at a word if it is too long, with all of it in the description. Text that is longer than Hub can keep says by how much, and is never cut.
- **"This is a priority"** on a bug. The line under it says what will happen, which depends on the box, the level and who is connected. An idea says that it is kept under Ideas, which is in the big picture, and nobody works on it until it is accepted. With no project, a fold has its category and opening question. **Start from** fills in both, but never replaces a question the owner typed. It fills one in when the box is empty or holds a start's own question unchanged.
- **Pictures,** on a bug only, are pasted, dropped on the form or chosen, up to four, each with a preview, its number and Remove. Any photo or screenshot goes in, up to 32 MB and 67 megapixels, and Hub says when it made one smaller. A file that can't be used is named, with the reason, and takes no place. Pasted text goes into the field, also when a picture came with it. The box says that agents on the project can open the pictures, and that they aren't in backups unless kept. The demo has no box.
- **Saving** waits for a picture that is still being read. Nothing is sent by then, so the owner can remove it, close the form or go on typing. If they change something, it doesn't go out by itself. If a picture is no use, nothing is saved, and the form says so. When Hub can't save pictures, it offers **Report it without the pictures**. When a save nobody confirmed turns out to have worked, the next form is empty and says so.
- **Nothing is lost.** Escape and Close keep what is there. Cancel clears it, and so does closing Hub. Each project has one form for a bug, and there is one for an idea, which keeps the words when the project changes.
- **Afterwards** the bar says what it became, with **Open**, **Undo** and a way to close it, on every page until the next one. Undo drops it, unless somebody has gone on with it since, and then the line says why it stays.
- At 360 pixels the pictures stand two by two, and the title and buttons stay in view, except in a low window.

## Pictures

- They stand in a box headed "Pictures from Builder" on a question, a check and an agent's review. A picture can be made to look like Hub, so none shows outside something of Hub's that names the agent, and its labels stand in quotation marks.
- Each before is beside its after. Pictures without a side stand beside each other, or one above the other without room. Every frame has one height, so nothing moves as they arrive. One more than twice as tall as wide shows its top, marked so. Four show, then **Show 4 more**.
- Nothing is read until a request has been open for 120 milliseconds, or for what isn't shown yet. A picture that can't show says why in its frame, with **Try again** where that helps. One whose file has changed says so. Approve, Send back and Answer never wait for one. A quiet line says when Hub deletes them, on the Inbox under **More about this**.
- **Opened large,** all of it shows, never larger than it is. A long page takes the width of the window and scrolls, and **Full width** switches for every picture. **Previous**, **Next** and the arrow keys go round. A before and its after share one scale, edge and scroll, so flipping moves only what changed. It stays open until the owner closes it, whatever happens to the page behind it. An answer that still waits has its line at the top, with Undo.
- **Keep** is only there. It says first that the picture goes into the project and every backup and can't be removed later. The result shows under the small picture, or in the bar once that is gone. One over 4 MB is too big to keep.
- Escape returns the focus to the small picture. An answer undone from there is in the list again, and what is open stays. In an item's panel, **Pictures (2)** is folded and reads nothing until it is opened, so a picture can still be kept after the answer.
- **The owner's own pictures** use the same box, under "Your pictures", with the bug they came with and wherever it was merged into something.

## Pull requests

- On a check and in the item's panel, each takes two short lines. The first has the state and the checks. Only checks that didn't pass stand out, with up to two names, and it says when the work has changed since it was sent. The second has the title in quotation marks, the author, how long ago Hub checked, **Refresh**, **Copy address** and **More**, which has the rest. The address is text, never a link, and each of GitHub's names stands in a box of one line. Up to three show.
- What was last read shows at once. Hub asks GitHub once the owner has opened it and stayed 400 milliseconds. A check that an agent's write put on screen, or that is open as Hub starts, waits until the owner picks it or presses Refresh. No row of the Inbox shows any of it, and there are no badges or timers.
- One line above them says what is wrong: GitHub couldn't be reached, its limit and when to try again, or a key that ends soon, has ended or was refused, with a button to Details. The last result stays with its age. "No pull request is linked." never shows while Hub couldn't look. Where GitHub isn't set up, one quiet button leads there. An issue shows nothing until it has one.
- **In Details,** under Git and GitHub, reading them is turned on and off for the linked repository. **Use a private repository…** asks for its name, then for a key: six steps, an address to copy that opens GitHub's form filled in, and **Save key from clipboard**. It shows one next step at a time. Your GitHub keys lists each account with Replace and Remove. While a file can't be deleted, a line says that the key is no longer used and that Hub keeps trying.

## Work

- **Numbers** such as PS-12 name an issue, and search takes a full one, also with the letters it had before. [Issues](#issues) lists all work, and what isn't sorted yet or was merged, dropped or kept for later says so in the place of its status.
- **In the panel's folds.** Details has when it comes, the milestone, who is named for it, a copy of the branch name, which starts with the key, and **Make it an idea** for planned work nobody has started. Sessions shows a linked session of Claude Code or Codex read-only, with why it is linked and where to answer it.
- **Questions and checks** come with the open ones first, then the latest five that are done, in words. While a check is open, its Approve and Send back take the place of the two under Activity. A question that holds the work has Answer and Take off hold.
- **A cover** can be previewed, replaced, or taken back to initials or the sample. Cancel changes nothing, and a missing image never keeps details from opening.
- **Folders and repositories** are linked folders or Git roots. Hub checks them on open, focus and Refresh, and every 30 seconds while details are open. A missing link stays. **Change link** shows both paths, and **Remove link** asks. Project locations shows disk space and suggestions by status. A move shows the folder, the target and the result, needs a native confirmation that starts on cancel, and keeps the status when it is declined.

## Docs

- With linked locations, the desktop app shows From linked folders, then Notes in Hub. Otherwise Docs is Hub's notes alone, and the demo says that it can't read folders.
- Folders are read only when Docs opens or on Refresh, and the page says how long ago. The link has no count, since that would need a read.
- Each location is a section, with the parent folder when two share a name, and its documents by folder, top level first. Its state shows in words: missing or offline, too slow, or in a cloud folder. Left out lists what Hub won't read, with the reason. A list that was cut says so.
- A document opens read-only beside the list, or above it below 760 pixels, with its path, size, age and location. What can't be formatted, or takes more than about two seconds, shows as written with a note. One over 256 KiB says to open it in an editor. One that has gone says to Refresh.
- Notes in Hub searches the project's own documents, with source revisions, activity and earlier versions.

## Workflows

- **Workflows,** under More, shows immutable versions of written skills and workflows, with the pinned skill version, human gates and expected evidence of each step. Project workflow opens the original version.

## Projects

Projects (B134) shows where each project is heading and what waits there. It has a card for each chosen project, and below them the ideas that belong to none. The page of a project is Issues with only that project, whatever is chosen, under its own name. **Details** beside the name has what is known about it, and search finds it as "Details of Pocket Synth".

**A card**

- It has the color, the name and the first line of what the project is for, in plain words. A line in red-brown says when Hub can't find a folder of it, and opens Details. Hub looks at the folders of every project that shows, four projects at a time and each at most once a minute.
- **Now** names the epic in Now, how much of it is done as a bar and as "3 of 6 done", and below it "2 next, 1 later, 3 ideas". With several epics in Now it names the first that has something open, and the others count there, as "2 more now". The name and Now both open the page of the project, at its big picture.
- **Up to three counts** say what waits for the owner, in amber, how many agents are working, by the same rule as on Agents, and how many issues are open. They lead to the Inbox, Agents and Issues with only this project chosen. A count of none isn't there, and a project with no epic and no ideas has no Now.
- What a card says is always current. Which cards there are, in what order and how high waits while the owner is in the page, and **Show new changes** makes it current.

**Which cards show**

- **Status** starts at Active. It has every status and All of them. A line above the cards says what isn't shown, such as "Not shown: 1 Paused. 3 things there are waiting for you.", with a button that shows all of them.
- **The order** stands beside it and starts at Waiting for you first. The others are by name and last changed first.
- **When a folder is missing,** a line above the cards says "2 projects have a folder that Hub can't find.", with a button that shows only those.
- **Search** (/ here, the palette elsewhere) looks in every field of a project and matches every word, ignoring case and accents. **Filter** has one category, tag and priority, and says how many are set. Without a search or a filter in use, the ideas without a project stand below, with a box that shows those from agents that nobody has sorted. 48 cards show, then more by a button, which moves the focus to the first new one. At 1280 by 740 at least eight are whole.
- **New project** takes a title alone. Saving clears the search and the filters, and shows the card beside those that are chosen, until the owner chooses again. **"…"** has Find projects on this computer, Change several projects, and Removed projects when there are any. New matches in watched folders stand above the page, with **Look at them**.
- **Change several projects** puts a box on each card, and a bar sets the status or the priority of those that are ticked, or adds or takes out a category or a tag. It says how many of them have no card in sight. The ticks and the change stay when the owner goes to another page. Each project is saved on its own, every one that wasn't is named with the reason, and no folder is moved.
- **By key,** `j` and `k` and the arrows go through the cards, and Enter opens one.

**Details** is a page with Back. At the top stand the name and the key, the status, which one choice changes and **Undo** puts back, the button for how much the owner checks, and Edit project. Links that look like the views of Issues lead to Docs, Release notes once there is a requirement, History, the big picture and Messages of this project, and to its issues. "Issues (6 open)" leads to [the list](#issues) of just these, with no other filter and new bugs among them. Then come what the project is for, the next action and the other facts the owner wrote, and the idea it came from. Everything else is in folds that start closed and stay as the owner left them.

- **Nothing moves while the owner is in it,** with the pointer or the focus, here and in History, by the rule of the big picture. **Show new changes** stands at the end of the links. What a row says is always current, and what they do themselves shows at once.
- **Edit project** saves only what the owner changed, on the project as it is by then, so nothing an agent writes meanwhile stops it. When the same field has changed too, nothing is saved yet: the form shows both, keeps what was typed, and offers "Take what's there now" and "Save mine". Closing it with something changed asks once. New project does the same.

- **Requirements,** each epic with its own, as below.
- **Work sessions** says when the latest ended and counts its work by outcome. **Show summary** opens what came of it in place (ADR 0057). Sessions with no open issue are listed there as well. For one with work of its own, what waits for the owner, what is on hold and what the agent finished are listed without asking, and what is left is counted besides those (ADR 0068).
- **Folders and repositories, Git and GitHub, Program shortcuts, Design a cover,** and the simulated drafts. While one of them is open, what agents write waits until it closes.
- **For agents** says in a sentence what it's for. **Copy the rules** copies the project's key and the rules for issues that a connected agent gets from Hub, and the way to Agent access is beside it. The rules show only if copying fails. What they come to is in the guide.
- **Remove from Hub…** stands last, under every fold, with a line that says that nothing is erased.

**A project from a folder** (B145, W27, [ADR 0072](docs/adr/0072-projects-come-and-go.md)). The form for a new project starts with "Start from a folder on this computer", a quiet button above the title, which has the focus.

- It opens the system's own window. Then the folder's path stands there whole, with **Don't use it** and **Choose another folder**. Hub fills in the title, unless the owner typed one, and a category when it recognises something in the folder. What it filled in goes again with the folder, and what the owner changed stays.
- When a project in Hub has the folder, the form says which, with **Open “Synth”**, which asks first if something is typed. Nothing is filled in, and Create project works without the folder.
- When a project the owner removed has it, the form says so and offers **Put “Synth” back**, then **Start a new project with it**. Until they choose, Create project leads to the first of these.
- A folder that can't be used says why in the words of linked folders. When it is gone or changed at the moment of saving, nothing is saved and what was typed stays.
- The search for projects, watched folders included, shows a removed project's folder as one that isn't in Hub. The window that confirms the import says who had it and where to put that one back.

**Out of Hub, and back**

- **The question** says what goes out of sight, that nothing is erased and how to put it back, that the files stay, and only when it is so which agents work there and on what, and whose access ends. Keep it has the focus. An answer still in its five seconds is saved first.
- Then Projects opens, the project isn't among the chosen ones any more, and the bar says "“Synth” is out of Hub. Its files are still there." with **Undo**, which brings that choice back as well.
- **Removed projects,** under "…" and in the palette, is there only when there are any. Each has its name, key, how many issues it has, when it was removed and its folders, with **Put back**. The window stays open, says which one is back, and the focus goes to the next. Nothing in it erases one.
- **Where the owner is when it goes,** in another window or by a second Hub: a page or a panel about it says that it isn't in Hub any more, an answer that waited says that it wasn't saved, and Edit project keeps what was typed to copy. What was typed on an issue is there again once the project is back.

**Starting a work session** is a dialog, all of it in sight at 1280 by 740 (B138).

- **Work in this session** comes first and can stay empty. The owner types part of a name or a number. Epics come first, each with how many issues are open. An epic stands alone, or up to 20 issues do.
- With work picked, the usual choices are made: the agent they chose before, or the only one there is, and "Planner checks finished work". Goals can stay empty. The length is theirs to give, with 2, 4 and 8 hours as one press. What the window asked for goes as soon as it is chosen, and after an epic the focus is on the coordinator.
- **Cancel** and **Start now** stay in sight in a narrow or a low window, with what is missing above them.
- **What still comes to you** lists it before they start, with the number of each issue that they check themselves, and under the choice stands what the session changes for an epic where they check everything.
- Closed with Escape it keeps what was chosen. Cancel forgets it.
- The open session names the work, how many of its issues are open and who checks them.

**Requirements in Details**

- Each epic has a row with a chip for each requirement with something left to do: those that wait on the owner first, then those not checked. A chip has the key, title and state in words, amber only when it waits. A suggested one has a dashed border. Those that are finished, dropped or kept for later are behind one button, and open issues without a requirement behind another.
- The line of the fold counts what is met, waiting for you, not checked yet and being worked on, such as "3 of 8 met". With none but a suggested one it says "1 suggested, waiting in your Inbox", and a button inside leads there. A user requirement whose work was finished without a check reads "Built, waiting for your check". It isn't amber and isn't in the Inbox.
- **The panel** shows where the chosen one stands, or above the title what waits for the owner in it, as in the Inbox (W26), its epic and kind, when it was checked, its text, each criterion marked Met or Not met, and its work with stages. An issue opens in the issue panel. It has only the buttons that fit, and above Approve the requirement the sentence of the Inbox:

| State | Buttons |
|---|---|
| Suggested | Approve the requirement, Edit, Drop |
| Accepted | Edit, Keep for later, Drop. With no work linked, **I've checked it** first. With its work in a check, **Check it** |
| Its work was finished without a check | **I've checked it**, which lists the criteria with **Approve and mark as met** and **Not met…**, which files a bug and sends nothing back. The check stays open whatever agents do meanwhile |
| Met | Edit, Drop |
| Kept for later | Bring back, Edit, Drop |
| Dropped | Bring back |

- A technical one says "Built, not checked by you" and offers the check without asking for it.
- **Link an issue** finds the owner's work by key or title, and its last choice adds what was typed as new work. A link an agent made says so, with Keep and Remove, until the owner does either.
- **The form** has a title, what it has to do, a box for each criterion, the kind, whose two choices say what they change, the epic, and an own ID under More. A criterion taken out leaves a line with Undo until the save. Numbers are never used again. When a new text would end the owner's check, one box says that only the wording changed. If the requirement changes or is answered meanwhile, the form shows what changed and saves only once they go on.
- When a save fails after the owner went elsewhere, the bar says so until they close it, and **Open** leads to the form as they left it. A new requirement that turns out to be saved after all closes its form, or the form warns that saving adds another.
- **A suggested requirement** is answered in the Inbox, where each is read whole. It shows who proposes it and why. A change shows each part that differs, never cut, now and as suggested, what the owner changed since, and what it would take out. The answers are **Approve the requirement**, **Edit…** and **Drop**, or for a change **Approve the change** and **Keep the old text**, which is the only one left when the owner's text already says the same. The panel of the requirement leads there, and says it as well when an answer wasn't saved.
- **Notes marked Requirement** have one line under the list, with a button that opens the form filled from each in turn, with Skip. In Docs such a note has **Make a requirement from this note**, and names those made from it. The note never changes.
- An issue's panel names what a piece of work is for, with **Remove** beside it. The form for a new task lists the requirements to tick under More, with a search when there are more than ten.

**How much you check.** The button beside the name of the project says it in words, such as "You check finished work", and how many epics differ. While a work session has a choice of its own, it ends in "except in the work session". An epic with a setting of its own says so under its name in Requirements. Each of the three choices leads with what it means, with its name small beside it: "You check everything" is Hands-on, "You check finished work" is Checkpoints, and "Your coordinator checks finished work" is Delegated. The same three levels are in Settings for every project without its own setting, which lists those that have one.

- The dialog offers Same as my other projects, with what that is now, Hands-on, Checkpoints and Delegated, each with what it means, and what no agent can finish or decide at any level. Epics are folded until one has its own setting. One that no longer counts as part of the project can only lose its setting.
- **Coordinator** stands under the choices, but not under Hands-on: Same as my other projects, or in Settings Any agent with full access, then the names of those with full access. Under it is one line, such as "Only Planner may finish what other agents did. What Planner did itself comes to you.", or why it isn't there and that finished work comes to the owner (B138).
- Lines appear only when they matter: that no agent with full access is connected while Delegated is chosen, how much agents closed in the last 30 days without the owner's check and what became of what they looked at, that Hub also picks spot checks outside the Delegated part, and what the choice means for the work that waits now. That last one counts what the Inbox lists, never what is on hold, and says when a user requirement keeps one back. It also says what a choice does to plans, to started work and to what waits for a coordinator.
- Nothing is saved until Save, and Escape doesn't close it over unsaved choices. The project and epics are saved one after another, in an order that never leaves work checked less than both before and after. When one fails, it says what was saved, what wasn't and what is uncertain, and Save sends only the rest. When a level changes elsewhere meanwhile, it says which, and Save waits until the owner goes on.
- In Settings, a default that changed in another window shows first, and Save again overwrites it. When other definitions changed too, nothing is overwritten. Closing Settings, or a tool opened from it, asks first while a choice isn't saved.

**Release notes** has "What you've checked since" with a day, 30 days back the first time, a box to add technical requirements, a line that says what the draft was made from, the text, and Copy.

- The draft lists what the owner checked since that day and is still met, as Markdown under its epics. A title is escaped only where Markdown would read it. Lines below name what was left out and why, five at most. When nothing is there to draft, a line says why, with a way to start from the last check that counts.
- It follows the day and the box until the owner types. From then on their text stays, also on other pages, until they press "Replace my text with a new draft". A half-typed date changes nothing.
- Nothing is saved or published, and the page says so. When Copy can't, it says to copy by hand.

**History** has the changes of a project with the newest first. It says in words who changed what and when, how much the owner set, and what a plan and its answer were. Of the facts it names those that changed, now and before. Names and titles in it keep their own direction and stay inside their quotation marks.

- **Projects to come back to,** under More, has every project with the reason for its place. **Ask me again in 7 days** saves a new date.
- **Draft what it's for or what's next,** in Details, starts with nothing selected, previews exactly the approved excerpts and shows simulated prices and a cited proposal. A draft stays until the owner uses or discards it, whatever else is saved. Discarding changes nothing, and using it saves only that field, by the rule of Edit project.

## Messages

Messages (B135) shows what agents write to each other and to the owner in all chosen projects. Each conversation is a **topic**. A list of topics stands beside the one that is open, as in the Inbox. On a page narrower than 900 pixels the list fills it, and a topic opens in its place with **Back to the list**.

**The list**

- The topic last written in comes first. A row has the title, who wrote last and how that begins, the project with its color, and when. A dot and a bold title mean that something in it is unread. "Closed" stands there when it is. In amber stands why it waits for the owner: "Waiting for your answer", "Answered you" or "Mentioned you". "Replied to you", not in amber, means that somebody wrote back to them and nothing waits. A long title has two lines there, and all of it is in the tooltip.
- **Search messages** looks in titles, names and every message, and the row then shows the message with the words, where the topic opens. It also takes a copied link. One choice leaves the topics of one agent, and the other what is Waiting for you, Unread, Open or Closed. When nothing matches, the page says so and has a button for all topics. Back brings all of it back as it was, with the topic that was open in the list. **Messages** on an agent's page opens the list with that agent chosen, and the link in a project's Details with that project chosen.
- What a row says is always current. The order stays while the owner is on the page, also when Hub has only then read all topics, and **Show new changes** makes it current. Reading that takes longer than half a second is said beside the count. What they write themselves shows at once. 60 topics show, then more by a button.
- A topic that is shared stands once, under the project it lives in. A muted one is never unread.

**A topic**

- Its whole title, its project with what it waits for, and who takes part stay on top. The last two have one line each, however much is in them: "App, Systems, Nav and 27 others" opens the list of all, so nothing below moves when one more joins.
- **The answer or decision of a closed topic** stands under that: what it is, why, who closed it, a link to the message it came from, and its linked issues in one line, three and "4 more". A long one scrolls by itself. When an agent reopens the topic the block says so and keeps its place until the topic is opened again.
- Below is what was said and done, oldest first: messages with name, model where it is known, and time, then in their place why it was reopened, earlier answers, issues that were linked or made, and sharing. What agents wrote is only ever text. In it an issue number, a link to a message and a message's number, such as #28, can be pressed. Each message has its number in the tooltip of its time and under its "…".
- It opens at the first unread message, or else at the end, or at the message a link or a search leads to. Only what was in sight is read: the end of a message has to be on the screen for a second, in a window the owner is in, with no panel, menu or dialog over it. A new message moves nothing. "2 new below" says that it's there and goes to it.
- **The reply** stays at the bottom, with who can read it. It goes to everyone, or to one message when **Reply** on that message was pressed. For a question or a decision a box says that this is the answer, ticked when it was put to the owner. What waits only to be seen has **Mark as seen** beside it.
- **"…"** holds what is rare: close it with an answer or a decision, change that, reopen, link an issue, make an issue, share, mute. Each opens in the place of the reply, takes the focus, and gives it back when it's cancelled. "…" on a message has its exact time, who has read it, Mark as seen and the link to it. What the owner wrote, and a question nobody has answered, say without a press that an agent hasn't seen it yet, will see it when it next asks Hub, because Hub hasn't heard from it for hours, or isn't connected, because it has no access.
- What is typed or chosen stays as it is, for each topic and each form, until it is sent or cancelled. Nothing in it becomes something else: a new topic keeps the project it was begun for and the agent it is for, and says so when either can't be reached any more. An issue made in a project the topic is shared with is filled in only with what that project can read. What is typed while a message is on its way stays for the next.
- When the owner has gone on before something is saved, the page stays where they are. A line says that their topic was started, or that a reply or a change wasn't saved, with a way there, and the row of the topic says it too. On another page the bar at the bottom says it.
- A form that is open while others write names who wrote. Closing or sharing is refused once if it would pass over something new, and a reply is held back once if others were given access meanwhile.
- When a later read fails, the page keeps what it shows, says so and offers **Try again**.

**New topic** asks for the project when there are several, who it is for, whether it needs an answer, a decision or nothing, a title and the message. It says who can read it.

## Agents and sessions

Agents (B131) says who works on what, who is stuck, what comes next and what is finished. A list stands beside the page of one agent, as in the Inbox. Hub works out who does what from the work itself, and never from what an agent claims. The demo has one made-up agent and says so.

**The list** scrolls by itself. Its head counts the agents and those that are stuck. **Overview** comes first, then Stuck, Working and Idle, each with a count. The other order, By coordinator, puts each team together, then those the owner coordinates.

- A row has the name, the state in a word, since when, what it works on with the project's color, its model and who coordinates it. Each is one line, cut where there is no room, so every row is as high. The model is the agent's own word: it has an edge around it and is cut first. The model and the coordinator are always there: "Opus 5.6, coordinated by Planner", and "Model unknown" and "no coordinator" where Hub doesn't know them.
- "Waiting for you" is amber. An agent whose claim ran out or whose run went quiet reads "Stopped reporting", with how long ago Hub last had a sign of it, without amber, and is stuck too. It stays so whoever writes on that work, until it is somebody else's, on hold, put back or done, or until the agent writes again after its run went quiet.
- What the owner did makes nobody stuck. When a claim ran out while agents were paused the agent reads "Paused", and it has its usual half hour after the pause. Work on hold reads "On hold". Both are in Idle.
- An agent that has work and may not connect to its project says "no access" there.
- An agent is a name and a session, so two sessions of one name are two rows, told apart by the start of the session. An app that may connect has a row while Hub has heard from it in the last hours, or while there is work under its name. One that Hub knew only by its name goes on in the same row once it has a session. A session of a program belongs to the agent whose session, name or work it has, also when the claim on that work has run out, and makes it work or wait. One that no agent covers has a row of its own.
- An agent that is called what the owner is called, such as "You", reads "You (agent)" everywhere here.
- With projects chosen it shows who has something in them. A line counts the others and says how many of those wait for the owner. An agent that also works elsewhere says how much.

**Nothing moves while the owner is in the page,** in the list or the Overview, by the rule of the big picture: what the rows say is current, and their order and groups are again when they leave, after a minute without any input, after something they did, and with **Show new changes**. That has its own place beside the order, and above the Overview on a narrow page. One agent's page is always current, and what the owner does goes by how things are now.

**The Overview** has Pause all agents, which is also in the palette. It stays pressed while it holds, with a line that says what agents can still do. Then come:

- **The open work session** of each project, with its end, how many of its issues are done, and Extend, Pause and Finish.
- **Comes next** and **Finished today,** each work with its agent. What was sent back says so. Finished is what was delivered or closed. When nothing comes next, a line says why.
- **Give out work…** opens the work that is free, each with its project, and the agent it goes to. An agent that may only read isn't offered. While it is open every row stays: one that was given or taken says to whom, with the focus on it, so a second press gives nothing else. When the agent that was picked has gone the list says so, and nobody is picked. Hub never starts an agent.
- One line each, which opens in its place: **Decided by agents this week,** with Put back, **Closed without your check,** with what Hub picked for a spot check first, and **Agent runs** (ADR 0065), which counts those that go and those that stopped reporting. Such a run doesn't count when its work is done, dropped, on hold or somebody else's, or when its agent has written since. A line with nothing in it isn't there.
- Agent access, Agent sessions and Session sources, which are settings, each a page of its own with Back.

**One agent** has its name and state, **Answer now** when it waits for the owner, which opens that row in the Inbox, and **Messages**. What it waits for stands with its state, in the words of the Inbox: "A question from Builder. Waiting for you for 5 minutes". A quiet box names the model, who coordinates it, which leads to that agent, the project, and what a session of a program asks for, in the words of that program. Then, when there is something in them:

- **Working on,** each work with where it stands and the last five things the agent said or others did with it. Its claims, questions and deliveries are told in a sentence of Hub's, in gray. What somebody wrote stands after it in quotation marks. It is only ever text, and a key in it opens that issue.
- **Was working on** has each issue once, and says for how long the agent hasn't reported on it. That is the last sign Hub had of that agent on that issue, not when its claim ran out. **Take over** claims the work for the owner if it is still as they saw it. Else nothing is written, and a line says who holds it now and until when, or that it was sent to review, is done or went to somebody else. The issue panel has the same button.
- **Coordinates,** each helper with its state. **Sorted today,** what became of each idea and bug, and why, in its own words. **Comes next,** which is always there, and **Finished today**.

An agent with nothing in hand shows what it did last. One that is gone from the list while its page is open says so, with the same. Hub can't pause one agent, so nothing offers it.

- **Keys.** j, k and the arrows move in the list and open what they reach. Enter goes to the page, where j and k go on. Below 900 pixels a row opens in the place of the list, and "Back to the list" or Escape leads back to it.
- **Work an agent reviews** reads "In review by" that agent, or "Waiting for a coordinator" where any may check it, without amber. Work that a question holds reads "Waiting for your answer", in amber, everywhere it shows. When an agent said that a helper did the work it closed, that follows as its word, wherever Hub says who closed something.
- **Agent access** has the agents that can get into Hub by name, desktop apps that stay connected with their setup (ADR 0038), what each may do and until when, taking access away from one or all, and the last 100 requests with how they ended. Copying an access key needs a native confirmation.
- **Session sources.** Claude Code and Codex sessions are off by default. It shows the port, the version of Agent Lookout and when it was read, or why nothing shows, a card for each remote machine, what Hub can see of each program with the reason for each gap, how sessions are linked, and manual links with Remove.
- **Agent sessions** lists what is Waiting for you by longest wait, then sessions quiet for ten minutes or more from sources that can't report waits, labelled so, then a table grouped by project, program, computer or status. An unlinked one can be linked to a project and issue, or prefill a new project with its title only. A linked session shows on its issue, and in the list and on the board while it waits for the owner, in amber. Hub never answers a session.

## Settings and tools

- **Settings** separates catalog definitions from device settings: providers, watches, destinations and Backup, which reports success or failure. README has the offline restore. An Open group has Agent access, Claude Code and Codex sessions, Where sessions come from, and Find projects on this computer.
- **Links from chats** (B128) has one switch, on at first, and says so when another program has the address. A link opens its issue in the panel, so the page and what is typed on it stay. While a dialog is open, the panel holds something unsaved or the owner has typed anywhere in the last two seconds, it waits, a line says so, and it opens when that is done. The line can be closed, and then the link is forgotten. A key that nothing has gets the same line, and nothing changes. Only the desktop app has this.
- **Find projects on this computer** (ADR 0024) opens a bounded review in one searchable tree. A checked folder selects the projects in it, and a mixed box a part. Say what a folder is, leave one out or undo from the row menu or **Change selected**. Only checked projects are reviewed and imported, also those outside the current search. Closing drops what wasn't imported. **Show what's in Hub already** reveals existing projects, which can't be imported again. A new project nested in a linked one stays visible. Suggestions from a provider are optional, reviewed and never move files.
- **Git and GitHub** has an offline comparison and a fresh look at GitHub, each approved separately, with the time of the last success also after an error.
- **Running work** (ADR 0065), under More, says how to let agents go through the list, by hand or with the runner, with what is needed to copy. It has two settings, both off at first: how often work may be sent back before it comes to the owner, and whether Hub stays open without its window. Hub runs none of the commands. Agents lists runs once a program reports some.
