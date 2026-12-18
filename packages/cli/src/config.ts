import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CliLocale } from "@niloofar/core";

/** Persisted per-user CLI configuration stored outside the repository. */
export interface CliConfig {
  langCli?: CliLocale;
  apiUrl?: string;
  apiToken?: string;
}

/** Resolved remote connection parameters for the CLI client. */
export interface RemoteConnectionConfig {
  apiUrl?: string;
  apiToken?: string;
}

/** Storage abstraction for local CLI configuration. */
export interface ConfigStore {
  load(): Promise<CliConfig>;
  save(config: CliConfig): Promise<void>;
}

/** Resolve the per-user Niloofar directory (`~/.niloofar` or `NILOOFAR_HOME`). */
export function resolveNiloofarHome(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.NILOOFAR_HOME?.trim();
  if (override !== undefined && override.length > 0) {
    return override;
  }
  return path.join(os.homedir(), ".niloofar");
}

function isCliLocale(value: unknown): value is CliLocale {
  return value === "en" || value === "fgl";
}

/** Validate and normalize an HTTP/HTTPS Worker base URL (stripping trailing slashes). */
export function normalizeApiUrl(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (trimmed.length === 0) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

/** Resolve remote API URL and Bearer token from env overrides or saved config. */
export function resolveRemoteConnection(
  config: CliConfig,
  env: NodeJS.ProcessEnv = process.env,
): RemoteConnectionConfig {
  const rawUrl = env.NILOOFAR_API_URL ?? config.apiUrl;
  const rawToken = env.NILOOFAR_API_TOKEN ?? config.apiToken;

  const result: RemoteConnectionConfig = {};
  if (rawUrl !== undefined) {
    const normalizedUrl = normalizeApiUrl(rawUrl);
    if (normalizedUrl !== null) {
      result.apiUrl = normalizedUrl;
    }
  }
  if (rawToken !== undefined) {
    const trimmedToken = rawToken.trim();
    if (trimmedToken.length > 0) {
      result.apiToken = trimmedToken;
    }
  }
  return result;
}

function parseConfigJson(raw: string): CliConfig {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return {};
    }
    const candidate = parsed as Record<string, unknown>;
    const config: CliConfig = {};
    if (isCliLocale(candidate.langCli)) {
      config.langCli = candidate.langCli;
    }
    if (typeof candidate.apiUrl === "string") {
      const normalized = normalizeApiUrl(candidate.apiUrl);
      if (normalized !== null) {
        config.apiUrl = normalized;
      }
    }
    if (typeof candidate.apiToken === "string" && candidate.apiToken.trim().length > 0) {
      config.apiToken = candidate.apiToken.trim();
    }
    return config;
  } catch {
    return {};
  }
}

/** JSON-file-backed CLI configuration store (default `~/.niloofar/config.json`). */
export class FileConfigStore implements ConfigStore {
  readonly filePath: string;

  constructor(filePath: string = path.join(resolveNiloofarHome(), "config.json")) {
    this.filePath = filePath;
  }

  /** Load saved CLI configuration, returning `{}` on first run or missing file. */
  async load(): Promise<CliConfig> {
    try {
      const content = await readFile(this.filePath, "utf8");
      return parseConfigJson(content);
    } catch {
      return {};
    }
  }

  /** Persist CLI configuration atomically to disk with owner-only file permissions. */
  async save(config: CliConfig): Promise<void> {
    const dir = path.dirname(this.filePath);
    await mkdir(dir, { recursive: true });
    const tempPath = `${this.filePath}.tmp`;
    const payload = `${JSON.stringify(config, null, 2)}\n`;
    await writeFile(tempPath, payload, { encoding: "utf8", mode: 0o600 });
    await rename(tempPath, this.filePath);
  }
}

/** In-memory CLI config store for deterministic unit tests. */
export class InMemoryConfigStore implements ConfigStore {
  private config: CliConfig;

  constructor(initial: CliConfig = {}) {
    this.config = { ...initial };
  }

  /** Return a copy of the stored config. */
  load(): Promise<CliConfig> {
    return Promise.resolve({ ...this.config });
  }

  /** Replace stored config in memory. */
  save(config: CliConfig): Promise<void> {
    this.config = { ...config };
    return Promise.resolve();
  }
}
