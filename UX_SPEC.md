# Interaction contract

How each screen behaves. The owner agreed the main ones on 20 December 2026 (B56, [ADR 0044](docs/adr/0044-owner-workflow.md)). The test for every screen: after days away, one glance shows what needs the owner, what is moving and what landed.

| Read | For |
|---|---|
| [Everywhere](#everywhere) | The menu, the choice of projects, Back, focus, saving, the look, the palette |
| [Inbox](#inbox), [Requests](#requests) | What needs the owner, and answering it: questions, plans, checks, spot checks |
| [Project page](#project-page) | Areas, requirements, In work, Up next, how much you check, release notes |
| [Triage](#triage), [Report bug and Add idea](#report-bug-and-add-idea) | What comes in |
| [Pictures](#pictures), [Pull requests](#pull-requests) | What stands beside a check |
| [Work](#work), [Docs](#docs), [Discussions](#discussions), [Ideas and workflows](#ideas-and-workflows) | The other pages of a project |
| [Projects](#projects), [Messages](#messages), [Agents and sessions](#agents-and-sessions), [Settings and tools](#settings-and-tools) | The rest |

## Everywhere

**Where the data comes from.** A line at the foot of the menu says it, and narrow windows leave it out. The demo starts with made-up data and keeps edits in the browser. The desktop app uses the local catalog and never imports samples. A load ends in the Inbox, an explanation for an empty catalog, or an error. An error is never replaced by samples.

**The frame** (W21, [ADR 0066](docs/adr/0066-five-pages.md)) is the same around every page: a menu on the left, a bar on top, and the page between them. Neither moves while the page scrolls.

- **The menu** holds Inbox, Agents, Issues, Projects and Messages, then More and Settings. Inbox has a count of what needs the owner in every project, whatever is chosen, in amber. Agents says how many work, "Paused" or "Unavailable", and Messages how many are new, without amber.
- **More** holds what has no page of its own yet: Ideas, Workflows, the Revisit queue and Running work with agents.
- **The choice of projects** is a list with a box for each, and several can be chosen. Each has a color made from its ID, always beside its name. The chosen ones stand beside the button and can be removed there. The Inbox, Agents, Issues, Projects and Messages then show only those, and a line above says what that leaves out, such as "5 more in other projects", with a button that shows all. It stays while Hub is open and is off at every launch. A project's own page is about that project whatever is chosen. The agents' Access, Sources and Running work are settings, so it doesn't change them. Going to a row of another project adds that project to the choice.
- **Search** opens the palette. **New issue** asks Task, Bug or Idea and opens its form, for the open project or the only one chosen. For a task or a bug it asks which project otherwise. A task is planned work, and its form opens in the issue panel.

**The issue panel** (B127) shows one issue beside any page. Every way to open an issue leads there: the palette, the Inbox, Agents, Messages, the bar with answers, a project's page and a key in text.

- **Its place.** 460 pixels at the right under the bar, with a scroll of its own. On Issues and All work it stands beside the list from 1200 pixels up, and elsewhere it lies over the page. Below 900 pixels it covers the page, which then takes no focus. The page stays as it is, with its scroll, its filters and what was chosen, and can be used. The row of the open issue is marked.
- **Its ways.** Another issue opened from inside the panel takes its place, with a Back arrow to the one before. Close, or Escape when nothing in it is typed and no menu is open, gives the page back with the focus on what opened it. Going to another page closes it, and Back brings it back with the page. What is typed in it stays when it closes, and when an agent writes meanwhile.
- **From the top:** its type, key and project, then its title. "It waits for your answer", in amber, has **Open it**, which leads to its row in the Inbox. What can go wrong is one line each: on hold and why, blocked by what, a claim that ran out, returned for corrections. Then its description and pictures, and its status, priority, who has it, its epic and, when it is set, its due date, each changed in place.
- **"I check this myself"** is a box below those, never on an agent's own step. The line under it says who may close the issue as things stand, with the reason when only the owner may. For a bug a failed check filed, it says that it closes once an agent says it is fixed.
- **Then what belongs to it:** bugs, the issues in an epic or the parts of a piece of work, and agents' own steps, folded, such as "2 of 3 done".
- **All else is in folds that start closed** and show only when they have something in them or offer something to do: Requests and checks, Merged into it, What it waits for, Sessions, Files and reservations, Pull requests, Discussions, Claim and hold, Activity, Details. Activity opens by itself while it holds an unsent note.
- **An idea or a report** says who had it and when, what an agent advises, and what can become of it: an issue in an epic, planned work, kept as an idea, dropped, or a requirement. Its fields are under Details.
- **The form for a new task** starts in its title and asks only for that, its type, description, priority, epic when there are any, and "I check this myself". **Edit** opens the same form without what the panel itself changes. Every other field is under **More fields**, folded, and its line names what is set there, such as "More fields · due date, depends on 1". An error in one of those opens the fold and goes to the field. A subtask shows what it is part of right away, since it can't do without. After a conflict **Reload work** keeps what the owner changed in the form and takes up the rest as it is now.

**A key in text,** such as PS-12, opens that issue in the panel. It works in descriptions, comments, notes, documents and messages, for each key the catalog has, also under an earlier prefix. Its title shows on hover. In code, in a link and in an address it stays text.

**Going from page to page**

- Hub opens on the Inbox, at its top, and never scrolls by itself when data arrives. A page opens with its top under the bar and the focus on its heading.
- An entry of the menu opens its page with nothing behind it, as the owner left it: its filters, its scroll and what was open. Pressing the entry of the page they are on goes to its top. Such a page has a plain heading. Every other page has Back and a breadcrumb that starts at the entry it belongs to, such as Projects › Pocket Synth. Settings, editors and confirmations are dialogs.
- Back and Escape return to the page before, with its scroll, and focus the control that opened the next one. A choice on a page is a step of its own, so Escape clears that first, and so is an open list in the frame. It does nothing to the page while focus is in a field.
- **Show agent work** is one switch for the whole app, off at every launch. It reveals agent tasks, marked "Agent task · name", on the project page, All work, Issues, the control room and in the palette. The Inbox, Up next, Ready to dispatch, Areas, the count in the menu and the Projects table never list them (ADR 0027, 0044).
- **Every page keeps up** with what agents write while it is open. Only a dialog, or a form that is open or has something typed in it, makes that wait, and so do a project's Details and Tools & runs, which have forms all over. The page catches up once the form closes or is empty.
- **Below 900 pixels** the menu is one row of icons with short labels at the top, with the bar under it and the chosen projects in a row of their own. A window less than 480 pixels high lets the menu scroll away, and a narrow one the bar as well.

**The palette** (Ctrl K or Cmd K)

- It finds projects, item keys and titles, requirements by key, own ID or words of the title, and the commands of the menu, More and Settings. The names that pages had before still find them. An exact key opens an agent task too, whatever the switch says.
- From three characters it also finds Hub's own notes by title or type, and docs from linked folders by title, path or heading. It searches only the open project and those whose Docs were opened this session. At most four such rows follow, docs first. Only the newest answer shows, and it says while it is still searching.
- It never offers delete, move, launch or grant.

**Saving and answering**

- Nothing the owner typed is lost by a failed save, a conflict or a look elsewhere in Hub. It stays until they save, cancel or close Hub. A conflict says so, and goes on only once they have seen what is there now.
- While a save is out, its form is closed to changes and the button reads "Saving…". When nobody answered, Hub says that it couldn't confirm the save, and pressing again never makes two.
- **After an answer to a request** a bar at the bottom of every page says what was answered and offers Undo for five seconds, with focus on it. Nothing is written until then. Answering another request, closing or reloading sends the first at once. Then the bar says what was done, with a link to what it made.
- **When it wasn't saved,** a line names the item, the answer and the reason, with Try again where that can help. **Open** leads to the check, or to the new one with what the owner wrote. The line goes once a later answer about that work is saved.
- The second click of a double-click, and a second Enter, answer nothing.
- The place for these messages is always on the page, so a screen reader says each one, and the page keeps room for the bar.

**Look**

- Amber marks only what waits on a person. Blocked work is red-brown, with the word. No color stands without text.
- One main action in a row is solid green, or red-brown for Fail and send back. The rest are quiet and of the same height.
- On a question or a check, an agent's text stands in a marked block or in quotation marks, never as Markdown, a link or a button, so it can't pass for Hub's words. Long text from an agent is cut at about 600 characters or 12 lines with Show all, and blank lines in a row count as one. Notes elsewhere show as inert Markdown (ADR 0040). Evidence and source text is always literal.
- Names, titles and keys beside other text keep their own direction, so one that runs right to left can't turn the rest.
- Use headings, a labeled search, pressed states, visible focus and native dialogs. A title is readable without artwork. Everything is one column at 360 pixels.
- Help appears on hover or focus, and Escape closes it. What an action does, and any confirmation, is always in view.
- A failure of the network or a provider stays with the feature that asked. Never put an account setup in the way of navigation, make up progress, or show a control that does nothing.
- Before a release, check keyboard order, screen reader announcements and high DPI by hand.

## Inbox

A line under the title sums up how many things need the owner, how many agents work, lapsed claims and what landed this week.

**Needs you** is the list the menu counts, here for the chosen projects. It holds Decide, Verify, Approve and Triage across projects, with a filter and count for each kind. A row shows the kind, the title, key, project, one line of context, who raised it, how long ago, and how many pictures it has, in words. It opens its request.

- Work an agent sends for checking waits on the owner, or on the person its reviewer names. Work an agent reviews isn't listed or counted. It reads "In review by" that agent in Moving and In work, or "Waiting for a coordinator" where any may check it, without amber.
- Work that a question holds reads "Waiting on you · decision", in amber, everywhere it shows.
- A plan is under Decide, and its row says Plan.
- All the work a requirement was waiting for is one Verify row, named for the requirement. A piece with others still to come has its own row, with "Part of PS-R3, 1 of 3 pieces done".
- A proposed requirement, or a change to one, is a Triage row with the agent's reason. It opens on the project page. A project with more than three entries for the owner in triage has one row.
- A harness session that needs the owner is a row that opens Sessions.
- One line between the filters and the list may speak of work that waits for a coordinator (see Requests).

**Landed this week** lists the requirements verified in the last seven days, with how many pieces of work that answer closed, and other work closed in that time. The pieces of that same answer have no rows, but one the owner passed by itself earlier keeps its row.

- Work an agent closed without the owner's check comes first and says "not checked by you". When the agent said that a helper did the work, that follows as its word, here and wherever it says who closed something.
- What Hub picked for a spot check comes before the rest, opens that check, and is counted in a line under the heading. It leaves that place once the owner has passed it, or all its requirements.
- Eight rows show, then Show all.

**Agents** counts work by state (working, waiting on you, quiet, claim lapsed) and holds Pause all agents, a pressed toggle that is also in the palette and the control room. While it holds, Agents in the menu reads "Paused", without amber.

**Moving** is a table of the owner's issues that agents hold: the work and what requirement it is for, project, agent and session, agent tasks done out of total, when it was last heard from, and its state in words.

**Projects** is a table of open projects: name with key, category and status, requirements verified out of total or top-level work done, how many items need the owner, agents, and the next item or the revisit date. It has filters for Open and Completed, New project, and a way to Issues.

## Requests

A page with a list and a pane beside it, below it in one column. The tabs are Decide, Verify, Approve, Triage, Handoffs, Revisits and All. Agent reviews and Spot checks have no count and aren't in All. A Review tab shows only while an old review without a request waits (from before B60).

- **Keys.** j and k move. On a question or a check, a goes to the answer and d opens Dismiss or Fail, so one key never answers. In Triage they go to Accept and Drop, and x ticks a row. Elsewhere a approves, with the native confirmation for an agent's request, and d opens a comment to deny it or send a review back. e snoozes a revisit for seven days. Enter goes to the pane, or opens the project or item. The line of keys is hidden on a phone.
- **What shows stays.** The first row shows until the owner picks one, and no agent's write puts another in its place. A request that ends while it is open says what happened, and leads to the new one when there is one. What the owner had written goes along to that when nobody answered the old one. Otherwise it stays there under "Your note", to read and copy.
- An approval shows the whole held request as inert text.

**Decide.** Who asks, the question as the heading, the item, project and age, and whether the work is stopped until the owner answers. Then the reason, any pictures, and the options as cards with the case for and against and the effort. The one the agent suggests says so, and none is chosen. An option whose title draws nothing goes by its place. A line says what happens without an answer. Then an optional reason, or the answer itself where there are no options, **Answer**, which is off until there is one, and **Dismiss…** with an optional note. The owner can't ask back: they dismiss it with a note.

**A plan** is what an agent sends before it starts on work in Hands-on.

- What became of the last plans comes first, with the owner's own words when they said no. Then the plan in one line and in full, never cut, since a yes is for all of it. Then pictures, and the work as it reads now, with who wrote it, or that it has no description. Then what it is part of, what it is for, and what is under it that the yes covers. The agent's own steps aren't named, since they start with the work.
- The answer stays at the bottom of the window: **Go ahead**, or **Not like this…**, which asks "What should be different?" and is off until something is written. There is no Dismiss, since a no says why. A line says that nobody starts until then, what else the yes covers, and what the work waits for even so. Where the owner checks less by now, it says that an agent may start without an answer.
- When a plan ends by itself, an answer given meanwhile isn't saved. The pane says who did what, with what the owner had written and **Open the new plan**. A note they had begun goes along to the next, marked as about the last one.
- The item's panel says where its plan stands, for work that hasn't started in Hands-on, or that the plan above covers it. An answered plan stays under Requests, folded with the owner's note, since no document is written for it.

**Verify**

- The item as the heading, who delivered it, and a sentence when the review or an agent task under the work reported a concern. Then what changed, how to test it, what the owner should see, and where to get it, as text with Copy and never a link. Then pictures, and pull requests. Evidence, checks run, what is left, the version and the reviewer's note are folded.
- Bugs from the last failed check are listed: the fixed ones as Fixed, the open ones ticked to close with it. One a Pass can't close says why and has no box.
- The answer is **Pass**, **Pass with follow-ups…**, one per line, or **Fail…**, which needs what went wrong and names the bug it files from the first line until the owner names it. A follow-up that is too long for a title is said and not cut.
- A piece names what it is part of, with **Check it whole** once that can be done. When it is the last piece of a user requirement, passing it alone says that the requirement still needs a check, and leads there.

**A check of a whole requirement** is one pane and one answer for all the work the requirement was waiting for.

- The requirement is the heading, with its text. Each criterion has a **Not met** box, none ticked, and under it what each agent says of it, with evidence. That is their word, so it has no color, icon or tick. What isn't met or wasn't tested is in heavier type, and a line above Pass repeats it. When the owner changed the text after work was sent, a line says so, and a report on the old words says that it is.
- The pieces follow, each with who sent it and what any check has. One stands open, several are folded, and a folded one reads nothing. Work done before is under Done earlier, and says where an agent closed it first. When an agent proposes a change to the requirement, a line leads to it.
- The answer stays at the bottom while the rest scrolls, except in a very low window. It never covers the field the owner is in, takes at most half of the window, and leaves an owner who has scrolled up to read where they are.
- **Pass** closes every piece and verifies the requirement in one write. A ticked box or **Fail…** opens the form for a fail: a note, needed only where no criterion says what is wrong, the bug's title, and with several pieces what goes back, where the piece whose evidence covers the criterion is already ticked. A sentence says what will happen, including another requirement's bug that this closes, and what stays unchecked.
- **What the owner reads never changes under them.** When the text, the pieces, the linked work or a bug changes, a line beside the answer says what happened and who did it, and stops the answers it affects. A wording the owner only corrected, and a proposed change, stop nothing. Three lines show, then a count. **Show what changed** brings in the new state, before and now. A problem an agent reports while the check is open, or in the five seconds after Pass, stops Pass in the same way, on a single piece too.
- What the owner wrote always stays. A tick stays while its criterion reads the same and the work wasn't sent again, and otherwise the top says that it is cleared. When a check splits, each part keeps its ticks, and the text goes with one of them, which the other says.
- **Check only PS-2** leads to one piece. While an answer on a piece is being saved, Pass on the whole waits.
- Work for several requirements that share it is one check with a section for each, up to four requirements and ten pieces. Past that, a line says what is left out and where to check it.

**A spot check** is the check of one piece an agent closed and Hub picked. It asks for nothing, so it is in no count and has no amber. Its tab shows only while it has something, or while the owner is on it. The pane says that it stays closed if they leave it, with the coordinator's note and what was said of the criteria. A Pass leaves the work closed, and a Fail sends it back and files a bug. When an agent reopens the work first, what the owner wrote is in the next check. It leaves the list after 14 days, or once every requirement the work is for was passed. The item's panel has Pass and Fail for it however late.

**Work that waits for a coordinator** is finished work in a Delegated project that any agent with full access may check. It is under Agent reviews, with no amber and no count.

- Its pane says that there is nothing for the owner to do, and that they can answer at any time. **Accept as Done** and **Return for corrections…** are both ordinary buttons. Returning asks what has to change and files no bug. Open bugs under the work are listed as "Stays open". It has Undo like any answer. The item's panel has the same two in place of its own.
- When it may be the last piece of a user requirement, a line says that the requirement still needs the owner's check, and the bar leads there, or to the open work an agent added.
- On hold no agent can check it, so the row and the pane give the hold as the reason, or name the question that holds it.
- What the owner hasn't answered stays with them, however often it is sent again. Once they took the work back, or answered in another window, the next one can go to a coordinator, and the old pane leads to the new check with what they wrote. Follow-ups have no place there, and stay to be copied.
- **One line** on the Inbox, and under the brief for that project, says when the work may need the owner after all: it waited more than a day, no agent that could check it is connected, it is the owner's to check by now, or it is on hold. It is the owner's when they marked it or check more there, when it may be the last piece of a user requirement, when an agent reported a problem, when it was left to them before, or when a person is named. **Look at it** opens the oldest, which gives the reason.
- When a coordinator leaves such work to the owner, it is an ordinary check with the coordinator's note on top. The check says so when no other agent has looked at it.

## Project page

One scrolling page. At the top a breadcrumb, the title, key and status, a button for how much the owner checks, Report bug and Add idea. The brief and next action stand below, then an amber strip of what needs the owner here, each a link. The parts follow in this order.

- **Last work session** says when the latest session ended and counts its work by outcome. **Show closing handoff** opens it in place (ADR 0057). A project that never had a session shows only a way to start one.
- **Requirements,** or **Areas** until the owner has written or accepted a requirement. An agent's proposal never makes that change.
- **In work** lists the owner's issues in progress, with the requirement each is for, the agent or person, linked sessions, when it was last heard from, its agent tasks as a bar and a count such as "2 of 5 agent tasks done, 1 blocked", and a state. Work in an agent's review is a row too. Show agent work reveals the tasks.
- **Up next, Triage and Ideas** side by side. Up next reorders by drag or with up and down buttons, and a link below says how many more are planned for later and opens All work by lane. An idea is a button that opens it in the issue panel, where it is planned. After the update that sorted Later, a line says so until the owner closes it. Triage is described below.
- **Links** to Docs, All work, History, and Details and locations. More has Plan, which compares areas across Ideas, Planned, In work and Done, Release notes, and Tools & runs.

**Areas** has each top-level epic with its done count and its open top-level work as chips, waiting work first, each with its stage in words. An area or a chip fills the panel beside it. The add box there parks an idea, or puts planned work in Next, under the chosen area or none. A conflict keeps the text until **Reload work**. A chip's panel lists the owner's own subtasks and the count of agent tasks.

**The requirements map** has a row for each area.

- A row has a chip for each requirement with something left to do: those that wait on the owner first, then those not checked. A chip has the key, title and state in words, amber only when it waits. A proposed one has a dashed border. Finished ones and those set aside are behind one button, and open issues without a requirement behind another.
- The line beside the heading counts verified, waiting on you, not checked and in work. What waits is what the strip lists: a proposal, a proposed change, a check, or anything else their work asks. A user requirement whose work was finished without a check reads Not checked. It isn't amber and isn't in Needs you.
- **The panel** shows where the chosen one stands, its area and kind, when it was checked, its text, each criterion marked Met or Not met, and its work with stages. Work opens in the same place, with a way back. It has only the buttons that fit:

| State | Buttons |
|---|---|
| Proposed | Accept, Edit, Drop |
| Accepted | Edit, Defer, Drop. With no work linked, **I've checked it** first. With its work in a check, **Check it** |
| Its work was finished without a check | **I've checked it**, which lists the criteria with Pass and Fail. The check stays open whatever agents do meanwhile |
| Verified | Edit, Drop |
| Deferred | Bring back, Edit, Drop |
| Dropped | Bring back |

- A technical one says "Delivered, not checked by you" and offers the check without asking for it.
- **Link work** finds the owner's work by key or title, and its last choice adds what was typed as new work. A link an agent made says so, with Keep and Remove, until the owner does either.
- **The form** has a title, what it has to do, a box for each criterion, the kind, whose two choices say what they change, the area, and an own ID under More. A criterion taken out leaves a line with Undo until the save. Numbers are never used again. When a new text would end the owner's check, one box says that only the wording changed. If the requirement changes or is answered meanwhile, the form shows what changed and saves only once they go on.
- When a save fails after the owner went elsewhere, the bar says so until they close it, and **Open** leads to the form as they left it. A new requirement that turns out to be saved after all closes its form, or the form warns that saving adds another.
- **A proposal** comes first in Triage and has the width of the page, since each is read whole. It shows who proposes it and why. A change shows each part that differs, never cut, now and as proposed, what the owner changed since, and what it would take out. The answers are Accept, Edit, and Drop, or Keep as it is for a change, which is the only one left when the owner's text already says the same. The result is told in the same place, with a button to the requirement. Three show, then the rest behind one button.
- **Notes marked Requirement** have one line under the map, with a button that opens the form filled from each in turn, with Skip. In Docs such a note has **Make a requirement from this note**, and names those made from it. The note never changes.
- Moving, In work and an item's panel name what a piece of work is for. The form for a new task lists the requirements to tick under More fields, with a search when there are more than ten.

**How much you check.** The button reads "Your checks: Checkpoints", or says how many areas differ. An area with a setting of its own says so under its name. The same three levels are in Settings for every project without its own setting, which lists those that have one.

- The dialog offers Same as my other projects, with what that is now, Hands-on, Checkpoints and Delegated, each with what it means, and what no agent can finish or decide at any level. Areas are folded until one has its own setting. An epic that is no longer an area can only lose its setting.
- Lines appear only when they matter: that no agent with full access is connected while Delegated is chosen, how much agents closed in the last 30 days without the owner's check and what became of what they looked at, that Hub also picks spot checks outside the Delegated part, and what the choice means for the work that waits now. That last one counts what Needs you lists, never what is on hold, and says when a user requirement keeps one back. It also says what a choice does to plans, to started work and to what waits for a coordinator.
- Nothing is saved until Save, and Escape doesn't close it over unsaved choices. The project and areas are saved one after another, in an order that never leaves work checked less than both before and after. When one fails, it says what was saved, what wasn't and what is uncertain, and Save sends only the rest. When a level changes elsewhere meanwhile, it says which, and Save waits until the owner goes on.
- In Settings, a default that changed in another window shows first, and Save again overwrites it. When other definitions changed too, nothing is overwritten. Closing Settings, or a tool opened from it, asks first while a choice isn't saved.

**Release notes** has "What you've checked since" with a day, 30 days back the first time, a box to add technical requirements, a line that says what the draft was made from, the text, and Copy.

- The draft lists what the owner checked since that day and is still verified, as Markdown under its areas. A title is escaped only where Markdown would read it. Lines below name what was left out and why, five at most. When nothing is there to draft, a line says why, with a way to start from the last check that counts.
- It follows the day and the box until the owner types. From then on their text stays, also on other pages, until they press "Replace my text with a new draft". A half-typed date changes nothing.
- Nothing is saved or published, and the page says so. When Copy can't, it says to copy by hand.

**History** says in words how much the owner set, and what a plan and its answer were.

## Triage

A tab on Requests, and a part of the project page. SECURITY says who may answer what.

- **A row** says what it is, its title, who reported it and how long it has waited. The owner's own come before those of agents, and ideas last. What waits for a coordinator comes after all of these, says that the owner can answer at any time, and is neither counted nor amber.
- **The pane** has the text, what an agent would do, with **Do that**, "This looks like" with other work about the same thing, an optional note, and Accept, Merge…, Park and Drop. **Make it a requirement…** opens the form filled from it. When agents leave an entry to the owner, it says why.
- **An answer goes only for what the pane showed.** If that has changed, nothing is saved, the old text stays, and a line offers **Read it again**. A row on the project page answers nothing then until it was opened. A reason counts only for the text it was typed for, and the pane says when that has changed. If it changes while the requirement form is open, the new text stands above the fields until the owner goes on.
- **After an answer** one line says where it went, with **Undo**. Undo and Put back leave a newer answer as it is. On the project page the focus goes to the title of a row and never to an answer, so a second Enter accepts nothing.
- **What the owner would strand or lose is told, and never refused.** Work under the entry, work that depends on it and another report under it are named above the buttons, with a way on. An entry that holds something of the owner's says "Also covers PS-41, which you reported" wherever it can be parked or dropped. The panels of the work below and of the work that waits say why it can't go on.
- The project page shows three, then "See all 23", which opens the tab for that project.

**Several at once.** With more than one report on the tab, each row has a box, and a bar has **Select all**, **Do what's advised**, **Park** and **Drop**, each with its number. There is no Accept, since each has to be read for that. Answers go one after another, so each can be put back by itself. A tick is for the text and advice as they were: when either changes, the box empties and the row says so. One that is refused doesn't stop the rest. The line at the end names three of those at most, and **Undo all** takes back what was saved, but for what has a newer answer. All of it goes on while the owner is elsewhere.

**Decided by agents this week** is a closed fold under the list and on the project page, with the title, who reported it, what was decided and why, and **Put back in triage**, or **Restore** for accepted work an agent put away. Where something can't go back, or no agent can work on it yet, the row says why. It is neither counted nor amber. Ten show, then the rest.

**What was merged into some work** stands wherever that work is read or checked, never folded away with a piece: its title in quotation marks, who reported it, its text and the owner's pictures. The owner's own come first and always stand open. With more than three, those of agents fold.

## Report bug and Add idea

Two buttons at the top of the project page, both in the palette, and Bug and Idea under New issue in the bar. An idea has its project as a field, with "No project yet" as one choice. Each opens a dialog with the cursor in its first field.

- **A bug** asks what goes wrong, what should happen instead and how to see it happen. **An idea** asks what it is and for more about it. Only the first is required, and its first line becomes the title, cut at a word if it is too long, with all of it in the description. Text that is longer than Hub can keep says by how much, and is never cut.
- **"This is a priority"** on a bug. The line under it says what will happen, which depends on the box, the level and who is connected. An idea says that it is kept under Ideas and nobody works on it until it is accepted. With no project, a fold has its category and opening question.
- **Pictures,** on a bug only, are pasted, dropped on the form or chosen, up to four, each with a preview, its number and Remove. Any photo or screenshot goes in, up to 32 MB and 67 megapixels, and Hub says when it made one smaller. A file that can't be used is named, with the reason, and takes no place. Pasted text goes into the field, also when a picture came with it. The box says that agents on the project can open the pictures, and that they aren't in backups unless kept. The demo has no box.
- **Saving** waits for a picture that is still being read. Nothing is sent by then, so the owner can remove it, close the form or go on typing. If they change something, it doesn't go out by itself. If a picture is no use, nothing is saved, and the form says so. When Hub can't save pictures, it offers **Report it without the pictures**. When a save nobody confirmed turns out to have worked, the next form is empty and says so.
- **Nothing is lost.** Escape and Close keep what is there. Cancel clears it, and so does closing Hub. Each project has one form for a bug, and there is one for an idea, which keeps the words when the project changes.
- **Afterwards** the bar says what it became, with **Open**, **Undo** and a way to close it, on every page until the next one. Undo drops it, unless somebody has gone on with it since, and then the line says why it stays.
- At 360 pixels the pictures stand two by two, and the title and buttons stay in view, except in a low window.

## Pictures

- They stand in a box headed "Pictures from Builder" on a question, a check and an agent's review. A picture can be made to look like Hub, so none shows outside something of Hub's that names the agent, and its labels stand in quotation marks.
- Each before is beside its after. Pictures without a side stand beside each other, or one above the other without room. Every frame has one height, so nothing moves as they arrive. One more than twice as tall as wide shows its top, marked so. Four show, then **Show 4 more**.
- Nothing is read until a request has been open for 120 milliseconds, or for what isn't shown yet. A picture that can't show says why in its frame, with **Try again** where that helps. One whose file has changed says so. Pass, Fail and Answer never wait for one. A quiet line says when Hub deletes them.
- **Opened large,** all of it shows, never larger than it is. A long page takes the width of the window and scrolls, and **Full width** switches for every picture. **Previous**, **Next** and the arrow keys go round. A before and its after share one scale, edge and scroll, so flipping moves only what changed. It stays open until the owner closes it, whatever happens to the page behind it. An answer that still waits has its line at the top, with Undo.
- **Keep** is only there. It says first that the picture goes into the project and every backup and can't be removed later. The result shows under the small picture, or in the bar once that is gone. One over 4 MB is too big to keep.
- Escape returns the focus to the small picture, or to the next request when this one was answered. In an item's panel, **Pictures (2)** is folded and reads nothing until it is opened, so a picture can still be kept after the answer.
- **The owner's own pictures** use the same box, under "Your pictures", with the bug they came with and wherever it was merged into something.

## Pull requests

- On a check, in the item's panel and in the project page's panel, each takes two short lines. The first has the state and the checks. Only checks that didn't pass stand out, with up to two names, and it says when the work has changed since it was sent. The second has the title in quotation marks, the author, how long ago Hub checked, **Refresh**, **Copy address** and **More**, which has the rest. The address is text, never a link, and each of GitHub's names stands in a box of one line. Up to three show.
- What was last read shows at once. Hub asks GitHub once the owner has opened it and stayed 400 milliseconds. A check that an agent's write put on screen waits until the owner picks it or presses Refresh. Nothing shows on the Inbox, and there are no badges or timers.
- One line above them says what is wrong: GitHub couldn't be reached, its limit and when to try again, or a key that ends soon, has ended or was refused, with a button to Details. The last result stays with its age. "No pull request linked." never shows while Hub couldn't look. Where GitHub isn't set up, one quiet button leads there.
- **In Details,** under Git and GitHub, reading them is turned on and off for the linked repository. **Use a private repository…** asks for its name, then for a key: six steps, an address to copy that opens GitHub's form filled in, and **Save key from clipboard**. It shows one next step at a time. Your GitHub keys lists each account with Replace and Remove. While a file can't be deleted, a line says that the key is no longer used and that Hub keeps trying.

## Work

- **All work** has Board, Roadmap, Table and Hierarchy. A piece of work opens in [the issue panel](#everywhere), also for a new one. Items have keys such as PS-12, and search takes a full key, also under an earlier prefix. What waits in triage or was merged, dropped or parked says so, stands below the rest of its column and isn't in the count. Rows can be grouped by holder: people, agents, harness sessions and unassigned. **Issues** in the menu lists the same work of all projects, or of the chosen ones, with filters.
- **In the panel's folds.** Details has the lane, the milestone, who is named for it, a copy of the branch name, which starts with the key, and **Make it an idea** for planned work nobody has started. Sessions shows a linked harness session read-only, with why it is linked and where to answer it.
- **Its requests** come with the open ones first, then the latest five settled in words. While a check is open, Pass and Fail take the place of Return for corrections and Accept as Done. A question that holds the work has Answer and Lift hold.
- **Reload work** recovers the current worker after a conflict.
- **New project** accepts a title alone. Saving clears filters and puts it first. History shows the latest revision first.
- **A cover** can be previewed, replaced, or taken back to initials or the sample. Cancel changes nothing, and a missing image never keeps details from opening.
- **Linked locations** are folders or Git roots. Hub checks them on open, focus and Refresh, and every 30 seconds while details are open. A missing link stays. Relinking shows both paths, and detaching asks. Project locations shows disk space and suggestions by status. A move shows the folder, the target and the result, needs a native confirmation that starts on cancel, and keeps the status when it is declined.
- **Named launches** appear after a location is linked. Add one or import JSON. Its origin and arguments show, a native confirmation shows what it will do, and history has the exit result. The demo can't run any.

## Docs

- With linked locations, the desktop app shows From linked folders, then Notes in Hub. Otherwise Docs is Hub's notes alone, and the demo says that it can't read folders.
- Folders are read only when Docs opens or on Refresh, and the page says how long ago. The link has no count, since that would need a read.
- Each location is a section, with the parent folder when two share a name, and its documents by folder, top level first. Its state shows in words: missing or offline, too slow, or in a cloud folder. Left out lists what Hub won't read, with the reason. A list that was cut says so.
- A document opens read-only beside the list, or above it below 760 pixels, with its path, size, age and location. What can't be formatted, or takes more than about two seconds, shows as written with a note. One over 256 KiB says to open it in an editor. One that has gone says to Refresh.
- Notes in Hub searches the project's own documents, with source revisions, activity and earlier versions.

## Discussions

- The list shows each subject with its type, state, number of messages and when it was last written to, latest first, with search and filters. Search also finds a message by its copied link. A discussion opens beside the list, or above it below 760 pixels, with focus on its subject or on the message that was found.
- The thread shows the outcome that stands first, with its reason, then earlier ones behind a summary, linked work, and the messages in order: number, author, time, what it replies to and who has seen it. Mark as seen, This answers it and Resolve are three controls.
- Every form for new text says who can read it. Those for an outcome, a link and a follow-up say what they don't change. A form that is open while others write names what came, and an outcome or a share is refused once if it would pass over that.
- When a later read fails, the page keeps what it shows, says that it may be old and offers **Try again**.

## Ideas and workflows

- **Ideas,** under More, is one list of every idea, newest first: those with no project and those of each project (B65). It can show one project, says how many wait in Triage and leads there, and keeps what became a project, went into one or was dropped behind one fold.
- A project's idea opens in its panel. One with no project is a conversation beside the list, with **Make it a project**, which first shows what the project starts with, **Put it in a project…**, which first says that agents there can read every message, and **Drop**. A dropped one has **Put back**. None of them goes while an unsent message is in the box. New idea opens the form above.
- **Workflows** shows immutable versions of written skills and workflows, with the pinned skill version, human gates and expected evidence of each step. Project workflow opens the original version.

## Projects

The full catalog. A grid and a table share the matching projects, the selection and steps of 24.

- **Search** (/ here, the palette elsewhere) covers all current fields and matches every word, ignoring case and diacritics. Combine one category, tag, priority and status. Status counts follow the search, the view and the other filters. Clear filters resets all and focuses search.
- **Views** are All, Needs attention, Revisit due, Agents active, Missing locations and Touched this week. Saved views stay in this browser, and one that names a retired definition drops that filter and says so.
- **The table** groups by status, sorts by any column and lists category, why a project needs attention, next action, open and blocked work, agents and sessions, location health and last touched. Health is checked only for rows on screen, at most once a minute each.
- **Cards** come in three sizes and show the key, next action, what waits on the owner as on the Inbox, open and blocked work, warnings, and agents and sessions at work. Arrow keys move, Space peeks at the brief, next action, blockers, latest decision and locations, and Enter opens. Escape closes the peek before going Back.
- **The status board** has a column for every status. Dropping a card or using its menu saves that project, announces it, and offers a folder move when a destination matches. A conflict leaves the card where it was.
- **Bulk change** (X or Shift-click to select) sets status or priority, or adds or removes a category or tag. It saves each project separately, names every one not saved, and never offers a folder move.
- **Revisit queue** has every project with the reason for its place. Snoozing saves a new date.
- **Draft a brief** starts with nothing selected, previews exactly the approved excerpts and shows simulated prices and a cited proposal. Rejecting changes nothing, and saving checks the revision it started from.

## Messages

The discussions of the chosen projects in one list, the one last written to first. A row shows the subject, who wrote last and the start of it, the project, how long ago that was, how many messages are new for the owner, and whether it waits on them. It opens the discussion in its project. A shared one stands once, in the project it lives in. A muted one is listed and never new. The demo says that it has none.

## Agents and sessions

Agents opens on the control room. In the demo, which has no agents of its own, it shows Moving.

- **Access** has named CLI and MCP grants, remembered desktop apps with their setup (ADR 0038), scope, expiry, revoking one or all, running actions and 100 recent outcomes. Copying a grant needs a native confirmation.
- **Control room** (ADR 0033) has Ready to dispatch beside a lane for each agent with running, queued, waiting and sent-back counts, Take over, and activity for one hour, eight hours or a week. With Show agent work off, work on tasks shows on the owner's work above, and Take over claims that.
- **Sources.** Harness sessions are off by default. It shows the port, the version of Agent Lookout and when it was read, or why nothing shows, a card for each remote machine, what each harness can report with the reason for each gap, link rule counts, and manual links with Remove.
- **Sessions** lists Needs you by longest wait, then sessions quiet for ten minutes or more from sources that can't report waits, labelled so, then a table grouped by project, harness, machine or status. An unlinked one can be linked to a project and issue, or prefill a new project with its title only. A linked session shows on its item and under In work, amber only for a reported wait. Hub never answers a session.

## Settings and tools

- **Settings** separates catalog definitions from device settings: providers, watches, destinations and Backup, which reports success or failure. README has the offline restore. An Open group has Agent access, Agent sessions, Session sources and Discover projects.
- **Links from chats** (B128) has one switch, on at first, and says so when another program has the address. A link opens its issue in the panel, so the page and what is typed on it stay. While a dialog is open or the panel holds something unsaved, it waits, a line says so, and it opens when that is done. The line can be closed, and then the link is forgotten. A key that nothing has gets the same line, and nothing changes. Only the desktop app has this.
- **Discover** (ADR 0024) opens a bounded review in one searchable tree. A checked folder selects the projects in it, and a mixed box a part. Correct boundaries, exclude branches or undo from the row menu or Bulk actions. Only checked projects are reviewed and imported, also those outside the current search. Closing drops what wasn't imported. **Show linked** reveals existing projects, which can't be imported again. A new project nested in a linked one stays visible. Suggestions from a provider are optional, reviewed and never move files.
- **Git and GitHub** has an offline comparison and a refresh from GitHub, each approved separately, with the time of the last success also after an error.
- **Tools & runs** groups the tool registry with quarantine, validation evidence and activation, runs with their inputs before approval, checkpoints, failures, cancellation and recovery, evaluation of two versions with failed examples, and Team with scoped grants, remaining budget, handoff, override, revocation and issues only the owner creates. A partial effect is told apart from a failure that can be tried again.
- **Running work** (ADR 0065), under More, says how to let agents go through the list, by hand or with the runner, with what is needed to copy. It has two settings, both off at first: how often work may be sent back before it comes to the owner, and whether Hub stays open without its window. Hub runs none of the commands. **Up next** has one line for what a coordinator changed, with its reasons and **Put back**. The control room lists runs once a program reports some.
