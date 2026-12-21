import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { contextFolder } from "../apps/desktop/context";
import { chooseProfile, profileTitle } from "../apps/desktop/profile";

/* A named profile keeps a preview copy of Hub apart from the everyday one (ADR 0045). */

test("no profile means the everyday profile", () => {
  expect(chooseProfile(["electron", ".", "--smoke"], {})).toEqual({});
  expect(chooseProfile([], { PROJECT_HUB_PROFILE: "" })).toEqual({});
  expect(profileTitle()).toBe("Project Hub");
});

test("a profile comes from the argument or the environment, without letter case", () => {
  expect(chooseProfile(["--profile=Preview"], {})).toEqual({ name: "preview" });
  expect(chooseProfile([], { PROJECT_HUB_PROFILE: " owner-ui-2 " })).toEqual({
    name: "owner-ui-2",
  });
  expect(chooseProfile(["--profile=preview"], { PROJECT_HUB_PROFILE: "PREVIEW" })).toEqual({
    name: "preview",
  });
  expect(profileTitle("preview")).toBe("Project Hub (preview)");
});

test("a bad or conflicting profile is an error, never the everyday profile", () => {
  for (const argv of [
    ["--profile"],
    ["--profile="],
    ["--profile=../escape"],
    ["--profile=a/b"],
    ["--profile=-leading"],
    ["--profile=has space"],
    [`--profile=${"x".repeat(33)}`],
    ["--profile=one", "--profile=two"],
  ])
    expect(chooseProfile(argv, {})).toHaveProperty("error");
  expect(chooseProfile(["--profile=one"], { PROJECT_HUB_PROFILE: "two" })).toHaveProperty("error");
  expect(chooseProfile([], { PROJECT_HUB_PROFILE: "..\\up" })).toHaveProperty("error");
});

test("a named profile suggests its own context folder", () => {
  const root = mkdtempSync(join(tmpdir(), "hub-profile-"));
  try {
    const everyday = contextFolder({
      profile: join(root, "a"),
      home: root,
      readOnly: true,
      projects: () => [],
      fingerprint: () => "",
    });
    const preview = contextFolder({
      profile: join(root, "b"),
      home: root,
      name: profileTitle("preview"),
      readOnly: true,
      projects: () => [],
      fingerprint: () => "",
    });
    expect(everyday.state().folder).toBe(join(root, "Project Hub"));
    expect(preview.state().folder).toBe(join(root, "Project Hub (preview)"));
    everyday.stop();
    preview.stop();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
