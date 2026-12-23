# Project Hub guide

Local-first Windows and macOS desktop workspace for personal projects. Track projects, plan and claim work, record decisions and revisit paused projects offline. Use supervised tools, dependency graphs, evaluation and a local two-agent review team.

## Setup

Use Git, Node.js 24 LTS (CI uses 24.22.3), npm and pnpm 11.25.0. Run from the checkout root. Use the installed pnpm if it already matches. Otherwise run `npm install --global pnpm@11.25.0` in a user-owned Node installation. Cloud already includes Node, pnpm and Chromium.

```sh
pnpm install --frozen-lockfile
pnpm exec install-electron
pnpm dev
```

Open http://127.0.0.1:3000 in a local browser. Demo workspace starts with six synthetic projects. Macro Pad has a sample question, a sample check and a few requirements, so you can try answering an agent and writing down what a project must do. Changes stay in this browser origin under hub.demo.v2. Never enter private data here. Stop Vite before running tests. From Cloud use the platform preview controls if available. No secrets, paid AI subscriptions, database server or environment file needed. Initial downloads require the npm registry, GitHub release assets and, if needed, Playwright browser downloads. Keep proxy and CA verification enabled. When using an HTTP proxy for Electron downloads set ELECTRON_GET_USE_PROXY to 1.

On Cloud shells with a read-only home, set these before installing or running pnpm.

```sh
export XDG_CACHE_HOME=/workspace/project-hub-tools/.cache
export XDG_DATA_HOME=/workspace/project-hub-tools/.data
export npm_config_cache=/tmp/project-hub-npm
export ELECTRON_GET_USE_PROXY=1
```

The checkout has its own lockfile and scripts. The separate onboarding fixture is unnecessary. Do not run its server concurrently on port 3000. For intentional dependency changes use pnpm, review versions and install scripts, and commit both manifest and lockfile. Only esbuild's install hook is allowed. Electron uses its explicit installer. Squirrel is unused.

## Commands

| Command | Behavior |
|---|---|
| pnpm dev | Browser mode with Vite hot reload |
| pnpm build | Bundle web, preload, desktop main and Node reader into dist |
| pnpm desktop | Build and launch Electron on a graphical host. Opens the same catalog as the installed app unless you name a profile, as below |
| pnpm service | After build, print one in-memory v2 snapshot. For persistence use `node dist/service.cjs path/to/new.sqlite` under an existing writable directory |
| pnpm test | Vitest with temporary SQLite files and synthetic inputs |
| pnpm e2e | Playwright starts Vite and runs browser scenarios. Screenshot in test-results/portfolio.png |
| pnpm check | Biome TypeScript checks, TypeScript compiler, Vitest, production build and Playwright |
| pnpm exec biome check --write . | Apply formatting and safe fixes to configured TypeScript sources |

**Try a branch without touching your catalog.** Add a profile name: `pnpm desktop --profile=preview`, or set `PROJECT_HUB_PROFILE=preview` first. Hub then keeps everything in a separate `Project Hub (preview)` folder and says so in the window title, and it can run beside the installed app. Connect agents to it separately. Leave Claude Code approvals and Named launches off unless you are testing them. Do not install a branch build: it replaces the installed app. Delete the preview folder to start over. See [ADR 0045](docs/adr/0045-named-profiles.md).

If /usr/bin/chromium is absent install the browser with `pnpm exec playwright install chromium`. On a bare Linux runner use `pnpm exec playwright install --with-deps chromium` with appropriate system privileges. After building, run `pnpm exec electron . --smoke` or on headless Linux `pnpm exec electron . --ozone-platform=headless --smoke`. Exit 0 requires the local empty view via IPC with creation, editing and history through IPC and no renderer require. Smoke also checks the child runtime against a present and an absent temporary file. A nested sandbox may prevent Chromium startup. Use a sandbox-capable host, keep Chromium protections enabled.

## Find projects and choose covers

Hub opens on **Now**. **Needs you** lists everything waiting on you across projects, **Landed this week** what was finished, **Agents** and **Moving** what agents are doing, and **Projects** a table of your projects. The header has **Now**, with a count of what needs you, **Projects**, **Search**, how many agents are working, which opens Moving, **Settings** and **More**. **More** holds the full **Portfolio** with the grid, table, board and filters described below, as well as the control room, Ideas, Workflows and the Revisit queue. Pages open under a breadcrumb that starts at Now. **Back** or Escape returns to where you were, with focus on what you opened.

Press **Ctrl+K** or **Cmd+K** for the command palette. Type a project name, an item key such as `PS-12`, a doc or note title, or a command such as All work or Settings, then press Enter. Part of a key lists matching items as you type: `PS-` shows the project's items newest first and `PS-1` shows PS-1, then PS-10 onward. A number alone, such as `12` or `#12`, finds that item in every project, and a key under a project's old prefix still works. Each item shows its project and stage, open work before Done. The palette never deletes, moves, launches or grants anything. In **Portfolio**, press **/** to focus search; elsewhere **/** opens the palette. Combine words across title, brief, status, priority, next action, resume conditions, revisit date, categories and tags. For example, `pocket filter` finds Pocket Synth in the demo. Results use current project data and exclude old revisions and external files. Select category, tag, priority and status together. Switch views without losing the selection or use **Clear filters** to start over. **Show more** reveals another 24 results. The search always includes the entire portfolio.

In Portfolio, choose **Table view** to compare projects. Each row shows how much waits on you, the next action, open and blocked work, agents and linked sessions at work, location health and when the project last changed. Rows group by status. Select a column header to sort, and select it again to reverse or clear the sort. The view buttons above the filters narrow the grid or table to **Needs attention**, **Revisit due**, **Agents active**, **Missing locations** or **Touched this week**. A project that needs attention says why: work waiting on a person, a session that needs you, blocked work, a due revisit, a missing location, or no next action while Active. Locations are checked for the rows on screen, no more than once a minute each. Press Space on a project to peek at it without leaving the list, Escape to close the peek and Enter to open the project. **Save view** keeps the current view, search, status and filters under a name in this browser only. Saved views are not in the catalog, backups or exports. If a saved view names a status or priority you have since retired, Hub drops that filter and tells you.

Use **S**, **M** and **L** beside the project count to choose small, medium or large cards. Hub remembers the size in this browser. Arrow keys move between cards and Space peeks at one. Choose **Board view** to see a column for each status. Drag a card to another column, or use the status menu on the card, to change that project's status. If the project has a linked folder and a destination for that status, Hub offers to move the folder as the editor does. If someone else changed the project since you loaded it, Hub leaves it where it was and asks you to reload. To change several projects at once, press **X** on a focused card or Shift-click cards to select them, then choose a change and a value in the bar that appears and select **Apply**. Each project is saved separately. Hub tells you how many were saved and names any that changed elsewhere or could not be saved. Bulk changes never move folders.

In New project or Edit project choose **Choose cover**, review the center crop, then save. Replace or remove it in the same editor. Use PNG, JPEG or WebP up to 8 MiB, 24 megapixels and 10,000 pixels per side. Project Hub saves a private 960 × 480 JPEG copy. The original remains untouched. Missing covers show initials. Demo projects have built-in default illustrations. Removing an image does not purge previous revisions or backups. Browser demo covers use local storage and count against browser quotas.

Run `pnpm benchmark` to load 10,000 synthetic projects and measure search and filtering. See [ADR 0005](docs/adr/0005-portfolio.md) for measurement scope.

## Link folders and repositories

Open a project, select **Details** and choose **Add folder** or **Add repository** under **Linked locations**. Choose a directory and confirm the path. Repeat for up to 64 distinct locations per project. Search includes current paths. The browser demo uses simulated locations and a drive switch.

For Git choose a working tree with its own .git directory. Use **Add folder** for linked worktrees and submodules with .git files. UNC paths, symlinks and junctions are unsupported.

If a drive disconnects, keep working in the catalog. Reconnect it and refresh the locations. If you moved a directory or its identity changed, choose **Relink** and compare both paths. Confirm a different identity only if you recognize the replacement. **Detach** removes a link even while offline. Neither action changes external files. Back up the original files separately. Snapshots and exports can contain current and historical paths.

## Move a project folder

In the desktop app, open **Settings → Project locations → Add location**. Name the location, optionally check one or more statuses and choose an existing parent folder. Add up to 64 destinations on this device. Assign Active to two working drives to choose between them, or leave a destination unchecked for manual use. **Edit location** changes the name and status suggestions. Removing a destination leaves files and links in place.

- **After a status change**, save the new status in Edit project. If a matching destination is configured, select the linked folder and destination. **Keep here** retains the status and leaves files alone. Imports, status definition changes and starting the app never initiate moves.
- **On demand**, open the project, select **Details** and choose **Move** beside the desired linked location. Compare free space, select a destination and check the full path. The folder keeps its name. For a project spanning multiple folders, move each link separately.
- **Before confirming**, back up the project files separately, close editors and stop sync. Check both paths in **Review move** and approve the native prompt. Keep the drives connected. If the destination name already exists, choose another parent. Hub does not merge folders.

Use trusted, ordinary local folders. Hub rejects overlapping project links, nested saved roots, symbolic links, junctions, special files, detected nested mounts and cross-disk hard links. Scans stop beyond 256 levels or 500,000 entries. Resolve dependencies such as absolute paths in other tools yourself. Moving a linked folder updates its existing link and history. It does not rewrite project files, shortcut definitions or watch settings.

Hub refuses to move a whole drive or volume, such as `D:\` or `/Volumes/Archive`, a folder containing your home folder or Hub's profile, and anything in or around system folders: Windows, Program Files, and on macOS `/System`, `/Library`, `/Applications`, `/usr`, `/private` and similar. On macOS, as on Windows, paths that differ only by letter case or Unicode form count as the same folder.

On the same volume Hub renames the folder. Between volumes Hub checks space, copies files, verifies SHA-256 file contents and updates the link before removing unchanged originals. Permissions, timestamps and filesystem-specific metadata can differ. For projects requiring exact metadata, move them with a suitable external tool and choose **Relink**.

**Interrupted move** — Open Settings → Project locations. Check both paths against your separate backup. A partial copy may exist alongside the original or cleanup may have stopped after the new link was saved. Preserve both until you know which files are complete. Use Relink if the catalog points at the wrong folder. **I checked both paths** dismisses the notice and re-enables moves. It never deletes or retries anything. Restoring a catalog backup or downgrading cannot reverse a physical move.

## Discover projects

Choose **Discover** and select a trusted local folder. The browser uses sample folders only. Review matches from Git, code, electronics, CAD, readme and photo markers. If a limit is reached, scan a smaller folder. Results expire after thirty minutes. Close to discard unimported matches.

**Only checked projects will be imported.** A new scan starts with nothing checked. Check a folder to select its descendant projects. Check a project to select that project alone. Search filters the tree without clearing checks. **Select matches** adds matching projects. Clearing checks preserves applied assignments. The footer separates the import count from the number detected.

Right-click a row or use its **•••** button. To correct several branches together, check them and open **Bulk actions**.

- **Make immediate children projects** is the fastest starting point when a folder such as Electronics contains one folder per project. It turns Electronics into a container, treats each immediate child as a project and groups its descendants as contents.
- **Treat descendants as project contents** keeps the selected parent project and folds any nested projects back into it.
- **Make project** promotes a folder even if it has no detected markers. For example, expand Power Supply and promote Firmware while keeping Docs and Photos inside Power Supply.
- **Make folder** turns a mistaken project into a container and lets Hub look for projects beneath it.
- **Exclude branch** removes the folder and everything below it from the import. Use **Show excluded** and **Restore branch** to bring it back. **Undo** reverses the last folder correction.

For example, check Completed, set the Completed status and click **Apply to selection**. Clear the selection, check Electronics and apply a category. Blank fields keep the earlier values. Recheck Completed to import the whole group. For a single cover, click a project title and check **Include this project** before importing it individually. Applied fields carry over.

Choose **Review import** to review just the checked projects. Expand any row to edit its assignments. Exclude unwanted branches or go back to the tree before choosing **Import … projects**. Batch imports omit covers. A stale or conflicting folder cancels the batch. Ordinary corrections last for this scan and never write to your project folders.

Review up to 500 new matches per scan. After importing a batch, scan again to find more. **Show linked** reveals linked projects and their contents. You can still promote a nested folder to a project and turn the filter off again. Already linked folders do not count toward the 500, and Project Hub still checks their subfolders. If the scan reaches a time, depth or directory limit, choose a smaller subtree.

In **Settings → Watched folders**, add trusted roots, set each interval (1–1,440 minutes), pause automatic checks or remove a watch. Exclude exact folder names, one per line, at every depth. Save each watch separately. On the portfolio, **Review matches** opens a fresh review even while an automatic scan is running. **Rescan and review** checks a saved root even while paused. In a watched review, use a corrected row’s **••• → Save for watch** to save its individual rule. **Reset watch rule** clears one rule. **Reset watch rules** clears rules under the root, including overlapping watches. Rescan after resetting a previously skipped branch. Saved rules apply to watched scans only. Counts and availability reflect the last scan. Already linked projects are excluded. Watches run only while the portfolio is available. Scans stop at ten levels or earlier when limited. Choose smaller roots if needed.

Select a match, adjust the title and optionally suggest a category offline. Choose **Use** to apply a suggestion. Preview an existing PNG, JPEG or WebP to select a cover. Existing CAD and 3D renders require approval. Project Hub never launches a model viewer. Choose **Import selected project** and confirm the folder. Each import creates one linked project. Replace the cover later with **Edit project**.

In a project's **Details**, expand **Git and GitHub**. **Check local status** compares an attached Git working tree offline. It counts ignored files and raw line-ending differences. Some repositories, including packed histories, can show Unknown. See [comparison limits](docs/adr/0012-discovery.md).

Local status also shows the configured remote and tracked branch for ordinary Git configurations. **Compare GitHub branch** checks the current commit against that upstream on github.com once. **Compare with clipboard token** supports private repositories. Copy a fine-grained github_pat_ token limited to read-only Contents on the chosen repository. Confirm the exact destination. A tip mismatch can mean ahead, behind or diverged. Working tree changes are independent of tip equality. If the branch has no supported upstream, Hub cannot compare. No fetch, pull, push or repository management.

To save public GitHub statistics, enter owner/name, choose **Link GitHub** and confirm the exact request. **Refresh GitHub** makes another request only after confirmation. Failures preserve the previous dated cache. **Unlink GitHub** clears the current link and retains history. The browser simulates these operations offline.

### See pull requests and their checks

The desktop app can show an agent's pull request beside the work, with whether its checks passed. It only reads, and never changes anything on GitHub.

1. In the project's **Details**, expand **Git and GitHub** and link the repository.
2. Under **Pull requests**, choose **Show pull requests from GitHub** and allow it. Hub asks once for each project.

From then on Hub looks when you open a check or an issue, or press **Refresh**. **Turn off** stops it and deletes what was read.

A **private repository** needs a key that can only read. In the same place, choose **Use a private repository…**, enter it as owner/name or paste its address, and follow the steps on the screen. You copy an address into your browser, make the key on GitHub, copy it and choose **Save key from clipboard**. Then link the repository and turn it on. A key covers your own repositories, or those of an organization you are in, but not one you were only invited to. This needs Windows, or a Mac with its Keychain available.

The key lasts 90 days. When it is about to end, or GitHub refuses it, the check says so, and a button there takes you to the same steps. Removing a key from Hub does not delete it on GitHub, so delete it there too.

If Hub says it couldn't delete something yet, another program is using the file. It is off already. If you close Hub before it finishes, turn it off or remove the key again next time.

## Optional AI for housekeeping

Paid housekeeping starts off. On desktop, open **Settings → AI providers** to enable it. Choose OpenAI or Anthropic Claude as the default, enter model IDs and verify input and output prices per million tokens with the provider. Set daily attempts and estimated US cents. Zero prevents generation. Permit categories, organization tags and cover previews independently. Choose **Save provider settings** and confirm the limits. Disabling AI stops provider requests and keeps stored keys available for later removal.

On Windows or macOS, turn off clipboard sync and history, copy a provider API key and choose **Save key from clipboard**. Approve the native prompt. Hub clears recognized keys and saves an encrypted copy for this user account, protected by Windows or the macOS login Keychain. After an update, macOS may ask once whether Project Hub can use its Keychain item; choose **Always Allow**, or save the key again if you deny it. Use **Replace** to rotate a key or **Remove key** to forget it locally. Revoke keys separately at the provider. Without a saved key, copy one before each request. **Test connection** checks model access without generating content or sending project data. GitHub tokens remain one-use only.

Select up to 25 discovery matches and expand **Optional AI**. Request categories or a shared tag for related projects. Confirm only after checking the folder names, marker types, model and estimated cost. Inspect assignments before importing. **Design a cover** sends only the project title and draws the returned palette and pattern locally. Review before replacing the cover. No request plans or implements a project.

Settings shows today's UTC attempts, reported tokens and estimated spend. An interrupted or unmetered attempt retains the full estimate. Verify example rates before use. Actual bills depend on provider accounting and prices. Set spending limits with the provider too. These API services are billed separately from chat or coding subscriptions. No credentials, watch settings or paid usage counters are transferred in catalog backups or exports. See [security](SECURITY.md).

## Named launches

Link a folder or repository first. Under **Named launches** choose **Add launch**, name the check, choose a linked root and list required files one per line. Use `.` for the linked directory or a relative subdirectory such as `docs/guides`. Use simple file names without slashes. To share definitions, choose **Import manifest** and paste JSON or select a JSON file up to 32 KiB.

```json
{"schemaVersion":1,"launches":[{"name":"Check docs","adapter":"builtin.check-files","cwd":".","argv":["README.md","LICENSE"]}]}
```

Only this file metadata check is supported. The browser demo saves and displays definitions without running them. An import saves a snapshot. To replace a definition remove it and import again. Names must be unique across both sources. Each project supports 64 active checks.

On desktop choose **Review and run**. Verify the resolved directory, file names and origin. **Cancel** is the default. **Run once** expires after 60 seconds. Exit 0 means all named regular files were present. Exit 1 indicates a missing or unavailable file or runtime error. Other errors and timeouts need investigation. Results appear in change history. Relinking changes where future checks run. A detached link disables its checks.

## Connecting an agent

Open **Settings**, choose **Agent access**, name a trusted client and select **Full access while Hub is open**. Choose **Review access** and read the native confirmation before copying the grant. Give the grant to the client through its private environment as described in [Client setup](CLIENTS.md). Create a separate grant for each agent. Use **Read issues and discussions** or **Update issues, post in discussions** to restrict an agent to one project for an hour.

For the Claude or Codex desktop apps, choose **Full access, remembered · for desktop apps** instead. After you confirm, open **Set up** under the app, choose the app, **Copy setup** and paste it into the app's config as shown, then restart the app. No Node install or token is needed, and the app reconnects whenever Hub is open until you choose **Revoke**, which forgets it. Hub keeps the app's grant in a file in its data folder that only your account can read. See [Client setup](CLIENTS.md#desktop-apps-remembered-access).

Full access covers every current and future project, notes, locations, planning and settings. The agent can change catalog data directly. Hub still asks you before moving a folder, launching a shortcut or sending a paid request. Only you can grant access. A model host can send returned content to its own provider. Choose the limited mode for work that needs only the issue tracker.

**Agent access** shows running requests and the latest 100 outcomes. The list covers requests made through Hub only. Choose **Back** to return to where you were. The portfolio refreshes after changes when you return from project views and editors. Reopen a project to see the latest state. **Revoke** ends one grant. **Revoke all** or exiting Hub ends all grants. Completed changes remain. Issue claims have their own 30-minute leases. Make a new grant after restarting.

After you update Hub, restart the agent apps and sessions that were already connected. A connection keeps the tools it started with. Until it restarts, Hub marks each reply to it as outdated so the agent can tell.

When an agent asks for something that needs your confirmation, such as moving a folder or running a file check, Hub no longer interrupts you with the prompt. The request waits in **Needs you** on **Now** for up to ten minutes and the agent waits with it. Choose it to open **Requests**, read what the agent asks for, then choose **Approve…** to see the usual native confirmation, or **Deny…** to refuse with an optional comment the agent receives. Cancelling the native confirmation leaves the request waiting. If nobody decides within ten minutes, the agent is told the request expired. Revoking the agent's grant or exiting Hub ends its waiting requests. Waiting requests are kept in memory only and never saved. Needs you also lists agents' questions, work to check, reports and ideas to triage, requirements that agents propose, work handed to a person, dropped notes and projects due for a revisit.

**Decide** is a question from an agent. Pick an option, or write your own answer when there are none, and choose **Answer**. **Dismiss…** turns the question down, with a note if you like. When the agent can't go on without you, the work reads **Waiting on you · decision** until you answer. Your answer is saved as a decision in the project's Docs, and the agent sees it.

**Verify** is work an agent has finished for you: what changed, how to test it, what you should see and where to get it. **Pass** closes it. **Pass with follow-ups…** also adds new items, one per line. **Fail…** asks what went wrong, sends the work back and files a bug under it. The next check lists the bugs from the last one, and says which of them stay open when you pass it. If reports were merged into the work, the check says that too, such as "This also covers PS-41, “Crash when the cable is pulled”, which you reported." Each stands there with its text and any pictures you added, so you can try that as well. That goes for reports merged into a bug that **Pass** closes, too. Work for a requirement can come to you as one check of the whole, described under [Requirements](#requirements).

An agent can show you a change instead of describing it. Its pictures stand in the question or the check, each **Before** beside its **After**. Choose one to see it large, then press the left and right arrow keys to flip between the two in the same place. **Full width** makes it larger. Hub deletes pictures seven days after you answer. To have one for longer, open it and choose **Keep**. It is then saved with the project and in every backup, and can't be removed later. After you answer you can still find them in the item's panel, under **Pictures**.

You have five seconds to choose **Undo**, on any page, and nothing is saved before that. If you close Hub in that time, it saves your answer first. If an answer can't be saved, Hub says why and keeps it. Choose **Try again** to send the same answer, or change it and answer again. If you had an item, project or document open for editing when an answer was saved, Hub asks you to reload it before it saves your edit, so copy what you typed first.

An agent can ask another agent, such as a coordinator, to review work first. That doesn't wait on you, so it isn't counted. It reads **In review by** that agent, and the **Agent reviews** tab in **Requests** shows how long each has waited. If nobody gets to one, open it and accept or return it yourself.

An agent that coordinates others can follow a project's work through Hub: what was delivered, handed over, blocked, decided or closed. It can mark each of those as dealt with, which changes nothing about the work and closes nothing for you. You don't have to tell Hub which agent it is: give it full access, and it finds that work by itself. Hub can't start an agent by itself, so ask it to look, or run something of your own that does.

A coordinator with full access may close small fixes another agent did without asking you. They come first under **Landed this week**, as **Closed by Coordinator, not checked by you**. To see something yourself before it closes, tick **I'll check this myself** when you file it or in its panel. No agent can close it then. Nor can one close the last piece of work for a user requirement. How much agents may finish without you is yours to set, as described under [How much you check](#how-much-you-check).

On Now, press **j** and **k** to move and **Enter** to open. In **Requests**, which the palette also opens, **a** goes to the answer or approves, **d** opens the form to dismiss, fail or deny, **e** snoozes a revisit seven days and **Enter** opens. Under **Triage**, **a** goes to **Accept**, **d** to **Drop**, and **x** ticks a report. One key never answers a question, a check or a report.

Choose **More → Control room**, or **Open control room** under **Agents** on Now, to hand out work. **Ready to dispatch** lists to-do items in Now or Next with no blockers and nobody on them, most important project first and in Next up order. Pick an agent and choose **Dispatch**: the item is assigned to that agent, which reads it with the `queue` command and claims it as usual. Only agents that can change that project are offered. Hub never starts an agent for you. Each agent has a lane with what it is running, how many items wait in its queue, questions, checks and requests waiting on you, items you sent back and linked sessions, plus its recent activity for the last hour, eight hours or week. **Take over** claims an item for you once the agent's lease has ended, or one you returned for corrections, which the lane shows as **Returned for corrections**. It works on an agent's issue or task whose own lease has ended even while the agent still works on the rest, and the agent's own tasks never hold the files against you. If an item is on hold, or another item holds its files, the message names it. A held item reads **On hold** there, with no **Take over** until you lift the hold. When an agent is busy with one of its own tasks and **Show agent work** is off, its lane shows the work above that task, and **Take over** claims that work, not the task. The agent can then add no more tasks under it, but the tasks it has claimed stay its own to finish. With **Show agent work** on, the lane shows the task, and **Take over** claims the task. **Pause all agents** stops every agent from changing anything until you choose **Resume agents**; they can still read, and the header shows **Agents paused**. Pausing is also under **Agents** on Now and in the command palette. It ends when Hub exits.

### How much you check

The button **Your checks** at the top of a project says how much you check there. Choose it to set the project to one of three levels, or an area of it under **Areas**. **Settings → How much you check** does the same for every project without a setting of its own.

- **Hands-on.** Before an agent starts on a piece of work, it sends you its plan and waits for your go-ahead. Finished work comes to you, and only you can finish it. You decide on everything agents report or want to add.
- **Checkpoints.** Finished work comes to you to check. A coordinator may close small things itself, and Hub shows you which. It also sorts the bugs you report. Agents can say what they'd do with other reports, and you decide. This is how every project starts.
- **Delegated.** A coordinator checks finished work first, then closes it or sends it back. You see it afterwards, and Hub picks about one in five of the pieces it closes for you to look at. Leave one of those, and it stays closed. The coordinator also decides on what is reported. Ideas worth building, proposed requirements and your own ideas still come to you.

In Delegated you don't choose the agent that checks. Any agent with full access can, except the one that did the work, and Hub tells it what to do. Until one comes, the work reads **Waiting for a coordinator**. Nothing asks for you, and no count includes it. To settle it yourself, open it under **Agent reviews** in **Requests** and choose **Accept as Done**, or **Return for corrections…** with what has to change. Bugs that are open under it stay open. If it's the last piece of a user requirement, the requirement still needs your check, and **Check it** in the bar leads there.

If no agent with full access is connected, finished work comes to you, as in Checkpoints. An app with remembered access counts as connected while Hub is open, even when it isn't running, so work may wait up to a day before Hub mentions it.

A line at the top of **Needs you** and on the project's page leads to work that still waits for a coordinator in three cases: it has waited for more than a day, no agent that could check it is connected any more, or it has become yours to check. When such work is on hold, the line says so instead, since no agent can check it then, and **Agent reviews** gives the reason.

A coordinator that can't judge something leaves it to you, and the check says so, with its note. When it closes what a helper of its own did, Hub shows that as its word: **Closed by Coordinator, not checked by you. It says “code-review” did the work**.

Whatever you choose, no agent can finish or decide these for you: agents' questions, work they report a problem with, the last piece of a user requirement, changes to your requirements, actions that need your approval, and anything you marked **I'll check this myself**. If a piece already waited for a coordinator when it became yours, the line on Now shows it.

## Work and knowledge

A project opens as one page. Its brief and next action come first, then what needs you in this project, then **Areas**, **In work**, **Up next**, **Triage** and **Ideas**. Links at the bottom open **Docs**, **All work**, **Discussions**, **History** and **Details and locations**, and **More** opens **Plan**, **Tools & runs** and, once the project has requirements of yours, [**Release notes**](#requirements). Briefs, next actions, item descriptions, notes and documents can use Markdown: headings, lists, task lists, tables, code and emphasis. Links show their address and never open, images show as `[image]`, and HTML shows as written. Each top-level epic is an area. **Areas** shows how much of each is done and its open work as chips, waiting work first, with the stage in words, or what **In work** says when someone holds it. Items without an epic appear under **Other**. Once you've written or accepted a [requirement](#requirements), your requirements take the place of **Areas**. **In work** lists what is in progress and who has it, and for an agent when it was last heard from and how many of its tasks are done. **Up next** lists five to-do items from the Now and Next lanes, by priority, due date and age. **Ideas** lists what is parked and the to-do items in the Later lane. Choose one to open it. A parked one has **Accept** there. Amber marks only something waiting on you, and blocked work is red-brown with the word Blocked.

A work session is a stretch of time you set aside for a project, for one agent or several. Choose **Start a work session** on the project page, write what it is for, and say how long it lasts or when it ends. While it is open the page shows the time left, who works on what and for how long, whose report is late, what hasn't started and why, and what waits for you. Choose a piece of work to open it.

- **Pause** tells agents to stop for now. The end stays where it is.
- **Extend** adds time. It shows the new end and the time left before you confirm.
- **Finish** ends it now, and names who still has work. Hub can't stop an agent: each one learns of it when it next asks Hub.

**Worked by all together** adds up every worker's time, so it can be more than the time that has passed. If Hub stops answering the window, the page says since when.

Before you leave work running for hours, read [If something stops during a work session](#if-something-stops-during-a-work-session).

Once a project has had a work session, the page shows **Last work session** with what came of it. **Show closing handoff** lists each piece of work by outcome, such as accepted, delivered and waiting for your check, released, not started, or not confirmed as stopped when an agent went silent. It gives what was delivered and tested, what was left out, what waits for you, and where to go on. What is reported or checked later is added, and the handoff says so. Hub doesn't record whether delivered work was merged, released or installed.

Agents split the work they pick up into small tasks of their own. You don't need to manage those, so Hub hides them and shows a count on the work instead, such as "2 of 5 agent tasks done, 1 blocked". To see the tasks themselves, check **Show agent work** on the project page, in **All work**, in All work across projects or in the control room, or choose it from the command palette. It is one switch for the whole app: it stays as you set it while you move around, and it is off again each time Hub starts. Agent tasks are marked **Agent task** with the agent's name, and a task in Review says **In review**, or **In review by** the agent reviewing it: it waits on an agent, not you. Anything you add under an agent's task is yours, and shows whichever way the switch is set. **Needs you**, **Up next**, **Ready to dispatch**, the header and the **Projects** table never include them, whichever way the switch is set. A task's key, such as `PS-14`, always opens it from the palette.

Choose an area or a chip to see it in the panel beside the areas. The panel always lists the work's own subtasks, and its agent tasks too with **Show agent work** on. **Close** or Escape clears it, and **Open in All work** takes you to the chosen item to edit it. Type in **Add to** and choose **Idea** or **Planned**. The item joins the chosen area, or the project with no epic when no area is chosen. An idea is kept under **Ideas**, and no agent works on it until you accept it. If the project changed elsewhere, your text stays until you choose **Reload work** and add again. **More → Plan** shows every area against Ideas, Planned, In work and Done.

**When something is wrong, or you have an idea,** choose **Report bug** or **Add idea** at the top of the project's page. Both are in the command palette too, which asks for the project when none is open. The first line of what you type becomes the title. The other fields are optional.

- **A bug goes to Triage,** where it gets its place. The form says who does that: an agent with full access while one is connected, or you. In **Hands-on** it's always you.
- **This is a priority** skips that. The bug is accepted at once and stands first in **Up next**.
- **An idea** is kept under **Ideas**. No agent works on it until you open it and choose **Accept**.

A bug can have up to four pictures. Paste them, drop them on the form or use **Choose a picture**. Hub takes PNG, JPEG and WebP, and saves each picture anew. So the place and the camera in a photo don't come along, but whatever the picture shows does. A photo that is too large to keep is made smaller, and the form says so. Agents working on the project can open them, and they aren't in backups unless you keep them. If Hub can't save pictures, the form says why, and you can report the bug without them.

You can close the form at any time. What you typed and added is still there when you open it again, until you save it, choose **Cancel**, reload the window or close Hub. If a picture takes too long to read, remove it or close the form. If Hub couldn't confirm a save, press the button again: the same bug is never saved twice. Afterwards a line at the bottom says where it went, with **Undo**, which drops it. Once somebody has gone on with it, such as an agent that accepted it, it stays, and the line says why.

Agents with a work grant can report bugs and suggest ideas. These wait in triage, and none of them is planned work until somebody accepts it. The ones that wait for you are in **Needs you** and under **Triage** in **Requests**, and the project page shows the first three. A project with more than three has one line on Now, such as "23 reports and ideas to look at". Read one, then choose:

- **Accept** to plan it. It joins the work for Up next, which shows the first five.
- **Merge…** when other work is about the same thing. Find that work by its key or title, or choose one under **This looks like**. What the report said stays with it, for whoever works on it or checks it.
- **Park** to keep it under **Ideas** for later.
- **Drop** to put it away. It stays in All work with its history.

You can say why, and the agent that reported it reads that. Hub says where the report went, with **Undo** beside it. Later on, **Put back in triage** in the item's panel does the same. If an agent has said what it would do with a report, **Do that** does it in one press.

**An answer counts only for what you have read.** If the report has changed since you opened it, Hub saves nothing and says so beside the buttons. Choose **Read it again** to see it as it is now, then answer. **Undo** and **Put back in triage** take back the answer you see and no other. If somebody has answered the report again since, Hub leaves that as it is and says so. What you typed and ticked is still there when you come back from another page, until you close Hub, and so is your place in the list.

**Hub tells you what else an answer does.** If a bug you reported was merged into an agent's report, the report says "Also covers PS-41, which you reported", because parking or dropping it puts your bug away as well. If other work waits for a report or is under it, Hub says so before you answer, and what would let that work go on. It also says so before you put an accepted one back, and in the panel of the work that waits. No agent works on anything under a report that's in triage, or under something that was put away, even when it's in Up next. The item's panel then says why.

**Answer several at once.** Under **Triage** in **Requests**, tick the ones you mean, or choose **Select all**. Then choose **Do what's advised**, **Park** or **Drop**. The number on each button says how many it answers. Hub answers them one after another. At the end it says which it couldn't answer and why, and **Undo all** takes the others back. If one changes after you ticked it, or an agent says something else about it, its box is empty again and the row says "It has changed. Read it again." Hub leaves that one alone until you tick it again. You can't accept several at once, because agents start on what is accepted and somebody should have read it. **Do what's advised** leaves out what an agent would accept, and those stay ticked for you to read.

**Make it a requirement…** opens the form for a requirement with the title and text of the report in it. The report leaves triage when you save. If you cancel, it stays where it was. If the report changes while the form is open, Hub shows you the new text before you can save, and keeps what you typed.

If you added pictures to a bug, they stand with it, and with the work it's merged into. Choose one to see it large. Hub deletes them seven days after the bug is fixed or dropped. To have one for longer, open it and choose **Keep**.

You don't have to answer everything yourself. In [**Delegated**](#how-much-you-check), a coordinator with full access decides on what agents report while it's connected. It leaves an idea worth building to you. There and in **Checkpoints** it may also plan a bug you reported, or merge it into other work, but only you can park or drop that. Your own ideas are always yours to decide. What waits for the coordinator comes last under **Triage** and isn't counted. You can still answer it at any time. If it has waited for more than a day, a line on Now says so. When an agent asks you something about a report, that one is yours to decide until you've answered, and it says so.

**Decided by agents this week** is a folded line under the list, in **Requests** and on the project page. It shows what agents decided in the last seven days and why. Nothing in it waits for you, but look at it now and then: it's where you'd notice that a real problem was dropped. **Put back in triage** takes a decision back, and from then on only you decide on that report. **Restore** brings back work that was accepted and that an agent put away later.

Drag an **Up next** row, or use its up and down arrows, to set the order. Reordering never changes priority, and new items join after the ones you placed. See [ADR 0027](docs/adr/0027-focus-view.md) and [ADR 0044](docs/adr/0044-owner-workflow.md).

Open **All work** on the project page to edit items. What isn't planned says so in every view, such as **Parked**, **Merged** or **Dropped**. Choose **New item** to add an epic, milestone, issue or subtask. Subtasks require a parent. Use **Depends on** to identify prerequisites. Each must be Done before the item can start. The one exception is a retest: an issue an agent records with a retest entry, naming the prerequisite and the commit or digest under test, can start once that prerequisite is in Review on that same commit or digest, so a consumer can check a fix before you mark it Done. A review records what it delivers as its candidate, shown as **Delivered** on the item. Moving an item into Review by hand records none, so its retests wait until it is reviewed with a candidate or marked Done. If a retest names something else, its panel says so and asks for a fresh check, also when the retest is already Done. Nothing it recorded is removed. To check again, choose **Edit item**, enter what was delivered under **Retest candidate**, and move a finished retest back to To do. When you put your own work into review, you can enter the candidate above the **Review** button. A prerequisite can go back to Doing for rework while its dependent is under way. Work that started before a prerequisite was Done shows **Blocked by** and keeps going, but nobody can claim it again until the prerequisite is Done.

To stop an item from being started, select it in **All work**, enter a reason beside **Hold** and choose **Hold**. Agents see the reason, and a claim is refused until you choose **Lift hold**. A hold does not interrupt an agent already working on the item: it can still report, ask for review and release. A hold refuses new claims beneath it, except by the session holding the live claim on the held item. A live claim already in hand keeps working: its holder can progress, review, release, and add or close tasks beneath the item it holds, as long as that claim sits at or below the held item. A held item cannot be marked Done, and a held item in Review does not let its retest start. While the hold stands, the item reads **On hold** in **Areas**, the area's panel, **Up next**, **In work**, **Moving**, **All work** and the control room, never as waiting on you, and **Lift hold** is beside it in the panel. A question from an agent can hold work too. That reads **Waiting on you · decision** instead, with **Answer** beside **Lift hold**. Lifting it lets the work go on and leaves the question open. A check on work you hold leaves Needs you and comes back when you lift the hold. A check on a held subtask or epic stays there, marked **On hold**, because the project page doesn't show those. The **Projects** table on **Now** passes over held work when it shows what is next, unless nothing else is left. A cycle or a dependency outside the project is rejected.

To keep two items from changing the same files, say what each one writes. Choose **Edit item** and list paths or names under **Writes**, one per line, such as `src/core` or `branch:ps-12`. A folder covers everything in it. Tick **Writes nothing** for read-only work such as a retest. Agents can also list them when they record or claim an issue. From the moment an item is in Doing until you mark it Done, it holds what it writes, also after the agent releases its claim or the claim runs out, because the change may not be merged yet. Another item that writes the same files shows **Reserved by** and cannot be claimed or started. An agent's task and the work above it share what they write unless another session holds a live claim on one of them, so an agent's own task never refuses its issue, and a new session can pick both up once the old one's claims have run out. A task an agent closes lets go of what it held. When the earlier work is merged or abandoned, mark it Done, move it back to To do, or choose **Release reservation**. While an item is claimed, what it writes can be added to but not narrowed, cleared or released, so nothing else starts on a file its holder may still be changing. Release the claim first. Tick **Require Writes** above the board to refuse any start that does not say what it writes. Hub compares the text only. It does not read your files, and it cannot stop a program from changing one.

An item's panel lists the questions and checks on it. An open check has **Pass** and **Fail…** right there. Other work in Review has **Return for corrections**, which needs a note saying what to correct, and **Accept as Done**. Work sent back shows **Returned for corrections** until an agent claims it again.

- **Board** groups items by stage. Select a card and use **Move to stage** to advance or return it. **Roadmap** groups by Now, Next and Later. Dates are optional. **Table** and **Hierarchy** keep the same selection.
- Every item has a key such as **PS-12**: the project's prefix and the item's number in creation order. Numbers never change or repeat. Set the prefix under **Key prefix** when creating or editing the project, or leave it blank for one from the title's initials. Earlier prefixes keep working after a change and stay reserved. Search the portfolio or All work with a full key. **Copy branch name** copies a name such as `ps-12-filter-sweep`. See [ADR 0029](docs/adr/0029-issue-keys.md).
- **Edit item** sets the assignee, worker and reviewer independently. Each can be a human or agent. These labels are for planning. No agent is invoked.
- **Claim** starts a 30-minute exclusive lease for the current client and moves the item to Doing. Enter an activity note and choose **Progress** or **Review** to renew it. **Hand off** records context, names the next worker and frees the claim. The recipient must claim again. **Release**, To do and Done also free it. On conflict copy unsaved notes before choosing **Reload work**.
- Comments and attachments remain in the activity history. Attach a UTF-8 text file up to 32 KiB. The catalog stores its name and text. Keep the original separately. The browser demo is limited by origin storage quotas.

Choose **Discussions** to ask a question, put a decision to be made or post an update, without making an item for it. Choose **New discussion**, pick its type, say who it is for if you like, and write it. The form says who can read it before you post. Agents with access to the project read the same discussions. With write access they can also start and answer them, and what they write appears on this page by itself, under the agent's name and session. Nothing an agent writes there approves or changes any work.

- **Reply** under a message answers that message, and the reply shows which one. Check **This answers it** when a reply answers the question.
- **Mark as seen** says you read a message, and nothing more.
- What you type stays in its form while you look elsewhere in Hub, until you send it, cancel it or close Hub.
- **For you** beside a discussion sets what counts as news for you: replies to you, every new message, or only what names you.
- **Share** lets another project read and answer this one discussion, or only one agent there. Choose what they can read: everything so far, from one message on, or only what is written from now on. The form says what that gives and what stays private.
- **Resolve with an answer**, or **Record the decision**, settles it. Give the outcome and why. If someone writes after you opened it, Hub says so in the form, shows you the new message before it saves, and keeps your text.
- **Reopen** takes a reason, and **Replace it** records a new outcome. The earlier one stays under **Earlier outcomes**.
- **Link an item** points to work you already have and changes nothing about it. **Create a follow-up** makes one new item. The item's panel lists its discussions, so you can get back.
- **Copy link** copies a link to one message. Paste it in the search field to find the message, or in another message in the project, where it opens it.

Questions and decisions put to you, messages with `@Owner` in them and answers to your own questions wait in **Needs you** on **Now**, under **Discussion**. Choose one to open it at that message. A question put to you stays there until you answer or settle it, also after you marked it as seen. In the list, **Waits on you**, **News for you** and the number of new messages show where to look, and **For you** under **Show** leaves only those.

Under a message Hub says how far it got: it waits in Hub for an agent, it was given to the agent, or the agent acknowledged it. Given means that Hub handed it over when the agent asked. It doesn't mean that the agent is running, and Hub never starts one for a message. **Has no open access** means that no connected agent has that name now. To put a message before an agent, write `@` and its name.

A shared discussion is on the **Discussions** page of each project it is shared with. There you see what that project's agents can read, with a link to the whole of it. Everyone sees the same messages and the same outcome, but only the items of their own project. Under **Shared with** you see who can read it, and **Stop sharing** ends that at once. What they have already read can't be taken back. A discussion you don't share stays in its project, and no other project can find it. While one is shared, the line under **Reply** names everyone who can read what you write.

Recording an outcome doesn't approve anything. Questions and checks that agents raise on work stay in Needs you.

Choose **Docs** to read a project's own documentation beside Hub's notes. When the project has linked folders, the desktop app lists **From linked folders** first: Markdown files at the top of each folder, READMEs up to two folders down, and files in folders such as `docs` and `adr`, grouped by folder. Hub reads a project's docs only when you open **Docs** or choose **Refresh**, and never writes, renames or deletes anything there. Choose a document to read it beside the list. Links show their address and never open, and images show as `[image]`. A document, or part of one, that is too large or too slow to format is shown as plain text, with a note saying so. **Back** or Escape returns to the list, on the document you opened. Hub says when a folder is missing or its drive is offline, when reading took too long and it shows only part, and when a folder is in OneDrive, iCloud Drive, Dropbox or Google Drive, where reading can download files. Links, special files and odd names are left out and listed under **Left out**. A document over 256 KiB is listed but not shown; open it in your editor. In the command palette, type three or more letters to find docs by title, file name or heading, in projects whose **Docs** you opened since Hub started and in the project you have open. The palette never reads every project's folders. The browser demo has no folders to read.

Under **Notes in Hub**, or in **Docs** for a project with no linked folders, write decisions, requirements, research or designs. Each document cites an earlier project revision. Open **Source** to inspect it. Search matches words across the current title, type and content in this project. Editing preserves earlier versions and their sources. The palette finds these notes by title or type. If a note is marked Requirement, you can choose **Make a requirement from this note**. The note stays as it is.

Open **Revisit queue** from **More** to see all projects, regardless of filters. Overdue and due-today projects come first, followed by undated projects inactive for 30 local calendar days, upcoming dates and recent activity. **Snooze 7 days** moves the revisit date seven days beyond today or the existing future date, whichever is later. Set an exact date in **Edit project**.

### Requirements

A requirement says what a project must do and how you can tell that it does it. The work is separate: one requirement can need several pieces of work, and Hub shows how far it has come as they get done. You don't have to use requirements. Until a project has one, its page keeps showing **Areas**.

**Write one.** Open the project and choose **Add requirement**. Only the title is needed. You can also say what it has to do and, one to a box, how you can tell it's met. Those boxes are what you go through when you check it, so put in things you can see or try. Then choose the kind:

- **User** is for what the product does for the person using it. You check the last piece of work yourself.
- **Technical** is for how it's built, such as tidying up the code. An agent can finish it without your check.

After you save, use **Link work** to find work that's already there, or type something new to add it. When you add a new item, you can tick the requirements it's for. **Edit** changes a requirement later. **Defer** puts it off and **Drop** gives it up. You can bring it back after either. If you rewrite one that you've already checked, it needs your check again, unless you tick that only the wording changed.

**Answer a proposal.** An agent can propose a requirement, or a change to one of yours. It waits in **Needs you** and under **Triage** on the project page, with the agent's reason, and nothing changes until you answer. For a change you see each part as it is now and as it would become. It's always shown in full, so a long one can take some scrolling.

- **Accept**, or **Accept change**, takes it as it is.
- **Edit** opens it so that you can change it first. **Accept** at the bottom then takes your version.
- **Drop** turns down a new one, and **Keep as it is** turns down a change.

**Check one.** When all the work for a requirement is ready, it comes to you as one check instead of one for each piece. You see how you wanted to tell that it's met, with what the agents say about each point. That's only their word, so try it yourself. Above **Pass** it says what they found isn't met and what nobody tested. If it does what it should, choose **Pass**: that finishes the work and marks the requirement verified. If something isn't right, tick **Not met** beside it, or choose **Fail…**, and say what's wrong. Hub files a bug and sends back the work you pick, and the requirement comes back to you once that's fixed. As with any check, you have five seconds to undo your answer.

If something changes while you read, a line beside your answer says what, and the page stays as it was. Choose **Show what changed** to see it. What you wrote is always kept. A tick is cleared if what it was about has changed.

**You always get the last word on a user requirement.** Once you've written or accepted one, no agent can close the last piece of work for it, however small. That's also true after you've checked it: when a bug turns up later, the last fix comes to you before it's closed. You check only that fix, and the requirement stays verified meanwhile.

Work can also be finished before you accept a user requirement, or while it's put off. Once you accept it or bring it back, it says **Not checked** and waits quietly on the project page. Open it and choose **I've checked it** when you're ready.

**Write release notes.** Open **More** at the bottom of the project page and choose **Release notes**. Pick the day of your last release, and Hub lists the user requirements you've checked since then that are still verified, by area. Tick **Also technical requirements** to add those. Under the text it says what was left out and why. Change the text as you like, then choose **Copy** and paste it where you publish.

Hub doesn't know when you released, so it starts 30 days back. If you mark releases with a Git tag, this shows the day of one: `git log -1 --format=%cs v0.19.0`. The day you pick counts too, so choose the day after if you checked things that day that were already in the last release. Do the same if you checked a lot of older requirements in one go, such as after importing them, or they'll all be listed as new.

Hub keeps what you typed while it's open, even if you go to another page. Choosing another day doesn't change it either, until you choose **Replace my text with a new draft**. If a requirement in your text stops counting as verified, a line below says so, and your text stays as it is. Hub doesn't save or publish the notes, so copy them before you close it.

## Ideas and workflows

Open **Ideas** and choose **New idea**. Start freeform, customize a category prompt or reuse the prompt from an earlier idea. Return to the thread to add messages. The offline guide uses fixed prompts and never visits links or calls a provider. Record your own findings and cite a source for research. Add two alternatives to compare them side by side.

Use **Preview promotion** to review the brief, requirements, prototype plan, notes, milestone, ordered issues and workflow. Each extracted section starts with at most 4,000 characters. Edit the text or choose an existing workflow version to copy. Cancel discards the preview. **Promote once** creates the linked records together and preserves the complete conversation as read-only. From a project's **Details**, **Source idea** and **Project workflow** reopen the original records.

Open **Workflows** to publish a skill or workflow. Describe each step, its expected evidence and any human approval. Pin a specific skill version when composing workflows. **New version** preserves older instructions. Use the version selector to review them or **Use as template** to start a separate series. Instructions are for manual use only. No credentials are required.

## Draft a brief or next action

Open a project, select **Details** and expand **Draft a brief or next action**. Choose a resume brief or next action. The local template is free. The Anthropic simulation exercises accounting with fictional prices. Both run offline without credentials. Each task remembers its selection while the panel is mounted.

Check up to four excerpts from current project fields or knowledge documents. Leave private documents unchecked. Review the exact excerpts, citations, estimated tokens and maximum simulated cost before choosing **Generate draft**. Rejecting a draft leaves the project unchanged. Saving replaces only the chosen field, with a new revision. Find the cited version in project history or Knowledge.

Desktop limits simulated usage to 100 cents per catalog per UTC day. The demo uses a page-session allowance. The local template remains available at the limit. Drafts never spend money. Separate optional housekeeping requests can incur charges.

## Supervised operations

Open a project and choose **Tools & runs**. Propose a missing word or character counter or paste a compatible manifest. Review its implementation and restrictions, add it to quarantine, run isolated validation and approve that version. External installations and AI tools stay inactive. No arbitrary code runs.

Choose **Use in run**. Supply up to 500 characters, plan the review and inspect each input before approval. The local extract, planner, catalog lookup, human decision, tool and validation steps each leave evidence. Closing the view preserves progress. Reconcile an unresolved attempt before deciding whether to retry. Cancel to stop the run. Desktop approvals are single-use. The demo simulates consent. Never include secrets in tool records or run inputs.

## Automation and evaluation

In **Tools & runs → Runs**, choose **Parallel review** to load an editable graph. Each step consumes source text or the output of a named prerequisite. Choose **Run to next gate** to process ready work. Inspect the results, then approve human steps individually. Cancel and resume retain completed work. A failed step can be retried without rerunning successful steps.

In **Evaluation**, compare an active tool with another registered version of the same ID and capability. For a local regression drill, copy the words manifest, change its version to 2.0.0 and adapter to builtin.spaces, then quarantine and compare. Inspect the failing cases before proposing another version. See [ADR 0014](docs/adr/0014-automation.md).

## Local review team

Open **Tools & runs → Team** on a project. Describe one goal and the evidence you expect. Authorize the planner and reviewer for up to 30 minutes. A first pass costs two local actions, with no monetary cost. Allow additional actions if you want to revise the draft.

Run the planner, inspect the draft and approve handoff. Run the reviewer. Its English-language rules check that the title is descriptive and the expected evidence is observable. You remain responsible for correctness. Override a draft to change it and require another review. Revoke either role to stop the assignment. Confirm publication to create a single issue in **Work**. Review earlier decisions under **Team audit**. See [ADR 0015](docs/adr/0015-team.md).

## Catalog and recovery

Choose **New project**, enter a title and create it. Open a card, select **Edit project**, then save. Categories and tags are comma separated. Change history shows prior versions. A stale revision is rejected. Copy unsaved changes before reloading. Desktop data lives in catalog.sqlite in the Electron user data directory, normally `%APPDATA%\Project Hub` on packaged Windows and `~/Library/Application Support/Project Hub` on macOS. Browser storage is separate.

**Settings → Backup → Back up** takes a manual snapshot. Desktop startup and hourly checks create one daily copy per UTC day, including on an empty first start. Back up after important edits. Keep an off-device copy of the complete snapshot directory. Snapshots are plaintext and retained until you remove them. Monitor free space. Opening a v1 through v13 catalog first takes a migration snapshot. Schema v14 stores completion flags and retired names. A v13 Completed mapping becomes a checked completion flag. Exported definitions.json maps IDs to display names. Keep the artifacts folder with the database.

### Recovery drill

Close the app. Use Node 24 from a built checkout. This example uses PowerShell and requires new, unused destination paths. Set the profile to the actual directory containing catalog.sqlite. Only use trusted local snapshots. The startup and export readers can upgrade older schemas.

```powershell
$profileDir = Join-Path $env:APPDATA 'Project Hub'
$snapshotDir = node dist/recovery.cjs backup "$profileDir"
node dist/recovery.cjs restore "$snapshotDir" "$HOME/HubRecovered"
node dist/service.cjs "$HOME/HubRecovered/catalog.sqlite"
node dist/recovery.cjs export "$HOME/HubRecovered" "$HOME/HubExport"
```

For disaster recovery substitute the path of an existing verified backup for the first command that invokes Node. Look in catalog.sqlite.backups next to the original database. Use a completed directory containing manifest.json. Verify output and stop on any error. Inspect projects.json for project history, planning.json for ideas, transcripts and written definitions, and projects.md for a combined summary. Treat them all as private. The export omits binary artifacts. Use the backup for restoration.

Restore stages and verifies a **new** profile without changing the active one. To activate it, with all app processes closed, rename the old profile to a safe unused location and copy the recovered folder into its original place. A backup has no access grants. Copy the `agents` folder from the old profile too, if remembered agents should still connect. Before you start Hub with an older backup, make a copy of `_hub`, in the `Project Hub` folder in your home folder: Hub deletes pictures over 30 days old that the backup doesn't know, such as those of a bug reported since, and they don't come back when you return to the newer catalog. Keep the original and backups until restart and history checks succeed. To roll back, close the app, move the recovered profile aside and return the original. For a downgrade, restore the matching pre-migration snapshot without opening it in the newer binary first.

### If something stops during a work session

Before you leave work running for hours, keep Hub's window open: closing it quits Hub. Set the computer not to sleep. Give out only work that may stop halfway and wait for you, because Hub can't start an agent again.

If Hub, an agent or the computer stopped, nothing that was stored is lost and the deadline has not moved. Do this:

1. Open Hub, then the project page. Agents with remembered access connect again by themselves. One-hour grants end with Hub, so approve those again.
2. Read the work session. **Claim ran out** lists work whose agent went silent, with its last report and the one it owes. **In review** lists what was delivered.
3. For each silent agent, look whether its program still runs. If it does, tell it to inspect its item and claim it again. If it doesn't, start it again, or have the coordinator give the work to another agent. Look at its files first.
4. If the time is up, start a new work session and have the work given out again. If it is still running, choose **Extend** when you want to make up for the time that was lost.

An agent that comes back as a new session may have to wait up to 30 minutes for its own old claim. Files stay reserved until the work is done.

If the catalog itself is damaged, restore a backup as described above. Copy the `agents` folder from the old profile into the restored one, so that remembered agents still connect. A session that was paused in the backup is still paused, and what was written after the backup is gone: ask each agent to read its work again before it goes on.

## Desktop builds and releases

The **Verify** workflow runs on every PR, main push and manual dispatch on Linux, Windows and macOS. A PR or push that changes only `docs/` or the `.md` files at the top level skips it, since no check reads them. It runs `pnpm check`, checks the standalone catalog and, on Windows and macOS, starts the unpackaged desktop app in smoke mode. It builds no installers.

The **Release** workflow builds the installers on demand ([ADR 0042](docs/adr/0042-on-demand-release-builds.md)). Run it from a commit whose Verify run is green:

- **Test build.** In Actions, open **Release**, choose **Run workflow** and pick a branch. Download project-hub-windows-x64 or project-hub-macos from the run within 14 days. Nothing is published.
- **Release.** Bump `version` in package.json, merge, then tag that commit and push the tag, for example `git tag v0.20.0 && git push origin v0.20.0`. The tag must match the version. The same builds run, then a GitHub prerelease named for the version gets the installers, the Windows no-setup ZIP, the macOS DMGs and ZIPs and one SHA256SUMS.txt.

The Windows x64 job runs `pnpm package:win` with electron-builder and NSIS. It checks unpacked startup, zips the tested app folder for use without setup, computes SHA-256, installs silently in a disposable directory and checks installed startup. The macOS job runs `pnpm package:mac`, which makes a DMG and a ZIP for Apple silicon (arm64) and Intel (x64). It verifies both apps' ad hoc signatures and architectures, checks the DMGs, computes SHA-256, installs the arm64 app from its DMG into a disposable folder and checks its startup. The Intel app is built but not launched in CI.

**Run without setup on Windows.** Close Project Hub and setup. Extract all of **Project-Hub-<version>-win-x64-no-setup.zip** into a new local folder outside the existing installation and launch **Project Hub.exe** there. This unsigned build uses the same Windows user profile, catalog and settings. Keep all the extracted files together. For a backup while the app is closed, copy the whole `%APPDATA%\Project Hub` directory to a separate safe location. Continue to back up project files independently.

If setup stalls, check for a hidden confirmation window, then cancel setup. Let any active project transfers finish. If setup stays unresponsive with no disk activity, save your work and restart Windows. Avoid running multiple installers or deleting the previous installation or profile.

1. Verify the source revision, tests and file hashes. On Windows use `Get-FileHash .\Project-Hub-Setup-0.19.0.exe` and compare to SHA256SUMS.txt. On macOS use `shasum -a 256 -c SHA256SUMS.txt --ignore-missing` in the download folder. This checks corruption only.
2. These builds are unsigned. Use a disposable Windows x64 test account. Follow B01 in [BACKLOG](BACKLOG.md) before wider distribution. Do not bypass enterprise restrictions. The macOS builds are signed ad hoc and not notarized, so Gatekeeper blocks the first open: open the app once, then choose **Open Anyway** for Project Hub in System Settings, Privacy & Security. After an update macOS may ask once to let Project Hub use its Keychain entry; allow it to keep stored keys, or deny it and enter the keys again. Follow B39 before calling a macOS build released.
3. A tagged prerelease is still a test build. Before a full release, review licenses, sign with a separately secured workflow, verify signatures, record migration and rollback results and mark the release as the latest with maintainer approval. Signing is future work. Preserve profiles before rollback. Never open a newer schema with an older binary.

## Design and contribution

Start with [vision](VISION.md), [requirements](REQUIREMENTS.md), [roadmap](ROADMAP.md), [backlog](BACKLOG.md) and [contributor guidance](AGENTS.md). See [architecture](ARCHITECTURE.md), [data model](DATA_MODEL.md), [local API](API_SPEC.md), [UX](UX_SPEC.md), [security](SECURITY.md), [tools](TOOL_SPEC.md), [pipelines](PIPELINE_SPEC.md) and [decision records](docs/adr).

## Running work with agents

You can let agents work through your list one item after another, with one checking what another did. It's optional, and Hub works the same without it. **More → Running work with agents** says how, step by step, with texts and commands to copy. It shows beside each step what Hub can see, such as whether a coordinator is connected. Hub never starts an agent itself.

- **A coordinator** is an agent with full access that you ask to keep the backlog in order. It can move items in Up next, and set a lane, a priority, a due date, what an item belongs to and what it waits for. Each change has a reason. One line under **Up next** on the project's page, such as **Coordinator changed 4 items today**, opens the list. **Put back** undoes a change. Where that can't be done any more, the list says why, such as **Changed since**. Of several moves, put back the last one first. The list goes back seven days.
- **Names.** Give a worker, a reviewer and a coordinator a name each under **Agents → Access**. Under **Set up**, choose whether the name is for the whole app, one folder or one run.
- **Runs.** When a program that starts agents reports to Hub, the control room shows each run: what it works on, since when, and how it ended. One that has said nothing for 15 minutes reads **No sign of life**.
- **A limit on returns.** Agents can send the same work back and forth for a long time. On that page you can choose, for a project, that it comes to you after a number of returns. The check then says how often it was sent back, and why. It's off until you choose it.
- **Keep Hub open when I close its window.** Agents lose their connection when Hub closes. With this on, Hub stays in the menu bar, or in the notification area on Windows. Choose **Open** there to get the window back, and **Quit** to end Hub. It's off until you choose it.
- **The runner** is a program that comes with Hub. You start it in a terminal, and it starts one fresh session of Claude Code or Codex for each item. See [the runner](docs/runner.md).
- **Heavy jobs,** such as full test runs, can [take turns](docs/turns.md), so that two never run at once.

The two settings and the list of runs belong to this computer. They aren't in backups.

## Working with a harness

Use **Agent issue standard** and **CLI and MCP access** in a project. See [client setup and issue rules](CLIENTS.md).

To watch Claude Code and Codex sessions on this computer, open **Settings**, choose **Agent sessions** or **Session sources** and choose **Turn on** in the notice. It names the two folders Hub reads, `~/.claude` (or `CLAUDE_CONFIG_DIR`) and `~/.codex` (or `CODEX_HOME`). **Not now** leaves it off; you can check **Read Claude Code and Codex on this computer** under **This computer** in Sources later. Sources lists each harness with what it found and the folder it reads. Claude Code reports when a session needs you; Codex does not record approval waits, so Codex sessions show how long they have been quiet instead. Nothing needs installing and no other program runs.

To give people and agents a plain view of your projects outside Hub, open **Settings → Context folder**, keep or **Choose…** a folder (by default `Project Hub` in your home folder), and check **Keep a context folder**. Hub writes `README.md`, `NOW.md` across projects and `projects/<KEY>/context.md` for each project a few seconds after a change. You'll generally use either this folder or a connected agent, not both: agents connected through **Agent access** get the same workflow guide and live project data from Hub when they connect. Use the folder for agents that can't connect, or to read your projects outside Hub. Point such an agent at the folder: its `README.md` explains how you track work in Hub, how to pick up and report work with or without Hub's client, and how to leave a handoff note. Each project's page lists its requirements with how far each has come, and its Next up items. If the folder is in iCloud Drive, OneDrive, Dropbox or Google Drive, Hub warns you, because the pages are plain text. Uncheck a project to leave it out. Hub never reads the pages back. If you edit one, Hub stops updating it and lists it under **Preserve user files**; delete it to let Hub write it again. Turning the folder off leaves its files in place.

Agents can hand work back by writing a Markdown note into `projects/<KEY>/handoffs/`, naming an item key such as `PS-12` in the file name or first line. While Hub is open, each note appears in **Needs you** on Now and under **Triage** in **Requests**, as a dropped note with an unverified author, showing its text as plain text. **Accept** adds it as a labelled comment on the named item, or as a new To do issue when it names none. **Dismiss** records nothing. Either way Hub moves the file to `handoffs/done/`. Notes over 64 KiB, hidden or oddly named files and links are not taken; Settings lists them under **Notes Hub would not take**.

To answer Claude Code permission requests from Hub, check **Answer Claude Code permission requests from the inbox** under **Permission requests** in Sources, then run the two install commands it shows in a terminal once. Hub never runs them. From then on, while Hub is open, each request also waits in **Needs you** with its tool, command or file, folder and project. **Allow** opens a confirmation naming the command; **Deny** can add a note for Claude. Whichever answer comes first wins, here or in Claude Code. If you answer in Claude Code, the request leaves Needs you. A request left for nine minutes is let go, and Claude Code goes on asking. Uncheck the box to stop, and run the uninstall commands to remove the plugin. Codex is not covered. If you move or reinstall Hub to another folder, install the plugin again.

For other harnesses and other machines, also run Agent Lookout. A session both report is shown once, from this computer. In **Session sources**, check **Read Agent Lookout** and keep port 4777 or enter its port. **Read now** reads once without waiting for the next five-second read. Sources also shows each machine Agent Lookout reads over SSH with its advice, what each harness can report, how many sessions each link rule linked and the links you made. Hub only reads: it cannot start, stop or answer a session. Name branches with the issue key, for example with **Copy branch name** (`ps-12-filter-sweep`), and the session links to that issue. Otherwise a session links to the project whose linked folder contains its working folder. **Agent sessions** lists sessions that need you first, longest wait first, then sessions from harnesses that cannot report waits and have been quiet ten minutes or more, then every session grouped by project, harness, machine or status. Choose one to see its details, open its item, link it to a project or issue, unlink it, or choose **Create project…**, which starts a new project with the session name as its title and links the session to it on this computer. Its folder is never added; link folders with the picker. A session that needs you also appears in **Needs you** on Now and opens Sessions. On the project page, **In work** lists the session. In Work, the item's card shows the session, and the inspector shows its harness, machine, folder, branch, why it is linked and what it asks. Choose **Rows → By holder** on the board to see which items people, agents and harness sessions hold. **Needs you** appears only when a source reports it. Harnesses that cannot report waiting show how long the session has been quiet instead. Turn the checkbox off to stop reading. Use **Application shortcuts** to register a trusted .exe on Windows or .app on macOS. Review the full application path and optional linked folder before every launch. After an application update, remove and register its shortcut again.

## Settings and All work

Open **Settings** in the header. Choose a group, adjust names, colors and order or add a definition. Select a default project status, priority and starting issue stage. **Save settings** applies the changes across this catalog. Renames also update the names shown for old revisions. The initial project statuses and priorities are editable examples. Keep at least one of each. Rank priorities from highest to lowest. Check **Counts as completed** on any project status. To remove a status or priority choose its replacement, then save. This updates current assignments, issue priority overrides and defaults together, keeping prior revisions. Wait for any affected active claims to end first.

In the editor and in discovery, type to filter categories and tags. Use the arrows and Enter to select a suggestion, type a new name and press Enter to create it, or paste comma-separated names. Remove a chip with its × button. Escape closes suggestions.

Choose **Behaves like** when adding an issue stage. For example, map Inspection to Review. Completed projects are hidden from the revisit queue until you choose **Show completed**. Completion of a project never closes its work automatically. Use a To do stage for waiting work. Open prerequisites still block progress. Agent claims and reviews use the built-in Doing and Review stages.

Open **All work across projects** under **Projects** on Now, or **All work** from the palette, to search and sort across projects. Combine filters or use **Awaiting review** to include every review stage. Overdue means unfinished work due before today locally. Priorities follow the project unless overridden. Choose a project name to open it, or a work title for its dependencies, activity, assignments and controls. **New issue** uses the project filter when set. **Reload work** refreshes external changes and discards unsaved edits.
