---
name: hub-slice
description: Plan and implement a bounded Project Hub requirement with an offline acceptance test.
---
1. Read AGENTS.md, locate the backlog ID and its requirement. Identify the observable outcome, excluded work and data owner. Flag incompatible decisions before editing.
2. Write a failing synthetic Vitest example for core behavior or a Playwright scenario for an interaction. Exercise denial or offline behavior too. Reproduce the failure.
3. Change contracts first, adapters at composition roots and renderer last. For persistence add version and restore cases. Do not contact a real provider or discover user files.
4. Run focused tests then pnpm check from the root. Update specifications and ADRs when behavior or rationale changes.
5. Return requirement IDs, changed paths, commands with results, remaining platform checks and rollback instructions.
