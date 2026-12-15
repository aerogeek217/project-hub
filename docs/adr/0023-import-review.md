# 0023 · One-time collection review

B20, H08, H12–H13, S03. Supersedes the manual-scan persistence choice in ADR 0022. Manual imports use transient decisions. Existing device rules are retained and used for watched scans only. Saving an individual watch rule still requires native approval. No catalog schema change. Reverting to 0.16.0 restores the prior behavior of applying saved rules to manual scans.

The desktop owner checks each correction against the active scan and recomputes eligible IDs before accepting a batch. A single command can promote immediate children or group descendants. Explicit exclusions mask prior choices. Keep up to 100 correction snapshots per review. Discard them on a new scan, discard or a saved rule change. Undo only changes folder classification. It cannot reverse a committed import.

The renderer tracks draft assignments per candidate ID. Checkboxes scope edits and search filters the tree. The final paged list covers all eligible candidates, including unchecked and filtered projects. A separate import action still requires native approval, revalidation of folders and a single catalog transaction. No correction modifies source files, authorizes network calls or grants filesystem access.
