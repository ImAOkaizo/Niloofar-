import readline from "node:readline";
import type { WizardIo } from "./types.js";

function readLinePlain(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    rl.question(prompt, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

function readHiddenRaw(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    stdout.write(prompt);

    let value = "";
    const cleanup = (): void => {
      stdin.off("data", onData);
      if (typeof stdin.setRawMode === "function") {
        stdin.setRawMode(false);
      }
      stdin.pause();
    };

    const onData = (chunk: Buffer | string): void => {
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      for (const ch of text) {
        if (ch === "\r" || ch === "\n") {
          cleanup();
          stdout.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u0003") {
          cleanup();
          stdout.write("\n");
          reject(new Error("Cancelled by user."));
          return;
        }
        if (ch === "\u007f" || ch === "\b") {
          if (value.length > 0) {
            value = value.slice(0, -1);
            stdout.write("\b \b");
          }
          continue;
        }
        if (ch >= " ") {
          value += ch;
          stdout.write("*");
        }
      }
    };

    if (typeof stdin.setRawMode === "function") {
      stdin.setRawMode(true);
    }
    stdin.resume();
    stdin.on("data", onData);
  });
}

/** Terminal implementation of `WizardIo` compatible with Git Bash and PowerShell. */
export function createTerminalWizardIo(): WizardIo {
  return {
    print(line: string): void {
      process.stdout.write(`${line}\n`);
    },
    ask(prompt: string): Promise<string> {
      return readLinePlain(prompt);
    },
    askHidden(prompt: string): Promise<string> {
      if (process.stdin.isTTY && typeof process.stdin.setRawMode === "function") {
        return readHiddenRaw(prompt);
      }
      return readLinePlain(prompt);
    },
    async confirm(prompt: string, defaultValue = false): Promise<boolean> {
      const hint = defaultValue ? "[Y/n]" : "[y/N]";
      const answer = (await readLinePlain(`${prompt} ${hint}: `)).trim().toLowerCase();
      if (answer.length === 0) {
        return defaultValue;
      }
      return answer === "y" || answer === "yes";
    },
  };
}
