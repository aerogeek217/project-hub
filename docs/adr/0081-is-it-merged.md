# 0081 · Hub reads from Git whether finished work is merged

Accepted for B164, with D03 and H41. Hub still never runs Git (SECURITY, Discovery and repositories).

**Problem.** A piece of work was finished and approved, and its commit was in no branch that anybody kept. Nothing in Hub said so. The owner wants to hear when a finished issue's commit isn't in the main branch, when it is on no remote, and when files beside it aren't committed. A wrong "merged" would be worse than none.

**Decision.**

- **Hub never says that something is merged.** It says what is missing, or that it can't tell and why. When nothing is, it says nothing. So a mistake in reading must never end in silence: whatever Hub doesn't understand makes the whole answer "can't tell".
- **The commit is the one the last hand-in names,** in `candidate`, or in its text after the word "commit" or by its full ID. A text with two of them names none.
- **Hub reads Git's own files,** in the worker that looks at folders: the branches, the history and the list of files, loose and packed. It writes nothing, runs nothing and asks nobody. What it reads has limits on size, number and time.
- **The main branch** is the one the remote names, else `main` or `master`. It is compared as it is on this computer and as the last fetch or push left it, and the words keep the two apart. A folder that never fetched the remote's one can't tell.
- **The remote is as old as the last fetch or push,** and Hub says when that was, or that it can't tell.

| What is in the main branch | What Hub says |
|---|---|
| The commit itself | Nothing |
| One commit, made after the work began, with exactly the same files as the delivered one | Nothing. A squash or a rebase leaves this when nothing else came in between |
| Neither, but GitHub has said that a pull request with this commit went into this branch | Nothing. Hub uses what it already keeps of pull requests and asks nothing new |
| Neither, and the main branch hasn't moved since the work began | It isn't in |
| Neither, and it has moved | It isn't in, and Hub can't tell whether it went in by a squash or a rebase |

**Where it stands.** On the issue, a quiet line. For a project, a list in its Details beside Git and GitHub. An agent gets the list with `unmerged` in `list`, which costs fewer characters than a tool of its own. It is read when the owner opens one of them or an agent asks, for all of a project's finished issues at once, and not again for half a minute. It stays in memory.

**What it doesn't know.**

- A commit that was reverted later still is in the main branch, and Hub says nothing.
- A squash of work that had fallen behind the main branch has other files, so Hub can't tell unless GitHub said so.
- When a Git folder was copied, the time of its last fetch may be the time of the copy.
- Files that only the owner's own list for all repositories ignores count as new.

**Measured** on made-up repositories, on Linux: 100,000 commits with 300 branches and 30,000 files take two to four seconds and up to 560 MB of memory, which the worker gives back when it ends. 300 squashed branches among 20,000 commits take four. Random repositories were compared with what `git` says of them: 4,000 histories and 4,500 working folders.

**Rejected.** Running `git`: settings, filters and hooks of a repository can start programs. Git as a library: a new dependency, mostly for writing, which would have to be checked for each of these limits as well. Comparing titles or changes to find a squash: titles repeat, and the same change can be in and out again. Git's file that makes long histories faster: a second place to read the same from, and 100,000 commits take about three seconds without it. A fetch before the answer: the ticket says that Hub only reads.

**Migration.** None. Tools level 30, and older connectors work as before. The file of pull requests in the profile now keeps the branch each goes into. **Roll back** by installing the build from before. It can't read that file once it has such a branch, so it shows no pull requests until the owner allows them again.
