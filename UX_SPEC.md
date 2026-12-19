# Interaction contract

## Shipped shell

Project Hub identifies the data source at the top of the page. Demo workspace starts with synthetic data and persists edits in browser storage. Local workspace uses the desktop catalog with no automatic sample import.

1. Open Projects. Loading resolves to a grid, a first-use empty explanation or a generic catalog error. Errors must never be replaced by samples.
2. Wide windows of 1100 pixels or more keep a project sidebar, grouped by status with each key and open-work count. The Project list button collapses it, and on narrow windows opens it as a drawer that Escape closes. Projects, Issues and Agents open as pages in the main pane under a breadcrumb (Projects, category, project). Back and Escape return to the previous page, restore its scroll and focus the control that opened it. The header counts sessions waiting on the owner and agents and sessions at work, and each count opens Agents. Ctrl+K or Cmd+K opens a command palette over projects, item keys and titles, and commands that match header and portfolio buttons. It never offers delete, move, launch or grant. Settings, editors and confirmations stay dialogs.
3. Use / to search all current fields. Match every word, ignoring case and diacritics. Combine one exact category, tag, priority and status. Status counts reflect search and other facets. Clear filters resets all constraints and focuses search. Grid and list share matching projects, detail selection and 24-item increments.
4. Open a project by click or keyboard. It opens on Focus, which shows the status, brief and next action, then one tile per area with a Done, In work and Planned bar, the current item and who holds it. A circle marks a person and a square marks an agent. Next up and Ideas sit beside the tiles. Amber marks only work waiting on a person, and its count appears beside the tabs. Open an area to list its items by bucket. Escape closes the area first. The add box files an idea in the Later lane or planned work in Next, under the open area or with no parent. A conflict keeps the typed text until **Reload work**. Plan compares areas across Ideas, Planned, In work and Done, and opening an item selects it in Work. Agent ideas show who suggested them with Accept and Dismiss. Next up reorders by drag or by keyboard-operable up and down buttons. Work, Knowledge, Tools & runs and Details hold the rest. Details shows the preview, category, status and brief. Close with Escape or the close button and return to the triggering card. View and filters last for the session only. See ADR 0027.

5. New project accepts a title alone. Edit from Details, then save or cancel. Saving clears filters and puts the project first. A conflict keeps the editor open. Change history displays the latest revision first.
6. Preview a manual cover, replace it or return to initials or the original sample illustration. Cancel leaves saved data unchanged. Missing images must not prevent opening details.
7. In Linked locations, add folders or Git roots. Check availability on open, focus, refresh and every 30 seconds while details are open. Preserve missing links. Show both paths before relinking and confirm before detaching. Desktop Project locations shows disk space and status suggestions. Move offers the linked folder, target and resulting path. Declining retains the saved status. Require a native cancel-first prompt to move files.
8. Named launches appear after linking a location. Add a local check or import JSON. Show origin and arguments, preview resolved effects in a native confirmation, default to cancel and show exit results in history. The browser demo has no run action.
9. Items show keys such as PS-12 on cards, the inspector, Issues and Focus. Search accepts a full key, including one under an earlier prefix. The inspector copies a branch name that starts with the key. A card with a linked harness session shows its harness and reported state, amber only for a reported wait, and the inspector shows the session read-only with why it is linked and where to answer it. Board rows can group items by holder: people, agents, harness sessions and unassigned. Work has a shared selection across Board, Roadmap, Table and Hierarchy. The inspector has keyboard-operable stage and lane selectors, dependency links, assignment details, claim controls and activity. Reload work recovers the current worker after a conflict.
10. Knowledge searches current project documents and displays source revisions, activity and earlier versions. Evidence and source text always render literally.
11. Revisit queue includes all projects, shows the ordering reason and opens project details. Snoozing persists a new calendar date and reorders the queue.
12. Draft a brief or next action starts with nothing selected. Preview exactly the approved excerpts, show simulated pricing and review the cited proposal. Reject without editing the project. Saving checks the original project revision.
13. Agents shows named CLI and MCP grants, scope, expiry, individual and global revocation, running actions and 100 recent outcomes. Require native confirmation before copying a grant. Refresh the portfolio after agent edits when other views close. Agents has Access, Sessions and Sources tabs, and the tab is part of Back. Harness sessions are off by default. Sources shows the port, the reported Agent Lookout version and read time or why nothing is shown, Read now, a card per remote machine with its state, detail and advice, what each harness reports for Working and idle, Needs you and Quiet for with the reason for each No or Partly, link rule counts and manual links with Remove. Sessions lists Needs you by longest wait, then working sessions quiet ten minutes or more from sources that cannot report waits, labelled as such, then a table grouped by project, harness, machine or status with unlinked and stale sessions last. Details offer Open item, Unlink for manual links, a project and issue picker for unlinked sessions and Create project…, which prefills only the title and links the session by hand. The waiting-on-you count opens Sessions. In Focus, a linked session holds its area and is listed under Sessions, amber only for a reported wait, with a pill beside the tabs.
14. Desktop Back up reports success or failure. See README for offline restore into a new directory.

15. Ideas resumes independent conversations, offers reusable category prompts and compares alternatives. Preview and edit the proposed work before promotion. Cancel writes nothing. A promoted thread and its project link to each other.
16. Workflows presents immutable versions of written skills and workflows. Show the pinned skill version, human gates and expected evidence for each step. Project workflow opens the original version.

17. Discover opens a bounded review. Choose one candidate, optionally accept a suggested category and preview a cover. Confirm one import at a time. Close discards outstanding choices.
18. Git and GitHub offers separately approved offline comparison and public repository refresh. Show the last successful retrieval time even after network errors.

Use headings, labeled search, pressed states, text alongside status colors, visible focus and native modal behavior. Keep the title readable without artwork. Narrow layouts collapse to one column. Test at 360 CSS pixels and Windows high DPI. Check keyboard order and screen reader announcements manually before release.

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

The header opens Issues, Agents, the command palette and Settings. Issues filters a projection of project work and reuses the editor and inspector. Settings separates catalog definitions from device-specific providers and watches. Discovery keeps selections separate from draft assignments. A folder checkbox selects descendant projects for editing and import and a mixed box indicates partial selection. Use the row menu or Bulk actions to correct boundaries, exclude branches or undo. Review only checked projects, including checked matches outside the current search. Provider suggestions are optional, reviewed and never move files.

The project page keeps Back, the breadcrumb and tabs above the artwork and within the viewport. Escape returns to the previous page when focus is not in a field. **Tools & runs** groups the local tool registry, workflows, evaluation and team controls. Contextual help appears on hover or focus. Escape dismisses focused help, an open area or the drawer before going Back. Keep consequences and confirmation prompts visible.

**Show linked** reveals existing projects and their contents in both search and the tree. They cannot be imported again. A newly identified nested project stays visible when its linked parent is hidden.
