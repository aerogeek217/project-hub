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
  // In bold with a colon or a full stop, it can go on in the same line.
  for (const line of ["**For agents:** in", "**For agents**: in", "**For agents.** in"])
    expect(partsOf(`Boil it.\n\n${line} src/kettle.ts\nLook there first.`), line).toEqual({
      own: "Boil it.",
      agents: "in src/kettle.ts\nLook there first.",
    });
  // A line drawn before it goes with it, and Windows line ends change nothing.
  expect(partsOf("Boil it.\r\n\r\n---\r\n\r\n**For agents**\r\nTwo\r\n\r\nThree")).toEqual({
    own: "Boil it.",
    agents: "Two\n\nThree",
  });
});

test("what the work is checked by is never collapsed, and neither is what comes after the agents' part (B232)", () => {
  // The way the tool `issue` puts the two parts together.
  for (const line of [
    ...["Acceptance criteria", "## Acceptance criteria", "**Acceptance criteria**", "Done when:"],
    ...["**Done when:** it is quiet, and", "### Done when"],
  ])
    expect(partsOf(`Boil it.\n\n**For agents**\n- a.ts\n\n${line}\nIt whistles.`), line).toEqual({
      own: `Boil it.\n\n${line}\nIt whistles.`,
      agents: "- a.ts",
    });
  // A heading that isn't under it ends it, and one that is doesn't.
  expect(partsOf("A\n\n## For agents\nB\n\n### Files\nC\n\n## Cost\n40 euros")).toEqual({
    own: "A\n\n## Cost\n40 euros",
    agents: "B\n\n### Files\nC",
  });
  expect(partsOf("## For agents\nB\n\n## Done when\nIt whistles.")).toEqual({
    own: "## Done when\nIt whistles.",
    agents: "B",
  });
  // In code it is no heading.
  expect(partsOf("A\n\n## For agents\n```\n## Done when\n```\nB").own).toBe("A");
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
