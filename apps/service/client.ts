/**
 * Hub's client. The command that waits runs for hours, several at a time, so it loads nothing of
 * the connector, which needs twice the memory (B180, ADR 0087). Nor does the one that ends a wait.
 */
const [, , command] = process.argv;
if (command === "wait") void import("./wait").then(({ main }) => main());
else if (command === "end-wait") void import("./endWait").then(({ main }) => main());
else void import("./connector");
