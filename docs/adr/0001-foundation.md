# ADR 0001 · One workspace, shared core

Accepted for Phase 0. Windows is the deployment target and Linux is the primary development host. Electron supplies a consistent Chromium and Node runtime. A web-only client would need a separate privileged host. A second native stack would add a toolchain before platform requirements are stable.

Use pnpm workspaces with root-pinned development dependencies and relative source imports. Vite serves React. esbuild bundles main, preload and service through its JS API, avoiding platform-specific binary shims. Runtime code is bundled, so electron-builder needs no external production package tree. Split dependency ownership if packages become independently distributable.

Prefer browser controls, CSS and Lucide for the small shell. Evaluate shadcn/ui and Tailwind when patterns repeat, dnd-kit and TanStack Table with accessible work views, React Flow when graph editing exists and Octokit for D03. No compatibility claim for deferred libraries. Use strict Zod boundaries, Biome, TypeScript, Vitest and Playwright now. The lockfile records the tested graph.

Use electron-builder NSIS on Windows runners. An unsigned installer exercises packaging early. Signing and updates need a separate release decision.
