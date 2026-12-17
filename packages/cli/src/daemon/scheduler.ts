import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { err, ok, type Result } from "@niloofar/core";

const execFileAsync = promisify(execFile);

/** Default Windows Task Scheduler name for background toast polling. */
export const DEFAULT_DAEMON_TASK_NAME = "NiloofarDaemon";

/** Command runner abstraction for Task Scheduler calls (`schtasks.exe`). */
export type CommandExecFn = (file: string, args: readonly string[]) => Promise<void>;

/** Options for installing or uninstalling the Windows Task Scheduler entry. */
export interface DaemonSchedulerOptions {
  taskName?: string;
  platform?: NodeJS.Platform;
  nodeExecPath?: string;
  entryScriptPath?: string;
  execCmd?: CommandExecFn;
}

function defaultExecCmd(file: string, args: readonly string[]): Promise<void> {
  return execFileAsync(file, [...args], { windowsHide: true }).then(() => undefined);
}

/** Resolve the `tsx` loader to an absolute file URL so `.ts` runs work from any working directory. */
export function resolveTsxImportUrl(): string {
  try {
    return import.meta.resolve("tsx");
  } catch {
    return "tsx";
  }
}

/** Resolve the runnable CLI entrypoint path (preferring built `dist/main.js` when present). */
export async function resolveDaemonEntryPath(
  argvEntry: string | undefined = process.argv[1],
): Promise<string> {
  const candidate = argvEntry !== undefined && argvEntry.length > 0 ? path.resolve(argvEntry) : "";
  if (candidate.endsWith(".ts")) {
    const distCandidate = candidate
      .replace(/([/\\])src([/\\])/, "$1dist$2")
      .replace(/\.ts$/, ".js");
    try {
      await access(distCandidate);
      return distCandidate;
    } catch {
      // Fall through to module-relative dist lookup before falling back to .ts.
    }
  } else if (candidate.length > 0) {
    return candidate;
  }

  const moduleDistCandidate = fileURLToPath(new URL("../main.js", import.meta.url));
  try {
    await access(moduleDistCandidate);
    return moduleDistCandidate;
  } catch {
    return candidate;
  }
}

/** Build the Windows Task Scheduler `/TR` command string (cwd-independent, never embeds secrets). */
export function buildDaemonTaskCommand(
  nodeExecPath: string,
  entryScriptPath: string,
  tsxImportSpecifier: string = resolveTsxImportUrl(),
): string {
  if (entryScriptPath.endsWith(".ts")) {
    return `"${nodeExecPath}" --conditions=development --import "${tsxImportSpecifier}" "${entryScriptPath}" daemon run`;
  }
  return `"${nodeExecPath}" "${entryScriptPath}" daemon run`;
}

/** Register Windows logon autostart for `niloofar daemon run` via `schtasks`. */
export async function installDaemonTask(
  options: DaemonSchedulerOptions = {},
): Promise<Result<{ taskName: string }>> {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32") {
    return err("err.unexpected");
  }

  const taskName = options.taskName ?? DEFAULT_DAEMON_TASK_NAME;
  const nodeExecPath = options.nodeExecPath ?? process.execPath;
  const entryScriptPath = options.entryScriptPath ?? (await resolveDaemonEntryPath());
  if (entryScriptPath.length === 0) {
    return err("err.unexpected");
  }

  const taskCommand = buildDaemonTaskCommand(nodeExecPath, entryScriptPath);
  const execCmd = options.execCmd ?? defaultExecCmd;

  await execCmd("schtasks.exe", [
    "/Create",
    "/TN",
    taskName,
    "/TR",
    taskCommand,
    "/SC",
    "ONLOGON",
    "/RL",
    "LIMITED",
    "/F",
  ]);
  return ok({ taskName });
}

/** Remove the Windows logon autostart task via `schtasks`. */
export async function uninstallDaemonTask(
  options: DaemonSchedulerOptions = {},
): Promise<Result<{ taskName: string }>> {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32") {
    return err("err.unexpected");
  }

  const taskName = options.taskName ?? DEFAULT_DAEMON_TASK_NAME;
  const execCmd = options.execCmd ?? defaultExecCmd;

  await execCmd("schtasks.exe", ["/Delete", "/TN", taskName, "/F"]);
  return ok({ taskName });
}
