# Project Hub

Local-first Windows desktop workspace for personal projects. Phase 0 provides a read-only shell, a browser demonstration and a standalone catalog reader. It does not yet create projects, scan drives, launch tools or call AI providers.

## Setup

Use Git, Node.js 24 LTS (CI uses 24.22.3), npm and pnpm 11.25.0. Run from the checkout root. Use the installed pnpm if it already matches. Otherwise run `npm install --global pnpm@11.25.0` in a user-owned Node installation. Cloud already includes Node, pnpm and Chromium.

```sh
pnpm install --frozen-lockfile
pnpm exec install-electron
pnpm dev
```

Open http://127.0.0.1:3000 in a local browser. Demo workspace contains six synthetic projects. Stop Vite before running tests. From Cloud use the platform preview controls if available. No secrets, paid AI subscriptions, database server or environment file needed. Initial downloads require the npm registry, GitHub release assets and, if needed, Playwright browser downloads. Keep proxy and CA verification enabled. When using an HTTP proxy for Electron downloads set ELECTRON_GET_USE_PROXY to 1.

On Cloud shells with a read-only home, set these before installing or running pnpm.

```sh
export XDG_CACHE_HOME=/workspace/project-hub-tools/.cache
export XDG_DATA_HOME=/workspace/project-hub-tools/.data
export npm_config_cache=/tmp/project-hub-npm
export ELECTRON_GET_USE_PROXY=1
```

The checkout has its own lockfile and scripts. The separate onboarding fixture is unnecessary. Do not run its server concurrently on port 3000. For intentional dependency changes use pnpm, review versions and install scripts, and commit both manifest and lockfile. Only esbuild's install hook is allowed. Electron uses its explicit installer. Squirrel is unused.

## Commands

| Command | Behavior |
|---|---|
| pnpm dev | Browser mode with Vite hot reload |
| pnpm build | Bundle web, preload, desktop main and Node reader into dist |
| pnpm desktop | Build and launch Electron on a graphical host. Uses a real user profile with an initially empty catalog |
| pnpm service | After build, print one in-memory v1 snapshot. For persistence use `node dist/service.cjs path/to/new.sqlite` under an existing writable directory |
| pnpm test | Vitest with temporary SQLite files and synthetic inputs |
| pnpm e2e | Playwright starts Vite and runs browser scenarios. Screenshot in test-results/portfolio.png |
| pnpm check | Biome TypeScript checks, TypeScript compiler, Vitest, production build and Playwright |
| pnpm exec biome check --write . | Apply formatting and safe fixes to configured TypeScript sources |

If /usr/bin/chromium is absent install the browser with `pnpm exec playwright install chromium`. On a bare Linux runner use `pnpm exec playwright install --with-deps chromium` with appropriate system privileges. After building, run `pnpm exec electron . --smoke` or on headless Linux `pnpm exec electron . --ozone-platform=headless --smoke`. Exit 0 requires the local empty view via IPC and no renderer require. A nested sandbox may prevent Chromium startup. Use a sandbox-capable host, keep Chromium protections enabled.

## Windows builds and test releases

The Verify and package workflow runs on PRs, main pushes and manual dispatch. The Windows x64 job runs `pnpm package:win` with electron-builder and NSIS. It checks unpacked startup, computes SHA-256, installs silently in a disposable directory and checks installed startup. Download project-hub-windows-x64 from a trusted green run within 14 days. No release is automatically published.

1. Verify the source revision, tests and installer hash using `Get-FileHash .\Project-Hub-Setup-0.1.0.exe` in the extracted artifact folder. Compare to SHA256SUMS.txt. This checks corruption only.
2. These builds are unsigned. Use a disposable Windows x64 test account. Follow B01 in [BACKLOG](BACKLOG.md) before wider distribution. Do not bypass enterprise restrictions.
3. For a release, review licenses, sign with a separately secured release workflow, verify signatures, record migration and rollback results, bump package version, tag the reviewed commit and attach verified artifacts, checksums and notes with maintainer approval. Signing and publishing are future work. Preserve profiles before rollback. Never open a newer schema with an older binary.

## Design and contribution

Start with [vision](VISION.md), [requirements](REQUIREMENTS.md), [roadmap](ROADMAP.md), [backlog](BACKLOG.md) and [contributor guidance](AGENTS.md). See [architecture](ARCHITECTURE.md), [data model](DATA_MODEL.md), [local API](API_SPEC.md), [UX](UX_SPEC.md), [security](SECURITY.md), [tools](TOOL_SPEC.md), [pipelines](PIPELINE_SPEC.md) and [decision records](docs/adr).
