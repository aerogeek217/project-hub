/** Finds the questions in what an agent wrote (B144). Pure text: what they mean for an answer is in ownerAsks.ts. */

/** Something Hub shows as it stands, such as code or an address, is no question. */
const shown = /`[^`]*`|\bhttps?:\/\/\S+/g;
const closers = String.raw`[)\]*_]*`;
const ends = new RegExp(String.raw`(?<=[.!?]${closers}["'\u201d\u2019]?)\s+`);
const asks = new RegExp(String.raw`\?${closers}$`);
/**
 * A question that the next words answer, such as "Is it faster? Yes, by a fifth." Words that only
 * start so are none, as in "Blue or green? No strong preference."
 */
const answers = /^(?:yes|no|nope)(?:[,.;:!]|\s+[\u2013\u2014-]\s|$)/i;
/** Inside quotes that aren't closed, as in: It asks "Delete it? This can't be undone." */
const quoting = (text: string) =>
  (text.match(/"/g)?.length ?? 0) % 2 === 1 ||
  (text.match(/\u201c/g)?.length ?? 0) > (text.match(/\u201d/g)?.length ?? 0);
const fewestWords = 3;
const longest = 300;
/** How many show at most, so that a long text doesn't take the page. */
const most = 5;

/**
 * The questions in what an agent wrote, as it wrote them. It goes by the question mark at the end
 * of a sentence. A quoted one belongs to something else, such as a window that asks.
 */
export function questionsIn(...texts: (string | undefined)[]): string[] {
  const found = texts.flatMap((text) =>
    (text ?? "").split(/\r?\n/).flatMap((line) => {
      const bare = line.trim().replace(/^(?:[-*\u2022\u2013#>]+|\(?\d{1,3}[.)])\s+/, "");
      const sentences = bare.split(ends);
      return sentences.filter((one, i) => {
        const said = one.replace(shown, "x");
        return (
          asks.test(said) &&
          !quoting(sentences.slice(0, i + 1).join(" ")) &&
          one.split(/\s+/).length >= fewestWords &&
          !answers.test(sentences[i + 1] ?? "")
        );
      });
    }),
  );
  return [...new Set(found)]
    .slice(0, most)
    .map((one) => (one.length > longest ? `${one.slice(0, longest - 1).trimEnd()}\u2026` : one));
}
