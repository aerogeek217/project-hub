# 0081 · Hub reads from Git whether finished work is merged

Accepted for B164, with D03 and H41. Hub still never runs Git (SECURITY, Discovery and repositories).

**Problem.** A piece of work was finished and approved, and its commit was in no branch that anybody kept. Nothing in Hub said so. The owner wants to hear when a finished issue's commit isn't in the main branch, when it is on no remote, and when files beside it aren't committed. A wrong "merged" would be worse than none.

**Decision.**

- **Doubt is never silence.** Hub says what is missing, that nothing is, or that it can't tell and why. Whatever it doesn't understand makes the answer "can't tell".
- **The commit is the one the last hand-in names,** in `candidate`, else in its text when that has exactly one commit ID and says that this is what was handed in. Two IDs, a range or another commit ("since", "reverts") name none. A hand-in that was sent back doesn't count.
- **Hub reads Git's own files,** in the worker that looks at folders: the branches, the history, the lists of files, loose and packed. It writes nothing, runs nothing and asks nobody.
- **The main branch** is the one the remote names, else `main` or `master`. It is compared as it is on this computer and as the last fetch or push left it, and the words keep the two apart. When the remote names one that isn't here Hub can't tell, except after `master` became `main`. With a fork as `origin`, it is the fork's main branch.
- **Only another computer counts as elsewhere.** A remote whose address is a folder here isn't one. With several linked folders, one without a remote on another computer never makes another's answer milder.
- **The remote is as old as the last fetch or push,** from its own address and with its main branch in it. Hub says when that was, or that it can't tell.

**Work that went in as another commit,** by a squash, a rebase or a pick, is known by the files it changed: those that differ between the place where it left the main branch and the delivered commit. Hub looks at what came into the main branch after that place.

| What is in the main branch | What Hub says |
|---|---|
| The commit itself | Nothing is missing |
| A commit with each of these files exactly as delivered, or gone where the work removed it | Nothing is missing |
| The same, and later all of them as they were before the work | It went in and was taken out again |
| None of these files has changed since | It isn't in |
| Some haven't | It isn't merged, or only in part |
| All changed, in another way | Hub can't tell, unless GitHub said that the pull request with this very commit went into this branch |
| No single place where the work left, or work that changes no file | Hub can't tell |

Four things would make this rule wrong, and random histories showed each of them:

- A file or folder that got another name. A new file isn't missing when its content came in elsewhere or its folder moved, and a file isn't removed when the commit may have moved it.
- Older branches that were merged later bring older files. Only what comes after the place counts.
- Merges that put different states together. After one, "taken out again" is only said when each side says so.
- Files that several pieces of work change at once, such as a list of changes. They stay "can't tell".

**Where it stands.** On the issue, one line that is there from the start, with the rest behind a press. For a project, a list in its Details: what is missing first, and what Hub can't tell in one closed fold, each reason once. An agent gets the list with `unmerged` in `list`, which costs fewer characters than a tool of its own, always with how many finished issues Hub looked at. Files that aren't committed are only mentioned while the commit isn't in the main branch, since later they belong to other work.

**When it reads.** When the owner opens one of them or an agent asks, for all of a project's finished issues at once, and not again for half a minute. One project is read at a time and the owner goes first. The answers stay in memory.

**What it doesn't know.**

- A commit that is itself in the main branch stays "in", also when it was reverted later.
- A branch that was deleted on the remote counts until a fetch removes it here (`git fetch --prune`).
- Once a branch is gone and Git has cleaned up, the commit isn't here and Hub can't tell.
- When a Git folder was copied, the time of its last fetch may be the time of the copy.
- Files that only the owner's own list for all repositories ignores count as new. One that the owner told Git to take for unchanged (`--assume-unchanged`) counts as unchanged, as in Git.
- Line ends are compared as the repository's settings and attributes say. Where only the computer's own settings would say it, Hub can't tell.

**Limits.** 12 seconds for a project, shared among its folders, and less than 1 GB of memory, also for a repository made to use it up. Hub counts what it keeps of commits and branches up to 256 MB and gives each cache a size of its own. It copies only the IDs and the time out of a commit, and stops an index by the length of all its names together. A limit on the worker's heap doesn't do this: in Electron, running out ends the whole app, not only the worker.

**Measured** on made-up repositories, on Linux. 100,000 commits with 300 branches and 30,000 files take three to four seconds and up to 590 MB. The worst of the hostile ones took 480 MB. 200 issues by three agents at a time, all merged by squash, gave 121 rows before the files were compared and give none now, in about 300 ms. With one list of changes that all of them write to, 121 stay "can't tell". Random repositories were compared with what `git` says: 1,800 histories, among them ones with squashes, rebases, reverts and renames, 900 working folders and 3,000 ignore lists.

**Rejected.** Running `git`: settings, filters and hooks of a repository can start programs. Git as a library: a new dependency, mostly for writing, which would have to be checked for each of these limits as well. Comparing the whole list of files: right only when nothing else went in between. Comparing titles or changed lines: titles repeat, and lines that look alike would be a guess. Git's file that makes long histories faster: a second place to read the same from. A fetch before the answer: the ticket says that Hub only reads.

**Migration.** None. Tools level 30, and older connectors work as before. The branch each pull request goes into is kept in a file of its own, `pulls-into-v1.json`, so the build from before reads `pulls-v1.json` as ever. **Roll back** by installing that build. Permissions given or taken away in between stay as they are, and the new file does nothing there.
