# 0042 · Release builds on demand

Accepted. Implemented in B48. Covers F05, with F01 and ADR 0001. Since B208 there are no builds for a Mac (ADR 0034).

The Verify and package workflow built, install-tested and uploaded the Windows installer and all four macOS images on every PR and every main push. Most PRs change no packaging, and the owner installs a build only now and then. Each run spent most of its time packaging, and the uploaded artifacts expired after 14 days, so finding a build to install meant searching workflow runs. The owner treats installers as occasional releases.

**Decision.**

- **Verify** (`verify.yml`) runs on every PR, main push and manual dispatch on Linux and Windows. It runs `pnpm check` and the standalone catalog check. For each system that is four jobs beside each other: the code (`pnpm check:code`), the server's tests (`pnpm test:server`), and the browser tests in two halves. On Windows it also starts the unpackaged desktop app in smoke mode, so a PR still proves desktop startup. It builds no installers.
- **Release** (`release.yml`) holds the packaging job from ADR 0001: the Windows installer with unpacked and installed smoke tests. It also zips the tested app folder so it can run without setup. A manual run uploads artifacts for 14 days and publishes nothing. A `v*` tag runs the same job, checks that the tag matches package.json's version, and then a separate job creates a GitHub prerelease with the files and one SHA256SUMS.txt.
- Only the publish job gets `contents: write`, and only on a tag. The packaging job keeps read-only permission, reads no secrets and does not persist the checkout credential. Releases stay prereleases, because the builds are not code signed.

**Tradeoff.** A PR that breaks packaging, such as an electron-builder configuration or bundled resource change, is no longer caught by its own checks. Run Release on the branch for packaging changes before merging. The unpackaged smoke test still covers startup, preload and IPC.

**Cost.** Hosted runners are free for this public repository. If it becomes private, their minutes count against the plan's allowance.

No catalog or contract change. Roll back by restoring the packaging steps in `verify.yml` from the commit before B48 and deleting `release.yml`. Published prereleases can be deleted on GitHub.
