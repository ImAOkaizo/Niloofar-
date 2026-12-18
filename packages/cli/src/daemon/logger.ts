import { appendFile, mkdir, rename, stat } from "node:fs/promises";
import path from "node:path";
import type { Clock } from "@niloofar/core";
import { resolveNiloofarHome } from "../config.js";

const MAX_LOG_BYTES = 1024 * 1024;

/** Structured logger interface for background daemon activity. */
export interface DaemonLogger {
  readonly filePath: string;
  info(message: string): void;
  error(message: string): void;
  flush(): Promise<void>;
}

/** Resolve the per-user daemon log file path (`~/.niloofar/daemon.log`). */
export function resolveDaemonLogPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(resolveNiloofarHome(env), "daemon.log");
}

/** Strip known secrets and Bearer tokens from a log message before writing to disk. */
export function sanitizeDaemonLogText(
  message: string,
  secrets: readonly (string | undefined)[] = [],
): string {
  let sanitized = message.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]");
  for (const secret of secrets) {
    const trimmed = secret?.trim() ?? "";
    if (trimmed.length > 0) {
      sanitized = sanitized.split(trimmed).join("[REDACTED]");
    }
  }
  return sanitized.replace(/[\r\n]+/g, " ").trim();
}

/** Options for constructing `FileDaemonLogger`. */
export interface FileDaemonLoggerOptions {
  filePath?: string;
  clock?: Clock;
  secrets?: readonly (string | undefined)[];
  maxBytes?: number;
}

/** Append-only secret-redacting daemon log writer (`~/.niloofar/daemon.log`). */
export class FileDaemonLogger implements DaemonLogger {
  readonly filePath: string;
  private readonly clock: Clock;
  private readonly secrets: readonly (string | undefined)[];
  private readonly maxBytes: number;
  private queue: Promise<void> = Promise.resolve();
  private checkedRotation = false;

  constructor(options: FileDaemonLoggerOptions = {}) {
    this.filePath = options.filePath ?? resolveDaemonLogPath();
    this.clock = options.clock ?? { now: () => new Date() };
    this.secrets = options.secrets ?? [];
    this.maxBytes = options.maxBytes ?? MAX_LOG_BYTES;
  }

  /** Queue an INFO log line without throwing if disk writes fail. */
  info(message: string): void {
    this.enqueue("INFO", message);
  }

  /** Queue an ERROR log line without throwing if disk writes fail. */
  error(message: string): void {
    this.enqueue("ERROR", message);
  }

  /** Wait until all queued log writes have completed on disk. */
  flush(): Promise<void> {
    return this.queue;
  }

  private enqueue(level: "INFO" | "ERROR", message: string): void {
    const timestamp = this.clock.now().toISOString();
    const safeMessage = sanitizeDaemonLogText(message, this.secrets);
    const line = `${timestamp} [${level}] ${safeMessage}\n`;
    this.queue = this.queue.then(() => this.writeLine(line)).catch(() => undefined);
  }

  private async writeLine(line: string): Promise<void> {
    try {
      await mkdir(path.dirname(this.filePath), { recursive: true });
      if (!this.checkedRotation) {
        this.checkedRotation = true;
        try {
          const info = await stat(this.filePath);
          if (info.size >= this.maxBytes) {
            await rename(this.filePath, `${this.filePath}.1`);
          }
        } catch {
          // Ignore missing log file before first write.
        }
      }
      await appendFile(this.filePath, line, { encoding: "utf8", mode: 0o600 });
    } catch {
      // Logging must never interrupt reminder polling.
    }
  }
}
