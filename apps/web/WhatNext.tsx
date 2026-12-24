import type { Told } from "../../packages/core/whatNext";
import { Named } from "./Said";

/** Such a line inside another, with each name in its own direction. */
export const Line = ({ is }: { is: Told }) => <Named text={is.text} name={is.names} />;
/** The line above the title of what is open in the Inbox, which that title is described by. */
export const whatId = "what-it-is";
/** What the owner is looking at and who it is from, above its title. The same everywhere (B139). */
export const WhatItIs = ({ is, id }: { is: Told; id?: string }) => (
  <p className="what-it-is" id={id}>
    <Line is={is} />
  </p>
);
/** What their answer does, beside the buttons that give it. */
export const NextStep = ({ next, id }: { next: Told; id?: string }) => (
  <p className="next-step" id={id}>
    <Line is={next} />
  </p>
);
