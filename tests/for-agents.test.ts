import { expect, test } from "vitest";
import { partsOf } from "../packages/core/forAgents";

test("what is under For agents is a part of its own, however the line is written (B232, PH-127)", () => {
  for (const line of [
    "## For agents",
    "### For agents:",
    "**For agents**",
    "**For agents:**",
    "**For agents**:",
    "# **For agents**",
    "For agents:",
    "for agents:  ",
  ])
    expect(partsOf(`Boil it.\n\n${line}\n\n- src/kettle.ts\n`), line).toEqual({
      own: "Boil it.",
      agents: "- src/kettle.ts",
    });
  // A line drawn before it goes with it, and Windows line ends change nothing.
  expect(partsOf("Boil it.\r\n\r\n---\r\n\r\n**For agents**\r\nTwo\r\n\r\nThree")).toEqual({
    own: "Boil it.",
    agents: "Two\n\nThree",
  });
});

test("everything else stays whole (B232)", () => {
  for (const text of [
    "",
    "Boil it.",
    "This is good for agents: they read less.",
    "For agents and people",
    "**For agents** it is easy.",
    // Nothing for the owner, so nothing is folded away.
    "## For agents\n\nsrc/kettle.ts",
    "---\n\n## For agents\n\nsrc/kettle.ts",
    // Nothing for agents.
    "Boil it.\n\n## For agents\n\n",
    "```md\n## For agents\n```\nBoil it.",
    "~~~\n```\n## For agents\n~~~",
  ])
    expect(partsOf(text), text).toEqual({ own: text });
  // Only the first one counts, and what looks like one in code doesn't.
  expect(partsOf("A\n```\n## For agents\n```\nB\n## For agents\nC\n## For agents\nD")).toEqual({
    own: "A\n```\n## For agents\n```\nB",
    agents: "C\n## For agents\nD",
  });
});
