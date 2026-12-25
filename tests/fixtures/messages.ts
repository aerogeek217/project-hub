import type { Page } from "@playwright/test";
import { goTo, view } from "./nav";

/* What a test finds on Messages (B135). */

export const topics = (page: Page) =>
  view(page).getByRole("list", { name: "Topics" }).getByRole("listitem");
/** The button of a topic in the list. */
export const topicRow = (page: Page, says: string | RegExp) =>
  topics(page).getByRole("button", { name: says });
/** Shows the owner's topics, or all of them. */
export const showWhose = (page: Page, whose: "For you" | "All topics") =>
  view(page)
    .getByRole("group", { name: "Which topics" })
    .getByRole("button", { name: whose })
    .click();
/** A long run of messages between agents, as one line. */
export const fold = (page: Page, says: string | RegExp) =>
  topic(page).locator(".talk-fold").getByRole("button", { name: says });
/** The button that says what is new `above` or `below` what shows. */
export const hint = (page: Page, where: "above" | "below") =>
  topic(page).getByRole("button", { name: new RegExp(` ${where}$`) });
/** The topic that is open. */
export const topic = (page: Page) => view(page).getByRole("complementary", { name: "Topic" });
export const said = (page: Page, n: number) =>
  topic(page).getByRole("listitem", { name: `Message ${n}`, exact: true });
export const reply = (page: Page) => topic(page).getByRole("form", { name: "Reply" });
export const replyText = (page: Page) => reply(page).getByRole("textbox");
/** The answer of a closed topic, over its messages. */
export const answer = (page: Page) =>
  topic(page).getByRole("region", { name: /^(Answer|Decision)$/ });
/** Who takes part, in the line under the title. */
export const people = (page: Page) => topic(page).locator(".talk-people > .text-link");
/** What is said over the reply: who can read it, or what came of the last press. */
export const note = (page: Page) => topic(page).locator(".talk-note");
/** Chooses from the menu of the topic. */
export async function pick(page: Page, name: string) {
  await topic(page).getByRole("button", { name: "More for this topic" }).click();
  await topic(page).getByRole("button", { name, exact: true }).click();
}
/** Chooses from the menu of one message. */
export async function pickFor(page: Page, n: number, name: string) {
  await said(page, n).hover();
  await said(page, n).getByRole("button", { name: "More for this message" }).click();
  await said(page, n).getByRole("button", { name, exact: true }).click();
}
export async function send(page: Page, text: string) {
  await replyText(page).fill(text);
  // It is called by whether it answers a question.
  await reply(page)
    .getByRole("button", { name: /^(Reply|Answer)$/ })
    .click();
}
export async function openTopic(page: Page, says: string | RegExp) {
  await goTo(page, "Messages");
  await topicRow(page, says).click();
}
/** How an agent starts one. */
export const start = (subject: string, body: string, more: object = {}) => ({
  action: {
    type: "start",
    kind: "question",
    subject,
    body,
    to: null,
    audience: "project",
    ...more,
  },
});
/** How an agent or the owner writes in it. */
export const says = (discussion: string, body: string, more: object = {}) => ({
  discussion,
  action: { type: "reply", to: null, body, ...more },
});
/** Nothing sticks out at the side. */
export const tooWide = (page: Page) =>
  page.evaluate(() => {
    const { scrollWidth, clientWidth } = document.documentElement;
    return scrollWidth - clientWidth;
  });
