# 0038 · Remembered access for desktop agent apps

Accepted. Implemented in B44. Covers H32, with H16, A04, S02 and S03. Amends H16 and ADR 0009, under which every full-access grant ends when Hub exits. ADR 0043 amends the stable agent ID: claims belong to a session of the app, not to the whole app. ADR 0073 adds the setup for Antigravity.

The owner runs Claude and Codex as desktop apps, with no Node installed. Both start MCP servers from a fixed entry in their own config, and neither can take a token from a terminal. With grants that end at exit, the owner had to make a new grant at every start, paste it into each app's config, where it stayed as plain text, and restart each app.

**Remembered access.** In Agents › Access the owner names an app and chooses **Full access, remembered · for desktop apps**. After the same cancel-first native confirmation as other full access, naming what is kept and where, Hub makes a random 256-bit secret and a stable agent ID for the app. It writes the secret to its own file in Hub's data folder (`agents/<name>-<id>.grant`, mode 0600 in a 0700 folder) and keeps the list of remembered apps, with their secrets, the same way. At every start Hub opens each remembered app's channel again with the same secret and ID, so the app's setup never changes and its claims stay its own across restarts. Hub writes a missing grant file again at start. Only full access can be remembered; issue grants keep their one-hour limit.

**Setup without Node or a pasted token.** The client accepts `--grant-file <path>` and reads the file on every call, so a revoked or renewed grant needs no app restart. The app runs Hub's own executable with `ELECTRON_RUN_AS_NODE=1`, as the permission hook of ADR 0036 does. Each remembered app shows its setup for the Claude desktop app, Codex and Claude Code, with **Copy setup**. The setup holds paths only, never the secret. Hub never edits another app's config.

**Ending it.** Revoke forgets the app: its channel closes, its file and list entry are removed, and a later start does not reopen it. Revoke all does the same for every app. Pause all agents applies as to any grant. When Hub is closed, the app's calls report Hub unavailable. A start after a crash removes a socket file nothing answers at before listening again, and never takes over one that answers.

**What this accepts.** While Hub is open, any program running as the owner can read a grant file and act with full access, until the owner revokes it. Such a program can already read the catalog and the owner's other files, and native confirmations still guard moves, launches and paid requests. Keeping the secret in Hub's data folder, not in the apps' configs, keeps it out of synced or committed dotfiles and lets Revoke remove it. The macOS Keychain or Windows protection cannot be used, because the client must read the secret without Hub's help.

**Rejected.** Pasting a grant into each app's config at every start: the token stays in plain text in files people sync and share, and setup repeats every day. A reconnect button that issues new grants after each start: safer by a margin, but it keeps a daily step and still needs a file. Writing into the apps' configs for the owner: it changes files Hub does not own.

No catalog migration; the list is device-local. Roll back by revoking every remembered app, which removes their files.
