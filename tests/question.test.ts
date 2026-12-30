import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { answerOf, questionPage } from "../packages/core/question";

const htmlOf = (url: string) =>
  decodeURIComponent(url.replace("data:text/html;charset=utf-8,", ""));

test("a title in a question is text, and so is a command, with its spaces (PH-180)", () => {
  const html = htmlOf(
    questionPage({
      message: `Remove “<img src=x onerror=alert(1)></h1>\ud800”?`,
      detail: `git  push\n  --force <script>x</script> & "more"`,
      buttons: ["Cancel", `Yes" autofocus onclick="x`],
    }),
  );
  expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;&lt;/h1&gt;\ufffd");
  expect(html).toContain(
    "git  push\n  --force &lt;script&gt;x&lt;/script&gt; &amp; &quot;more&quot;",
  );
  expect(html).not.toMatch(/<(script|img)/);
  // Only Cancel has the focus, and it comes first.
  expect(html.match(/ autofocus>/g)).toHaveLength(1);
  expect(html).toContain("<button autofocus>Cancel</button>");
  // Only Cancel stays in sight of a long text. What says yes comes after all of it.
  expect(html.match(/[^{}]+(?=\{position:sticky)/g)).toEqual(["\n.no"]);
  expect(html).toMatch(/<\/main><div class="no">.+<\/div><div class="yes"><form [^>]+\/1">/);
  // And it shows only once nothing is left to scroll, also where the text is a line too long.
  expect(html).toContain(
    ".yes form{animation:wait linear;animation-timeline:scroll(root);animation-range:0 calc(100% - 4px)}",
  );
  expect(html).toContain("@keyframes wait{from,to{visibility:hidden}}");
  expect(html).toContain("default-src 'none'");
});

test("only the address of one of its buttons is an answer (PH-180)", () => {
  expect([0, 1, 2].map((n) => answerOf(`https://answer.invalid/${n}?`, 3))).toEqual([0, 1, 2]);
  for (const other of [
    "https://answer.invalid/3",
    "https://answer.invalid/-1",
    "https://answer.invalid/01",
    "https://answer.invalid/",
    "https://answer.invalid/1/2",
    "https://answer.invalid.example/1",
    "http://answer.invalid/1",
    "file:///1",
  ])
    expect(answerOf(other, 3)).toBeUndefined();
});

test("every question outside the page has Hub's own window, and nothing but the desktop opens one (PH-180)", () => {
  const folders = [
    "apps/desktop",
    "apps/service",
    "apps/web",
    "packages/core",
    "packages/platform",
  ];
  const files = folders.flatMap((folder) =>
    readdirSync(folder)
      .filter((name) => /\.tsx?$/.test(name))
      .map((name) => ({
        name: `${folder}/${name}`,
        text: readFileSync(join(folder, name), "utf8"),
      })),
  );
  const having = (text: string) =>
    files.filter((file) => file.text.includes(text)).map(({ name }) => name);
  expect(having("showMessageBox")).toEqual([]);
  expect(having("askOwner")).toEqual(["apps/desktop/main.ts", "apps/desktop/question.ts"]);
  const own = files.find(({ name }) => name === "apps/desktop/question.ts")?.text ?? "";
  expect(own).toContain("javascript: false");
  expect(own).not.toMatch(/ipcMain|preload:/);
});
