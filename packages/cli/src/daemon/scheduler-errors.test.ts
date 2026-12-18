import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../cliRunner.js";
import { InMemoryConfigStore } from "../config.js";
import { installDaemonTask } from "./scheduler.js";

describe("daemon install encoding and failure reporting", () => {
  it("writes the task XML as UTF-16LE with a BOM and a UTF-16 declaration", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "niloofar-enc-"));
    try {
      const captured: { bytes?: Buffer } = {};
      const res = await installDaemonTask({
        platform: "win32",
        nodeExecPath: "C:\\node.exe",
        entryScriptPath: "C:\\app\\dist\\main.js",
        launcherPath: path.join(dir, "launch.vbs"),
        xmlPath: path.join(dir, "task.xml"),
        execCmd: async (_file, args) => {
          const xmlPath = args[4];
          if (xmlPath !== undefined) {
            captured.bytes = await readFile(xmlPath);
          }
        },
      });
      expect(res.ok).toBe(true);
      expect(captured.bytes?.[0]).toBe(0xff);
      expect(captured.bytes?.[1]).toBe(0xfe);
      const text = captured.bytes?.subarray(2).toString("utf16le") ?? "";
      expect(text).toContain('encoding="UTF-16"');
      expect(text).toContain("<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("shows the schtasks reason for non-permission failures without leaking paths or tokens", async () => {
    const tempHome = await mkdtemp(path.join(os.tmpdir(), "niloofar-err-"));
    try {
      const errLines: string[] = [];
      const code = await runCli(["daemon", "install"], {
        configStore: new InMemoryConfigStore({
          langCli: "en",
          apiUrl: "https://worker.example",
          apiToken: "secret-tok",
        }),
        env: { NILOOFAR_HOME: tempHome },
        stdout: () => undefined,
        stderr: (line) => errLines.push(line),
        scheduler: {
          platform: "win32",
          nodeExecPath: "C:\\node.exe",
          entryScriptPath: "C:\\app\\dist\\main.js",
          execCmd: () =>
            Promise.reject(
              Object.assign(
                new Error("Command failed: schtasks.exe /Create C:\\Users\\Someone\\task.xml"),
                { stderr: "ERROR: The task XML is malformed.\r\n" },
              ),
            ),
        },
      });
      expect(code).toBe(1);
      const out = errLines.join("\n");
      expect(out).toContain("Something went wrong");
      expect(out).toContain("The task XML is malformed.");
      expect(out).not.toContain("Someone");
      expect(out).not.toContain("secret-tok");
    } finally {
      await rm(tempHome, { recursive: true, force: true });
    }
  });
});
