import { defineConfig } from "vitest/config";

// A Mac that is short of memory and hosted Windows with its slow disk can take longer than five
// seconds for a test that is right. On Linux the five seconds stay, so one that gets slow shows.
export default defineConfig({
  test: { testTimeout: process.platform === "linux" ? 5000 : 30000 },
});
