import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CliLocale } from "@niloofar/core";

/** Persisted per-user CLI configuration stored outside the repository. */
export interface CliConfig {
  langCli?: CliLocale;
}

/** Storage abstraction for local CLI configuration. */
export interface ConfigStore {
  load(): Promise<CliConfig>;
  save(config: CliConfig): Promise<void>;
}

/** Resolve the per-user Niloofar directory (`~/.niloofar` or `NILOOFAR_HOME`). */
export function resolveNiloofarHome(): string {
  const override = process.env.NILOOFAR_HOME?.trim();
  if (override !== undefined && override.length > 0) {
    return override;
  }
  return path.join(os.homedir(), ".niloofar");
}

function isCliLocale(value: unknown): value is CliLocale {
  return value === "en" || value === "fgl";
}

function parseConfigJson(raw: string): CliConfig {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return {};
    }
    const candidate = parsed as Record<string, unknown>;
    if (isCliLocale(candidate.langCli)) {
      return { langCli: candidate.langCli };
    }
    return {};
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

  /** Persist CLI configuration atomically to disk. */
  async save(config: CliConfig): Promise<void> {
    const dir = path.dirname(this.filePath);
    await mkdir(dir, { recursive: true });
    const tempPath = `${this.filePath}.tmp`;
    const payload = `${JSON.stringify(config, null, 2)}\n`;
    await writeFile(tempPath, payload, "utf8");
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
