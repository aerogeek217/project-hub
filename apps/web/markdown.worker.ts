import { formatMarkdown } from "./markdownLex";

/**
 * Formats one document off the main thread for the Docs reader (B66). The
 * reader stops this worker when it runs long, so a document that is slow to
 * format cannot freeze the window. It gets text and sends back plain tokens.
 */
self.onmessage = (event: MessageEvent<unknown>) => {
  self.postMessage(typeof event.data === "string" ? formatMarkdown(event.data) : { failed: true });
};
