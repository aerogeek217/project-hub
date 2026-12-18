# Engineering backlog

Git is authoritative until the Phase 3 handover. Claim a task in a PR, cite its requirements and attach reproducible evidence. Keep IDs stable.

| Order | Work and dependency | Done when |
|---|---|---|
| B00 · merged #1 | Foundation F01–F06 | Read CI and PR evidence, confirm installer hash and track remaining manual tests in B01. |
| B01 · release gate | Windows QA after B00 | On clean Windows x64 standard account install, launch offline, check keyboard, DPI, Narrator, paths with spaces and non-ASCII, restart and uninstall. Verify profile retention and upgrade when a second build exists. Record OS build and hashes. |
| B02 · implemented | Recovery first, C06/S03 | Use a temporary profile, consistent snapshot and managed artifact, corrupt one byte and demonstrate rollback. Decide retention and migration policy in ADR. |
| B03 · implemented | Folderless creation and editing after B02, C01/C03 | Add versioned write command, normalized categories and tags, conflict checks and transactional status history. Verify offline restart with no paths. |
| B04 · implemented | Catalog UI after B03, C04 | C04 manual covers, category/tag/priority/status filters and portfolio search. Keyboard checks and 10k benchmark documented in ADR 0005. |
| B05 · implemented | References after B03, C02 | Resolve drive identity and missing references on Windows. Reject traversal and preserve external tree hashes. |
| B06 · implemented | Launch after B05, C05/S02 | Review manifest schema and adapter restrictions, test cancellation, stale approvals and named launches. |
| B07 · implemented | Work after B03, W01–W05 | Decide owner process and lease protocol. Prove atomic claim and dependency checks, then ship views, knowledge and queue. |
| B08 · implemented | Clients after B07, A01–A04 | Prove scoped cross-client writes, provider mock parity, privacy and budget tests before migrating this backlog. |
| B09 · implemented | Ideas and planning after B08 | Deliver I01–I02 and P01 with reversible previews. |
| B10 · implemented | Discovery after B05 and B09 | Deliver D01–D03 against adversarial fixtures. |
| B11 · implemented | Tools after B06 and B10 | Deliver T01–T02 and P02 with independent validation. |
| B12 · implemented | Execution after B11 | Deliver P03–P04 before O01. Require benchmark and revocation evidence. |
| B13 · implemented | Harness-first tracking and shortcuts | H01–H02 with scoped issue writes and per-launch approval. |
| B14 · implemented | Collection onboarding and housekeeping | H03–H05 with bounded watch, reviewed batches, remote comparison and opt-in API requests. |
| B15 · implemented | Catalog definitions and cross-project work | H06–H07, W01–W03 and C06. Verify legacy restoration, protected mappings and shared issue edits. |
| B16 · implemented | Folder selection and watch management | H08–H09, D01, S03. Preserve assignments across overlapping selections and cover review, skip linked matches before counting and roll back late conflicts. |
| B17 · implemented | Housekeeping settings | H10, H05, A03. Verify Windows protection, key lifecycle, request permissions, fake-provider metering and denial at cap. |
| B18 · implemented | Flexible project definitions and pickers | H06, H11, S03. Retire starter values safely and share keyboard label selection across creation and discovery. |
| B19 · implemented | Nested discovery | H08–H09, H12, D01, S03. Group project contents, allow manual exceptions and verify remembered decisions on each scan. |
| B20 · implemented | One-tree collection import | H08–H09, H12–H13, S03. Import only checked projects, preserve checks across corrections, undo and review the whole import even during startup polling. |
| B21 · implemented | Owner-confirmed folder moves | H14, C02, S03. Save destinations by status, show disk space, offer manual transfers and retain the catalog link after verification. |
| B22 · implemented | Project overview and discovery | H15, H13, D01. Verify the cover cannot block dismissal, linked visibility preserves selections and new nested projects, and keyboard users can reach help. |
| B23 · implemented | Trusted local agents | H16, A04, H01, S03. Verify full sessions across projects, standard issue scope, identity isolation, live activity, native approvals, expiry and revocation. |
| B24 · implemented | Project view and Focus tab | H17, H15, W01–W02. Open projects in place with Focus as the default tab. Verify area, stage and holder derivation on a synthetic project, Escape and focus return, 360 px layout and keyboard order. No migration. See ADR 0027. |
| B25 · proposed | Area drill-in, quick add and Plan tab after B24 | H17, W01, W03, H01. Verify scoped creation under the open area, Idea and Planned lanes, revision conflict recovery and agent creation through existing grants. |
| B26 · proposed | Agent suggestions and Next up order after B25 | H18, H01, W02. Verify accept, dismiss, replay and order on two clients, schema 15 snapshot, v14 restore and downgrade instructions. |
| B27 · proposed | External harness sessions after B24 and B28 | H19, S01–S03, O01. Poll Agent Lookout read-only per ADR 0028. Verify opt-in, key, ID-prefix and folder linking, manual links, quiet versus waiting, inert text, and malformed, oversized, slow and absent sources against a deterministic fake. No real harness or machine. |
| B28 · proposed | Short issue keys before B27 | H20, W01, H07, A04, S03. Verify stable numbering across restore and promotion, unique prefixes and aliases after rename, key search, scoped CLI and MCP resolution with identical not-found errors, snapshot, upgrade and v14 restore. See ADR 0029. |
