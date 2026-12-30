# The runner

The runner works through your list for you. It asks Hub what is next, starts a fresh session of Claude Code or Codex for each item, and continues with the next when that one ends. Each session has a separate folder and branch.

It is optional. Hub works the same without it, and you can still work by hand or in chats beside it. Hub never starts it: you do, in a terminal, and each time you say how long it may run. You can stop it sooner with Ctrl-C (B122, B123, B165, [ADR 0065](adr/0065-optional-runner.md)).

## What you need

- Hub, open. When you close it, nothing new starts. See **Keep running in the background** in [the guide](../GUIDE.md#running-work-with-agents).
- Claude Code or Codex, installed and signed in. The runner uses your sign-in as it is, and never reads it.
- Git 2.41 or newer, and each project in a Git repository on this computer. One with large files in Git LFS needs [those files on this computer](#large-files-in-git-lfs). A project whose files need another Git filter [can't be used](#what-git-starts).
- A remembered name with full access for the worker, under **Settings → Agents → Manage access**. Give a reviewer another name, because nobody closes work they did. If you choose who coordinates in Hub, choose the reviewer's name: the reviewer is the one that closes, and not what is called `coordinator` here. An issue that names yet another agent to review it waits for that one first. The runner starts nobody to close an epic or a milestone, so do that in a session under that name, or in Hub.

## Set it up

**Agents → How agents work → Running work with agents → Set up runner** fills in the settings file and has each command to copy. In a checkout, after `pnpm build`, the runner is `node` (version 24) and the full path to `dist/runner.cjs`. Below, `hub-runner` stands for that command.

A full example, with a worker in Claude Code and a reviewer in Codex:

```json
{
  "hub": {
    "runtime": "C:/path/Project Hub/Project Hub.exe",
    "script": "C:/path/Project Hub/resources/client.cjs"
  },
  "projects": [
    { "id": "11111111-2222-4333-8444-555555555555", "folder": "C:/code/synth", "base": "main" }
  ],
  "services": {
    "claude": {
      "command": ["claude"],
      "args": ["--permission-mode", "acceptEdits", "--allowedTools", "mcp__project-hub", "Bash(git add *)", "Bash(git commit *)", "Bash(pnpm test *)"],
      "grantFile": "/full/path/to/the/worker.grant",
      "atOnce": 1
    },
    "codex": {
      "args": ["--sandbox", "workspace-write", "-c", "sandbox_workspace_write.writable_roots=[\"C:/Users/me/.project-hub\"]"],
      "grantFile": "/full/path/to/the/reviewer.grant"
    }
  },
  "roles": {
    "worker": "claude",
    "reviewer": { "service": "codex" },
    "coordinator": { "service": "claude", "grantFile": "/full/path/to/the/coordinator.grant", "below": 3, "everyMinutes": 30 }
  },
  "atOnce": 2,
  "state": "C:/Users/me/hub-runner",
  "turn": "C:/path/Project Hub/resources/turn.cjs"
}
```

The setup of a remembered name shows where its grant file is. The settings hold only its path. Never copy what is in it.

| Setting | What it does |
|---|---|
| `projects` | The only projects it takes work from. `base` is the main branch, `main` if you leave it out |
| `services` | The programs it may start. `command`, `args` and `model` are optional. `atOnce` is how many of that service may run together, 1 if you leave it out. Codex can't have more. On Windows, see [which program it starts](#which-program-it-starts-on-windows) |
| `roles` | Which service does what. `reviewer` and `coordinator` are optional. Each can have a separate `grantFile` |
| `atOnce` | How many run together in all: 2 if you leave it out, and at most 8 |
| `silentMinutes` | Stop a run that has printed nothing for this long: 15 |
| `tries` | How often it tries one item: 3 |
| `pollSeconds` | How often it looks: 30 |
| `state` | A folder for its notes, logs and worktrees. It can't be inside a project |
| `turn` | Optional. Tells agents to let heavy jobs [take turns](turns.md) |
| `allowKeys` | `true` lets runs use API keys from your environment. **They are then billed by use** |

### Which program it starts on Windows

If `command` is only a name, such as `claude`, the runner looks for it in your PATH, and not in the folder you start it from. It also skips its `state` folder with the worktrees in it, your projects, and any folder in PATH that isn't a full path. To use a program from one of those, give its full path. Git is found in the same way. If the runner doesn't find a program, it says so and starts nothing.

It starts only an `.exe` or a `.com`. A `.cmd` file, which is what `npm` installs, needs a shell, and a shell could read a part of the instruction as a command. In that case put `node` and the full path of the program's own script in `command`, such as `["node", "C:/path/to/codex.js"]`.

An agent's own commands don't look in the folder they run in either. So to run a script from there, it has to write `.\build.cmd` and not `build.cmd`. Claude Code already works like that.

### What Git starts

The runner uses Git to make and remove worktrees. A project's Git settings can name programs for Git to start, and an agent may be able to change them. So the runner's Git starts no hooks, no filters and nothing else that is named there. It also takes the project's files as they were committed, whatever [`git replace`](https://git-scm.com/docs/git-replace) puts in their place. It fetches nothing and gets none of the [keys](#keys-an-agent-doesnt-get) that an agent doesn't get. Your agents' own Git works as always.

- **A project whose files need a filter,** other than that of Git LFS, would have wrong files in its worktrees. So nothing starts there. If only the branch of one item needs a filter, only that item isn't started.
- **An `includeIf` in the project's `.git/config`** is refused in the same way, because the runner can't see what it would add. One in your own Git settings is fine.
- **An `attr.tree` in Git's settings** is refused as well. With it Git takes `.gitattributes` from somewhere else than the commit.
- **A partial clone** may lack files, and the runner's Git doesn't fetch them. Then it can't make the worktree. Fetch them yourself first.

Of these settings the runner's Git takes only how files are written, such as their line endings.

**If the runner can't use one of your projects,** it leaves that one out, says why, and starts the others. Besides those above that is a project whose folder is gone, isn't a Git repository or has no main branch, one with [too many settings](#settings-that-the-work-changed) in its main branch, or one whose [large files](#large-files-in-git-lfs) aren't on this computer. Put it right and start the runner again.

### Large files in Git LFS

With Git LFS a commit has only a pointer to each large file: its SHA-256 and its size. The file itself is in `.git/lfs/objects` of the project. The runner copies it from there into each worktree and checks that it is the very file that the commit names. It starts no `git-lfs` for that and downloads nothing. That program goes by the project's settings and its `.lfsconfig`, which can name programs and addresses, and an agent can write in both.

- **If a file isn't on this computer,** nobody starts there, and the runner says which one it is. Get it with `git lfs fetch origin main` in the project's folder, or with the name of the item's branch. That command goes by the settings in the project's `.git/config`, so look at those first if an agent could have changed them. If you left some files out with `lfs.fetchexclude`, the runner needs those too.
- **If you moved the files elsewhere** with `lfs.storage` or a link, the runner doesn't find them.
- **Each worktree has its own copy,** so many large files need time and space. If less than 1 GB would stay free on the disk, the runner makes no worktree and says so.

An agent's own Git uses Git LFS as always.

### Settings that the work changed

Claude Code and Codex read settings from the project's folder: hooks, permissions, servers and skills. [Claude Code uses hooks from there without asking](https://code.claude.com/docs/en/permissions#what-runs-before-you-trust-a-folder) when nobody is watching. So the runner starts nobody in a folder where the work has changed `.claude`, `.codex`, `.agents`, `.gemini` or `.mcp.json`, not for a review and not to continue. It compares the files that are in the folder, before anybody starts there: also ones that aren't committed, at the top of the project ones that Git ignores, and all in another repository that somebody put in there, such as a submodule that an agent filled. A link that leads out of such a repository counts as changed too. Line endings are no change, whatever your `.gitattributes` say about them. `CLAUDE.md`, `AGENTS.md` and the notes that [Claude Code's subagents](https://code.claude.com/docs/en/sub-agents#enable-persistent-memory) keep in `.claude/agent-memory` or `.claude/agent-memory-local` don't count, because they are only text for the agent.

If it made the folder just now and something changed, it removes the folder again. It makes no other for an hour, or until the item's branch, your main branch or the project's Git settings have changed. Another program can be the reason too, such as a virus scanner that deleted a script. If the runner only couldn't read something, it tries again after five minutes.

The runner says which file it is, or only that it has an unusual name. Then you find it among the changes on the item's branch or in its worktree. Look at it first:

- **If you want the change,** commit the same files on the main branch. The runner then goes on by itself.
- **If you don't,** undo it on the item's branch or in its worktree.

A few projects are special here:

- **A Git submodule in there** stays empty in the runner's worktrees, so an agent has to do without its skills. If the agent fills it, nobody starts there until the folder is empty again, because the runner can't compare what is in it. The same goes for a submodule anywhere else that brings such settings along. The runner names it, with the command that empties it: `git submodule deinit`.
- **A link to a folder outside the worktree** counts as changed too, if that folder is another repository or has such settings right in it, or is on another computer. If you want the link, commit it on your main branch.
- **Files that Git writes in another way than you committed them,** because of `ident` or `working-tree-encoding` for example, are fine if the `.gitattributes` in your main branch say so. What is in `.git/info/attributes` or in your own Git settings doesn't count, because an agent could have written it. Move it to `.gitattributes`.
- **With a sparse checkout** the runner's worktrees have these settings too, even if you left them out. Otherwise an agent would start without your limits. Your own folder stays as it is. In cone mode Git can only add whole folders, so for `web/.mcp.json` you get all of `web`, and all settings in there are compared.

A folder in there that can't be opened counts as changed. If Git can't open one anywhere else in the worktree, nobody starts there either, because settings could be in it. More than 1,000 files, 20 MB or 20 folders in each other are too much to compare, and then nobody starts there either. Files in Git LFS count with their own size. The same goes for another repository in there with more than 50,000 files and folders. If your main branch itself has that much in there, move what isn't a setting somewhere else, such as large files. Until then the runner leaves the project out.

The settings in your main branch count as yours. If they start scripts of the project, keep those in `.claude` or `.codex` too, because only what is in there is compared.

### Keys an agent doesn't get

The runner leaves these out of what an agent gets from your environment, and says at the start which ones, by name:

- API keys and paid providers, unless you set `allowKeys` (see [At a usage limit](#at-a-usage-limit)).
- Keys, tokens and codes of Hub, Cloudflare and GitHub, such as `PROJECT_HUB_KEY`, `CLOUDFLARE_API_TOKEN` and `GITHUB_TOKEN`. An agent that the runner starts has its own connection to Hub, and it doesn't push or deploy.

It goes by the names of the variables, and knows the keys of Hub and GitHub by how they look too, also inside of something longer, such as a header or an address. It doesn't know one that is written in another way, such as in Base64. Any other key, such as an npm token in `NPM_TOKEN`, stays, because your tests may need it. If a project does need a GitHub token, for example to install private packages, set it in the settings of Claude Code or Codex. Leaving a key out doesn't sign anybody out: an agent can still use what you're signed in to on this computer, such as Git or `gh`, as far as its permissions let it.

### Choose permissions with care

A session runs without you, so nobody answers a permission question. What isn't allowed is refused, and the item comes back undone. Allow what the work needs and no more: Hub's tools, commits, and the commands that build and test the project. The page fills in the first two for Claude Code. The last you add yourself. You can do that in `args`, as above, or in the settings of Claude Code or Codex. With `turn`, the command starts with Hub's runtime or `node`, so allow that too.

The runner refuses to start with a setting that switches permissions off, such as `--dangerously-skip-permissions`, `--yolo` or `danger-full-access`, and with a shell as the command. It can't see what you have set in the settings of Claude Code or Codex.

Text in Hub can mislead an agent that reads it. The permissions you choose are what limits the damage.

### Agents in a sandbox

A sandbox limits where an agent's commands can write. Codex uses one. In Claude Code it is off until you turn it on. Two things need more than the agent's folder:

- **Heavy jobs.** `hub-turn` writes in `.project-hub` in your home folder. An agent that may not write there gets exit code 74, and its job doesn't start. For Codex, add the folder's full path to `writable_roots`, as in the example. For Claude Code, add `~/.project-hub` to `sandbox.filesystem.allowWrite` in its settings. Use `hub-turn` once yourself first, so that the folder is there.
- **Commits.** The folder of a run is a Git worktree. Its Git data isn't in that folder but in the `.git` of the project.
  - **Codex can't be expected to commit there.** [Its documents](https://learn.chatgpt.com/docs/agent-approvals-security) say that `workspace-write` keeps `.git` read-only, and also the Git folder that a worktree points to. We found no setting there that lifts this. So use Codex as the reviewer, which commits nothing, and Claude Code as the worker.
  - **Claude Code should be able to.** [Its documents](https://code.claude.com/docs/en/sandbox-reference#git-data-written-inside-the-sandbox) say that a sandboxed command can write there, unless you block it.

None of this has been tried with a real agent yet.

## Start with a dry run

```sh
hub-runner --settings C:/Users/me/hub-runner/settings.json --dry-run
```

It says what would start now, and for each other item why it wouldn't. It changes nothing and starts nothing.

## Start and stop

```sh
hub-runner --settings C:/Users/me/hub-runner/settings.json --for 3h
```

Every start has exactly one of the first three. Without one, or with something it can't read, the runner starts nothing and shows an example of each. There is no default and no setting for it. A dry run needs none.

| Option | What it does |
|---|---|
| `--for 3h` | Stop after that long. You can also write `45m` or `1h30m` |
| `--until 23:30` | Stop the next time the computer's clock says 23:30. In the evening, `07:00` is tomorrow morning. With a date, write `--until 2026-12-26 07:00` |
| `--no-limit` | Run until you stop it |
| `--once` | Look once, wait for the runs that started, and stop. If they take longer than the time you gave, it stops then. Good for a first try |
| `--forget` | Try again what it left alone after too many tries |

At the start it says when it will stop, with the date when that isn't today. The most is 30 days.

**Leave its window open.** The time limit works only while the runner does. If you close the window, the runner first ends its runs and releases their claims, as with Ctrl-C. But if something ends the runner itself, such as Activity Monitor, its agents may keep running without a limit until you start it again.

**When the time is up,** it ends the runs, which can take 20 seconds, and releases their claims with a note that says why. What they did stays in the worktree and on the branch, and the next start continues from there. If the computer was asleep at that time, it does this right after the computer wakes, and starts nothing before. After more than 30 minutes of sleep the claims have run out by themselves, so there is only the note.

- Work that an agent has sent to review stays in review, and a question to you stays open.
- A start that was half done isn't made. Its folder is there for the next time.
- Its last lines name an item whose claim Hub couldn't release, such as when Hub is closed. The next start tries again. A claim that nobody releases runs out by itself within 30 minutes.
- They also name an agent that couldn't be ended, with the command to end it yourself. Do that soon, because it may still be working. If the command doesn't help either, restart the computer.
- The very last one says [whether anything that the agents started still runs](#what-the-agents-leave-running).

**Ctrl-C** does the same sooner. A second Ctrl-C ends everything at once, and names an agent that may still be running. It doesn't look for what else the agents started. Ctrl-Z, which halts other programs, doesn't halt the runner, because its agents would run past the time.

**When it can't write its file,** such as on a full disk, it stops its runs in the same way and says why. Without that file it couldn't clear up after a crash.

The exit code is 0 after the first Ctrl-C and when the time is up, since both are what you asked for. It is 1 when an agent couldn't be ended or may still be running, when something that an agent started is still running, when a file couldn't be written, or after another error, and 2 when something in the command or the settings is wrong.

**If the computer's clock is changed,** the runner gets no more time from it. Set forward, it stops sooner. Set back, the end moves back too, and the runner says so, so with `--until 23:30` it can stop before the clock says 23:30. Only a clock that was set back while the computer slept may go unnoticed. When summer time starts or ends, 3 hours are still 3 hours. If a time comes twice that night, the next one counts. If it is skipped, the moment after it counts.

**Pause all agents** in Hub keeps new runs from starting. Those that run keep running, but can't change anything in Hub.

**Agent runs** in the Overview of **Agents** shows each run and how it ended.

### What the agents leave running

An agent can start programs that go on without it, such as a test server in the background. The runner ends an agent together with what it knows belongs to it, but some programs get away from that. So before it says "Stopped.", it looks at every program on this computer:

- **It found nothing.** Then it says so.
- **It knows that an agent started a program.** It names it, with the command to end it.
- **It can't tell.** These programs began while an agent was at work, and what started them has ended. Much of what runs in Git Bash looks like that, and so does a program that you opened yourself through a launcher. The runner names them with their numbers. Look at one in Task Manager before you end it.
- **The computer didn't answer, or its clock was set back.** Then the runner says that it can't tell. After a restart of the computer nothing is left.

The runner ends none of these programs, because it can't be certain enough that they aren't yours. It also can't see that an agent asked Windows itself to start something, such as a scheduled task or a service.

## What it does with an item

1. It takes work in this order: sent back or unfinished, then reviews, then what is assigned to the worker's name, then the first ready issue in the **backlog**. The order is yours. The runner ranks nothing.
2. The worker claims the item, works in its folder, commits on the branch `hub/<key>`, and sends the work to review. It is told not to merge or push.
3. The reviewer, if you have one, looks at it in a new session and a separate folder.
4. If a session needs a choice from you, it asks and ends. Work on the item continues after your answer.

**When a run fails,** by ending without a review, crashing or going silent, the runner tries again after 10 seconds, then waits longer each time. After the last try it leaves a note on the item and leaves it alone. Any change to the item, such as a note from you, lets it try again.

**It stops a run** when someone else takes the item, or when you put it on hold or close it.

**It doesn't start** what is on hold, blocked, claimed, assigned to a person or another agent, waiting for a plan that you haven't approved, or in an epic whose turn hasn't come.

**A coordinator,** if you have one, starts when fewer than `below` items are ready or something waits for it, such as a report or an idea it could decide on. That is at most every `everyMinutes`, and only if something has changed.

## At a usage limit

The runner releases the item, says until when the service rests, and starts nothing with it before then. If no time is given it tries again after an hour. It isn't counted as a failed try. The other service keeps working.

It stops a run that has met the limit, so that it doesn't continue with usage that costs extra. It never buys usage. It also takes API keys and paid cloud providers out of [what an agent gets](#keys-an-agent-doesnt-get). **If you have allowed extra usage in your account, turn that off there if you don't want it.** The runner can't see it.

## After a crash

Start it again. If a session of the last runner still runs, the runner ends it and starts the same run again, with the claim it had. It stops only a process it knows it started. If it can't end that one, it says how you can. Until then it starts nothing on that item, so that two sessions never work in one folder, and counts the session as one of those that may run at once.

Sometimes it can't be sure that the session has ended, such as when the computer doesn't answer, or when a program with the same number runs that may be the agent under another name. Then it leaves that item alone, says so, and continues with the others. This is how you free the item:

- **Restart the computer.** That ends every session, and the next start of the runner continues with the item.
- **Or end the session yourself.** The runner names the process and the command, `kill -9 -4242` on a Mac or Linux and `taskkill /F /T /PID 4242` on Windows. Look first whether that is still the agent, with `ps -p 4242` or `tasklist /FI "PID eq 4242"`, because the command ends whatever has that number now. Windows may refuse to end a protected program. Then it isn't the agent, and only a restart helps.

What the session had started, such as a test run, ends with it. If the session itself had already ended, the runner can't be sure what is left of it. Then it says that something may still be running, with the command to end it.

On Windows a session ends together with the runner, so usually none is left. A command that the session had started may keep running, such as a long test run. When the next runner ends, it names those that it finds.

Only one runner can use a `state` folder. A second one says so and ends.

## Logs, worktrees and cleaning up

Everything is in the `state` folder:

| Where | What |
|---|---|
| `logs/` | What each session printed, the last 50. **Keep these private.** They hold what the agent read and wrote, and your code |
| `worktrees/` | A folder for each item in work, named by its key |
| `runner.json` | What runs, what is tried again and when |

The runner removes a worktree when it made it, nothing in it is uncommitted, and its commits are in your main branch. Files that Git ignores, such as build output or a local `.env`, go with it. It keeps the branch. If you want to keep a worktree, lock it with `git worktree lock`.

On Windows a worktree stays while a program works in one of its folders or has a file from there open, and the runner tries again later. A program that was only started from there doesn't always keep it. If something gets in the way while the runner is deleting one, it stops. What is left has a name that begins with `.gone-` and goes at the next start of the runner. If the runner was ended in the middle of that, it also has Git forget the worktree, so that you can delete its branch. If Git deleted only a part of a worktree, the runner deletes the rest, as long as that is only what was committed.

If you move a worktree somewhere else yourself, tell Git right away where it is now, with `git worktree repair` and the new folder. Then the runner leaves it alone, and says that the branch is checked out in another folder if it is to work on that item again. If it gets there before you told Git, it takes the worktree for deleted and makes a new one. Your files stay in the moved folder, but Git takes it for the new worktree then. So use no Git in there any more, not even `git worktree repair`, and copy what you need out of it.

A worktree stays if you merged with a squash, because its commits aren't in the main branch then. It also stays if an agent filled a submodule in it, because what is in there may be nowhere else, if the project no longer has one of its large files, or if Git can't open a folder in it. The runner sees no more than Git does: a change that somebody told Git to overlook with `--assume-unchanged` or `--skip-worktree`, commits in a repository that somebody made inside a tracked folder, and refs under `refs/worktree` go with the worktree. To remove one yourself, run this in the project's folder. With a filled submodule Git also wants `--force` after `remove`, so look into it first.

```sh
git worktree remove C:/Users/me/hub-runner/worktrees/PS-12
```

If the runner says that a worktree is only half made, Git is still making it or was ended in the middle of that. If it stays like that, use the same command with `-f -f` after `remove`. Do that also when you have deleted its folder yourself.

To remove everything, stop the runner, remove the worktrees like that, and delete the `state` folder. The branches stay until you delete them.

## What it never does

- Start by itself, run past the time you gave it, or take work from a project you haven't named.
- Take what a person or another agent has.
- Start something in a project that can only be read, such as one that syncs while Hub can't reach your server. What it still has to write there it writes later.
- Take or check work that was handed out in the cloud before you allow that for the project or the issue. That includes work it had begun, if somebody in the cloud changed it after the last session ended. Until you allow it, it waits.
- Merge, push, or delete a branch. A reviewer it starts is told not to merge either, also when it is the coordinator, and to say in its note that the branch still has to be merged.
- Close or accept work. Only a reviewer session does that, and only where the project's review level lets it.
- Switch off permissions, read a sign-in, or buy usage.
- Put a title or a description from Hub into a command, a file name, a report or its messages.

## Not confirmed yet

The runner has been tested with made-up agents only. These wait for the trial with real ones (B124):

- **Settings that the work changed.** Which files count comes from the documents of Claude Code and Codex, and wasn't tried with either.
- **Sandboxes,** as above. It also isn't documented how Codex handles approvals for Hub's tools in a run like this.
- **The end of a run at a limit.** Claude Code's documents describe [the event](https://code.claude.com/docs/en/agent-sdk/typescript#sdkratelimitevent) that says a limit was met, but not what the program does next. [Codex's](https://learn.chatgpt.com/docs/non-interactive-mode) name no event for it, so the runner goes by the words of the error. A new wording would count as a failed try.
- **Sleep.** Waking after the time is up was tested with a clock that jumps, and not with a computer that slept.
- **Commands that an agent starts apart from itself.** Claude Code gives each shell command a separate process group. We don't know yet whether it ends them all when the runner stops it. [The runner's last lines](#what-the-agents-leave-running) show it.
- **Closing the window** was tested on Linux. On Windows the system ends the runner about 10 seconds later, so its agents get only 3 seconds to end by themselves. If that isn't enough, the next start clears up.
- **Long quiet commands.** A test run of more than 15 minutes that prints nothing, or a long wait for a turn, may look like silence. An agent that says with `progress` how long its work waits isn't stopped before then. Raise `silentMinutes` if it happens to others.
- **Windows.** A session is ended there without time to finish. Agents are told to take turns only if you start the runner with Node 24 instead of Hub's program.
