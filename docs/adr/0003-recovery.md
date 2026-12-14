# ADR 0003 · Recovery before mutation

Accepted for B02. Use Node's online SQLite backup API and immutable SHA-256-named files in the dedicated profile artifacts directory. Stage beside the destination. Publish a versioned manifest last and rename the directory. Inspect integrity, schema version and foreign keys. Refuse non-regular entries, unknown names and files above 512 MiB. This limit and synchronous hashing suit small local profiles only.

Restore into a new directory. Never replace an open profile. Keep the prior directory for rollback. Digests detect damage, not an adversary who can rewrite the manifest. Only restore trusted, private snapshots. Copy them to separate storage for disk loss protection. Never include external project trees, credentials or Chromium state.

Take a pre-migration copy of existing v1 files before schema changes. Use a transaction and reject unknown versions. Keep manual and migration backups until explicitly removed by the owner. Daily snapshots use UTC days. Retain them without automatic deletion until a configurable policy and verified off-device copies exist. Surface disk failures. Revisit quotas and streaming before large artifacts.
