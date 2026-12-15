import { CircleHelp } from "lucide-react";
import { useId, useRef } from "react";

export function Help({ label, children }: { label: string; children: string }) {
  const id = useId();
  const ref = useRef<HTMLSpanElement>(null);
  function show(button: HTMLButtonElement) {
    const el = ref.current;
    if (!el) return;
    el.showPopover();
    const r = button.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(r.left, innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = `${
      r.bottom + el.offsetHeight + 14 > innerHeight
        ? Math.max(8, r.top - el.offsetHeight - 6)
        : r.bottom + 6
    }px`;
  }
  function hide() {
    ref.current?.hidePopover();
  }
  return (
    <>
      <button
        type="button"
        className="hint"
        aria-label={label}
        aria-describedby={id}
        onFocus={(e) => show(e.currentTarget)}
        onMouseEnter={(e) => show(e.currentTarget)}
        onMouseLeave={hide}
        onBlur={hide}
        onClick={(e) => show(e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && ref.current?.matches(":popover-open")) {
            e.preventDefault();
            hide();
          }
        }}
      >
        <CircleHelp size={16} />
      </button>
      <span popover="manual" className="hint-body" role="tooltip" ref={ref} id={id}>
        {children}
      </span>
    </>
  );
}
