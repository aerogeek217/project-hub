# Interaction contract

## Shipped shell

Project Hub identifies the data source at the top of the page. Demo workspace starts with synthetic data and persists edits in browser storage. Local workspace uses the desktop catalog with no automatic sample import.

1. Hub opens on Now. Loading resolves to Now, a first-use empty explanation or a generic catalog error. Errors must never be replaced by samples.
2. The header holds Now, with a count of what needs the owner, Projects, Search, the number of agents working, which opens Moving on Now, Settings and More. The Now count is amber only above zero. More holds Portfolio, the control room, Ideas, Workflows and the Revisit queue. There is no sidebar. Pages open in the main pane under a breadcrumb that starts at Now (Now, category, project), and the category is plain text. Back and Escape return to the previous page, restore its scroll and focus the control that opened it. Ctrl+K or Cmd+K opens a command palette over projects, item keys and titles, and commands that match header, More and Settings buttons. It never offers delete, move, launch or grant. Settings, editors and confirmations stay dialogs. Needs you on Now is the list the header counts, and the palette's Needs you opens it. A row there opens Requests, formerly the inbox, with Approvals, Reviews, Handoffs, Revisits and All tabs. Each row shows its kind, project, key, requester, age and one line. The detail pane shows the full held request as inert text. j and k move, a approves (opening the native confirmation for an agent request, or marking a review done), d opens a comment box to deny a request or send a review back, e snoozes a revisit seven days and Enter opens the project or item. A harness session that needs the owner is a Needs you row that opens Sessions. Settings has an Open group for Agent access, Agent sessions, Session sources and Discover projects, and a Backup panel. The Agents page keeps its Control room, Access, Sessions and Sources views. Control room lists Ready to dispatch beside one lane per agent with running, queued, waiting and sent-back counts, take over and recent activity for one hour, eight hours or a week. With Show agent work off, an agent's work on its tasks shows on the owner's work above them, and Take over claims that work, not the tasks. Pause all agents is a pressed toggle there and in the palette, with a button under Agents on Now, and the header reads "Agents paused", without amber, while it holds.
3. Portfolio, under More, keeps the full catalog view. There, / focuses search across all current fields; elsewhere / opens the palette. Match every word, ignoring case and diacritics. Combine one exact category, tag, priority and status. Status counts reflect search and other facets. Clear filters resets all constraints and focuses search. Grid and table share matching projects, detail selection and 24-item increments. Built-in views (All, Needs attention, Revisit due, Agents active, Missing locations, Touched this week) narrow both, and status counts follow the view. The table groups rows by status, sorts by any column header and lists project with category and named attention reasons, next action by key or text or No next action with Add, open and blocked work, agents and linked sessions, location health and last touched. Location health checks only rows on screen, at most once a minute each, and shows Checking… until it has an answer. Space on a row toggles a peek with the brief, next action, blockers, latest decision and locations. Escape closes the peek before Back, and Enter opens the project. Saved views keep the view, search, status and facets in this browser only, and applying one that names a retired definition drops that filter and says so. Cards come in Small, Medium and Large, kept in this browser, and show the key and next action, open and blocked work, revisit and location warnings and agents and sessions at work. Arrow keys move to the nearest card on screen and Space peeks. The status board shows every status as a column. Dropping a card on a column or choosing from its status menu saves that project at the revision shown, announces the move, offers the editor's folder move when a destination matches, and on a conflict leaves the card where it was with an alert. X on a focused card or Shift-click selects it. Bulk change sets status or priority, or adds or removes one category or tag, saves each selected project separately, counts the results and names every project not saved. It never offers a folder move.
4. Open a project by click or keyboard. It opens as one scrolling page: the brief and next action (Markdown, rendered inert per ADR 0040), an amber strip of what needs the owner in this project, Areas, In work, then Up next, Triage and Ideas side by side. Areas lists each top-level epic with its done count and its open top-level work as chips, waiting work first, each with its stage in words, or with In work's words when an agent, session or person holds it. Choosing an area or a chip fills the panel beside it, where the add box files an idea in the Later lane or planned work in Next, under the chosen area or with no parent. A conflict keeps the typed text until **Reload work**. In work lists work in progress with its agent or person, linked sessions, when the agent was last heard from and its agent tasks as a bar and a count, such as "2 of 5 agent tasks done, 1 blocked". A chip's panel always lists the owner's own subtasks and the same count. Triage holds agent ideas with Accept and Dismiss. Up next reorders by drag or by keyboard-operable up and down buttons. Amber marks only work waiting on a person, and blocked work is red-brown with the word Blocked. Links open Docs, All work (Board, Roadmap, Table and Hierarchy), History, and Details and locations, and a More link opens Plan and Tools & runs. Plan compares areas across Ideas, Planned, In work and Done. A choice on the page is part of Back, and Escape clears it before going Back to the control that opened the project. View and filters last for the session only. **Show agent work** is one switch for the whole app, off at every launch and kept until Hub closes, on the project page, All work, All work across projects and the control room, and in the palette. With it on, agent tasks show in those places marked "Agent task · name", and palette title search finds them. Now, Next up, Ready to dispatch, Areas, the header count and the Projects table never list them. An exact key in the palette opens an agent task either way. See ADRs 0027 and 0044.

5. New project accepts a title alone. Edit from Details, then save or cancel. Saving clears filters and puts the project first. A conflict keeps the editor open. Change history displays the latest revision first.
6. Preview a manual cover, replace it or return to initials or the original sample illustration. Cancel leaves saved data unchanged. Missing images must not prevent opening details.
7. In Linked locations, add folders or Git roots. Check availability on open, focus, refresh and every 30 seconds while details are open. Preserve missing links. Show both paths before relinking and confirm before detaching. Desktop Project locations shows disk space and status suggestions. Move offers the linked folder, target and resulting path. Declining retains the saved status. Require a native cancel-first prompt to move files.
8. Named launches appear after linking a location. Add a local check or import JSON. Show origin and arguments, preview resolved effects in a native confirmation, default to cancel and show exit results in history. The browser demo has no run action.
9. Items show keys such as PS-12 on cards, the inspector, All work and the project page. Search accepts a full key, including one under an earlier prefix. The inspector copies a branch name that starts with the key. A card with a linked harness session shows its harness and reported state, amber only for a reported wait, and the inspector shows the session read-only with why it is linked and where to answer it. Board rows can group items by holder: people, agents, harness sessions and unassigned. Work has a shared selection across Board, Roadmap, Table and Hierarchy. The inspector has keyboard-operable stage and lane selectors, dependency links, assignment details, claim controls and activity. Reload work recovers the current worker after a conflict.
10. Knowledge searches current project documents and displays source revisions, activity and earlier versions. Evidence and source text always render literally.
11. Revisit queue includes all projects, shows the ordering reason and opens project details. Snoozing persists a new calendar date and reorders the queue.
12. Draft a brief or next action starts with nothing selected. Preview exactly the approved excerpts, show simulated pricing and review the cited proposal. Reject without editing the project. Saving checks the original project revision.
13. Agents shows named CLI and MCP grants, remembered desktop apps with their setup for the Claude desktop app, Codex and Claude Code (ADR 0038), scope, expiry, individual and global revocation, running actions and 100 recent outcomes. Require native confirmation before copying a grant. Refresh the portfolio after agent edits when other views close. Agents has Access, Sessions and Sources tabs, and the tab is part of Back. Harness sessions are off by default. Sources shows the port, the reported Agent Lookout version and read time or why nothing is shown, Read now, a card per remote machine with its state, detail and advice, what each harness reports for Working and idle, Needs you and Quiet for with the reason for each No or Partly, link rule counts and manual links with Remove. Sessions lists Needs you by longest wait, then working sessions quiet ten minutes or more from sources that cannot report waits, labelled as such, then a table grouped by project, harness, machine or status with unlinked and stale sessions last. Details offer Open item, Unlink for manual links, a project and issue picker for unlinked sessions and Create project…, which prefills only the title and links the session by hand. A session waiting on the owner is a Needs you row that opens Sessions. On the project page, a linked session is listed under In work, amber only for a reported wait.
14. Desktop Settings › Backup reports success or failure. See README for offline restore into a new directory.

15. Ideas resumes independent conversations, offers reusable category prompts and compares alternatives. Preview and edit the proposed work before promotion. Cancel writes nothing. A promoted thread and its project link to each other.
16. Workflows presents immutable versions of written skills and workflows. Show the pinned skill version, human gates and expected evidence for each step. Project workflow opens the original version.

17. Discover opens a bounded review. Choose one candidate, optionally accept a suggested category and preview a cover. Confirm one import at a time. Close discards outstanding choices.
18. Git and GitHub offers separately approved offline comparison and public repository refresh. Show the last successful retrieval time even after network errors.

Use headings, labeled search, pressed states, text alongside status colors, visible focus and native modal behavior. Keep the title readable without artwork. Narrow layouts collapse to one column. Test at 360 CSS pixels and Windows high DPI. Check keyboard order and screen reader announcements manually before release.

## Owner workflow screens

Agreed with the owner on 20 December 2026 from a clickable mockup (B56, [ADR 0044](docs/adr/0044-owner-workflow.md)). B58 built the header, Now and the project page on data that exists today, and B59 the two tiers, as the shipped shell above describes. The Verify and Decide pages are not built. The test for every screen: after days away, one glance shows what needs the owner, what is moving and what landed.

**What still waits.** Until these rows land, today's data stands in, and controls that would do nothing are left out:

- B60: Review stands in for Decide and Verify, so Needs you has no Decide or Verify filter, and a row opens Requests, today's list with keys, instead of its own request page.
- B61: Verify rows have no before and after images.
- B62: the map is titled Areas and shows open work, Landed this week lists top-level work closed in the last seven days, and the Projects table counts top-level work done instead of requirements verified.
- B63: there is no review setting button.
- B64: Triage holds agent ideas with Accept and Dismiss, dropped notes stay their own kind under the Handoff filter, and there is no Report bug or Add requirement.

The header also has a More menu, which the mockup did not, so that the screens below stay reachable until the owner decides to keep or remove each.

**Navigation.** The header holds Now, Projects, search (Ctrl K or Cmd K), a count of agents working that opens Moving, and Settings. There is no sidebar; the palette switches projects. Settings, editors and confirmations stay dialogs. Back, Escape and focus return work as in the shipped shell.

**Now** is the home screen. A line under the title sums up the situation: how many things need the owner, how many agents are working and any lapsed claim, and how many requirements landed this week.

- **Needs you** lists Decide, Verify, Approve and Triage items across projects, with a filter for each kind and a count on it. Each row shows the kind, the question or title, key, project, one line of context, who raised it and how long ago. Verify rows show small before and after thumbnails. A row opens its request page. The inbox keys stay: j and k move, Enter opens.
- **Landed this week** lists requirements verified in the last seven days and who verified them.
- **Agents** counts work by state (working, waiting on you, quiet, claim lapsed) and holds Pause all agents. Access, sessions and sources move to Settings.
- **Moving** is a table of the owner's issues that agents hold: the work, project, agent and session, agent tasks done out of total, when the agent was last heard from, and a state in words. Amber marks only Waiting on you.
- **Projects** is a table of open projects: name with key, category and status; requirements verified out of total; how many items need the owner; agents; and the next item, or the revisit date for a paused project. Filters for Open and Completed, and New project. The Projects link in the header goes here.

**Project page** is one scrolling page instead of tabs.

- A breadcrumb back to Now, then the title, key, status, the review setting as a button, and Report bug, Add idea and Add requirement. The brief sits under the title.
- An amber strip lists what needs the owner in this project, each a link.
- **Requirements** shows each capability as a row of requirement chips. A chip shows the key, the status in words and the title; a dropped one is struck through and a proposed one has a dashed border. A summary line counts each status. Choosing a chip fills the detail panel beside it: statement, acceptance criteria marked met or not, the work that delivers it with each stage, how it was verified, and Open Verify for a delivered requirement or Accept and Drop for a proposed one. Until B62, rows are areas and show their open work.
- **In work** lists the owner's issues in progress with the requirement each delivers, the agent, last heard, agent tasks as a bar and a count, and a state. Show agent work reveals each issue's agent tasks, marked "Agent task · name", with their stage; a task in Review reads In review, not amber, since it waits on nobody. It is off by default.
- **Up next**, **Triage** (Accept, Merge, Park and Drop for a bug; Accept, Edit and Drop for a proposed requirement) and **Ideas** sit side by side.
- Links at the bottom open Docs, All work (today's board, roadmap, table and hierarchy), History, and Details and locations.

**Verify request** shows the kind, title, key, the requirement it delivers, who raised it, when, and the owner's estimated time. The evidence panel compares before and after images with a slider or side by side, says where the images came from and when Hub removes them, and offers Keep images. Other evidence lists test results, pull request checks read from GitHub with their age, skipped checks and remaining risk. A side panel lists what changed, how to test, what to expect and where the build is. The answer is Pass, Pass with follow-ups (one follow-up per line) or Fail (what went wrong, plus a photo or screenshot). A confirmation names what happens next, and a banner reports it with Undo and a link back to Now.

**Decide request** shows the question, key, project, who raised it, when, and what it blocks. It explains why the owner is needed, then lists the options as large choices, each with the case for and against and the effort. The agent's recommendation is labelled but not selected. A line says what happens if the owner does not answer. The answer panel takes an optional reason, saved with the decision, and offers Answer and unblock or Ask a question back. A banner names the decision's key, with Undo and a link back to Now. Earlier decisions and the related requirement are listed alongside.

**Where today's screens go.**

| Today | In the agreed design |
|---|---|
| Portfolio grid, card densities, status board, built-in and saved views, filter menus | The Projects table on Now, with search and Open or Completed |
| Sidebar | Removed. The palette switches projects |
| Inbox page | Needs you on Now |
| Agents: Control room | Moving and Agents on Now |
| Agents: Access, Sessions, Sources | Settings |
| Issues across projects | All work, from Projects or the palette |
| Project tabs: Focus, Plan, Work, Knowledge, Tools & runs, Details | One project page, with All work, Docs and Details as links |
| Revisit queue | Revisit dates in the Projects table |
| Discover, watched folders | Settings |
| Ideas page, Workflows, Tools & runs, Evaluation, Team, Draft a brief | A More menu until the owner decides to keep or remove each |

The rules of the shipped shell still hold: amber only for something waiting on a person, text alongside every colour, visible focus, native confirmations for gated actions, inert rendering of agent text, and a one-column layout at 360 pixels.

## Planned work

| Surface | Primary action | Recovery |
|---|---|---|
| Portfolio | Review reference history. | Show missing drive without losing project. Offer relink and undo for metadata changes. |
| Resume | Show last brief, next step, blockers, decisions and revisit reason. | Label machine drafts with sources. Preserve previous brief on rejection. |
| Launch and pipelines | Inspect inputs, permissions, cost and expected outputs. | Default to cancel. Distinguish partial effects from retryable failures. |
| Recovery | Review backup age, integrity and export destinations. | Show dry-run conflicts and external references before switching profiles. |
| Portfolio table and cards (ADR 0031) | See next action, open work, agents, location health and why a project needs attention. Peek with Space. | Bulk changes report conflicts per project. Saved views drop retired definitions visibly. |
| Sessions and Sources (ADR 0030) | See every harness session, what it waits on and how it links. | Off, absent or invalid sources say why. Hub never answers a session. |
| Inbox (ADR 0032) | Decide approvals, reviews, handoffs and revisits from one list. | Approve opens a cancel-first native confirmation. Expired and revoked requests say so. |
| Control room (ADR 0033) | Dispatch ready items to agents and see who is working, waiting or failed. | Pause stops agent writes until resumed. Take over claims for the owner. |

Network and provider failures stay local to the requesting feature. Never block navigation behind account setup, show fabricated progress or offer an inert control as a working action.

## Project operations

Tools exposes quarantine, validation evidence and activation. Runs shows bound inputs before approval, checkpoints, failed dependencies, cancellation and recovery. Evaluation compares two versions with failed examples. Team shows scoped grants, remaining budget, handoff, override, revocation and owner-only issue creation with a chronological audit.

## Collection controls

The header opens Now, Projects, the command palette, Settings and More. All work across projects, opened from Projects on Now or from the palette, filters a projection of project work and reuses the editor and inspector. Settings separates catalog definitions from device-specific providers and watches. Discovery keeps selections separate from draft assignments. A folder checkbox selects descendant projects for editing and import and a mixed box indicates partial selection. Use the row menu or Bulk actions to correct boundaries, exclude branches or undo. Review only checked projects, including checked matches outside the current search. Provider suggestions are optional, reviewed and never move files.

The project page keeps Back and the breadcrumb at the top. Its artwork is in Details and locations. Escape returns to the previous page when focus is not in a field. **Tools & runs** groups the local tool registry, workflows, evaluation and team controls. Contextual help appears on hover or focus. Escape dismisses focused help or the chosen area or work on the project page before going Back. Keep consequences and confirmation prompts visible.

**Show linked** reveals existing projects and their contents in both search and the tree. They cannot be imported again. A newly identified nested project stays visible when its linked parent is hidden.
