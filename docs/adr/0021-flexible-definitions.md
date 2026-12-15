# 0021 · Project status completion and priority order

B18, H06, H11. Supersedes the project mapping restriction of ADR 0018. Legacy keys remain valid for decoding events. Only current catalog choices can be assigned. Schema 14 converts v13 project mappings to a completion flag and introduces an append-only retirement list. Rank comes from list order. Preserve issue stage and type semantics.

For every removal the owner verifies the old ID and name and a surviving target. Apply project and explicit item changes as ordinary revisions in the same transaction as the definitions. Reject conflicting active leases and roll back the entire edit. Preserve earlier history and prevent ID reuse. The demo stores settings and projects together in one local storage write. For a downgrade keep the new profile aside and restore a pre-upgrade snapshot to a fresh profile with the matching older build.

Use Chromium customizable selects for single choices and an editable combobox with a top-layer list for multi-value labels. The picker keeps text input available for offline entry and renders at most 80 matching suggestions at once.
