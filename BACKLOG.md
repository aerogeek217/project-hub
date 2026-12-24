# Engineering backlog

Git is authoritative until the Phase 3 handover. Claim a task in a PR, cite its requirements and attach reproducible evidence. Keep IDs stable.

A finished row is one line: its ID, pull request, requirements and ADR. When you finish a row, shorten it to that, and put decisions and known gaps in the ADR.

| Order | Work and dependency | Done when |
|---|---|---|
| B00 · merged #1 | Foundation | F01–F06. ADR 0001 |
| B01 · release gate | Windows QA after B00 | On clean Windows x64 standard account install, launch offline, check keyboard, DPI, Narrator, paths with spaces and non-ASCII, restart and uninstall. Verify profile retention and upgrade when a second build exists. Record OS build and hashes. |
| B02 · merged #2 | Recovery first | C06, S03. ADR 0003 |
| B03 · merged #2 | Creating and editing without a folder | C01, C03. ADR 0004 |
| B04 · merged #3 | Catalog screens and covers | C04. ADR 0005 |
| B05 · merged #4 | Linked locations | C02. ADR 0006 |
| B06 · merged #5 | Launching | Taken out by B137. ADR 0067 |
| B07 · merged #7 | Work, knowledge and the queue | W01–W05. ADR 0008 |
| B08 · merged #9 | Work clients and inference | A01–A04. ADRs 0009, 0010 |
| B09 · merged #11 | Ideas and planning | I01–I02, P01. ADR 0011 |
| B10 · merged #12 | Discovery | D01–D03. ADR 0012 |
| B11 · merged #13 | Tools | Taken out by B137. ADR 0067 |
| B12 · merged #15 | Execution | Taken out by B137. ADR 0067 |
| B13 · merged #16 | Harness tracking and shortcuts | H01–H02. ADR 0016 |
| B14 · merged #17 | Collection onboarding and housekeeping | H03–H05. ADR 0017 |
| B15 · merged #18 | Catalog definitions and work across projects | H06–H07, W01–W03, C06. ADR 0018 |
| B16 · merged #19 | Folder selection and watches | H08–H09, D01, S03. ADR 0019 |
| B17 · merged #20 | Housekeeping settings | H10, H05, A03. ADR 0020 |
| B18 · merged #22 | Flexible definitions and pickers | H06, H11, S03. ADR 0021 |
| B19 · merged #23 | Nested discovery | H08–H09, H12, D01, S03. ADR 0022 |
| B20 · merged #24 | One-tree import | H08–H09, H12–H13, S03. ADRs 0023, 0024 |
| B21 · merged #27 | Folder moves the owner confirms | H14, C02, S03. ADR 0025 |
| B22 · merged #28 | Project overview and discovery | H15, H13, D01 |
| B23 · merged #29 | Trusted local agents | H16, A04, H01, S03. ADR 0026 |
| B24 · merged #30 | Project view and Focus | H17, H15, W01–W02. ADR 0027 |
| B25 · merged #30 | Areas, quick add and Plan | H17, W01, W03, H01. ADR 0027 |
| B26 · merged #30 | Agent suggestions and Next up | H18, H01, W02. ADR 0027 |
| B27 · merged #30 | Sessions from Agent Lookout | H19, S01–S03, O01. ADR 0028 |
| B28 · merged #30 | Short issue keys | H20, W01, H07, A04, S03. ADR 0029 |
| B29 · merged #30 | Sessions shown on work | H21, H19, S02. ADR 0030 |
| B30 · merged #30 | Workspace shell | H23, H15, C04, S01. ADR 0031 |
| B31 · merged #30 | Sessions and Sources views | H22, H19, S02–S03. ADR 0030 |
| B32 · merged #30 | Portfolio table and saved views | H24, C04, W05. ADR 0031 |
| B33 · merged #30 | Cards, status board and bulk changes | H25, C03, H14. ADR 0031 |
| B34 · merged #30 | Owner inbox | H26, H16, W02, W05, S02–S03. ADR 0032 |
| B35 · merged #30 | Dispatch and control room | H27, O01, A04, W03. ADR 0033 |
| B36 · merged #31 | macOS adapters | H28, C02, C06, H10, S01–S03. ADR 0034 |
| B37 · merged #31 | macOS shortcuts | H28, H02, S02. ADR 0034. Not run on a real Mac (B39) |
| B38 · merged #31 | macOS packages and CI | F07, F01, F04. ADR 0034. The Intel app is built and never started in CI (B39) |
| B39 · release gate | macOS QA after B38 | On a clean macOS 13 or later account on Apple silicon and on Intel, open the DMG, allow the app that is not notarized, launch offline, check the keyboard, VoiceOver, Retina, paths with spaces, non-ASCII and decomposed names, a move to an external volume, the Keychain prompt after an update, a shortcut launch, restart and removal with the profile kept. |
| B40 · merged #32 | Built-in session reader | H29, H19, H22, S01–S03. ADR 0035 |
| B41 · merged #32 | Answering Claude Code's permission requests | H30, H26, S02–S03. ADR 0036 |
| B42 · merged #32 | Context folder | H31, C06, S03. ADR 0037 |
| B43 · merged #32 | Handoff drop box | H31, H26, S02. ADR 0037 |
| B44 · merged #32 | Remembered access for desktop apps | H32, H16, A04, S02, S03. ADR 0038. The Claude and Codex apps themselves weren't tried |
| B45 · merged #33 | Workflow guide over MCP | H31, H32, A04. ADR 0039 |
| B46 · merged #33 | Markdown in long text | S02, H21. ADR 0040 |
| B47 · merged #33 | Agents named in the history, short replies | C03, A04, H16. ADR 0041 |
| B48 · merged #34 | Release builds on demand | F05, F07, F01. ADR 0042 |
| B49 · merged #35 | Claims by session | W03, A04, H16, H32. ADR 0043 |
| B50 · merged #36 | Details of a conflict, and replays | W03, A04. ADR 0043 |
| B51 · merged #36 | Who holds what, in reads | W02, W03, A04. ADR 0043 |
| B52 · merged #36 | Dependents start at Review | W01, H01. ADR 0043. Replaced by B70: Review counts only for a named retest |
| B53 · release gate | Agent attribution in the installed app after B47 | C03. A write through a scoped tool records `actor: "Agent"` with the agent's name. The re-check of 20 December 2026 saw this in the installed app on a Mac, so the owner can close it. |
| B54 · later | Coordination extras after B51 | W01, W03, for the owner to prioritise. A lease length chosen at claim, within bounds. A source key on items, and related and supersedes links. The rest was built in B60 and B72. |
| B55 · merged #37 | Notes name their session | W03, A04, C03. ADR 0043 |
| B56 · agreed | Screens for the owner's workflow | H43. UX_SPEC |
| B57 · merged #39 | Named profiles | F04, S03. ADR 0045 |
| B58 · merged #39 | Simpler shell | H43, H23–H26, H17, H24. ADR 0044 |
| B59 · merged #39 | Two tiers | H34, H01, H18, H27. ADR 0044 |
| B60 · merged #42 | Questions and checks | H35, H26, H36 in part. ADR 0044. No real screen reader tried |
| B61 · merged #43 | Evaluation images | H40, S02, S03. ADR 0044. No real screen reader tried |
| B62 · merged #44 | Requirements | H33, W04, C06. ADR 0044. No real screen reader tried |
| B63 · merged #46 | Review settings | H36, H01, H16. ADR 0044 |
| B64 · merged #49 | Triage | H37, H18, H31, H36. ADR 0063 |
| B65 · merged #51 | One kind of idea | H38, H17, I01, I02, P01. ADR 0064 |
| B66 · merged #39 | Docs from linked folders | H39, S02. ADRs 0040, 0044 |
| B67 · merged #43 | Pull requests beside work | H41, D03. ADR 0044. The real GitHub with a real key wasn't tried |
| B68 · merged #46 | Release notes | H42. ADR 0044 |
| B69 · proposed gate | Run this repository in Hub after B62–B64 | ROADMAP Phase 3 handover, ADR 0044. The owner chose on 23 December 2026 to bring in only what is still ahead: the open rows that aren't in Hub yet and the 14 requirements they touch. Finished rows and requirements stay in these documents, and ADRs are read under Docs. Then one small fix goes through Decide, work and Verify in Hub, and what was missing or slow is written down. The plan is docs/b69-plan-2026-12-23.md, and docs/b69-trial.md says how it went. Still open: the owner's check of that fix (PH-48), and their decision whether daily work moves to Hub. |
| B70 · merged #40 | When a dependent may start, and holds | W01, W03, H01. ADR 0046 |
| B71 · merged #40 | Whole notes, and a warning for an old connector | A04, C03. ADR 0043 |
| B72 · merged #40 | Files reserved with a claim | W03. ADR 0047 |
| B73 · merged #40 | Several changes in one write | W03, A04. ADR 0048 |
| B74 · merged #40 | Retest candidates | W01. ADR 0049 |
| B75 · merged #45 | Changing one field of work | W01, W03. ADR 0050 |
| B76 · merged #45 | Work sessions with a deadline | PH-2 in Hub. C03, W03, A04. ADR 0051 |
| B77 · merged #45 | Discussions in a project | PH-12. C03, W03, W06, A04. ADR 0052 |
| B78 · merged #45 | A feed for the coordinator | PH-7. W03, W07, A04. ADR 0053 |
| B79 · merged #45 | Timed assignments | PH-3. W03, W08, A04. ADR 0054 |
| B80 · merged #45 | Timed work stops at its cutoff | PH-4. W03, W09, A04. ADR 0055 |
| B81 · merged #45 | Alerts for a coordinator | PH-8. W03, W10, A04. ADR 0056 |
| B82 · merged #45 | Closing handoff | PH-9. W03, W11, A04. ADR 0057 |
| B83 · merged #45 | Discussions for agents | PH-13. C03, W03, W12, A04, H18. ADR 0058 |
| B84 · merged #45 | Discussions in the feed and on Now | PH-15. C03, W03, W07, W13, A04, H18. ADR 0059 |
| B85 · merged #45 | One discussion shared between projects | PH-14. C03, W03, W14, A04, H18. ADR 0060 |
| B86 · merged #45 | The work session on the project page | PH-5. C03, W03, W15. ADR 0061 |
| B87 · merged #45 | Work sessions through crashes and restores | PH-6. W03, W16, A04. ADR 0062. A real power cut and real sleep weren't tried, nor Windows and Linux |
| B88 · merged #46 | Counts that say what they count | H43, H24, H25 |
| B89 · built | Finished work never waits for an agent that isn't there | H35, H01. Work moved to Review by hand has no check, so an agent it named as reviewer found nothing in its `queue`. And a review asked of an agent that left waited for it for good, with no sign but a row under Worth a look. Now the named agent has a row either way. When it did the work, has no access any more or was silent for four hours, another that may finish the work has it, or else the owner, and it counts and says why. Where the owner chose who finishes work, that one has it. When Hub last heard from an agent outlasts a restart. Built with B138 |
| B90 · proposed | No download for the spelling checker | S01. On Windows and Linux, Electron fetches a spelling dictionary from a Google server the first time Hub starts. It sends nothing about the owner's projects, but no document says that it happens. Bundle the dictionary, or turn the checker off there, and add a test that a start asks the network for nothing. macOS uses its own checker. Found while rehearsing an upgrade. |
| B91 · proposed | Small things found in the reviews of B64 and B65 | H37, H38, H35. **Ideas:** "Compare alternatives" and "Make it a project" don't say which words are an agent's. Nothing marks the idea that has an unsent message. Closing the window during "Make it a project" loses the edits. A message cut at 4,000 characters doesn't say so. After a refused save the focus isn't on the button. The list takes two seconds with 2,000 free ideas. **Elsewhere:** titles stand without quotes in "Check …", "Review …" and "Blocks …". `inspect` and `queue` can name a bug the owner put away as open. An agent can ask for a yes to a plan under work that was put away, and is refused only when it starts. A full disk is reported as "cannot rollback". `groom` tells an agent to set the lane first when it tries to place an idea, which doesn't help it. |
| B92 · later | Wishes from the first plan of the screens | C06, H21. Reference history in reviews, undo for changed project details, and a look at conflicts before a restore. |
| B100 · proposed | Sync chosen projects through a hosted Hub: decision and security model | PH-17 in Hub, S01–S03, A04. One hosted server holds the projects the owner chooses to sync, for cloud agents and Hub on each computer. Nothing connects in to a computer, and a project that isn't synced works as today. The plan is docs/b100-plan-2026-12-22.md, asked for by the owner on 22 December 2026 to build later. Done when an ADR records the decision, SECURITY.md holds the plan's rules and threats, and REQUIREMENTS has rows for sync, cloud agents and offline work. No code. IDs start at 100 so rows in work elsewhere keep theirs. |
| B101 · proposed | Try the connector after B100 | PH-18 in Hub, A04. A throwaway service with made-up data. A cloud session lists and claims through a custom connector with a key in a header, two sessions on one key keep separate claims by the `session` each passes, and a session can be given a worker's key without the coordinator's. Record how long a call may take and whether a session can read its own ID. Take the service down after. If it fails, ask the owner before B102. |
| B102 · proposed | The server after B101 | PH-19 in Hub, S01–S03. `apps/server` runs packages/core and packages/sqlite over HTTPS with a health check that says nothing about the catalog, limits on size and rate, and keys and computers in their own file. It uses nothing that only one host offers. |
| B103 · proposed | Join and remove computers after B102 | PH-20 in Hub, S02. The first computer joins with a setup code that works once, and each other one is approved on a joined computer. Each has its own key in Keychain or DPAPI and signs what it sends. A removed computer or a replayed message is refused. No web page to sign in to. |
| B104 · proposed | Keep paths on the computer after B100 | PH-21 in Hub, C02, S02, S03. Location details, and what named launches left, move from a project's history to a table that belongs to the computer, with a checked backup first and revision numbers unchanged. Everything works as before. Can ship before the server exists. |
| B105 · proposed | Agent keys after B103 and B63 | PH-22 in Hub, A04, W03. The client tools over HTTPS with a key per agent: chosen projects, a level (read, work or coordinate), an end date and instant revoke. A coordinator hands out, returns and closes work as the project's review setting allows. No level carries the owner's rights, and no agent checks work done with its own key. A key finds nothing of another project. |
| B106 · proposed | The sync switch after B103 and B104 | PH-23 in Hub, S01, S03, C06. A switch per project that shows what will be sent, a full copy on each chosen computer, changes accepted by the server first, and reading while offline. Moving a project to a computer and back loses nothing and can't conflict. A hostile server changes nothing on a computer, and local agents take work handed out from the cloud only where the owner allows it. |
| B107 · proposed | Hosting, backups and a recovery drill after B105 and B106 | PH-24 in Hub, C06. On Render, which the owner chose on 22 December 2026. Deployed by hand from a tag with a made-up project, a daily checked backup, a rebuild from a backup and one from a computer's copy, with matching counts and hashes. The steps are in GUIDE.md. |
| B108 · proposed gate | Security review after B107 | PH-25 in Hub, S02, S03. Someone who didn't build it works through the plan's threats against the running service and a joined computer. No real project syncs while a serious finding is open. |
| B109 · proposed | Sync real projects after B108 | PH-26 in Hub, C06, S03. One project at a time, each with counts, history and hashes compared on the server and every computer. Item keys stay. Moving back is tested before the first real one. |
| B110 · proposed | Work offline and settle conflicts after B109 | PH-27 in Hub, S01, W03. After a warning, changes to a synced project stay on the computer and are replayed when it is back. What doesn't fit is kept as a conflict with both versions, never dropped. The owner or an agent settles it, and what only the owner may do stays with them. Items made offline get a temporary key that keeps working. Has its own security review. |
| B111 · later | Hub in a browser after B109 | PH-28 in Hub, F03, S02. The screens from the server, for a phone or a computer without Hub. Passkeys only, and the passkey again for sensitive actions. |
| B112 · later | Images and folder status across computers after B109 | PH-29 in Hub, D03, S02. Evaluation images reach the server, so the owner sees a cloud agent's and one computer's on another. A computer can report a folder's branch and whether it has changes, by label and never by path. Each switched on by the owner. |
| B113 · merged #50 | An optional runner: decision, rules and requirements | PH-31 in Hub, O01, S01, S02, H27. The plan is docs/b113-plan-2026-12-22.md. An ADR amends 0028 and 0033, SECURITY.md takes the plan's ten rules, and REQUIREMENTS.md gets rows for What's next, grooming, runs and the runner. First of them: nothing forces this workflow, and with every part unused Hub works as before. No code. |
| B114 · merged #50 | What's next, for agents, after B113 | PH-32 in Hub, H27, W01, A04. A read-only tool gives planned work in the order of Up next, and says of each row whether it can start and why not. It says when agents are paused. Ready to dispatch in the app uses the same function. |
| B115 · merged #50 | Grooming in small steps after B114 and B64 | PH-33 in Hub, H27, H36, W02. A full-access coordinator moves one item in Up next, or sets one field, with a reason and without resending the rest. A stale change is refused. The owner sees what was changed and can put it back. The rules of each review level stay as they are. The guide says what grooming is and where it ends. |
| B116 · merged #50 | Run records after B113 | PH-34 in Hub, H27, W03. Whatever starts agents can report each run: item, role, service, last sign of life and how it ended, with the time a usage limit lifts. In a file of the profile, so no other write goes stale. The control room shows runs only when there are some. |
| B117 · merged #50 | A limit on returns after B113 | PH-35 in Hub, H36. A setting for a project, off by default: after the number of returns the owner picks, the work comes to them. Only the owner sets it. |
| B118 · merged #50 | Hub stays open without its window | PH-36 in Hub, F03, S01. A setting, off by default: closing the window leaves Hub in the menu bar or notification area, so agents stay connected. Quit still quits, and an answer waiting for Undo is written first. |
| B119 · merged #50 | Agent setup for one folder or one run | PH-37 in Hub, A04, ADR 0038. Set up in Agent access offers this app, one folder or one run, so that two sessions of one app can have two names. Try it in the desktop apps and record which follow it. The text still holds paths only. |
| B120 · merged #50 | Turns for heavy jobs | PH-38 in Hub, asked for on PH-1. An optional command runs a job when it is its turn and frees the turn when the job ends or dies. It shows who has the turn and who waits, and needs neither Hub nor the runner. Reservations stay as they are, since they last until Done. |
| B121 · merged #50 | How to run work with agents, in the app, after B115, B119 and B120 | PH-39 in Hub, H43, H27. A page under More and in the palette says how to run this by hand or with the runner: setup, order, what the coordinator may change, review, stopping, and what to do when stuck. Beside each step it shows what Hub can see. It never opens by itself, turns nothing on, runs no command and works offline. |
| B122 · merged #50 | The runner, first part, after B114, B116 and B119 | PH-40 in Hub, O01, H27, S02. `apps/runner`, started and stopped by the owner, takes the next ready item in one named project and starts one fresh session for it in a worktree of its own. One service, workers only. Dry run, silence limit, three tries, clean stop. It never takes what a person has, loosens a permission or touches a sign-in. Tests use fake agents. |
| B123 · merged #50 | The runner, second part, after B115, B117, B120 and B122 | PH-41 in Hub, O01, H36. Both services, reviewers that are never the author, short coordinator runs if the owner wants them, and a pause for a service at its usage limit. Returned work first, then checks, then new work. The page of B121 covers it. |
| B124 · proposed gate | A trial of the runner after B118, B121 and B123 | PH-42 in Hub, O01. Set up from the page alone, first on a made-up project with planted bugs, then on one real project the owner picks, for an evening. Report waiting time, reviews caught and missed, usage and how often the owner had to step in. The owner decides whether to keep it, change it or drop it. |
| B125 · built | The frame | W21, H23. ADR 0066. A fixed menu with Inbox, Agents, Issues, Projects, Messages and Settings, the choice of projects, search and New issue on every page. Hub opens on the Inbox at its top. Old pages work inside it. Shared helpers are out of the files that go. Every page keeps up with other writers without losing what is typed. |
| B126 · built | One inbox, after B125 | W22, H36. One list with the answer beside it, what stops an agent first, filters by kind, the next one after an answer. Covers held approvals, sessions, handoffs, revisits, spot checks and agents' reviews too. Plans show what changed since the last read. |
| B127 · built | The issue panel, after B125 | W21, H33. Any issue opens beside any page. A key in text is a link where the item exists. |
| B128 · built | Links from chat, after B127 | W24, S02. While Hub runs it answers `http://localhost:47800/PH-48` on this computer only, and opens that issue. A switch in Settings. The guide for agents says how to write such a link. |
| B129 · built | Ideas sorted first, after B126 | W23, I01, H40. Amends ADR 0064. An agent's idea waits for a coordinator. The owner can turn an idea into an epic. Tools 24. |
| B130 · built | Who is who, after B129 | W24, H27. An agent says its model once in a session, and the runner fills it in. Hub works out who coordinates whom. |
| B131 · built | The Agents page, after B130 | W24, H27, W19. Who is stuck, what each works on, what comes next and what is finished, with a page for each agent. Replaces the control room and Moving. |
| B132 · built | The big picture, after B127 and B129 | W21, W23, H40. Epics in Now, Next and Later with their criteria and issues, ideas below. Decide there what becomes of an idea. It replaces the window with ideas and those on the project page. |
| B133 · built | List, board and backlog, after B127 | W21, H33. Filters, drag and order over one or several projects, with agents' own issues behind a switch. Replaces All work, Plan, In work and Up next. |
| B134 · built | Projects, after B125 | W21, H23 to H25. A card for each project with the epic in Now and what waits, which leads to its work with only that project chosen. What is known of it is in Details. Replaces the portfolio and the page of a project. |
| B135 · built | Messages, after B127 | W21, PH-12 to PH-15. The topics of all chosen projects, with one beside the list to read and answer. Replaces the list of discussions and each project's Discussions page. |
| B136 · built | Clear out, last | W21. What only the old pages used is gone, with its tests, and their rules are checked on the pages of today. On the pages of one project the bar at the top names it. Buttons look the same everywhere, and amber is left to what waits for you. The guide and its pictures match. Nothing stored is changed. |
| B137 · built | Tools & runs and Named launches taken out | C06, S02, S03, A04. The owner used neither. What you've stored in them stays in the catalog, in backups and in the export, and a project's history has a plain line for each old launch. Agents lose `operate` and `launch`, at tools level 25. Shortcuts stay. No schema change. ADR 0067 |
| B138 · built | One coordinator who closes the work | W25, H36, W03. The owner names one agent that finishes what others did, for a project, for all of them, or for an epic or a few issues in a work session. The limit is in Hub itself, since a reviewer named on an issue can be changed by any agent with full access. Schema 37, tools level 26. ADR 0068 |
| B139 · built | What you approve and what happens next, after B126 and B129 | W26, H35, H37. The owner couldn't tell what an approval was about, what came after it, or how to say no to a suggestion. One line above every title and one sentence by the buttons, both from `whatNext.ts` in core. A suggested answer stands among the others with its real name. |
| B140 · built | Open the file an agent made | W24. In where to get the work you can select any part of the text, copy only a file's path, open a web page, a PDF or a picture, and see any file in its folder. Hub reads the path from the saved review and never opens what could run. No schema change. ADR 0069 |
| B141 · built | The display keeps up | W21. What is saved is on screen within about a second, on every page, also with a form open. What a row says is always current, and only its place waits for Show new changes. No answer counts for something newer than what was on the screen, and a form asks only when the same field changed. If Hub can't read for ten seconds it says so, by name when it is one project, with Try again. Only what changed is read, so it stays quick with 50 projects of 5,000 entries. No schema change. ADR 0070 |
| B142 · proposed | Keep both when you and an agent add to the same list | W21. When the owner and an agent both add something an issue waits for, Hub asks which list to keep. Nothing is lost, but it could put the two together. Found in the review of B141. |
| B143 · built | See what is waiting | W22. The Inbox said that other work was waiting and not which. Now it names the issue, or opens a list of them, each with a link. An issue lists what waits for it too. The owner's request after trying the third build. |
| B144 · built | Answer before you approve | W26. The owner missed a question an agent had on an issue. Now Approve waits for the answer, also for a question that only stands in the text of a review or a plan. The option they picked is clearly marked and named by the button. The agent gets the answer, for a week also on finished work. No schema change. Tools level 27. ADR 0071 |
| B145 · built | Add a project from a folder, and remove one | W21, W27. New project starts from a folder the owner picks, and Hub fills in what it can, as it does for one the search found. A project can be removed from Hub without touching its files. Nothing is erased, nobody finds it any more, agents least of all, and Undo or Removed projects brings it back whole. The owner's request. Schema 38. ADR 0072 |
| B146 · built | Suggestions from an AI service | H05, H10. With a saved key and the owner's yes in Settings, Suggest a title makes one for a new bug or idea, or for what is sent back, from what they typed. Suggest details does it for what a project is for, its next action, categories and tags, and shows first what goes out. All of it stays theirs to change or undo. The owner's request. ADR 0075 |
| B147 · built | Support for Google's Antigravity | W24, H19, H29, H32, A04. Its agents connect to Hub like Claude Code's and Codex's, with a setup to copy. Its sessions show on Agents with their folder and model, through hooks that the owner adds to its settings. Hub can't see their titles or when one waits for the owner, and says so. The owner's request. Built from Google's documentation and not tried on an installed copy. No schema change. Tools level 27. ADR 0073 |
| B148 · built | Messages that are easy to follow | W21, W22, W12, W13. What is written to the owner is counted, marked "To you" and shown first, a topic opens at it, and what agents only say to each other folds. A topic looks like a group chat, with the owner at the right, and a question to somebody else says whom it is for. A topic an agent closes with an answer to the owner is in the Inbox until it's read. An agent that reads a long discussion gets the latest first and is told what it left out, and its feed has one row for each discussion. No schema change. Tools level 27. ADR 0074 |
| B149 · built | Buttons that say what happens | W26. Approve and Accept looked like the same answer. Now each button says what comes next, such as Approve and close or Add to backlog, and Accept is gone from everything the owner reads. A question is dismissed with one press, and Something else takes an answer in the owner's own words. The owner chose the names. No schema change. |
| B150 · proposed | Talk about an issue is on the issue | W12, W13, W21, W22, W26, and a new requirement when it's built. Talk about one issue stands among project-wide topics, and linking it is optional. A question or remark would be written on the issue by its key alone, without subject or claim, and be read and answered there. Each is a small topic of its own, open, answered or closed as before, and one cursor still gives an agent everything. A question that names nobody goes to whoever has the issue, also after a handover or a merge, and that agent hears of it with its next report. Messages keeps the project-wide topics and what is new for the owner. `decide` stays the one way to ask for a choice. Old topics can be moved and keep their links. Hub can advise an agent to write on the issue, and not force it. Needs schema 39 and tools level 28. |
| B151 · built | Take work back from an agent | W21. In the app, Take it from Builder and Give to somebody else were refused while the agent was on the issue. The demo window writes everything under one name, so its test missed it. What the owner takes back also leaves the agent's queue, ends its own steps under it and isn't started in its name again. Whom the owner gives it to has it in their queue. |
| B152 · built | One set of columns for epics, and a page for each | W21. Epics stood under when the owner wants them in one place and under a status that nothing kept true in another. Now they are under Now, Next, Later and Done everywhere, and say in words how they are going, while the board is for issues. An epic opens as a page with its issues by what they need. Issues are added there by title or number, change in their rows, one or several at once, with one Undo, and stand in the order of the backlog. Close epic asks what becomes of what is open, and an epic can be opened again. The list, the board and the backlog narrow down to one epic. No schema change. ADR 0076 |
| B153 · built | One step from an idea to work | W17, W21, W22. Under Now made an epic of an idea, which nobody worked on until it had issues. Now an idea and a new bug ask "Work on this?", with a priority, and an epic if the owner likes, the same in the panel and the Inbox. Ideas are the first column of the board, and those untouched for a month come up again, one by one. A single issue goes by its priority, and only an epic by Now, Next and Later. Agents leave what is in an epic under Later alone. No schema change. Tools level 28. ADR 0077 |
| B154 · built | Lists that can't break the workflow | H06, W17. The owner asked which entries in Settings Hub relies on. Those couldn't be removed already. Now a status of the owner's own can keep agents away as Paused does, a new name can't say something else than Hub does with it, and agents can only add categories and tags. Settings shows which entries Hub needs and what each one does. Schema 39. ADR 0078 |
| B155 · built | Who checks finished work, before it starts | PH-65. H36, W25. No agent could tell beforehand who would check its work, and at Checkpoints small things reached the owner even where they had chosen a coordinator. Now the replies say who checks and why, the chosen coordinator looks first at Checkpoints, and only it or the owner names a reviewer, never the agent that does the work. Whoever built or handed on the work never closes it, a reported problem stays the owner's there until they answer, and every close by an agent says what it checked. Coordinators have one page of their own to read, the guide starts with how to begin, and the skill only says to read it. No schema change, tools level 28. ADR 0068 |
