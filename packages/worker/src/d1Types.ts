/** Structural D1 metadata returned by Cloudflare D1 queries. */
export interface D1MetaLike {
  changes?: number;
  last_row_id?: number;
}

/** Structural D1 query result wrapper. */
export interface D1ResultLike<T = unknown> {
  results: T[];
  success: boolean;
  meta: D1MetaLike;
}

/** Structural D1 prepared statement contract compatible with Cloudflare Workers runtime. */
export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>>;
  run(): Promise<D1ResultLike>;
}

/** Structural D1 database binding contract compatible with Cloudflare Workers runtime. */
export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

/** Structural Workers scheduled event payload (expanded in Milestone 7). */
export interface ScheduledEventLike {
  scheduledTime: number;
  cron: string;
}

/** Structural Workers execution context contract. */
export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}

/** Worker environment bindings expected at runtime. */
export interface WorkerEnv {
  DB: D1DatabaseLike;
  API_TOKEN?: string;
  BOT_TOKEN?: string;
  WEBHOOK_SECRET?: string;
  OWNER_TELEGRAM_ID?: string;
}
