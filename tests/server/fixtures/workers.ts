/** Stands in for `cloudflare:workers`, which only exists there. */
export class DurableObject {
  constructor(
    protected readonly ctx: unknown,
    protected readonly env: unknown,
  ) {}
}
