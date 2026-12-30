import { Maximize2, Minimize2 } from "lucide-react";

/** Takes an issue or a picture over the whole width, or back. It says what a press does (PH-148). */
export function FullWidth({ on, set }: { on: boolean; set: (on: boolean) => void }) {
  const does = on ? "Exit full width" : "Full width";
  const Icon = on ? Minimize2 : Maximize2;
  return (
    <button
      type="button"
      className="soft full-width"
      title={does}
      aria-label={does}
      onClick={() => set(!on)}
    >
      <Icon size={15} aria-hidden="true" />
    </button>
  );
}
