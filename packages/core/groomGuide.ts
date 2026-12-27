/**
 * What the workflow guide says about taking what is next and about grooming (B114, B115). In a
 * file of its own, and put into guide.ts by name.
 */
export const nextTools = `- If \`next\` says \`paused: true\`, start nothing.`;

export const grooming = `## Keeping the backlog in order

This is for an agent with full access that coordinates. If nobody asked you to, leave the order and the plans as they are.

1. Read \`next\` for the order and what is in the way, and \`queue\` and \`feed\` with \`waiting: true\` for what waits for you.
2. Keep the first five items ready to start. Each fits one session, with a clear result, its prerequisites and what it writes. Split what is too big: propose the parts with \`issue\`.
3. Change one thing at a time with \`groom\`. An epic you put under Later takes its issues out of the backlog.
4. The owner sees each change with your \`note\`, and can undo it. If they do, don't make it again.
5. Leave the owner's goals, holds, assignments and review levels alone. When the order depends on what they want, ask with \`decide\`.
6. Stop when those are ready. Leave the rest, and don't do the work yourself.`;
