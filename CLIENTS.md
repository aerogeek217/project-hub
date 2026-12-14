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
