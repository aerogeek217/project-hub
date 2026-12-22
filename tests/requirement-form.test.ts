import { createElement, type MouseEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, expect, test, vi } from "vitest";
import type { WorkInput } from "../packages/contracts/work";
import {
  answering,
  type FormFor,
  type Kept,
  RequirementForms,
} from "../packages/core/requirementForms";
import { draftOf, proposedDifferences, reading } from "../packages/core/requirementPage";
import { workspace } from "../packages/core/work";
import { bench, issue, texts } from "./fixtures/requirements";

/* What the project page draws of a requirement (B62). It reads the window as it loads. */
type Page = typeof import("../apps/web/Requirements") & typeof import("../apps/web/Focus");
let page: Page;
beforeAll(async () => {
  vi.stubGlobal("location", { protocol: "file:" });
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  page = { ...(await import("../apps/web/Requirements")), ...(await import("../apps/web/Focus")) };
});

test("a change is drawn whole on both sides, however long and wherever it differs (B62)", () => {
  const b = bench();
  // Long enough to be cut anywhere else on the page, by characters and by lines.
  const long = `${"It holds its pitch from a cold start. ".repeat(20)}It ends `;
  const many = `${Array.from({ length: 30 }, (_, i) => `Line ${i + 1}`).join("\n")}\nIt ends `;
  const id = b.need("Stay in tune", {
    statement: `${long}well.`,
    criteria: [{ text: `${many}well.` }],
  });
  b.propose({ statement: `${long}badly.` }, id);
  const drawn = () => {
    const list = proposedDifferences(b.state.p, b.view(id));
    const html = renderToStaticMarkup(
      createElement(page.Differences, { list, sides: ["Now", "Proposed"] }),
    );
    expect(html).not.toMatch(/Show all|\u2026/);
    return html.split("<small>Proposed</small>");
  };
  const [now, proposed] = drawn();
  expect(now).toContain("It ends well.");
  expect(proposed).toContain("It ends badly.");
  b.settle(id, "keep");
  // An agent writes less than the owner may, so its own text is the short one here.
  b.propose({ criteria: [{ n: 1, text: "It ends badly." }] }, id);
  const [before, after] = drawn();
  expect(before).toContain("Line 30\nIt ends well.");
  expect(after).toContain("It ends badly.");
});

test("only the first click of a double-click answers, and a key always does (B62)", () => {
  const press = vi.fn();
  const click = (detail: number) => page.firstClick(press)({ detail } as MouseEvent);
  click(1);
  expect(press).toHaveBeenCalledTimes(1);
  // The second half of a double-click, and a third, land on whatever came under the pointer.
  click(2);
  click(3);
  expect(press).toHaveBeenCalledTimes(1);
  // Enter and Space send a click with no count.
  click(0);
  expect(press).toHaveBeenCalledTimes(2);
});

test("a held Enter answers once, and still breaks lines while the owner writes (B62)", () => {
  const press = (key: string, repeat: boolean, tagName: string) => {
    const preventDefault = vi.fn();
    page.notHeld({ key, repeat, target: { tagName } as unknown as EventTarget, preventDefault });
    return preventDefault.mock.calls.length === 0;
  };
  expect(press("Enter", false, "INPUT")).toBe(true);
  // The next note's form is under the key by then, in its title or on its button.
  expect(press("Enter", true, "INPUT")).toBe(false);
  expect(press("Enter", true, "BUTTON")).toBe(false);
  expect(press("Enter", true, "TEXTAREA")).toBe(true);
  expect(press("a", true, "INPUT")).toBe(true);
});

/** Forms with what the owner typed, on a synthetic project. */
function typing() {
  const b = bench();
  const forms = new RequirementForms();
  const type = (form: FormFor, title: string, more: Partial<Kept> = {}) => {
    const base = form.view && reading(form.view, answering(form));
    const fresh = draftOf(base);
    const at = forms.key(b.state.p, form);
    forms.drafts.set(at, { draft: { ...fresh, title }, fresh, ...(base && { base }), ...more });
    return at;
  };
  const opened = (form: FormFor) => forms.open(b.state.p, form)?.draft.title;
  return { b, forms, type, opened };
}

test("each form about a requirement has a name of its own, and the bar leads back to it (B62)", () => {
  const { b, forms } = typing();
  const id = b.need("Stay in tune");
  const work = b.act(issue("Tune the filter"));
  const fields = { kind: "Requirement", title: "Battery", body: "A day", source: 1 };
  const note = b.act({ type: "document", fields } as WorkInput);
  b.propose({ title: "Stay in tune all day" }, id);
  const asked = b.propose({ title: "Fold flat" });
  const { p } = b.state;
  const doc = workspace(p).documents.get(note);
  if (!doc) throw Error("No note");
  const views = [b.view(id), b.view(asked)] as const;
  const places = [
    [{ view: views[0] }, { requirement: id, write: {} }],
    [
      { view: views[0], change: true },
      { requirement: id, write: { change: true } },
    ],
    [{ view: views[1] }, { requirement: asked, write: {} }],
    [{ note: doc }, { write: { note } }],
    [{}, { write: {} }],
  ] as const;
  const names = places.map(([form]) => forms.key(p, form));
  expect(new Set(names).size).toBe(places.length);
  expect(names.map((name) => page.formPlace(p, name))).toEqual(places.map(([, to]) => to));
  // An answer in Triage or the panel has no form: its line leads to the requirement.
  expect(page.formPlace(p, id)).toEqual({ requirement: id });
  // Work opens as before, and so does anything of another project's.
  expect(page.formPlace(p, work)).toBeUndefined();
  expect(page.formPlace(p, forms.key({ id: "another" }, {}))).toBeUndefined();
  // Once the change is answered its form is the one for the text.
  b.settle(id, "keep");
  expect(page.formPlace(b.state.p, names[1] ?? "")).toEqual({ requirement: id, write: {} });
});

test("what was typed on a proposal goes on in the next form once that is answered elsewhere (B62)", () => {
  for (const outcome of ["accept", "keep"] as const) {
    const { b, forms, type, opened } = typing();
    const id = b.need("Stay in tune");
    b.propose({ title: "Stay in tune all day" }, id);
    const change = type({ view: b.view(id), change: true }, "Mine");
    forms.missed.set(change, "Nothing was saved.");
    // It waits for its own form while the change does.
    expect(opened({ view: b.view(id) })).toBeUndefined();
    b.settle(id, outcome);
    // A save that is out keeps its draft where it is until that is answered.
    forms.saves.set(change, new Promise(() => {}));
    expect(opened({ view: b.view(id) })).toBeUndefined();
    forms.saves.delete(change);
    const text = forms.key(b.state.p, { view: b.view(id) });
    expect(forms.open(b.state.p, { view: b.view(id) })).toMatchObject({
      draft: { title: "Mine" },
      base: { answers: expect.any(Number) },
      was: change,
    });
    expect([...forms.drafts.keys()]).toEqual([text]);
    expect([...forms.missed]).toEqual([[text, "Nothing was saved."]]);
    // Another change isn't what it was typed on.
    b.propose({ title: "Stay in tune all night" }, id);
    expect(opened({ view: b.view(id), change: true })).toBeUndefined();
    expect(opened({ view: b.view(id) })).toBe("Mine");
  }
});

test("what was typed on a proposal waits while the text has a draft too, and a new one's goes on (B62)", () => {
  const { b, forms, type, opened } = typing();
  const id = b.need("Stay in tune");
  b.propose({ title: "Stay in tune all day" }, id);
  type({ view: b.view(id), change: true }, "On the change");
  const text = type({ view: b.view(id) }, "On the text");
  b.settle(id, "keep");
  expect(opened({ view: b.view(id) })).toBe("On the text");
  forms.drafts.delete(text);
  expect(opened({ view: b.view(id) })).toBe("On the change");
  const asked = b.propose({ title: "Fold flat" });
  type({ view: b.view(asked) }, "Fold");
  b.settle(asked, "accept");
  expect(opened({ view: b.view(asked) })).toBe("Fold");
});

test("a new requirement that was saved after all never starts the next one (B62)", () => {
  const { b, forms, type, opened } = typing();
  const more = { statement: "It fits.", criteria: texts("In a coat", "In a bag") };
  const id = b.need("Fit in a pocket", more);
  const { p } = b.state;
  const saved = draftOf(b.record(id));
  const criteria = saved.criteria.map(({ text }, i) => ({ id: `new-${i}`, text }));
  const draft = { ...saved, criteria };
  const at = type({}, "", { draft, tried: id });
  forms.missed.set(at, "Hub couldn't confirm that this was saved.");
  // The bar's line about it leads to what was saved.
  expect(forms.place(p, at)).toEqual({ requirement: id });
  expect(opened({})).toBeUndefined();
  expect([forms.drafts.size, forms.missed.size]).toEqual([0, 0]);
  // Changed since then, it is still the one that was typed. With more typed it is another one.
  b.change(id, { title: "Fit in a purse" });
  type({}, "", { draft, tried: id });
  expect(opened({})).toBeUndefined();
  type({}, "", { draft: { ...draft, title: "Survive a drop" }, tried: id });
  expect(opened({})).toBe("Survive a drop");
  expect(forms.place(b.state.p, at)).toEqual({ write: {} });
  // While nobody can say it was saved, the form keeps it.
  type({}, "", { draft, tried: crypto.randomUUID() });
  expect(opened({})).toBe("Fit in a pocket");
  expect(forms.place(p, at)).toEqual({ write: {} });
});
