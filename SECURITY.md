# Security model and review

Protect local project data, credentials, external files, spending authority and process execution. Assume project files, filenames, Git metadata, web content, model replies, imported manifests and tool output are hostile. An authenticated local user controls their profile. A compromised OS or same-user malware is outside the present protection model. SQLite is plaintext. Use OS account protection and device encryption.

| Attack | Phase 0 control and evidence | Required before expansion |
|---|---|---|
| Renderer compromise | Bundled page, sandbox, isolation, Node disabled, deny navigation, permissions and popups. Smoke checks absent require and successful bridge. | Review every new preload method and test malicious frames. Tighten development CSP exceptions before remote content. |
| Confused deputy | Zero-input read with exact main-frame and file URL check. Strict Zod output. Invalid snapshot test. | Authenticate every caller independently of prompt text. Scope by actor, project, action and duration. |
| Content injection | React text rendering and fixed local SVGs. No raw HTML, remote viewer or command runner. | Sanitize Markdown, isolate decoders, limit bytes and decompression, forbid automatic external resource fetches. |
| Data corruption | Version gate, transactional schema creation, synthetic migration tests. | Backup and verified rollback before writes. Validate Windows junctions, UNC, streams, symlinks, case and path swaps at use time. |
| Exfiltration or spend | No provider calls, secrets or telemetry required. Browser uses synthetic data. | Windows Credential Manager or DPAPI adapter, redacted logs and exports, explicit reviewed context, cost reservation and egress grants. |
| Untrusted dependencies | Frozen lock, explicit pnpm build policy, CI read permission and no persisted checkout credential. | Review lock diffs, pin action SHAs before trusted release, isolate signing from PR builds and audit redistributed licenses. |

No implicit shell, discovered command execution, machine control or broad filesystem bridge. A successful validation never grants execution permission. A model may propose actions only. Enforce [tool policy](TOOL_SPEC.md) and reject unknown capabilities. Restrict future MCP and CLI calls like any other client. Keep backup keys and consent records separate.

## Verification and reporting

Run README checks with disposable paths. Review diff for IPC, network, child processes, secrets, grants and recovery. Regression scenarios must include malformed input, denied access, cancellation, stale grants and secret redaction when relevant. Port 3000 is loopback development only. Do not forward it with private fixtures.

Report suspected issues privately to the maintainer using GitHub private vulnerability reporting if enabled. Include affected revision, impact and minimal synthetic reproduction. Never post keys, proprietary projects, crash dumps or real database files publicly. Revoke exposed credentials first. Unsigned CI binaries are for controlled testing only.
