# Delivery gates

| Phase | Scope | Exit evidence |
|---|---|---|
| 0 · Foundation | F01–F06 | Review contracts and PR, run CI on Linux and Windows and produce an unsigned Windows package. Record outstanding manual Windows checks before distribution. |
| 1 · Catalog | C01–C06 | Create and resume a folderless project, relink a missing drive, filter and recover from backup. |
| 2 · Work | W01–W05 | Track one real feature through dependencies, claim, review and revisit, including simultaneous writers. |
| 3 · Interfaces | A01–A04 | Exercise CLI, MCP and agent skills against the same policies. Show that everything works without a key, and that AI help is opt-in and limited. |
| 4 · Ideas | I01–I02, P01 | Promote a conversation into linked work and a reproducible written workflow. |
| 5 · Discovery | D01–D03 | Review a synthetic mixed tree and GitHub sync without mutations to source. |
| 8 · Intelligence | O01 | Demonstrate bounded orchestration with owner override, review and audit. |

S01–S03 apply throughout. Keep specs, ADRs and backlog in Git through Phase 3. Once the tracker and AI interfaces pass their gates, import stable IDs, verify issue counts, links and exports, then manage daily work in Project Hub. Retain versioned specs and periodic portable snapshots in Git without personal data.

## Direction after Phase 8

Plan and implement in an external harness. Use Project Hub to own issues, evidence and review. Expose applications as generic approved shortcuts. Restrict live inference to Hub organization and previews. Git monitoring is read-only. Keep paid access optional and preserve offline workflows.

Syncing projects that the owner chooses, through a light server, is decided ([ADR 0090](docs/adr/0090-sync-through-a-light-server.md), B101 to B110). The server (B102) is online with a made-up project since 29 December 2026 (B107), and the app can use it (B106). No real project syncs before the security review in B108, and every other project stays local (S01).

[ADR 0044](docs/adr/0044-owner-workflow.md) sets out the owner workflow on top of this: requirements with computed status, agent subtasks under the owner's work, typed requests and review settings. The two tiers, typed requests, pictures, requirements, review settings, docs from linked folders, pull request evidence, release notes and triage are built (B59 to B64, B66 to B68). So is one kind of idea (B65). B69, running this repository's open work in Hub, is its acceptance test.
