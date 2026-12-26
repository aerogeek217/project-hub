# 0081 · Hub reads from Git whether finished work is merged

Accepted for B164, with D03 and H41. Hub still never runs Git (SECURITY, Discovery and repositories).

**Problem.** A piece of work was finished and approved, and its commit was in no branch that anybody kept. Nothing in Hub said so. The owner wants to hear when a finished issue's commit isn't in the main branch, when it is on no remote, and when files beside it aren't committed. A wrong "merged" would be worse than none.

**Decision.** Hub states what it sees, and gives a verdict only where it is certain.

- **Doubt is never silence.** Hub says what is missing, that nothing is, or that it can't tell and why. Whatever it doesn't understand makes the answer "can't tell".
- **The commit is the one the last hand-in names:** `candidate`, when it is one commit and nothing else but its branch, or a line of the text that starts with one of a few fixed forms, such as "Commit: X". Hub reads nothing out of a sentence. It takes none when the hand-in says that something isn't committed or names two, or when the text says that the commit was reverted. The issue then says why, and what to tell the agent. A hand-in that was sent back doesn't count.
- **A commit older than the work isn't the work's.** The work began when an agent first claimed the issue or it was first started, whichever came first, or else when it was filed. When the commit was made more than five minutes before that, Hub takes none and says that it was there already. An agent that commits nothing tends to name the commit it began from, and says so in more ways than a list of phrases can hold.
- **Hub reads Git's own files,** in the worker that looks at folders: the branches, the history, the lists of files and, where a file may have another name now, its lines. It writes nothing, runs nothing and asks nobody.
- **The main branch** is the one the remote names, else `main` or `master`. It is compared as it is on this computer and as the last fetch or push left it, and the words keep the two apart. When the remote names one that isn't here Hub can't tell, except after `master` became `main`.
- **A project copied from another one has its own main branch.** That is the one of `origin`. When a remote called `upstream` has a main branch too and lacks the work, Hub states both by their repositories' names. That isn't something missing, since much work is never meant for the original project, but Hub doesn't say that nothing is left to do either. When only the original project has the work, Hub says that.
- **Only another computer counts as elsewhere.** A remote whose address is a folder here isn't one, and a folder without a remote never makes another's answer milder.
- **Of several folders with the same remote, the one that heard from it last speaks.** When nobody knows which one that was and they disagree, Hub can't tell. When two different remotes disagree, Hub names both, and the issue is among those with something missing.
- **The remote is as old as the last fetch or push,** from its own address and with its main branch in it. Hub says when that was, or that it can't tell.

**Work that went in as another commit,** by a squash, a rebase or a pick, is known by its files: every file that a commit of the work touched since it left the main branch, also one that is the same in the end. Hub follows them along the main branch's own line, from that place on. When the work stands on that of another issue, what is missing goes by this issue's files alone.

| What is in the main branch | What Hub says |
|---|---|
| The commit itself, or GitHub said that the pull request with this very commit went into this branch of this repository | Nothing is missing |
| A step of its own line with all of these files as delivered | They went in on that day, just as the commit had them |
| The same, and later all of them are exactly as before the work, and none is found elsewhere | They went in and were taken out again |
| The same, and later only some are, or all of them were new and something else came in as they left | They went in on that day, and since then at least one is as it was before. That is no verdict |
| The same, and later a merge with a side that doesn't have the work, after one of the files had changed again | Hub can't tell |
| A file that is the same before and after the work, and that the main branch changed since | Hub can't tell |
| None of its files has changed since | It isn't in |
| Some haven't | It isn't merged, or only in part |
| All changed, in another way | Hub can't tell |
| The same, and none of its own files was ever there as delivered | Hub can't tell, and lists these first |
| No single place where the work left, or work that changes no file | Hub can't tell |

- **Only the main branch's own line counts,** which is the first parent of each commit. The other way was to ask whether every way into the main branch had the files. The line is one row of steps, so a merge that dropped the work can't pass for one that brought it, and it is simple to follow. The price is that work can be "can't tell" when a branch in between collects several pieces and changes them again before they go in together.
- **A new name only makes Hub doubt.** Before it says that a file is missing or was taken out, it looks among the new files for one with the same content or half of its lines. Lines never prove that work went in.
- **A new file that is gone** says nothing while other files of the work are there. It may have been a note that was only needed once.

**Files that aren't committed** count where the delivered commit itself is checked out. In Review Hub always says so. In Done only where another branch than the main one is checked out, since beside the main branch they are most likely later work. There it only leaves out that nothing is left to do.

**Nothing in Review is told to go in.** What to do starts with "Once it's approved".

**Where it stands.** On the issue, one line that is there from the start, with the rest behind a press. For a project, a list in its Details: what is missing first, and what Hub can't tell in one closed fold, each reason once. An agent gets the list with `unmerged` in `list`, which costs fewer characters than a tool of its own, always with how many finished issues Hub looked at.

**When it reads.** When the owner opens one of them or an agent asks, for all of a project's finished issues at once, and not again for half a minute. One project is read at a time and the owner goes first. The answers stay in memory.

**What it doesn't know.**

- A commit that is itself in the main branch stays "in", also when it was reverted later or a merge dropped what it did.
- Whether work was taken out again after somebody changed the same files. The files look like any other later change then. The same goes for a file that got another name first. So for a squash Hub says when the files went in and that it can't tell the rest, and not that nothing is left to do.
- Whether the lower of two issues that build on each other was taken out again, when the upper one changed the same files.
- What was only there in between, when a branch goes into the main branch without a merge of its own. Its steps are the main branch's then, so what was put in and taken out again on it looks as if the main branch had done it. Work that only takes back what another issue did can look as if it never went in.
- That a squash was taken out on the remote before somebody here pulled with a merge. Hub then says that it isn't in.
- Whether a new file went into one that was there before. Hub says that it is missing.
- When work was pushed. The day is the one that the commit in the main branch gives for itself. Hub leaves it out when it is before the delivered commit or still to come.
- Whether work went in with other changes to the same files at once. It says that it can't tell.
- Whether a file was moved and more than half of it rewritten. Hub may then say that it is missing, or was taken out in part.
- Whether a new file of one or two lines is missing or only has another name. When nothing else of the work is surely missing, Hub can't tell.
- Folders whose objects are kept elsewhere (`git clone --shared`), and files in repositories inside this one.
- A branch that was deleted on the remote counts until a fetch removes it here (`git fetch --prune`).
- Once a branch is gone and Git has cleaned up, the commit isn't here and Hub can't tell.
- The folder that heard from the remote last speaks also when it doesn't have the commit, or only the end of the history. Hub then can't tell, or says what an older folder knew.
- Two folders whose addresses are written with different names for one host, as with a name from the SSH settings, count as two remotes.
- When a Git folder was copied, the time of its last fetch may be the time of the copy.
- Files that only the owner's own list for all repositories ignores count as new. One that the owner told Git to take for unchanged (`--assume-unchanged`) counts as unchanged, as in Git.
- Line ends are compared as the repository's settings and attributes say. Where only the computer's own settings would say it, Hub can't tell.

**Limits.** 12 seconds for a project, shared among its folders, and less than 1 GB of memory, also for a repository made to use it up. Hub counts what it keeps of commits and branches up to 256 MB and gives each cache a size of its own. It copies only the IDs and the time out of a commit, and stops an index by the length of all its names together. A limit on the worker's heap doesn't do this: in Electron, running out ends the whole app, not only the worker.

**Measured** on made-up repositories, on Linux. 100,000 commits with 300 branches and 30,000 files take two to three seconds and up to 540 MB. The worst of the hostile ones took 370 MB and stopped at twelve seconds: 1.5 million commits in one line. 300 pieces of work on 20,000 commits, all merged by squash, take five seconds. Against 5,000 new files Hub can look for the moved files of some 50 open issues in its time, and can't tell for the rest. 200 issues by three agents at a time, all merged by squash, give no row in about 300 ms, and ten open ones among them are the ten rows. With one list of changes that all of them write to, 121 are "can't tell".

**Checked** against made-up projects in which every edit writes a value that occurs nowhere else, so what is in the main branch is known without comparing files (`tests/fixtures/edits.ts`). Branches in between, merges the other way round, merges that keep one side's files and notes gathered into one file are among them. 4,000 of them gave no "went in" for work that never did, and no "missing" for work that is all there.

**Rejected.** Running `git`: settings, filters and hooks of a repository can start programs. Git as a library: a new dependency, mostly for writing, which would have to be checked for each of these limits as well. Comparing the whole list of files: right only when nothing else went in between. Titles, or lines that look alike, as a proof: titles repeat, and the rest would be a guess. A list of phrases that say that nothing was committed, or that a commit in a sentence is another one ("since", "reverts"): there is always one more. "Taken out again" when only a part is: in a busy project most of those were later work. Git's file that makes long histories faster: a second place to read the same from. A fetch before the answer: the ticket says that Hub only reads.

**Migration.** None. Tools level 30, and older connectors work as before. The branch each pull request goes into is kept in a file of its own, `pulls-into-v1.json`, so the build from before reads `pulls-v1.json` as ever. **Roll back** by installing that build. Permissions given or taken away in between stay as they are, and the new file does nothing there.
