import { createInterface, type Interface } from "node:readline";

/** Injectable terminal I/O boundary separating readline from CLI command logic. */
export interface CliIo {
  print(line: string): void;
  ask(prompt: string): Promise<string | null>;
  /** True when the I/O layer draws screens inside frames (real terminal only). */
  readonly framed?: boolean;
  /** Start buffering printed lines so they can be drawn inside a frame. */
  beginScreen?(spec: ScreenSpec): void;
  /** Draw the buffered screen, if any (a prompt via `ask` also ends it). */
  endScreen?(): void;
}

/** Title and hint row of one framed screen. */
export interface ScreenSpec {
  title: string;
  hint?: string;
}

/** Terminal output symbols with `--ascii` fallback. */
export interface CliSymbols {
  ok: string;
  rule: string;
  checked: string;
  unchecked: string;
}

/** Determine whether pure-ASCII symbols should be used (via `--ascii` flag). */
export function shouldUseAscii(argv: readonly string[]): boolean {
  return argv.includes("--ascii");
}

/** Build symbol set respecting `--ascii`; CLI emits no ANSI colors (`NO_COLOR`-safe). */
export function createCliSymbols(ascii: boolean): CliSymbols {
  return ascii
    ? { ok: "[ok]", rule: "-", checked: "[x]", unchecked: "[ ]" }
    : { ok: "✔", rule: "─", checked: "☑", unchecked: "☐" };
}

/** `node:readline` implementation of `CliIo` supporting interactive TTY, piped input, Ctrl+C, and Ctrl+D. */
export class ReadlineCliIo implements CliIo {
  private readonly rl: Interface;
  private readonly output: NodeJS.WritableStream;
  private readonly lineQueue: string[] = [];
  private waiter: ((value: string | null) => void) | null = null;
  private closed = false;
  private interrupted = false;

  constructor(
    input: NodeJS.ReadableStream = process.stdin,
    output: NodeJS.WritableStream = process.stdout,
  ) {
    this.output = output;
    this.rl = createInterface({ input, output });

    this.rl.on("line", (line) => {
      if (this.interrupted) {
        return;
      }
      if (this.waiter !== null) {
        const resolve = this.waiter;
        this.waiter = null;
        resolve(line);
      } else {
        this.lineQueue.push(line);
      }
    });

    this.rl.on("SIGINT", () => {
      this.interrupted = true;
      this.closed = true;
      this.lineQueue.length = 0;
      this.output.write("\n");
      if (this.waiter !== null) {
        const resolve = this.waiter;
        this.waiter = null;
        resolve(null);
      }
      this.rl.close();
    });

    this.rl.on("close", () => {
      this.closed = true;
      if (this.waiter !== null) {
        const resolve = this.waiter;
        this.waiter = null;
        resolve(this.lineQueue.shift() ?? null);
      }
    });
  }

  /** Write one line to terminal output. */
  print(line: string): void {
    this.output.write(`${line}\n`);
  }

  /** Prompt user for one line, returning `null` on EOF (Ctrl+D) or Ctrl+C. */
  ask(prompt: string): Promise<string | null> {
    if (this.interrupted) {
      return Promise.resolve(null);
    }
    const buffered = this.lineQueue.shift();
    if (buffered !== undefined) {
      this.output.write(prompt);
      return Promise.resolve(buffered);
    }
    if (this.closed) {
      return Promise.resolve(null);
    }

    return new Promise<string | null>((resolve) => {
      this.waiter = resolve;
      this.rl.setPrompt(prompt);
      this.rl.prompt();
    });
  }

  /** Close the underlying readline interface. */
  close(): void {
    if (!this.closed) {
      this.closed = true;
      this.rl.close();
    }
  }
}
