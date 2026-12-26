import { defineConfig } from "vitest/config";

// A Mac that is short of memory and hosted Windows with its slow disk can take longer than five
// seconds for a test that is right. On Linux the five seconds stay, so one that gets slow shows.
export default defineConfig({
  test: {
    testTimeout: process.platform === "linux" ? 5000 : 30000,
    // Whatever a test writes, each store compares its saved states with the history as it closes (B160).
    env: { HUB_STRICT_STATE: "1" },
  },
});
