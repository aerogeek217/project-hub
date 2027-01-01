import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { appTexts, bare, bold, texts } from "./fixtures/app-texts";

/*
 * What the guide has in bold is on the screen just like that (PH-88, B183): it's the text of a
 * button, a heading or the like. A name keeps its comma and its full stop outside the bold. Bold
 * that isn't a name leads into a sentence, and either has its comma, colon or full stop inside
 * ("**To remove a project,** open…") or begins with A, An, The or To ("**A coordinator** is…").
 */

/** What the guide has where Hub puts a name or a number, as in "Waiting for {…}". */
const examples = ["Pocket Synth", "Planner", "Scout", "App", "PS-12"];
/** Bold that is no name of Hub. */
const others: Record<string, string> = {
  "Plugins → Installed → MCP Servers": "a page of Antigravity",
  "Copy Config File Path": "a button of Antigravity",
  "Knowledge Work": "a layout of Antigravity",
  "Software Engineering": "a layout of Antigravity",
  "Settings → General → Interface Layout": "a setting of Antigravity",
  Verify: "a workflow of this project on GitHub",
  Release: "a workflow of this project on GitHub",
  "Run workflow": "a button of GitHub",
  "Create key": "a button on the owner's website",
  "Create link": "a button on the owner's website",
  Download: "a button on the owner's website",
  "Delete link": "a button on the owner's website",
  "On the index": "a choice on the owner's website",
};
const key = /^(?:[a-z]|X|Enter|(?:Ctrl|Cmd)\+K|Shift\+Enter)$/;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether something is a name, for an app with these texts. */
function namesOf(all: readonly string[]) {
  const whole = new Set<string>();
  const patterns = new Map<string, RegExp>();
  for (const text of all) {
    // "Set up {…}" and "Show excluded ({…})" are also a name without what follows.
    const alone = text.replace(/^(?:\{…\}\s*)+/, "").replace(/[\s,:(]*\{…\}\)?$/, "");
    for (const one of [text, bare(text), bare(alone)]) {
      whole.add(one);
      const parts = one.split("{…}");
      if (parts.length > 1 && /\p{L}{2}/u.test(parts.join("")))
        patterns.set(one, new RegExp(`^${parts.map((part) => escaped(part)).join("(.+)")}$`));
    }
  }
  const value = (text: string) => whole.has(text) || examples.includes(text) || /^\d+$/.test(text);
  return (name: string) =>
    [name, bare(name)].some(
      (one) =>
        whole.has(one) ||
        [...patterns.values()].some((pattern) => pattern.exec(one)?.slice(1).every(value)),
    );
}

/** What is bold in a guide and should be a name, and isn't one. */
function unknown(guide: string, isName: (name: string) => boolean) {
  return bold(guide).flatMap(({ at, text, begins }) => {
    if (begins && (/[.,:]$/.test(text) || /^(?:An?|The|To) /.test(text))) return [];
    if (Object.hasOwn(others, text) || !/\p{L}/u.test(text) || key.test(text)) return [];
    // "Settings → Backup" is the way to a page, by the names one goes past.
    const wrong = text.split(" → ").filter((part) => /\p{L}/u.test(part) && !isName(part));
    const line = guide.slice(0, at).split("\n").length;
    return wrong.map((name) => `GUIDE.md:${line} ${name}`);
  });
}

const app = appTexts().flatMap(({ found }) => found.map(({ text }) => text));

test("every name in the guide is in a text of the app (PH-88, B183)", () => {
  const guide = readFileSync(new URL("../GUIDE.md", import.meta.url), "utf8");
  const isName = namesOf(app);
  expect(unknown(guide, isName)).toEqual([]);
  // Nothing is listed here that the guide doesn't have, or that Hub has too by now.
  const has = bold(guide).map(({ text }) => text);
  expect(Object.keys(others).filter((name) => !has.includes(name) || isName(name))).toEqual([]);
  expect(examples.filter((one) => !has.some((text) => text.includes(one)))).toEqual([]);
});

test("it finds a name that no text has, and takes one that Hub puts together", () => {
  const code = `const a = "Approve and close", b = \`Waiting for \${name}\`, c = \`Update \${n} projects\`;
const d = [<b><Icon /> Undo</b>, <b>Set up <i>{name}</i></b>, <b>Saved ({n})</b>, "Try again."];
const e = [\`\${what} with AI\`, "Sort projects", "Backup", "Back up now", \`\${who} \${did}\`];`;
  const isName = namesOf(texts("apps/web/made-up.tsx", code).map(({ text }) => text));
  const guide = `# Guide

**To close,** choose **Approve and close**. **The end** comes with **Undo** or **Try again**.

- **Waiting for Planner**, **Update 3 projects**, **Set up**, **Saved** and **Sort projects with AI**.
- **Backup → Back up now** or **x**. Not \`**this**\`.
- **Approve, close** is gone, **as is this,** and **Waiting for nobody**.
- **Backup → Back up** isn't there. **Take Away** neither.

| **Approve.** | **Update some projects** |
|---|---|

\`\`\`
**Nor this**
\`\`\`
`;
  expect(unknown(guide, isName)).toEqual([
    "GUIDE.md:7 Approve, close",
    "GUIDE.md:7 as is this,",
    "GUIDE.md:7 Waiting for nobody",
    "GUIDE.md:8 Back up",
    "GUIDE.md:8 Take Away",
    "GUIDE.md:10 Approve.",
    "GUIDE.md:10 Update some projects",
  ]);
});
