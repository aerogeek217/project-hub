import type { Page } from "@playwright/test";

/**
 * Puts what has the focus right above the owner's answer, makes that half as high again, and lets
 * the page move only then. With `scroll` the owner scrolls to the top in between. `scroller` is the box that scrolls, or the
 * page itself. Says how often the page asked to move, and where it was before and after.
 */
export const grow = (page: Page, scroller: string | null, scroll: boolean) =>
  page.evaluate(
    async ({ scroller, scroll }) => {
      const at = scroller ? document.querySelector(scroller) : document.scrollingElement;
      const answer = document.querySelector<HTMLElement>(".whole-answer");
      if (!at || !answer) throw Error("There is no answer to grow");
      /** Until what the browser tells about sizes has been told. */
      const told = () =>
        new Promise<void>((done) => {
          const { port1, port2 } = new MessageChannel();
          port1.onmessage = () => done();
          const watch = new ResizeObserver(() => {
            watch.disconnect();
            port2.postMessage(0);
          });
          watch.observe(answer);
        });
      // The answer may move along until it stands at the bottom, so this takes a few steps.
      for (let step = 0; step < 9; step++) {
        const focus = document.activeElement?.getBoundingClientRect().bottom ?? 0;
        const box = scroller ? at.getBoundingClientRect().bottom : window.innerHeight;
        at.scrollTop += focus + 14 - Math.min(box, answer.getBoundingClientRect().top);
      }
      const real = window.requestAnimationFrame;
      const asked: FrameRequestCallback[] = [];
      window.requestAnimationFrame = (run) => asked.push(run);
      const was = at.scrollTop;
      const more = document.createElement("div");
      more.style.height = `${answer.offsetHeight / 2}px`;
      answer.append(more);
      await told();
      if (scroll) at.scrollTo({ top: 0, behavior: "instant" });
      for (const run of asked) run(performance.now());
      window.requestAnimationFrame = real;
      const is = at.scrollTop;
      more.remove();
      await told();
      return { asked: asked.length, was, is };
    },
    { scroller, scroll },
  );
