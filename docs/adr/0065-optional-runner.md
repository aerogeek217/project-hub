# 0065 · An optional runner, and a coordinator that grooms

Accepted for B113 to B124 (PH-30), O01 and O02, with H27, H36, W01 to W03 and W17 to W20. Amends ADR 0028 and 0033. The plan is [b113-plan-2026-12-22.md](../b113-plan-2026-12-22.md).

**Problem.** Agents on one computer spend much of their time waiting for each other, and a coordinator spends its time arranging turns. Hub holds what there is to do and in which order, but agents can't read that order, nothing starts the next session, and finished work waits for somebody to look.

**What the owner decided on 22 December 2026.**

- A coordinator may groom the backlog and Up next.
- Nothing may force this way of working on them.
- The app tells them how to run it.

**Decision.**

- **Every part is off or unused until the owner chooses it.** No default changes, no field becomes required, and no claim, review or close depends on a runner. A project that uses none of it behaves as before.
- **Hub still starts nothing.** ADR 0028 and 0033 stand. The runner is a program of its own in `apps/runner`, which the owner starts in a terminal, each time with how long it may run (B165), and can stop there. Hub has no button for it and no way to launch it.
- **One list says what is next.** `next` gives planned work in Now and Next in the order of Up next, with what keeps each item from starting. Ready to dispatch in the app uses the same rule.
- **Grooming is small writes.** `groom` moves one item in Up next or sets one field, with a reason and what the caller read. It is stored as the `order` and `edit` entries that history has always had. The rules of each review level hold as they do for an edit. The owner sees what agents changed and can put it back.
- **A run is reported, not recorded in the project.** `run` keeps the state of a run in a file of the device's profile. It changes no project, so it makes no other agent's write stale and is taken while agents are paused.
- **A limit on returns is a rule the owner sets for a project.** After that many returns by agents, the next review goes to the owner and carries the mark "I'll check this myself" (ADR 0044, B60), which no agent can take away.
- **Large files of Git LFS are copied, not fetched** (B219). The runner takes them from the project's `.git/lfs/objects` and checks each against the commit. Starting `git-lfs` with fixed arguments was the other way. It reads the Git settings and `.lfsconfig`, which can name addresses and programs, so the runner would have to take all of those away from it. The price is that the owner fetches what is missing.
- **The runner's Git doesn't write or compare files by the project's settings** (B219). It gets a Git folder of the runner's own for that, with the project's files borrowed and a short list of harmless settings copied, such as line endings. Switching off every program that the settings name was the other way. This one needs no list of what could start something. The price is a few more calls of Git for each worktree, and that a new setting of Git about how files are written has to be added to the list.
- **The runner holds each folder of a worktree before it empties it** (B219), because a program that an agent left there may still be at work. On Windows it holds a folder with a file in it that nobody else can open, and on Linux it deletes by way of the open folder. A small program that goes into each folder was the other way. On Windows a program can still make a link of its working folder once that is empty. The price is that deleting takes two to three times as long.
- **Turns for heavy jobs stay outside Hub.** `hub-turn` works with Hub closed and without the runner. Reservations (ADR 0047) last until work is Done, so they don't fit a two-minute test run.

**No schema change.** B65 takes schema 36, and this work was built beside it. The settings and the runs live in the profile, as the keys of B67 do, so they are in no backup and don't move with a project. An older build ignores them. If projects sync one day (B106), the limit on returns should move into the project.

**What the runner may and may not do** is in SECURITY.md, under Working with a runner.

**Rejected.** Starting sessions from Hub: it would give every connected agent a way to a process. Symphony as it is: it is built around Codex and would need an adapter for Hub, and its own text calls it an early preview. This borrows its loop: poll, one fresh session for each item, stop what is silent, wait longer after each failure, and look at the item again before every start. Waking a session that has stopped: only a preview feature of one service can.

**Roll back** with the previous build. It ignores `workflow-v1.json`, `runs-v1.json` and `crew-v1.json` in the profile. Items marked by the limit on returns keep their mark, and the owner clears it as usual.
