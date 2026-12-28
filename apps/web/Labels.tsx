import { ChevronDown, X } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import type { Definition } from "../../packages/contracts/preferences";

// The parent always has the whole assignment, even before blur or an Enter key.
export function Labels({
  label,
  rows,
  value,
  change,
  placeholder,
  name,
}: {
  label: string;
  rows: Definition[];
  value: string;
  change: (value: string) => void;
  placeholder?: string;
  name?: string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, show] = useState(false);
  const [index, highlight] = useState(-1);
  const [draft, type] = useState("");
  const query = draft && value.endsWith(draft) ? draft : "";
  const parts = (query ? value.slice(0, -query.length) : value)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const selected = new Set(parts.map((s) => s.toLowerCase()));
  const q = query.trim().toLowerCase();
  const matches = rows.filter(
    (r) => !selected.has(r.name.toLowerCase()) && r.name.toLowerCase().includes(q),
  );
  const options = matches
    .slice(0, 80)
    .map((r) => ({ name: r.name, color: r.color, create: false }));
  if (q && !selected.has(q) && !matches.some((r) => r.name.toLowerCase() === q))
    options.push({ name: query.trim(), color: "#45877a", create: true });
  function update(items: string[], text = "") {
    type(text);
    highlight(-1);
    change([...items, text].filter(Boolean).join(", "));
  }
  function choose(text: string) {
    const match = rows.find((r) => r.name.toLowerCase() === text.trim().toLowerCase());
    update(
      selected.has(text.trim().toLowerCase()) ? parts : [...parts, match?.name ?? text.trim()],
    );
    input.current?.focus();
  }
  useLayoutEffect(() => {
    const el = panel.current,
      anchor = input.current?.parentElement;
    if (!open || !el || !anchor) return;
    function place() {
      if (!el || !anchor) return;
      const box = anchor.getBoundingClientRect();
      const below = window.innerHeight - box.bottom;
      const above = below < 190 && box.top > below;
      Object.assign(el.style, {
        left: `${box.left}px`,
        width: `${box.width}px`,
        top: above ? "auto" : `${box.bottom + 4}px`,
        bottom: above ? `${window.innerHeight - box.top + 4}px` : "auto",
        maxHeight: `${Math.min(232, (above ? box.top : below) - 10)}px`,
      });
    }
    place();
    el.showPopover();
    const observer = new ResizeObserver(place);
    observer.observe(anchor);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      el.hidePopover();
    };
  }, [open]);
  useLayoutEffect(() => {
    if (index >= 0) panel.current?.children[index]?.scrollIntoView({ block: "nearest" });
  }, [index]);
  return (
    <div className="labels">
      <label htmlFor={id}>{label}</label>
      {name && <input type="hidden" name={name} value={value} />}
      <div className="chipbox">
        {parts.map((s, i) => (
          <button
            type="button"
            key={s + String(i)}
            aria-label={`Remove ${s}`}
            onClick={() => {
              update(
                parts.filter((_, j) => i !== j),
                query,
              );
              input.current?.focus();
            }}
          >
            <i
              className="dot"
              style={{ background: rows.find((r) => r.name === s)?.color ?? "#45877a" }}
            />
            {s}
            <X size={12} />
          </button>
        ))}
        <input
          id={id}
          ref={input}
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          autoComplete="off"
          aria-activedescendant={open && options[index] ? `${id}-${index}` : undefined}
          value={query}
          placeholder={parts.length ? "Add…" : (placeholder ?? "Search or create…")}
          onClick={() => show(true)}
          onFocus={() => show(true)}
          onBlur={() => {
            show(false);
            if (query) chooseOnBlur();
          }}
          onChange={(e) => {
            const tokens = e.target.value.split(",");
            const last = tokens.pop() ?? "";
            update([...parts, ...tokens.map((v) => v.trim()).filter(Boolean)], last);
            show(true);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape" && open) {
              e.preventDefault();
              e.stopPropagation();
              show(false);
              highlight(-1);
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              show(true);
              highlight(
                e.key === "ArrowDown"
                  ? Math.min(index + 1, options.length - 1)
                  : index < 0
                    ? options.length - 1
                    : Math.max(0, index - 1),
              );
            }
            if (e.key === "Enter") {
              e.preventDefault();
              choose(options[index]?.name ?? query);
            }
            if (e.key === "Backspace" && !query && parts.length) update(parts.slice(0, -1));
          }}
        />
        <label className="open-labels" htmlFor={id} aria-hidden>
          <ChevronDown size={15} />
        </label>
      </div>
      <div
        className="label-menu"
        ref={panel}
        id={`${id}-list`}
        popover="manual"
        role="listbox"
        aria-label={`${label} suggestions`}
      >
        {open &&
          options.map((r, i) => (
            <button
              key={r.name}
              id={`${id}-${i}`}
              type="button"
              tabIndex={-1}
              role="option"
              aria-selected={index === i}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(r.name)}
            >
              <i className="dot" style={{ background: r.color }} />
              {r.create ? `Create “${r.name}”` : r.name}
            </button>
          ))}
        {!options.length && <small>Type a name to create a label.</small>}
      </div>
    </div>
  );
  function chooseOnBlur() {
    const match = rows.find((r) => r.name.toLowerCase() === q);
    update(selected.has(q) ? parts : [...parts, match?.name ?? query.trim()]);
  }
}
