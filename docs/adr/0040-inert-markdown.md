# 0040 · Markdown rendered as inert elements

Accepted. Implemented in B46. Covers S02, with H21 and ADRs 0028, 0032 and 0037.

Briefs, item descriptions, history notes, documents, idea options, draft excerpts and dropped handoff notes are written by the owner and by agents, and agents write Markdown. Hub showed it as plain text, so a brief an agent filled from a README showed `#` headings and `-` bullets, and its line breaks ran together.

**Decision.** The renderer shows these fields as Markdown, and next actions as one line of inline Markdown. The `marked` package only tokenizes the text. A component in apps/web maps each token to a React element, so no HTML string is ever built or inserted. Headings, paragraphs, lists, task lists, quotes, code, tables, rules, bold, italic, strikethrough and inline code render. Everything else stays text:

- Raw HTML, including comments, shows as text, so nothing in a note is hidden from the owner.
- Links never navigate. The link text is followed by its target in brackets.
- Images never load. They show as `[image: alt]`.
- In a quote, a line that says where a link leads, such as `[1]: address`, shows as written (B65). Markdown uses such a line for the whole text. Hub puts what several people wrote in one text, each in a quote, so one of them could put words inside what another wrote. Outside a quote it works as usual, so a README keeps its links.
- Only common named entities and printable numeric references are decoded. Control and direction characters stay as written.

Titles, one-line summaries, harness text and held permission requests stay plain text.

**Why marked.** It is a small, widely used tokenizer with no dependencies and no install scripts, and its GFM tables and lists are hard to write correctly by hand. Its own HTML renderer is not used, so a sanitizer is not needed. A dev dependency pinned exactly, it is bundled into the renderer only.

**Tradeoff.** A long brief, such as a whole README, still renders at full length on Focus. Agents should keep briefs short. A future renderer change, or a marked token type this component does not know, falls back to the token's raw text, never to markup. Plain-text fields that happen to contain Markdown punctuation, such as `*` or `_`, may now show emphasis.

No catalog or contract change. Roll back by showing these fields as text again and removing the dependency.
