# 0045 · Named profiles for preview builds

Accepted. Implemented in B57. Covers F04 and S03. Comes before the owner workflow work of ADR 0044, which changes the catalog schema.

The owner uses Hub every day while the owner workflow (B58 onward) is built on a development branch. Electron picks the data folder from the product name. So `pnpm desktop` from a checkout opens the same catalog as the installed app: `%APPDATA%\Project Hub` on Windows, `~/Library/Application Support/Project Hub` on macOS. A branch that changes the schema would migrate the everyday catalog the first time it runs. A build from an older branch would then refuse the newer schema.

**Decision.**

- **A named profile has its own folder.** `--profile=<name>` or `PROJECT_HUB_PROFILE=<name>` moves the data folder to `Project Hub (<name>)` next to the everyday one, before the app is ready. That covers the catalog, daily backups, settings, remembered apps, grants, the context-folder settings and browser storage such as saved views. The single-instance lock lives there too, so a preview window can run beside the everyday app.
- **The name is checked, and a bad name stops Hub.** Names are 1 to 32 letters, digits and hyphens, starting with a letter or digit, compared without letter case. A bad name, `--profile` without a value, or two different names show an error and exit. Hub never falls back to the everyday profile.
- **The window says which profile it shows.** The window and notification titles read `Project Hub (<name>)`. The page cannot change the window title.
- **The context folder suggests its own place.** A named profile's default context folder is `~/Project Hub (<name>)`, so turning it on in a preview does not overwrite the everyday pages. The folder is still off until the owner turns it on.

**What it does not separate.** Agents connected to the everyday app keep talking to it: a grant's channel comes from its own secret. A preview needs its own Connect. Claude Code approvals (ADR 0036) are installed into Claude Code itself, and Named launches start real applications, so leave both off in a preview unless the test needs them. An installed build from a branch still replaces the installed app, because both share one app ID. A side-by-side installer is not part of this change.

**Rejected.** Changing the product name or app ID for branch builds. That would split release configuration by branch and would not help `pnpm desktop`.

**Security impact.** The profile name only selects a folder under the OS application-data folder. The pattern excludes separators, dots and spaces, so it cannot reach outside.

**Migration and rollback.** None. Without a profile, Hub behaves as before. Delete a preview folder to discard it.
