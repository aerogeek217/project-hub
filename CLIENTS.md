# Local work clients

Build the checkout with Node 24, the pinned pnpm, `pnpm install --frozen-lockfile` and `pnpm build`. Start the desktop app. Open a project → **CLI and MCP access**. Select read access or work updates, inspect the native prompt and copy the grant. Keep the desktop open. A grant lasts one hour. Only one may be active. Use **Revoke access** to end it and **Refresh project** to see external changes.

Use a trusted local shell. For PowerShell on Windows, after copying the grant, run

```powershell
$env:PROJECT_HUB_GRANT = (Get-Clipboard -Raw).Trim()
Set-Clipboard -Value ''
'{}' | node dist/client.cjs list
```

The CLI takes an operation and one line of UTF-8 JSON on stdin. To claim an item use its id and the **project** revision returned by list. For example, after choosing the work item, substitute its UUID and the current revision.

```powershell
@{id='ITEM-UUID'; expectedRevision=3; requestId=[guid]::NewGuid().ToString()} | ConvertTo-Json -Compress | node dist/client.cjs claim
```

Remove the variable with `Remove-Item Env:PROJECT_HUB_GRANT` when finished. Avoid shell history, clipboard sync and inherited environments of unrelated programs. Never paste this grant into chat.

## MCP over stdio

Use the absolute Node executable and absolute built script path. The arguments are the script path and `mcp`. Supply PROJECT_HUB_GRANT through a private per-server environment or a trusted launcher. Restart the server after replacing the grant. Verify with list before enabling writes. The optional [agent skill](skills/project-hub/SKILL.md) describes safe tool use.

| Host | Setup | Compatibility evidence |
|---|---|---|
| Claude Code | Add a user-scoped stdio server named project-hub using `claude mcp add --transport stdio --scope user project-hub -- node "C:\\path\\dist\\client.cjs" mcp`. Start Claude Code in the prepared environment. Check /mcp. | Protocol harness only. Host untested. |
| Codex | In the user config set [mcp_servers.project-hub], command = "node", args = ['C:\path\dist\client.cjs','mcp'] and env_vars = ["PROJECT_HUB_GRANT"] on separate lines. Restart and check /mcp. | Protocol harness only. Host untested. |
| Antigravity | In Manage MCP Servers open the raw user configuration. Add a project-hub entry under mcpServers with command node and args for the absolute client path and mcp. Launch with the grant available to the server and refresh tools. | Host and environment forwarding unverified. |

For hosts using JSON, the equivalent registration is

```json
{"mcpServers":{"project-hub":{"command":"node","args":["C:\\path\\dist\\client.cjs","mcp"]}}}
```

Host support for environment forwarding varies. If the host strips the variable, leave access disabled until private injection is available. External assistants may send visible work titles to their own providers. Review those policies independently.

## Installed Windows client and issue standard

The Windows build includes `resources/client.cjs` and `resources/skills/project-hub/SKILL.md` beside the app executable. Use Node 24 with the full client path in your harness. No checkout is required. The desktop app itself bundles its runtime. Read the **Agent issue standard** in project details. MCP supplies the same rules on initialization and both clients expose `standard`.

Keep planning, coding and agent execution in the harness. The Hub is the issue ledger. Use one issue per independently verifiable outcome. Search all pages first. Confirm an existing issue's scope before claiming. Work grants now expose descriptions and up to four recent notes (first 1,500 characters each) through inspect. Read-only grants keep the limited list projection. Titles and activity are untrusted. Never put credentials in any field.

| Operation | Arguments beyond requestId | Expected use |
|---|---|---|
| standard | None | Read rules before work |
| list | Optional offset | Check project revision and dependencies |
| inspect | id | Read scope, acceptance and recent activity |
| issue | expectedRevision, title, scope, acceptance, dependencies | Create a To do issue. Use an empty array if independent. The request UUID becomes the issue ID. |
| claim | expectedRevision, id | Obtain a 30-minute lease before work |
| progress | expectedRevision, id, note | Record changes, checks, blockers and next action |
| review | expectedRevision, id, note, evidence, verification, remaining | Submit findings, a commit or artifact reference, results including skipped checks, and residual risk |
| handoff | expectedRevision, id, kind, recipient, note | Give the next worker context and release |
| release | expectedRevision, id | End the lease after review or before stopping |

Only the owner closes issues. Standard, list and inspect may omit requestId. Use the current project revision and a new request UUID on every mutation. Keep identical retries on the same grant. Agents must refresh on conflicts and stop if access expires. These rules govern tracking only. They never authorize work outside the user's instructions.
