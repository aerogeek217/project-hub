import { expect, test } from "vitest";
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
