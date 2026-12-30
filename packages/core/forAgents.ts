/** A line that says that the rest is for agents: a heading, in bold or with a colon. */
const heading =
  /^ {0,3}(?:(#{1,6})[ \t]+(?:\*\*)?for agents(?:\*\*)?:?(?:\*\*)?[ \t]*#*|(?:\*\*|__)for agents:?(?:\*\*|__):?|for agents:)[ \t]*$/i;
/** The same in bold with a colon or a full stop, and what it says right behind it. */
const begins = /^ {0,3}(\*\*|__)for agents(?:[:.]\1|\1[:.])[ \t]+(\S.*)$/i;
/** What the owner goes by when they check the work is theirs, wherever an agent put it. */
const criteria =
  /^ {0,3}(?:#{1,6}[ \t]+)?(?:\*\*|__)?(?:acceptance criteria|done when)(?![\p{L}\p{N}])/iu;
const level = /^ {0,3}(#{1,6})(?=[ \t]|$)/;
const fence = /^ {0,3}(`{3,}|~{3,})/;
/**
 * A description in two parts: what is written for the owner, and what stands under "For agents"
 * (B232, PH-127). That goes on until a heading that isn't under it, or until what the work is
 * checked by, and what follows is the owner's again. Without such a line, or with nothing for the
 * owner, all of it is theirs.
 */
export function partsOf(text: string): { own: string; agents?: string } {
  const own: string[][] = [[]];
  const agents: string[] = [];
  let open = "";
  /** The level of the heading that the agents' part has, and 0 while the text is the owner's. */
  let under = 0;
  for (const line of text.split(/\r?\n/)) {
    const mark = fence.exec(line)?.[1];
    if (mark && !open) open = mark;
    else if (mark && open && mark[0] === open[0] && mark.length >= open.length) open = "";
    const here = open ? null : heading.exec(line);
    const said = open ? undefined : begins.exec(line)?.[2];
    if (here || said) {
      // One more inside the part is a line of it.
      if (under) agents.push(line);
      else if (said) agents.push(said);
      under = here?.[1]?.length ?? 7;
      continue;
    }
    const at = open ? undefined : level.exec(line)?.[1]?.length;
    if (under && !open && (criteria.test(line) || (at && under < 7 && at <= under))) {
      under = 0;
      own.push([]);
    }
    (under ? agents : own.at(-1))?.push(line);
  }
  const parts = own.map((lines, i) => {
    const said = lines.join("\n");
    // A line drawn between the two belongs to neither.
    const ends = i < own.length - 1 || under > 0;
    return (ends ? said.replace(/(?:^|\n)[ \t]*(?:-{3,}|\*{3,}|_{3,})\s*$/, "") : said).trimEnd();
  });
  const theirs = parts.filter((one) => one.trim()).join("\n\n");
  const rest = agents
    .join("\n")
    .replace(/^(?:[ \t]*\n)+/, "")
    .trimEnd();
  return theirs && rest ? { own: theirs, agents: rest } : { own: text };
}
