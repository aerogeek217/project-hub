/**
 * Hub's client. The command that waits runs for hours, several at a time, so it loads nothing of
 * the connector, which needs twice the memory (B180, ADR 0087).
 */
if (process.argv[2] === "wait") void import("./wait").then(({ main }) => main());
else void import("./connector");
