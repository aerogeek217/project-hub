# ADR 0016 · Harness tracking and Windows shortcuts

B13, H01–H02. Keep planning and coding in the user's harness. Deliver the same issue rules with the desktop, CLI and MCP initialization. Issue creation is scoped to a configured work grant and To do. Evidence fields are mandatory for a client review. The ledger verifies fields, dependencies and leases. It cannot verify external evidence or force a harness to follow a written convention. Issue activity and acceptance text are additional disclosures for work grants. The owner retains closure.

A shortcut is a machine-local reference to a picked Windows executable. The signed-in user decides which trusted programs to open. Pin a SHA-256 digest, recheck it and any linked folder identity after a 60-second single-launch prompt. Start in the executable directory with a restricted environment, no shell and at most one absolute directory argument. There is no renderer command string, inferred shortcut, automatic discovery, workflow permission or agent authority. Launch success indicates process startup only. External programs have ordinary Windows user permissions and are outside the app sandbox. Windows file replacement races and trust in application dependencies remain limitations.

No catalog migration. shortcuts.json is separate from backups and exports. Downgrading loses the new client operations and UI. Existing work records remain readable.

ADR 0034 extends shortcuts to macOS: the picked item is an app bundle, pinned by its Info.plist and executables and opened through Launch Services.
