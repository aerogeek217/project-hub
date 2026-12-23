# Owner workflow: where the work stands

As of 23 December 2026, for whoever takes over the work of [ADR 0044](adr/0044-owner-workflow.md) (backlog rows B56 to B69).

## What is left

- **Under way: the new interface,** five pages in one frame ([ADR 0066](adr/0066-five-pages.md), rows B125 to B136). It is built in three parts: B125 to B128, then B129 to B132, then the rest. The owner tries each part on their Mac before it is merged.
- **Merged:** everything up to B65, one kind of idea ([ADR 0064](adr/0064-one-kind-of-idea.md)). That is schema 36 and tools level 23.
- **B69,** this repository's own open work in Hub ([plan](b69-plan-2026-12-23.md)), was tried on the owner's computer. Its first fix, PH-48, is on `dev/ph-48-opening-question` and waits for the owner's own check. Whether daily work moves into Hub is their decision.
- **B89 to B92 and B100 to B112** (the hosted Hub, [plan](b100-plan-2026-12-22.md)) are proposed. See BACKLOG.
- **B113 to B124,** the optional runner ([ADR 0065](adr/0065-optional-runner.md)), were merged in PR #50. The trial, B124, is left.
- **Next free numbers:** ADR 0067, backlog row B137, requirement W25.

Build one row at a time. Most of them change the same rules for writing and the same check pane. Planning is read-only and can go on beside it.

## How to work

- The development branch is `claude/hopeful-ride-4rpxq9`. Hub is in daily use, so main has to stay good.
- Merge nothing until the owner has tried it and says so. Open a pull request only when they ask. Don't run the Release workflow (owner's choice).
- CI runs `pnpm check` on Ubuntu, macOS and Windows, for pull requests only. The owner runs the same steps on their Mac only when GitHub had no macOS machine twice in a row. They can't do that all the time, so keep it for the end.
- Write to the owner in plain, conversational language. They don't read detailed specifications.
- One session coordinates. A read-only agent plans, another builds and leaves its changes uncommitted, and the coordinating session checks, commits and pushes. Then one independent reviewer looks at it, once for each row. Fix what loses data, lets an agent overstep or gets in the owner's way, and put the rest in BACKLOG. What changes the owner's stored data is still reviewed until nothing is found. Two agents can build at once only on different files, so commit by path.
- Only the coordinating session uses port 3000 and `pnpm check`. An agent that builds screens runs browser tests on a port and an output folder of its own.

## Commands

- Node 24 first: `source ~/.nvm/nvm.sh; nvm use 24`, or `export PATH=/opt/nvm/versions/node/v24.22.3/bin:$PATH`.
- Read the log of `pnpm check` for "failed". A chained exit code can hide it.
- The desktop smoke test runs as the user `smoke`, with the sandbox on and never with `--no-sandbox`:

  ```bash
  E=$(node -e "console.log(require('electron'))"); su smoke -s /bin/bash -c "cd /home/user/project-hub && timeout 150 '$E' . --ozone-platform=headless --smoke"; echo exit=$?
  ```

  Expected noise: "Error occurred in handler" with stack traces, ANGLE, X display, GPU, EGL and dbus errors, and one SSL -202 line.
- If Playwright can't find Chromium in a fresh container, link `/opt/pw-browsers/chromium` to `/usr/bin/chromium`.

## Tests on other systems

- **Windows:** use `realpathSync.native` for temporary paths, since short names break comparisons. The file clock is coarse, so wait a moment before a change shows. Never test on an exact deadline or on the order a disk lists its files.
- **macOS** is slower in CI, so a browser test has to wait for what it relies on. `page.mouse.wheel` returns before the page has seen the scroll, and focus can't go to a button that is hidden for a moment.

## Loose ends

- The owner installed the build of be2f658 on their Mac on 23 December 2026, which took their own catalog to schema 36, and says that it looks right. A copy of the data and the app from before is in a folder in their home folder.
- **A tick can get lost (B62).** Fail two requirements in one check, have it split within the five seconds, open one half, press Undo and type. The other half's tick is gone, and only the first half says so. Reading the kept draft again after Undo, instead of the pane's copy, may be enough. Fix it with the next change to the check pane.
- **Show what changed** can very rarely stand there with no sentence beside it, and when one tick is cleared and another moves, the two lines can seem to disagree.
- If an Accept from the form fails with nothing typed, and the proposal is answered before the owner presses **Open** in the bar, the bar's line stays until they close it.
