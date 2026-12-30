/** What Hub asks outside its page (PH-180). The first button is always the one that changes nothing. */
export type Question = {
  message: string;
  detail?: string;
  buttons: readonly [string, ...string[]];
};
/** How long a question shows before it takes a yes, so that a click meant for the page isn't one. */
export const yesAfter = 500;
const signs: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
/** Half a character, such as from a title that was cut, can't be in an address. */
const plain = (text: string) =>
  text.replace(/\p{Surrogate}/gu, "\ufffd").replace(/[&<>"']/g, (sign) => signs[sign] ?? "");
/** An address that leads nowhere: `.invalid` is never given to anybody. */
const answers = "https://answer.invalid/";
/** Which button that address belongs to, or nothing where it is none of them. */
export function answerOf(url: string, buttons: number): number | undefined {
  if (!url.startsWith(answers)) return undefined;
  const said = url.slice(answers.length).replace(/\?$/, "");
  const n = /^\d$/.test(said) ? Number(said) : -1;
  return n >= 0 && n < buttons ? n : undefined;
}
const style = `*{box-sizing:border-box}
html{background:#fff;color:#16211d;font:15px/1.5 'Segoe UI Variable Text','Segoe UI',system-ui,sans-serif}
body{margin:0;display:grid;grid-template-columns:minmax(112px,1fr) auto}
main{grid-column:1/-1;padding:22px 24px 4px;overflow-wrap:anywhere}
h1{margin:0;font-size:16px;line-height:1.45;font-weight:600}
p{margin:10px 0 0;font-size:14px;color:#33433f;white-space:pre-wrap}
form{margin:0;max-width:100%}
.no button{white-space:nowrap}
.no{position:sticky;bottom:0;grid-area:2/1/3/-1;display:grid;grid-template-columns:subgrid;align-items:end;justify-items:end;padding:18px 0 20px;background:#fff}
.yes{position:relative;grid-area:2/2;display:grid;gap:10px;padding:18px 24px 20px 10px}
.yes:empty{padding:0 14px 0 10px}
.yes form{animation:wait linear;animation-timeline:scroll(root);animation-range:0 calc(100% - 4px)}
@keyframes wait{from,to{visibility:hidden}}
.rest{visibility:hidden;position:absolute;inset:auto 0 100%;margin:0;padding:40px 24px 6px;background:linear-gradient(#fff0,#fff 65%);font-size:13px;font-weight:600;text-align:center;animation:rest linear;animation-timeline:scroll(root);animation-range:0 calc(100% - 4px)}
@keyframes rest{from,to{visibility:visible}}
button{min-height:38px;max-width:100%;padding:6px 14px;border:1px solid #cbd4ce;border-radius:8px;background:#fff;color:#16211d;font:inherit;font-size:14px;line-height:1.3;font-weight:600;overflow-wrap:anywhere;cursor:pointer}
button:hover{border-color:#8fa89c}
button:focus-visible{outline:3px solid #329681;outline-offset:1px}
.yes button{border-color:transparent;background:#1b6b55;color:#fff}
.yes button:hover{background:#14513f}
@media(forced-colors:active){button{border-color:ButtonText}}`;
/**
 * The page of a question, whole in its address. It has no script, may load nothing, and what
 * comes from elsewhere, such as a title, is text in it. Cancel always shows. The others stand below
 * the last line and show only at the end, so nobody says yes to a text whose end they weren't shown.
 */
export function questionPage({ message, detail = "", buttons }: Question): string {
  const policy = `default-src 'none'; style-src 'unsafe-inline'; form-action ${answers}; base-uri 'none'`;
  // As it is, with its lines and spaces: it can be a command that the owner allows.
  const says = detail && `<p id="more"><bdi>${plain(detail)}</bdi></p>`;
  const press = (label: string, n: number) =>
    `<form action="${answers}${n}"><button${n ? "" : " autofocus"}>${plain(label)}</button></form>`;
  const [no, ...yes] = buttons.map(press);
  // Shows only while there is more to scroll to.
  const rest = '<p class="rest" aria-hidden="true">Scroll down to read the rest</p>';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>Project Hub</title><style>${style}</style></head><body role="alertdialog" aria-labelledby="asks"${says ? ' aria-describedby="more"' : ""}><main><h1 id="asks"><bdi>${plain(message)}</bdi></h1>${says}</main><div class="no">${rest}${no}</div><div class="yes">${yes.join("")}</div></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}
