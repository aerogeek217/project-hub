# Pipeline design

P01 stores ordered written instructions, human approval gates, expected evidence and pinned skill versions. See [ADR 0011](docs/adr/0011-planning.md). P02 adds one explicitly advanced step at a time. P03 adds scheduling only after isolated execution and recovery are proven. The supervised local subset is documented in [ADR 0013](docs/adr/0013-operations.md). The broader definition below describes the target design.

## Definition

Pin an immutable ID, semantic version, schema version, digest, owner, purpose, parameter schemas, skill references, limits and ordered steps. Editing creates a new version. Steps have unique IDs, kind, prerequisites, typed input bindings, output schemas, validation rules, optional pinned executor and human guidance. Example planning fragment follows.

```json
{
  "id":"cover-review","version":"1.0.0","schemaVersion":1,
  "steps":[
    {"id":"choose","kind":"human","needs":[],"outputs":{"image":"artifact"}},
    {"id":"measure","kind":"tool","executor":"example.inspect-image@1.0.0","needs":["choose"],"inputs":{"image":"choose.image"},"outputs":{"width":"integer"}},
    {"id":"check","kind":"validation","needs":["measure"],"inputs":{"width":"measure.width"},"rule":"positive"},
    {"id":"accept","kind":"human","needs":["check"],"instruction":"Review the proposed cover and record the decision."}
  ]
}
```

Inference drafts, agent tasks and external API calls are additional kinds with distinct grants and accounting. Prefer deterministic validation. Resolve every version and binding, check source types and ancestor visibility, reject cycles, missing required outputs and impossible budgets before launch. Pin resolved definitions for reproducibility.

## Run semantics

A run progresses from planned to running, waiting, succeeded, failed or cancelled. Each step moves from blocked to ready after validated prerequisites. Require approval where applicable, then record a running attempt before effects. Validate outputs before success. An invalid result fails and blocks descendants. Human rejection cancels the gated branch. A run succeeds only if every required step succeeds.

Store run ID, definition hash, actor, input hashes, tool/model versions, redacted parameters, grant reference, timestamps, elapsed time, usage, cost, intermediate artifact hashes and validation evidence for each attempt. Write durable checkpoints. On crash mark uncertain effects for human reconciliation. Never replay an ambiguous write. Retry only bounded idempotent work with the same effect key and valid permission. On cancellation stop scheduling, terminate workers, retain audit evidence and report partial side effects.

## Evaluation

Freeze input corpus, machine profile, seeds where supported, validators and baseline versions. Compare correctness first, then latency distribution, cost per valid result and failure rate over repeated trials. Separate human ratings from machine assertions. Block promotion on a safety failure or breached declared threshold. Keep failing examples for regression tests.

## Implemented graph profile

Use Graph JSON in Parallel review. Each step has id, kind, needs and input. Source is spelled source. Each other input must name a direct prerequisite. Supported kinds are inference, agent, api, human, tool and validation. The selected tool version applies to every measurement. See [ADR 0014](docs/adr/0014-automation.md) for scheduling, retry and evaluation rules.
