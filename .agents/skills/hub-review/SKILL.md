---
name: hub-review
description: Review a Project Hub diff for trust boundaries, recovery, offline behavior and release evidence.
---
1. Identify the actual base and head. Read the sections of SECURITY.md and the acceptance rows that the change touches. Map each changed entry point to its data source, authority and effects.
2. Trace untrusted text, paths and IPC to their sinks. Check sender, schema, grant lifetime, redaction, failure behavior and whether cancellation is safe. Reject hidden network requirements.
3. Inspect dependency scripts, migration rollback and CI permissions. Run pnpm check on disposable fixtures. For desktop work inspect smoke results and distinguish packaged startup from installation.
4. Report findings ordered by impact with file, line, reproduction, requirement and fix. List verified commands and unresolved Windows evidence separately. Do not approve or publish automatically.
