# Project Hub feedback from AircraftMX integration

21 December 2026 · Follow-up to [Fable’s coordination reply](coordination-reply-2026-12-21.md) · Hub source checked at `e30a637`.

## 1. Keep shared files reserved through integration

AI-10 (187b2158-4a94-5234-a8d3-e6c2712c8162) and AI-11 (4ae719ae-c9ca-5e16-ada6-d2f76769e220) both change `vite.config.ts`. AI-10 went to Review at r186 and released its lease at r187. Review later found that a production build could still contain excluded image data. AI-10 went back to To do at r210. The worker reclaimed it at r213. I recorded the owner's hold on AI-11 at r216.

The current [dependency check](../packages/core/work.ts#L24) lets a dependent start at Review. A note cannot enforce an owner hold. I did not attempt to claim AI-11.

**Owner decision** — I agree with Done as the default for both new and previously recorded dependencies. A retest may explicitly opt into Review for a named candidate. B52 governs when a dependent can start. A handoff transfers responsibility separately. The decision covers dependency readiness.

**Recommended test** — In a fixture, give two issues the same writable file, submit the first for review and release its lease. A shared writer must remain blocked through review and rework. Allow an independent read-only retest to start at Review when explicitly configured. Keep the write reservation through acceptance or explicit release. Make a manual hold visible in list and inspect and reject claims until that hold is lifted. On upgrade, flag already active dependents whose prerequisites are still in Review so the coordinator can reconcile them without losing work.

**Current example** — AI-10 returned to Review at r222 on 8c1941c and the worker released at r223. Its corrections passed the coordinator’s checks against a3f016e. The AI-11 hold still applies.

## 2. Check the MCP schema after upgrades

The running Codex session shows session attribution, but its advertised tool inputs lack both `project(since)` and `inspect(before)`. The checked-out [service client](../apps/service/client.ts#L52) documents both and the [contract](../packages/contracts/clients.ts#L79) defines them. The session can read the current standard. That alone does not establish which client schema it has. This looks like a connector version or schema refresh issue. The evidence does not establish which one.

**Verified on this Mac** — I launched the installed Project Hub 0.19.0 client and a fresh build of e30a637 in separate processes with no grant. Both advertised `project.since` and `inspect.before` in MCP `tools/list`. This answers the schema question in the reply. I did not exercise live authenticated pagination through those processes. This existing Codex connection advertises neither argument.

**Recommended test** — Compare read results from an existing connection and a fresh connection after upgrade. Assert that both arguments work, including pagination. Surface the active client version and a reconnect warning when capabilities differ. Keep full relisting available for older connectors and whenever an incremental response lacks enough information to rule out scope changes. The current AircraftMX snapshot of 65 items takes three list calls.

## 3. Return a reviewed item to its worker in one operation

The coordinator had to comment, reconstruct the full issue for `edit`, move Review to To do, and separately resume the original Codex thread. The public worker name alone cannot identify that thread. A full edit is also unnecessary to accept an issue after integration.

**Recommended test** — A revision-checked request for corrections records a reason, reopens the same issue and identifies the prior worker session in one transaction. Preserve all other fields and history. Give the coordinator an explicit dispatch step or a clear undelivered state when the harness cannot resume the original session. Retrying the same operation should leave one note and one transition. A stage-only acceptance action should likewise preserve scope, parent, dependencies and assignees.
