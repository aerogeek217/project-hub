# ADR 0002 · Local ownership and transport

Accepted for Phase 0. Use Node's built-in SQLite and FTS5 to avoid rebuilding native bindings for two ABIs. An in-process adapter suffices for empty and synthetic catalogs. Synchronous queries and SQLite feature drift are costs. Revisit if FTS, backup or throughput checks fail.

Expose the same read use case through narrow Electron IPC and a one-shot Node process. This avoids a port, background daemon and network authentication during bootstrap. Consumers must pay startup cost. Before multiple writers, choose a single owner and versioned conflict protocol. A browser with synthetic data cannot access the desktop database.
