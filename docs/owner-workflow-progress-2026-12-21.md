# Owner workflow work: progress at 21 December 2026

This records where the owner-workflow work (ADR 0044, backlog rows B56 to B69) stands, so a new session can pick it up cold. The detailed B60 plan is in [b60-plan-2026-12-21.md](b60-plan-2026-12-21.md).

## Where things stand

- **The development branch** is `claude/hopeful-ride-4rpxq9`.
- **Already merged into main:**
  - B57 to B59
  - the B61 foundation
  - B66
  - the split between agent review and owner review
  - the merge with the coordination work B70 to B74 (PR #39)
  - the palette search fix (PR #41)
- **On the branch only, ahead of main** (no pull request yet):
  - f7d174c: B60 step 1, core rules
  - e864ff5: step 2, schema 23
  - 82853a4: fixes from the step 1 review
  - 0937c96: step 3, agent tools
- **Last full check, at 0937c96, on Linux:** `pnpm check` passed, with 388 unit tests (4 Windows-only skips) and 60 Playwright tests. The desktop smoke test passed with the Chromium sandbox on. CI on GitHub only runs on pull requests, so Windows and macOS haven't run these commits yet. The Release workflow isn't run for each pull request, by the owner's choice.

## What the owner has decided

- **Requirements** stay separate from work items, linked many-to-many.
- **Checkpoints** is the default review level.
- **The UI** is simplified for situational awareness: Now, Project, Verify and Decide, as agreed from the mockups.
- **Evaluation images** go in a Hub-owned `_hub` folder that Hub cleans up.
- **From the "other ideas"**, keep only pull request evidence, release notes and the dogfood test.
- **Agent reviews** stay out of the owner's view by default, but the owner can still find them.
- **Who may close the owner's work** (decided 21 December):
  - A coordinator agent may close the owner's work on its own judgment. Small, low-risk fixes with passing tests can close with evidence. New features, visible changes and anything touching security or the owner's data go to the owner.
  - The owner can mark any item "I'll check this myself". Hub then refuses every agent close of that item. This is the one hard guarantee.
  - A review that reports failed or skipped tests, security, a big overrun or a requirement change always goes to the owner.
  - The agent that did the work never closes it.
  - Anything closed without the owner's check is recorded as not checked, and shows once under Landed (step 4).
- **The other B60 recommendations** in the plan's section 6 are accepted.
- **Ways of working:**
  - Work on this branch, because Hub is in daily use.
  - Open and merge pull requests without asking, but don't run the Release workflow each time.
  - Write to the owner in plain, conversational language. The owner doesn't read detailed spec documents.

## B60: what's left

1. **The review of steps 2 and 3 is done** and its fixes are in. ADR 0044 lists them.
2. **Step 4, the owner's screens.** The build plan is [b60-step4-plan-2026-12-21.md](b60-step4-plan-2026-12-21.md), in three pieces. It also has to cover:
   - `ownerRows()` in packages/core/attention.ts must ignore `ownerCheck`, `ask`, `answer` and `keep` entries when it decides an item's last word. Otherwise marking a handed-off item drops its handoff row, and a question on an item in Review replaces the review row.
   - `waiting()` in packages/core/focus.ts must read `item.check`. The owner's open Verify should put an item in Needs you even when an agent reviewer is named. An open agent Review stays out of the owner's views.
   - Landed shows "Closed by <agent>, not checked by you" once for each unchecked close (`unchecked: true` on the entry, `uncheckedWords()` in packages/core/requests.ts).
   - The inspector gets the "I'll check this myself" switch, and the new-item form offers it too.
   - The guide's "What the owner sees" section, once questions and checks show on Now.
3. **Step 5, the records:**
   - the B60 row moves to implemented, with verification counts;
   - B63 loses the "refused closes" part it pulled forward;
   - REQUIREMENTS H35 and H36;
   - README, ARCHITECTURE and ROADMAP, where they mention B60.
4. **One pull request for B60**, after step 4. It needs CI to pass on all three platforms. Then merge it and fast-forward the branch to main.

Known gaps to keep in mind (recorded in SECURITY and ADR 0044):

- Full-access agents are trusted with owner actions such as ordinary holds (ADR 0046). The mark, decision holds and verdicts are the exceptions.
- A second grant with a different name isn't the worker.
- The filer of an item is matched by name only, because create entries don't record a grant.
- Full-access sessions can still create issues directly until B63.
- Work a full-access agent promotes from a plan is recorded as the owner's, so the rule about closing work it filed doesn't see it.
- Moving an agent's task elsewhere takes its reported concern with it.

## After B60

The rows in order:

- B61: the rest of evaluation images, in Verify, plus Keep, the cleanup schedule and the `images` operation.
- B62: requirements. Its schema is 24.
- B63: review settings.
- B64: triage.
- B65: one kind of idea, which needs a migration.
- B67: pull request evidence.
- B68: release notes.
- B69: the dogfood gate, which needs the owner.

What can run in parallel:

- Planning any of these is read-only and safe at any time.
- Building in parallel is risky, because most rows change the same core write rules, and B62 has to take the schema number after 23.
- B67 and B68 are the most separate, so they are the best candidates to plan, and then build, alongside B60 step 4.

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
  - Run `source ~/.nvm/nvm.sh >/dev/null 2>&1; nvm use 24 >/dev/null` first.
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

## Small leftovers

- At 360 pixels, the control room's labels break mid-word. This predates the branch.
- The context folder pairs "held by person X" with "on hold:", which reads awkwardly.
- The B61 image reader's check-then-read gap can, at most, show an image from elsewhere.
