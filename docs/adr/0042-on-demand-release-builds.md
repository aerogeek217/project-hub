# 0042 · Release builds on demand

Accepted. Implemented in B48. Covers F05 and F07, with F01 and ADRs 0001 and 0034. Amends ADR 0034's packaging section, which put macOS packaging in the verify matrix.

The Verify and package workflow built, install-tested and uploaded the Windows installer and all four macOS images on every PR and every main push. Most PRs change no packaging, and the owner installs a build only now and then. Each run spent most of its time packaging, and the uploaded artifacts expired after 14 days, so finding a build to install meant searching workflow runs. The owner builds locally on a Mac for day-to-day use and treats installers as occasional releases.

**Decision.**

- **Verify** (`verify.yml`) runs on every PR, main push and manual dispatch on Linux, Windows and macOS. It runs `pnpm check` and the standalone catalog check. For each system that is three jobs beside each other: everything but the browser tests (`pnpm check:code`), and the browser tests in two halves. As one job it took longer on a Mac than the 40 minutes a job has. On Windows and macOS it also starts the unpackaged desktop app in smoke mode, so a PR still proves desktop startup on both systems. It builds no installers.
- **Release** (`release.yml`) holds the packaging jobs from ADRs 0001 and 0034 unchanged: the Windows installer with unpacked and installed smoke tests, and the macOS images with signature, architecture, image and installed smoke checks. Windows also zips the tested app folder so it can run without setup. A manual run uploads artifacts for 14 days and publishes nothing. A `v*` tag runs the same jobs, checks that the tag matches package.json's version, and then a separate job creates a GitHub prerelease with the files and one SHA256SUMS.txt.
- Only the publish job gets `contents: write`, and only on a tag. The packaging jobs keep read-only permission, read no secrets and do not persist the checkout credential. Releases stay prereleases, because the builds are not code signed or notarized.

**Tradeoff.** A PR that breaks packaging, such as an electron-builder configuration or bundled resource change, is no longer caught by its own checks. Run Release on the branch for packaging changes before merging. The unpackaged smoke test still covers startup, preload and IPC. The macOS job no longer needs `CSC_FOR_PULL_REQUEST`, because release builds never run for a pull request.

**Cost.** Hosted runners are free for this public repository. If it becomes private, the verify matrix's macOS minutes count ten times against the plan's allowance, and the macOS row can move to the owner's local `pnpm check`.

No catalog or contract change. Roll back by restoring the packaging steps in `verify.yml` from the commit before B48 and deleting `release.yml`. Published prereleases can be deleted on GitHub.
