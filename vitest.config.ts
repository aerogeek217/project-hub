import { defineConfig } from "vitest/config";

// Hosted Windows disk operations can exceed the five-second default during
// concurrent backup, restore and migration tests. Keep local timeouts unchanged.
export default defineConfig({
  test: {
    testTimeout:
      process.platform === "win32" && process.env.GITHUB_ACTIONS === "true" ? 30000 : 5000,
  },
});
