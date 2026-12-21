# Security model and review

Protect local project data, credentials, external files, spending authority and process execution. Assume project files, filenames, Git metadata, web content, model replies, imported manifests and tool output are hostile. An authenticated local user controls their profile. A compromised OS or same-user malware is outside the present protection model. SQLite is plaintext. Use OS account protection and device encryption.

| Attack | Current control and evidence | Required before expansion |
|---|---|---|
| Renderer compromise | Bundled page, sandbox, isolation, Node disabled, deny navigation, permissions and popups. Smoke checks absent require and successful bridge. | Review every new preload method and test malicious frames. Tighten development CSP exceptions before remote content. |
| Confused deputy | Exact main-frame and file URL checks. Strict Zod reads and saves. Backup takes no path. Invalid snapshot test. | Authenticate every caller independently of prompt text. Scope by actor, project, action and duration. |
| Content injection | React text rendering and fixed local SVGs. No raw HTML, remote viewer or general command runner. | Sanitize Markdown, isolate decoders, limit bytes and decompression, forbid automatic external resource fetches. |
| Data corruption | Version gate, pre-migration snapshot, verified staged restore, transactional writes and rollback tests. | Stress concurrent recovery before bulk writes. Validate Windows junctions, UNC, streams, symlinks, case and path swaps at use time. |
| Exfiltration or spend | No provider calls, secrets or telemetry required. Browser uses synthetic data. | Windows Credential Manager or DPAPI adapter, redacted logs and exports, explicit reviewed context, cost reservation and egress grants. |
| Untrusted dependencies | Frozen lock, explicit pnpm build policy, CI read permission and no persisted checkout credential. | Review lock diffs, pin action SHAs before trusted release, isolate signing from PR builds and audit redistributed licenses. |

No implicit shell, discovered command execution, machine control or broad filesystem bridge. A successful validation never grants execution permission. A model may propose actions only. Enforce [tool policy](TOOL_SPEC.md) and reject unknown capabilities. Restrict future MCP and CLI calls like any other client. Keep backup keys and consent records separate.

## Verification and reporting

Run README checks with disposable paths. Review diff for IPC, network, child processes, secrets, grants and recovery. Regression scenarios must include malformed input, denied access, cancellation, stale grants and secret redaction when relevant. Port 3000 is loopback development only. Do not forward it with private fixtures.

Report suspected issues privately to the maintainer using GitHub private vulnerability reporting if enabled. Include affected revision, impact and minimal synthetic reproduction. Never post keys, proprietary projects, crash dumps or real database files publicly. Revoke exposed credentials first. Unsigned CI binaries are for controlled testing only.

## Dependency review · Phase 0

Run `pnpm audit` on the full graph, including development dependencies since the desktop bundle is compiled from them. Recheck with `pnpm audit --audit-level high`. The initial review upgraded esbuild and pinned patched tar and minimatch versions for the build chain. Retest the Windows installer when changing these overrides. Remove them once upstream constraints resolve safe versions.

One moderate advisory remains in legacy glob via electron-builder's ASAR and unused Squirrel dependencies ([GHSA-c6wh-w8c3-cv3g](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g)). Absolute ignore rules may fail in paths containing braces. Build in a controlled checkout path without braces, use the explicit dist file selection and never depend on ignore patterns to protect secrets. This packaging dependency is outside the application bundle. Track an upstream upgrade before public release. Forcing glob 14 into consumers of the glob 7 callback API risks breaking archive creation.

## Manual covers

Only the renderer handles the selected file. Check the byte limit and supported raster header and dimensions before passing the image to the sandboxed Chromium decoder. Treat the generated JPEG as untrusted on the main side. Limit to 512 KiB and verify JPEG markers, dimensions and SHA-256 before publishing. Main does not decode the pixels. The read operation checks both project ID and current digest, rejects non-regular files and verifies bytes again. The image CSP permits self and data images, without remote URLs. The picker never requests permission to scan directories.

Managed bytes are plaintext and included in backups. A missing or damaged artifact yields a visual fallback and can prevent a complete backup. Recover the original managed file from a trusted snapshot. Previous revisions retain their references, so removing the visible cover does not erase it.

## Linked locations

Only the native picker supplies new paths. The renderer can request status for stored project references. Opening details may access mapped or mounted filesystems, so use trusted local profiles and drives. Metadata checks reject UNC paths, traversal and detected symlinks or junctions. Mount mappings, filesystem races and reused IDs limit what these checks can prove. A link grants no launch, scan or write permission. Git checks inspect the shape of metadata without executing Git or resolving gitdir files.

Paths can disclose usernames and project names. Detaching retains history. Protect the profile, exports and snapshots accordingly. External file contents are outside catalog recovery.

## Named checks

The desktop resolves stored definitions by project, revision and name. Renderer requests cannot supply approval, runtime, environment, absolute working directory or result. Source labels are descriptive only. Import never starts a process. Native consent covers one check and expires in 60 seconds. Recheck location and working directory identities and catalog revision before starting. Removed definitions remain in history.

Only the bundled, constant metadata check can execute. File names travel as data. The child receives a minimal environment, ignores output, starts in the runtime directory and checks directory identity after changing directory. It cannot load project scripts through the adapter. It has ordinary OS account permissions. Use trusted local drives. Mapped paths can involve network access. Directory checks cannot eliminate filesystem races. Arguments, paths and names can be visible in process listings and history. Never put secrets in them.

## Work and knowledge

Only the owner assigns the caller identity, timestamps and lease expiration. Assignment names are untrusted labels. No assignment invokes a tool or provider. Do not treat a lease as authentication. Work text, notes and small text attachments are plaintext in the catalog, backups and exports. Keep secrets out of them. Evidence names are display strings and never used as output paths. The browser demo has no desktop concurrency guarantees.

## External work clients

Only a native desktop confirmation can create a grant. Full sessions share all projects, paths, notes, planning and settings, including future entries. They allow direct edits and owner actions through the same validated desktop commands. Treat the holder as trusted with your catalog. Normal native prompts still apply. Agents cannot grant access or answer native prompts. An agent request that needs a native confirmation waits in the owner inbox, in memory only, for up to ten minutes; the native confirmation opens only when the owner approves it there, and the renderer cannot approve without it. Deny and expiry tell the agent, and revocation or exit ends the request without acting (ADR 0032). Dispatch only records an agent assignee through the ordinary edit command; it never starts, stops or messages a harness session, and agents pull work with the read-only `queue` operation, which shows items their grant can already list. **Pause all agents** answers reads only and ends held requests until the owner resumes; it lives in memory and leases keep their expiry (ADR 0033). Use separate grants per client, see [ADR 0026](docs/adr/0026-agent-sessions.md). Keep grant material out of model context, logs and persisted settings, except for remembered apps.

History names the agent for writes made through the issue tools and the `desktop` methods `work` and `save` (ADR 0041, B47). The name is the one the owner approved for the grant or session, so it identifies the grant, not the program behind it. Other desktop writes, most of them confirmed by the owner, record `Owner`. Agents › Live activity shows every call by agent.

Two tiers (ADR 0044, B59) add one client operation inside the existing grant. `task` needs write access, resolves keys only inside the grant's project and adds a subtask only under work that the caller's own grant and session holds by a live claim, with no one else's claim above it, checked inside the write. No create takes the ID of an existing item or document, so a request ID cannot replace the owner's work. An agent's `issue` waits in triage and counts only once the owner accepts it, and `review` closes only a task an agent made; on the owner's work, including the owner's steps under an agent task, it still asks for review. Tier comes from the history entry Hub writes, not from the creator an agent names, so an agent can neither hide the owner's work nor lift its own steps into the owner's tier. Hidden tasks are never deleted and stay in backups and exports. Full sessions keep the trust described above: through `desktop` they can still create issues and accept suggestions until B63 decides which closes Hub refuses.

Remembered access (ADR 0038, H32) is an opt-in exception: a named desktop app keeps full access across restarts until revoked. Its secret is stored in Hub's data folder, in an `agents/` folder of mode 0700, in a grant file and a list both of mode 0600, never in the app's own config. The client reads the file with `--grant-file` under Hub's own runtime. While Hub is open, any program running as the owner can read that file and act with full access; such a program can already read the catalog, and native confirmations still guard moves, launches and paid requests. Revoke and Revoke all delete the files and stop the app reconnecting. A start removes a leftover socket file only when nothing answers at it. The setup Hub shows and copies holds paths only. Work titles can be sensitive. Sharing a grant with an external model host can disclose the granted projection. Clear clipboard history and revoke when done. See ADR 0009 for lease identity, local transport and trust boundaries. Issue keys are aliases, not secrets. A scoped grant resolves a key only inside its project, and a key from another project fails exactly like an unknown one, so keys cannot probe the catalog. See [ADR 0029](docs/adr/0029-issue-keys.md).

## Offline inference

The planning and drafting adapters are credential-free simulations. No external disclosure, secret retrieval or actual spend is supported. The owner reconstructs approved context from a limited source list and checks revision. Unselected documents never enter the provider input. Text is untrusted and displayed literally. Saving a proposal can copy selected private text into ordinary project history and exports. Provider failures return fixed reasons. A synthetic secret regression test checks logging, stored data, backup, recovery and exports. See ADR 0010 before adding live access.

## Planning

Store source citations, transcripts and step instructions as untrusted plaintext. Never fetch a source, run a step or grant authority based on a remembered gate. Limited project grants exclude the planning journal. Full sessions include it. Promoting creates ordinary project and issue titles that become visible if that project is later shared. Protect planning.json and backups as private data.

## Discovery and repositories

An explicit folder picker grants a bounded scan. Discovered scripts, manifests and Git configuration never execute. Do not scan hostile, concurrently modified or network-mounted trees. Identity checks cannot exclude every race, mount or drive remapping. Reading files can affect filesystem access times. All previews are untrusted and only raster derivatives enter managed storage.

Git status reads local file contents only after confirmation. GitHub refresh discloses the entered public repository name, IP and normal HTTP metadata to GitHub. Native consent covers one request. No redirects, source upload, API token, provider call or new CLI grant. Repository names and dated statistics persist in history, backups and plaintext exports after unlink. See [ADR 0012](docs/adr/0012-discovery.md).

## Operations

Treat manifest names and provenance as claims. The desktop accepts typed commands only, pins implementation and input hashes and checks project and operation revisions. Approval of activation never approves a run. Built-in measurement recipes operate on bounded text in memory with no execution, file or network grants. Keep plaintext operation records and exports private. CLI grants do not include operations.

## Local teams

The planner and reviewer are fixed local routines. Their grants do not authorize operating-system actions, network access, tool invocation or project writes. Scope inputs to the explicit goal or handed-off draft. Only the owner can approve publication. A revoked or expired assignment cannot publish. A new owner edit invalidates prior review. Public grant identifiers in the audit are labels only. Restoring a snapshot can roll back local budgets and revocations. Never use them for paid or external work.

## Harness issue tracking and shortcuts

A work grant can inspect issue text and recent activity, file To do issues that wait in triage until the owner accepts them, and add tasks under an issue it holds. Revoke before changing harnesses. Keep private data out of issue text. Every application shortcut requires a native picker and fresh consent. Only choose trusted applications and folders. The program can read, write and make network requests as the signed-in user. A digest does not authenticate publishers. On macOS the digest covers the bundle's Info.plist and the executables in Contents/MacOS, not its frameworks or resources, and Hub opens the app through Launch Services with `/usr/bin/open`, so Gatekeeper and quarantine checks still apply. See ADRs 0016 and 0034.

## Harness sessions

Reading Claude Code and Codex on this computer starts only after the owner answers a one-time notice that names the folders. While on and a window is open, Electron main reads, every five seconds, the registry entries in `<claude home>/sessions` and, under the Codex home, the names of open-session locks, the session name index and the first and last lines of recent session files. It opens only regular files, never through a link or a FIFO, caps every read and the number of files per poll, never opens Claude Code's `.key` files or Codex's locks, never runs a program and checks liveness with a zero signal. It parses only the metadata and turn lines; prompts, replies and tool output in a session file are not parsed or kept. To read the branch it opens `.git/HEAD` in a session's folder, or the `HEAD` a worktree points to, up to 4 KiB. The same inert-text rules as Agent Lookout apply, sessions stay in memory, and any user process that can write those folders can show misleading sessions. See ADR 0035.

Answering Claude Code permission requests is off by default and is the one way Hub acts on a harness session (ADR 0036). When it is on, Hub writes a plugin into its data folder and opens a channel: a 0600 socket in a 0700 folder, or a named pipe on Windows. Every request and answer is signed with a secret that is written fresh when the channel opens and removed when it closes. Hub never installs the plugin, runs `claude` or edits Claude Code's settings. The hook prints only an allow or a deny with Hub's fixed sentence and the owner's note, so no answer can add permission rules or change a tool's input. A request is shown only while the session's registry entry says it waits for permission. It is checked again after the native confirmation and before a denial, and dropped if anything changed. Requests stay in memory for at most nine minutes. Tool input comes from the model and is shown as inert text, capped at 16 KiB. The boundary is the user account: a process running as the owner can read the secret and answer as Hub, but it could already run commands. On Windows the pipe keeps the default ACL that Node gives it; its name comes from the secret and the signatures keep other processes from answering.

The context folder is off by default (ADR 0037). When on, Hub writes Markdown copies of project briefs, next actions, decisions, open items and recent handoffs to the folder the owner chose, so anything that can read that folder, a sync service included, can read them. Hub warns when the folder is in iCloud Drive, OneDrive, Dropbox or Google Drive. Settings › Context folder can leave out each project. Hub writes through temporary files and renames, never through a link. It replaces or deletes only files whose hash matches what it wrote, and it never reads the pages back. Harness sessions are never written there.

Notes in a context folder's `handoffs/` folders are untrusted: anyone who can write to the folder can leave one (ADR 0037, B43). Hub reads only plain files of at most 64 KiB with plain Markdown or text names, without following links, and lists refused files instead of reading them. Notes wait in memory and are labelled as unverified in the inbox and shown as inert Markdown, never run. Nothing reaches the catalog until the owner accepts a note. It is then recorded through the ordinary work commands, with a fixed label, and can name items only in its own project. Handled files move to `handoffs/done/` and are never overwritten.

Briefs, descriptions, notes, documents and dropped notes are Markdown and render as React elements only (ADR 0040, B46). Raw HTML and comments stay visible text, links never navigate and show their target, images never load, and control and direction references are not decoded. `marked` only tokenizes; no HTML string is built or inserted.

Reading Agent Lookout is off by default. When on, the desktop main process sends GET requests without a body or cookies to 127.0.0.1 on the chosen port every five seconds while a window is open, waits at most two seconds and reads at most 1 MiB. It keeps only validated session fields in memory, removes control and direction characters and caps their length. Names, folders, branches and waiting text come from other programs and render as inert text, never as paths, commands or links. Agent Lookout has no authentication. Any local process can read it, and a process that takes the port while it is stopped can show misleading sessions, but Hub sends it nothing. Check the version shown beside the port. Manual links are device-local and grant nothing. Hub never matches sessions to grants and never starts, stops or answers a session. See ADR 0028.

## Optional collection utilities

Watches persist paths, identities and scan summaries separately from backups. Remove a watch in Settings to forget it. Saved discovery decisions are independent. They retain folder paths and identities in the profile until reset. Only an active scan ID can change a role. Ordinary scans ignore saved rules and hold temporary corrections in memory. Saving and resetting individual watch rules require a watched review and native approval. No role grants access to launch applications or edit files. See ADR 0019. Keep watched roots on trusted drives. Remote checks disclose the approved owner, repository and branch to api.github.com. Use fine-grained tokens limited to read-only Contents for private comparisons. Public statistics remain unauthenticated.

The desktop can send selected folder names and markers or a project title to api.openai.com or api.anthropic.com. These names may themselves be sensitive. Review before approval. Never place credentials in project data. Disable clipboard history, synchronization and clipboard managers before copying a key. Hub clears matching credential formats on read but cannot erase history. Provider fees and retention policies apply. Set spending controls at the provider. Local request counts can be reset by a user who controls the profile. See [ADR 0017](docs/adr/0017-collection.md).

## Stored provider credentials

Only the Windows and macOS desktop apps offer persistent API keys. Native consent authorizes clipboard import into Electron safeStorage for the current user: DPAPI on Windows, a key in the login Keychain on macOS. On macOS an ad hoc signed update can ask once to allow Keychain access; denying it leaves saved keys unreadable until you save them again (ADR 0034). Keep the application profile private, including Local State, sealed files and usage data. Project Hub snapshots and exports omit those files. Same-user software can still access OS-protected secrets. Removing a saved key does not revoke it. Revoke exposed keys at the provider. Use **Settings → AI providers** to disable external AI requests. Connection tests disclose the configured model ID and credential to the selected provider after confirmation. Prices are estimates. Set provider-side billing limits. See [ADR 0020](docs/adr/0020-provider-settings.md).

## User-approved project moves

B21 is a distinct desktop-only write operation. A native picker grants a destination parent. Only the main process computes the child path from a stored source. No status transition, import, provider, service or external agent grants write permission. Require fresh native consent with both paths and a cancel default. Validate identities, revision, overlaps, configuration and collision checks. Reject unsafe entries and avoid recursive deletion. Cross-volume transfers verify ordinary file contents and commit the relink before removing individually checked originals. Close applications and use trusted quiescent directories. Path-based checks cannot defeat hostile concurrent swaps, undetectable mounts, platform aliases or storage failure. Keep independent external backups.

Destination settings and unfinished-move notices contain local paths. The device profile holds these outside SQLite and catalog backups. Recovery shows both paths and blocks further moves until acknowledged. Never auto-resume cleanup.
