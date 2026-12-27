/*
 * What this server uses of Cloudflare, by its docs of December 2026, and nothing more. Its own
 * package of types has everything else too, and would be one more thing to keep up to date.
 */
declare module "cloudflare:workers" {
  type SqlValue = string | number | null | ArrayBuffer | Uint8Array;
  interface SqlCursor {
    toArray(): Record<string, SqlValue>[];
    readonly rowsRead: number;
    readonly rowsWritten: number;
  }
  export interface DurableObjectStorage {
    readonly sql: {
      exec(query: string, ...values: SqlValue[]): SqlCursor;
      readonly databaseSize: number;
    };
    transactionSync<T>(run: () => T): T;
    deleteAll(): Promise<void>;
  }
  export interface DurableObjectState {
    readonly id: { readonly name?: string };
    readonly storage: DurableObjectStorage;
  }
  export class DurableObject<Env = unknown> {
    constructor(ctx: DurableObjectState, env: Env);
    protected readonly ctx: DurableObjectState;
    protected readonly env: Env;
  }
  export interface DurableObjectNamespace<T> {
    idFromName(name: string): unknown;
    get(id: unknown): {
      [K in keyof T]: T[K] extends (...args: infer A) => infer R
        ? (...args: A) => Promise<Awaited<R>>
        : never;
    };
  }
}
