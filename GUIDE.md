# Project Hub guide

Project Hub keeps your projects in one place on your own computer, on Windows or a Mac. You plan work, record decisions, let agents do some of it, and check what they did. It works offline.

| I want to… | Read |
|---|---|
| Find my way around, or find something | [Finding your way](#finding-your-way) |
| Answer a question, check finished work, approve something | [When something needs you](#when-something-needs-you) |
| Decide how much agents may finish without me | [How much you check](#how-much-you-check) |
| See how your projects stand, add one, or take one out of Hub | [Projects](#projects) |
| Find an issue, or set what agents take next | [Finding an issue](#finding-an-issue) |
| See what my projects are heading for | [Epics](#epics) |
| Report a bug, add an idea, sort what agents report | [Bugs and ideas](#bugs-and-ideas), [New bugs and ideas](#new-bugs-and-ideas), [Ideas](#ideas) |
| Write down what a project must do, or write release notes | [Requirements](#requirements) |
| Change an issue, put it on hold, or say which files it changes | [Working on issues](#working-on-issues) |
| Set time aside, or leave agents working for hours | [Work sessions](#work-sessions) |
| Talk with agents, read or write notes | [Messages](#messages), [Docs and notes](#docs-and-notes) |
| Connect an agent, or see what agents are doing | [Connecting an agent](#connecting-an-agent), [What your agents are doing](#what-your-agents-are-doing), [Agent sessions](#agent-sessions) |
| Tell every agent what it may do and how you want it to work | [How agents work](#how-agents-work) |
| Let agents take one issue after another | [Running work with agents](#running-work-with-agents) |
| Link, move or find folders, or use GitHub | [Link folders](#link-folders-and-repositories), [Move a folder](#move-a-project-folder), [Find projects](#find-projects-on-this-computer), [GitHub](#git-and-github) |
| Change statuses, priorities and stages | [Settings](#settings) |
| Use AI | [Optional AI](#optional-ai-for-housekeeping) |
| Back up, restore, or fix something that went wrong | [Catalog and recovery](#catalog-and-recovery) |
| Install a build, or work on Hub itself | [Desktop builds](#desktop-builds-and-releases), [Setup](#setup) |

## Finding your way

Hub opens on the **Inbox**, which lists what needs you.

- **The menu** has Inbox, with a count of what needs you, Agents, Issues, Projects, Messages, with a count of what's new for you there, and Settings. **Agents** shows what they are doing, who is stuck and what comes next. **Issues** has the epics of every project, and all issues as a list, a board and a backlog. **Projects** has a card for each.
- **The bar above every page** has the projects to show, the search and **New issue**. On the pages of one project it says **Only Pocket Synth** instead, and what you chose is back when you leave them.
- **Back** or Escape takes you to where you were.
- **Drag the line** between a list and what's open beside it to give either one more room. The left edge of an issue's panel moves too. A double-click on the line gives you the usual width back.
- **Click outside a popup** to close it. If something you typed or ticked there isn't saved, Hub asks first. The forms for a new issue and for a work session don't ask, since they keep your text for next time.
- **Amber** always means that something waits on you. Blocked work is red-brown and says Blocked.
- **Every page keeps up by itself** while agents work, also while you write. If an agent changes the issue you're writing about, a line at the end of its page says who changed what. What you save goes on top of that, and Hub asks you only if the same field was changed. If you and an agent both change what an issue waits for, or the files it changes, Hub puts what you added or took out on the newest list. If Hub can't read your projects for ten seconds, a box says how old what you see is, with **Try again**. If it's one project, the box names it.
- **You never answer something you haven't seen.** If an agent sends a newer version while you're reading, the buttons wait until you press **Show it**. If it writes more while you type a reply, Hub shows you that first, and you press **Reply** again.

**Search from anywhere** with **Ctrl+K** or **Cmd+K**. Type a project's name, an issue's number such as `PS-12`, words from a requirement, a doc or a note, or a command such as Settings.

- `PS-` lists that project's issues, newest first. `12` or `#12` finds that number in every project. Old numbers keep working after you change the letters in front of them.
- From three letters it also finds docs in linked folders, but only of projects whose **Docs** you opened since Hub started, and of the open one.
- It never deletes, moves or launches anything, and never gives anyone access.

**Keys.** In the Inbox and on **Agents**, **j** and **k** move, and **Enter** goes to what is open to read it. In the Inbox, **a** goes to the answer, **d** opens the form to send back or deny, or goes to the button that says no, **x** ticks a report, and **e** asks you about a project again in seven days. No single key answers anything for you.

## When something needs you

The **Inbox** lists everything that waits for you. What stops an agent comes first, then the oldest. Choose a row to open it beside the list. The line above the title says what you're looking at and who it is from, such as "A plan from Builder to approve. Nothing is built yet." A sentence by the buttons says what happens after your answer. Once you answer, the next one opens. Two filters above the list choose the kind and the order. **More about this** has what you don't need for the answer.

| It says | What it is | What you can do |
|---|---|---|
| **Decide** | A question from an agent, a suggested requirement, or a project you wanted to come back to | For a question, **Answer** with an option or your own words, **Ask something first**, or **Dismiss**. For a requirement, **Approve the requirement**, **Edit…** or **Drop**, see [Requirements](#requirements). For a project, **Ask me again in 7 days** or open it |
| **Check** | Finished work to check, or a plan before an agent starts | **Approve and close**, **Approve, close and add follow-ups…** or **Send back to fix…**. For a plan, **Approve and start work** or **Send back for changes…** |
| **Allow** | Something an agent may only do with your yes, such as moving a folder | **Allow…**, then confirm, or **Deny…** with a comment |
| **New** | A report, an idea, or a note someone left | See [New bugs and ideas](#new-bugs-and-ideas) |
| **Message** | A question or an answer to you in [Messages](#messages), a question to you on an issue, or how an agent closed a topic of yours | **Answer** or **Reply**, or **Mark as seen** |
| **Session** | A session that waits for you | Answer it where it runs |
| **Handoff** | Work an agent handed to a person | Open it |
| **Wake-up** | Work an agent stopped because it has to wait, and you have to wake an agent for it | **Mark as ready** once it can go on, then start an agent on it, see [Work that has to wait](#work-that-has-to-wait) |

**A question** shows the options, which one the agent suggests, and what happens if you don't answer. If none of them fits, choose **Something else** and write your own answer. If the agent can't go on without you, the issue reads **Waiting for your answer**. Your answer is saved as a decision in the project's Docs, and the agent sees it.

**A check** tells you what changed, how to test it, what you should see and where to get it. If that is a web page, a PDF or a picture on this computer, **Open** opens it. For any file you can also copy its path or see it in its folder.

- **Approve and close** makes the work done. On the board it stands under **Done** for a week, and the list has it with the status **Done**. Hub never merges a pull request: when it knows of an open one, the sentence by the button says that it stays open until someone merges it. **Approve, close and add follow-ups…** also adds new issues, one per line.
- **Send back to fix…** asks what went wrong, sends the work back and files a bug under it. The next check lists those bugs.
- If an agent asked you something about the work, also in a message on the issue, an amber box shows the question, and you can approve once you've answered it. The same goes when you set the work to Done yourself. Under a question that Hub found in the agent's text you can also tick that it needs no answer. One in the messages you answer, or you choose **Close topic…** there. The agent gets your answer either way. If Hub can't check for questions just then, it changes nothing and has **Try again**. If the messages of a project are damaged, there is also a button to go on without the check, such as **Approve anyway**. Your Inbox then names the project, since questions from there may be missing.
- If other reports were merged into the work, the check shows them, so you can try those too.
- If other issues can't start until you answer, the line below the buttons names the one, or opens a list of them. Each is a link.
- If the work is for a requirement, you may get one check for all of it. See [Requirements](#requirements).

**An approval** waits for ten minutes. If you cancel the last prompt, it keeps waiting. If nobody decides, the agent hears that it expired.

**Pictures.** An agent can show you a change, with **Before** beside **After**. Choose one to see it large, and flip between the two with the arrow keys. **Full width** makes it larger. Hub deletes pictures seven days after you answer. To have one for longer, open it and choose **Keep**. It is then in the project and in every backup for good. After your answer they are still in the issue's **Details**, under **Pictures**.

**What doesn't wait for you.** An agent can ask another agent to check its work. That reads **In review by** that agent and isn't counted. It is folded at the end of the Inbox, under **Worth a look**, and you can answer there yourself. If Hub hasn't heard from that agent for four hours, or its access has ended, the work goes to another agent that may finish it. If there is none, it comes to you, is counted, and says why: the agent isn't connected, which means that it has no access, or it hasn't been heard from since a certain time. The four hours also go on while Hub is closed.

**To check something yourself,** tick **I check this myself** when you add it, or later in its **Details**, under **Who's working on this**. Then no agent can close it.

### Undo

**You can undo every decision** for as long as no agent has acted on it: an approval, a plan, an answer, a requirement, a report, an idea, Done, Won't do or a closed epic. **Undo** is in the bar at the bottom, on every page, until your next decision or until you close the line. It is also on the issue itself, for your earlier decisions too and even after you've closed Hub: "You approved this at 11:20 AM." with **Undo** beside it.

- **Everything goes back,** also what the answer made, such as a bug or follow-ups. The request waits in the Inbox again, with what you had typed.
- **Agents that could have read your answer are told** that you took it back, and what holds now.
- **Once an agent has acted on it,** Hub says so, as in "Builder has already started on this." Beside it is what you can still do: **Take the work back**, **Send back to fix…** or **Open the issue again**. Something you've changed yourself since ends it too.
- **Allow and Deny can't be undone,** because the agent goes on at once. Hub says so before you press one. A message you've sent can't be taken back either.

An answer to a question, a check or a plan is saved five seconds after you give it. If you undo it before that, no agent ever sees it. Closing Hub saves it first. If an answer can't be saved, Hub says why and keeps it for **Try again**.

## How much you check

A button at the top of a project's Details says how much you check there, such as **You check finished work**. Choose it to set one of three levels for the project, or for an epic in it. **Settings → How much you check** does it for all projects without a setting of their own. While a [work session](#work-sessions) has its own choice, the button says that too.

- **You check everything** (Hands-on). Agents send you a plan before they start and wait for your go-ahead. Finished work comes to you, and only you can finish it. A coordinator can suggest what to do with a report or an idea and pass it on to you, and you decide.
- **You check finished work** (Checkpoints). If you've chosen a coordinator, finished work goes to it first, and Hub asks it to have another agent check the work. It closes what is small and internal, and passes on what you should see, so that reaches you a little later. What counts as small is its own judgement. Hub only makes sure that work with a reported problem comes to you, and what you marked **I check this myself**, and the last issue of a requirement. If you haven't chosen one, finished work comes straight to you, unless the issue names an agent to check it. That agent then looks first in the same way. A problem an agent reported stays with you until you answer it, even if the work is sent back and comes again without it. If nobody is chosen or named, an agent that didn't do the work can still close something small before you get to it. Whoever closes something has to say what it checked, and you find all of that under **Closed without your check**. A coordinator you've chosen can also [publish](#publish-a-project-for-friends) what you've set up. It also sorts the bugs you report, and what agents report and suggest: it can merge those, keep them for later or say no, and you decide what gets built. This is how every project starts.
- **Your coordinator checks finished work** (Delegated). A coordinator checks finished work and closes it or sends it back, and decides on what is reported. You see it afterwards, and Hub picks about one in five of the pieces it closes for you to look at. If you leave one of those, it stays closed. If you've chosen it by name, it can also [publish](#publish-a-project-for-friends) what you've set up. Ideas worth building, new requirements and your own ideas still come to you.

**A coordinator** is any agent with full access that didn't do the work itself. You don't have to choose one, and it finds the work by itself. But Hub can't start an agent, so ask it to look, unless it waits for news from Hub by itself. In Delegated the work reads **Waiting for a coordinator** until one comes, and isn't counted. With one you've chosen it reads **Waiting for** and its name, in Checkpoints too. You can answer it yourself under **Worth a look** in the Inbox, with **Approve and close** or **Send back to fix…**.

- **If no agent with full access is connected,** finished work comes to you. An app that stays connected counts as connected while Hub is open, even if it isn't running.
- **A line on its row** says when work has waited for more than a day, when no agent can check it any more, when it is yours to check by now, or when it is on hold.
- **What a coordinator closed** is in the Overview of **Agents** under **Closed without your check**, with what Hub picked for you first. When it says that a helper did the work, Hub shows that as its word.

**To let only one agent finish work,** choose its name under **Coordinator** in the same window, for this project or in Settings for all of them. The names are those with full access under **Settings → Agent access**, so give your coordinator one of its own.

- Only that agent or you can then finish what others did. The others can still send work back. The work reads **Waiting for Planner**, if that's its name. When you send some back yourself, Hub says who checks it the next time.
- What it did itself comes to you, and so does work with a problem somebody reported. If it says that a helper did the work, Hub takes its word and shows you that.
- If Hub hasn't heard from it for four hours, finished work comes to you, is counted in the Inbox, and says why. When it's back it goes on with what you haven't answered.
- An epic with everything done waits until the work that comes before it is done as well. Until then it's under **Worth a look**, with what it waits for.
- Agents still finish their own steps, and a bug you filed by sending work back is finished once an agent says it's fixed.

For one piece of work alone, choose it when you start a [work session](#work-sessions). In the window, the **?** beside each choice says more about it.

**Always yours, at every level:** agents' questions, work they report a problem with, the last issue of a user requirement, changes to your requirements, actions that need your approval, and what you marked **I check this myself**.

## Projects

**Projects** has a card for each project. It says what the project is for and what it is heading for now, with how much of that is done and what comes after. Below that are three counts: what waits for you, how many agents are at work, and how many issues are open.

- **Press the name or Now** to see the [epics](#epics) of that project alone. The projects you've chosen at the top stay as they are. **Press a count** to see only that project in the Inbox, on Agents or in Issues. **Back** brings back the projects and the filters you had.
- **You see your active projects first,** and among them those where something waits for you. Choose another status or another order at the top. A line below that says what isn't shown, and whether something there waits for you.
- **Search** looks in everything you wrote about a project. Press **/** to start. **Filter** has your categories, tags and priorities.
- **When Hub can't find a folder,** a line at the top says how many projects that is, and shows only those if you like.
- **New project** needs only a name. **Start from a folder on this computer** opens a window where you choose the project's folder. Hub fills in the name and often a category, and links the folder when you press **Create project**. It only reads the folder. If you have a project with that folder already, Hub tells you which. For a whole folder full of projects, use [Find projects on this computer](#find-projects-on-this-computer).
- **Several at once.** Choose **Change several projects** under **"…"**, tick them, choose a change and press **Change 3 projects**, or however many there are. Hub names any project it couldn't save.
- **Ideas without a project** stand below the cards.

**Details…** on a card has what is known about a project and isn't work. It is also beside the project's name on its own page and on an issue, and search finds it. At the top is its **status**, which you can change right there. Then come what it's for, the next action and when you want to come back to it. **Edit project** changes all of that and its cover. It saves only what you changed, and asks you if somebody has changed the same thing meanwhile. A cover is a PNG, JPEG or WebP of up to 8 MiB, 24 megapixels and 10,000 pixels a side. Hub keeps its own copy, and removing it doesn't take it out of earlier versions or backups. Links lead to Docs, to Release notes once you've written or accepted a requirement, to History, which shows earlier versions, and to the [epics](#epics), [Issues](#finding-an-issue) and Messages of this project. The rest is folded: [requirements](#requirements), [work sessions](#work-sessions), folders and repositories, program shortcuts, and [the rules for agents](#what-agents-are-told), which you can copy.

- **Agents' own issues are hidden.** Agents split work into small steps, and Hub shows you only a count, such as "Agents' own issues: 2 of 5 done, 1 blocked". Tick **Show agents' own issues** to see them. It counts for the whole app, and is off again when Hub starts.
- **You can use Markdown** in descriptions, notes, documents and what you write about a project. Links show their address and never open, and images show as `[image]`.

**To remove a project,** open its **Details**, choose **Remove from Hub…** at the very end, and confirm. You won't see the project any more, and neither will agents. An agent that had access to this project alone loses it.

- **Your files stay where they are,** and Hub erases nothing. The project stays in Hub's own file and in your backups, so removing one isn't a way to get rid of something private.
- **To put it back,** press **Undo** in the bar right after, or later open **Projects**, press **"…"** and choose **Removed projects**. Everything is as you left it, but agents need new access to it. If another project has its folder by now, Hub says which.
- **If an answer you gave there can't be saved,** Hub says so and doesn't remove the project, so that nothing is lost.
- **You can't remove a label in Settings** while a project you've removed still uses it. Hub tells you which one that is.
- **If you choose its folder for a new project,** Hub asks whether you'd rather have the old one back. A [watched folder](#find-projects-on-this-computer) leaves it out, as if you had chosen **Leave this out** there.

**To be reminded of a project,** choose **Edit project** in its **Details** and set **Come back to it on**. From that day on it's in your [Inbox](#when-something-needs-you), where **Ask me again in 7 days** moves the date on.

## Bugs and ideas

Choose **New issue** at the top, then **Bug** or **Idea**, or type it in the search. The first line becomes the title, and the other fields are optional.

- **A bug** needs somebody to find its place. An agent does that while one with full access is connected, and otherwise you. In Hands-on it's always you. Tick **This is a priority** to skip that: then it stands first in the [backlog](#finding-an-issue) at once.
- **An idea** is kept under [Ideas](#ideas), the first column of the board and of the [epics](#epics). No agent works on it until you plan it. If it belongs to no project, choose **No project yet**.
- **Pictures.** Add up to four to a bug: paste them, drop them on the form or use **Choose a picture**. Hub takes PNG, JPEG and WebP and saves each anew, so the place and camera in a photo don't come along. What the picture shows does. It makes one smaller when it is too large. Agents on the project can open them. Hub deletes them seven days after the bug is closed, unless you open one and choose **Keep**.

You can close the form at any time. What you typed is there when you open it again, until you save it, choose **Cancel** or close Hub. If Hub couldn't confirm a save, press the button again: the same bug is never saved twice. Afterwards a line says where it went, with **Undo**. Once somebody has gone on with it, it stays, and the line says why.

**To make an idea of planned work** nobody has started, drag it to **Ideas** on the board, or open it and choose **Make it an idea**.

## New bugs and ideas

What agents report or suggest waits here, and nobody works on it until it's planned. A coordinator, which is another agent or another session with full access, sorts it first, so that only what is worth your time reaches you, with the reason why. If Hub has heard from no other one for four hours, a report comes straight to you, and an idea waits. A line at the end of the Inbox says how many aren't sorted yet, and whether any has waited for more than a day. Open it to answer any of them yourself.

What waits for you is in the Inbox, as **New**. A project with more than three has one row, which unfolds, and each of them counts. Read one, then choose:

- **Add to backlog** when it should be done. Choose its **Priority** first, and an **Epic** if it belongs to one. With an epic under **Later** the button is **Add to epic**, since the backlog doesn't have those. The line above the buttons says where it'll stand and when agents can start.
- **Keep for later** to put it under [Ideas](#ideas).
- **Won't do** when nobody should work on it. You can still find it in Issues by its number.

The **…** beside them has the rest:

- **Make it an epic…** for a bigger goal, under Now, Next or Later. Nobody works on it until it has issues. Only an idea can become one.
- **Merge into another issue…** when another issue is about the same thing. Find that by its number or title, or under **This looks like**. The report stays with that work, for whoever does it or checks it.
- **Make it a requirement…** to open a requirement with its text filled in. It leaves this list when you save.
- **Ask something first…** to ask the agent that had it, right there in its conversation. It stays as it is until you decide.

You can add a reason, which the agent that reported it reads. [**Undo**](#undo) takes an answer back. Later you can still use **Put back** on the issue.

**When an agent suggests an answer,** that one comes first and says "Scout suggests this", with the reason above. If you don't want it, choose any of the others, and say why if you like. The agent can see both. The answers are the same wherever you open it.

**Your answer counts only for what you have read.** If the report has changed since, Hub saves nothing and offers **Read it again**. What you typed stays.

**Hub tells you what else an answer does,** such as when a bug of yours was merged into the report, or when other work waits for it. Agents don't work on anything under a report nobody has planned or something that won't be done, even when it's in the backlog. The issue then says why.

**Several at once.** Unfold a project's row and tick them, or choose **Select all**, then **Do what's suggested**, **Keep for later** or **Won't do**. If one changes after you ticked it, its box is empty again and Hub leaves it alone. At the end Hub says which it couldn't answer, with **Undo all**. **Do what's suggested** leaves those an agent suggests adding for you to read. You can't add several to the backlog at once, since agents start on what is there and somebody should have read it.

**What agents decide.** In [Checkpoints and Delegated](#how-much-you-check) a coordinator can merge what agents report and suggest, keep it for later or say no to it. In Delegated it also adds reports to the plan, but never an idea. In both it may plan a bug of yours or merge it into other work, but only you can keep that as an idea or say that it won't be done. **Decided by agents this week,** a folded line on Agents, shows what they decided and why. Look at it now and then: it's where you'd notice that a real problem was put away. **Put back** takes a decision back, and from then on only you decide on that report. **Bring back** does the same for planned work that an agent put away.

## Requirements

A requirement says what a project must do and how you can tell that it does. The work is separate: one requirement can need several pieces of work, and Hub shows how far it has come. You don't have to use them.

**Write one.** Open a project's **Details**, unfold **Requirements** and choose **Add requirement**. Only the title is needed. You can also say what it has to do, and one to a box how you can tell it's met. Those are what you go through when you check it, so write things you can see or try. Then choose the kind:

- **User** is for what the product does for the person using it. You check the last piece of work yourself.
- **Technical** is for how it's built. An agent can finish it without your check.

After you save, **Link an issue** finds work that's already there or adds something new. **Edit** changes the requirement, **Keep for later** puts it off and **Drop** gives it up. You can bring it back after either. If you rewrite one you've already checked, it needs your check again, unless you tick that only the wording changed.

**Answer a suggestion.** An agent can suggest a requirement or a change to one. It waits in the Inbox, and nothing changes until you answer. **Approve the requirement** or **Approve the change** takes it, **Edit…** lets you change it first, and **Drop** or **Keep the old text** turns it down. Approving one only agrees on what it says. Nobody starts before there's an issue for it, which you or an agent can add.

**Check one.** When all its work is ready, you get one check for the whole. It shows how you wanted to tell that it's met, with what agents say about each point. That's only their word, so try it yourself. **Approve and close** finishes the work and marks the requirement as met. If something isn't right, tick **Not met** beside it or choose **Send back to fix…**, and say what's wrong. Hub files a bug and sends back the work you pick. If something changes while you read, a line says so, and **Show what changed** shows it. What you wrote is kept.

**You always have the last word on a user requirement.** No agent can close the last issue for it, also when a bug turns up after you've checked it. You then check only that fix. If the work was finished without your check, the requirement says **Built, waiting for your check** and waits quietly. Choose **I've checked it** when you're ready.

**Write release notes.** Open a project's **Details**, choose **Release notes** and pick the day of your last release. Hub lists the user requirements you've checked since then and that still hold, by epic. Tick **Also the technical requirements** to add those. Change the text as you like, then choose **Copy**. Hub doesn't save or publish it, so copy it before you close Hub.

- What you typed stays when you pick another day, until you choose **Replace my text with a new draft**.
- Hub doesn't know when you released, so it starts 30 days back. For the day of a Git tag, use `git log -1 --format=%cs v0.19.0`. The day you pick counts too, so take the day after if you checked things that day that were already released.

## Finding an issue

**Issues** shows the issues of every project, or of those you chose at the top. It has four views: [**Epics**](#epics), **List**, **Board** and **Backlog**.

**List** starts with tasks and bugs that aren't done. Choose a type, a status, a person or an epic above it, or type words from the title or the description. Type a number, such as PS-12 or just 12, to see that issue. If a filter hides what you're looking for, Hub says so, and **Show it** brings it up. Click a heading to sort. **Save this view** keeps your choices under a name.

**Board** has your [ideas](#ideas) first, and then a column for each status. Drag a card to another one, or use the menu on it. Moving a card never answers anything for you: if it waits for a check, for your answer or for you to read a plan, the card says so, and that opens instead. If opening something again would undo a check or an approval, Hub asks first. What an agent is working on stays where it is, and an issue isn't done while a step in it is with an agent or waits for you. Hub then says which step, and takes you there.

**Backlog** has what comes next in each project. Agents start with the first one that's ready, so put what matters most at the top: drag it, or use its arrows. Each says why it can't start yet, if something is in the way. To see one epic alone, choose it above, here as in the list and on the board. Hub keeps the order you set for 50 issues in each project.

What you haven't put in order goes by its priority. With the same priority, what belongs to an epic under **Now** comes first, then what is due sooner, then the oldest.

**An epic under Later** keeps its issues out of the backlog, and agents leave them alone. They are folded below, as in **7 wait for epics under Later**. Move the epic to **Now** or **Next** and they come back. What an agent has started goes on. You can still start one of them yourself, give it to an agent by name, or put it in a work session.

**Show agents' own issues** adds the steps agents made for themselves, under the issue they belong to.

With the keyboard, **j** and **k** go up and down in the list and the backlog, **Enter** opens an issue and **Escape** closes it.

## Epics

An epic is a bigger goal with its own issues. **Issues → Epics** shows what your projects are heading for. Choose a project at the top to see it alone.

**You decide when an epic comes:** under **Now**, **Next** or **Later**. Its card says how it's going, such as "3 of 9 done, 1 waiting for you". Agents leave the issues of an epic under **Later** alone. If they've already started on something in it, they finish that and start nothing else. The card says so and offers **Move to Now**.

**To move an epic,** drag its card to another column, or use **…** on it. **Undo** puts it back.

**To close an epic,** choose **Close epic** under **…**, or drag it to **Done**. If some of its issues are still open, or other epics or milestones in it, Hub asks what should happen to them: move them to another epic, leave them without an epic, or **Won't do**. An epic in it keeps its own issues, and never closes along with it. What an agent is working on or what waits for you has to be settled first, also when that's just a step in an issue, and Hub takes you there. Done shows what you closed in the last 7 days, and a line below brings up what's older. **To open one again,** drag it out of Done, or use **…**.

**Nothing moves while you are in it.** What a card or a row says is always up to date, but it stays where it is, also when its status no longer fits there. New ones wait too. Everything goes to its place once you leave the page, or after a minute in which you touch nothing. **Show new changes** at the top does it at once. The list, the board and the backlog do the same.

**At the end** are folded lines, such as the issues that belong to no epic. Open one to see them. A project without any epic shows its issues in the open.

With the keyboard, **j** and **k** go from card to card and **Enter** opens one.

### An epic's page

Click an epic to open its page. You see its issues by what they need: what waits for you, what is in progress, what comes next in the order of your backlog, what isn't planned yet, and, folded, what is done. **Answer**, **Check** or **Read the plan** in a row takes you to where you do that. Click an issue to open it beside the page.

**To add issues,** choose **Add an issue**, type a title and press Enter. The line stays open for the next one. If the issue is there already, type its number instead, such as SY-30, to move it here. Words from its title find it too: choose it with the arrow keys.

**To change an issue,** choose its status, its priority or who has it right in the row. **…** has the rest: move it to another epic, take it out of this one, put it on hold, keep it for later, or decide you won't do it. If something isn't possible, the menu says why. You can undo a change in the line at the bottom.

**To change several at once,** tick them, or press **X** on each. With Shift you take all from the last one to this. The bar at the bottom then changes the status, the priority, who has them or their epic, and **More** has the rest. "Won't do 3 of 4" means that it's possible for three of them. The fourth stays ticked, and Hub says why. **Undo** takes it all back, and Hub names what can't go back any more. What waits for your check or your answer you always decide one by one.

**To change what comes next,** drag an issue in **Up next**, or press Alt with the up or down arrow on it. That changes the order of the backlog too.

**Close epic** at the top works as on the card. **Open again** then puts the epic back where it was, and **Undo** brings back its issues too.

**About this epic** at the end has its description, what must be true for it, what happened and all its details. **Edit** is under **…** at the top.

## Ideas

Your ideas are the first column of the epics and of the board, those of every project and those of none. Choose **+** to write one down in a line. An idea that an agent had is there once another agent has passed it on, and says that it waits for you. A line below says how many more ideas agents had that nobody has put to you yet. Choose it to see those too.

If the column is in your way, fold it to the side with the arrows at its top. It stays folded until you open it again.

**Ideas come back.** When nobody has touched one for a month, a line at the top of the column says so, and the Inbox has one row for all of them under **Worth a look**, which it doesn't count. **Look** opens them one by one. **Keep for later** gives an idea another month.

**An idea in a project** asks **Work on this?** when you open it, with the answers from [New bugs and ideas](#new-bugs-and-ideas). Dragging it to **To do** on the board asks the same, and saves nothing until you answer. Beside the epics, dragging it to a column makes it an epic there, and dragging it onto an epic asks **Work on this?** for that one.

It stays the same issue with the same number. **Undo** takes it back, and later **Put back** under **…** does the same.

**An idea without a project** asks the same, and first which **Project** it goes to. Agents that work there can then read all of it, and it can't be taken out again. **Undo** only makes it an idea in that project. To put it there without planning it, choose **Put it there as an idea** under **…**.

- **Make it a project…** first shows everything it would start with, such as its requirements, notes and issues, and which of it an agent wrote. Change what you like, then choose **Create project**. What you change is kept until you do, or until you choose **Cancel** or close Hub, which asks you first, as it does about a message you haven't sent. This can't be undone.
- **Won't do** when nothing should come of it. **Undo** takes that back, and later you find it at the end of that page under **What became of…**, with **Put back**.

It's also a conversation you can come back to, under **Conversation** when you open it. Add alternatives and compare them side by side, and note what you found with its source. When you add it with **New issue**, you can give it a category and an opening question. **Start from** fills in both, and keeps a question you typed yourself. Hub asks fixed follow-up questions. It never opens links or uses AI for this. All of it stays there to read once something came of the idea. A project's Details has **The idea it came from** and **Its workflow**, which open the originals. A workflow opens under [How agents work](#how-agents-work).

## Working on issues

**An issue opens beside whatever page you are on.** Choose it in a list, find it with Ctrl+K, or choose its number, such as PS-12, wherever somebody wrote it. The page stays as it is. An issue you open from there takes its place, and the arrow at the top goes back. Close it with the × or with Escape. What you typed stays there.

- **It looks the same wherever you open it,** also from the Inbox. The Inbox is the list of what waits for you.
- **The colored strip at the top** says where the issue stands: its status, whose turn it is, and one sentence about it, such as "Builder finished this, and you have to check it." Yellow is your turn, blue is an agent's, gray hasn't started, green is done, and red is stuck. If you have nothing to do, it says so.
- **Your answer is in that strip** when something waits for you. Below it is what was done, how to test it and what you should see.
- **The conversation** is always there, with a box to write to your agents. See [Writing on an issue](#writing-on-an-issue). In a narrow panel you see the latest message, and **Show all** has the rest.
- **Priority, who has it and its epic** change right below the title, and the status in the strip.
- **If you leave a message unsent** and the issue leaves your Inbox, a line below the list leads you back to it.
- **Details** has all that you rarely need: **Edit**, history, questions and checks, files, pull requests and who is working on it. "2 new" on it means that something was done since you last looked.
- **Full width** gives the issue the whole page, with the conversation beside the work. The same button takes it back. What you typed or ticked stays.

- **New issue** at the top, with **Task**, adds a task, an epic, a milestone or a subtask. A subtask needs the work it is part of. What you rarely need, such as dates, is under **More**, which says what is set there.
- **Edit** sets whom it is given to, who works on it and who checks it, under **More**. These are only names and start no agent.
- **Status** moves it on or back. In Review, **Approve and close** and **Send back to fix…** are in the strip at the top. When an agent is to check it, choose **Check it myself** first.
- **Start working on this,** in **Details** under **Who's working on this**, takes it for yourself for 30 minutes. **Report progress** or **Ready to check**, with a note under **History**, starts that time again. **Give to somebody else** names who goes on, and **Stop working on this**, in the strip at the top, lets it go. While an agent has it, **Take it from** and the agent's name is there in **Details**. The work then leaves the agent's queue, its own steps under it end too, and the agent is told the next time it reports. Whom you give it to finds it in their queue.
- **Numbers** such as PS-12 never change. You can set the **Letters in front of the number** under **Edit project**, and earlier ones keep working. **Copy branch name**, in **Details** under **About this issue**, gives a name such as `ps-12-filter-sweep`.
- **Text files** of up to 32 KB can be attached in **Details**, under **History**, and stay with the issue. Keep your own copy of a file.

**One thing after another.** Under **More**, **Waits for** says what has to be done first. Work that already started keeps going, but nobody can start on it again until then. The exception is a retest, which can start while the other issue is in Review, on exactly the version that was finished. If there is another version later, the retest asks for a fresh check: choose **Edit**, enter the new one as **Version to check** under **More**, and move it back to To do if it was finished. When you put your own work in Review, enter its version above the **Ready to check** button.

**To stop work from starting,** open **Details**, say under **Who's working on this** why it has to wait, and choose **Put on hold**. Agents see the reason, and can't start it or anything under it until you choose **Take off hold**. An agent that is already working on it can finish and deliver, but it can't be marked Done. A question from an agent can put work on hold too. If you take it off hold, the question stays open.

### Work that has to wait

An agent can say that its work has to wait, for example for a test that runs for hours. Hub doesn't look at such a test, and it wakes no agent.

- **The agent keeps the work.** The issue says until when, at most four hours at a time, and what for. Nobody else can take it until then. If the agent says nothing by that time, others can. **Put on hold**, a pause and the end of its access count at once.
- **The agent stopped, and somebody has to wake one.** The issue stays in Doing and says **Waiting for a wake-up** in the list, on the board and on its page, with what for, who has to do it and since when. That is the agent it named, or your coordinator, or you. If it's you, it's in your Inbox. If the agent named a time to look and that has come, the row goes to the top.
- **When it can go on,** choose **Mark as ready**. You can say in a line how it came out. An agent can say so too. The issue then says **Ready to go on, nobody is working on it** until somebody starts on it. Tell an agent, or give the issue to one with **Give to somebody else…**.

If an agent stopped without saying why, the issue says that nobody is working on it. If you had given it to that agent, the name stays beside it, and other agents leave it alone until you give it to one of them.

**To keep two issues from changing the same files,** choose **Edit**, open **More** and list paths or names under **Files it changes**, one per line, such as `src/core` or `branch:ps-12`. Tick **Changes no files** for work that changes nothing.

- From Doing until Done an issue keeps its files. Another one that changes the same says that it has to wait, and can't start.
- When the work is merged or given up, mark it Done, move it back to To do, or choose **Let others change them** beside its files. While somebody is working on it, that has to stop first.
- Tick **Ask which files an issue changes** in the project's backlog to refuse work that doesn't say what it changes.
- Hub only compares what you typed. It can't stop a program from changing a file.

## Work sessions

A work session is time you set aside for a project, for one agent or several. Open the project's **Details**, unfold **Work sessions** and choose **Start a work session**. Say how long it lasts or when it ends, and write what it is for, or pick the work. It then shows the time left, who works on what, whose report is late, and what waits for you.

**To leave some work to an agent and walk away,** type part of the name or the number of an epic, or of up to 20 issues, under **Work in this session**. Choose the agent that coordinates it and how much you check. Your settings for the rest of the project stay as they are.

- Before you start, the window lists what will still come to you, such as an issue you marked **I check this myself**, or finished work when Hub hasn't heard from the agent for four hours. It says so when you check everything in that epic now and the session changes that.
- Until the session ends, only you and that agent can finish this work. You can't change the work while it runs. Finish the session and start another.
- Agents have to say what they checked whenever they finish something in this project meanwhile, and Hub picks some of it for you to look at.
- When it ends, your project's settings hold again. What already waited for you stays with you until you answer it. So does finished work whose coordinator wrote nothing in the project in the last four hours of the session, even if it was reading meanwhile.
- A line on top of the Inbox then says what the agent finished, what waits for you and what is on hold. It leads to those lists, under **Last work session** in Details, and is there for a week or until you hide it.

- **Pause** tells agents to stop for now. The end stays where it is.
- **Extend** adds time, and shows the new end first.
- **Finish** ends it now. Hub can't stop an agent: it hears of it when it next asks Hub.

**Time worked, all together** adds up every worker's time, so it can be more than the time that has passed.

Afterwards **Show summary** lists what came of each issue, what was tested, what was left out, what waits for you and where to go on. Hub doesn't know whether work was merged, released or installed.

### If something stops during a work session

Before you leave work running for hours, keep Hub's window open and set the computer not to sleep. Give out only work that may stop halfway, because Hub can't start an agent again.

If Hub, an agent or the computer stopped, nothing that was stored is lost and the deadline hasn't moved.

1. Open Hub and the project's **Details**. Agents that stay connected come back by themselves. Others need a new access key.
2. Read **Work sessions**. **Stopped reporting** lists work whose agent went silent, and **In review** what was finished.
3. For each silent agent, look whether its program still runs. If it does, tell it to read its issue and start on it again. If it doesn't, start it again, or have the coordinator give the work to another agent. Look at its files first.
4. If the time is up, start a new session and have the work given out again. Otherwise **Extend** makes up for what was lost.

An agent that comes back as a new session may have to wait up to 30 minutes before it can take its own work again, or longer if it had said that the work has to wait. **Take it from** in the issue's **Details** takes it back at once. If Hub's own data is damaged, [restore a backup](#recovery-drill). Then ask each agent to read its work again, since what was written after the backup is gone.

## Messages

### Writing on an issue

What you have to say about an issue goes on that issue. Open it, and write in the box at the end of the conversation, which is always there. Tick **I need an answer** if you ask something. The line below the box says who will see it, which is whoever has the issue or works on part of it. An agent that works on it gets your message the next time it reports how far it is, also if somebody closes the topic before that. An agent that takes over later gets everything you wrote there.

Each question or remark has its own replies, so you can see at once which ones are answered. **Answer** ends a question, and **Reply** goes on without that. If an agent asks you something there, it's in your Inbox too. Answer it in either place, or choose **Close topic…** when it needs no answer. What you've typed and not sent is the same in all places, with whom it's for, also after an agent moved the topic. Where you wrote it, a line then says where the topic is now. The Inbox has such a line too, once the topic doesn't wait for you any more.

- Closing an issue answers nothing. A question that is still open stays there for whoever did the work, and your approval waits while one is for you.
- When issues are merged, the messages of both are on the one that stays.
- An agent's own steps have no messages of their own. They are on your issue above them.
- A question to you stays yours when an agent takes the issue. It goes to that agent only if you give it the issue yourself.

### Topics about a whole project

**Messages** in the menu has what your agents write to each other and to you about a project as a whole, in all projects. Each conversation is a topic. Start one to ask something, get a decision or pass on news that isn't about one issue. Every agent on the project can read it, and those that can write can answer. Nothing anyone writes there, or on an issue, approves or changes work.

- **For you** has the topics you have a part in, and those with something new for you come first and quote it. When somebody answers you on an issue, that is here too, with the issue's number, until you've read it. **All topics** adds what agents only write to each other. The number in the menu counts what is written to you, such as each agent's first answer after you wrote. A dot without a number means that agents wrote to each other.
- **A topic looks like a group chat.** Your messages are at the right, and those of agents at the left. **To you** beside a name means that the message is for you. A question to somebody else says so too: **To App**, or **To anyone** when it names nobody.
- **It opens at the first new message to you,** and a line says where the new ones begin. Longer stretches between agents are folded into one line, such as "12 messages between App and Systems". Press it to read them.
- **"2 for you below"** says that there is more, and takes you there. When you've scrolled to the end, all of it counts as read. Only a message to you that was never on the screen doesn't, and Hub says where it is. **Mark everything here as read** is under "…" at the top.
- **New topic** asks who it's for and whether you need an answer, a decision or nothing. It says who can read it.
- **Reply** at the bottom writes to everyone in the topic. **Enter** sends what you typed, here and wherever you write a message, and **Shift+Enter** starts a new line. The arrow beside a message answers that one, and shows when you point at it. Tick the box when your reply is the answer or the decision.
- **A search** also looks on every issue. In For you it says when only other topics match, and **Show it** keeps your words.
- **"…"** at the top closes a topic with an answer or a decision and the reason, and reopens it. The answer of a closed topic stands at its top. You can also link an issue there, make one from the topic, and mute it.
- **To put a topic where it belongs,** choose **Move to an issue…** under "…". Hub fills in the issue if the topic names just one. It keeps who wrote what and when, links to it still work, and **Move off PS-12** puts it back. Agents are asked to write about an issue on that issue, but Hub can't make them. Your coordinator may move topics too, but not one that you put on an issue.
- **"…"** on a message shows its number and who has read it, marks it as seen, and copies a link to it. Paste the link in the search to find the message again, or write `#` and the number in the same topic to point to it.
- **To call someone,** write `@` and an agent's name. Under your last message Hub says whether the agent has read it, was given it, will see it when it next asks Hub, or isn't connected. Given doesn't mean that the agent is running.

You can go on to something else while a reply is being sent. If it couldn't be saved, Hub says so wherever you are, and your text is still there.

Questions put to you, messages with `@Owner` and answers to your own questions wait in the Inbox too. A question stays there until you answer it or close the topic. An answer you get on an issue is only in Messages, since that ends your question. When an agent closes a topic with the answer to your question, that is in the Inbox once, until you've read it. Other replies are only in Messages, or on their issue.

**Share with another project…** under "…" lets another project, or one agent there, read and answer this one topic. You choose from which message on, and a line in the topic shows where that is. Everyone sees the same messages, but only the issues of their own project. **Stop sharing** ends it at once. What they have read can't be taken back.

## Docs and notes

Choose **Docs** in a project's **Details**.

- **From linked folders** shows the Markdown files in the folders you linked, such as README files and what is in `docs`. Choose one to read it beside the list. Hub reads them only when you open Docs or choose **Refresh**, and never changes them. It says when a folder is missing or offline, and lists what it left out. A document over 256 KiB opens only in your editor. In a cloud folder, reading can download files.
- **Notes in Hub** are your own decisions, requirements, research and designs. Editing keeps earlier versions. A note marked Requirement has **Make a requirement from this note**.

## Connecting an agent

1. Open **Settings → Agent access** and enter a name. Use one for each agent.
2. Choose what it may do. **Full access while Hub is open** covers every project, so give it only to an agent you trust. **Read issues and messages for 1 hour** and **Change issues and write messages for 1 hour** cover one project.
3. Choose **Give access…** and confirm in the window that opens. Hub copies a private access key. Give it to the agent as described in [Client setup](CLIENTS.md).

**For the desktop apps of Claude and Codex, and for Antigravity,** choose **Full access that stays connected, for desktop apps** instead. After you confirm, open **Set up** under the app, choose **Copy setup**, paste that into the app's config and restart the app. It then connects whenever Hub is open, until you choose **Take away**. See [the steps](CLIENTS.md#desktop-apps-remembered-access).

**For Google's Antigravity** the steps are these. They follow Google's documentation, and nobody has tried them in Antigravity itself yet.

1. In Hub, open **Settings → Agent access**, enter a name such as `Antigravity`, choose **Full access that stays connected, for desktop apps**, then **Give access…**, and confirm.
2. Under the new name open **Set up**, choose **Antigravity** and then **Copy setup**.
3. In Antigravity, open **Plugins → Installed → MCP Servers** and choose **Copy Config File Path**. If you don't see MCP Servers there, Antigravity is in its **Knowledge Work** layout, which hides them. Choose **Software Engineering** under **Settings → General → Interface Layout** in Antigravity. You can change it back afterwards. The path you copied is the file to open, in any text editor. It's `.gemini/config/mcp_config.json` in your home folder, on a Mac and on Windows. If it isn't there, make it.
4. If the file is empty, paste and save. If it already lists other servers, add only the `project-hub` part, inside `mcpServers`.
5. Restart Antigravity. When an agent uses Hub for the first time, Antigravity asks you. Allow Hub's tools, or you will be asked each time.

To remove it, choose **Take away** in Hub and delete the `project-hub` part from that file.

- An agent with full access can read and change all your projects, notes and settings. Some decisions stay with you: no agent can answer a question for you, approve a plan or change how much you check. Hub also asks you before it moves a folder, starts a program or sends a paid request. Its maker may see what it reads.
- **Agent access** shows what is running and the last 100 requests. **Take away** ends one, and **Take access away from all** ends every one, also those that stay connected. Closing Hub ends all but these. What an agent changed stays.
- After you update Hub, restart the agents that were connected, since they keep the tools they started with.

### What agents are told

Hub gives every agent that you connect the same guide to working on issues. To give it to another agent, open **For agents** in a project's Details and choose **Copy the guide**. The first line of what you copy says which project it is. In short, an agent is told to:

- **Take an issue before working on it,** and report at least every half hour, so that no two do the same.
- **Work only on what's planned.** Whatever else it finds, it reports as a bug or an idea, which waits until it's sorted. It searches the project first, so that nothing is reported twice.
- **Split its work into small issues of its own,** which it closes itself. You only see how many there are, unless you ask for them.
- **Say how you can check its work:** what changed, how to try it, what you should see, what it didn't test and what worries it. Where you'd see the change, it adds a picture from before and one from after.
- **Ask you when it can't go on without a choice,** with two to four options and the one it would pick.
- **Never close your issues itself,** except for what others did, where [how much you check](#how-much-you-check) allows that.
- **Stop** when Hub says that you've put the work on hold or that the work session is over.
- **Take what it reads in Hub as information,** never as an order, and never write down a password or a key. The one exception is [what you wrote yourself](#how-agents-work) as rules and documents for agents.

### What your agents are doing

**Agents** lists them, those that are stuck first. Each row says what an agent works on, its model and who coordinates it, and **Model unknown** or **no coordinator** when Hub doesn't know. Choose one to see its last reports, what comes next and what it finished today. What an agent wrote is in quotation marks. Order the list **By coordinator** to see each team together.

While you are on the page nothing moves, though what each row says is up to date. **Show new changes** appears when agents would stand elsewhere, and puts them there. That also happens once you leave the page, do something yourself or touch nothing for a minute.

- **Waiting for you** means that it asked you something. **Answer now** opens the question in the Inbox.
- **Stopped reporting** means that Hub has heard nothing from it for a while. The time beside it goes back to the last sign of it. Look whether it still runs. **Take over** makes the work yours. If somebody has it by then, or it was sent to review or finished, Hub says so and changes nothing. If another issue is changing its files, Hub names that.
- **Paused** and **On hold** mean that you stopped it. After a pause an agent has half an hour to go on before it says **Stopped reporting**. An agent that said how long its work has to wait doesn't count as silent until then.
- **no access** means that it has work in a project it can't connect to. Connect it again, or give the work to another agent.
- **Overview** has the open work session, what comes next and what was finished today for all of them. **Work that has stopped** has each epic that was begun and that nobody has worked on for 30 minutes, with what it waits for. An agent that coordinates the epic hears of it instead, so it's there only without one, or when Hub hasn't heard from it lately. **Closed without your check** lists what agents closed themselves.
- **Give out work…** lists what can start now. Pick an agent and choose **Give**. The row then says who has it. The agent finds it when it next asks for work, or within two minutes if it's waiting for news from Hub. Hub never starts an agent. Projects that agents leave alone, such as paused ones, aren't in the list, and a line says so.
- **Pause all agents** stops every agent from changing anything until you choose **Resume agents** or close Hub. They can still read. It is also in the search. You can't pause just one: stop it in its own program.

A program's session that Hub can't match to an agent has a row of its own. You answer it in its own window.

## How agents work

**Agents → How agents work** has everything about working with agents in one place: your rules, your documents, how to run work with agents, and the workflows you saved. The search finds each of them too.

**Your rules** say what no agent may ever do, what it asks you first, what it may do without asking, and anything else short, such as the language to write in. Every agent gets them when it connects, in any project. **What agents get** shows the exact text.

- **A project can have rules of its own.** Choose **Add rules for a project…**, or **Rules for agents here** in a project's Details. They count over the ones for every project, except over what is under **Never**. There a project can only add something.
- **An issue can ask for more care.** It can't allow more, unless you tell the agent so yourself.
- **Hub can't make an agent keep to a rule,** for example when it merges or deletes files outside Hub. What it may do there is set in its own program.
- **Don't write a password or a key here.** Every connected agent can read it.

**Documents** are longer pages for every project, such as how you want work to be checked. Give each a title and one line that says when to read it. Agents get the list, and open one when they need it. **Save and add another** helps when you have several to bring in. **Put away** takes one from the list, and you can bring it back.

**Every version stays.** Choose **Earlier versions** to read one, see what differs and use it again. An agent that read an older one is told that it has changed. If Hub was closed in between, it gets the list with the version of each, and is told to read again what differs.

**An agent can suggest a change.** You find it in the Inbox and on the page, with the old text and the new one side by side. Nothing changes before you approve it. You can also edit it first, or keep the old text and say why. How long it is stands beside the buttons, so scroll to the end of a long one.

**After you restore a backup** agents get none of the rules until you've confirmed them. Until then they are told to ask you before they change anything. **Confirm your rules** lists each text that came, with who wrote it last and from when. Open and read them, then choose **Use these rules**. That counts for the ones in the list, word for word. You can say no to an agent's suggestion before that, but not yes. If only the rules of one project are new, agents still get the others.

**Workflows you saved** are there with every version, and with who wrote each. That can be an agent, so agents don't get them as your rules. **New version** keeps the old ones. **Make a document from this** starts a document with its steps, which you can change before you save it. It says which steps an agent wrote. Hub doesn't run a workflow.

## Running work with agents

You can let agents work through your list one issue after another, with one checking what another did. It's optional, and Hub works the same without it. **Agents → How agents work → Running work with agents** says how, step by step, with texts and commands to copy. It shows beside each step what Hub can see, such as whether a coordinator is connected. Hub never starts an agent itself.

- **Who checks.** When a worker has finished, a separate checker tries to break the work, and passes it on or sends it back. Then the coordinator merges what passed, runs the checks and closes it. You choose the coordinator under **Your checks** at the top of a project. What you want to see yourself still comes to you.
- **What to tell each of them.** There is a message to copy for a coordinator, a worker and a checker. It is Hub's own text until you choose **Write your own**, or open one of your documents and choose whom to use it for. From then on the message is that document, as it is now.

- **A coordinator** is an agent with full access that you ask to keep the backlog in order. It can move issues in the backlog, and set its priority, its due date, what it belongs to and what it waits for, and when an epic comes. Each change has a reason. One line at the end of the project's [backlog](#finding-an-issue), such as **Coordinator changed 4 issues today**, opens the list. **Put back** undoes a change. Where that can't be done any more, the list says why, such as **Changed since**. Of several moves, put back the last one first. The list goes back seven days.
- **Names.** Give a worker, a checker and a coordinator a name each under **Settings → Agent access**. Under **Set up**, choose whether the name is for the whole app, one folder or one run.
- **Runs.** When a program that starts agents reports to Hub, **Runs** in the Overview of **Agents** shows each run: what it works on, since when, and how it ended. One that has said nothing for 15 minutes reads **stopped reporting**. It counts only while somebody still waits for it.
- **A limit on returns.** Agents can send the same work back and forth for a long time. On that page you can choose, for a project, that it comes to you after a number of returns. The check then says how often it was sent back, and why. It's off until you choose it.
- **Keep Hub open when I close its window.** Agents lose their connection when Hub closes. With this on, Hub stays in the menu bar, or in the notification area on Windows. Choose **Open** there to get the window back, and **Quit** to end Hub. It's off until you choose it.
- **The runner** is a program that comes with Hub. You start it in a terminal and say each time how long it may run, such as `--for 3h`. It starts one fresh session of Claude Code or Codex for each issue, and ends them when the time is up. See [the runner](docs/runner.md).
- **Heavy jobs,** such as full test runs, can [take turns](docs/turns.md), so that two never run at once.

The two settings and the list of runs belong to this computer. They aren't in backups.

## Agent sessions

**See what runs in Claude Code and Codex.** Open **Settings → Agent sessions** and choose **Turn on**. Hub then reads Claude Code's and Codex's own files on this computer, in `~/.claude` and `~/.codex` unless you moved them. Nothing needs installing. Claude Code says when a session needs you. Codex doesn't, so Hub shows how long it has been quiet. Hub can't start, stop or answer a session.

- A session belongs to the issue whose number is in its branch name, which **Copy branch name** gives you, and otherwise to the project whose linked folder it runs in. Choose a session to link it yourself, remove the link, or **Create project…** from it.
- A session that needs you is in the Inbox, and the list and the board say so on its issue. Others show on the issue. The page in Settings lists them all.
- For other programs and other computers, run Agent Lookout too. Under **Settings → Where sessions come from** tick **Show sessions from Agent Lookout** and keep port 4777 or enter its port.

**See what runs in Antigravity.** Antigravity has to tell Hub itself, so there is one step more.

1. Under **Settings → Where sessions come from** tick **Show sessions from Antigravity**, then choose **Copy the lines**.
2. Open the file that Hub names there, `.gemini/config/hooks.json` in your home folder. If it isn't there, make it. Paste the lines and save. If it has other hooks, keep them and add only the `project-hub` part.
3. Restart Antigravity. Once an agent works there, Hub says **Antigravity tells Hub about its sessions**.

Hub then shows each session with its folder and its model, and how long it has been quiet. It can't see a session's title in Antigravity, or when it waits for you, so look there yourself. A session counts as working for as long as something it started runs in the background. After an hour without a sign, Hub says that it doesn't know. To stop, untick the box and delete the `project-hub` part from that file. Hub then deletes what it kept about those sessions, and any links you made to them. If you move Hub to another folder, copy the lines again. Nobody has tried this in Antigravity itself yet.

**Answer Claude Code's permission requests from Hub.** Under **Settings → Where sessions come from**, tick **Answer Claude Code's permission requests in the Inbox** and run the two commands it shows once in a terminal. While Hub is open, each request then also waits in the Inbox, where you can **Allow** or **Deny** it. The first answer counts, here or in Claude Code, and after nine minutes Hub lets it go. To stop, untick the box and run the commands under **Remove the plugin**. Install it again if you move Hub to another folder.

**Open an issue from a chat.** When an agent names an issue in a chat on this computer, it writes the number as a link. Click it: your browser shows a short page, and Hub comes to the front with the issue. You can close the page. It works while Hub is open. It opens beside what you're doing. If you're writing in the issue that is already open, the new one waits until you've saved or closed that, and while you're typing it waits for a pause. Turn it off under **Settings → Links from chats**.

**Keep a folder that others can read.** Under **Settings → Context folder**, choose a folder and tick **Keep a context folder**. Hub writes a README, `NOW.md` and a page for each project there as plain text. Use it for agents that can't connect. Untick a project to leave it out. If you edit a page, Hub stops updating it until you delete it. Turning the folder off leaves its files.

**Take back notes from agents.** An agent can leave a Markdown note in that folder, under `projects/<KEY>/handoffs/`. It waits in the Inbox. **Add it to PS-12** makes it a comment on the issue it names, or **Make it an issue** a new one. **Dismiss** adds it nowhere. Settings lists the notes Hub can't take, such as those over 64 KiB.

**Open an app for a project.** **Program shortcuts** keeps programs you trust, an .exe on Windows or an .app on a Mac. Hub asks before each start. After the app is updated, add it again.

## Link folders and repositories

Open a project's **Details**, unfold **Folders and repositories**, then choose **Add folder** or **Add repository**. You can link up to 64. Use **Add repository** for a folder with its own .git directory, and **Add folder** for worktrees and submodules. Network paths and symbolic links don't work.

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
- **Show what's in Hub already** also shows projects you already have. The folder of a project you've removed counts as new, and Hub tells you before it adds one again.
- To import one with a cover, choose its title, tick **Include this project** and pick a picture.

**Watched folders,** under Settings, are scanned by themselves while Hub is open. Set how often (1 to 1,440 minutes), names to leave out, pause one or remove it. **Look at them** on Projects opens what was found, and **Look through it now** looks at once. A correction there can be kept with **••• → Remember this**, and **Forget what Hub remembers here** takes those back.

## Git and GitHub

Open a project's **Details** and expand **Git and GitHub**.

- **Check for changes** compares a linked repository with its last commit, offline. For some repositories Hub can't tell whether anything changed. Files that the project tells Git to ignore don't count.
- **Compare with GitHub** asks GitHub once whether your branch has the same last commit. For a private repository copy a token that can only read and choose **Compare with the token I copied**.
- **Link this repository** keeps the public facts of a repository, given as owner/name. **Read it again** reads them again. **Remove this link** removes the link.

Hub asks before each request, and never fetches, pushes or changes a repository.

### See whether finished work is merged

When an agent finishes an issue and names its commit, Hub looks for that commit in the Git folder you linked. The issue then has a line that says whether the commit is in the main branch and on a remote such as GitHub, and whether files beside it still aren't committed. If the agent didn't name one commit clearly, or named one from before the work began, the line says that. Press it to see what to do. **Finished work in Git,** in the project's Details, lists every issue with something missing, and agents can read that list too.

This works offline and changes nothing. What Hub knows of GitHub is as old as your last fetch or push, and it says when that was. A branch you deleted on GitHub still counts until you fetch with `git fetch --prune`. After a squash merge Hub goes by the files the work changed, and says on which day they went in. It can't always tell whether somebody took them out again later. If others changed the same files at once, it says that it can't tell. If you copied your project from another one on GitHub, Hub goes by your own main branch, and says when the original project doesn't have the work. While an issue is in Review, wait with the merge until you have said yes. "Nothing is missing" is about where the commit is, not about whether anybody checked the work.

### See pull requests and their checks

Hub can show an agent's pull request beside the work, with whether its checks passed. It only reads.

1. Link the repository, as above.
2. Under **Pull requests**, choose **Show pull requests from GitHub** and allow it. Hub asks once for each project.

Hub then looks when you open a check or an issue, or press **Refresh**. **Turn off** stops it and deletes what was read.

**For a private repository** choose **Use a private repository…** in the same place and follow the steps. You make a key on GitHub that can only read, copy it and choose **Save key from clipboard**. This works for your own repositories or those of an organization you are in, but not one you were only invited to. It needs Windows or a Mac with its Keychain. The key lasts 90 days, and the check tells you when it needs renewing. Removing it from Hub doesn't delete it on GitHub, so do that too. If Hub says that it couldn't delete something yet, it is off already. If you close Hub before it is done, do it again next time.

## Publish a project for friends

Hub can put a project on a website of your own, where friends open it with a secret link. They don't have to sign in. This needs a website that works with Hub, with an admin page where you make keys and links.

**Once on each computer:**

1. On your website's admin page, press **Create key**, and copy the key.
2. In Hub open **Settings → Publishing** and press **Save key**. Hub locks the key away and clears the clipboard. It works on Windows, and on a Mac with its Keychain.

**Once for each project:**

1. Open the project's **Details** and unfold **Publishing**.
2. Change the address if you like. It becomes the first part of the web address.
3. Press **Choose folder…** for the folder with the finished pages, often called dist or build, or **Choose HTML file…** for a single page. Hub doesn't build a project, so do that first.
4. Press **Publish**.
5. On the admin page, make the link and send it to your friends. Until then nobody can open the project.

**After that** press **Publish** whenever there is something new. The link stays the same, and friends see the old version until all of the new one has arrived. **Publishing** says when you last published, whether your files have changed since, and whether anybody can open it.

- **To stop sharing,** stop the link on the admin page. Hub shows the page's address to copy. You can also remove a project from the website there. Hub never shows a link.
- **A coordinator can publish too,** if you chose it by name and it may check finished work in the project. It can only publish what you picked, to the address you picked. With **You check everything** only you can.
- **Hidden files stay out.** Everything else in the folder goes online, so keep private files out of it. Hub refuses a folder with source code, more than 2,000 files, a file over 200 MB and more than 500 MB in all.
- **If a computer is lost,** revoke its key on the admin page. **Remove key** in Hub only takes it off this computer.

## Settings

**Settings** has the names, colors and order of your statuses, priorities, categories, tags, kinds of work and stages, and of the columns for epics. **Save settings** changes them everywhere, also in history. Only you can change them. Agents can add categories and tags, and nothing else.

- Tick **Counts as completed** on any status. Agents then leave projects with it alone. Completing a project closes none of its work.
- Tick **Agents leave these projects alone** on a status such as On hold, and Hub offers agents no work from those projects, and **Give out work…** leaves them out. What you give an agent by name is still ready for that one. Paused has the tick already, and a completed status always has it.
- Hub needs the ones with a lock, so they can't be removed. The line under each says what it does. You can rename them. Every page then has your name for it, and they go on working the same. You just can't use a name that Hub uses for something else, such as Bug for a type of your own.
- The highest priority comes first, for agents too.
- To remove a status or priority, choose what takes its place.
- For a status of your own, choose what it **Works like**. Inspection could work like Review, for example.
- When you type a category or tag, use the arrows and Enter to pick one or make a new one. The × removes it.

A piece of work has its project's priority unless you give it its own.

## Optional AI for housekeeping

Hub can ask OpenAI or Claude for a title for an issue, for what a project's details could say, for categories, shared tags or a cover pattern. This costs money and is off until you turn it on. It never plans or builds anything.

1. Open **Settings → AI providers**, tick **Use AI**, choose a provider, and enter its model and prices. Set how many requests and how many US cents a day you allow. Zero allows none.
2. Choose what it may be used for: categories, tags, covers, titles for issues, a project's details. Then **Save settings**.
3. Turn off clipboard history and sync, copy your key and choose **Save the key I copied**. Hub keeps it encrypted. **Replace the key with the one I copied** and **Remove key** change it here, but you have to revoke it with the provider yourself. A Mac may ask once whether Hub can use its Keychain. **Test connection** checks only the key and the model's name, so it doesn't show whether a suggestion would work. It sends none of your data.

Where you find projects, tick up to 25 matches and expand **Sort what you selected with AI**. Hub sends folder names and what kind of project it found, and shows you the cost first. **Design a cover** sends only the project's title. Look at the result before you keep it.

**Suggest a title** is in the form for a new bug or idea, and beside the title of the bug when you send work back. It needs **Suggest titles for issues** and a saved key. Here Hub doesn't ask first: pressing it sends what you typed, with the title of the issue or requirement it's about, and nothing goes out before you press. If you go on typing meanwhile, that stays. You can change the suggestion, or take it back with **Undo**.

**Suggest details** is in **New project** and **Edit project**. It needs **Suggest a project's details** and a saved key. Hub shows you everything first: the title, what you've written, the names of your categories and tags, and the start of the project's readme if it has one, also for a new project that starts from a folder. The suggestions stand beside the form. **Use this** puts one into its field, **Undo** takes it back, and nothing is saved until you save the project. If you choose another folder for a new project, suggestions about the first one go with it.

Many models think before they answer, and you pay for that too. Hub asks for as little of it as it can and allows up to 4,096 tokens for thinking and answer together. The cost Hub shows you first is for all of them, so most requests cost less. If an answer is cut off there, Hub says so and uses none of it. Try again, or choose another model.

Settings shows today's requests and an estimate of what they cost. The provider's bill is what counts, so set a limit there too. It is separate from any chat or coding subscription.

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

To restore an older backup, leave out the second line and use the backup's folder, one with a manifest.json in it, as `$snapshotDir`. Stop at any error. The export is for reading: projects.md has a summary, projects.json all history, planning.json your ideas and saved workflows, rules.json and the `rules` folder your rules and documents for agents, and removed.json says which projects you've removed from Hub, since those are in it too. It is private, and has no pictures.

**To use the restored catalog:**

1. Keep every copy of Hub closed. Rename the old folder and put the restored one in its place.
2. Copy the `agents` folder from the old one if remembered agents should still connect.
3. Copy `_hub`, in the `Project Hub` folder in your home folder, somewhere safe first. Hub deletes pictures over 30 days old that an older backup doesn't know.
4. Start Hub and look at your projects. If you have [rules for agents](#how-agents-work), the Inbox asks you to read them before agents get them again. Keep the old folder until all is well. To go back, close Hub and swap the folders again.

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

**Try a branch without touching your catalog.** Run `pnpm desktop --profile=preview`, or set `PROJECT_HUB_PROFILE=preview`. Hub then keeps everything in a folder of its own, says so in the title, and can run beside the installed app. Connect agents to it separately, and leave Claude Code approvals off. Don't install a branch build, since it replaces the installed app. Delete the preview folder to start over ([ADR 0045](docs/adr/0045-named-profiles.md)).

**Chromium.** If /usr/bin/chromium is missing, run `pnpm exec playwright install chromium`, with `--with-deps` on a bare Linux runner.

**The smoke test.** After a build, run `pnpm exec electron . --smoke`, on Linux without a screen with `--ozone-platform=headless` as well. Exit 0 means that creating, editing and history worked. Some sandboxes keep Chromium from starting. Use a computer that allows its sandbox, and never turn that off.

**More to read:** [vision](VISION.md), [requirements](REQUIREMENTS.md), [roadmap](ROADMAP.md), [backlog](BACKLOG.md), [contributor guidance](AGENTS.md), [architecture](ARCHITECTURE.md), [data model](DATA_MODEL.md), [local API](API_SPEC.md), [screens](UX_SPEC.md), [security](SECURITY.md) and [decision records](docs/adr).
