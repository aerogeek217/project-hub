# Delivery gates

| Phase | Scope | Exit evidence |
|---|---|---|
| 0 · Foundation | F01–F07 | Review contracts and PR, run CI on Linux, Windows and macOS and produce unsigned Windows and macOS packages. Record outstanding manual Windows and macOS checks before distribution. |
| 1 · Catalog | C01–C06 | Create and resume a folderless project, relink a missing drive, filter, launch with consent and recover from backup. |
| 2 · Work | W01–W05 | Track one real feature through dependencies, claim, review and revisit, including simultaneous writers. |
| 3 · Interfaces | A01–A04 | Exercise CLI, MCP and agent skills against the same policies. Demonstrate credential-free fallback and bounded opt-in inference. |
| 4 · Ideas | I01–I02, P01 | Promote a conversation into linked work and a reproducible written workflow. |
| 5 · Discovery | D01–D03 | Review a synthetic mixed tree and GitHub sync without mutations to source. |
| 6 · Assistance | T01–T02, P02 | Validate tool versions and supervise a run with explicit approvals and evidence. |
| 7 · Automation | P03–P04 | Resume a failed DAG safely and detect a deliberate regression. |
| 8 · Intelligence | O01 | Demonstrate bounded orchestration with owner override, review and audit. |

S01–S03 apply throughout. Keep specs, ADRs and backlog in Git through Phase 3. Once the tracker and AI interfaces pass their gates, import stable IDs, verify issue counts, links and exports, then manage daily work in Project Hub. Retain versioned specs and periodic portable snapshots in Git without personal data.

## Direction after Phase 8

Plan and implement in an external harness. Use Project Hub to own issues, evidence and review. Expose applications as generic approved shortcuts. Restrict live inference to Hub organization and previews. Git monitoring is read-only. Keep paid access optional and preserve offline workflows.

[ADR 0044](docs/adr/0044-owner-workflow.md) sets out the owner workflow on top of this: requirements with computed status, agent work kept beneath the owner's, typed requests and review settings. The two tiers, typed requests, pictures, requirements, pull request evidence and docs from linked folders are built (B59, B60, B61, B62, B66, B67). Review settings (B63), triage (B64), one kind of idea (B65) and release notes (B68) follow. B69, running this repository in Hub, is its acceptance test.
