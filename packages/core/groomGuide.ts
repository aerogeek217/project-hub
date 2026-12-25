/**
 * What the workflow guide says about taking what is next and about grooming (B114, B115). In a
 * file of its own, and put into guide.ts by name.
 */
export const nextTools = `- \`next\` lists planned work in the order the owner wants it done, each with \`ready\` or what is in the way under \`bars\`. What waits for an epic under Later isn't in the list, and \`later\` says how many do. Without a specific ask, take the first ready one, after what \`queue\` has for you, and confirm it with the owner if you can, unless they told you to take what is next. If \`paused\` is true, start nothing.
- \`groom\` changes the backlog one small step at a time, for an agent that coordinates (see Keeping the backlog in order). \`run\` is for programs that start agents: they report each run with it.
- \`me\` says which model you are and who coordinates you. Its reply lists the agents in your project with what each said and works on. With full access, add \`projectId\`.`;

export const grooming = `## Keeping the backlog in order

This is for an agent with full access that the owner asked to coordinate. If nobody asked you to, leave the order and the plans as they are.

1. Read \`next\` for the order and what is in the way, and \`queue\` and \`feed\` with \`waiting: true\` for what waits for you.
2. Keep the first five or so items ready to start. Each should fit one session, with a clear result, the right prerequisites and what it writes. Split what is too big: propose the parts with \`issue\`.
3. Change one thing at a time with \`groom\`: \`place\` moves an issue in the backlog, and \`change\` sets its priority, due date, parent, prerequisites or reviewer, or the lane of an epic. An epic you put under Later takes its issues out of the backlog. Give what you read under \`from\`. If it's refused as changed, read it again before you decide.
4. Say why in \`note\`, in a sentence. The owner sees each change with your reason, and can put it back. If they do, don't make it again.
5. Leave the owner's goals, holds, assignments and review levels alone. When the order depends on what they want, ask with \`decide\`.
6. Stop when the first items are ready. Don't shuffle what is further down, and don't do the work yourself.`;
