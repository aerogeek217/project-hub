# 0043 · Claims held by a session, not a whole grant

Accepted. Implemented in B49. Covers W03 and A04, with H16, H32 and C03. Amends ADR 0038, whose stable agent ID made every session of one app the same claim holder. Follows finding 1 of the [coordination drill of 20 December 2026](../coordination-drill-2026-12-20.md).

The owner runs several agent sessions in parallel, one per git worktree, all through one remembered grant. A lease recorded one holder, the grant's ID. So every session on the grant was the same holder: a session that had claimed nothing saw `mine: true` on another session's claim, and could renew, review, release or hand it off. Two sessions that both believe they hold an issue will both edit.

**Decision.**

- **A claim's holder is the grant plus a session.** The lease keeps its one `client` string, now `<grant ID>/<session>`. When there is no session, it stays the bare grant ID. The grant part always comes from the channel the call arrived on. Authorization, held requests, revocation and the agent's name in history still go by the grant alone.
- **The client names the session.** In order, it uses:
  1. `PROJECT_HUB_SESSION`, if set.
  2. Otherwise `CLAUDE_CODE_SESSION_ID`, which Claude Code gives each MCP server it starts.
  3. Otherwise, for an MCP connection, an ID made when the process starts.
  4. Otherwise, for a one-shot CLI call, nothing: it speaks for the grant as before, so a claim from one CLI call carries over to the next.

  A value outside 1 to 64 letters, digits, `.`, `_`, `:` and `-` is replaced by a hash of itself, never refused. `/` is not allowed, so a session cannot reach into another grant's ID.
- **The session travels in the signed envelope** as an optional `session` field. The rules in core do not change: `progress`, `review`, `handoff`, `release`, `edit`, and `mine` in `list` and `queue` already compare holders.
- **History** records the holder inside each item's lease, so an entry shows which session held the item. ADR 0041's agent name is unchanged. Since B55 each agent work entry also names its session; see the amendment below.

**What a session ID buys.** With Claude Code's ID, a claim survives restarts of both the client and Hub. With an ID made per process, it survives a Hub restart, but a restarted client starts a new session, and its old claims lapse within 30 minutes. That is what ADR 0038 wanted from the stable ID, kept where the harness makes it possible.

**This is not a credential.** Every session on a grant holds the same secret, so one can name another's session and act as it. The session separates cooperating sessions. It does not defend them against each other. A session cannot name its way into another grant's claims. API_SPEC's rule that callers cannot supply lease identity now applies to the grant part.

**Owner decisions recorded with this change.**

- **Subagents share their parent's claims.** A subagent runs inside its parent's client process, so it has the same session. The parent session owns the work. Claims per subagent would need a token from `claim` on every later call, and nothing asks for that yet.
- **Remembered grants stay full access to every project** (drill finding 9). A grant limited to named projects is not planned.
- **A dependent may start once its prerequisite is in Review** (finding 3, option 1), and the prerequisite can still return to Doing while the dependent works. That means checking prerequisites when an item leaves To do, not on every write. Implemented in B52. Amended by [ADR 0046](0046-dependency-readiness.md): Review now meets a prerequisite only for a named retest.
- **Conflicts get cheaper before they get rarer** (finding 5). A conflict reply will say what conflicted, and a replay will ignore `expectedRevision` (B50). Revisions checked per item instead of per project wait until retries prove a real cost.

**Migration.** No schema change and no data migration. A lease written before this change holds the bare grant ID. A client with a session no longer counts it as its own: it cannot renew it, and it gets `claimed` until the lease lapses, within 30 minutes. Install the update when no agent holds a claim you want kept, or let those claims lapse. An older build reads the new leases as ordinary strings, so rolling back is safe. After a rollback, the leases written in between hold `<grant>/<session>`, and an older client cannot renew them until they lapse.

**Rejected.**

- A separate `session` field in the lease. The lease schema rejects unknown fields, so after a rollback an older build would fail to read any project holding such a lease.
- Learning the session from the permission hook, which already keys requests as `claude-code:<session_id>`. The hook runs in a different process from the MCP client, and matching them is guesswork. The client reads the same ID from its own environment.
- A token returned by `claim`. It would separate subagents, but every agent would have to carry it through every call.

## Amendment: notes name the session (B55)

**Problem.** After B49 the list showed which session held a claim, but a note read "claude (agent)" whichever session wrote it. The lease inside an entry's item copy names the holder only while a lease exists, and a handoff or release clears it before the entry is written.

**Decision.** An agent's work entry records `session`, the session part of the holder that wrote it, beside ADR 0041's agent name. The app shows the first eight characters after the name, as in "claude (agent, 8c8ca432)". `inspect` notes and `project` history lines return the whole session, so an agent can match it against a list row's `holder.session`. An owner entry, a project change and a one-shot call record none.

**Migration.** Schema 18, with no table change, as with schemas 16 and 17. The event schema rejects unknown fields, so the bump makes an older build refuse the catalog rather than fail partway through reading it. Upgrade backs up the schema 17 catalog first. To roll back, restore that snapshot with the older build; writes made since the upgrade are lost.

**Rejected.**

- Working out the writer from the lease in the previous entry. A handoff or release is made by the holder, so this would cover most notes without a schema change, but it guesses, and an owner's forced release would credit the wrong session.
- Putting the session into the agent name. It would split every count and filter that groups entries by agent.

**Sessions are not agents.** Sessions sharing a grant still share its name, and the worker shown on an item is still that name. A different agent host should have its own grant, as ADR 0038 intended, so that its work shows under its own name.
