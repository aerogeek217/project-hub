import { Component, type RefObject } from "react";

type Size = { width: number; height: number };
const sizeOf = (one: Element): Size => {
  const { width, height } = one.getBoundingClientRect();
  return { width, height };
};
/** Half a pixel is no change, and only the way browsers round. */
const differ = (a: number, b: number) => Math.abs(a - b) > 0.5;
const free = (one: HTMLElement) => {
  if (one.dataset.kept === undefined) return;
  delete one.dataset.kept;
  delete one.dataset.tight;
  one.style.removeProperty("height");
  one.style.removeProperty("width");
  one.style.removeProperty("--kept");
};

/**
 * Keeps the height of each row and card on a page while the owner is in it, whatever it comes to
 * say, so that nothing below moves under their hands (B141, W21). It is for what is marked with
 * `data-keeps`, and `data-keeps="size"` keeps the width as well, for what stands beside others in a
 * line. Once one needs more room than it has it gets `data-tight`, and its styles say how it fits.
 * `turn` changes when everything is put in its place anew: then each is as big as it needs to be.
 */
export class KeepsSize extends Component<{
  box: RefObject<HTMLElement | null>;
  on: boolean;
  turn: unknown;
}> {
  /** What the owner pressed something in, until what comes of it is on the page. */
  private readonly pressed = new Set<HTMLElement>();
  /** What they open or close themselves takes the room it needs, and may move what is below. */
  private readonly press = ({ target }: Event) => {
    if (!(target instanceof Element) || !this.props.box.current?.contains(target)) return;
    const opens = !!target.closest("summary,[aria-expanded],[data-more]");
    let one = target.closest<HTMLElement>("[data-keeps]");
    for (; one; one = one.parentElement?.closest<HTMLElement>("[data-keeps]") ?? null) {
      if (opens) free(one);
      if (one.dataset.kept === undefined) this.pressed.add(one);
    }
    setTimeout(() => this.pressed.clear());
  };
  override componentDidMount() {
    document.addEventListener("click", this.press, true);
  }
  override componentWillUnmount() {
    document.removeEventListener("click", this.press, true);
  }
  /** What is in sight, or near: what is further away isn't laid out, and has no size to keep. */
  private all() {
    return [...(this.props.box.current?.querySelectorAll<HTMLElement>("[data-keeps]") ?? [])];
  }
  /** How big each is, just before the page changes. */
  override getSnapshotBeforeUpdate(before: { turn: unknown }) {
    const { box, on, turn } = this.props;
    if (!on || before.turn !== turn || !box.current) return null;
    const there = { contentVisibilityAuto: true };
    const had = this.all().filter((one) => one.checkVisibility(there));
    return {
      page: sizeOf(box.current).width,
      sizes: new Map(had.map((one) => [one, sizeOf(one)])),
    };
  }
  override componentDidUpdate(
    _before: unknown,
    _state: unknown,
    had: { page: number; sizes: Map<HTMLElement, Size> } | null,
  ) {
    const all = this.all();
    // In a page that is wider or narrower by now everything has another size.
    const page = this.props.box.current;
    for (const one of all) free(one);
    if (!had || !page || differ(sizeOf(page).width, had.page)) return;
    // All of them are measured before any is changed, so the page is laid out only once for it.
    const now = all.flatMap((one) => {
      const was = this.pressed.has(one) ? undefined : had.sizes.get(one);
      return was ? [{ one, was, is: sizeOf(one) }] : [];
    });
    for (const { one, was, is } of now) {
      const wide = one.dataset.keeps === "size" && differ(was.width, is.width);
      if (!wide && !differ(was.height, is.height)) continue;
      one.dataset.kept = "";
      if (is.height > was.height || (wide && is.width > was.width)) one.dataset.tight = "";
      one.style.height = `${was.height}px`;
      if (wide) one.style.width = `${was.width}px`;
      // Without a unit, for how many lines have room.
      one.style.setProperty("--kept", `${Math.round(was.height)}`);
    }
  }
  override render() {
    return null;
  }
}
