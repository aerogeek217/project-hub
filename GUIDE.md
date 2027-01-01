# Project Hub guide

Project Hub keeps all your projects together on your Windows computer. You plan work, record decisions, let agents do some of it, and review what they did. It works offline. Only projects that you choose to [sync](#sync-projects) need a connection to be changed.

| I want to… | Read |
|---|---|
| Find my way around, or find something | [Finding your way](#finding-your-way) |
| Answer a question, review finished work, approve something | [When something needs you](#when-something-needs-you) |
| Choose who approves finished work | [Who approves finished work](#who-approves-finished-work) |
| See how your projects stand, add one, or take one out of Hub | [Projects](#projects) |
| Find an issue, or set what agents take next | [Finding an issue](#finding-an-issue) |
| See what my projects are heading for | [Epics](#epics) |
| Report a bug, add an idea, decide on what agents report | [Bugs and ideas](#bugs-and-ideas), [New bugs and ideas](#new-bugs-and-ideas), [Ideas](#ideas) |
| Write down what a project must do, or write release notes | [Requirements](#requirements) |
| Change an issue, put it on hold, or say which files it changes | [Working on issues](#working-on-issues) |
| Set time aside, or leave agents working for hours | [Work sessions](#work-sessions) |
| Talk with agents, read or write notes | [Messages](#messages), [Docs and notes](#docs-and-notes) |
| Connect an agent, or see what agents are doing | [Connecting an agent](#connecting-an-agent), [What your agents are doing](#what-your-agents-are-doing), [Agent sessions](#agent-sessions) |
| Tell every agent what it may do and how you want it to work | [How agents work](#how-agents-work) |
| Let agents take one issue after another | [Running work with agents](#running-work-with-agents) |
| Link or find folders, or use GitHub | [Link folders](#link-folders-and-repositories), [Import projects](#import-projects), [GitHub](#git-and-github) |
| Have a project on several computers, or let agents in the cloud work on it | [Sync projects](#sync-projects) |
| Change statuses, priorities and types | [Settings](#settings) |
| Use AI | [Optional AI](#optional-ai-for-housekeeping) |
| Back up, restore, or fix something that went wrong | [Catalog and recovery](#catalog-and-recovery) |
| Install a build, or work on Hub itself | [Desktop builds](#desktop-builds-and-releases), [Setup](#setup) |

## Finding your way

Hub opens on the **Inbox**, which lists what needs you.

- **The menu** has Inbox, with a count of what needs you, Agents, Issues, Projects, Messages, with a count of what's new for you there, and Settings. **Agents** shows what they are doing, who is stuck and what comes next. **Issues** has the epics of every project, and all issues as a list, a board and a backlog. **Projects** has a card for each.
- **The bar above every page** has the projects to show, the search and **New issue**. On the pages of one project it says **Only Pocket Synth** instead, and what you chose is back when you leave them.
- **Back** or Escape takes you to where you were.
- **To give a list more room,** drag the line between it and what's open beside it. The left edge of an issue's panel moves too. A double-click on the line gives you the usual width back.
- **To close a popup,** click outside it. If something you typed or selected there isn't saved, Hub asks first. The forms for a new issue and for a work session don't ask, since they keep your text for next time.
- **The color yellow** always means that something waits for you. Blocked work is red-brown and says **Blocked**.
- **The pages stay up to date** while agents work, also while you write. If an agent changes the issue you're writing about, a line at the end of its page says who changed what. What you save goes on top of that, and Hub asks you only if the same field was changed. If you and an agent both change what an issue waits for, or the files it changes, Hub puts what you added or removed on the newest list. If Hub can't read your projects for ten seconds, a box says how old what you see is, with **Try again**. If it's one project, the box names it.
- **To make sure that you've seen what you answer,** the buttons wait until you press **Show it** if an agent sends a newer version while you're reading. If it writes more while you type a reply, Hub shows you that first, and you press **Reply** again.

**To search from anywhere,** press **Ctrl+K** or **Cmd+K**. Type a project's name, an issue's number such as `PS-12`, words from a requirement, a doc or a note, or a command such as Settings. After three letters Hub also looks through what is written in descriptions, decisions, notes and messages, in all projects or in those you have chosen in the bar. What it finds there stands below the rest, with the line that has your words, and opens at the issue or the message. Finished work is in it too. If nothing has all of your words, Hub shows what has some and says so.

- `PS-` lists that project's issues, newest first. `12` or `#12` finds that number in every project. Old numbers keep working after you change the letters in front of them.
- From three letters it also finds docs in linked folders, but only of projects whose **Docs** you opened since Hub started, and of the open one.
- It never deletes, moves or launches anything, and never gives anyone access.

**Keys.** In the Inbox and on **Agents**, **j** and **k** move, and **Enter** goes to what is open to read it. In the Inbox, **a** goes to the answer, **d** opens the form to send back or deny, or goes to the button that says no, **x** selects a report, and **e** snoozes a project for seven days. No single key answers anything for you.

## When something needs you

The **Inbox** lists everything that waits for you. What stops an agent comes first, then the oldest. Choose a row to open it beside the list. The line above the title says what you're looking at and who it is from, such as "A plan from Builder to approve. Nothing is built yet." A sentence by the buttons says what happens after your answer. Once you answer, the next one opens. If an agent takes something back while you have it open, it stays there. If it was the last thing in your Inbox, it goes, unless you've typed or chosen something in it that you haven't sent. Two filters above the list choose the kind and the order. **More about this** has what you don't need for the answer.

| It says | What it is | What you can do |
|---|---|---|
| **Decision** | A question from an agent, a suggested requirement, or a project you wanted to come back to | For a question, **Answer** with an option or in your words, **Ask a question…**, or **Dismiss**. For a requirement, **Approve the requirement**, **Edit…** or **Drop**, see [Requirements](#requirements). For a project, **Snooze 7 days** or open it |
| **Review** | Finished work to review, or a plan before an agent starts | **Approve and close**, **Approve with follow-ups…** or **Send back to fix…**. For a plan, **Approve and start** or **Send back…** |
| **Permission** | Something an agent may only do with your yes, such as moving a folder | **Allow…**, then confirm, or **Deny…** with a comment. If an agent needs a folder or a program from you, it's **Choose…** instead, which opens a window where you pick it |
| **New** | A report, an idea, or a note someone left | See [New bugs and ideas](#new-bugs-and-ideas) |
| **Message** | A question or an answer to you in [Messages](#messages), a question to you on an issue, a message there with `@Owner` in it, or how an agent closed a topic of yours | **Answer** or **Reply**, or **Mark as read** if you don't have to answer |
| **Session** | A session that waits for you | Answer it where it runs |
| **Handoff** | Work an agent handed to a person | Open it |
| **Wake-up** | Work an agent stopped because it has to wait, and you have to wake an agent for it | **Mark as ready** once it can continue, then start an agent on it, see [Waiting work](#waiting-work) |

**A question** shows the options, which one the agent suggests, and what happens if you don't answer. If none of them fits, choose **Something else** and write your answer. If the agent can't go on without you, the issue reads **Waiting for your answer**. Your answer is saved as a decision in the project's Docs, and the agent sees it.

**A review** tells you what changed, how to test it, what you should see and where to get it. If that is a web page, a PDF or a picture on this computer, **Open** opens it. For any file you can also copy its path or see it in its folder.

- **Approve and close** makes the work done. On the board it stands under **Done** for a week, and the list has it with the status **Done**. Hub never merges a pull request: when it knows of an open one, the sentence by the button says that it stays open until someone merges it. **Approve with follow-ups…** also adds new issues, one per line.
- If an agent that looked at the work first thinks you shouldn't approve it, a box at the top says why. You can still approve, and Hub asks once more.
- **Send back to fix…** asks what went wrong, sends the work back and files a bug under it. The next review lists those bugs.
- If an agent asked you something about the work, also in a message on the issue, a yellow box shows the question, and you can approve once you've answered it. The same goes when you set the work to Done yourself. Under a question that Hub found in the agent's text you can also select **This needs no answer**. One in the messages you answer, or you choose **Close topic…** there. The agent gets your answer either way. If Hub can't look for questions just then, it changes nothing and has **Try again**. If the messages of a project are damaged, there is also a button to go on without them, such as **Approve anyway**. Your Inbox then names the project, since questions from there may be missing.
- If other reports were merged into the work, the review shows them, so you can try those too.
- If other issues can't start until you answer, the line below the buttons names the one, or opens a list of them. Each is a link.
- If the work is for a requirement, you may get one review for all of it. See [Requirements](#requirements).

**A permission request** waits for ten minutes. If you cancel the last prompt, it keeps waiting. If nobody decides, the agent hears that it expired.

**Pictures.** An agent can show you a change, with **Before** beside **After**. Choose one to see it large, and flip between the two with the arrow keys. **Full width** makes it larger. Hub deletes pictures seven days after you answer. To have one for longer, open it and choose **Keep**. It is then in the project and in every backup for good, without hidden data such as where a photo was taken. After your answer they are still in the issue's **Details**, under **Pictures**.

**What doesn't wait for you.** An agent can ask another agent to review its work. That reads **Waiting for Scout to review it**, or **Waiting for another agent to review it** where any may, and isn't counted. It is at the end of the Inbox, under **Worth a look**, and you can answer there yourself. If Hub hasn't heard from that agent for four hours, or its access has ended, the work goes to another agent that may finish it. If there's none, it comes to you, is counted and says why: the agent isn't connected, which means that it has no access, or it hasn't been heard from since a certain time. The four hours also go on while Hub is closed.

**To review something yourself,** select **Require my review** when you add it, or later in its **Details**, under **Assignment**. Then no agent can close it.

**To keep work on your computer,** because it needs a program, a device or a folder there, select **Only for agents on my computer** in the same section. Agents in the cloud then aren't offered it and can't start on it, or on anything under it. The box is there once this computer has joined a server. The coordinator usually takes care of this for you.

### Undo

**To undo a decision,** choose **Undo** in the message at the bottom right of the window. The message goes away by itself after about 10 seconds, but not while your mouse is on it. Undo works for as long as no agent has acted on it: for an approval, a plan, an answer, a requirement, a report, an idea, Done, Won't do or a closed epic. After that it's on the issue itself, for your earlier decisions too and even after you've closed Hub: "You approved this at 11:20 AM." with **Undo** beside it.

- **Everything goes back,** also what the answer made, such as a bug or follow-ups. The request waits in the Inbox again, with what you had typed.
- **An agent that could have read your answer** is told that you undid it, and what holds now.
- **Once an agent has acted on it,** Hub says so, as in "Builder has already started on this." Beside it is what you can still do: **Stop Builder's work**, **Send back to fix…** or **Reopen**. Something you've changed yourself since ends it too.
- **Allow** and **Deny** can't be undone, because the agent goes on at once. Hub says so before you press one. A message you've sent can't be undone either.

An answer to a question, a review or a plan is saved five seconds after you give it. If you undo it before that, no agent ever sees it. Closing Hub saves it first. If an answer can't be saved, Hub says why and keeps it for **Try again**.

## Who approves finished work

At the top of a project, open the list beside **Approval** and choose:

- **You, always.** Agents also ask you before they start.
- **You, except small things.** An agent approves what is small and that nobody sees. Every project starts like this.
- **An agent.** It approves finished work or sends it back. Hub picks about one in five for you to look at. If you leave one of those, it stays closed.

A choice counts at once, and **Undo** takes it back. **Same as my other projects** follows what **Settings → Approvals** says for all projects. Under **More options…** you can choose differently for an epic. For one piece of work you can when you start a [work session](#work-sessions). Agents call the three Hands-on, Checkpoints and Delegated.

**These always come to you:** agents' questions, work with a reported problem, the last issue of a user requirement, changes to your requirements, actions that need your approval, and what you marked **Require my review**.

**Which agent?** An agent never approves its own work. Any other agent with full access can, unless you choose one. Give it separate access under **Settings → Agents → Manage access**, and its name is in the list.

- Then only that agent or you can approve what others did. The others can still send work back. The work reads **Waiting for Planner to review it**, if that's its name.
- Where it approves all finished work, it can also [publish](#publish-a-project-for-friends) what you've set up.
- What it did itself comes to you. If it says that a helper did the work, Hub takes its word and shows you that.
- If Hub hasn't heard from it for four hours, finished work comes to you and says why.
- Hub can't start an agent. Ask it to look, unless it waits for news from Hub by itself.

**To see that work:**

- **Worth a look** in the Inbox has work that waits for an agent. You can still approve it or send it back yourself. An epic with everything done waits there too, until the work that comes before it is done.
- **Closed without your review** in the **Overview** of **Agents** has what agents approved, with what they checked.

## Projects

**Projects** has a card for each project, with its cover, how it [syncs](#sync-projects) and what it is heading for now, with how much of that is done. Below that are up to three counts: what waits for you, how many agents are at work, and how many issues are open. Point at the cover to read what the project is for and what comes after.

- **To open a project,** press its cover or its name. **Now** leads to its [epics](#epics), and the counts to the Inbox, Agents or Issues with only this project. The projects you've chosen at the top stay as they are. **Back** brings back the projects and the filters you had.
- **Your active projects come first,** and among them those where something waits for you. Choose another status or another order at the top. A line below that says what isn't shown, and whether something there waits for you.
- **To group them by status,** choose the order **By status**. Each status has its name above its projects.
- **To put them in your own order,** choose **My own order** and drag the cards, or use the arrows on their covers. Hub keeps your order on this computer. It isn't in backups, and your other computers don't get it.
- **Search** looks in everything you wrote about a project. Press **/** to start. **Filter** has your categories, tags and priorities.
- **When Hub can't find a folder,** a line at the top says how many projects that is, and shows only those if you like.
- **New project** needs only a name. **Start from folder…** opens a window where you choose the project's folder. Hub fills in the name and often a category, and links the folder when you press **Create project**. It only reads the folder. If you have a project with that folder already, Hub tells you which. For a whole folder full of projects, use [Import projects](#import-projects).
- **To change several at once,** choose **Bulk edit…** under **…**, select them, choose a change and press **Update 3 projects**, or however many there are. Hub names any project it couldn't save.
- **Ideas without a project** are below the cards.

A project opens on its **Details**, which has what is known about it and isn't work. **Details** is also beside the project's name on its page and on an issue, and search finds it. At the top is its **Status**, which you can change right there. Then come what it's for, the next action and when you want to come back to it. **Edit**, beside **Details**, changes all of that and its cover. It saves only what you changed, and asks you if someone has changed the same thing meanwhile. What you typed and haven't saved stays there while you look elsewhere in Hub. A cover is a PNG, JPEG or WebP of up to 8 MB, 24 megapixels and 10,000 pixels a side. Hub keeps a copy, and removing it doesn't take it out of earlier versions or backups. Links lead to Docs, to Release notes once you've written or accepted a requirement, to History, which shows earlier versions, and to the [epics](#epics), [Issues](#finding-an-issue) and Messages of this project. The rest is collapsed: [requirements](#requirements), [work sessions](#work-sessions), folders and repositories, program shortcuts, and [the rules for agents](#what-agents-are-told), which you can copy.

- **Agent subtasks** are hidden. Agents split work into small steps, and Hub shows you only a count, such as "Agent subtasks: 2 of 5 done, 1 blocked". Select **Show agent subtasks** to see them. It counts for the whole app, and is off again when Hub starts.
- **To format text,** use Markdown in descriptions, notes, documents and what you write about a project. Links show their address and never open, and images show as `[image]`.

**To take a project's plan along,** open its **Details** and choose **Export plan…** at the very end. Hub shows the text first: the open issues in full, what came of the finished ones, the decisions and the requirements. **Save as…** starts in the project's folder, and you can pick another place and name. Pictures you kept and attached files go in a folder next to it. Hub doesn't update the file later, so export it again when you need a newer one. Read it before you share it, since it has everything that you and your agents wrote in it. If the project's repository is public, everybody can read the plan once it is added there.

**To remove a project,** open its **Details**, choose **Remove from Hub…** at the very end, and confirm. Neither you nor agents see the project any longer. An agent that had access to this project alone loses it.

- **Your files stay where they are,** and Hub erases nothing. The project stays in Hub's file and in your backups, so removing one isn't a way to get rid of something private.
- **To restore it,** press **Undo** in the message right after, or later open **Projects**, press **…** and choose **Removed projects**. Everything is as you left it. Agents that only had access to that project need access again. If another project has its folder by now, Hub says which.
- **If an answer you gave there can't be saved,** Hub says so and doesn't remove the project, so that nothing is lost.
- **If a removed project still uses a label,** you can't remove that label in Settings. Hub tells you which project it is.
- **If you choose its folder for a new project,** Hub asks whether you'd rather restore the old one.

**To be reminded of a project,** open its **Edit** page and set a **Reminder date**. From that day on it's in your [Inbox](#when-something-needs-you), where **Snooze 7 days** moves the date on.

## Bugs and ideas

Choose **New issue** at the top, then **Bug** or **Idea**, or type it in the search. The first line becomes the title, and the other fields are optional.

- **A bug** needs someone to decide on it. An agent does that while one with full access is connected, and otherwise you. If you always approve, it's always you. Select **This is a priority** to skip that: then it's first in the [backlog](#finding-an-issue) at once.
- **An idea** is kept under [Ideas](#ideas), the first column of the board and of the [epics](#epics). No agent works on it until you plan it. If it belongs to no project, choose **No project yet**.
- **Pictures.** Add up to four to a bug: paste them, drop them on the form or use **Choose a picture**. Hub takes PNG, JPEG and WebP and saves each anew, so where and with which camera you took a photo doesn't come along. What the picture shows does. It makes one smaller when it is too large. Agents on the project can open them. Hub deletes them seven days after the bug is closed, unless you open one and choose **Keep**.

You can close the form at any time. What you typed is there when you open it again, until you save it, choose **Cancel** or close Hub. If Hub couldn't confirm a save, press the button again: the same bug is never saved twice. Afterwards a line says where it went, with **Undo**. Once someone has gone on with it, it stays, and the line says why.

**To make an idea of planned work** nobody has started, drag it to **Ideas** on the board, or open its **Details** and choose **Convert to idea**.

## New bugs and ideas

What agents report or suggest waits here, and nobody works on it until it's planned. A coordinator, which is another agent or another session with full access, decides on it first, so that only what is worth your time reaches you, with the reason why. If Hub has heard from no other one for four hours, a report comes straight to you, and an idea waits. A line at the end of the Inbox says how many aren't decided yet, and whether any has waited for more than a day. Open it to answer any of them yourself.

What waits for you is in the Inbox, as **New**. A project with more than three has one row, which you can expand, and each of them counts. Read one, then choose:

- **Add to backlog** when it should be done. Choose its **Priority** first, and an **Epic** if it belongs to one. With an epic under **Later** the button is **Add to epic**, since the backlog doesn't have those. The line above the buttons says where it'll be and when agents can start.
- **Keep for later** to put it under [Ideas](#ideas).
- **Won't do** when nobody should work on it. You can still find it in Issues by its number.

The **…** beside them has the rest:

- **Convert to epic…** for a bigger goal, under Now, Next or Later. Nobody works on it until it has issues. Only an idea can become one.
- **Merge into…** when another issue is about the same thing. Find that by its number or title, or under **Possible duplicates**. The report stays with that work, for whoever does or reviews it.
- **Convert to requirement…** to open a requirement with its text filled in. It leaves this list when you save.
- **Ask a question…** to ask the agent that had it, right there in its conversation. It stays as it is until you decide.

You can add a reason, which the agent that reported it reads. [**Undo**](#undo) takes an answer back. Later you can still use **Restore** on the issue, or **Move to New** if it's already planned.

**When an agent suggests an answer,** that one comes first and says "Scout suggests this", with the reason above. If you don't want it, choose any of the others, and say why if you like. The agent can see both. The answers are the same wherever you open it.

**Your answer counts only for what you have read.** If the report has changed since, Hub saves nothing and offers **Read it again**. What you typed stays.

**An answer can do more than it says,** such as when a bug of yours was merged into the report, or when other work waits for it. Hub tells you. Agents don't work on anything under a report nobody has planned or something that won't be done, even when it's in the backlog. The issue then says why.

**To answer several at once,** expand a project's row and select them, or choose **Select all**, then **Apply suggestions**, **Keep for later** or **Won't do**. If one changes after you selected it, it's no longer selected and Hub leaves it alone. At the end Hub says which it couldn't answer, with **Undo all**. **Apply suggestions** leaves those an agent suggests adding for you to read. You can't add several to the backlog at once, since agents start on what is there and someone should have read it.

**What agents decide.** Unless [you always approve](#who-approves-finished-work), a coordinator can merge what agents report and suggest, keep it for later or say no to it. Where an agent approves finished work, it also adds reports to the plan, but never an idea. It may also plan a bug of yours or merge it into other work, but only you can keep that as an idea or say that it won't be done. **Decided by agents this week**, a line on Agents, shows what they decided and why. Look at it now and then: it's where you'd notice that a real problem was dropped. **Restore** undoes a decision, and from then on only you decide on that report. It does the same for planned work that an agent decided against.

## Requirements

A requirement says what a project must do and how you can tell that it does. The work is separate: one requirement can need several pieces of work, and Hub shows how far it has come. You don't have to use them.

**To write one,** open a project's **Details**, expand **Requirements** and choose **Add requirement**. Only the title is needed. You can also say what it has to do, and under **Acceptance criteria** how you can tell it's met, one to a box. Those are what you go through when you review it, so write things you can see or try. Then choose the kind:

- **User** is for what the product does for the person using it. You review the last piece of work yourself.
- **Technical** is for how it's built. An agent can finish it without your review.

After you save, **Link an issue** finds work that's already there or adds something new. **Edit** changes the requirement, **Keep for later** puts it off and **Drop** gives it up. After either you can choose **Restore**. If you rewrite one you've already reviewed, it needs your review again, unless you select **Only the wording changed, so my review still counts**.

**To answer a suggestion,** open it in the Inbox. An agent can suggest a requirement or a change to one, and nothing changes until you answer. **Approve the requirement** or **Approve the change** takes it, **Edit…** lets you change it first, and **Decline…** turns it down. You can say why, and the agent gets your reason. Approving one only agrees on what it says. Nobody starts before there's an issue for it, which you or an agent can add.

**To review one,** wait until all its work is ready. You get one review for the whole. It shows how you wanted to tell that it's met, with what agents say about each point. That's only their word, so try it yourself. **Approve and close** finishes the work and marks the requirement as met. If something isn't right, select **Not met** beside it or choose **Send back to fix…**, and say what's wrong. Hub files a bug and sends back the work you pick. If something changes while you read, a line says so, and **Show what changed** shows it. What you wrote is kept.

**The last word on a user requirement** is always yours. No agent can close the last issue for it, also when a bug turns up after you've reviewed it. You then review only that fix. If the work was finished without your review, the requirement says **Built, needs your review** and waits quietly. Choose **Mark as met…** when you're ready.

**To write release notes,** open a project's **Details**, choose **Release notes** and pick the day of your last release under **Reviewed since**. Hub lists the user requirements you've reviewed since then and that still hold, by epic. Select **Include technical requirements** to add those. Change the text as you like, then choose **Copy**. Hub doesn't save or publish it, so copy it before you close Hub.

- What you typed stays when you pick another day, until you choose **Replace draft**.
- Hub doesn't know when you released, so it starts 30 days back. For the day of a Git tag, use `git log -1 --format=%cs v0.19.0`. The day you pick counts too, so take the day after if you reviewed things that day that were already released.
## Finding an issue

**Issues** shows the issues of every project, or of those you chose at the top. It has four views: [**Epics**](#epics), **List**, **Board** and **Backlog**.

**List** starts with tasks and bugs that aren't done. Choose a type, a status, an assignee or an epic above it, or type words from the title or the description. Type a number, such as PS-12 or just 12, to see that issue. If a filter hides what you're looking for, Hub says so, and **Show it** brings it up. Click a heading to sort. **Save view** keeps your choices under a name.

**Board** has your [ideas](#ideas) first, and then a column for each status. Drag a card to another one, or use the menu on it, which has the same choices as **Move** [on the issue](#working-on-issues). Moving a card never answers anything for you: if it waits for a review, for your answer or for you to read a plan, the card says so, and that opens instead. Hub asks first if nobody has reviewed what you drop on **Done**, or if reopening something would undo a review or an approval. What an agent is working on stays where it is, and an issue isn't done while a subtask of it is with an agent or waits for you. Hub then says which one, and takes you there.

**Backlog** has what comes next in each project. Agents start with the first one that's ready, so put what matters most at the top: drag it, or use its arrows. Each says why it can't start yet, if something is in the way. To see one epic alone, choose it above, here as in the list and on the board. Hub keeps the order you set for 50 issues in each project.

What you haven't put in order goes by its priority. With the same priority, what belongs to an epic under **Now** comes first, then what is due sooner, then the oldest.

**An epic under Later** keeps its issues out of the backlog, and agents leave them alone. A line below the backlog has them, such as **7 issues in epics under Later**. Move the epic to **Now** or **Next** and they come back. What an agent has started goes on. You can still start one of them yourself, assign it to an agent by name, or put it in a work session.

**Show agent subtasks** adds what agents made for themselves, under the issue they belong to.

With the keyboard, **j** and **k** go up and down in the list and the backlog, **Enter** opens an issue and **Escape** closes it.

## Epics

An epic groups the issues that work towards one bigger goal. **Issues → Epics** shows what your projects are heading for. Choose a project at the top to see it alone.

**To say when an epic comes,** put it under **Now**, **Next** or **Later**. Its card says how it's going, such as "3 of 9 done, 1 waiting for you". Agents leave the issues of an epic under **Later** alone. If they've already started on something in it, they finish that and start nothing else. The card says so and offers **Move to Now**.

**To move an epic,** drag its card to another column, or use **…** on it. **Undo** puts it back.

**To close an epic,** choose **Close epic** under **…**, or drag it to **Done**. If some of its issues are still open, or other epics or milestones in it, Hub asks what should happen to them: move them to another epic, **Remove from epic** or **Won't do**. An epic in it keeps its issues, and never closes along with it. What an agent is working on or what waits for you has to be settled first, also when that's just a subtask of an issue, and Hub takes you there. Done shows what you closed in the last 7 days, and a line below brings up what's older. **To reopen one,** drag it out of Done, or use **…**.

**The page stays still while you are in it.** What a card or a row says is always up to date, but it stays where it is, also when its status no longer fits there. New ones wait too. Everything goes where it belongs once you leave the page, or after a minute in which you touch nothing. **Show new changes** at the top does it at once. The list, the board and the backlog do the same.

**The lines at the end** can be expanded, such as the issues that belong to no epic. A project without any epic shows its issues in the open.

With the keyboard, **j** and **k** go from card to card and **Enter** opens one.

### An epic's page

Click an epic to open its page. You see its issues by what they need: what waits for you, what is in progress, what comes next in the order of your backlog, what isn't planned yet, and, collapsed, what is done. **Answer**, **Review** or **Read the plan** in a row takes you to where you do that. Click an issue to open it beside the page.

**To add issues,** choose **Add an issue**, type a title and press Enter. The line stays open for the next one. If the issue is there already, type its number instead, such as SY-30, to move it here. Words from its title find it too: choose it with the arrow keys.

**To change an issue,** choose its status, its priority or its assignee right in the row. The status has the same choices as **Move** on the issue, such as **Start it myself**. **…** has the rest: move it to another epic, remove it from this one, put it on hold, keep it for later, or decide you won't do it. If something isn't possible, the menu says why. You can undo a change in the line at the bottom.

**To change several at once,** select them, also with **X** on each. With Shift you select all from the last one to this. The bar at the bottom then changes the status, the priority, the assignee or their epic, and **More** has the rest. "Won't do 3 of 4" means that it's possible for three of them. The fourth stays selected, and Hub says why. **Mark as done** asks once for all that nobody has reviewed. **Undo** takes it all back, and Hub names what can no longer go back. What waits for your review or your answer you always decide one by one.

**To change what comes next,** drag an issue in **Up next**, or press Alt with the up or down arrow on it. That changes the order of the backlog too.

**Close epic** at the top works as on the card. **Reopen** then puts the epic back where it was, and **Undo** brings back its issues too.

**About this epic** at the end has its description, what must be true for it, what happened and all its details. **Edit** is under **…** at the top.

## Ideas

Your ideas are the first column of the epics and of the board, those of every project and those of none. Choose **+** to write one down in a line. An idea that an agent had is there once another agent has passed it on, and says that it waits for you. A line below says how many more ideas agents had that nobody has put to you yet. Choose it to see those too.

If the column is in your way, collapse it with the arrows at its top. It stays that way until you open it again.

**Ideas come back.** When nobody has touched one for a month, a line at the top of the column says so, and the Inbox has one row for all of them under **Worth a look**, which it doesn't count. **Show ideas** opens them one by one. **Keep for later** gives an idea another month.

**An idea in a project** asks **Work on this?** when you open it, with the answers from [New bugs and ideas](#new-bugs-and-ideas). Dragging it to **To do** on the board asks the same, and saves nothing until you answer. Beside the epics, dragging it to a column makes it an epic there, and dragging it onto an epic asks **Work on this?** for that one.

It stays the same issue with the same number. **Undo** makes it an idea again, and later **Restore as idea** under **…** does too.

**An idea without a project** asks the same, and first which **Project** it goes to. Agents that work there can then read all of it, and it can't be taken out again. **Undo** only makes it an idea in that project. To put it there without planning it, choose **Add as idea** under **…**.

- **Convert to project…** first shows everything it would start with, such as its requirements, notes and issues, and which of it an agent wrote. Change what you like, then choose **Create project**. What you change is kept until you do, or until you choose **Cancel** or close Hub, which asks you first, as it does about a message you haven't sent. This can't be undone.
- **Won't do** when nothing should come of it. **Undo** takes that back, and later you find it at the end of that page under **Earlier ideas without a project**, with **Restore**.

It's also a conversation you can come back to, under **Conversation** when you open it. Add alternatives and compare them side by side, and note what you found with its source. When you add it with **New issue**, you can give it a category and an opening question. **Start from** fills in both, and keeps a question you typed yourself. Hub asks fixed follow-up questions. It never opens links or uses AI for this. All of it stays there to read once something came of the idea. A project's Details has **Original idea** and **Workflow**, which open the originals. A workflow opens under [How agents work](#how-agents-work).

## Working on issues

**An issue opens beside whatever page you are on.** Choose it in a list, find it with Ctrl+K, or choose its number, such as PS-12, wherever someone wrote it. The page stays as it is. An issue you open from there replaces it, and the arrow at the top goes back. Close it with the × or with Escape. What you typed stays there. What agents wrote for each other under a heading "For agents" is collapsed at the bottom of the text.

- **It looks the same wherever you open it,** also from the Inbox. The Inbox is the list of what waits for you.
- **The colored strip at the top** says where the issue stands: its status, whose turn it is, and one sentence about it, such as "Builder finished this, and you have to review it." Yellow is your turn, blue is an agent's, gray hasn't started, green is done, and red is stuck. If you have nothing to do, it says so.
- **The answer you give** is in that strip when something waits for you. Below it is what was done, how to test it and what you should see.
- **The conversation** is always there, with a box to write to your agents. See [Writing on an issue](#writing-on-an-issue). In a narrow panel you see the latest message, and **Show all** has the rest.
- **The priority, the assignee and the epic** change right below the title. The status in the strip is only a label, and **Move** beside it changes it.
- **If you leave a message unsent,** a line below the list leads you back to it once the issue leaves your Inbox.
- **Details** has all that you rarely need: **Edit**, history, questions and reviews, files, pull requests and the assignment. "2 new" on it means that something was done since you last looked.
- **Full width**, the button with two arrows, gives the issue the whole page, with the conversation beside the work. The same button takes it back. What you typed or selected stays.

- **New issue** at the top, with **Task**, adds a task, an epic, a milestone or a subtask. A subtask needs the work it is part of. What you rarely need, such as dates, is under **More**, which says what is set there.
- **Edit** sets the **Assignee**, who is **Working on it** and the **Reviewer**, under **More**. These are only names and start no agent.
- **The main button** in the strip at the top does the next step, such as **Approve and close** or **Send back to fix…** in Review. When an agent is to review it, choose **Review it myself** first.
- **Move,** in the same strip, has what else you can do from here: **Start it myself**, **Move back to To do**, **Move to Review**, **Mark as done** or **Reopen**, and the statuses you added under their names. If nobody has reviewed the work, **Mark as done** asks once. **Undo** is in the line at the bottom. What can't be done now isn't in it, such as starting work that is on hold. If an agent is waiting for something there, such as a long test, Hub asks before a move ends that. **Mark as done** ends it too, and **Undo** brings it back. There is no **Move** while an agent works on the issue, or while it waits for your review or your decision: the strip has the buttons for that. While a question in its messages is open, only **Mark as done** has to wait.
- **Start it myself,** or **Start work** in **Details** under **Assignment**, takes it for yourself for 30 minutes. **Report progress** or **Ready for review**, with a note under **History**, starts that time again. **Reassign…** names who goes on, and **Stop work**, in the strip at the top, lets it go. While an agent has it, **Stop Scout's work** in **Details** ends that. The work then leaves the agent's queue, its subtasks under it end too, and the agent is told the next time it reports. Whoever you assign it to finds it in their queue.
- **The number** of an issue, such as PS-12, never changes. You can set the **Issue prefix** on the project's **Edit** page, and earlier ones keep working. **Copy branch name**, in **Details** under **About this issue**, gives a name such as `ps-12-filter-sweep`.
- **A text file** of up to 32 KB can be attached in **Details**, under **History**, and stays with the issue. Keep a copy of it elsewhere.

**One thing after another.** Under **More**, **Blocked by** says what has to be done first. Work that already started keeps going, but nobody can start on it again until then. The exception is a retest, which can start while the other issue is in Review, on exactly the version that was finished. If there is another version later, the retest asks for a fresh review: choose **Edit**, enter the new one as **Version to review** under **More**, and move it back to To do if it was finished. When you put your work in Review, enter its version above the **Ready for review** button.

**To stop work from starting,** open **Details**, say under **Assignment** why it has to wait, and choose **Put on hold**. Agents see the reason, and can't start it or anything under it until you choose **Take off hold**. An agent that is already working on it can finish and deliver, but it can't be marked Done. A question from an agent can put work on hold too. If you take it off hold, the question stays open.

### Waiting work

An agent can say that its work has to wait, for example for a test that runs for hours. Hub doesn't look at such a test, and it wakes no agent.

- **The agent keeps the work.** The issue says until when, at most four hours at a time, and what for. Nobody else can take it until then. If the agent says nothing by that time, others can. **Put on hold**, a pause and the end of its access count at once.
- **The agent stopped, and someone has to wake one.** The issue stays **In progress** and says **Waiting for a wake-up** in the list, on the board and on its page, with what for, who has to do it and since when. The page also names the session that stopped, as in “Codex (session 0b7c1e52)”, in case several have the same name. Who has to do it is the agent it named, or your coordinator, or you. If it's you, it's in your Inbox. If the agent named a time to look and that has come, the row goes to the top.
- **When it can continue,** choose **Mark as ready**. You can say in a line how it came out. An agent can say so too, and so can a program that runs the tests, if an agent set that up. They can also say whether there was a result, and the issue shows it. It then says **Ready to continue** and that it's unassigned or not being worked on, until someone starts on it. Tell an agent, or give it to one with **Assign…**, which is **Reassign…** while it's still assigned to someone. To do it yourself, choose **Start work** or **Take over**.

If an agent stopped without saying why, the issue says **Unassigned**. If you had assigned it to that agent, it says **Not being worked on** instead, and other agents leave it alone until you assign it to one of them.

**To keep two issues from changing the same files,** choose **Edit**, open **More** and list paths or names under **Affected files**, one per line, such as `src/core` or `branch:ps-12`. Select **Changes no files** for work that changes nothing.

- From the time it's in progress until it's done, an issue keeps its files. Another one that changes the same says that it has to wait, and can't start.
- When the work is merged or given up, mark it Done, move it back to To do, or choose **Release files** beside its files. While someone is working on it, that has to stop first.
- Select **Require affected files** in the project's backlog to refuse work that doesn't say what it changes.
- Hub only compares what you typed. It can't stop a program from changing a file.

## Work sessions

A work session is time you set aside for a project, for one agent or several. Open the project's **Details**, expand **Work sessions** and choose **Start work session**. Under **Duration** say how long it lasts or when it ends, and write what it is for, or pick the work. It then shows the time left, who works on what, whose report is late, and what waits for you.

**To leave some work to an agent and walk away,** type part of the name or the number of an epic, or of up to 20 issues, under **Work in this session**. Choose the agent that coordinates it and who approves it. Your settings for the rest of the project stay as they are.

- Before you start, the window lists what will still come to you, such as an issue you marked **Require my review**, or finished work when Hub hasn't heard from the agent for four hours. It says so when you approve everything in that epic now and the session changes that.
- Until the session ends, only you and that agent can finish this work. You can't change the work while it runs. Finish the session and start another.
- Agents have to say what they checked whenever they finish something in this project meanwhile, and Hub picks some of it for you to look at.
- When it ends, your project's settings hold again. What already waited for you stays with you until you answer it. So does finished work whose coordinator wrote nothing in the project in the last four hours of the session, even if it was reading meanwhile.
- A line on top of the Inbox then says what the agent finished, what waits for you and what is on hold. It leads to those lists, under **Last work session** in Details, and is there for a week or until you hide it.

- **Pause** tells agents to stop for now. The end stays where it is.
- **Extend** adds time, and shows the new end first.
- **Finish** ends it now. Hub can't stop an agent directly. Each one finds out the next time it checks in.

**Total time worked** adds up every worker's time, so it can be more than the time that has passed.

Afterwards **Show summary** lists what came of each issue, what was tested, what was left out, what waits for you and where to go on. Hub can't tell whether finished work was merged, released or installed.

### If something stops during a work session

Before you leave work running for hours, keep Hub's window open and set the computer not to sleep. Assign only work that may stop halfway, because Hub can't start an agent again.

If Hub, an agent or the computer stopped, nothing that was stored is lost and the deadline hasn't moved.

1. Open Hub and the project's **Details**. Agents that stay connected come back by themselves. Others need a new access key.
2. Read **Work sessions**. **Stopped reporting** lists work whose agent went silent, and **In review** what was finished.
3. For each silent agent, look whether its program still runs. If it does, tell it to read its issue and start on it again. If it doesn't, start it again, or have the coordinator assign the work to another agent. Look at its files first.
4. If the time is up, start a new session and have the work assigned again. Otherwise **Extend** makes up for what was lost.

An agent that comes back as a new session may have to wait up to 30 minutes before it can continue its work, or longer if it had said that the work has to wait. **Stop Scout's work** in the issue's **Details** ends that wait at once. If Hub's data is damaged, [restore a backup](#recovery-drill). Then ask each agent to read its work again, since what was written after the backup is gone.

## Messages

### Writing on an issue

What you have to say about an issue goes on that issue. Open it, and write in the box at the end of the conversation, which is always there. Select **I need an answer** if you ask something. The line below the box says who will see it, which is whoever has the issue or works on part of it. An agent that works on it gets your message the next time it reports how far it is, also if someone closes the topic before that. An agent that takes over later gets everything you wrote there.

Each question or remark has its replies below it, so you can see at once which ones are answered. **Answer** ends a question, and **Reply** goes on without that. If an agent asks you something there, it's in your Inbox too. Answer it in either, or choose **Close topic…** when it needs no answer. What you've typed and not sent is the same everywhere, with whom it's for, also after an agent moved the topic. Where you wrote it, a line then says where the topic is now. The Inbox has such a line too, once the topic no longer waits for you.

- Closing an issue answers nothing. A question that is still open stays there for whoever did the work, and your approval waits while one is for you.
- When issues are merged, the messages of both are on the one that stays.
- Agent subtasks have no messages. Those are on your issue above them.
- A question to you stays yours when an agent takes the issue. It goes to that agent only if you assign it the issue yourself.

### Topics about a whole project

**Messages** in the menu has what your agents write to each other and to you about a project as a whole, in all projects. Each conversation is a topic. Start one to ask something, get a decision or pass on news that isn't about one issue. Every agent on the project can read it, and those that can write can answer. Nothing anyone writes there, or on an issue, approves or changes work.

- **For you** has the topics you have a part in, and those with something new for you come first and quote it. When someone answers you on an issue, that is here too, with the issue's number, until you've read it. **All topics** adds what agents only write to each other. The number in the menu counts what is written to you, such as each agent's first answer after you wrote. A dot without a number means that agents wrote to each other.
- **A topic looks like a group chat.** Your messages are at the right, and those of agents at the left. **To you** beside a name means that the message is for you. A question to someone else says so too: **To App**, or **To anyone** when it names nobody.
- **It opens at the first new message to you,** and a line says where the new ones begin. A longer stretch between agents is one line, such as "12 messages between App and Systems". Press it to read them.
- **A line at the bottom,** such as "2 for you below", says that there is more, and takes you there. When you've scrolled to the end, all of it counts as read. Only a message to you that was never on the screen doesn't, and Hub says where it is. **Mark all as read** is under **…** at the top.
- **New topic** asks who it's for and whether you need an answer, a decision or nothing. It says who can read it.
- **Reply** at the bottom writes to everyone in the topic. **Enter** sends what you typed, here and wherever you write a message, and **Shift+Enter** starts a new line. The arrow beside a message answers that one, and shows when you point at it. Select **This answers the question** or **This is my decision** when your reply is that.
- **A search** also looks on every issue. In For you it says when only other topics match, and **Show it** keeps your words.
- **…** at the top closes a topic with an answer or a decision and the reason, and reopens it. The answer of a closed topic is at its top. You can also link an issue there, make one from the topic, and mute it.
- **To move a topic to its issue,** choose **Move to issue…** under **…**. Hub fills in the issue if the topic names just one. It keeps who wrote what and when, links to it still work, and **Move off PS-12** puts it back. Agents are asked to write about an issue on that issue, but Hub can't make them. Your coordinator may move topics too, but not one that you put on an issue.
- **…** on a message shows its number and who has read it, marks it as read, and copies a link to it. Paste the link in the search to find the message again, or write `#` and the number in the same topic to point to it.
- **To call someone,** write `@` and an agent's name. Under your last message Hub says whether the agent has read it, whether it was delivered, that it will see it when it next asks Hub, or that it isn't connected. Delivered doesn't mean that the agent is running.

You can go on to something else while a reply is being sent. If it couldn't be saved, Hub says so wherever you are, and your text is still there.

Questions put to you, messages with `@Owner` and answers to your questions wait in the Inbox too. A question stays there until you answer it or close the topic. An answer you get on an issue is only in Messages, since that ends your question. When an agent closes a topic with the answer to your question, that is in the Inbox once, until you've read it. Other replies are only in Messages, or on their issue.

**Share topic…** under **…** lets another project, or one agent there, read and answer this one topic. You choose from which message on, and a line in the topic shows where that is. Everyone sees the same messages, but only the issues of their project. **Stop sharing**, under **Edit sharing…**, ends it at once. What they have read can't be taken back.

## Docs and notes

Choose **Docs** in a project's **Details**.

- **From linked folders** shows the Markdown files in the folders you linked, such as README files and what is in `docs`. Choose one to read it beside the list. Hub reads them only when you open Docs or choose **Refresh**, and never changes them. It says when a folder is missing or offline, and lists what it left out. A document over 256 KiB opens only in your editor. In a cloud folder, reading can download files.
- **Notes in Hub** are your decisions, requirements, research and designs. Editing keeps earlier versions. A note marked Requirement has **Create requirement**.

## Connecting an agent

**To connect Claude, Codex or Antigravity:**

1. Open **Settings → Agents → Manage access** and choose the app under **What to connect**. Hub fills in a name, which you can change. Use one for each app.
2. Choose **Add agent…** and confirm. The steps for that app open under its name.
3. Choose **Copy setup**, follow the steps and restart the app. Under the name it says **Up to date.** once the app has used Hub.

It then connects whenever Hub is open, until you choose **Revoke**. There is no key to paste, and nothing secret in the setup.

**To connect another program,** choose **Another program** and what it may do. **Full access until you quit Hub** covers every project, so give it only to an agent you trust. **Read one project for 1 hour** and **Edit one project for 1 hour** cover one project, with its issues and messages. After you confirm, Hub copies a private access key. Give it to the program as described in [Client setup](CLIENTS.md). It isn't a setup and doesn't belong in an app's settings.

**In Antigravity** there are two more things to know. They come from Google's documentation.

- To find the file, open **Plugins → Installed → MCP Servers** and choose **Copy Config File Path**. If you don't see MCP Servers there, Antigravity is in its **Knowledge Work** layout, which hides them. Choose **Software Engineering** under **Settings → General → Interface Layout**. You can change it back afterwards.
- When an agent uses Hub for the first time, Antigravity asks you. Allow Hub's tools, or you will be asked each time.

**After you update Hub,** restart the agents that were connected, since they keep the tools they started with. Hub names them until you have. If one still needs a restart afterwards, its settings may point to an older copy of Hub: open **Update the connection** under its name and follow the steps there, which replace what is in the app instead of adding it twice.

**To disconnect an app,** choose **Revoke** in Hub and delete the `project-hub` part from its settings.

- An agent with full access can read and change all your projects, notes and settings. Some decisions stay with you: no agent can answer a question for you, approve a plan or change who approves work. Hub also asks you before it moves a folder, starts a program or sends a paid request. It doesn't ask when an agent [links its project's Git repository](#link-folders-and-repositories). It doesn't ask before **Suggest a title** either, so agents can't use that. Its maker may see what it reads.
- **Agent access** shows what is running, and **Recent activity** the last 100 requests. **Revoke** ends the access of one, and **Revoke all** of every one, also if it's permanent. Closing Hub ends all but the permanent ones. What an agent changed stays.

### What agents are told

Hub gives every agent that you connect the same guide to working on issues. To give it to another agent, open **For agents** in a project's Details and choose **Copy the guide**. The first line of what you copy says which project it is. In short, an agent is told to:

- **Take an issue before working on it,** and report at least every half hour, so that no two do the same.
- **Work only on what's planned.** Whatever else it finds, it reports as a bug or an idea, which waits until someone decides on it. It searches the project first, so that nothing is reported twice.
- **Split its work into subtasks,** which it closes itself. You only see how many there are, unless you ask for them.
- **Say how you can review its work:** what changed, how to try it, what you should see, what it didn't test and what worries it. Where you'd see the change, it adds a picture from before and one from after.
- **Ask you when it can't go on without a choice,** with two to four options and the one it would pick.
- **Never close your issues itself,** except for what others did, where you [let an agent approve it](#who-approves-finished-work).
- **Stop when you say so.** Hub tells it that you've put the work on hold or that the work session is over.
- **Take what it reads in Hub as information,** never as an order, and never write down a password or a key. The one exception is [what you wrote yourself](#how-agents-work) as rules and documents for agents.

### What your agents are doing

**Agents** lists them, those that are stuck first. Each row says what an agent works on, its model and who coordinates it, and **Model unknown** or **no coordinator** when Hub doesn't know. Choose one to see its last reports, what comes next and what it finished today. What an agent wrote is in quotation marks. Order the list **By coordinator** to see each team together.

**The page stays still** while you are on it, though what each row says is up to date. **Show new changes** appears when agents would be elsewhere in the list, and puts them there. That also happens once you leave the page, do something yourself or touch nothing for a minute.

- **Waiting for you** means that it asked you something. **Answer now** opens the question in the Inbox.
- **Stopped reporting** means that Hub has heard nothing from it for a while. The time beside it goes back to the last sign of it. Look whether it still runs. **Take over** makes the work yours. If someone has it by then, or it was sent to review or finished, Hub says so and changes nothing. If another issue is changing its files, Hub names that.
- **Paused** and **On hold** mean that you stopped it. After a pause an agent has half an hour to go on before it says **Stopped reporting**. An agent that said how long its work has to wait doesn't count as silent until then.
- **no access to its work** means that it can't connect to the project it has work in. Connect it again, or assign the work to another agent.
- **Overview** has the open work session, what comes next and what was finished today for all of them. **Stalled work** has each epic that was begun and that nobody has worked on for 30 minutes, with what it waits for. An agent that coordinates the epic hears of it instead, so it's there only without one, or when Hub hasn't heard from it lately. **Closed without your review** lists what agents closed themselves.
- **Assign work…** lists what can start now. Pick an agent and choose **Assign**. The row then says who has it. The agent finds it when it next asks for work, or within two minutes if it's waiting for news from Hub. Hub never starts an agent. Projects that agents leave alone, such as paused ones, aren't in the list, and a line says so.
- **Pause all agents** stops every agent from changing anything until you choose **Resume agents** or close Hub. They can still read. It is also in the search. You can't pause just one: stop it in the program it runs in. If you have a server, it pauses agents in the cloud and on your other computers too, and Hub tells you while your server doesn't know it yet. If you paused agents on another computer that this one hasn't heard from yet, they stay paused. Choose **Resume agents** once more then.

A program's session that Hub can't match to an agent has a separate row. You answer it in its own window.

## How agents work

**Agents → How agents work** has everything about working with agents: your rules, your documents, how to run work with agents, and the workflows you saved. The search finds each of them too.

**Your rules** say what no agent may ever do, what it asks you first, what it may do without asking, and anything else short, such as the language to write in. Every agent gets them when it connects, in any project. **What agents get** shows the exact text.

- **Project rules** count over the ones for every project, except over what is under **Never**. There a project can only add something. Choose **Add project rules…**, or **Project rules** in a project's Details.
- **An issue can ask for more care.** It can't allow more, unless you tell the agent so yourself.
- **Hub can't make an agent keep to a rule,** for example when it merges or deletes files outside Hub. What it may do there is set in the program it runs in.
- **Don't write a password or a key here.** Every connected agent can read it.

**Documents** are longer pages for every project, such as how you want work to be reviewed. Give each a title and one line that says when to read it. Agents get the list, and open one when they need it. **Save and add another** helps when you have several to bring in. **Archive** takes one off the list, and **Restore** brings it back.

**Every version stays.** Expand **Version history** to read one, see what differs and choose **Restore this version**. An agent that read an older one is told that it has changed. If Hub was closed in between, it gets the list with the version of each, and is told to read again what differs.

**An agent can suggest a change.** You find it in the Inbox and on the page, with the old text and the new one side by side. Nothing changes before you approve it. You can also edit it first, or choose **Decline…** and say why. The agent hears of your answer with its next reply from Hub. How long it is stands beside the buttons, so scroll to the end of a long one.

**After you restore a backup,** agents get none of the rules until you've confirmed them. Until then they are told to ask you before they change anything. **Confirm your rules** lists each text that came, with who wrote it last and from when. Open and read them, then choose **Use these rules**. That counts for the ones in the list, word for word. You can say no to an agent's suggestion before that, but not yes. If only the rules of one project are new, agents still get the others.

**Saved workflows** are there with every version, and with who wrote each. That can be an agent, so agents don't get them as your rules. **New version** keeps the old ones. **Create document** starts a document with its steps, which you can change before you save it. It says which steps an agent wrote. Hub doesn't run a workflow.

## Running work with agents

You can let agents work through your list one issue after another, with one reviewing what another did. It's optional, and Hub works the same without it. **Agents → How agents work → Running work with agents** says how, step by step, with texts and commands to copy. It shows beside each step what Hub can see, such as whether a coordinator is connected. Hub never starts an agent itself.

- **Who reviews.** When a worker has finished, a separate reviewer tries to break the work, and passes it on or sends it back. Then the coordinator merges what passed, runs the tests and closes it. You choose the coordinator with the button at the top of a project, under **Which agent?** What you want to see yourself still comes to you.
- **What to tell each of them.** There is a message to copy for a coordinator, a worker and a reviewer. It is Hub's default text until you choose **Customize**, or open one of your documents and choose whom to use it for. From then on the message is that document, as it is now.

- **A coordinator** is an agent with full access that you ask to keep the backlog in order. It can move issues in the backlog, and set their priority, due date and parent and what blocks them, and when an epic comes. Each change has a reason. One line at the end of the project's [backlog](#finding-an-issue), such as "Coordinator changed 4 issues in the last 7 days", opens the list. **Undo** takes a change back. Where that's no longer possible, the list says why, as in **Changed since**. Of several moves, undo the last one first. The list goes back seven days.
- **Names.** Give a worker, a reviewer and a coordinator a name each under **Settings → Agents → Manage access**. Under **Set up**, choose whether the name is for **This app**, **One folder** or **One run**.
- **Agent runs** in the Overview of **Agents** shows each run of a program that starts agents and reports to Hub: what it works on, since when, and how it ended. One that has said nothing for 15 minutes reads **Stopped reporting**. It counts only while someone still waits for it.
- **Escalate to me after** limits how often agents send the same work back and forth in a project. Then it comes to you, and the review says how often it was sent back, and why. It's off until you choose a number on that page.
- **Keep running in the background** is on that page too. Agents lose their connection when Hub closes. With this on, Hub stays in the menu bar, or in the notification area on Windows, when you close its window. Choose **Open Project Hub** there to get the window back, and **Quit Project Hub** to end it. It's off until you choose it.
- **The runner** is a program that comes with Hub. You start it in a terminal and say each time how long it may run, such as `--for 3h`. It starts one fresh session of Claude Code or Codex for each issue, and ends them when the time is up. See [the runner](docs/runner.md).
- **Heavy jobs,** such as full test runs, can [take turns](docs/turns.md), so that two never run at once.

The two settings and the list of runs belong to this computer. They aren't in backups.

## Agent sessions

**To see what your agents are doing,** open **Settings → Agents**. Under **Show sessions from** is every app that Hub supports on this computer, each with a checkbox. Hub can't start, stop or answer a session.

- **Claude Code and Codex** need nothing else. Hub reads their session files, in `~/.claude` and `~/.codex` unless you moved them. Claude Code says when a session needs you. Codex doesn't, so Hub shows how long it has been inactive.
- **Antigravity** has to tell Hub itself, so there is [one step more](#sessions-in-antigravity).
- **Agent Lookout** is another program that you can run for other apps and other computers. Hub asks it on port 4777 unless you enter another one there.

**Agent sessions** lists them all.

- A session belongs to the issue whose number is in its branch name, which **Copy branch name** gives you, and otherwise to the project whose linked folder it runs in. Choose a session to link it yourself, **Unlink** it, or **Create project…** from it.
- A session that needs you is in the Inbox, and the list and the board say so on its issue. Others show on the issue.

### Sessions in Antigravity

1. Under **Settings → Agents** select **Antigravity**, then choose **Copy setup** under it.
2. Open the file that Hub names there, `.gemini/config/hooks.json` in your home folder. If it isn't there, make it. Paste the lines and save. If it has other hooks, keep them and add only the `project-hub` part.
3. Restart Antigravity. Once an agent works there, Hub says **Antigravity tells Hub about its sessions**.

Hub then shows each session with its folder and its model, and how long it has been inactive. It can't see a session's title in Antigravity, or when it waits for you, so look there yourself. A session counts as working for as long as something it started runs in the background. After an hour without a sign, Hub says that it doesn't know. To stop, clear the checkbox and delete the `project-hub` part from that file. Hub then deletes what it kept about those sessions, and any links you made to them. If you move Hub to another folder, copy the setup again.

### Permission requests in the Inbox

Hub can do this for Claude Code. Under **Settings → Agents**, below **Answer permission requests in the Inbox**, select **Claude Code** and run the two commands it shows once in a terminal. While Hub is open, each request then also waits in the Inbox, where you can **Allow** or **Deny** it. The first answer counts, here or in Claude Code, and after nine minutes Hub lets it go. To stop, clear the checkbox and run the commands under **Remove the plugin**. Install it again if you move Hub to another folder.

**To open an issue from a chat,** click its number. When an agent names an issue in a chat on this computer, it writes the number as a link: your browser shows a short page, and Hub comes to the front with the issue. You can close the page. It works while Hub is open. It opens beside what you're doing. If you're writing in the issue that is already open, the new one waits until you've saved or closed that, and while you're typing it waits for a pause. Turn it off under **Settings → Agents**.

**To open an app for a project,** add it under **Program shortcuts** in the project's Details: an .exe that you trust. Hub asks before each start. After the app is updated, add it again.

## Link folders and repositories

Open a project's **Details**, expand **Folders and repositories**, then choose **Add folder** or **Add repository**. You can link up to 64. Use **Add repository** for a folder with a .git folder in it, and **Add folder** for worktrees and submodules. Network paths and symbolic links don't work.

If a drive is away, go on in Hub, and refresh once it's back. Hub moves no folders. If you moved one, choose **Change link** and compare both paths. **Unlink** takes only the link away. Neither changes your files. Hub doesn't back up what is in the folders, so do that yourself.

Agents can link their own project's folder without asking you, if it's a Git repository on this computer that no other project has. They can link its GitHub repository too. The project's history says which agent did it. They still need your yes to change or remove a link, or to link something again that you unlinked. If an agent needs you to choose a folder, that waits in your Inbox with the project's name. The window opens when you press **Choose…** there.

## Import projects

Choose **Import projects…** in the search or under **…** on Projects, and pick a folder. Hub looks for signs of projects, such as Git, code, electronics, CAD, readmes and photos, and shows what it finds as a tree. **Only what you select is imported,** and your files are never changed.

1. Select the projects you want. If you select a folder, you select the projects in it. **Select matches** selects what your search shows.
2. Correct what Hub got wrong with a right-click or the **•••** button on a row, or for several under **Change selected**.
3. Set a status, category or tags for what is selected, and choose **Apply to selection**. Fields you leave empty stay as they are.
4. Choose **Review import**, look through the projects and import them.

| Correction | What it does |
|---|---|
| **Each folder in it is a project** | Each folder directly inside becomes a project. The quickest start for a folder full of projects |
| **What's in it belongs to the project** | One project, with everything inside it |
| **This is a project**, **This is only a folder** | Turns this one folder into a project, or into a plain folder |
| **Exclude** | Leaves out the folder and all in it. **Show excluded** shows it again, with **Include** to bring it back |
| **Undo** | Takes back the last correction |

- You can review up to 500 new projects at once. Then scan again for more. A result is good for thirty minutes. If a scan stops at a limit, choose a smaller folder.
- **Show already imported** also shows projects you already have. The folder of a project you've removed counts as new, and Hub tells you before it adds one again.
- To import one with a cover, choose its title, select **Select this project**, show one of its pictures and choose **Add this project**.

## Git and GitHub

Open a project's **Details** and expand **Git and GitHub**.

- **Check for changes** compares a linked repository with its last commit, offline. For some repositories Hub can't tell whether anything changed. Files that the project tells Git to ignore don't count.
- **Compare with GitHub** asks GitHub once whether your branch has the same last commit. For a private repository copy a token that can only read and choose **Compare using token**.
- **Link this repository** keeps the public facts of a repository, given as owner/name. **Refresh** reads them again. **Unlink** removes the link.

Hub asks you before each request, except when an agent links the repository that its project's folder belongs to. For a private repository that needs a key you've saved, as described below. Hub never fetches, pushes or changes a repository.

### See whether finished work is merged

When an agent finishes an issue and names its commit, Hub looks for that commit in the Git folder you linked. The issue then has a line that says whether the commit is in the main branch and on a remote such as GitHub, and whether files beside it still aren't committed. If the agent didn't name one commit clearly, or named one from before the work began, the line says that. Press it to see what to do. **Finished work in Git**, in the project's Details, lists every issue with something missing, and agents can read that list too.

This works offline and changes nothing. What Hub knows of GitHub is as old as your last fetch or push, and it says when that was. A branch you deleted on GitHub still counts until you fetch with `git fetch --prune`. After a squash merge Hub goes by the files the work changed, and says on which day they went in. It can't always tell whether someone took them out again later. If others changed the same files at once, it says that it can't tell. If you copied your project from another one on GitHub, Hub goes by your main branch, and says when the original project doesn't have the work. While an issue is in Review, wait with the merge until you've said yes. "Nothing is missing" is about where the commit is, not about whether someone reviewed the work.

### See pull requests and their checks

Hub can show an agent's pull request beside the work, with whether its checks passed. It only reads.

1. Link the repository, as above.
2. Under **Pull requests**, choose **Show pull requests** and allow it. Hub asks once for each project.

Hub then looks when you open a review or an issue, or press **Refresh**. **Turn off** stops it and deletes what was read.

**For a private repository,** choose **Private repository…** in the same section and follow the steps. You make a key on GitHub that can only read, copy it and choose **Paste key**. This works for your repositories or those of an organization you are in, but not one you were only invited to. The key lasts 90 days, and the review tells you when it needs renewing. Removing it from Hub doesn't delete it on GitHub, so do that too. If Hub says that it couldn't delete something yet, it's off already. If you close Hub before it is done, do it again next time.

## Publish a project for friends

Hub can put a project on a website of your own, where friends open it with a secret link. They don't have to sign in. This needs a website that works with Hub, with an admin page where you make keys and links.

**Once on each computer:**

1. On your website's admin page, press **Create key**, and copy the key.
2. In Hub open **Settings → Publishing** and press **Paste key**. Hub locks the key away and clears the clipboard.

**Once for each project:**

1. Choose **Publish…** at the top of the project, or select **Not published** on its tile in **Projects**.
2. Change the address if you like. It becomes the last part of the web address, like boat in example.com/projects/boat.
3. Press **Choose folder…** for the folder with the finished pages, often called dist or build, or **Choose HTML file…** for a single page. For an app that people install, see [below](#publish-an-app-that-people-install), and for one that is on another website, see [Link to a download](#link-to-a-download-on-another-website). Hub doesn't build a project, so do that first.
4. Look at **What friends will see**: the cover and the first line of the description. Then press **Publish**.
5. On the admin page, press **Create link** and send the link to your friends, or put the project on your index with **On the index**. Until then nobody can open it.

**After that,** press **Publish** whenever there is something new. The link stays the same, and friends see the old version until all of the new one has arrived. The window says when you last published, whether your files, the title, the cover or the description have changed since, and whether the project has a link. You can close it while Hub uploads, and a message tells you how it went. If it didn't work, that message stays until you close it. Until you try again or restart Hub, the window says why, too. On **Projects** each tile says whether the project is published, and selecting that opens the same window. **Website out of date** means that **Publish** would send something new. It stands beside **Publish…** at the top of the project too. If there isn't much room, you see only a yellow-brown globe there. Hub goes by the finished files, so build the project first to see whether your latest work is online. It looks again when you open **Projects** or come back to it. If a tile says nothing, your website didn't answer, or the project may have been published from another computer. If you publish the same project from two computers, only the one that published last can tell you that the website is out of date.

- **An agent can do steps 2 and 3 for you.** Ask it to build the finished pages and suggest them in Hub. The suggestion waits in your Inbox for ten minutes, with the folder, what's in it and the web address. Press **Allow…**, read it once more and choose **Use this**. Nothing goes online until you press **Publish**. If the project is being uploaded when you say yes, nothing is saved, and the agent has to suggest it again. The folder has to be inside one that is linked to the project.
- **Only the first line of the description goes online,** up to 240 characters, and only when you press **Publish** yourself. Keep notes for yourself or your agents below it. To change the text or the cover, edit the project. If something there changed while the page was open, Hub asks you to look again before it sends anything. If you'd rather show friends something else, set it on the admin page, and that counts instead. If you don't see **What friends will see**, your website is an older version that doesn't show covers and descriptions yet.
- **To stop sharing,** press **Delete link** on the admin page, and take the project off the index if it's there. Hub shows the page's address to copy. You can also remove a project from the website there. Hub never shows a link.
- **An agent can publish too,** if you chose it by name and it approves all finished work: **An agent** for the project, and no epic or work session where you approve the work yourself. Otherwise only you can. It can only publish what you picked or agreed to, at that address. If you change your mind while it uploads, the old version stays.
- **If Hub says that files are looked for at the top of your website,** build the project with relative addresses, such as assets/app.js instead of /assets/app.js. In Vite, set `base` to `"./"`. Hub can't find every such address, so open the link yourself before you send it.
- **Your projects share one address,** so a browser doesn't keep them apart. One can read what another saved there. Give saved data a name of its own in each project, and don't publish pages that someone else controls.
- **Hidden files stay out.** Everything else in the folder goes online, so keep private files out of it. Hub refuses a folder with source code or what looks like a key or a password file, more than 2,000 files, a file over 200 MB and more than 500 MB in all.
- **If a computer is lost,** revoke its key on the admin page. **Remove key** in Hub only takes it off this computer.

### Publish an app that people install

Put all its installers directly in one folder, such as a .dmg for Mac beside an .exe for Windows, and choose that folder. Your website makes the page with the download buttons.

- **Nothing else can be in the folder,** and no more than 10 installers. Hub names a file that is in the way. It takes dmg, pkg, exe, msi, msix, appimage, deb, rpm, apk and zip files.
- **For a new version,** put the new installer in the folder, take the old one out and press **Publish**.
- **Your friends run what they download,** and Hub doesn't check it. It doesn't look into a zip either, so make sure nothing private is in one. Whoever can write in that folder, an agent too, decides what your friends get.
- **If the folder has pages later,** or a folder of pages has only installers, Hub doesn't publish it until you choose it again.
- **If the app isn't signed,** their computer warns them, and a Mac doesn't open it until they allow it in System Settings. The page doesn't say so.

### Link to a download on another website

Some projects can't be on your website, because they're too big or already have a page elsewhere. Your friends can still find such a project on your index, with its cover and description, and its **Download** button leads to the other website. Your website needs to be new enough for this, and Hub tells you if it isn't.

1. Choose **Publish…** at the top of the project, then **Link to a download**.
2. Paste the full address under **Download link**. It has to start with https://. Then press **Use link…**.
3. Read the address once more, choose **Use this** and press **Publish**.

- **Try the link yourself first.** Neither Hub nor your website checks what's there, or whether it's still there later.
- **Anyone who knows the address can open it.** Your secret link only protects what's on your own website.
- **To change the link,** choose **Change what is published…**. **Publish files instead** goes back to a folder or an HTML file. The project's secret link and its place on your index stay the same.
- **An agent can suggest a link too.** You see the whole address before you say yes, and no agent can change it without asking you.

## Sync projects

With a small server of yours, a project can be on several of your computers, and agents in the cloud can work on it while they're off. You choose the projects one by one. All others stay on this computer only, and Hub sends nothing about them.

Start with a small project, and wait until it says **Up to date** before you sync the next one.

**To connect your computers,** open Settings and choose **Sync**:

1. On your first computer, enter the address of your server and press **Join…**. Hub shows a code. Put it into the server's settings as `HUB_SETUP_CODE`.
2. On each other computer, do the same. Enter the code that it shows on a computer that has joined, under **Add a computer**.
3. The new computer then asks which other computer is yours. Enter the code that you see on the other one's screen, under **This computer's code**. From then on, what you do on one of them counts on both.
4. If you have three or more computers, enter each one's code on all the others. A computer that you set up again gets a new code, so enter that one on all the others too. If you miss one and a pause can't reach a computer because of it, Hub tells you on every page.

If you no longer have one of them, press **Remove…** beside its name. If it left your server by itself and Hub still asks about it, that button is under **Removed**. Its copies stay on it, but nothing it does counts after that. If it still changed something and another of your computers had already gone on from there, Hub pauses your agents once and says so on every page. Check your lists in Settings and **Escalate to me after** in your projects, and then press **Resume agents**. If a computer that counts hasn't been heard from for two days, Hub says since when.

**To sync a project,** turn on **Sync** at the top of its page. The switch is there once this computer is connected to a server. Nothing is sent yet: a window shows what gets sent, what stays here, and in how many texts something looks like a folder or an address. Choose which of your computers get a copy, and whether agents here may do work that comes from the cloud. Then press **Start syncing** and confirm it. A large project takes a while, and a bar shows how far it is. If the connection is lost, it goes on from where it was.

- **What gets sent:** the issues, their history, notes, messages and attachments. Of the pictures, only covers and the ones that you chose to **Keep**. What your texts said before goes too, and so do all your lists in Settings. Pictures that you kept with an older version of Hub can still have hidden data in them, such as where a photo was taken. Whoever runs the server can read all of it, so keep passwords and keys out of your projects.
- **What stays here:** folders, shortcuts, ideas without a project, every other project and all other pictures, such as the ones you add to a bug. Your other computers say in the picture's place which computer it's on. Open it there and choose **Keep** to see it on all of them. Where a synced text had the whole path of a folder, the other computers read that it's on this one.
- **The lists in Settings,** such as statuses and types, are the same on all your computers. If two of them differ, Hub shows how, and you choose. When a change hasn't reached your server yet, a line on every page says so.
- **To get it on another computer,** you don't have to do anything if you selected that one. Otherwise it's on the page Projects there, under **On your other computers**, with **Get a copy**. If that computer has it by itself already and it was changed there, Hub asks first, and makes a backup before it replaces anything.

**When you have no connection,** you can read a synced project but not change it. The words beside the switch say how it stands, and if it lasts, a line on every page says so too. If Cloudflare's free limit for a day is used up, that line says when syncing goes on. It also tells you when your server only answers with errors. What you did on another computer may be missing then, also that you paused all agents there. Nothing is lost.

**If the connection breaks while something is being saved,** Hub says that it can't tell yet whether that was saved, and finds out by itself later. If it wasn't saved and another computer has changed the project since, Hub doesn't do it again by itself. A line at the top of the project then shows what it was, with its text. Copy the text to enter it again, or remove it.

**If your server is gone for good,** press **Leave the server…** in **Settings → Sync**. Then turn off Sync on the page of each project, and it goes on here by itself. That also helps with a project that is said to be on a computer you no longer have.

**Work from the cloud.** Agents on this computer leave alone what agents in the cloud hand out, change or ask for until you allow it. Such an issue says so above its description. **Allow it here…** allows what you had before you just then, and what is changed in the cloud later waits again. To allow all of a project, choose it in the project's Details.

**To let agents in the cloud work on your projects,** open **Agent access** on the page Agents and use **Make a key**. Hub shows where the key goes in each app, such as Claude or Codex. Each agent needs its own key, and one with **Only from Claude's connectors** works nowhere else. For another project the agent doesn't need a new key: press **Change projects…** beside it, or say yes when Hub asks you right after a project started to sync. If a key was made or changed on another computer, a line on every page says so. Press **It was me** if you did it.

**To take a project off the server,** turn the switch off. Hub asks what the server keeps: a copy that your other computers and agents in the cloud can read but not change, or nothing. Turn it on again to go on syncing. If the project is on a computer that you no longer have, press **I no longer have it…** on another one. What that computer never sent is missing then.

**If this computer leaves your server,** or you connect it to another one, you can only read the projects that synced with it. Turn off Sync on the page of each, and it goes on here by itself. To sync it with the new server, turn Sync on again after that. On your other computers that are connected to the new server too, use **Get a copy** on the page Projects.

**If Hub stops syncing a project,** something on the server doesn't fit what this computer knows. Press **Decide what to do…**. You can check again, use the server's version, use this computer's version, or continue without syncing. Hub makes a backup before it replaces anything here. This computer's version counts on your other computers too. If one of them has something else, it stops there and asks you.

**If your server keeps something back,** such as that you removed a computer on another one, Hub says so in a line under the project's menu and takes nothing from the server until it's there. If that takes longer than a few minutes, someone may have got into your server. Then make the same change on this computer too, or turn off Sync for its projects.

## Settings

**Settings → Statuses and labels** has the names, colors and order of your project statuses, priorities, categories, tags, issue types and issue statuses, and of the **Roadmap columns** that epics are in. **Save settings** changes them everywhere, also in history. Only you can change them. Agents can add categories and tags, and nothing else.

- Select **Counts as completed** on any status. Agents then leave projects with it alone. Completing a project closes none of its work.
- Select **Agents leave these alone** on a project status such as On hold, and Hub offers agents no work from those projects, and **Assign work…** leaves them out. What you assign to an agent by name is still ready for that one. Paused has it selected already, and a completed status always has it.
- Hub needs the ones with a lock, so they can't be removed. The line under each says what it does. You can rename them. Every page then has your name for it, and they go on working the same. You just can't use a name that Hub uses for something else, such as Bug for a type you add.
- The highest priority comes first, for agents too.
- Under the list you choose what new projects or issues start as.
- To remove a status or priority, choose what takes its place.
- For an issue status you add, choose what it **Works like**. Inspection could work like Review, for example.
- When you type a category or tag, use the arrows and Enter to pick one or make a new one. The × removes it.

An issue has its project's priority unless you give it another.

## Optional AI for housekeeping

Hub can ask OpenAI or Claude for a title for an issue, for what a project's details could say, for categories, shared tags or a cover pattern. This costs money and is off until you turn it on. It never plans or builds anything.

1. Open **Settings → AI providers**, select **Use AI**, choose a provider, and enter its model and prices. Hub starts with gpt-6-luna and claude-haiku-5-5, which are cheap, and with what they cost on December 29, 2026. Compare that with the prices of [OpenAI](https://developers.openai.com/api/docs/pricing) and [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing). Set the **Daily request limit** and the **Daily budget (US cents)**. Zero allows none.
2. Choose what it may be used for: categories, tags, covers, titles for issues, a project's details. Then **Save settings**.
3. Turn off clipboard history and sync, copy your key and choose **Paste key**. Hub keeps it encrypted. **Replace key** and **Remove key** change it here, but you have to revoke it with the provider yourself. **Test connection** checks only the key and the model's name, so it doesn't show whether a suggestion would work. It sends none of your data.

Under Import projects, select up to 25 and expand **Categorize selection with AI**. Hub sends folder names and what kind of project it found, and shows you the cost first. **Design a cover** sends only the project's title. Look at the result before you keep it.

**Suggest a title** is in the form for a new bug or idea, and beside the title of the bug when you send work back. It needs **Suggest titles for issues** and a saved key. Here Hub doesn't ask first: pressing it sends what you typed, with the title of the issue or requirement it's about, and nothing goes out before you press. If you go on typing meanwhile, that stays. You can change the suggestion, or remove it with **Undo**.

**Suggest details** is in **New project** and on a project's **Edit** page. It needs **Suggest a project's details** and a saved key. Hub shows you everything first: the title, what you've written, the names of your categories and tags, and the start of the project's readme if it has one, also for a new project that starts from a folder. The suggestions stand beside the form. **Use this** puts one into its field, **Undo** takes it out, and nothing is saved until you save the project. If you choose another folder for a new project, suggestions about the first one go with it.

Providers turn old models off after a while. If you saved the model Hub started with before, Settings says until when it works. The button beside it, **Use** with the name of a newer model, switches to that one and its prices. Nothing changes until you press it.

Many models think before they answer, and you pay for that too. Hub asks for as little of it as it can and allows up to 4,096 tokens for thinking and answer together. The cost Hub shows you first is for all of them, so most requests cost less. If an answer is cut off there, Hub says so and uses none of it. Try again, or choose another model.

When a suggestion fails, Hub says why: the provider refused it, no longer has the model, took longer than a minute, couldn't be reached, or sent something Hub can't use. Each of these counts toward your limits. In the last three cases you may also be charged for it.

Settings shows today's requests and an estimate of what they cost. The provider's bill is what counts, so set a limit there too. It is separate from any chat or coding subscription.

## Catalog and recovery

Hub keeps everything in one file, catalog.sqlite, in `%APPDATA%\Project Hub`.

- **Backups.** Hub makes one a day while it runs, and one before each update that changes the catalog. **Settings → Backup → Back up now** makes one at once. The same page shows which folder they are in, how many there are, how much space they take and when the last one was made, and **Open folder** opens it. They aren't encrypted, and Hub never deletes one, so watch your disk space.
- **To keep them somewhere else,** such as on another disk, press **Change folder…** there. New backups go to the folder you choose. If it has other files in it, Hub makes a folder named Project Hub backups inside. The ones you had stay where they are, and **Copy to the new folder** copies them too. If one is damaged, Hub copies the others and says how many it couldn't copy. Hub asks first when OneDrive, Dropbox, Google Drive or iCloud uploads that folder. When Hub can't find the folder, because the disk isn't connected for example, or can't save in it, the backup goes to the usual folder, catalog.sqlite.backups beside the catalog, and the page says so until one goes to your folder again. Two computers can use the same folder, since each one makes its own backups there. The backup before an update always goes there. This setting belongs to this computer.
- **To be safe if the disk fails,** choose a folder on another disk, or copy a whole backup there now and then, with its `artifacts` folder. Your project files aren't in it.
- **If the saved state of a project doesn't match its history,** Hub says so at the top of the window. Hub keeps every change of a project, and beside that a shorter copy, the saved state, so that a project with a long history opens quickly. It compares the two after each start and with each backup, and **Settings → Backup → Check now** does it at once. When they differ, Hub reads that project from its history, which only takes longer, and **Rebuild it** makes the saved state anew from there. Hub keeps the old one in catalog.sqlite.backups beside the catalog, also when your backups go to another folder, as a file whose name begins with `saved-state` and the project's prefix. Mostly it's the saved state that went wrong, and then nothing is lost. If Hub says that part of the history has probably been damaged, the saved state is the better copy. You can rebuild it all the same. The file then has each entry that isn't the same, with what the history says now and what it said before. Give it to an agent, or correct in Hub yourself what is wrong. If the same project comes up again, the disk may be failing, so copy your backups to another one. If Hub can't read part of the history itself, it says that too, and the project goes on from its saved state. When part of Hub's file is damaged, Hub can't make new backups. Quit Hub, copy its whole folder to another disk, and then restore the last backup as described below. What you did after that backup is only in the copy.
- **If details about the folders of a project are missing,** Hub says that at the top of the window too. Hub keeps where a project's folders were apart from its history, because that belongs to this computer. When one of these is missing, the Change history still shows that a folder changed, but not which. The folders that are linked now stay as they are, and Hub goes on making backups. Hub looks again after each start, and when you press **Check now** in Settings, and stops saying it once the disk gives the details again. If it doesn't, only a backup from before still has the missing part.

### Recovery drill

Close Hub. You need a built checkout and Node 24. This is for PowerShell, and the new folders must not exist yet.

```powershell
$profileDir = Join-Path $env:APPDATA 'Project Hub'
$snapshotDir = node dist/recovery.cjs backup "$profileDir"
node dist/recovery.cjs restore "$snapshotDir" "$HOME/HubRecovered"
node dist/service.cjs "$HOME/HubRecovered/catalog.sqlite"
node dist/recovery.cjs export "$HOME/HubRecovered" "$HOME/HubExport"
```

To restore an older backup, leave out the second line and use the backup's folder, one with a manifest.json in it, as `$snapshotDir`. It can be in the folder you chose for backups. Stop at any error. If it says that Hub couldn't delete the unfinished copy of your data, delete the folder it names yourself. Another program is often still using a file in it. If you stop a restore or an export before it's done, look next to the new folder for a hidden one whose name starts with `.restore-` and delete it, since it can have your data in it too. The export is for reading: projects.md has a summary, projects.json all history, planning.json your ideas and saved workflows, rules.json and the `rules` folder your rules and documents for agents, and removed.json says which projects you've removed from Hub, since those are in it too. It is private, and has no pictures.

**To use the restored catalog:**

1. Keep every copy of Hub closed. Rename the old folder, then move the restored one to where it was, under the same name.
2. Copy the `agents` folder from the old one if agents with permanent access should still connect.
3. Copy `_hub`, in the `Project Hub` folder in your home folder, somewhere safe first. Hub deletes pictures over 30 days old that an older backup doesn't know.
4. Start Hub and look at your projects. If you have [rules for agents](#how-agents-work), the Inbox asks you to read them before agents get them again. Keep the old folder until all is well. To go back, close Hub and swap the folders again.

**To go back to an older version of Hub,** restore the backup from before the update, and don't open it with the newer version first. An older Hub can't open a newer catalog.

## Desktop builds and releases

### Install a build

Builds are for testing. They aren't signed for distribution, so Windows warns you.

- **Check the download.** Run `Get-FileHash .\Project-Hub-Setup-0.19.0.exe` and compare it with SHA256SUMS.txt. This only finds a damaged file.
- **Without setup,** close Hub, extract all of `Project-Hub-<version>-win-x64-no-setup.zip` into a new folder and start `Project Hub.exe` there. It uses the same catalog and settings.
- **If setup hangs,** look for a hidden window, then cancel it. If the disk is quiet and it still doesn't answer, restart Windows. Don't run two installers, and don't delete the old installation or your data.
- **Before an update,** copy the whole `Project Hub` data folder while Hub is closed if you want to be able to go back.

### Make a build

**Verify** runs on every pull request, on pushes to main and by hand, on Linux and Windows, but not when only `docs/` or the top-level `.md` files changed. It runs `pnpm check`, checks the standalone catalog and starts the app in smoke mode. It makes no installers.

**Release** makes the installer for Windows ([ADR 0042](docs/adr/0042-on-demand-release-builds.md)). Start it from a commit whose Verify run is green.

- **A test build.** In Actions, open **Release**, choose **Run workflow** and a branch. Download project-hub-windows-x64 within 14 days. Nothing is published.
- **A release.** Change `version` in package.json, merge, tag that commit and push the tag: `git tag v0.20.0 && git push origin v0.20.0`. The tag must match the version. GitHub then gets a prerelease with the installer, a ZIP and SHA256SUMS.txt.

The installer and the ZIP are for x64, and both are started in the run. There are no builds for a Mac since 29 December 2026 ([ADR 0034](docs/adr/0034-macos-target.md)). Before you share a build widely, do the check B01 in [BACKLOG](BACKLOG.md), on a test account. A full release also needs signing, a review of licenses, and a record of the upgrade and the way back. Signing isn't done yet.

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
| pnpm benchmark | Measures search with 10,000 made-up projects ([ADR 0005](docs/adr/0005-portfolio.md)), and a project of 50,000 entries ([ADR 0091](docs/adr/0091-saved-state-of-a-project.md)) |
| pnpm exec biome check --write . | Formats and fixes |

**Try a branch without touching your catalog.** Run `pnpm desktop --profile=preview`, or set `PROJECT_HUB_PROFILE=preview`. Hub then keeps everything in a separate folder, says so in the title, and can run beside the installed app. Connect agents to it separately, and leave Claude Code approvals off. Don't install a branch build, since it replaces the installed app. Delete the preview folder to start over ([ADR 0045](docs/adr/0045-named-profiles.md)).

**Chromium.** If /usr/bin/chromium is missing, run `pnpm exec playwright install chromium`, with `--with-deps` on a bare Linux runner.

**The smoke test.** After a build, run `node tests/start.mjs`, on Linux without a screen with `--ozone-platform=headless` as well. It starts the app with a folder of its own, never with your data. Exit 0 means that creating, editing and history worked, and that nothing was asked of the network. Some sandboxes keep Chromium from starting. Use a computer that allows its sandbox, and never turn that off.

**More to read:** [vision](VISION.md), [requirements](REQUIREMENTS.md), [roadmap](ROADMAP.md), [backlog](BACKLOG.md), [contributor guidance](AGENTS.md), [architecture](ARCHITECTURE.md), [data model](DATA_MODEL.md), [local API](API_SPEC.md), [screens](UX_SPEC.md), [security](SECURITY.md) and [decision records](docs/adr).
