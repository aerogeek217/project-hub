# 0044 · Owner workflow: requirements, two tiers and review settings

Accepted. B56, B58 to B64 and B66 to B68 are built. So is B65 (one kind of idea), which has its own record, [ADR 0064](0064-one-kind-of-idea.md). B69 (this repository in Hub) is still to do. Covers H33–H43, with W01, W02, W04, H01, H17, H18, H26, H27, H31 and D03. Builds on ADRs 0027, 0032, 0033, 0037 and 0043.

This record says what was decided, why, and what was turned down. The rules as they hold are in [SECURITY](../../SECURITY.md), the screens in UX_SPEC, and what the owner reads in GUIDE.

| Part | |
|---|---|
| [Decision](#decision) | The whole design, in short |
| [Turned down](#turned-down-and-set-aside) | For the design as a whole |
| [B58](#b58-notes), [B59](#b59-notes), [B70 to B74](#b70-to-b74-notes) | The simpler shell, two tiers, and how they meet holds and reservations |
| [B60](#b60-notes), [B61](#b61-notes), [B62](#b62-notes) | Requests, pictures, requirements |
| [B63](#b63-notes) | Review settings, plans, coordinators, spot checks |
| [B64](#b64-notes), [B66](#b66-notes), [B67](#b67-notes), [B68](#b68-notes) | Triage, docs from linked folders, pull requests, release notes |
| [Going back](#going-back-to-an-older-build) | What each step means for an older build |

## Why

Agents now do most of the implementation. Work is cheap, and the owner's attention is what runs out. The owner moves in and out of development over weeks and between agents, and wants to see where things stand without reading the details. Hub treated every item alike: an agent's step, a finding and the owner's own wish shared one backlog and one Review stage. Nothing said whether the product did what it must. A question for the owner had no form, evidence was text only, and most screens served things the owner rarely uses.

## Decision

- **Two tiers.** The owner's tier holds requirements, areas, ideas, decisions and the issues the owner files or accepts. The agents' tier holds the steps they create to deliver an issue. Steps are hidden by default and counted on the work above them. This is structure and not a filter, so counts, boards, Next up and dispatch stay free of agent steps without a rule of their own.
- **Requirements are records, apart from work.** One has a key, a statement, criteria and a parent area. An issue can serve several requirements and a requirement can need several issues. Its status is worked out from the work and the owner's checks, and only Accepted, Deferred and Dropped are set by hand. Only the owner can make one Verified, at every level.
- **Typed requests** replace the general review: Decide, Verify, Review, and Approve for gated actions (ADR 0032). The review setting decides which ones reach the owner, not whether a reviewer field happens to name a person.
- **Review settings.** Hands-on, Checkpoints (the default) or Delegated, for a project, an area or everything. At every level the owner decides requirement changes and gated actions, and agents have to raise failed or skipped tests, security-sensitive changes and large overruns. The owner can judge a level by how often work an agent closed is reopened or causes a bug.
- **One triage queue** for what the owner and agents report ([ADR 0063](0063-triage.md)). Nothing in it counts as planned.
- **One kind of idea.** An idea belongs to the portfolio or to a project. Later then means planned, not now.
- **Docs come from the repository,** read only. Knowledge keeps decisions, and notes for projects without a repository.
- **Evaluation images** are temporary, so they belong neither in projects nor in backups. Hub owns `_hub` for them, outside every project. It stays put when the context folder moves, because the owner may move that into a project or a synced drive.
- **Pull requests** show beside the work they belong to, read only and after consent.
- **Release notes** are drafted from what the owner has verified. Hub publishes nothing.
- **A simpler interface.** The first screen answers what needs the owner, what is moving and what landed. Screens the owner rarely uses move out of the main navigation, and stay reachable until the owner decides which go for good.
- **The test for the whole** is B69: this repository's requirements, backlog and ADRs in Hub, and one backlog row taken through Decide, work and Verify there.

**What this changes in earlier decisions.** Areas also hold requirements. Accepted agent ideas no longer go to the Later lane (ADR 0027). A review needs no person named as reviewer to reach the owner (ADR 0032). Dispatch offers the owner's work only (ADR 0033). A dependent waits for Done, but for a named retest ([ADR 0046](0046-dependency-readiness.md)).

## Turned down and set aside

- **Requirement text on epics.** Simpler, but one issue often serves several requirements, and the owner would keep the status by hand.
- **Hiding agent issues with a filter.** They would still fill counts, boards and dispatch.
- **A status set by hand.** It goes stale.
- **One review level for everything.** Too much for documentation, too little for a data migration.
- **Images in project folders,** which pile up in repositories, or **always in managed storage,** which fills backups with temporary files.
- **Copying repository docs into Knowledge.** They drift.
- **Set aside by the owner:** estimated review minutes, a cap on requirements in work, evidence required for each issue type, a readiness rule for dispatch, a digest since the last visit and a guided weekly review. Look again if B69 shows the need.

## B58 notes

The simpler shell, on the data that existed then. Its pages gave way to those of [ADR 0066](0066-five-pages.md). Two of its rules hold.

- **Agent reviews don't wait for the owner** (owner, 21 December 2026). Work in Review with an agent as reviewer waits for that agent. It reads "In review by …" in plain text. Since B89 it waits for the owner, and counts, once Hub hasn't heard from that agent for four hours and no other may finish it.
- **Amber means that something waits on a person,** and nothing else. Blocked work is red-brown, and "Agents paused" isn't amber.

## B59 notes

The two tiers.

- **What an agent's step is.** A subtask an agent made, under an issue or subtask, that is no suggestion. Hub goes by who wrote its create entry, so an agent can't pass its step off as the owner's work. Being under a step makes nothing a step: what the owner adds there stays theirs. A step the owner moves under an area becomes the owner's. This is worked out from the history and never stored. Issues agents filed before B59 stay the owner's.
- **An agent's `issue` goes to triage.** Refusing it would lose findings from agents with an old guide, and filing it under the work they hold would be a guess.
- **`review` closes a step at once.** Nobody waits for it, and its evidence stays as the note.
- **Show agents' own issues** is one switch for the whole app and is off at every start. The Inbox, the backlog, dispatch and the context folder never list steps, whatever it says.
- **Take over** claims the owner's work and not the steps under it. The agent keeps the steps it has claimed and can add no more.
- **Creating issues with full access stays allowed** outside Hands-on. Refusing it everywhere can't go together with a project without a level working as before.

## B70 to B74 notes

How the two tiers meet holds, reservations and returns (ADRs 0046 to 0049). The rules are in SECURITY under External work clients.

- **A step and the work above it share their files** as long as no other session holds a live claim on either. Sharing by position alone let a second agent use the first one's files. Going by the last claim shut a new session of the same agent out of its own earlier work. So only live claims count.
- **A hold never interrupts a live claim,** as ADR 0046 promises, so its holder can still report, review and release.
- **The owner is above both rules,** or Take over wouldn't work on work an agent left behind.
- **Returned work** reads "Returned for corrections" until somebody claims it, never as a claim that lapsed.

## B60 notes

Typed requests. The owner decided on 21 December 2026:

1. **A failed check files a bug** under the work, for the agent that did it. The agent closes it with `review`, since the owner's next check lists what was fixed.
2. **An agent may close the owner's work on its own judgment, and the owner can override that.** The owner files small bugs that need no approval of theirs, and large features that do. The first plan allowed every such close and flagged it. Now Hub refuses it when the owner marked the work, when the agent did or filed it, when a concern was reported or when a Review is open. The mark is the owner's own guarantee, since concerns are the agent's word. The rule is one function, `agentMayClose`. The guide tells agents to close small, low-risk fixes and to send features, visible changes and anything touching security or the owner's data to the owner.
3. **A question doesn't block by default.** The agent has to ask for that and hold the work.
4. **An answer is written after five seconds,** for questions and checks only. Undo before that leaves no trace. Since B166 Undo works after that too, for every decision ([ADR 0082](0082-undo-after-every-decision.md)).
5. **No question back.** The owner dismisses a question with a note instead.
6. **No questions about a whole project.** Each is about an item, and one from an agent's step lands on the owner's work above it.
7. **No system notifications** for requests.
8. **Agent reviews** have a tab of their own, for reading, that counts nowhere while Hub hears from the reviewer (B89).
9. **The owner or the named reviewer settles an agent's review,** never the worker. In Delegated another agent that may close the work does so in the place of a reviewer that isn't there (B89).

And, from building it:

- **Requests are entries in the project's history,** worked out from there, with no table of their own. Then retries, backups, exports and the demo work as for items. A request never changes, so an answer can safely be sent again.
- **Only `review` opens a check.** Work moved to Review by hand has nothing to show.
- **An answer to a question becomes a Decision document,** a short ADR that no agent can edit.
- **The mark goes with the write that files the work.** A second write could fail and leave the work unmarked without a sign.
- **An answer to an agent goes by its name,** because its grant may have been renewed by then.
- **Open questions always show,** also on finished work, or they would never be answered and would use up the limits. A check on held work stays in the Inbox wherever no other page shows the hold, so no hold hides a check.
- **Electron main holds a closing window** while an answer waits. The page alone can't: Chromium gives it about a second, and an answer was lost that way. A second close goes through, or a third when Hub had asked about unsent words, so a stuck page can't trap the owner.
- **A form is saved on the revision it opened with,** or it would undo an answer given meanwhile.
- **A Fail always files a bug, and a Pass takes no note.** What the owner wants to add to a Pass is a follow-up.

## B61 notes

Pictures from agents. The rules are in SECURITY under Evaluation images.

- **One folder for each project,** and names that start with the item's key. A folder for each agent was turned down, because a reviewing agent has to find the picture too.
- **Hub records a digest and reads the file again when it is shown.** Agents use one name round after round. Comparing times would mislead after a copy. Copying the bytes at review time would double the disk use.
- **One bad picture refuses the whole write,** so the agent fixes it at once and the owner finds no gap.
- **Hub reads headers with a parser of its own** and never decodes in main. That needs no new dependency.
- **A process of its own does the deleting,** from inside the checked folder. Deleting by path could be led out of `_hub` by swapping a folder for a link, and a test did that.
- **Keep takes the picture the owner saw,** up to 4 MiB, because Hub backs up daily and never deletes a backup. What doesn't show in it goes (B212): kept pictures go into backups and to the server, and a photo can say where it was taken. Main puts the file together from the parts that it knows. Saving it anew on a canvas was turned down, since a JPEG gets worse each time and main couldn't tell whether the window had done it. The comment with the digest of the original needs no new data format, and an older Hub shows such a picture as changed after it was sent. Pictures kept before stay as they are, because the history names each by its digest.
- **Pictures are drawn on a canvas,** so the page's content policy stays strict. A picture opens whole, and a pair at one size, so nothing jumps when the owner flips between them.
- **Rows say "2 pictures"** and show none. Thumbnails would read many files at each visit and say little.
- **Turned down:** sending pictures through the tool call, and copying from a path the agent names.
- **Left out:** zoom and difference views, removing a kept picture, moving images and video, and a setting to move the folder.
- **Known gaps:** kept pictures have no limit on their total size. The sandbox settings in CLIENTS come from each product's documentation and weren't tried in the products. The memory the largest pictures take wasn't measured.

## B62 notes

Requirements. The rules are in SECURITY under Requirements.

- **The last piece of a user requirement always goes to the owner** (owner, 21 December 2026). A requirement is about what the product does for its user, or it is technical, such as a refactoring. It is a user one unless the owner says otherwise. A technical one can become Delivered without the owner, and never Verified. New work on a verified requirement goes to the owner too, since the decision made no exception for it. They check that piece alone.
- **A failed check sends back only what needs fixing,** and finished requirements are folded away (owner).
- **A requirement is a record in the history, like an item,** and links live on the item, apart from the fields an edit replaces.
- **The status is worked out.** The first that fits:
  1. Proposed, Deferred or Dropped, as set.
  2. Verified: the owner's latest check of this text passed, and nothing that counted has left Done since.
  3. Accepted: no linked work, or all of it still To do.
  4. Delivered: all of it in Review or Done.
  5. In work: anything else.
- **What counts as the text** is the title, the statement and the criteria. Moving a requirement, giving it an own ID, making it technical or reordering its criteria leaves Verified alone.
- **A proposed change holds only what differs.** Storing the whole text would undo what the owner changed meanwhile. The owner's answer names the proposal and the revision they read.
- **Proposals have limits of their own,** and an agent takes at most half of an item's links, so agents never use up the owner's room. They are short, because the owner reads them.
- **An agent's link never holds up the last piece.** Otherwise an agent could link something else that is still to do and close the rest.
- **The result of a write is checked as well as the way there.** After any write by an agent Hub compares the project with what it was, so a way nobody thought of is refused too.
- **Names and never IDs** in the tools, and one answer for a requirement that isn't there and one in another project.
- **`inspect` gives a requirement whole or not at all.** Half a list of criteria reads like all of them.
- **What an agent says of a criterion has no colour or tick,** so it never looks like a result.
- **An open check stays as the owner read it** until they ask for what is new, and their words and ticks follow the requirement when a check changes shape. An answer is refused rather than fitted to something they didn't read.
- **A whole check is one entry and one answer,** however many pieces it has.
- **Left out:** a page of its own, filters, linking many at once, dependencies between requirements, keys for decisions (possible later without a schema step), splitting one note by itself, and telling an agent when a proposal is settled.
- **For B69:** nothing writes an item's own ID (`ref`) yet. A Hub document holds 16,000 characters, so leave the ADRs to Docs. Work closed before it was linked reads Delivered and unchecked, and shows only on the map. Imported requirements carry the date of the import, so release notes start the day after.

## B63 notes

Review settings. The rules are in SECURITY under Review settings.

**Levels**

- **A level is judged at each write and never stored on the work.** So one change reaches all the work it covers. The nearest epic wins over the topmost. Otherwise an owner who puts a Hands-on area under another epic would loosen it without noticing. The owner sets a level on a top-level epic only, which is what they know as an area.
- **The default is in the definitions, in the catalog.** Kept on the device, it would turn Hands-on into Checkpoints after a restore elsewhere.
- **A write by an agent that doesn't say what the default is stops.** Otherwise a caller that forgot would turn Hands-on into Checkpoints without a sound.
- **The rule against looser places looks at the result of a write,** and at finished work and findings too. A list of moves to refuse would have missed one, and two writes could get round a rule about open work only.
- **A concern must have someone to read it,** at every level. This keeps a promise from B60 and is the only rule of B63 that holds in a project without a level.

**Plans in Hands-on**

- **A plan is a question with Hub's own two answers.** It waits, counts and is settled like any other. A yes writes no Decision document, since one for each piece of work would bury the real decisions.
- **Starting without a plan is judged by the result too,** so claiming, editing, reopening and moving started work in all come to the same.
- **An approval ends when the work isn't what the owner read.** Anything finer would have Hub judge whether a change matters. Anything looser would let an agent get a yes for a small thing and build another. The owner's own changes end nothing, because they know what they changed.
- **An approval is about the work and outlives the agent that asked.** It stops at an issue, because a plan for an epic would cover a whole area. To take a yes back, the owner puts the work on hold, or puts it away and brings it back.
- **A no needs a newer yes,** or one changed word would be enough to be rid of it.
- **The owner can always start work by moving it to Doing.** Hub can't hear what was said in a terminal, and an agent saying "they told me to" is what this level is there to stop. Handing out work says who does it and not how, so it approves nothing.
- **An agent's steps go by the work above them.** Otherwise all of the work could be done in steps.
- **Rewording work that has started isn't judged.** That would have to stop work that is half done.
- **An agent makes no project of an idea when Hands-on is the default.** The new project starts with a milestone and three issues, recorded as the owner's, so this got round "Only the owner adds work here". The refusal is in the catalog's transaction, where the default is read. The agent can still add to the idea. B65 closed it at every level (ADR 0064).
- **An agent makes no work out of a discussion** at any level. It files a finding and links it.

**Who checks in Delegated**

- **The owner names nobody.** The first design put a name on the level. The owner dropped that: a coordinator should find the work by itself. So a review opens a Review for any coordinator, and each finds it in `queue` with what to do said in the row, since an agent may never have read the guide.
- **A session is an agent of its own there.** ADR 0043 lets the owner run several sessions through one connection, and by grant alone they could never check each other's work. A side without a session counts as every session of its grant, which only ever refuses more.
- **Everyone who worked on it in this round did it.** Looking only at the last claim and the last review let an agent deliver, have another deliver on top, and close it.
- **What is with the owner stays with them.** Otherwise the worker's next review would take it back to the coordinators.
- **A helper is taken on the coordinator's word** ("Trust the coordinator"). Hub can't see helpers inside a session. The note and the spot checks are what the owner has against a false one.
- **An agent that works alone hands its work over itself.** To guess who works alone, Hub would have to know which connected apps are running.
- **These rules and the note hold at every level** since B155 (ADR 0068), and before that as soon as one part was Delegated. One Delegated part is enough for the draw to cover the whole project. Otherwise an agent could move work to an area with Checkpoints and close it there. Working out who moved what, and from where, would be the harder way.
- **Closing goes through `close`, with a note.** An edit to Done has nowhere to say what was checked.

**Spot checks**

- **A spot check is a Verify with a mark, on work that is Done.** Code that reads all requests has to leave these out itself.
- **Hub draws for every write by an agent,** so what a draw is for is decided in one place and an agent can't tell a close that may be picked. It picks about one in five. One in ten would be less to do, but the owner would notice later when something slips.
- **What is owed to the owner is read from the history.** Work they sent back or reopened is picked for certain next time, however it is finished.
- **A Fail lets go of the files,** since others may have taken them, and a Fail that is refused would be the owner's problem to solve.
- **It leaves the list after two weeks without an entry,** so nothing needs a timer. One the owner has open stays.
- **Passing a whole requirement counts as looking** at the picked work it is for.
- **A new problem stops a Pass that is waiting,** or an agent could report one in those five seconds and nobody would read it.

**Left out:** naming who checks, a claim on a check, a level for each item (the mark does that), a sample size the owner can set, a notice when a level changes, levels for people, a hint in every reply and a level in the context folder.

## B64 notes

[ADR 0063](0063-triage.md) has the decisions. Left out: pictures on agents' reports, since a file is named for an item's key and a report has none until it is filed, merging into a requirement, a notification for new entries, and rules that settle entries by themselves.

## B66 notes

Docs from linked folders. The rules and limits are in SECURITY under Docs from linked folders.

- **A palette search starts no scan.** The owner rarely reads docs, and reading every linked folder could wake external drives and slow network folders. It searches the projects whose Docs were opened this session and the one that is open.
- **Folders in a synced drive are read only when Docs is opened,** since reading can download the files.
- **Docs shows the linked folders first and then the notes in Hub,** so projects with and without a repository keep them in one place.
- **Formatting has limits, for all Markdown in Hub.** A small file with a wide table or deep nesting could freeze or crash the window, and that ends agent access. Docs are formatted in a worker that is stopped after about two seconds. The content policy allows that one worker.
- **Left out:** a filter on the list, since the palette searches, and links between documents that open each other.

## B67 notes

Pull requests from GitHub. The rules are in SECURITY under Pull requests.

- **Hub reads GitHub itself.** Using the owner's `gh` was turned down: its login can usually write, Hub would run a program it found on the machine, a planted `gh.exe` could take its place, and apps on macOS don't see where Homebrew puts it. Having the agent report the state was turned down because it isn't independent.
- **One yes for one link,** instead of one for each read as ADR 0012 has it, because Hub then reads only when the owner opens something. The yes ends with the link and is kept on the device, not in the catalog.
- **Opening is the owner's act.** An agent's write never makes Hub read.
- **One key for each account,** because a fine-grained key covers only one. Hub can't tell whether it can write, so the prompt says so and the address it offers asks for reading only.
- **Whether a repository is private is learned from GitHub** and noted in the device's file, which avoids a schema step.
- **A result says passed only when everything was read and understood.** GitHub adds words without notice, and its own summary says pending when a commit has no statuses.
- **A fixed API version** (2026-03-10), so GitHub's answers don't change under Hub. GitHub supports one for at least 24 months after the next appears.
- **Agents put the item's key in the pull request's title and its full address in the evidence.** The address finds one from a fork. The key finds one no review has linked yet.
- **Known gaps:** Hub remembers only ten linked numbers that GitHub doesn't have. When several reviews show together it can ask for some again at each read, three at most. No test uses the real GitHub.

## B68 notes

Release notes.

- **From a day, and not from a tag.** Hub knows nothing about tags, and the day of one usually sits in a packed file it can't read. A tag also marks code, while a check is the day the owner looked. GUIDE says how to find a tag's day.
- **Only what is verified now,** and last checked on or after that day, so the notes never announce what has failed since. What was reopened, reads differently or isn't checked is named under the draft.
- **Nothing is stored and no agent has a tool for it.** It is a draft to copy, about once a release.
- **Left out:** an end day, remembering the last release, several projects at once, fixes without a requirement, a preview, saving to a file, having a model rewrite it, and publishing.

## Going back to an older build

- B58, B59, B61, B66, B67 and B68 change no schema. Install the previous build. Files in `_hub`, kept pictures, `pulls-v1.json`, `pulls-into-v1.json` and sealed keys stay until they are deleted by hand.
- B60 (schema 23), B62 (24), B63 (34), B64 (35) and B65 (36) each took a schema step. Only B65 converts anything: it sorts Later once (ADR 0064). An older build has to refuse the catalog: it can't read the new entries, or would skip a level and so check less than the owner asked. Restore the backup Hub made before the upgrade, with the old build. What was written since is lost.
