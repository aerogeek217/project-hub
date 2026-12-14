# ADR 0004 · Revisioned local writes

Accepted for B03. Keep the desktop owner in Electron main. The renderer submits a complete field set and the revision that the editor loaded. A single immediate SQLite transaction compares the revision, updates the current row, replaces memberships, updates search via triggers and appends the previous and new state. A failed history write aborts the entire change. Store canonical request content alongside the unique request ID to resolve uncertain retries. Full copies cost space, acceptable for short personal catalogs. Reassess before bulk imports.

Labels are normalized by kind and name, and membership order is explicit. Editing a name changes that project's assignment only. A global taxonomy rename affecting unrelated projects needs separate consent. Dates have calendar precision. Actors are Owner or Migration, assigned by the trusted core.

Use version 2 for both the snapshot contract and SQLite schema in this release. They can advance separately later. The initial v1 projection has no consumers outside the workspace. Update the Node CI assertion along with the UI. The browser is a demonstration with origin-local storage, without desktop transaction guarantees. No renderer supplies paths, SQL, timestamps or history.
