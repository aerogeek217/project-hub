/** A line that says that the rest is for agents, as a heading, in bold or with a colon. */
const heading =
  /^ {0,3}(?:#{1,6}[ \t]+(?:\*\*)?for agents(?:\*\*)?:?(?:\*\*)?[ \t]*#*|(\*\*|__)for agents:?\1:?|for agents:)[ \t]*$/i;
const fence = /^ {0,3}(`{3,}|~{3,})/;
/**
 * A description in two parts: what is written for the owner, and what stands under "For agents"
 * (B232, PH-127). Without such a line, or with nothing before it, all of it is the owner's.
 */
export function partsOf(text: string): { own: string; agents?: string } {
  const lines = text.split(/\r?\n/);
  let open = "";
  for (const [i, line] of lines.entries()) {
    const mark = fence.exec(line)?.[1];
    if (mark && !open) open = mark;
    else if (mark && open && mark[0] === open[0] && mark.length >= open.length) open = "";
    if (open || !heading.test(line)) continue;
    // A line drawn between the two belongs to neither.
    const own = lines
      .slice(0, i)
      .join("\n")
      .replace(/(?:^|\n)[ \t]*(?:-{3,}|\*{3,}|_{3,})\s*$/, "")
      .trimEnd();
    const agents = lines
      .slice(i + 1)
      .join("\n")
      .replace(/^(?:[ \t]*\n)+/, "")
      .trimEnd();
    return own.trim() && agents ? { own, agents } : { own: text };
  }
  return { own: text };
}
