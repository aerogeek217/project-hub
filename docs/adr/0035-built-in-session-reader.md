# 0035 · Built-in session reader

Accepted. Implemented in B40. Covers H29, with H19, H22, S01–S03. Amends ADR 0028, which made Agent Lookout the only source of harness sessions.

The owner wants to see their Claude Code and Codex sessions without installing and running a second app. ADR 0028 rejected bundling Agent Lookout because its thirty file readers and dependencies would come inside Hub's trust boundary. That still holds. What changes is the scope: two harnesses, a few fixed files each, no dependencies and no processes. Agent Lookout stays as an optional second source for the harnesses and remote machines Hub does not read itself.

**What Hub reads.** Electron main reads, every five seconds while a window is open and the source is on:

- **Claude Code**: the per-process session registry, `<claude home>/sessions/<pid>.json`, where `<claude home>` is `CLAUDE_CONFIG_DIR` or `~/.claude`. Hub keeps `pid`, `sessionId`, `cwd`, `startedAt`, `kind`, `status`, `statusUpdatedAt` and `waitingFor`, and maps `busy` and `shell` to working, `idle` to idle and `waiting` to needs you. Only `interactive` and `bg` entries are sessions. An entry whose process no longer exists is finished. Liveness is checked with a zero signal to the pid; Hub never runs `ps` or `claude agents`. Files beside the entries, such as the `.key` files, are never opened.
- **Codex**: under `CODEX_HOME` or `~/.codex`, the open-session locks in `thread-writer-locks/` (listed, never opened), the names in `session_index.jsonl`, and the session files `sessions/YYYY/MM/DD/rollout-*.jsonl` for today and yesterday, plus any file an open lock names. From each session file Hub reads the first `session_meta` line for `id`, `timestamp` and `cwd`, and from the last 64 KiB the newest turn event and the time of the last line. A session with a lock is working while its last turn has started and not completed, and idle otherwise; one without a lock is finished. Codex does not record approval waits, so a Codex session is never shown as needing you, and its quiet time is shown instead, as ADR 0028 requires.

These formats are undocumented, so every field is optional and a file that does not parse is skipped, never fatal. Hub reads only regular files, follows no symbolic links, caps each read and the number of files per poll, and treats every value as inert text under S02. Compressed and archived Codex sessions and the conversation inside a session file are not read. Agent Lookout's notes on these formats, which are MIT licensed, are the reference, and the adapters cite the Claude Code and Codex versions they were checked against.

**Same contract.** The reader produces the same validated projection as the Agent Lookout source in ADR 0028: id, harness, name, folder, status, waiting reason, start, status time and last write. Linking by key, ID prefix, folder and manual link, the Sessions view, the Control room, item cards, lanes and the waiting count work unchanged. Sessions stay in memory and are never written to the catalog, backups, exports or logs.

**Sources.** Agents › Sources lists **This computer** first, with a row per harness, what it can report and when it was last read. It is on by default for new profiles once the owner confirms a one-time notice naming the folders Hub will read; existing profiles see the same notice. Agent Lookout moves below it, off by default as before. When both are on, a session both report is shown once, from the built-in reader, by matching the harness and session id.

**Rejected.** Running `claude agents --json` would give richer job state but starts a program Hub found on the system, which S02 forbids without consent. Reading Claude Code transcripts for the waiting question is left to a later item: the registry's `waitingFor` is enough to say a session waits. Watching files with `fs.watch` was rejected for polling, because the folders live on volumes where change events are unreliable, and five seconds matches ADR 0028.

**Cost.** Hub now tracks two undocumented formats that change between harness releases. A format change degrades to fewer or unknown sessions, never to a wrong "needs you". Tests run the reader against synthetic folders for each recorded format version, including missing, partial, oversized, linked and unreadable files.

No catalog migration. Roll back by turning off This computer, or with the previous build, which reads only Agent Lookout.

## Implementation notes (B40)

- `packages/core/localSessions.ts` maps registry entries and Codex session files to the ADR 0028 projection with Agent Lookout's ids (`claude-code:<sessionId>`, `codex:<thread id>`). `packages/platform/localSessions.ts` reads the files; `apps/desktop/harness.ts` polls it beside Agent Lookout and merges with `mergeSources`, built-in first.
- Reads: a registry entry is read only when it is at most 64 KiB, at most 256 entries per poll. A Codex session's first line is read a piece at a time up to 1 MiB, because its `session_meta` line carries Codex's base instructions, and is kept per file by inode. Its last 64 KiB is read again only when its size or modified time changes. At most 200 Codex sessions per poll; `session_index.jsonl` is read from its last 4 MiB. Day folders older than yesterday are listed only when an open lock names a session not found in the last two days, at most once a minute and 3,000 folders deep.
- Every file is checked with `lstat` and opened with `O_NOFOLLOW` and `O_NONBLOCK` where the platform has them, so a link or a FIFO swapped in is never followed or waited on. The two home folders themselves may be links, as dotfile managers make them; nothing under them is followed.
- A Claude Code entry whose process is gone shows as finished for a day after its last status, then is hidden. Daemons and their workers are not sessions.
- The branch for linking by key comes from `<folder>/.git/HEAD`, or the `HEAD` a worktree's `.git` file points to, read up to 4 KiB and checked as a branch name. No Git program runs.
- The notice is answered once per profile in `harness-local-v1.json`. Read-only and smoke profiles never read or answer it. Manual links are pruned only when every source that is on answered in full.
- Checked against Claude Code 2.1.353's registry in a Linux container and against Agent Lookout's MIT notes for Codex 0.155 and later. Codex was not run.
