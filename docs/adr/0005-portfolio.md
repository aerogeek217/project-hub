# ADR 0005 · Covers and finding a project

Accepted for B04 and C04. Keep the v2 snapshot envelope and add an optional cover digest. SQLite v3 adds a nullable column. Opening older profiles first makes a migration backup. Older binaries cannot open v3 or read new history records. Restore the pre-migration copy before downgrading.

## Covers

Let the owner choose a local PNG, JPEG or WebP file through the browser file picker. The sandboxed renderer inspects the signature and dimensions with image-size before decoding. Center crop to 960 × 480 on a neutral background and re-encode with canvas. This strips original metadata, bounds transferred pixels and deliberately discards the edges of tall images. There is no path grant, external file mutation, network lookup or automatic discovery.

Pass the normalized JPEG only on an explicit save. Main checks length, JPEG signature, dimensions and SHA-256. Publish the immutable artifact before committing its reference. Failure rolls back the project. A crash between publication and commit may leave an unreferenced blob. Keep old bytes for revision history and backup consistency. Defer garbage collection until reachability across snapshots is defined. Reuse a matching blob after verification. Read by current project ID and exact digest. Show initials when the image is unavailable. Never reuse missing or corrupt bytes in a new backup.

## Search and scale

Build a normalized in-memory string per project on snapshot changes. Match all whitespace-delimited tokens as literal substrings across current fields. Category, tag and priority use exact values. Status counts reflect the other constraints. This supports immediate offline cross-field search and partial words without extending the narrower FTS5 index. The cost is retaining a full snapshot including history. Load visible cards in groups of 24 and request image data separately.

The SQLite reader uses one statement with ordered child aggregates. On Linux Cloud with 10,000 synthetic projects and one revision per project, the initial snapshot fell from about 1,329 ms to 430 ms. In the latter run the index took 23 ms, median query time was 0.53 ms and p95 was 0.98 ms. Run `pnpm benchmark` for the current machine. These are observations, not thresholds. It measures in-memory SQLite and validated snapshot creation, then index construction and 100 warmed searches. Each search matches 500 projects. It excludes startup, rendering, IPC, disk and image decoding. Long histories still warrant a paged summary API and an off-main-thread owner before bulk discovery.
