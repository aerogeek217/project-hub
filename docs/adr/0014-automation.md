# ADR 0014 · Local graphs and evaluation

B12, P03–P04. Graphs are optional and opt-in when planning. A legacy assisted run cannot be automated. Every graph has 1–16 steps. Validate unique IDs, prerequisites, acyclic edges and direct typed bindings before persisting. Text is the source and all outputs except measurement counts are strings. Validation takes a tool count and recomputes it from that tool's input.

Approve the pinned graph and source once per scheduling pass. Dispatch independent pure steps in waves with concurrent artifact hashing and a single durable reservation and completion per wave. No external side effects exist. Never schedule a human decision automatically. Recheck stored revisions between waves. Stop requests can race checkpoints, so stale stops are allowed only against their specific run ID. A lost race can require reconciliation. Resume restores eligibility without starting a step. Never schedule a successful effect again. Bound retries to one attempt per eligible step per pass and 64 total attempts per run.

Compare two versions of a single local capability on the same host, in the same process. Replay a pinned deterministic six-case corpus and oracle five times. Persist scores, failed inputs, median and p95 microseconds, zero cost and fixture digest. Reject candidate activation after a regression. This short local smoke benchmark cannot predict end-to-end latency on another machine.

Schema 11 gates optional graph mode and evaluation records. Schema 10 records default to assisted runs and no comparisons. Retain the updated profile and recover a matching pre-migration snapshot for rollback.
