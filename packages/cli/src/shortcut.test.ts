import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "./cliRunner.js";
import { InMemoryConfigStore } from "./config.js";
import {
  buildAddToPathCommand,
  buildBashShim,
  buildCmdShim,
  buildRemoveFromPathCommand,
  installShortcut,
  uninstallShortcut,
} from "./shortcut.js";

const NODE = "C:\\Program Files\\nodejs\\node.exe";
const ENTRY = "C:\\Users\\me\\niloofar\\packages\\cli\\dist\\main.js";

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

describe("nilo shortcut", () => {
  it("builds shims that forward all arguments and contain no secrets", () => {
    const cmd = buildCmdShim(NODE, ENTRY);
    expect(cmd).toContain("@echo off");
    expect(cmd).toContain(`"${NODE}" "${ENTRY}" %*`);

    const bash = buildBashShim(NODE, ENTRY);
    expect(bash.startsWith("#!/usr/bin/env bash")).toBe(true);
    expect(bash).toContain('"C:/Program Files/nodejs/node.exe"');
    expect(bash).toContain('"C:/Users/me/niloofar/packages/cli/dist/main.js" "$@"');
  });

  it("builds PowerShell PATH commands that avoid duplicates and escape quotes", () => {
    const add = buildAddToPathCommand("C:\\Users\\o'neil\\.niloofar\\bin");
    expect(add).toContain("-notcontains 'C:\\Users\\o''neil\\.niloofar\\bin'");
    expect(add).toContain("'User'");
    expect(add).not.toContain("setx");
    expect(buildRemoveFromPathCommand("C:\\x\\bin")).toContain("Where-Object");
  });

  it("writes both shim files on Windows and removes them again", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "niloofar-nilo-"));
    try {
      const res = await installShortcut({
        platform: "win32",
        nodeExecPath: NODE,
        entryScriptPath: ENTRY,
        niloofarHome: home,
      });
      expect(res.ok).toBe(true);
      expect(await readFile(path.join(home, "bin", "nilo.cmd"), "utf8")).toContain("%*");
      expect(await readFile(path.join(home, "bin", "nilo"), "utf8")).toContain('"$@"');

      const removed = await uninstallShortcut({ platform: "win32", niloofarHome: home });
      expect(removed.ok).toBe(true);
      expect(await exists(path.join(home, "bin", "nilo.cmd"))).toBe(false);
      expect(await exists(path.join(home, "bin", "nilo"))).toBe(false);
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });

  it("refuses on other platforms and when the CLI is not built", async () => {
    expect(await installShortcut({ platform: "linux" })).toEqual({
      ok: false,
      code: "cli.shortcut_windows_only",
    });
    expect(
      await installShortcut({ platform: "win32", entryScriptPath: "C:\\app\\src\\main.ts" }),
    ).toEqual({ ok: false, code: "cli.shortcut_needs_build" });
  });

  it("prints the PATH hint from the CLI and rejects unknown subcommands", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "niloofar-nilo-cli-"));
    try {
      const out: string[] = [];
      const errors: string[] = [];
      const code = await runCli(["shortcut", "install"], {
        configStore: new InMemoryConfigStore({ langCli: "en", apiToken: "secret-tok" }),
        env: { NILOOFAR_HOME: home },
        stdout: (line) => out.push(line),
        stderr: (line) => errors.push(line),
        shortcut: { platform: "win32", nodeExecPath: NODE, entryScriptPath: ENTRY },
      });
      expect(code).toBe(0);
      expect(errors).toEqual([]);
      const printed = out.join("\n");
      expect(printed).toContain("nilo");
      expect(printed).toContain("SetEnvironmentVariable");
      expect(printed).not.toContain("secret-tok");

      const bad = await runCli(["shortcut", "nope"], {
        configStore: new InMemoryConfigStore({ langCli: "en" }),
        env: { NILOOFAR_HOME: home },
        stdout: () => undefined,
        stderr: (line) => errors.push(line),
      });
      expect(bad).toBe(1);
      expect(errors.join("\n")).toContain("Usage: shortcut install | shortcut uninstall");
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });
});
