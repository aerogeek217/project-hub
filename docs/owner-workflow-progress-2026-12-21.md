# Owner workflow work: progress at 22 December 2026

This records where the owner-workflow work (ADR 0044, backlog rows B56 to B69) stands, so a new session can pick it up cold. The detailed B60 plan is in [b60-plan-2026-12-21.md](b60-plan-2026-12-21.md).

## Where things stand

- **The development branch** is `claude/hopeful-ride-4rpxq9`.
- **Already merged into main:** B63, review settings, B68, release notes, and B88, counts that say what they count (PR #46), B62, requirements (PR #44), B61, pictures in checks, and B67, pull request evidence (PR #43), B60 (PR #42), B57 to B59, the B61 foundation, B66, the split between agent review and owner review, B70 to B74 (PR #39) and the palette search fix (PR #41).
- **On the branch, going into the next pull request:** B64, triage. The plan is [b64-plan-2026-12-22.md](b64-plan-2026-12-22.md), and what an independent check changed in it is in [b64-plan-check-2026-12-22.md](b64-plan-check-2026-12-22.md), whose section 5 has the final rules. It has schema 35, and tools level 20 with step 4.
  - **Done:** steps 1, 2a and 3 (storage, counts, the owner's pictures) and the first part of 2b (the rules, not in use yet).
  - **To do:** the rest of 2b, then the agents' tools (4) beside the owner's screens (5), the form for bugs and ideas (6), and the last checks (7).
  - Nothing goes to main between the end of 2b and the end of 5: agents could file into a queue the owner can't answer yet.
- **PR #46 had no macOS machine on GitHub.** The owner ran the same steps on their own Mac at b9ac211 and everything passed.
- **Main was merged into the branch on 22 December,** with work sessions, discussions and the coordinator feed (B75 to B87). It has schemas up to 33 and tools levels up to 18. New records start at ADR 0065, since B65 takes 0064, backlog B91 and requirement W17. B100 to B112 are the hosted Hub.
- **Still to build after that:** B65 and B69, in that order (see After B62).
- **The upgrade from schema 22 to 34 was rehearsed on 22 December,** because the owner's own catalog was still at 22. The last version with schema 22 filled a catalog with 15 made-up projects, 394 items, linked folders, launches, runs and settings. The version from PR #46 opened it on Linux:
  - Every row, project and item was the same afterwards, and new work could be added to each project.
  - The backup Hub makes before the upgrade brought schema 22 back row for row, and the old version opened it.
  - The old version refuses the upgraded catalog and leaves it as it is.
  - The desktop app opened it too. The owner's real catalog and macOS weren't part of this.
- **CI on GitHub** runs only on pull requests, on Ubuntu, macOS and Windows. The Release workflow isn't run for each pull request, by the owner's choice.

## What the owner has decided

- **Requirements** stay separate from work items, linked many-to-many.
- **Checkpoints** is the default review level.
- **The UI** is simplified for situational awareness: Now, Project, Verify and Decide, as agreed from the mockups.
- **Evaluation images** go in a Hub-owned `_hub` folder that Hub cleans up.
- **From the "other ideas"**, keep only pull request evidence, release notes and the dogfood test.
- **Agent reviews** stay out of the owner's view by default, but the owner can still find them.
- **Who may close the owner's work** (decided 21 December):
  - A coordinator agent may close the owner's work on its own judgment. Small, low-risk fixes with passing tests can close with evidence. New features, visible changes and anything touching security or the owner's data go to the owner.
  - The owner can mark any item "I'll check this myself". Hub then refuses every agent close of that item. This was the one hard guarantee; the last piece of a user requirement (B62) and Hands-on (B63) are two more.
  - A review that reports failed or skipped tests, security, a big overrun or a requirement change always goes to the owner.
  - The agent that did the work never closes it.
  - Anything closed without the owner's check is recorded as not checked, and shows once under Landed (step 4).
- **The other B60 recommendations** in the plan's section 6 are accepted.
- **Finishing a user requirement** always goes to the owner (decided 21 December, for B62).
- **Private GitHub repositories** are to be supported for pull request evidence (decided 21 December, for B67).
- **In Delegated, agents decide what happens to the problems and ideas agents report** (decided 22 December, for B64). In the owner's words: "delegated means delegated, but preferably the coordinator would decide, not the agent."
  - The owner names no agent for this, not for findings and not for finished work. They added the same day: "a coordinator should be able to do this on its own, and should know to do it based on the documentation the mcp points it to."
  - How B63 (step 8) and B64 read that: any agent that coordinates, which today means one with full access, finds what waits in Hub's `queue` and decides, because Hub's guide tells it to. The agent that did the work, or reported the finding, never decides on it.
  - When no agent that could decide is connected, it comes to the owner. When one is but doesn't come within a day, Now shows the owner that something waits.
  - **"Trust the coordinator"** (decided 22 December, for B63 step 8 and B64): in Delegated a coordinator may close what helpers inside its own session did. It says who did the work and what it checked, and Hub takes its word. Each session counts as an agent of its own there. An agent still never closes what it did itself.
  - The owner hasn't been asked about, and this doesn't change, what comes to them at every level: what the product must do, gated actions and what they reserved for themselves.
- **The owner's own bugs** (decided 22 December, for B64): "if I report a bug, I'd expect it to be triaged and worked into the appropriate work package unless I identify it as a priority." The B64 plan says at its top how that is built.
- **Ways of working:**
  - Work on this branch, because Hub is in daily use.
  - Open and merge pull requests without asking, but don't run the Release workflow each time.
  - Write to the owner in plain, conversational language. The owner doesn't read detailed spec documents.

## B60

Done and merged in PR #42 on 22 December. The B60 row in BACKLOG.md has the counts, and ADR 0044's B60 notes have the decisions, departures and fixes. The plan for the screens is [b60-step4-plan-2026-12-21.md](b60-step4-plan-2026-12-21.md).

Known gaps to keep in mind (recorded in SECURITY and ADR 0044):

- Full-access agents are trusted with owner actions such as ordinary holds (ADR 0046). The mark, decision holds and verdicts are the exceptions.
- A second grant with a different name isn't the worker.
- The filer of an item is matched by name only, because create entries don't record a grant.
- Full-access sessions can still create issues directly, and accept or dismiss findings. B63 refuses that in Hands-on only, because a project without a level has to behave as before.
- Work a full-access agent promotes from a plan is recorded as the owner's, so the rule about closing work it filed doesn't see it.
- Moving an agent's task elsewhere takes its reported concern with it.

## B62

Done and merged in PR #44 on 22 December, after CI passed on all three platforms. The B62 row in BACKLOG.md says what it does, and ADR 0044's B62 notes have the decisions and departures. The plan was [b62-plan-2026-12-21.md](b62-plan-2026-12-21.md). Schema 24, tools level 8.

What to know before going on:

- The last piece of an accepted user requirement always goes to the owner, new work on a verified one included. A technical one follows B60's rules.
- A requirement the owner checks whole is one answer in the outbox of B60. The project page's other writes about requirements go through `packages/core/sends.ts`, one after the other.
- Items have room for an ID from the owner's own documents (B69), which nothing writes yet. The review level that history had room for is B63's.
- SECURITY lists what can still go wrong, under Requirements.

## After B62

The rows in order:

- **B63**, review settings, done.
- **B64**, triage. In Delegated the coordinator decides (see What the owner has decided).
- **B65**, one kind of idea, which needs a migration. The plan is [b65-plan-2026-12-22.md](b65-plan-2026-12-22.md). It takes schema 36, tools level 21 and ADR 0064. Its step 1 can be built beside B64's steps 5 and 6, and its step 2 waits until B64 is in main.
- **B68**, release notes, done.
- **B69**, the dogfood gate, which needs the owner.

What can run in parallel:

- Planning any of these is read-only and safe at any time.
- Later rows change the check pane too, so build them one at a time.
- Most rows change the same core write rules, so building two of those at once is risky.

## How the work has been run

- **The pattern:** one session acts as orchestrator.
  1. A read-only planning agent writes the plan.
  2. An implementer agent leaves its changes uncommitted.
  3. The orchestrator runs `pnpm check` and the desktop smoke test, then commits and pushes.
  4. An independent read-only reviewer goes over the commit, and an implementer fixes what it finds.
  - Two implementers can run at once only on different files. Commit by path.
  - No worktrees, per AGENTS.md.
  - Agents never use port 3000. Only the orchestrator runs `pnpm check` and Playwright.
- **Commands:**
  - Put Node 24 first on the path: `source ~/.nvm/nvm.sh; nvm use 24`, or `export PATH=/opt/nvm/versions/node/v24.22.3/bin:$PATH` where nvm isn't there.
  - `pnpm check` needs port 3000 free. Read its log for "failed" rather than trusting a chained exit code.
- **The desktop smoke test** runs as the non-root user `smoke`, with the sandbox on and never with `--no-sandbox`:

  ```bash
  E=$(node -e "console.log(require('electron'))"); su smoke -s /bin/bash -c "cd /home/user/project-hub && timeout 150 '$E' . --ozone-platform=headless --smoke"; echo exit=$?
  ```

  Expected noise: "Error occurred in handler" lines with their stack traces, ANGLE, X display, GPU, EGL and dbus errors, and one SSL -202 line. If Playwright can't find Chromium in a fresh container, link `/opt/pw-browsers/chromium` to `/usr/bin/chromium`.
- **Pull requests:**
  - Cite the requirement and backlog IDs.
  - Include the security impact, migration and rollback notes, and the user-visible changes.
  - CI runs `pnpm check` on Ubuntu, macOS and Windows.
- **Windows** needs care in tests:
  - use `realpathSync.native` for temporary paths, because 8.3 short names break comparisons;
  - allow for the coarse file clock, which needs a short wait before a change shows.
  - never test on an exact deadline or on the order a disk lists its files.
- **macOS** runs slower in CI, so a browser test must wait for what it relies on. `page.mouse.wheel` returns before the page has seen the scroll, and focus can't go to a button that is hidden for a moment.

## Small leftovers

- The B61 image reader's check-then-read gap can, at most, show an image from elsewhere.
- From the last look at B62, none of them blocking. The first is worth fixing with the next change to the check pane:
  - Fail two requirements in one check, have it split within the five seconds, open one half, press Undo and type. The other half's tick is lost, and only the first half says so. Reading the kept draft again after Undo, instead of the pane's copy, may be enough.
  - **Show what changed** can very rarely stand there with no sentence beside it, and when one tick is cleared and another moves, the two lines can seem to disagree.
  - If an Accept from the form fails with nothing typed and the proposal is answered before the owner presses **Open** in the bar, the bar's line stays until they close it.
