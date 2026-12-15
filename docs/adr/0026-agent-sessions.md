# 0026 · Trusted desktop sessions

Accepted for B23, H16, A04 and H01. Extends ADR 0009.

The original one-project limit supported issue tracking. A trusted assistant managing a portfolio needs access across projects, including projects created after the assistant starts. Let the user grant that authority explicitly for this desktop session. Keep the one-hour issue modes for narrower work. Create separate named grants and random lease identities. Revoke one or all, on renderer loss or on app exit. Never persist a grant.

Reuse the authenticated local transport. An allowlist of methods maps validated inputs to the same desktop handlers the bundled frame uses. IPC still checks the sender. Agent requests check the grant and use their own lease identity. Keep approval, access administration and credential retrieval outside the agent interface. Prompts name the requesting grant. Folder moves, application launches, provider calls and other gated actions still need a human. Each grant has its own scan selections. Serialize changes to shared watch and provider settings.

The grant is a bearer secret. Anyone holding it has its authority. Disclosure of returned data to a model provider is possible. Clients that share a token also share attribution. The UI identifies grants, not verified external processes. Show active requests and the latest 100 completions in memory, with names, times, actions, outcomes and project titles where available. Omit request bodies, secrets, raw errors and responses. Revoke closes sockets and blocks new work. It cannot reverse committed changes, completed requests or an external action already started. Check state after interruption. A work lease expires separately.

No database migration or new network service. Exit the app and reinstall 0.18.1 to return to scoped issue-only clients. Retain the matching older client bundle.
