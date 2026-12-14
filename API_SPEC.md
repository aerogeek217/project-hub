# Local API

## Implemented v1

The only business operation is portfolio.list. It takes no input and returns a complete snapshot. Contract source is packages/contracts/index.ts. Desktop rows sort by title then ID. Demo order is curated. No listener, write API, external agent or provider exists.

```json
{"version":1,"projects":[{"id":"p1","title":"Radio","category":"Electronics","status":"Active","brief":"Test reception"}]}
```

| Transport | Call and trust | Failure |
|---|---|---|
| Desktop | window.portfolio.list() returns Promise of Snapshot. Preload invokes portfolio:list. Main checks zero arguments, main frame identity and exact bundled page URL. | Unexpected caller or invalid data rejects. Renderer shows generic failure. Startup errors exit nonzero. |
| Node | After build, node dist/service.cjs [databasePath] outputs one JSON line and exits 0. Path is trusted operator input. Omit for memory. | Opening may initialize a file. Unsupported schema, storage and validation errors exit nonzero with diagnostics on stderr. Do not expose diagnostics to agents. |
| Browser | HTTP page without bridge reads the six synthetic rows and validates the same snapshot. | Invalid bridge responses never fall back to demo. |

No pagination or remote authentication. Projects cannot be edited through any of these surfaces. Do not pass discovered database paths to the service.

## Proposed v2 protocol

Version operation envelopes independently from SQLite. Require requestId, operation, schemaVersion, validated payload and authenticated caller context derived from transport. Mutations also require idempotencyKey and expectedRevision. Persist a hash of canonical input and result atomically with the write. Replaying identical input returns the prior result. Reusing a key with different input conflicts. Reject unknown fields and unsupported versions. Limit payloads, page sizes and deadlines before allocating work.

| Family | Planned operations | Gate |
|---|---|---|
| projects | list with opaque cursor, get, create, updateStatus, attachReference | Project read or write scope. Reference changes require owner intent. |
| work | claim, report, review, handoff, release | In one transaction check revision and active lease, write event and revision. Return conflict to losing worker. |
| knowledge and ideas | search, draft, promote | Filter before retrieval. Preview changes before committing. |
| inference | estimate, submit, cancel | Context approval, configured provider and reserved budget. |
| tools and pipelines | inspect, plan, approve, run, cancel | Only authenticated human UI issues execution approval. CLI and MCP cannot mint their own grants. |

Map invalid input, unsupported version, forbidden, missing, conflict, busy, budget exceeded and internal errors to stable codes with safe message, requestId and retryable flag. Only retry transient reads or idempotent requests. Publish CLI exit-code and MCP error mappings and run the same conformance suite before A04. Prefer local stdio. Any network API needs a new threat review.
