import { ReadlineCliIo, type CliIo, type ScreenSpec } from "../io.js";
import { renderFrame } from "./frame.js";

/** Options for `FramedIo`. */
export interface FramedIoOptions {
  ascii: boolean;
  color: boolean;
  columns?: number;
}

const RULE_HEADER = /^(?:─|-){2,}\s.*\s(?:─|-)+\s*$/u;

/** Strip the 2-space indent, trailing spaces, outer blank lines and a redundant `── Title ──` rule. */
export function normalizeScreenLines(buffer: readonly string[]): string[] {
  const lines = buffer.map((line) => line.replace(/^ {1,2}/, "").replace(/\s+$/, ""));
  while (lines.length > 0 && (lines[0] ?? "").trim() === "") {
    lines.shift();
  }
  if (lines.length > 0 && RULE_HEADER.test(lines[0] ?? "")) {
    lines.shift();
  }
  while (lines.length > 0 && (lines[lines.length - 1] ?? "").trim() === "") {
    lines.pop();
  }
  return lines;
}

/** `CliIo` decorator that draws each screen (lines printed until the next prompt) inside a frame. */
export class FramedIo implements CliIo {
  readonly framed = true;
  private buffer: string[] | null = null;
  private spec: ScreenSpec | null = null;

  constructor(
    private readonly inner: CliIo & { close?: () => void },
    private readonly options: FramedIoOptions,
  ) {}

  /** Start buffering printed lines for one framed screen. */
  beginScreen(spec: ScreenSpec): void {
    this.flushScreen();
    this.spec = spec;
    this.buffer = [];
  }

  /** Draw the buffered screen, if any. */
  endScreen(): void {
    this.flushScreen();
  }

  /** Print directly, or buffer while a screen is open. */
  print(line: string): void {
    if (this.buffer !== null) {
      this.buffer.push(line);
      return;
    }
    this.inner.print(line);
  }

  /** A prompt always ends the open screen first so the frame appears above the prompt. */
  ask(prompt: string): Promise<string | null> {
    this.flushScreen();
    return this.inner.ask(prompt);
  }

  /** Flush any open screen and close the underlying I/O. */
  close(): void {
    this.flushScreen();
    this.inner.close?.();
  }

  private flushScreen(): void {
    const spec = this.spec;
    const buffer = this.buffer;
    this.spec = null;
    this.buffer = null;
    if (spec === null || buffer === null) {
      return;
    }
    const lines = normalizeScreenLines(buffer);
    if (lines.length === 0) {
      return;
    }
    const rows = renderFrame({
      title: spec.title,
      lines,
      ascii: this.options.ascii,
      color: this.options.color,
      ...(spec.hint !== undefined ? { hint: spec.hint } : {}),
      ...(this.options.columns !== undefined ? { maxWidth: this.options.columns - 2 } : {}),
    });
    for (const row of rows) {
      this.inner.print(row);
    }
  }
}

/** Colors only on a real TTY, never with `--ascii` or when `NO_COLOR` is set. */
export function shouldUseColor(env: NodeJS.ProcessEnv, ascii: boolean, isTty: boolean): boolean {
  const noColor = env.NO_COLOR;
  return !ascii && isTty && (noColor === undefined || noColor === "");
}

/** Build the real terminal I/O with framed screens. */
export function createTerminalIo(ascii: boolean, env: NodeJS.ProcessEnv = process.env): FramedIo {
  const rawColumns = process.stdout.columns as number | undefined;
  return new FramedIo(new ReadlineCliIo(), {
    ascii,
    color: shouldUseColor(env, ascii, process.stdout.isTTY),
    ...(rawColumns !== undefined && rawColumns > 24 ? { columns: rawColumns } : {}),
  });
}
