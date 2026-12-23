import { spawn } from "node:child_process";
import type { CommandResult, CommandRunOptions, CommandRunner } from "./types.js";

/** Real `CommandRunner` using `node:child_process` with stdin piping for secrets. */
export function createNodeCommandRunner(): CommandRunner {
  return {
    run(
      cmd: string,
      args: readonly string[],
      options: CommandRunOptions = {},
    ): Promise<CommandResult> {
      return new Promise((resolve, reject) => {
        const inherit = options.inheritStdio === true;
        const child = spawn(cmd, [...args], {
          cwd: options.cwd,
          stdio: inherit ? "inherit" : ["pipe", "pipe", "pipe"],
          shell: process.platform === "win32",
          windowsHide: true,
        });

        let stdout = "";
        let stderr = "";

        if (!inherit) {
          child.stdout?.on("data", (chunk: Buffer | string) => {
            stdout += typeof chunk === "string" ? chunk : chunk.toString("utf8");
          });
          child.stderr?.on("data", (chunk: Buffer | string) => {
            stderr += typeof chunk === "string" ? chunk : chunk.toString("utf8");
          });
          if (options.stdin !== undefined && child.stdin !== null) {
            child.stdin.write(options.stdin);
            child.stdin.end();
          } else if (child.stdin !== null) {
            child.stdin.end();
          }
        }

        child.on("error", reject);
        child.on("close", (code) => {
          resolve({ exitCode: code ?? 1, stdout, stderr });
        });
      });
    },
  };
}
