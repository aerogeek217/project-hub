# Interaction contract

## Shipped shell

Project Hub identifies the data source at the top of the page. Demo workspace starts with synthetic data and persists edits in browser storage. Local workspace uses the desktop catalog with no automatic sample import.

1. Open Projects. Loading resolves to a grid, a first-use empty explanation or a generic catalog error. Errors must never be replaced by samples.
2. Search title, brief, next action, categories or tags using a case-insensitive substring. Whitespace around the query is ignored. One status filter applies at a time. Counts represent the full workspace. Switch grid/list without losing filters. Clear filters resets search and status together.
3. Open a project by click or keyboard. Read the preview, category, status and brief. Close with Escape or the close button and return to the triggering card. View and filters last for the session only.

4. New project accepts a title alone. Edit from details, then save or cancel. Saving clears filters and puts the project first. A conflict keeps the editor open. Change history displays the latest revision first.
5. Desktop Back up reports success or failure. See README for offline restore into a new directory.

Use headings, labeled search, pressed states, text alongside status colors, visible focus and native modal behavior. Keep the title readable without artwork. Narrow layouts collapse to one column. Test at 360 CSS pixels and Windows high DPI. Check keyboard order and screen reader announcements manually before release.

## Planned work

| Surface | Primary action | Recovery |
|---|---|---|
| Portfolio | Attach references and choose cover later. | Show missing drive without losing project. Offer relink and undo for metadata changes. |
| Resume | Show last brief, next step, blockers, decisions and revisit reason. | Label machine drafts with sources. Preserve previous brief on rejection. |
| Work | Switch board, hierarchy and table on one selection. | Explain claim conflicts and reload current worker. Provide non-drag keyboard alternative. |
| Ideas | Start freeform or from template and compare proposals. | Preview extraction and keep source conversation after promotion. |
| Launch and pipelines | Inspect inputs, permissions, cost and expected outputs. | Default to cancel. Distinguish partial effects from retryable failures. |
| Recovery | Review backup age, integrity and export destinations. | Show dry-run conflicts and external references before switching profiles. |

Network and provider failures stay local to the requesting feature. Never block navigation behind account setup, show fabricated progress or offer an inert control as a working action.
