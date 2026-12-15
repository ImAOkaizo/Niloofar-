import { err, ok, type Result } from "../types.js";
import { normalizeDigits } from "../utils/digits.js";

/** Single lexical token produced from raw user input. */
export interface Token {
  value: string;
  quoted: boolean;
}

/** Tokenize command input by whitespace while preserving double-quoted phrases and normalizing digits. */
export function tokenize(rawInput: string): Result<Token[]> {
  const input = normalizeDigits(rawInput);
  const tokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    if (ch === undefined || /\s/.test(ch)) {
      i++;
      continue;
    }

    if (ch === '"') {
      i++;
      let value = "";
      let closed = false;

      while (i < input.length) {
        const inner = input[i];
        if (inner === undefined) {
          break;
        }
        if (inner === "\\") {
          const next = input[i + 1];
          if (next === '"' || next === "\\") {
            value += next;
            i += 2;
            continue;
          }
        }
        if (inner === '"') {
          closed = true;
          i++;
          break;
        }
        value += inner;
        i++;
      }

      if (!closed) {
        return err("err.unclosed_quote");
      }

      tokens.push({ value, quoted: true });
      continue;
    }

    let value = "";
    while (i < input.length) {
      const inner = input[i];
      if (inner === undefined || /\s/.test(inner)) {
        break;
      }
      value += inner;
      i++;
    }
    tokens.push({ value, quoted: false });
  }

  return ok(tokens);
}
