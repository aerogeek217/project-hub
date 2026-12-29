# ADR 0012 · Reviewed discovery

The part about watched folders was withdrawn on 27 December 2026 (B204, [ADR 0203](0203-hub-leaves-folders-alone.md)). The rest holds.

Accepted for B10, D01–D03. Source directories can contain code, malicious names and untrusted instructions. Project Hub owns only the catalog and managed covers.

## Local review

A separate worker walks directory entries breadth first. Stop after five levels, 500 directories, 5,000 entries, 100 candidates or 20 seconds. Timeouts discard the result. Skip dot entries except Git detection, common generated trees, detected links, device changes and repeated directory identities. Recognize project markers by name and ordinary Git metadata shape. Keep a directory as one candidate even if several markers match. Multiple independent copies are separate matches. Never read manifests as instructions.

Use one bounded review list rather than a bulk import cursor. Discard on close or rescan and reject IDs after ten minutes. Filter existing paths and identities using a projection of link columns. Recheck location and duplicate keys on import, with the latter under BEGIN IMMEDIATE. Persist a new project and attachment as two revisions in one transaction. A bad cover rolls back catalog changes. Existing managed artifacts can outlive a failed write. Never update an existing project or replace a manual cover from discovery.

A local nearest-neighbor classifier compares only known marker types with a tiny labeled sample set. Suggestions require a second action to fill the editable category. No inference credentials, file contents or filenames are needed.

Rank up to eight adjacent images by cover name, screenshot, render and other image, then by name. Treat every image in a detected CAD or 3D candidate as a render. Obtain native approval for renders. Decode only the selected raster in the renderer with the existing cover limits. No CAD program runs. An invalid preview keeps the previous selection.

## Repository data

Local status requires confirmation for a linked Git directory. Compare raw bytes to a SHA-1 v2 index and reconstruct its tree against a loose HEAD commit. Only names from directory iteration determine working file paths. Never load hooks, filters, configuration or alternates. Bound comparison to 5,000 entries, 8 MiB per working file and 32 MiB in total. Ignore rules, CRLF conversion and executable-bit-only edits are outside this comparison. Packed objects, missing refs, submodules, sparse or unsupported indexes and excessive inputs can produce Unknown. This is a conservative content check, not a substitute for Git before committing.

Link one public GitHub repository per project by entering owner/name. Every refresh requires separate native consent for the exact target. Use an anonymous GET to the fixed GitHub API origin with redirects forbidden, ten-second timeout and 128 KiB decoded body cap. Reject mismatched or private records. Store only the repository, default branch, open issue and PR total, stars and local retrieval time. Unlink appends a tombstone. Failure leaves the previous cache intact. No remote mutation, background refresh, credential storage or private repository support.

Schema 9 gates the new project history event. Back up earlier profiles before migration. Keep updated data and restore the pre-upgrade snapshot with the previous build to roll back.

B67 (ADR 0044, "B67 notes") supersedes part of this for reading pull requests and their checks, and for nothing else. There, one native yes per project and repository covers later reads, instead of a separate one for each. Those reads can start when the owner opens a check or an issue, without a button. Private repositories can be linked there too, and are read with a key the owner makes and Hub keeps sealed, one for each account. The rest stands: GETs to the fixed GitHub API origin, without a key for public repositories, redirects forbidden, no remote change and no timer. The body cap there is larger, up to 4 MiB for a list. What this decision describes is unchanged: linking a public repository and refreshing its statistics stays anonymous, refuses private ones and asks every time.
