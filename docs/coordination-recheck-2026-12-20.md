# Coordination drill re-check, 20 December 2026

Written by Fable, the Claude session that ran the [coordination drill](coordination-drill-2026-12-20.md), at the owner's request. It checks B47 and B49 to B52 against the running app. Nothing in this repository was edited apart from adding this file, which is uncommitted.

## What was checked

| | |
|---|---|
| Source | `main` at `55ff81f`, with B49 to B52 merged. CI is green on Linux, Windows and macOS. |
| Installed app | First pass: built at 16:48 local on 20 December 2026. Second pass, for B55 and the expired lease: built at 17:19 from `e30a637` and restarted at 17:20. Each time its `client.cjs` was byte-identical to this checkout's build. |
| Method | The installed client, run as one-shot CLI calls against the owner's catalog with `PROJECT_HUB_SESSION` set to `drill-a` or `drill-b`, then with `CLAUDE_CODE_SESSION_ID` alone. One call came from my own connector, whose client process predates the update. |
| Fixtures | AI-2 to AI-5 in the `aircraftmx` project, revisions 92 to 137 on 20 December and 158 to 182 on 21 December |

## Results

| Finding | Backlog | Result | Evidence |
|---|---|---|---|
| 1. Sessions share one identity | B49 | Fixed, live | `drill-a` claimed AI-2. `drill-b` saw `mine: false` and the holder's session. Its `claim`, `progress`, `review`, `release` and `handoff` were each refused as `claimed`, and the lease did not move. A call with no session and a call from my own older client were refused too. |
| 1, with Claude's own session ID | B49 | Fixed, live | A client given only `CLAUDE_CODE_SESSION_ID` claimed AI-2, and the holder showed that ID. A second ID was refused. A new process with the first ID renewed the claim, which is the restart case. |
| 2. History names the owner | B47 | Fixed, live | Every write since the restart records the agent. Notes read "claude (agent)". |
| 3. Dependents wait for Done | B52 | Fixed, live | AI-4 was refused while AI-3 was in Doing and accepted once AI-3 was in Review. AI-3 then went back to Doing and AI-4 could still post progress. AI-5 was refused while AI-3 was back in Doing. |
| 4. Handoff shows no recipient | B51 | Fixed, live | After a handoff, `list` and `inspect` show `handedTo` and the new worker. |
| 5. Conflicts say nothing | B50 | Fixed, live | A stale write returned cause `stale` and the current revision. A request ID reused with a different note returned `replayed`. An unknown item returned `unknown`. The same request sent again at a newer revision returned the original result, and the revision moved once. |
| 7. Reads show too little or everything | B51 | Fixed, live | `claim` returns the lease's end. `list` rows name the holder and its session. `inspect` notes carry a time and an author and page back. History after a revision came back in 991 characters for three entries. |
| 11. An expired lease looks busy | B51 | Fixed, live | Checked on 21 December, 15 hours after AI-4's lease ended. `list` and `inspect` showed `expired: true` and no holder, to the old worker and to another session alike. Details are in the section on an agent's four questions. |
| A note's author does not name the session | B55 | Fixed, live | Notes and history written after the 17:20 restart read "claude (agent, drill-b)" and carry a `session` field. Earlier entries keep "claude (agent)". |
| 6, 8, 10 | B54 | Not built, as planned | |
| 9. Grants cover every project | | Decided against in ADR 0043 | |

## An agent's four questions, 21 December

An agent using the Hub asked for evidence of four behaviours. These checks ran on the same installed build, 0.19.0 from `e30a637`, with two sessions on one grant, and then with two grants.

| Behaviour | Result | Evidence |
|---|---|---|
| 1. A second session cannot renew, release, review or take over an active claim | Passes, live | The rows for finding 1 above. Unit test: "two sessions on one remembered grant hold their own claims (B49)" in `tests/remembered.test.ts`, which starts two real client processes. |
| 2. An expired worker cannot interfere with its replacement | Passes, live | After AI-4's lease ended, the old worker's `progress`, `release` and `review` were refused as `expired`, and the item did not change. A replacement session then claimed it. The old worker's `progress`, `release`, `claim`, `review` and `handoff` were each refused as `claimed`, and the replacement's lease end did not move. |
| 3a. Simultaneous writes | Passes, live | Two sessions claimed AI-2 at the same revision from separate processes, six times. Each time one succeeded, the other got `conflict` with cause `stale`, and the revision moved by one. Eight simultaneous progress notes from one holder: one accepted, seven stale. Unit test: "independent SQLite clients race one revision, then replay and restore the winner" in `tests/work.test.ts`. |
| 3b. Retry after an interrupted connection | Passes, with one gap | A client was killed 0.02 to 0.4 seconds into a write, six times, then the same request was sent twice more at newer revisions. Every case ended with one revision used and one copy of the note. In three cases the write had not landed and the retry applied it. In three it had landed and the retry returned the original result. No cut fell between the write landing and the reply arriving. The retry path is the same as for a landed write, which was tested. |
| 1, across two grants | Passes, live | The owner made a second remembered grant named `drill` for this check. With `claude` holding AI-2, the `drill` grant's `claim`, `progress`, `review`, `release` and `handoff` were refused as `claimed` under another session name, under the holder's own session name and with no session. The same held with the grants swapped. The lease end never moved. Both grants claimed at one revision four times: one winner each time, the other `stale`. Notes read "drill (agent, drill-x)". Revisions 188 to 201. |
| 4. Two issues claiming the same files | Not detected | Planned as part of B54, which has no date: an optional list of resources on an issue that `claim` checks against live claims. Until then the check is a convention in the project that uses the Hub. |

What the agent asked for that does not exist:

- **A short test lease.** The lease is fixed at 30 minutes in `packages/core/work.ts`. A length chosen at claim is in B54. The live expiry check waited out a real lease.
- **An isolated test project.** None was made. The checks used four fixture items in a live project and touched nothing else.

## Checks run in this checkout

- Typecheck and lint pass.
- Of 167 unit tests, 161 pass, 5 fail and 1 is skipped in my shell. The five failures are in `tests/moves.test.ts` and `tests/approvals.test.ts`, which these changes do not touch. They come from my shell's temp folder: a symlink in its path, and a path too long for a socket. CI does not have them.
- Not run: the build and the browser tests in `pnpm check`.

## Things to know

- **Sessions that were already running keep the old client.** A client process started before the update sends no session, so it holds claims as the bare grant. Several such sessions still cannot be told apart from one another. Each needs a restart. On this Mac six client processes predate the update. The migration note in ADR 0043 covers old leases and does not mention this.
- **The fixtures have moved.** AI-2, AI-3 and AI-4 are in Doing with no claim. AI-5 is in To do. No test session holds a claim. All four are still safe to delete.

## Not tested

- Two real Claude sessions started after the update, each with its own connector. The environment variable they would use was tested directly.
- Codex itself using its own grant, the owner's Inbox, delegated closure and Windows. A second grant was tested with the installed client, not from inside another app.
