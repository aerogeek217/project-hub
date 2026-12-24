# 0073 · Antigravity beside Claude Code and Codex

Accepted for B147, with W24, H19, H29, H32 and A04. It follows ADR 0035 for sessions and ADR 0038 for setups.

**Problem.** The owner also works in Google's Antigravity. Its agents can start MCP servers, but nothing in Hub said how to set that up, and a call that waits for the owner outlasts what Antigravity allows. Its sessions didn't show at all.

**Decision.**

- **Connecting works as for the others.** Set up offers Antigravity, for the whole app or for one folder. Hub shows the text for `mcp_config.json` and the owner pastes it. Hub never writes into Antigravity's files.
- **A call answers within 150 seconds,** because Antigravity gives up after 180. What still waits then gets `waiting` with what to do, and the same call sent again picks it up. The owner is asked once.
- **The conversation is the session.** Antigravity names its first conversation with each call. The client takes that for Hub's session, so a session on Agents and the agent that wrote in Hub are one row.
- **The client answers what it doesn't know with an error** and goes on, also before the start of the protocol. A long call no longer holds up those behind it.
- **Sessions come from Antigravity's hooks,** which are documented: `SessionStart`, `PreInvocation` and `Stop`. The owner ticks a box and pastes the lines into `hooks.json`. Each hook runs `hook.cjs antigravity <folder>`, which writes one small file and answers `{}`. No hook on a tool, so Hub can't hold up, allow or refuse one.
- **Little is kept, and not for long:** the conversation's ID, the folder, the model and times, in at most 200 files for a day. Never a prompt, a tool's arguments, an error or where the transcript is.
- **Turning it off is enough.** The hook writes only while Hub's folder for it exists, which Hub removes with the tick. Lines left in `hooks.json` then do nothing.
- **Hub says what it can't see:** a session's title, and when it waits for the owner. The name is the folder's. After an hour without a sign Hub says that it doesn't know, since nothing tells it that Antigravity was closed.
- **The page is called Agent sessions,** and the notice about `~/.claude` and `~/.codex` stays as it was, because what it allows didn't change.

**Rejected.** Writing the entries for the owner, with a preview and a backup: ADR 0038 and H32 say that Hub changes no file of another app, and one exception would need the owner's decision for all three. Reading Antigravity's own folder or database: undocumented, and it holds the conversations. A hook on tools to see when a session waits: Hub would stand in the way of every tool, and a hook that asks can't tell what the owner did. A link to a conversation: none is documented. `timeoutSeconds` in the setup in place of 150 seconds: an older version may not know it.

**Not tried.** Hub was built against Google's documentation of 24 December 2026, with a made-up client and made-up hooks on Linux. No installed Antigravity took part, on any system. That leaves open:

- that its app, its editor and `agy` all read these two files, and take their paths on Windows from `%USERPROFILE%`, which the documentation doesn't say,
- that the hook's command runs in `cmd.exe` on Windows, where only its text was checked,
- which entry counts when a folder and the whole computer both have one named project-hub,
- whether conversations share one server, and whether `SessionStart` comes again when one is resumed. Hub works either way.

**Migration.** None. The catalog and the tools stay as they are, at schema 37 and tools level 27. Roll back with the build before, and take the project-hub parts out of the two files. What is left in the profile, `antigravity-v1.json` and the folder `antigravity`, is read by nothing.
