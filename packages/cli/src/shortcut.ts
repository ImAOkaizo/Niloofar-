import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { err, ok, type Result } from "@niloofar/core";
import { resolveNiloofarHome } from "./config.js";
import { resolveDaemonEntryPath } from "./daemon/scheduler.js";

/** Name of the short launch command. */
export const SHORTCUT_NAME = "nilo";

/** Error codes returned by the shortcut helpers (they are also i18n keys). */
export type ShortcutErrorCode = "cli.shortcut_windows_only" | "cli.shortcut_needs_build";

/** Options for installing or removing the `nilo` shortcut files. */
export interface ShortcutOptions {
  platform?: NodeJS.Platform;
  nodeExecPath?: string;
  entryScriptPath?: string;
  niloofarHome?: string;
}

/** Folder that holds the shortcut files (`~/.niloofar/bin`). */
export function resolveShortcutDir(niloofarHome: string = resolveNiloofarHome()): string {
  return path.join(niloofarHome, "bin");
}

/** `nilo.cmd` for PowerShell and cmd; contains no secrets. */
export function buildCmdShim(nodeExecPath: string, entryScriptPath: string): string {
  return ["@echo off", `"${nodeExecPath}" "${entryScriptPath}" %*`, ""].join("\r\n");
}

/** Extension-less `nilo` for Git Bash; contains no secrets. */
export function buildBashShim(nodeExecPath: string, entryScriptPath: string): string {
  const unixish = (value: string): string => value.replace(/\\/g, "/");
  return [
    "#!/usr/bin/env bash",
    `exec "${unixish(nodeExecPath)}" "${unixish(entryScriptPath)}" "$@"`,
    "",
  ].join("\n");
}

function psQuote(value: string): string {
  return value.replace(/'/g, "''");
}

/** PowerShell statement (to paste once) that adds `binDir` to the user PATH if missing. */
export function buildAddToPathCommand(binDir: string): string {
  const dir = psQuote(binDir);
  return (
    "$p = [Environment]::GetEnvironmentVariable('Path','User'); " +
    `if (($p -split ';') -notcontains '${dir}') { ` +
    `[Environment]::SetEnvironmentVariable('Path', (([string]$p).TrimEnd(';') + ';${dir}'), 'User') }`
  );
}

/** PowerShell statement that removes `binDir` from the user PATH. */
export function buildRemoveFromPathCommand(binDir: string): string {
  const dir = psQuote(binDir);
  return (
    "$p = [Environment]::GetEnvironmentVariable('Path','User'); " +
    `[Environment]::SetEnvironmentVariable('Path', ((($p -split ';') | Where-Object { $_ -ne '${dir}' }) -join ';'), 'User')`
  );
}

/** Write `nilo.cmd` and `nilo` into `~/.niloofar/bin`. */
export async function installShortcut(
  options: ShortcutOptions = {},
): Promise<Result<{ binDir: string; files: string[] }, ShortcutErrorCode>> {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32") {
    return err("cli.shortcut_windows_only");
  }
  const nodeExecPath = options.nodeExecPath ?? process.execPath;
  const entry = options.entryScriptPath ?? (await resolveDaemonEntryPath());
  if (entry.length === 0 || entry.endsWith(".ts")) {
    return err("cli.shortcut_needs_build");
  }

  const binDir = resolveShortcutDir(options.niloofarHome);
  await mkdir(binDir, { recursive: true });
  const cmdPath = path.join(binDir, SHORTCUT_NAME + ".cmd");
  const bashPath = path.join(binDir, SHORTCUT_NAME);
  await writeFile(cmdPath, buildCmdShim(nodeExecPath, entry), "utf8");
  await writeFile(bashPath, buildBashShim(nodeExecPath, entry), "utf8");
  return ok({ binDir, files: [cmdPath, bashPath] });
}

/** Remove the shortcut files (the folder stays; PATH is left to the user). */
export async function uninstallShortcut(
  options: ShortcutOptions = {},
): Promise<Result<{ binDir: string }, ShortcutErrorCode>> {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32") {
    return err("cli.shortcut_windows_only");
  }
  const binDir = resolveShortcutDir(options.niloofarHome);
  await rm(path.join(binDir, SHORTCUT_NAME + ".cmd"), { force: true });
  await rm(path.join(binDir, SHORTCUT_NAME), { force: true });
  return ok({ binDir });
}
