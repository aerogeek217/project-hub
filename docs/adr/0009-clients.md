# 0009 · Temporary local work grants

Accepted for B08 and A04.

Electron main remains the owner. Node CLI and MCP stdio processes forward a strict versioned request to a local Windows named pipe or Unix socket. No client opens SQLite. The owner allows one project grant at a time, confirmed by a native prompt. The secret is 256 random bits. Use its hash to name the endpoint, authenticate each request using HMAC-SHA256 and bind the response MAC to the request MAC. Messages are authenticated, not encrypted. Keep this on one trusted computer. No TCP listener.

Scope and client identity come from owner memory. A read grant exposes a narrow paged work projection. An update grant adds only claim, progress, review, handoff and release. The lease identity is a random nonsecret identifier. A fresh grant cannot impersonate an existing lease. Retire the grant on replacement, expiry, revocation or desktop shutdown. An unfinished lease expires independently. The request UUID doubles as idempotency key under ADR 0008. Local clients sharing one grant share a lease identity.

A grant is a bearer secret. The clipboard and child process environment are outside the encrypted storage boundary. Never place grants in project files, prompts or source-controlled settings. Revocation stops subsequent operations, and cannot undo completed writes. This design does not isolate software with independent access to the user's files.

**Status after B100.** [ADR 0090](0090-sync-through-a-light-server.md), decided and not built, lets agents in the cloud reach a server over HTTPS. This channel stays local, and no computer listens for others.
