import { execFile } from "node:child_process";
import { access, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { err, ok, type Result } from "@niloofar/core";
import { resolveNiloofarHome } from "../config.js";

const execFileAsync = promisify(execFile);

/** Default Windows Task Scheduler name for background toast polling. */
export const DEFAULT_DAEMON_TASK_NAME = "NiloofarDaemon";

/** Structured error codes returned by Task Scheduler helpers. */
export type DaemonSchedulerErrorCode = "err.unexpected" | "cli.daemon_access_denied";

/** Command runner abstraction for Task Scheduler calls (`schtasks.exe`). */
export type CommandExecFn = (file: string, args: readonly string[]) => Promise<void>;

/** Options for installing or uninstalling the Windows Task Scheduler entry. */
export interface DaemonSchedulerOptions {
  taskName?: string;
  platform?: NodeJS.Platform;
  nodeExecPath?: string;
  entryScriptPath?: string;
  niloofarHome?: string;
  launcherPath?: string;
  xmlPath?: string;
  execCmd?: CommandExecFn;
}

function defaultExecCmd(file: string, args: readonly string[]): Promise<void> {
  return execFileAsync(file, [...args], { windowsHide: true }).then(() => undefined);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Detect Task Scheduler / OS permission failures regardless of Windows locale details. */
export function isAccessDeniedError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const obj = error as Record<string, unknown>;
  if (obj.code === "EACCES" || obj.code === "EPERM" || obj.code === 5) {
    return true;
  }
  const parts = [
    typeof obj.message === "string" ? obj.message : "",
    typeof obj.stderr === "string" ? obj.stderr : "",
    typeof obj.stdout === "string" ? obj.stdout : "",
  ].join("\n");
  return /access\s+is\s+denied|access\s+denied|requires\s+elevation|0x80070005|دسترسی\s+رد\s+شد/i.test(
    parts,
  );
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

/** Build the underlying Node command string executed by the hidden launcher (no secrets). */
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

/** Build a VBScript launcher that runs `taskCommand` with `SW_HIDE` (zero console window). */
export function buildHiddenLauncherScript(taskCommand: string): string {
  const escapedCommand = taskCommand.replace(/"/g, '""');
  return [
    'Set shell = CreateObject("WScript.Shell")',
    `shell.Run "${escapedCommand}", 0, True`,
    "",
  ].join("\r\n");
}

/** Build Windows Task Scheduler XML allowing battery start/keep-alive, no time limit, and hidden run. */
export function buildDaemonTaskXml(launcherScriptPath: string): string {
  const escapedArgs = escapeXml(`"${launcherScriptPath}"`);
  return [
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    "  <Triggers>",
    "    <LogonTrigger>",
    "      <Enabled>true</Enabled>",
    "    </LogonTrigger>",
    "  </Triggers>",
    "  <Principals>",
    '    <Principal id="Author">',
    "      <LogonType>InteractiveToken</LogonType>",
    "      <RunLevel>LeastPrivilege</RunLevel>",
    "    </Principal>",
    "  </Principals>",
    "  <Settings>",
    "    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>",
    "    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>",
    "    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>",
    "    <AllowHardTerminate>true</AllowHardTerminate>",
    "    <StartWhenAvailable>true</StartWhenAvailable>",
    "    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>",
    "    <IdleSettings>",
    "      <StopOnIdleEnd>false</StopOnIdleEnd>",
    "      <RestartOnIdle>false</RestartOnIdle>",
    "    </IdleSettings>",
    "    <AllowStartOnDemand>true</AllowStartOnDemand>",
    "    <Enabled>true</Enabled>",
    "    <Hidden>true</Hidden>",
    "    <RunOnlyIfIdle>false</RunOnlyIfIdle>",
    "    <WakeToRun>false</WakeToRun>",
    "    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>",
    "    <Priority>7</Priority>",
    "  </Settings>",
    '  <Actions Context="Author">',
    "    <Exec>",
    "      <Command>wscript.exe</Command>",
    `      <Arguments>${escapedArgs}</Arguments>`,
    "    </Exec>",
    "  </Actions>",
    "</Task>",
    "",
  ].join("\r\n");
}

function resolveLauncherPath(options: DaemonSchedulerOptions): string {
  if (options.launcherPath !== undefined) {
    return options.launcherPath;
  }
  const baseHome = options.niloofarHome ?? resolveNiloofarHome();
  return path.join(baseHome, "daemon-launch.vbs");
}

/** Register Windows logon autostart (`wscript.exe` hidden, battery-safe, no time limit) via `schtasks`. */
export async function installDaemonTask(
  options: DaemonSchedulerOptions = {},
): Promise<Result<{ taskName: string }, DaemonSchedulerErrorCode>> {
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

  const launcherPath = resolveLauncherPath(options);
  const taskCommand = buildDaemonTaskCommand(nodeExecPath, entryScriptPath);
  const vbsContent = buildHiddenLauncherScript(taskCommand);
  const xmlContent = buildDaemonTaskXml(launcherPath);

  await mkdir(path.dirname(launcherPath), { recursive: true });
  await writeFile(launcherPath, vbsContent, { encoding: "utf8", mode: 0o600 });

  const xmlPath =
    options.xmlPath ??
    path.join(
      os.tmpdir(),
      `niloofar-daemon-${String(process.pid)}-${String(Date.now())}.xml`,
    );
  await mkdir(path.dirname(xmlPath), { recursive: true });
  await writeFile(
    xmlPath,
    Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xmlContent, "utf16le")]),
    { mode: 0o600 },
  );

  const execCmd = options.execCmd ?? defaultExecCmd;
  try {
    await execCmd("schtasks.exe", ["/Create", "/TN", taskName, "/XML", xmlPath, "/F"]);
    return ok({ taskName });
  } catch (error: unknown) {
    if (isAccessDeniedError(error)) {
      return err("cli.daemon_access_denied");
    }
    throw error;
  } finally {
    await rm(xmlPath, { force: true }).catch(() => undefined);
  }
}

/** Remove the Windows logon autostart task and hidden launcher script. */
export async function uninstallDaemonTask(
  options: DaemonSchedulerOptions = {},
): Promise<Result<{ taskName: string }, DaemonSchedulerErrorCode>> {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32") {
    return err("err.unexpected");
  }

  const taskName = options.taskName ?? DEFAULT_DAEMON_TASK_NAME;
  const execCmd = options.execCmd ?? defaultExecCmd;

  try {
    await execCmd("schtasks.exe", ["/Delete", "/TN", taskName, "/F"]);
  } catch (error: unknown) {
    if (isAccessDeniedError(error)) {
      return err("cli.daemon_access_denied");
    }
    throw error;
  }

  const launcherPath = resolveLauncherPath(options);
  await rm(launcherPath, { force: true }).catch(() => undefined);
  return ok({ taskName });
}
