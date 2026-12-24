# Project Hub guide

Project Hub keeps your projects in one place on your own computer, on Windows or a Mac. You plan work, record decisions, let agents do some of it, and check what they did. It works offline.

| I want to… | Read |
|---|---|
| Find my way around, or find something | [Finding your way](#finding-your-way) |
| Answer a question, check finished work, approve something | [When something needs you](#when-something-needs-you) |
| Decide how much agents may finish without me | [How much you check](#how-much-you-check) |
| See how a project stands, and add or order work | [A project's page](#a-projects-page) |
| See what my projects are heading for | [The big picture](#the-big-picture) |
| Report a bug, add an idea, sort what agents report | [Bugs and ideas](#bugs-and-ideas), [New bugs and ideas](#new-bugs-and-ideas), [Ideas](#ideas) |
| Write down what a project must do, or write release notes | [Requirements](#requirements) |
| Change an issue, put it on hold, or say which files it changes | [Working on issues](#working-on-issues) |
| Set time aside, or leave agents working for hours | [Work sessions](#work-sessions) |
| Talk with agents, read or write notes | [Discussions](#discussions), [Docs and notes](#docs-and-notes) |
| Connect an agent, or see what agents are doing | [Connecting an agent](#connecting-an-agent), [What your agents are doing](#what-your-agents-are-doing), [Claude Code and Codex sessions](#claude-code-and-codex-sessions) |
| Let agents take one issue after another | [Running work with agents](#running-work-with-agents) |
| See all projects, change covers, find paused ones | [All your projects](#all-your-projects) |
| Link, move or find folders, or use GitHub | [Link folders](#link-folders-and-repositories), [Move a folder](#move-a-project-folder), [Find projects](#find-projects-on-this-computer), [GitHub](#git-and-github) |
| Change statuses, priorities and stages | [Settings and All work](#settings-and-all-work) |
| Use AI, checks, tools or drafts | [Optional AI](#optional-ai-for-housekeeping), [Extra tools](#extra-tools) |
| Back up, restore, or fix something that went wrong | [Catalog and recovery](#catalog-and-recovery) |
| Install a build, or work on Hub itself | [Desktop builds](#desktop-builds-and-releases), [Setup](#setup) |

## Finding your way

Hub opens on the **Inbox**, which lists what needs you.

- **The menu** has Inbox, with a count of what needs you, Agents, Issues, Projects, Messages, More and Settings. **Agents** shows what they are doing, who is stuck and what comes next. **Issues** has the big picture of every project and a list of all work. **More** has Workflows and Projects to come back to.
- **The bar above every page** has the projects to show, the search and **New issue**.
- **Back** or Escape takes you to where you were.
- **Amber** always means that something waits on you. Blocked work is red-brown and says Blocked.

**Search from anywhere** with **Ctrl+K** or **Cmd+K**. Type a project's name, an issue's number such as `PS-12`, words from a requirement, a doc or a note, or a command such as Settings.

- `PS-` lists that project's issues, newest first. `12` or `#12` finds that number in every project. Old numbers keep working after you change the letters in front of them.
- From three letters it also finds docs in linked folders, but only of projects whose **Docs** you opened since Hub started, and of the open one.
- It never deletes, moves or launches anything, and never gives anyone access.

**Keys.** In the Inbox and on **Agents**, **j** and **k** move, and **Enter** goes to what is open to read it. In the Inbox, **a** goes to the answer, **d** opens the form to dismiss, send back or deny, **x** ticks a report, and **e** asks you about a project again in seven days. No single key answers anything for you.

## When something needs you

The **Inbox** lists everything that waits for you. What stops an agent comes first, then the oldest. Choose a row to open it beside the list. Once you answer, the next one opens. Two filters above the list choose the kind and the order. **More about this** has what you don't need for the answer.

| It says | What it is | What you can do |
|---|---|---|
| **Decide** | A question from an agent, a suggested requirement, or a project you wanted to come back to | For a question, **Answer** with an option or your own words, **Ask something first**, or **Dismiss…**. For a requirement, **Accept**, **Edit…** or **Drop**, see [Requirements](#requirements). For a project, **Ask me again in 7 days** or open it |
| **Check** | Finished work to check, or a plan before an agent starts | **Approve**, **Approve with follow-ups…** or **Send back…**. For a plan, **Approve the plan** or **Send back…** |
| **Allow** | Something an agent may only do with your yes, such as moving a folder | **Allow…**, then confirm, or **Deny…** with a comment |
| **New** | A report, an idea, or a note someone left | See [New bugs and ideas](#new-bugs-and-ideas) |
| **Message** | A question or an answer to you in a discussion | **Reply**, or **Mark as seen** |
| **Session** | A session that waits for you | Answer it where it runs |
| **Handoff** | Work an agent handed to a person | Open it |

**A question** shows the options, which one the agent suggests, and what happens if you don't answer. If the agent can't go on without you, the issue reads **Waiting for your answer**. Your answer is saved as a decision in the project's Docs, and the agent sees it.

**A check** tells you what changed, how to test it, what you should see and where to get it.

- **Approve** closes the work. **Approve with follow-ups…** also adds new issues, one per line.
- **Send back…** asks what went wrong, sends the work back and files a bug under it. The next check lists those bugs.
- If other reports were merged into the work, the check shows them, so you can try those too.
- If the work is for a requirement, you may get one check for all of it. See [Requirements](#requirements).

**An approval** waits for ten minutes. If you cancel the last prompt, it keeps waiting. If nobody decides, the agent hears that it expired.

**You have five seconds to undo** an answer to a question, a check or a plan, on any page. Nothing is saved before that, and closing Hub saves it first. An answer to a report or an idea is saved at once, and **Undo** takes it back. Everything else is saved at once and has no Undo. If an answer can't be saved, Hub says why and keeps it for **Try again**. If you were editing something at that moment, Hub asks you to reload first, so copy what you typed.

**Pictures.** An agent can show you a change, with **Before** beside **After**. Choose one to see it large, and flip between the two with the arrow keys. **Full width** makes it larger. Hub deletes pictures seven days after you answer. To have one for longer, open it and choose **Keep**. It is then in the project and in every backup for good. After your answer they are still in the issue's panel, under **Pictures**.

**What doesn't wait for you.** An agent can ask another agent to check its work. That reads **In review by** that agent and isn't counted. It is folded at the end of the Inbox, under **Worth a look**, and you can answer there yourself.

**To check something yourself,** tick **I check this myself** when you add it, or in its panel. Then no agent can close it.

## How much you check

A button at the top of a project says how much you check there, such as **You check finished work**. Choose it to set one of three levels for the project, or for an epic in it. **Settings → How much you check** does it for all projects without a setting of their own.

- **You check everything** (Hands-on). Agents send you a plan before they start and wait for your go-ahead. Finished work comes to you, and only you can finish it. A coordinator can say what it would do with a report or an idea and pass it on to you, and you decide.
- **You check finished work** (Checkpoints). Finished work comes to you. A coordinator may close small things itself and Hub shows you which. It also sorts the bugs you report, and what agents report and suggest: it can merge, keep or drop those, and you accept what should be built. This is how every project starts.
- **Your coordinator checks finished work** (Delegated). A coordinator checks finished work and closes it or sends it back, and decides on what is reported. You see it afterwards, and Hub picks about one in five of the pieces it closes for you to look at. If you leave one of those, it stays closed. Ideas worth building, new requirements and your own ideas still come to you.

**A coordinator** is any agent with full access that didn't do the work itself. You don't have to choose one, and it finds the work by itself. But Hub can't start an agent, so ask it to look. In Delegated the work reads **Waiting for a coordinator** until one comes, and isn't counted. You can answer it yourself under **Worth a look** in the Inbox, with **Approve** or **Send back…**.

- **If no such agent is connected,** finished work comes to you. An app that stays connected counts as connected while Hub is open, even if it isn't running.
- **A line on its row, and on the project's page,** says when work has waited for more than a day, when no agent can check it any more, when it is yours to check by now, or when it is on hold.
- **What a coordinator closed** is in the Overview of **Agents** under **Closed without your check**, with what Hub picked for you first. When it says that a helper did the work, Hub shows that as its word.

**Always yours, at every level:** agents' questions, work they report a problem with, the last issue of a user requirement, changes to your requirements, actions that need your approval, and what you marked **I check this myself**.

## A project's page

Everything about a project is on one page. At the top are where the project stands, the next action and what waits for you here.

- **Epics** shows each large piece of work, how much of it is done and what is open. Issues without one are under **Other**. Once you've written or accepted a [requirement](#requirements), your requirements take this place.
- **In work** lists what is in progress, who has it, when an agent was last heard from and how many of its own issues are done.
- **Up next** has the first five things to do. Drag a row or use its arrows to set the order. A link below leads to what is planned for later.
- **New bugs and ideas** are described below. **See its ideas in the big picture** leads to [Issues](#the-big-picture).
- **Links** lead to Docs, All work, Discussions, History, and Details and locations. **More** has Plan, which compares epics, Release notes, and Tools & runs.

**To add something,** type in **Add to** beside the epics and choose **Idea** or **Planned**. It goes into the epic you chose. If the project changed elsewhere, your text stays until you choose **Reload** and add it again. Choose an epic or an issue to see it in the panel. **Open** with its number shows all of it beside the page, where you can change it.

**Agents' own issues are hidden.** Agents split work into small steps, and Hub shows you only a count, such as "Agents' own issues: 2 of 5 done, 1 blocked". Tick **Show agents' own issues** to see them. It counts for the whole app, and is off again when Hub starts.

**You can use Markdown** in descriptions, notes, documents and what you write about a project. Links show their address and never open, and images show as `[image]`.

## Bugs and ideas

Choose **Report bug** or **Add idea** at the top of a project's page, or in the search. The first line becomes the title, and the other fields are optional.

- **A bug** needs somebody to find its place. An agent does that while one with full access is connected, and otherwise you. In Hands-on it's always you. Tick **This is a priority** to skip that: then it stands first in Up next at once.
- **An idea** is kept under Ideas, in [the big picture](#the-big-picture). No agent works on it until you plan it. If it belongs to no project, choose **No project yet**.
- **Pictures.** Add up to four to a bug: paste them, drop them on the form or use **Choose a picture**. Hub takes PNG, JPEG and WebP and saves each anew, so the place and camera in a photo don't come along. What the picture shows does. It makes one smaller when it is too large. Agents on the project can open them. Hub deletes them seven days after the bug is fixed or dropped, unless you open one and choose **Keep**.

You can close the form at any time. What you typed is there when you open it again, until you save it, choose **Cancel** or close Hub. If Hub couldn't confirm a save, press the button again: the same bug is never saved twice. Afterwards a line says where it went, with **Undo**. Once somebody has gone on with it, it stays, and the line says why.

**To make an idea of planned work** nobody has started, open it and choose **Make it an idea**.

## New bugs and ideas

What agents report or suggest waits here, and nobody works on it until it is accepted. A coordinator, which is another agent or another session with full access, sorts it first, so that only what is worth your time reaches you, with the reason why. If Hub has heard from no other one for four hours, a report comes straight to you, and an idea waits. A line at the end of the Inbox says how many aren't sorted yet, and whether any has waited for more than a day. Open it to answer any of them yourself.

What waits for you is in the Inbox, as **New**, and on the project's page. A project with more than three has one row, which unfolds, and each of them counts. Read one, then choose:

- **Accept** to plan it.
- **Merge…** when another issue is about the same thing. Find that by its number or title, or under **This looks like**. The report stays with that work, for whoever does it or checks it.
- **Keep for later** to put it under Ideas.
- **Drop** when nobody should work on it. It stays in All work.
- **Make it a requirement…** to open a requirement with its text filled in. It leaves this list when you save.

You can add a reason, which the agent that reported it reads. If an agent has said what it would do, **Yes, do that** does it in one press. **Undo** takes an answer back, and later the button in the issue's panel does the same.

**Your answer counts only for what you have read.** If the report has changed since, Hub saves nothing and offers **Read it again**. What you typed stays.

**Hub tells you what else an answer does,** such as when a bug of yours was merged into the report, or when other work waits for it. Agents don't work on anything under a report nobody has accepted or something that was dropped, even when it's in Up next. The panel then says why.

**Several at once.** Unfold a project's row and tick them, or choose **Select all**, then **Do what's advised**, **Keep for later** or **Drop**. If one changes after you ticked it, its box is empty again and Hub leaves it alone. At the end Hub says which it couldn't answer, with **Undo all**. **Do what's advised** leaves those an agent would accept for you to read. You can't accept several at once, since agents start on what is accepted and somebody should have read it.

**What agents decide.** In [Checkpoints and Delegated](#how-much-you-check) a coordinator can merge, keep or drop what agents report and suggest. In Delegated it also accepts reports, but never an idea. In both it may plan a bug of yours or merge it into other work, but only you can keep that as an idea or drop it. **Decided by agents this week,** a folded line on Agents and on the project's page, shows what they decided and why. Look at it now and then: it's where you'd notice that a real problem was dropped. **Put back** takes a decision back, and from then on only you decide on that report. **Bring back** does the same for accepted work that an agent dropped.

## Requirements

A requirement says what a project must do and how you can tell that it does. The work is separate: one requirement can need several pieces of work, and Hub shows how far it has come. You don't have to use them.

**Write one.** Choose **Add requirement** on the project's page. Only the title is needed. You can also say what it has to do, and one to a box how you can tell it's met. Those are what you go through when you check it, so write things you can see or try. Then choose the kind:

- **User** is for what the product does for the person using it. You check the last piece of work yourself.
- **Technical** is for how it's built. An agent can finish it without your check.

After you save, **Link an issue** finds work that's already there or adds something new. **Edit** changes the requirement, **Keep for later** puts it off and **Drop** gives it up. You can bring it back after either. If you rewrite one you've already checked, it needs your check again, unless you tick that only the wording changed.

**Answer a suggestion.** An agent can suggest a requirement or a change to one. It waits in the Inbox and under New bugs and ideas on the project's page, and nothing changes until you answer. **Accept** takes it, **Edit** lets you change it first, and **Drop** or **Keep as it is** turns it down.

**Check one.** When all its work is ready, you get one check for the whole. It shows how you wanted to tell that it's met, with what agents say about each point. That's only their word, so try it yourself. **Approve** finishes the work and marks the requirement as met. If something isn't right, tick **Not met** beside it or choose **Send back…**, and say what's wrong. Hub files a bug and sends back the work you pick. If something changes while you read, a line says so, and **Show what changed** shows it. What you wrote is kept.

**You always have the last word on a user requirement.** No agent can close the last issue for it, also when a bug turns up after you've checked it. You then check only that fix. If the work was finished without your check, the requirement says **Built, waiting for your check** and waits quietly. Choose **I've checked it** when you're ready.

**Write release notes.** Choose **More → Release notes** on the project's page and pick the day of your last release. Hub lists the user requirements you've checked since then and that still hold, by epic. Tick **Also the technical requirements** to add those. Change the text as you like, then choose **Copy**. Hub doesn't save or publish it, so copy it before you close Hub.

- What you typed stays when you pick another day, until you choose **Replace my text with a new draft**.
- Hub doesn't know when you released, so it starts 30 days back. For the day of a Git tag, use `git log -1 --format=%cs v0.19.0`. The day you pick counts too, so take the day after if you checked things that day that were already released.

## The big picture

**Issues → Big picture** shows what your projects are heading for. Choose one at the top to see it alone, with the first line of its brief as its goal.

**Now, Next and Later** each have a card for every epic. It says how many of its issues are done, how many wait for you and who works on it. **+ 3 issues** opens them on the card. If you've written a [requirement](#requirements) for that epic, the card says how much of it is met. That changes only when you check it, also when every issue is done.

**To move an epic,** drag its card to another column, or use the menu on it. **Undo** puts it back.

**Nothing moves while you are in it.** What agents change shows once you leave the page, or after a minute in which you touch nothing. **Show new changes** at the top shows it at once.

**At the end** are folded lines, such as the issues that belong to no epic. Open one to see them.

With the keyboard, **j** and **k** go from card to card and **Enter** opens one.

## Ideas

Your ideas are in the big picture, below the epics, those of every project and those of none. **Add an idea** needs one line. An idea that an agent had is there once another agent has passed it on, and says that it waits for you. A line above says how many more ideas agents had that nobody has put to you yet. Tick it to see those too.

**An idea in a project** asks what should become of it. Open it and choose:

- **An epic,** under Now, Next or Later, for a bigger goal with its own issues. You can also drag the idea to a column.
- **An issue in an epic,** for one piece of work. Pick the epic or **No epic**, or drag the idea on a card.
- **Keep it as an idea** or **Drop it.**

It stays the same issue with the same number. **Undo** takes it back, and later the button in its panel does the same.

**An idea without a project** is a conversation you can come back to, under **Conversation** when you open it. Add alternatives and compare them side by side, and note what you found with its source. When you add it with **New issue**, you can give it a category and an opening question. Hub asks fixed follow-up questions. It never opens links or uses AI for this. It can go three ways, and only you decide that:

- **Make it a project…** first shows everything it would start with, such as its requirements, notes and issues. Change what you like, then choose **Create project**. What you change is kept until you do, or until you choose **Cancel**.
- **Put it there** makes it an idea in a project you have, with every message. Agents that work there can then read all of it.
- **Drop it** when nothing should come of it. **Undo** takes that back, and later you find it at the end of the big picture under **What became of…**, with **Put back**.

The first two can't be undone, and the conversation stays here to read. A project's Details has **Source idea** and **Project workflow**, which open the originals.

## Workflows

**More → Workflows** keeps written instructions for yourself or an agent. Describe each step, what it should give, and where a person has to approve. **New version** keeps the old ones, and **Use as template** starts another. Hub doesn't run them.

## Working on issues

**An issue opens beside whatever page you are on.** Choose it in a list, find it with Ctrl+K, or choose its number, such as PS-12, wherever somebody wrote it. The page stays as it is. An issue you open from there takes its place, and the arrow at the top goes back. Close it with the × or with Escape. What you typed stays there.

- **Status, priority, who has it and its epic** change right there. **Edit** has everything else.
- **What can go wrong** stands at the top, such as a hold, or what has to be done first. **Waiting for your answer** leads to its place in the Inbox.
- **The rest is folded:** questions and checks, files, pull requests, who is working on it, activity and details.

Open **All work** on a project's page. **Board** groups by stage, **Roadmap** by Now, Next and Later, and **Table** and **Hierarchy** show the same work. What isn't planned says **Kept for later**, **Merged** or **Dropped**.

- **New item** adds an epic, milestone, issue or subtask, and so does **New issue** at the top with **Task**. A subtask needs the work it is part of. What you rarely need, such as dates, is under **More**, which says what is set there.
- **Edit** sets whom it is given to, who works on it and who checks it, under **More**. These are only names and start no agent.
- **Status** moves it on or back. **Approve** and **Send back…** are under **Questions and checks** while a check is open. Other work in Review has the same two under **Activity**, where Send back needs a note.
- **Start working on this,** under **Who's working on this**, takes it for yourself for 30 minutes. **Report progress** or **Ready to check**, with a note under **Activity**, starts that time again. **Give to somebody else** names who goes on, and **Stop working on this** lets it go.
- **Numbers** such as PS-12 never change. You can set the **Letters in front of the number** under **Edit project**, and earlier ones keep working. **Copy branch name**, under **Details**, gives a name such as `ps-12-filter-sweep`.
- **Comments and text files** of up to 32 KB stay with the issue. Keep your own copy of a file.

**One thing after another.** Under **More**, **Waits for** says what has to be done first. Work that already started keeps going, but nobody can start on it again until then. The exception is a retest, which can start while the other issue is in Review, on exactly the version that was finished. If there is another version later, the retest asks for a fresh check: choose **Edit**, enter the new one as **Version to check** under **More**, and move it back to To do if it was finished. When you put your own work in Review, enter its version above the **Ready to check** button.

**To stop work from starting,** open **Who's working on this**, say why it has to wait and choose **Put on hold**. Agents see the reason, and can't start it or anything under it until you choose **Take off hold**. An agent that is already working on it can finish and deliver, but it can't be marked Done. A question from an agent can put work on hold too. If you take it off hold, the question stays open.

**To keep two issues from changing the same files,** choose **Edit**, open **More** and list paths or names under **Files it changes**, one per line, such as `src/core` or `branch:ps-12`. Tick **Changes no files** for work that changes nothing.

- From Doing until Done an issue keeps its files. Another one that changes the same says that it has to wait, and can't start.
- When the work is merged or given up, mark it Done, move it back to To do, or choose **Let others change them** beside its files. While somebody is working on it, that has to stop first.
- Tick **Require Writes** above the board to refuse work that doesn't say what it changes.
- Hub only compares what you typed. It can't stop a program from changing a file.

## Work sessions

A work session is time you set aside for a project, for one agent or several. Choose **Start a work session** on the project's page, write what it is for, and say how long it lasts or when it ends. The page then shows the time left, who works on what, whose report is late, and what waits for you.

- **Pause** tells agents to stop for now. The end stays where it is.
- **Extend** adds time, and shows the new end first.
- **Finish** ends it now. Hub can't stop an agent: it hears of it when it next asks Hub.

**Time worked, all together** adds up every worker's time, so it can be more than the time that has passed.

Afterwards **Show summary** lists what came of each issue, what was tested, what was left out, what waits for you and where to go on. Hub doesn't know whether work was merged, released or installed.

### If something stops during a work session

Before you leave work running for hours, keep Hub's window open and set the computer not to sleep. Give out only work that may stop halfway, because Hub can't start an agent again.

If Hub, an agent or the computer stopped, nothing that was stored is lost and the deadline hasn't moved.

1. Open Hub and the project's page. Agents that stay connected come back by themselves. Others need a new access key.
2. Read the work session. **Stopped reporting** lists work whose agent went silent, and **In review** what was finished.
3. For each silent agent, look whether its program still runs. If it does, tell it to read its issue and start on it again. If it doesn't, start it again, or have the coordinator give the work to another agent. Look at its files first.
4. If the time is up, start a new session and have the work given out again. Otherwise **Extend** makes up for what was lost.

An agent that comes back as a new session may have to wait up to 30 minutes before it can take its own work again. If Hub's own data is damaged, [restore a backup](#recovery-drill). Then ask each agent to read its work again, since what was written after the backup is gone.

## Discussions

Choose **Discussions** on a project's page to ask something, put a decision to be made or post an update, without making an issue for it. Agents on the project read them, and those that can write can answer. Nothing anyone writes there approves or changes work.

- **New discussion** asks for its type, who it is for and the text. The form says who can read it.
- **Reply** answers one message. Tick **This answers it** when it answers the question. **Mark as seen** says only that you read it.
- **Resolve with an answer** or **Record the decision** settles it, with the reason. **Reopen** and **Replace it** keep the earlier outcome.
- **Link an item** points to work, and **Create a follow-up** makes a new item.
- **Copy link** copies a link to one message. Paste it in the search field to find it.
- **For you** beside a discussion sets what counts as news. In the list, **For you** under **Show** leaves only that.
- **To call someone,** write `@` and an agent's name. Under a message Hub says whether it waits, was given to the agent, or was acknowledged. Given doesn't mean that the agent is running.

Questions put to you, messages with `@Owner` and answers to your own questions wait in the Inbox. A question stays there until you answer or settle it.

**Share** lets another project, or one agent there, read and answer this one discussion. You choose from which message on. Everyone sees the same messages, but only the issues of their own project. **Stop sharing** ends it at once. What they have read can't be taken back.

## Docs and notes

Choose **Docs** on a project's page.

- **From linked folders** shows the Markdown files in the folders you linked, such as README files and what is in `docs`. Choose one to read it beside the list. Hub reads them only when you open Docs or choose **Refresh**, and never changes them. It says when a folder is missing or offline, and lists what it left out. A document over 256 KiB opens only in your editor. In a cloud folder, reading can download files.
- **Notes in Hub** are your own decisions, requirements, research and designs. Editing keeps earlier versions. A note marked Requirement has **Make a requirement from this note**.

## Connecting an agent

1. Open **Settings → Agent access** and enter a name. Use one for each agent.
2. Choose what it may do. **Full access while Hub is open** covers every project, so give it only to an agent you trust. **Read issues and messages for 1 hour** and **Change issues and write messages for 1 hour** cover one project.
3. Choose **Give access…** and confirm in the window that opens. Hub copies a private access key. Give it to the agent as described in [Client setup](CLIENTS.md).

**For the Claude or Codex desktop apps** choose **Full access that stays connected, for desktop apps** instead. After you confirm, open **Set up** under the app, choose **Copy setup**, paste that into the app's config and restart the app. It then connects whenever Hub is open, until you choose **Take away**. See [the steps](CLIENTS.md#desktop-apps-remembered-access).

- An agent with full access can read and change all your projects, notes and settings. Some decisions stay with you: no agent can answer a question for you, approve a plan or change how much you check. Hub also asks you before it moves a folder, starts a program or sends a paid request. Its maker may see what it reads.
- **Agent access** shows what is running and the last 100 requests. **Take away** ends one, and **Take access away from all** ends every one, also those that stay connected. Closing Hub ends all but these. What an agent changed stays.
- After you update Hub, restart the agents that were connected, since they keep the tools they started with.
- **Agent issue standard** in a project's Details shows the rules agents get.

### What your agents are doing

**Agents** lists them, those that are stuck first. Each row says what an agent works on, its model and who coordinates it, and **Model unknown** or **no coordinator** when Hub doesn't know. Choose one to see its last reports, what comes next and what it finished today. What an agent wrote is in quotation marks. Order the list **By coordinator** to see each team together.

While you are on the page nothing moves. **Show new changes** appears when there is something new, and shows it. It also shows once you leave the page, do something yourself or touch nothing for a minute.

- **Waiting for you** means that it asked you something. **Answer now** opens the question in the Inbox.
- **Stopped reporting** means that Hub has heard nothing from it for a while. The time beside it goes back to the last sign of it. Look whether it still runs. **Take over** makes the work yours. If somebody has it by then, or it was sent to review or finished, Hub says so and changes nothing. If another issue is changing its files, Hub names that.
- **Paused** and **On hold** mean that you stopped it. After a pause an agent has half an hour to go on before it says **Stopped reporting**.
- **no access** means that it has work in a project it can't connect to. Connect it again, or give the work to another agent.
- **Overview** has the open work session, what comes next and what was finished today for all of them. **Closed without your check** lists what agents closed themselves.
- **Give out work…** lists what can start now. Pick an agent and choose **Give**. The row then says who has it. The agent finds it when it next asks for work. Hub never starts an agent.
- **Pause all agents** stops every agent from changing anything until you choose **Resume agents** or close Hub. They can still read. It is also in the search. You can't pause just one: stop it in its own program.

A program's session that Hub can't match to an agent has a row of its own. You answer it in its own window.

## Running work with agents

You can let agents work through your list one issue after another, with one checking what another did. It's optional, and Hub works the same without it. **More → Running work with agents** says how, step by step, with texts and commands to copy. It shows beside each step what Hub can see, such as whether a coordinator is connected. Hub never starts an agent itself.

- **A coordinator** is an agent with full access that you ask to keep the backlog in order. It can move issues in Up next, and set when one comes, its priority, its due date, what it belongs to and what it waits for. Each change has a reason. One line under **Up next** on the project's page, such as **Coordinator changed 4 items today**, opens the list. **Put back** undoes a change. Where that can't be done any more, the list says why, such as **Changed since**. Of several moves, put back the last one first. The list goes back seven days.
- **Names.** Give a worker, a reviewer and a coordinator a name each under **Settings → Agent access**. Under **Set up**, choose whether the name is for the whole app, one folder or one run.
- **Runs.** When a program that starts agents reports to Hub, **Runs** in the Overview of **Agents** shows each run: what it works on, since when, and how it ended. One that has said nothing for 15 minutes reads **stopped reporting**. It counts only while somebody still waits for it.
- **A limit on returns.** Agents can send the same work back and forth for a long time. On that page you can choose, for a project, that it comes to you after a number of returns. The check then says how often it was sent back, and why. It's off until you choose it.
- **Keep Hub open when I close its window.** Agents lose their connection when Hub closes. With this on, Hub stays in the menu bar, or in the notification area on Windows. Choose **Open** there to get the window back, and **Quit** to end Hub. It's off until you choose it.
- **The runner** is a program that comes with Hub. You start it in a terminal, and it starts one fresh session of Claude Code or Codex for each issue. See [the runner](docs/runner.md).
- **Heavy jobs,** such as full test runs, can [take turns](docs/turns.md), so that two never run at once.

The two settings and the list of runs belong to this computer. They aren't in backups.

## Claude Code and Codex sessions

**See their sessions.** Open **Settings → Claude Code and Codex sessions** and choose **Turn on**. Hub then reads Claude Code's and Codex's own files on this computer, in `~/.claude` and `~/.codex` unless you moved them. Nothing needs installing. Claude Code says when a session needs you. Codex doesn't, so Hub shows how long it has been quiet. Hub can't start, stop or answer a session.

- A session belongs to the issue whose number is in its branch name, which **Copy branch name** gives you, and otherwise to the project whose linked folder it runs in. Choose a session to link it yourself, remove the link, or **Create project…** from it.
- A session that needs you is in the Inbox. Others show under **In work** and on the issue. The page in Settings lists them all. **Rows → By holder** on the board shows what people, agents and sessions have.
- For other programs and other computers, run Agent Lookout too. Under **Settings → Where sessions come from** tick **Show sessions from Agent Lookout** and keep port 4777 or enter its port.

**Answer Claude Code's permission requests from Hub.** Under **Settings → Where sessions come from**, tick **Answer Claude Code's permission requests in the Inbox** and run the two commands it shows once in a terminal. While Hub is open, each request then also waits in the Inbox, where you can **Allow** or **Deny** it. The first answer counts, here or in Claude Code, and after nine minutes Hub lets it go. To stop, untick the box and run the commands under **Remove the plugin**. Install it again if you move Hub to another folder.

**Open an issue from a chat.** When an agent names an issue in a chat on this computer, it writes the number as a link. Click it: your browser shows a short page, and Hub comes to the front with the issue. You can close the page. It works while Hub is open. It opens beside what you're doing. If you're writing in the issue that is already open, the new one waits until you've saved or closed that, and while you're typing it waits for a pause. Turn it off under **Settings → Links from chats**.

**Keep a folder that others can read.** Under **Settings → Context folder**, choose a folder and tick **Keep a context folder**. Hub writes a README, `NOW.md` and a page for each project there as plain text. Use it for agents that can't connect. Untick a project to leave it out. If you edit a page, Hub stops updating it until you delete it. Turning the folder off leaves its files.

**Take back notes from agents.** An agent can leave a Markdown note in that folder, under `projects/<KEY>/handoffs/`. It waits in the Inbox. **Accept** adds it to the issue it names, or makes a new one. **Dismiss** adds it nowhere. Settings lists the notes Hub can't take, such as those over 64 KiB.

**Open an app for a project.** **Program shortcuts** keeps programs you trust, an .exe on Windows or an .app on a Mac. Hub asks before each start. After the app is updated, add it again.

## All your projects

**New project** needs only a title. **Edit project** has the rest: status, categories, tags, where the project stands, next action, a date to come back to it, and **Choose cover**. A cover is a PNG, JPEG or WebP of up to 8 MiB, 24 megapixels and 10,000 pixels a side. Hub keeps its own copy, and removing it doesn't take it out of earlier versions or backups. History shows earlier versions of a project.

**Portfolio,** under More, shows all of them.

- **Search and filter.** Press **/** and type words from any field, or pick a category, tag, priority and status. **Clear filters** starts over.
- **Table view** compares projects and says why one needs attention. Choose a column to sort by it. The buttons above narrow the list, for example to **Needs attention**, **Due for another look** or **Folder missing**.
- **Cards** come in **S**, **M** and **L**. Press Space to peek at a project and Enter to open it.
- **Board view** has a column for each status. Drag a card to change its status. Hub offers to move its folder if you set one for that status.
- **Several at once.** Press **X** on a card or Shift-click, choose a change and press **Change 3 projects**, or however many there are. Hub names any project it couldn't save.
- **Save view** keeps the view, search and filters under a name on this computer. It isn't in backups.

**Projects to come back to,** under More, lists projects by when you should look at them again: overdue, due today, quiet for 30 days, then later dates. **Ask me again in 7 days** moves the date on.

## Link folders and repositories

Open a project, choose **Details**, then **Add folder** or **Add repository** under **Folders and repositories**. You can link up to 64. Use **Add repository** for a folder with its own .git directory, and **Add folder** for worktrees and submodules. Network paths and symbolic links don't work.

If a drive is away, go on in Hub, and refresh once it's back. If you moved a folder, choose **Change link** and compare both paths. **Remove link** takes only the link away. Neither changes your files. Hub doesn't back up what is in the folders, so do that yourself.

## Move a project folder

First add the places you move projects to: **Settings → Project locations → Add location**. Name one, choose its folder, and tick the statuses it is for, if any.

- **After a status change** Hub offers to move the folder to a place for that status. **Keep here** leaves it.
- **At any time** open the project's **Details** and choose **Move** beside the folder. Pick a place and check the full path.
- **Before you confirm,** back up the files, close programs that use them and stop any sync. Keep the drives connected.

What Hub does and doesn't do:

- On the same drive it renames the folder. Between drives it copies the files, checks them, and only then removes the originals. Permissions and dates can differ. If those matter, move the folder with another tool and choose **Change link**.
- It doesn't merge folders, so the name has to be free in the new place. It doesn't fix paths inside other programs.
- It refuses a whole drive, system folders, a folder that holds your home folder or Hub's own data, folders with links or drives inside, and more than 500,000 files and folders or 256 levels.

**If a move was interrupted,** open Settings → Project locations and check both paths against your backup. There may be half a copy. Keep both until you know which is complete, and use **Change link** if Hub points at the wrong one. **I checked both paths** only closes the notice. Restoring a backup of Hub doesn't move a folder back.

## Find projects on this computer

Choose **Find projects on this computer** in the search or in Settings and pick a folder. Hub looks for signs of projects, such as Git, code, electronics, CAD, readmes and photos, and shows what it finds as a tree. **Only what you tick is imported,** and your files are never changed.

1. Tick the projects you want. Ticking a folder ticks the projects in it. **Select matches** ticks what your search shows.
2. Correct what Hub got wrong with a right-click or the **•••** button on a row, or for several under **Change selected**.
3. Set a status, category or tags for what is ticked, and choose **Apply to selection**. Blank fields stay as they are.
4. Choose **Review import**, look through the projects and import them.

| Correction | What it does |
|---|---|
| **Each folder in it is a project** | Each folder directly inside becomes a project. The quickest start for a folder full of projects |
| **What's in it belongs to the project** | One project, with everything inside it |
| **This is a project**, **This is only a folder** | Turns this one folder into a project, or into a plain folder |
| **Leave this out** | Leaves out the folder and all in it. **Show what's left out** and **Put it back** bring it back |
| **Undo** | Takes back the last correction |

- You can review up to 500 new projects at once. Then scan again for more. A result is good for thirty minutes. If a scan stops at a limit, choose a smaller folder.
- **Show what's in Hub already** also shows projects you already have.
- To import one with a cover, choose its title, tick **Include this project** and pick a picture.

**Watched folders,** under Settings, are scanned by themselves while Hub is open. Set how often (1 to 1,440 minutes), names to leave out, pause one or remove it. **Look at them** on Projects opens what was found, and **Look through it now** looks at once. A correction there can be kept with **••• → Remember this**, and **Forget what Hub remembers here** takes those back.

## Git and GitHub

Open a project's **Details** and expand **Git and GitHub**.

- **Check for changes** compares a linked repository with its last commit, offline. For some repositories Hub can't tell whether anything changed.
- **Compare with GitHub** asks GitHub once whether your branch has the same last commit. For a private repository copy a token that can only read and choose **Compare with the token I copied**.
- **Link this repository** keeps the public facts of a repository, given as owner/name. **Read it again** reads them again. **Remove this link** removes the link.

Hub asks before each request, and never fetches, pushes or changes a repository.

### See pull requests and their checks

Hub can show an agent's pull request beside the work, with whether its checks passed. It only reads.

1. Link the repository, as above.
2. Under **Pull requests**, choose **Show pull requests from GitHub** and allow it. Hub asks once for each project.

Hub then looks when you open a check or an issue, or press **Refresh**. **Turn off** stops it and deletes what was read.

**For a private repository** choose **Use a private repository…** in the same place and follow the steps. You make a key on GitHub that can only read, copy it and choose **Save key from clipboard**. This works for your own repositories or those of an organization you are in, but not one you were only invited to. It needs Windows or a Mac with its Keychain. The key lasts 90 days, and the check tells you when it needs renewing. Removing it from Hub doesn't delete it on GitHub, so do that too. If Hub says that it couldn't delete something yet, it is off already. If you close Hub before it is done, do it again next time.

## Settings and All work

**Settings** has the names, colors and order of your statuses, priorities, categories, tags, kinds of work, stages and roadmap lanes. **Save settings** changes them everywhere, also in history.

- Tick **Counts as completed** on any status. Such projects leave Projects to come back to until you choose **Show completed**. Completing a project closes none of its work.
- To remove a status or priority, choose what takes its place.
- For a status of your own, choose what it **Works like**. Inspection could work like Review, for example.
- When you type a category or tag, use the arrows and Enter to pick one or make a new one. The × removes it.

**Issues → List** shows the work of every project, or of those you chose at the top. Filter it, or use **Awaiting review**. A piece of work has its project's priority unless you give it its own. **Reload work** gets changes from elsewhere.

## Optional AI for housekeeping

Hub can ask OpenAI or Claude for categories, shared tags or a cover pattern. This costs money and is off until you turn it on. It never plans or builds anything.

1. Open **Settings → AI providers**, tick **Use AI**, choose a provider, and enter its model and prices. Set how many requests and how many US cents a day you allow. Zero allows none.
2. Choose what it may be used for: categories, tags, covers. Then **Save settings**.
3. Turn off clipboard history and sync, copy your key and choose **Save the key I copied**. Hub keeps it encrypted. **Replace the key with the one I copied** and **Remove key** change it here, but you have to revoke it with the provider yourself. A Mac may ask once whether Hub can use its Keychain. **Test connection** sends none of your data.

Where you find projects, tick up to 25 matches and expand **Sort what you selected with AI**. Hub sends folder names and what kind of project it found, and shows you the cost first. **Design a cover** sends only the project's title. Look at the result before you keep it.

Settings shows today's requests and an estimate of what they cost. The provider's bill is what counts, so set a limit there too. It is separate from any chat or coding subscription.

## Extra tools

### Named launches

A named launch checks that certain files are there. In a project's Details, under **Named launches**, choose **Add launch**, a linked folder and the files, one per line. **Review and run** shows what it will do, and history has the result. Exit 0 means that all were found. You can have 64 for a project.

To share them, choose **Import manifest** and paste JSON of up to 32 KiB. The demo can't run them.

```json
{"schemaVersion":1,"launches":[{"name":"Check docs","adapter":"builtin.check-files","cwd":".","argv":["README.md","LICENSE"]}]}
```

### Draft where a project stands, or what's next

In a project's Details, expand **Draft where the project stands or what's next**. Tick up to four pieces of text it may use, read exactly what would be sent, and choose **Write a draft**. Nothing is really sent: both choices work offline, and the prices are made up, with a limit of 100 cents a day. Saving replaces only that one field.

### Supervised operations

**More → Tools & runs** on a project's page has small tools that run under your eyes. Nothing from outside is ever run.

- **Tools.** Propose a word or character counter, or paste a manifest. Hub puts it in quarantine, tests it, and uses it only after you approve that version.
- **Runs.** Choose **Use in run**, enter up to 500 characters and approve each step. **Parallel review** has several steps that follow from each other, and **Run to next gate** goes on until it needs you. You can cancel, resume and retry a failed step.
- **Evaluation** compares two versions of a tool and shows where the new one fails. See [ADR 0014](docs/adr/0014-automation.md).
- **Team** has a planner draft one issue and a reviewer check it, for up to 30 minutes and as many steps as you allow. It follows fixed rules and costs nothing. You confirm before the issue is made, and can **Revoke** either at any time. See [ADR 0015](docs/adr/0015-team.md).

## Catalog and recovery

Hub keeps everything in one file, catalog.sqlite, in `%APPDATA%\Project Hub` on Windows and `~/Library/Application Support/Project Hub` on a Mac.

- **Backups.** Hub makes one a day while it runs, and one before each update that changes the catalog. **Settings → Backup → Back up** makes one now. They are in catalog.sqlite.backups beside the catalog. They aren't encrypted, and Hub never deletes one, so watch your disk space.
- **Copy a whole backup folder to another disk** now and then, with its `artifacts` folder. Your project files aren't in it.

### Recovery drill

Close Hub. You need a built checkout and Node 24. This is for PowerShell, and the new folders must not exist yet.

```powershell
$profileDir = Join-Path $env:APPDATA 'Project Hub'
$snapshotDir = node dist/recovery.cjs backup "$profileDir"
node dist/recovery.cjs restore "$snapshotDir" "$HOME/HubRecovered"
node dist/service.cjs "$HOME/HubRecovered/catalog.sqlite"
node dist/recovery.cjs export "$HOME/HubRecovered" "$HOME/HubExport"
```

To restore an older backup, leave out the second line and use the backup's folder, one with a manifest.json in it, as `$snapshotDir`. Stop at any error. The export is for reading: projects.md has a summary, projects.json all history and planning.json your ideas. It is private, and has no pictures.

**To use the restored catalog:**

1. Keep every copy of Hub closed. Rename the old folder and put the restored one in its place.
2. Copy the `agents` folder from the old one if remembered agents should still connect.
3. Copy `_hub`, in the `Project Hub` folder in your home folder, somewhere safe first. Hub deletes pictures over 30 days old that an older backup doesn't know.
4. Start Hub and look at your projects. Keep the old folder until all is well. To go back, close Hub and swap the folders again.

**To go back to an older version of Hub,** restore the backup from before the update, and don't open it with the newer version first. An older Hub can't open a newer catalog.

## Desktop builds and releases

### Install a build

Builds are for testing. They aren't signed for distribution, so Windows and macOS warn you.

- **Check the download.** On Windows, run `Get-FileHash .\Project-Hub-Setup-0.19.0.exe` and compare it with SHA256SUMS.txt. On a Mac, run `shasum -a 256 -c SHA256SUMS.txt --ignore-missing` in the download folder. This only finds a damaged file.
- **On a Mac,** open the app once, then choose **Open Anyway** in System Settings, Privacy & Security. After an update macOS may ask once about its Keychain entry. Allow it, or enter your keys again.
- **On Windows without setup,** close Hub, extract all of **Project-Hub-<version>-win-x64-no-setup.zip** into a new folder and start **Project Hub.exe** there. It uses the same catalog and settings.
- **If setup hangs,** look for a hidden window, then cancel it. Let folder moves finish. If the disk is quiet and it still doesn't answer, restart Windows. Don't run two installers, and don't delete the old installation or your data.
- **Before an update,** copy the whole `Project Hub` data folder while Hub is closed if you want to be able to go back.

### Make a build

**Verify** runs on every pull request, on pushes to main and by hand, on Linux, Windows and macOS, but not when only `docs/` or the top-level `.md` files changed. It runs `pnpm check`, checks the standalone catalog and starts the app in smoke mode. It makes no installers.

**Release** makes the installers ([ADR 0042](docs/adr/0042-on-demand-release-builds.md)). Start it from a commit whose Verify run is green.

- **A test build.** In Actions, open **Release**, choose **Run workflow** and a branch. Download project-hub-windows-x64 or project-hub-macos within 14 days. Nothing is published.
- **A release.** Change `version` in package.json, merge, tag that commit and push the tag: `git tag v0.20.0 && git push origin v0.20.0`. The tag must match the version. GitHub then gets a prerelease with the installers, ZIPs, DMGs and SHA256SUMS.txt.

Windows gets an x64 installer and a ZIP, and both are started in the run. macOS gets a DMG and a ZIP for Apple silicon and Intel. The Intel app is built but not started. Before you share a build widely, do the checks B01 and B39 in [BACKLOG](BACKLOG.md), on a test account. A full release also needs signing, a review of licenses, and a record of the upgrade and the way back. Signing isn't done yet.

## Setup

For working on Hub itself. You need Git, Node.js 24 (CI uses 24.22.3) and pnpm 11.25.0, which `npm install --global pnpm@11.25.0` installs. Run this from the checkout.

```sh
pnpm install --frozen-lockfile
pnpm exec install-electron
pnpm dev
```

Open http://127.0.0.1:3000. The demo has six made-up projects, and keeps changes in the browser under hub.demo.v2. Never enter private data there. Stop it before you run tests. It needs no key, account or database.

In a cloud shell with a read-only home, set these first. Behind a proxy, Electron needs the last one. Keep checking certificates.

```sh
export XDG_CACHE_HOME=/workspace/project-hub-tools/.cache
export XDG_DATA_HOME=/workspace/project-hub-tools/.data
export npm_config_cache=/tmp/project-hub-npm
export ELECTRON_GET_USE_PROXY=1
```

To change a dependency use pnpm, review versions and install scripts, and commit the manifest with the lockfile. Only esbuild may run an install script.

### Commands

| Command | What it does |
|---|---|
| pnpm dev | The demo in a browser, with hot reload |
| pnpm build | Builds everything into dist |
| pnpm desktop | Builds and starts the desktop app, with the same catalog as the installed one unless you name a profile |
| pnpm service | After a build, prints an empty snapshot. `node dist/service.cjs path/to/new.sqlite` uses a file |
| pnpm test | Vitest, with temporary files and made-up data |
| pnpm e2e | Playwright, which starts Vite itself |
| pnpm check | Biome, TypeScript, Vitest, the build and Playwright |
| pnpm benchmark | Measures search with 10,000 made-up projects ([ADR 0005](docs/adr/0005-portfolio.md)) |
| pnpm exec biome check --write . | Formats and fixes |

**Try a branch without touching your catalog.** Run `pnpm desktop --profile=preview`, or set `PROJECT_HUB_PROFILE=preview`. Hub then keeps everything in a folder of its own, says so in the title, and can run beside the installed app. Connect agents to it separately, and leave Claude Code approvals and Named launches off. Don't install a branch build, since it replaces the installed app. Delete the preview folder to start over ([ADR 0045](docs/adr/0045-named-profiles.md)).

**Chromium.** If /usr/bin/chromium is missing, run `pnpm exec playwright install chromium`, with `--with-deps` on a bare Linux runner.

**The smoke test.** After a build, run `pnpm exec electron . --smoke`, on Linux without a screen with `--ozone-platform=headless` as well. Exit 0 means that creating, editing and history worked. Some sandboxes keep Chromium from starting. Use a computer that allows its sandbox, and never turn that off.

**More to read:** [vision](VISION.md), [requirements](REQUIREMENTS.md), [roadmap](ROADMAP.md), [backlog](BACKLOG.md), [contributor guidance](AGENTS.md), [architecture](ARCHITECTURE.md), [data model](DATA_MODEL.md), [local API](API_SPEC.md), [screens](UX_SPEC.md), [security](SECURITY.md), [tools](TOOL_SPEC.md), [pipelines](PIPELINE_SPEC.md) and [decision records](docs/adr).
